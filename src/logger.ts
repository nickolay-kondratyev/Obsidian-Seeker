// Verbose NDJSON logger + markdown report generator.
//
// Modeled directly on the embeddinggemmaiostest spike's SpikeLogger. The
// rationale is the same: write every interesting event as a JSON line to
// a vault-root file so it's portable, diffable, and survives an Obsidian
// crash (in contrast to console.log, which is unreachable on mobile).
//
// Layout (PER-DEVICE as of schema v9, and PER-VAULT on top: <producerId> is
// `<deviceId>-<vaultKey>`, see producerIdFor). The machine-written data streams live in
// a hidden folder next to the index sidecar (LOG_DIR below) so they don't clutter
// the vault file explorer; only the human-readable report stays at the vault root
// so it remains openable in Obsidian's UI:
//   .obsidian/plugins/seeker/logs/seeker-log-<producerId>.ndjson    — append-only stream of LogEntry rows
//   .obsidian/plugins/seeker/logs/seeker-init-<producerId>.json     — overwritten each load with last init payload
//   .obsidian/plugins/seeker/logs/seeker-captures-<deviceId>.ndjson — LEGACY relevance-debug captures; no longer written, only swept in from the vault root
//   seeker-report.json                                            — generated on demand: full structured diagnostic (all devices merged), the parse target
//   seeker-report.md                                              — generated on demand: ~20-line human summary pointing at seeker-report.json; kept at vault root so it can be opened
//   seeker-log.ndjson                                             — LEGACY pre-v9 shared file; migrated into LOG_DIR, read into the
//                                                                 report (attributed to deviceId 'legacy'), never written
//
// Why per-device files: the vault is iCloud-synced, and iCloud does whole-file
// last-writer-wins sync, NOT append-merge. Two devices appending to one shared
// seeker-log.ndjson silently clobber each other (a phone's run vanishes when the
// desktop's copy wins the sync). Giving each device its own file (keyed by a
// localStorage-backed deviceId) means no device ever writes another's file, so
// concurrent appends can't collide. Why per-vault as well: vaults that symlink
// `.obsidian/plugins` to one shared folder share this logs dir, and the deviceId
// alone is the same in every vault on a machine — one file would interleave
// unrelated vaults. The report reads ALL device files and merges
// by timestamp, scoping device-identity sections (Init/Platform/Loads) to the
// current sessionId so they describe the generating device, not whoever synced last.
//
// The init file is still split out because if a log ndjson is truncated mid-write,
// the last init snapshot survives for diagnostics. Same trick the iOS spike uses.

import type { App } from 'obsidian';
import type {
    LogEntry, LogMeta, InitEntry, PlatformEntry,
    IndexCompleteEntry, SearchEntry, ErrorEntry, QueryTimingEntry, QueryKind,
    CrashDetectedEntry, DeltaApplyEntry, LoadEntry, LongTaskEntry,
} from './types';
import { LOG_SCHEMA_VERSION, distributionStats } from './types';
import { isMobilePlatform } from './platform';
import { cyrb53Hex } from './chunker';
import { redactEntries } from './redact';
import { detectPeriodicStalls, describePeriodicStalls } from './stall-pattern';

// Hidden home for the machine-written data streams, alongside the index sidecar.
// Pinned to the LITERAL '.obsidian' (not vault.configDir, the per-device active
// override) for the same reason the sidecar is: every device then resolves the
// SAME directory, so iCloud syncs all devices' per-device logs into one folder
// the report can list in a single pass. Invisible in the file explorer because
// it lives under the config folder.
// Per-INSTANCE (plugin-id-scoped) so a co-installed build writes its logs into
// its OWN plugin folder, never a sibling's. id 'seeker' → '.obsidian/plugins/seeker/logs'.
function logDirFor(pluginId: string): string { return `.obsidian/plugins/${pluginId}/logs`; }
// The report is the only shared (single-writer-at-a-time, full-overwrite) file,
// and the only one kept at the vault ROOT — it must stay a real vault file so the
// "Generate logging report" command can open it (getAbstractFileByPath only
// resolves files outside the config folder). Safe under iCloud because it's never
// appended to from two devices at once.
const REPORT_PATH = 'seeker-report.md';
// The full structured diagnostic, written alongside the .md summary on each report
// generation. One JSON object (a metadata header + a flat, type-tagged `entries`
// array) — the parse target for jq / pandas; the .md is just a human glance over it.
const REPORT_JSON_PATH = 'seeker-report.json';
// Per-type recency caps for the generated report (NOT the raw NDJSON, which keeps
// everything and is bounded separately by rotateIfOversize). The report is a recent-
// activity snapshot kept small enough to email + parse fast; high-volume types keep
// their most recent N, while types ABSENT here (crash-detected, init, platform, reset,
// model-*, webgpu-event) are kept in full — rare and diagnostically critical. Without
// this the report is the entire history across every device (15+ MB after two weeks,
// ~82% of it search traces). entryCount vs includedCount + the `caps` field make any
// truncation explicit — no silent capping.
const REPORT_CAPS: Record<string, number> = {
    search: 150,
    'query-timing': 150,
    error: 300,
    'index-progress': 50,
    'index-complete': 100,
    'delta-apply': 100,
    'sidecar-hydrate': 50,
    'memory-pressure': 100,
    'long-task': 100,
    'storage-snapshot': 50,
    'app-local-fetch': 50,
    click: 100,
    load: 50,
};
// Legacy single-file log from before per-device files (schema ≤ v8). Still read
// into the report (its entries are attributed to deviceId 'legacy') so history
// isn't lost; never written to again. The basename is matched both at the vault
// root (pre-move) and inside LOG_DIR (post-move).
const LEGACY_LOG_BASE = 'seeker-log.ndjson';
const LOG_PREFIX = 'seeker-log-';     // per device+vault: seeker-log-<producerId>.ndjson
const INIT_PREFIX = 'seeker-init-';   // per device+vault: seeker-init-<producerId>.json
const CAPTURE_PREFIX = 'seeker-captures-';
// Append-only logs have no natural ceiling. On load (rotateIfOversize, after the
// root-file migration) a per-device log past MAX_LOG_BYTES is tail-truncated to the
// most recent KEEP_LOG_BYTES, snapped forward to a newline so the retained head is a
// whole JSON line. Byte budgets are approximate (a stat size in bytes is compared,
// then the string is sliced by JS length) — fine for a coarse retention cap.
const MAX_LOG_BYTES = 1 * 1024 * 1024;   // rotate once a device log passes ~1 MB
const KEEP_LOG_BYTES = 512 * 1024;       // …retaining ~the most recent 512 KB (file stays bounded at ~1 MB)
// rotateIfOversize used to run load-only, so a session left open for weeks (no
// reload → no rotation check) could grow past MAX_LOG_BYTES unbounded. append()
// now also probes opportunistically every this-many lines — cheap (a single
// stat()) and self-throttling, so a long session still gets capped without a
// timer (which would need its own idle/teardown handling).
const ROTATE_CHECK_INTERVAL_APPENDS = 200;
// Errors are deduped by MESSAGE (the failure identity) — NOT context+message, because
// the same fault is logged from many call sites (an "iframe not initialized" storm
// carries ~hundreds of distinct contexts but one message, so context+message would
// barely collapse it). The first occurrence is written in full (with stack); after that
// only exponential milestones (counts 2,4,8,…) are written, each carrying the running
// `repeated` total — so a chronic fault that fires thousands of times costs ~log2(N)
// rows, not N. flushErrorAggregates emits the exact final tally at report time. Keying
// and counting are memory-only (per session); the first occurrence is always persisted.
const ERROR_KEYS_MAX = 512;              // backstop: the distinct-message dedup map never grows past this
const ERROR_KEY_MAXLEN = 256;            // cap the dedup key length (messages can embed long paths/ids)
// Orphan-log GC: a log file OTHER than this device's whose newest entry is older than
// this is treated as abandoned and removed on load (rotateIfOversize only caps the
// CURRENT device's file). Age is read from content, not mtime — iCloud re-stamps mtime.
const ORPHAN_LOG_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;   // 30 days
// localStorage key holding this install's stable device id. localStorage is
// device-local (NOT vault-synced) and survives plugin reloads — exactly the
// scope we need: desktop and phone get distinct ids even on the same vault.
const DEVICE_ID_KEY = 'seeker-device-id-v1';
// Local-only "last generation I personally wrote" counter. Every writeInit()
// stamps a fresh monotonic generation into this device's per-device init file
// and remembers it here. A cloned/restored device (e.g. an iOS backup/restore)
// clones localStorage wholesale, so right after the clone both installs agree
// on DEVICE_ID_KEY *and* this counter — but they diverge the moment either one
// writes again. See detectCloneCollision, which uses the divergence as the
// collision signal.
//
// Namespaced per pluginId AND per vault (via deviceGenKey(), NOT used bare) —
// unlike DEVICE_ID_KEY, which is deliberately origin-global because deviceId
// identifies the physical device and co-installed builds (e.g. seeker +
// seeker-prototype) and every vault are meant to share it. This counter tracks
// provenance for ONE init FILE (initPath, which — unlike deviceId — IS scoped by
// pluginId via logDirFor and by vault via producerId), so its key must be exactly
// as narrow as that file. A wider key would have every other writer's writeInit()
// bump the SAME counter while checking it against DIFFERENT files: vault/build
// B's write bumps the counter, then A's next writeInit() compares ITS OWN
// (unmoved) file against the now-B-advanced counter, mismatches, and
// false-positives a clone collision — wiping DEVICE_ID_KEY out from under every
// vault and co-installed build sharing the device, on a single real, non-cloned
// machine.
const DEVICE_GEN_KEY = 'seeker-device-gen-v1';

// crypto.randomUUID with a Math.random fallback (mirrors iframe-runner). Used
// for the device id (once) and the per-load session id.
function randId(): string {
    const c = crypto as { randomUUID?: () => string };
    if (c.randomUUID) return c.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, ch => {
        const r = (Math.random() * 16) | 0;
        return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
}

// Stable per-install device id, e.g. "mobile-9f3a1c08" / "desktop-2b7e54aa".
// The platform prefix makes log filenames + report attribution human-readable
// at a glance ("which file is the phone?") without parsing a UA.
function resolveDeviceId(): string {
    // deviceId is a per-DEVICE (cross-vault) identifier, so raw per-origin
    // localStorage is the CORRECT scope: it answers "which physical device"
    // (crash forensics, report attribution, clone detection). It is deliberately
    // NOT what files are named by — that is producerIdFor below, which adds the
    // vault on top — so do not vault-scope this id (App#saveLocalStorage) to fix
    // a file collision.
    try {
        const existing = window.localStorage.getItem(DEVICE_ID_KEY);
        if (existing) return existing;
    } catch { /* localStorage unavailable — fall through to ephemeral id */ }
    const id = `${isMobilePlatform() ? 'mobile' : 'desktop'}-${randId().replace(/-/g, '').slice(0, 8)}`;
    try { window.localStorage.setItem(DEVICE_ID_KEY, id); } catch { /* best-effort */ }
    return id;
}

// Hex chars of the vault-scope hash kept in a producer id. 8 hex = 32 bits: the
// key only has to tell apart the handful of vaults ONE device opens, and it is
// repeated in every sidecar/log file name, so short beats collision-proof.
const VAULT_KEY_HEX_LEN = 8;

// Filename-safe stand-in for a vault scope (Obsidian's per-vault appId, or the
// vault-name fallback, which can hold any character). Hashed rather than used
// raw so the result always fits the sidecar readers' `[A-Za-z0-9-]+` id pattern.
function vaultKeyFor(vaultScope: string): string {
    return cyrb53Hex(vaultScope).slice(0, VAULT_KEY_HEX_LEN);
}

// THE id this install writes files under — sidecar producer id and log/init file
// names: `<deviceId>-<vaultKey>`, e.g. "desktop-2b7e54aa-1c9f03be".
// WHY not deviceId alone: vaults that symlink `.obsidian/plugins` to one shared
// folder share the sidecar + logs dirs, and deviceId is origin-wide (the same in
// every vault on a machine), so every vault wrote the SAME files and one vault's
// own-sidecar compaction erased the others' records.
// The `desktop-`/`mobile-` device prefix stays in FRONT and the charset stays
// alnum+dash, so builds that predate the vault key read these files as an
// ordinary peer producer.
// WHY-NOT a cross-device vault identity: appId is minted per install, so the
// same synced vault has a different key on each device — the key separates
// vaults on ONE device, it cannot say "same vault" across devices.
export function producerIdFor(deviceId: string, vaultScope: string): string {
    return `${deviceId}-${vaultKeyFor(vaultScope)}`;
}

// The structured payload serialized to seeker-report.json. A small metadata header
// plus the full merged firehose as one flat, type-tagged array — deliberately not
// pre-grouped, so a consumer filters by `entry.type` (jq / pandas) however they like.
interface ReportData {
    generated: string;
    schemaVersion: number;
    thisDevice: string;
    thisSession: string;
    entryCount: number;
    includedCount: number;
    firstTimestamp: string | null;
    lastTimestamp: string | null;
    devices: Array<{ id: string; count: number }>;
    caps: Record<string, number>;
    // Whether note paths, queries, and titles were replaced by salted tokens
    // (see redact.ts). Recorded so a reader knows whether `note-3f9a21c4.md` is
    // a redaction or a genuinely odd filename, and so a reporter can prove which
    // mode they shared in.
    redacted: boolean;
    entries: LogEntry[];
}

export class SeekerLogger {
    private app: App;
    // Stable across reloads (localStorage); identifies the physical device.
    readonly deviceId: string;
    // The id this install WRITES files under: the sidecar producer id and the
    // log/init file names — device AND vault scoped (see producerIdFor). Every
    // "is this file mine?" decision keys on this, never on deviceId.
    readonly producerId: string;
    // Fresh per plugin load; identifies this run so the report can show only
    // the current session's Init/Platform/Loads instead of a cross-device mix.
    readonly sessionId: string;
    // Per-message dedup state (memory-only, per session). The first occurrence of each
    // distinct message is always persisted, so a crash never hides an error; subsequent
    // identical messages are counted and only milestone-sampled to disk. See appendError.
    private errAgg = new Map<string, { count: number; lastWritten: number; firstTs: string; lastTs: string; lastContext: string }>();
    // Plugin-scoped per-device log directory (logDirFor) — a co-installed build
    // writes into its own folder, not a sibling's.
    private readonly logDir: string;
    // Retained so the clone-collision generation counter (DEVICE_GEN_KEY, below)
    // can be namespaced per co-installed build and per vault — see deviceGenKey().
    private readonly pluginId: string;
    private readonly vaultKey: string;
    // Serializes append() calls onto this device's own log file so two near-
    // simultaneous callers (e.g. a search trace and an error firing in the same
    // tick) can never both observe the file absent and both take the create
    // branch — the second `write()` would silently clobber the first's line.
    // Cross-process writers to the SAME path are a non-goal (mirrors sidecar.ts's
    // identical NON-GOAL note): only this plugin instance ever appends here, so
    // an in-process queue is sufficient.
    private appendQueue: Promise<void> = Promise.resolve();
    // Opportunistic-rotation counter — see ROTATE_CHECK_INTERVAL_APPENDS.
    private appendsSinceRotateCheck = 0;
    // `vaultScope` is the per-vault identity main.ts also scopes the IndexedDB
    // name with (Obsidian's appId, vault-name fallback).
    constructor(app: App, pluginId: string, vaultScope: string) {
        this.app = app;
        this.logDir = logDirFor(pluginId);
        this.pluginId = pluginId;
        this.vaultKey = vaultKeyFor(vaultScope);
        this.deviceId = resolveDeviceId();
        this.producerId = producerIdFor(this.deviceId, vaultScope);
        this.sessionId = randId();
    }

    private logPath(): string { return `${this.logDir}/${LOG_PREFIX}${this.producerId}.ndjson`; }
    private initPath(): string { return `${this.logDir}/${INIT_PREFIX}${this.producerId}.json`; }
    // Namespaced by pluginId + vault — see DEVICE_GEN_KEY's doc comment for why a
    // wider key is wrong here even though deviceId itself is correctly
    // origin-global (shared on purpose across co-installed builds and vaults).
    private deviceGenKey(): string { return `${DEVICE_GEN_KEY}:${this.pluginId}:${this.vaultKey}`; }

    // mkdir LOG_DIR if absent. Idempotent and best-effort: the parent
    // .obsidian/plugins/seeker folder always exists (the plugin loads from it), so
    // this only ever creates the leaf 'logs'. Called before every first write.
    private async ensureDir(): Promise<void> {
        const adapter = this.app.vault.adapter;
        if (await adapter.exists(this.logDir).catch(() => false)) return;
        await adapter.mkdir(this.logDir).catch(() => { /* concurrent create / race — write will surface any real failure */ });
    }

    // Stamp device + session onto every outgoing entry. Centralized here so no
    // call site has to know about attribution. Constrained structurally (any
    // log-shaped row) rather than to LogEntry, so it also stamps separate-stream
    // entries like InitEntry that aren't members of the LogEntry union.
    private stamp<T extends { type: string; timestamp: string }>(entry: T): T & LogMeta {
        return { ...entry, deviceId: this.deviceId, sessionId: this.sessionId };
    }

    // Queues onto appendQueue rather than writing directly — see the field doc.
    // appendLine never rejects (every I/O path below is self-caught), so chaining
    // never poisons later callers.
    async append(entry: LogEntry): Promise<void> {
        const stamped = this.stamp(entry);
        const line = JSON.stringify(stamped) + '\n';
        const run = this.appendQueue.then(() => this.appendLine(line));
        this.appendQueue = run;
        return run;
    }

    private async appendLine(line: string): Promise<void> {
        const adapter = this.app.vault.adapter;
        await this.ensureDir();
        const path = this.logPath();
        // Opportunistic rotation: piggyback the size check onto the write path
        // itself (throttled) so a session left open for weeks still gets capped,
        // not just at plugin load (see rotateIfOversize / ROTATE_CHECK_INTERVAL_APPENDS).
        // Runs inside the same serialized queue as the append below, so it can
        // never race the write it's protecting.
        if (++this.appendsSinceRotateCheck >= ROTATE_CHECK_INTERVAL_APPENDS) {
            this.appendsSinceRotateCheck = 0;
            // Calls the unqueued core directly, NOT the public rotateIfOversize()
            // wrapper below — appendLine is already running as the resolution of
            // appendQueue, so re-entering through the public wrapper (which chains
            // a new link onto appendQueue and awaits it) would deadlock: the new
            // link can't resolve until this appendLine call returns, and this call
            // can't return until the new link resolves.
            await this.rotateIfOversizeLocked();
        }
        const exists = await adapter.exists(path).catch(() => false);
        if (!exists) {
            try { await adapter.write(path, line); }
            catch (e) { console.error('[seeker] log create failed:', e); }
            return;
        }
        try {
            await adapter.append(path, line);
        } catch (e) {
            // Append can fail on iOS WKWebView under iCloud contention.
            // Read-then-rewrite preserves prior data instead of clobbering.
            console.error('[seeker] log append failed, falling back to read+rewrite:', e);
            try {
                const existing = await adapter.read(path);
                await adapter.write(path, existing + line);
            } catch (e2) {
                console.error('[seeker] log read+rewrite also failed:', e2);
            }
        }
    }

    async writeInit(entry: InitEntry): Promise<void> {
        try {
            await this.ensureDir();
            await this.detectCloneCollision();
            const gen = (this.lastWrittenGeneration() ?? 0) + 1;
            // `_gen` rides along outside the InitEntry union on purpose — it's a
            // logger-internal bookkeeping field for detectCloneCollision, not part
            // of the diagnostic schema other code reads.
            const payload = { ...this.stamp(entry), _gen: gen };
            await this.app.vault.adapter.write(this.initPath(), JSON.stringify(payload, null, 2));
            this.rememberWrittenGeneration(gen);
        } catch (e) {
            console.error('[seeker] init file write failed:', e);
        }
    }

    // Last generation THIS install remembers writing to its own init file, or
    // null if it's never recorded one (fresh install, or an upgrade from before
    // this field existed).
    private lastWrittenGeneration(): number | null {
        try {
            const raw = window.localStorage.getItem(this.deviceGenKey());
            const n = raw === null ? NaN : Number(raw);
            return Number.isFinite(n) ? n : null;
        } catch { return null; }
    }

    private rememberWrittenGeneration(gen: number): void {
        try { window.localStorage.setItem(this.deviceGenKey(), String(gen)); } catch { /* best-effort */ }
    }

    // Detect a cloned-device deviceId collision. This device's per-device init file
    // (initPath) is meant to have exactly one writer — this install — and every
    // writeInit() stamps a local monotonic generation into it (see `_gen` above),
    // remembering the value it wrote via rememberWrittenGeneration. If the file
    // we're about to overwrite already carries a *different* generation than the
    // one we last wrote ourselves, some OTHER install sharing our deviceId has
    // been writing here too — e.g. an iOS backup/restore clones localStorage
    // wholesale (DEVICE_ID_KEY *and* DEVICE_GEN_KEY together), so two live devices
    // end up agreeing on both at the moment of the clone and only diverge once
    // either writes again. That divergence is the "generation jump we can't
    // account for" signal. Narrow and best-effort: a missing/unreadable/malformed
    // file, or no locally-remembered generation yet (fresh install, or first run
    // after upgrading onto this field), is never treated as a collision — there's
    // no baseline to compare against.
    private async detectCloneCollision(): Promise<void> {
        try {
            const raw = await this.app.vault.adapter.read(this.initPath());
            const parsed = JSON.parse(raw) as { _gen?: unknown };
            const fileGen = typeof parsed._gen === 'number' ? parsed._gen : null;
            const expected = this.lastWrittenGeneration();
            if (fileGen === null || expected === null || fileGen === expected) return;
            const reason = `producer "${this.producerId}" init file is at generation ${fileGen}, this install last wrote ${expected} — a write landed on our per-device file that we didn't make (likely a cloned/restored device sharing this deviceId)`;
            await this.appendError('device-clone-detected', new Error(reason)).catch(() => {});
            this.regenerateDeviceId(reason);
        } catch { /* file absent/unreadable/malformed — nothing to compare, not a collision */ }
    }

    // Wipe this install's persisted identity so the NEXT load mints a fresh,
    // uncontended deviceId (resolveDeviceId generates + persists a new one when
    // DEVICE_ID_KEY is absent). Deliberately does NOT swap `this.deviceId` for the
    // rest of THIS session — it's already baked into this session's log/init
    // paths and captured independently by other modules at load (e.g. Forensics).
    // Live-swapping it mid-session would need a wider identity-propagation change;
    // this is detect-and-regenerate, not that.
    private regenerateDeviceId(reason: string): void {
        try {
            window.localStorage.removeItem(DEVICE_ID_KEY);
            window.localStorage.removeItem(this.deviceGenKey());
        } catch { /* best-effort */ }
        console.error(`[seeker] cloned-device collision — regenerating deviceId on next load: ${reason}`);
    }

    async appendError(context: string, e: unknown): Promise<void> {
        const message = e instanceof Error ? e.message : String(e);
        const stack = e instanceof Error ? (e.stack ?? null) : null;
        const ts = new Date().toISOString();
        // Console always fires — live dev visibility is never throttled; only the on-disk
        // NDJSON is deduped.
        console.error(`[seeker] error in "${context}":`, e);
        if (stack) console.error('[seeker] stack:', stack);
        // Dedup identical errors (same context+message) within ERROR_DEDUP_WINDOW_MS: the
        // first is written immediately (crash-safe — the throttle never hides an error),
        // repeats are only counted, and the count surfaces as a `repeated:N` row on the
        // next write past the window (or at report time via flushErrorAggregates).
        const key = message.slice(0, ERROR_KEY_MAXLEN);
        const agg = this.errAgg.get(key);
        if (!agg) {
            if (this.errAgg.size >= ERROR_KEYS_MAX) {
                const oldest = [...this.errAgg.keys()][0];   // evict oldest (insertion order)
                if (oldest !== undefined) this.errAgg.delete(oldest);
            }
            this.errAgg.set(key, { count: 1, lastWritten: 1, firstTs: ts, lastTs: ts, lastContext: context });
            const entry: ErrorEntry = { type: 'error', timestamp: ts, context, message, stack };   // first: full, keeps stack
            await this.append(entry);
            return;
        }
        agg.count += 1;
        agg.lastTs = ts;
        agg.lastContext = context;
        // Write only at exponential milestones (count is a power of two); repeats between
        // milestones are merely counted. The running total rides along as `repeated`, and
        // stack is dropped (the first occurrence already carried it).
        if ((agg.count & (agg.count - 1)) === 0) {
            agg.lastWritten = agg.count;
            const entry: ErrorEntry = { type: 'error', timestamp: ts, context, message, stack: null, repeated: agg.count };
            await this.append(entry);
        }
    }

    // Parse one NDJSON file into entries, attributing a fallback deviceId to any
    // entry that predates v9 stamping (the legacy file, or older per-device lines).
    private parseLog(raw: string, fallbackDeviceId: string): LogEntry[] {
        const out: LogEntry[] = [];
        for (const line of raw.split('\n')) {
            if (!line.trim()) continue;
            try {
                const e = JSON.parse(line) as LogEntry;
                if (!e.deviceId) e.deviceId = fallbackDeviceId;
                out.push(e);
            } catch (err) {
                console.warn('[seeker] skipping malformed log line:', line.slice(0, 200), err);
            }
        }
        return out;
    }

    // Read THIS device's log only (used where the current device's stream is all
    // that matters).
    async readAll(): Promise<LogEntry[]> {
        try {
            return this.parseLog(await this.app.vault.adapter.read(this.logPath()), this.deviceId);
        } catch {
            return [];
        }
    }

    // Read every device's log for THIS vault (per-device files + the legacy shared
    // file; same-device files of OTHER vaults are skipped, see below) and
    // merge by timestamp. This is what the report reads so a phone's run is
    // visible even when generating the report on desktop — and vice versa.
    async readAllDevices(): Promise<LogEntry[]> {
        const adapter = this.app.vault.adapter;
        const all: LogEntry[] = [];

        // Always read THIS device's log + the legacy file directly, so the
        // report never depends on adapter.list() path semantics (which differ
        // across the desktop FS adapter and the mobile Capacitor one). list()
        // then ADDS any OTHER devices' logs as a best-effort bonus. We list both
        // LOG_DIR (the new home) AND the vault root: during the upgrade window a
        // not-yet-migrated device may still be writing per-device logs at root,
        // and iCloud may have synced them here before this device migrated.
        const candidates = new Set<string>([this.logPath(), `${this.logDir}/${LEGACY_LOG_BASE}`]);
        for (const dir of [this.logDir, '']) {
            try {
                const listed = await adapter.list(dir);
                for (const f of listed.files ?? []) {
                    const base = (f.split('/').pop() ?? '').replace(/^\/+/, '');
                    if (base === LEGACY_LOG_BASE || (base.startsWith(LOG_PREFIX) && base.endsWith('.ndjson'))) {
                        candidates.add(f.replace(/^\/+/, ''));
                    }
                }
            } catch { /* list unsupported/failed for this dir — current device + legacy still covered above */ }
        }

        // Another vault on THIS device (shared logs dir) is a different corpus, not
        // another device's view of this one — keep its paths/queries out of this
        // vault's report. Its file is named `<deviceId>-<otherVaultKey>`.
        const otherVaultPrefix = `${this.deviceId}-`;
        for (const path of candidates) {
            const base = path.split('/').pop() ?? path;
            const fallback = base === LEGACY_LOG_BASE ? 'legacy' : base.slice(LOG_PREFIX.length, -'.ndjson'.length);
            if (fallback.startsWith(otherVaultPrefix) && fallback !== this.producerId) continue;
            try {
                all.push(...this.parseLog(await adapter.read(path), fallback));
            } catch { /* file absent / not yet downloaded from iCloud — skip */ }
        }
        all.sort((a, b) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0));
        return all;
    }

    async clear(): Promise<void> {
        const adapter = this.app.vault.adapter;
        if (await adapter.exists(this.logPath()).catch(() => false)) {
            await adapter.write(this.logPath(), '');
        }
    }

    // Public entry point — called directly from main.ts's onload chain, OUTSIDE
    // appendQueue (it runs before any append() has queued anything). Queues onto
    // appendQueue itself so that call can never race a concurrently-queued
    // append() (e.g. onload's crash-forensics append a few lines later): both a
    // read-then-overwrite rotation and a plain append mutate the same file, and
    // without this the rotation's read could predate an append's write while its
    // own write lands after, silently reverting the just-appended line. The
    // opportunistic call from inside appendLine (already running as part of the
    // queue) goes straight to rotateIfOversizeLocked instead — see that call site.
    async rotateIfOversize(): Promise<void> {
        const run = this.appendQueue.then(() => this.rotateIfOversizeLocked());
        this.appendQueue = run;
        return run;
    }

    // Tail-truncate THIS device's log if it has grown past MAX_LOG_BYTES, keeping the
    // most recent KEEP_LOG_BYTES. Best-effort; per-device files mean each device only
    // ever trims its own stream. Called both at load (main.ts's onload chain, via the
    // queued rotateIfOversize() wrapper above) and opportunistically from the append
    // hot path itself every ROTATE_CHECK_INTERVAL_APPENDS lines (appendLine, directly —
    // see that call site), so a session that stays open for weeks without a reload
    // still gets capped. stat gives a cheap size probe so an in-bounds log is never
    // fully read just to measure; when stat is unavailable we fall back to a single
    // read. The cut is advanced to the next '\n' so the retained head starts on a
    // clean line boundary — and parseLog already skips any malformed line, so a
    // worst-case slice is harmless.
    private async rotateIfOversizeLocked(): Promise<void> {
        const adapter = this.app.vault.adapter;
        const path = this.logPath();
        try {
            let raw: string | null = null;
            let size: number | null = null;
            try { size = (await adapter.stat(path))?.size ?? null; } catch { /* stat unsupported — read-measure below */ }
            if (size === null) {
                raw = await adapter.read(path).catch(() => null);
                if (raw === null) return;          // file absent / unreadable
                size = raw.length;
            }
            if (size <= MAX_LOG_BYTES) return;
            if (raw === null) raw = await adapter.read(path);
            const cut = raw.length - KEEP_LOG_BYTES;
            const nl = raw.indexOf('\n', cut);
            const tail = nl >= 0 ? raw.slice(nl + 1) : raw.slice(cut);
            await adapter.write(path, tail);
        } catch (e) {
            console.error('[seeker] log rotation failed:', e);
        }
    }

    // One-time move of the machine-written data streams from the vault root (where
    // pre-this-change builds wrote them) into the hidden LOG_DIR, so they stop
    // cluttering the file explorer. Idempotent and non-fatal: a file already in
    // LOG_DIR is never clobbered, and any single failed move is logged and skipped
    // rather than aborting. The report (seeker-report.md) is deliberately NOT moved —
    // it stays a root vault file so it can be opened in Obsidian. Returns the count
    // moved. Safe to run on every load (it no-ops once the root is clean).
    async migrateRootFiles(): Promise<number> {
        const adapter = this.app.vault.adapter;
        const root = await adapter.list('').catch(() => null);
        if (!root) return 0;
        // Match per-device files (seeker-log-<id>.ndjson) AND the bare pre-per-device
        // legacy forms (seeker-log.ndjson / seeker-init.json / seeker-captures.ndjson),
        // which lack the trailing-dash device segment.
        const isDataFile = (base: string): boolean =>
            base === LEGACY_LOG_BASE || base === 'seeker-init.json' || base === 'seeker-captures.ndjson' ||
            (base.startsWith(LOG_PREFIX) && base.endsWith('.ndjson')) ||
            (base.startsWith(INIT_PREFIX) && base.endsWith('.json')) ||
            (base.startsWith(CAPTURE_PREFIX) && base.endsWith('.ndjson'));
        const toMove = (root.files ?? [])
            .map(f => f.replace(/^\/+/, ''))
            .filter(f => !f.includes('/') && isDataFile(f)); // root-level only
        if (toMove.length === 0) return 0;
        await this.ensureDir();
        let moved = 0;
        for (const src of toMove) {
            const dest = `${this.logDir}/${src}`;
            if (await adapter.exists(dest).catch(() => false)) {
                // Already present in LOG_DIR (a prior partial migration, or another
                // device synced its copy here first). Drop the stale root duplicate.
                await adapter.remove(src).catch(() => {});
                continue;
            }
            try {
                await adapter.rename(src, dest);
                moved++;
            } catch (e) {
                await this.appendError('logger-migrate-root', e).catch(() => {});
            }
        }
        return moved;
    }

    // Build the full diagnostic dataset: every device's stream merged + sorted by
    // timestamp (readAllDevices), plus a small metadata header. Serialized verbatim to
    // seeker-report.json — the parse target. One flat, type-tagged `entries` array is the
    // most parse-friendly shape (filter by `.type` in jq / pandas) and needs no per-type
    // schema here; searches already carry the trimmed top-10 trace (see verboseTrace).
    // Persist the exact final tally for any message whose count has advanced past its
    // last milestone write. Called when building a report (so the artifact reflects an
    // in-flight storm) and safe anytime. Per-device: only this device's pending counts.
    async flushErrorAggregates(): Promise<void> {
        for (const [key, agg] of this.errAgg) {
            if (agg.count <= agg.lastWritten) continue;
            agg.lastWritten = agg.count;
            const summary: ErrorEntry = {
                type: 'error', timestamp: agg.lastTs,
                context: agg.lastContext, message: key,
                stack: null, repeated: agg.count,
            };
            await this.append(summary);
        }
    }

    // Reclaim abandoned log files. Active devices each cap their OWN file via
    // rotateIfOversize, but a retired device's file (and the pre-v9 legacy file) would
    // otherwise linger and sync forever. Drop any log file OTHER than this device's whose
    // most-recent entry is older than ORPHAN_LOG_MAX_AGE_MS. Age comes from file CONTENT
    // (last entry's timestamp), NOT mtime — iCloud re-stamps mtime on sync, so mtime lies.
    // Conservative: a device used within the window keeps its history, and a pruned device
    // that returns simply recreates its file.
    async pruneOrphanLogs(): Promise<void> {
        const adapter = this.app.vault.adapter;
        const mine = this.logPath();
        const listed = await adapter.list(this.logDir).catch(() => null);
        if (!listed) return;
        const now = Date.now();
        for (const path of listed.files ?? []) {
            const norm = path.replace(/^\/+/, '');
            const base = norm.split('/').pop() ?? '';
            const isLog = base === LEGACY_LOG_BASE || (base.startsWith(LOG_PREFIX) && base.endsWith('.ndjson'));
            // Legacy relevance-debug captures are never written or read anymore — pure
            // dead weight; prune them on the same age rule as abandoned device logs.
            const isCapture = base === 'seeker-captures.ndjson' || (base.startsWith(CAPTURE_PREFIX) && base.endsWith('.ndjson'));
            if ((!isLog && !isCapture) || norm === mine) continue;   // never touch this device's live log
            try {
                const lastTs = this.lastTimestampOf(await adapter.read(norm));
                if (lastTs === null) continue;        // empty / unreadable — leave it
                if (now - Date.parse(lastTs) <= ORPHAN_LOG_MAX_AGE_MS) continue;
                await adapter.remove(norm);
                if (base.startsWith(LOG_PREFIX)) {    // drop the paired init sidecar too
                    const dev = base.slice(LOG_PREFIX.length, -'.ndjson'.length);
                    await adapter.remove(`${this.logDir}/${INIT_PREFIX}${dev}.json`).catch(() => {});
                }
            } catch { /* read/remove failed — skip, retry next load */ }
        }
    }

    // Last parseable line's timestamp, scanned from the end (tolerates a torn tail).
    private lastTimestampOf(raw: string): string | null {
        const lines = raw.split('\n');
        for (let i = lines.length - 1; i >= 0; i--) {
            const line = lines[i].trim();
            if (!line) continue;
            try {
                const ts = (JSON.parse(line) as { timestamp?: string }).timestamp;
                if (ts) return ts;
            } catch { /* torn/garbage line — keep scanning upward */ }
        }
        return null;
    }

    async buildReportData(redact = false): Promise<ReportData> {
        await this.flushErrorAggregates();   // surface any in-flight suppressed-error tails
        const entries = await this.readAllDevices();
        const byDevice = new Map<string, number>();
        for (const e of entries) byDevice.set(e.deviceId ?? 'legacy', (byDevice.get(e.deviceId ?? 'legacy') ?? 0) + 1);
        // Recency-cap: walk newest→oldest keeping up to REPORT_CAPS[type] of each
        // high-volume type (uncapped types kept in full). Then restore ascending order.
        const kept: LogEntry[] = [];
        const perType = new Map<string, number>();
        for (let i = entries.length - 1; i >= 0; i--) {
            const e = entries[i];
            const cap = REPORT_CAPS[e.type];
            if (cap !== undefined) {
                const n = perType.get(e.type) ?? 0;
                if (n >= cap) continue;
                perType.set(e.type, n + 1);
            }
            kept.push(e);
        }
        kept.reverse();
        // Defensively trim any historical 50-row search trace to the 10 the report uses
        // (pre-verboseTrace entries; new ones are already ≤10) so they don't bloat it.
        const trimmed = kept.map(e => {
            if (e.type !== 'search') return e;
            const s = e as SearchEntry;
            return s.fusedTop50 && s.fusedTop50.length > 10 ? { ...s, fusedTop50: s.fusedTop50.slice(0, 10) } : e;
        });
        // Redact LAST, over the already-capped set, and only into the report copy —
        // the on-disk NDJSON keeps its real paths, because the local log is the
        // user's own diagnostic and hashing it would break every future report.
        // A fresh salt per report: tokens correlate within this file and nowhere
        // else, so two reports from the same vault can't be cross-matched.
        const reported = redact ? redactEntries(trimmed, randId()) : trimmed;
        return {
            generated: new Date().toISOString(),
            schemaVersion: LOG_SCHEMA_VERSION,
            thisDevice: this.deviceId,
            thisSession: this.sessionId,
            entryCount: entries.length,
            includedCount: trimmed.length,
            firstTimestamp: entries[0]?.timestamp ?? null,
            lastTimestamp: entries.at(-1)?.timestamp ?? null,
            devices: [...byDevice.entries()].sort((a, b) => b[1] - a[1]).map(([id, count]) => ({ id, count })),
            caps: REPORT_CAPS,
            redacted: redact,
            entries: reported,
        };
    }

    // ~20-line human glance rendered from the already-built data (no second file read).
    // The full detail lives in seeker-report.json; this surfaces the headline facts a
    // person needs before sharing, plus the privacy note, and points at the JSON.
    private summarize(d: ReportData): string {
        const lines: string[] = [];
        lines.push('# Seeker Diagnostic Report');
        lines.push(`\n_Generated ${d.generated} · log schema v${d.schemaVersion}_`);
        if (d.entryCount === 0) {
            lines.push('\nNo data recorded yet. Run a search or reindex to populate the log.');
            return lines.join('\n') + '\n';
        }
        const searches = filterByType<SearchEntry>(d.entries, 'search');
        const indexes = filterByType<IndexCompleteEntry>(d.entries, 'index-complete');
        const errors = filterByType<ErrorEntry>(d.entries, 'error');
        const crashes = filterByType<CrashDetectedEntry & LogMeta>(d.entries, 'crash-detected');
        const lastInit = filterByType<InitEntry>(d.entries, 'init').at(-1);
        const lastPlatform = filterByType<PlatformEntry>(d.entries, 'platform').at(-1);
        const lastLoad = filterByType<LoadEntry>(d.entries, 'load').at(-1);

        // The share-safety banner is the first thing a reporter reads, so it has to
        // state which mode actually produced the file rather than describe the
        // feature in the abstract. Redacted mode still says "review" — the sweep is
        // thorough but it is not a promise, and a user pasting into a public issue
        // deserves to be told to look.
        lines.push(d.redacted
            ? '\n> [!info] Redacted report — note paths, titles, and query text were replaced by salted tokens (`note-3f9a21c4.md`). Identical tokens mean the identical note, so the diagnostics still read. Please still skim before sharing.'
            : '\n> [!warning] Review before sharing — this report includes your recent search queries and matching note paths (but **not** note contents). Turn on **Redact report** in Seeker settings to replace them with anonymous tokens.');
        lines.push(`\n**Full data:** \`${REPORT_JSON_PATH}\` — parse that for analysis; this \`.md\` is a human summary.`);
        lines.push('\n## At a Glance');
        lines.push(`- This device: \`${d.thisDevice}\` · session \`${d.thisSession}\``);
        lines.push(`- Events: ${d.includedCount} in report${d.includedCount < d.entryCount ? ` of ${d.entryCount} total (older high-volume entries capped — see \`caps\` in the JSON)` : ''} · ${d.firstTimestamp} → ${d.lastTimestamp}`);
        lines.push(`- Devices: ${d.devices.map(x => `\`${x.id}\` (${x.count})`).join(', ')}`);
        if (lastInit) lines.push(`- Last init: v${lastInit.pluginVersion}, iframe ${lastInit.iframeReady ? '✅' : '❌'}${lastInit.error ? ` · ⚠️ \`${lastInit.error}\`` : ''}`);
        if (lastPlatform) {
            // "GPU yes" alone is ambiguous: requestAdapter can return a
            // SOFTWARE fallback adapter (e.g. hardware acceleration off) that
            // then fails ORT's WebGPU init. Print the adapter description and
            // flag fallbacks so a report reader can tell the two apart —
            // the r/ObsidianMD triage had to ask for the JSON to know.
            let gpu = lastPlatform.gpuAvailable ? 'yes' : 'no';
            const softwareAdapter = lastPlatform.gpuAdapterClass === 'software';
            if (lastPlatform.gpuAvailable && (lastPlatform.gpuAdapterDescription || softwareAdapter)) {
                const parts = [];
                if (lastPlatform.gpuAdapterDescription) parts.push(lastPlatform.gpuAdapterDescription);
                if (softwareAdapter) parts.push('⚠️ SOFTWARE FALLBACK');
                gpu += ` (${parts.join(', ')})`;
            }
            lines.push(`- Platform: ${lastPlatform.isMobile ? 'mobile' : 'desktop'} · GPU ${gpu} · storage ${fmtMB(lastPlatform.storageUsedMB)} / ${fmtMB(lastPlatform.storageQuotaMB)}`);
        }
        // Which EP/dtype actually served the last successful model load — the
        // first question of any embed-failure triage, previously only in the
        // JSON. Absent entirely when no load ever succeeded (itself a signal).
        if (lastLoad) {
            // webgpuError carries raw ORT/Dawn output — Tint shader-compile
            // diagnostics are multiline and can contain backticks. Flatten +
            // cap so a hostile payload can't split this list item mid-code-span
            // and corrupt the rest of the section.
            const errText = lastLoad.webgpuError ? lastLoad.webgpuError.replace(/[`\n\r]/g, ' ').slice(0, 300) : null;
            const webgpuNote = errText ? ` · webgpu fell back: \`${errText}\`` : '';
            // === true guards: rows written by older plugin versions predate the
            // proxy fields, and undefined must read as "not attempted", not falsy-false.
            const proxyNote = lastLoad.proxy === true ? ' · proxy worker'
                : (lastLoad.proxyAttempted === true ? ' · ⚠️ proxy fell back to main thread' : '');
            lines.push(`- Last model load: ${lastLoad.actualDevice} (dtype=${lastLoad.dtype})${lastLoad.glue ? ` · glue ${lastLoad.glue}` : ''}${proxyNote}${webgpuNote}`);
        }
        lines.push(`- Searches ${searches.length} · index runs ${indexes.length} · errors ${errors.length} · crashes ${crashes.length}`);
        const timings = filterByType<QueryTimingEntry>(d.entries, 'query-timing');
        if (timings.length > 0) lines.push(...queryTimingTable(timings));
        // Main-thread stall rollup by phase (issue #5): the question every jank
        // triage starts with — WHAT was Seek doing during the stalls — answered
        // in the summary instead of via hand-grepping the JSON. 'idle' here
        // means genuinely outside every Seek phase (pre-1.0.7 rows: unknown).
        const longTasks = filterByType<LongTaskEntry>(d.entries, 'long-task');
        if (longTasks.length > 0) {
            const byCtx = new Map<string, { n: number; totalMs: number; maxMs: number }>();
            for (const t of longTasks) {
                const s = byCtx.get(t.context) ?? { n: 0, totalMs: 0, maxMs: 0 };
                s.n++; s.totalMs += t.durationMs; s.maxMs = Math.max(s.maxMs, t.durationMs);
                byCtx.set(t.context, s);
            }
            const parts = [...byCtx.entries()]
                .sort((a, b) => b[1].totalMs - a[1].totalMs)
                .map(([ctx, s]) => `\`${ctx}\` ${s.n}× (${(s.totalMs / 1000).toFixed(1)} s total · max ${(s.maxMs / 1000).toFixed(1)} s)`);
            lines.push('\n## Main-Thread Stalls (long tasks ≥250 ms, capped sample)');
            for (const p of parts) lines.push(`- ${p}`);

            // WHICH FRAME ran the unattributed stalls. 'idle' means no Seek phase
            // overlapped them, which by itself only says "not us, probably" — the
            // culprit split says whether they ran in this window or in an iframe,
            // and that is the difference between a Seek bug and a bystander one.
            // Absent on pre-v15 rows, so the whole block is conditional.
            const idle = longTasks.filter(t => t.context === 'idle' && t.culprit);
            if (idle.length > 0) {
                const byFrame = new Map<string, number>();
                for (const t of idle) {
                    const frame = t.containerSrc || t.containerId || t.containerName || t.culprit || 'unknown';
                    byFrame.set(frame, (byFrame.get(frame) ?? 0) + 1);
                }
                const split = [...byFrame.entries()].sort((a, b) => b[1] - a[1])
                    .map(([f, n]) => `\`${f}\` ${n}×`).join(', ');
                lines.push(`- ↳ unattributed (\`idle\`) stalls by frame: ${split} — \`self\` = this window (Obsidian core, another plugin, or Seeker's own main thread), a descendant = an iframe.`);
            }

            // Turn the raw rows into the inference a human would otherwise have to
            // derive by hand from startTimeMs (issue #5 — see stall-pattern.ts).
            const periodic = detectPeriodicStalls(longTasks);
            if (periodic) lines.push(`- ${describePeriodicStalls(periodic)}`);
        }
        // Incremental-patch rollup (v16, issue #5): whether each delta rode the
        // cheap in-place patch, why the ones that didn't fell back (each decline
        // is a full O(corpus) cache rebuild), and how long the write mutex was
        // held — the wait a search issued mid-commit sits behind. This was the
        // triage question the wlo2 reports could not answer without live probes.
        const deltas = filterByType<DeltaApplyEntry>(d.entries, 'delta-apply');
        if (deltas.length > 0) {
            const applied = deltas.filter(x => x.appliedIncrementally).length;
            const byReason = new Map<string, number>();
            for (const x of deltas) {
                const r = x.fallbackReason ?? x.skippedBecause;
                if (!x.appliedIncrementally && r) byReason.set(r, (byReason.get(r) ?? 0) + 1);
            }
            const holds = deltas.map(x => x.mutexHoldMs).sort((a, b) => a - b);
            const maxHold = holds[holds.length - 1];
            const p95Hold = holds[Math.min(holds.length - 1, Math.floor(holds.length * 0.95))];
            lines.push('\n## Incremental Patches (delta-apply)');
            lines.push(`- ${applied}/${deltas.length} applied in place · mutex hold p95 ${p95Hold.toFixed(0)} ms · max ${maxHold.toFixed(0)} ms`);
            if (byReason.size > 0) {
                const parts = [...byReason.entries()].sort((a, b) => b[1] - a[1])
                    .map(([r, n]) => `\`${r}\` ${n}×`).join(', ');
                lines.push(`- fallbacks (full cache rebuild): ${parts}`);
            }
        }
        if (crashes.length > 0) {
            const c = crashes[crashes.length - 1];
            lines.push('\n## ⚠️ Last Crash');
            lines.push(`- ${c.timestamp} · \`${c.deviceId ?? '?'}\` · **${c.verdict}**`);
        }
        if (errors.length > 0) {
            lines.push('\n## Recent Errors');
            for (const e of errors.slice(-5)) lines.push(`- \`${e.context}\` — ${e.message}`);
        }
        return lines.join('\n') + '\n';
    }

    // Write both report artifacts to the vault root from a single data build: the full
    // structured seeker-report.json (the parse target) and a short seeker-report.md human
    // summary. Returns the .md path — that's what opens in Obsidian, and it points the
    // reader at the .json.
    async writeReport(redact = false): Promise<string> {
        const adapter = this.app.vault.adapter;
        const data = await this.buildReportData(redact);
        await adapter.write(REPORT_JSON_PATH, JSON.stringify(data, null, 2));
        await adapter.write(REPORT_PATH, this.summarize(data));
        return REPORT_PATH;
    }
}

function filterByType<T extends LogEntry>(entries: LogEntry[], type: T['type']): T[] {
    return entries.filter((e): e is T => e.type === type);
}

// p50 / p95 per query kind, from the keystroke (query-timing.ts).
function queryTimingTable(timings: readonly QueryTimingEntry[]): string[] {
    const kinds: QueryKind[] = ['frontmatter', 'file-name', 'tag', 'filter', 'semantic'];
    const cell = (samples: Array<number | null>): string => {
        const stats = distributionStats(samples.filter((v): v is number => v !== null));
        return stats ? `${stats.p50.toFixed(0)} / ${stats.p95.toFixed(0)}` : '–';
    };
    const rows = kinds.flatMap(kind => {
        const ofKind = timings.filter(t => t.kind === kind);
        return ofKind.length === 0 ? []
            : [`| ${kind} | ${ofKind.length} | ${cell(ofKind.map(t => t.firstRowsMs))} | ${cell(ofKind.map(t => t.fullResultsMs))} |`];
    });
    return [
        '\n## Query Timings (ms from the keystroke, p50 / p95)',
        '| Kind | n | First rows | Full results |',
        '|---|---|---|---|',
        ...rows,
    ];
}

function fmtMB(v: number | null): string { return v == null ? 'unknown' : `${v.toFixed(0)} MB`; }
