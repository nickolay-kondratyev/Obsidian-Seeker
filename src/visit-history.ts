// When files were last visited, from the Visit History plugin (its API.md is the
// contract). Optional: without it Seeker falls back to its own open-history.ts.
//
// The api object is looked up again on every use: Visit History sets it only once it is
// ready and drops it when disabled, so a held one could outlive its plugin.
//
// Obsidian-free: main.ts injects the plugin registry and the error sink.

import type { LastOpenedLookup } from './open-history';

export const VISIT_HISTORY_PLUGIN_ID = 'visit-history';
export const VISIT_HISTORY_PLUGIN_URL = 'https://community.obsidian.md/plugins/visit-history';
// Workspace event Visit History triggers once its api is set.
export const VISIT_HISTORY_API_READY_EVENT = 'visit-history:api-ready';
// The first release with getVisitedFilesV1. Needed only for a running plugin without any
// api: a release this new is still starting, an older one may never set the api.
const FIRST_VERSION_WITH_VISITED_FILES = '1.0.52';

// How long a refresh, and so a search, waits for Visit History. Its first call reads the
// whole vault, and a plugin Seeker does not control must not block a search.
export const MAX_VISITS_WAIT_MS = 1000;
// For results that go somewhere without the search window's icon (CLI, open top result).
export const VISITS_PENDING_NOTICE = 'Visit History did not answer: recent visits can be missing. Run it again to include them.';

// The part of Visit History's public API that Seeker uses.
interface VisitHistoryApi {
    // Every visited file: all users and devices, closed sessions only. May reject.
    getVisitedFilesV1(): Promise<ReadonlyArray<{ path: string; lastVisitMs: number }>>;
}

// The part of Obsidian's (untyped) `app.plugins` that Seeker uses.
export interface PluginRegistry {
    manifests: Record<string, { version: string } | undefined>;
    enabledPlugins: ReadonlySet<string>;
    // Null when the plugin is not running.
    getPlugin(id: string): unknown;
}

export type VisitHistoryState =
    | 'ready'
    | 'starting'       // enabled, but its api is not there yet or has not answered yet
    | 'slow'           // the running call takes longer than MAX_VISITS_WAIT_MS
    | 'not-installed'
    | 'disabled'
    | 'outdated'       // this version cannot list the visited files
    | 'failed';        // the last call failed

// What the search window needs: is Visit History usable, and when to look again.
export interface VisitHistoryStatus {
    state(): VisitHistoryState;
    // `listener` runs when an answer arrived or is late. Returns the unsubscribe function.
    onRefreshed(listener: () => void): () => void;
}

export interface VisitHistoryDeps {
    plugins(): PluginRegistry | undefined;
    onError(context: string, e: unknown): void;
}

type Lookup = { api: VisitHistoryApi } | { missing: Exclude<VisitHistoryState, 'ready' | 'slow' | 'failed'> };

interface RunningCall {
    api: VisitHistoryApi;
    isLate: boolean;
    // Resolves when the call ended, or when it is late.
    waited: Promise<void>;
}

export class VisitHistory implements LastOpenedLookup, VisitHistoryStatus {
    // Path → last visit, as of the last refresh. Empty while Visit History is not usable.
    private lastVisits: ReadonlyMap<string, number> = new Map();
    private lastCallFailed = false;
    // The api whose answer (or failure) `lastVisits` holds.
    private answeredApi: VisitHistoryApi | null = null;
    private running: RunningCall | null = null;
    private readonly listeners = new Set<() => void>();

    constructor(private readonly deps: VisitHistoryDeps) {}

    lastOpenedMs(path: string): number | undefined {
        return this.lastVisits.get(path);
    }

    state(): VisitHistoryState {
        const found = this.lookUp();
        if ('missing' in found) return found.missing;
        if (this.running?.api === found.api && this.running.isLate) return 'slow';
        if (this.answeredApi !== found.api) return 'starting';
        return this.lastCallFailed ? 'failed' : 'ready';
    }

    isBehind(): boolean {
        const state = this.state();
        return state === 'starting' || state === 'slow' || state === 'failed';
    }

    onRefreshed(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    }

    // Never rejects: a failed call is reported and leaves no visits. Waits at most
    // MAX_VISITS_WAIT_MS; a late call goes on, and its answer still counts.
    refresh(): Promise<void> {
        const found = this.lookUp();
        if ('missing' in found) {
            this.settle(null, new Map(), false);
            return Promise.resolve();
        }
        // The first call reads the whole vault: join a running one.
        if (this.running?.api !== found.api) this.running = this.startCall(found.api);
        return this.running.waited;
    }

    private startCall(api: VisitHistoryApi): RunningCall {
        const call: RunningCall = { api, isLate: false, waited: Promise.resolve() };
        call.waited = new Promise(resolve => {
            const timer = window.setTimeout(() => {
                call.isLate = true;
                if (this.running === call) this.notify();
                resolve();
            }, MAX_VISITS_WAIT_MS);
            void this.load(api).then(() => {
                window.clearTimeout(timer);
                resolve();
            });
        });
        return call;
    }

    private async load(api: VisitHistoryApi): Promise<void> {
        let visits = new Map<string, number>();
        let failure: { error: unknown } | null = null;
        // Lets refresh() record this call first, even when the api throws at once.
        await Promise.resolve();
        try {
            visits = visitTimes(await api.getVisitedFilesV1());
        } catch (error) {
            failure = { error };
        }
        // A newer call took over.
        if (this.running?.api !== api) return this.running?.waited;
        this.running = null;
        // Visit History was reloaded or turned off meanwhile: this answer is not its own.
        const now = this.lookUp();
        if (!('api' in now) || now.api !== api) return this.refresh();
        if (failure) this.deps.onError('visit-history:list', failure.error);
        this.settle(api, visits, failure !== null);
    }

    private settle(api: VisitHistoryApi | null, visits: ReadonlyMap<string, number>, failed: boolean): void {
        this.answeredApi = api;
        this.lastVisits = visits;
        this.lastCallFailed = failed;
        this.notify();
    }

    private notify(): void {
        for (const listener of [...this.listeners]) listener();
    }

    private lookUp(): Lookup {
        const plugins = this.deps.plugins();
        const version = plugins?.manifests[VISIT_HISTORY_PLUGIN_ID]?.version;
        if (!plugins || version === undefined) return { missing: 'not-installed' };
        const plugin = plugins.getPlugin(VISIT_HISTORY_PLUGIN_ID) as { api?: Partial<VisitHistoryApi> } | null;
        if (!plugin) return { missing: plugins.enabledPlugins.has(VISIT_HISTORY_PLUGIN_ID) ? 'starting' : 'disabled' };
        const api = plugin.api;
        if (!api) return { missing: isOlderVersion(version, FIRST_VERSION_WITH_VISITED_FILES) ? 'outdated' : 'starting' };
        return typeof api.getVisitedFilesV1 === 'function' ? { api: api as VisitHistoryApi } : { missing: 'outdated' };
    }
}

// When a file was last opened: the newest of Visit History's time and Seeker's own. Own
// opens also cover the note that is still open, and file types Visit History does not
// track (bases, images).
export class NewestLastOpened implements LastOpenedLookup {
    constructor(private readonly sources: readonly LastOpenedLookup[]) {}

    lastOpenedMs(path: string): number | undefined {
        let newest: number | undefined;
        for (const source of this.sources) {
            const ms = source.lastOpenedMs(path);
            if (ms !== undefined && (newest === undefined || ms > newest)) newest = ms;
        }
        return newest;
    }

    async refresh(): Promise<void> {
        await Promise.all(this.sources.map(source => source.refresh()));
    }

    isBehind(): boolean {
        return this.sources.some(source => source.isBehind?.() ?? false);
    }
}

// Throws on an answer that is not a list; the caller reports it as a failed call.
function visitTimes(files: ReadonlyArray<{ path: string; lastVisitMs: number }>): Map<string, number> {
    const times = new Map<string, number>();
    for (const { path, lastVisitMs } of files) {
        if (Number.isFinite(lastVisitMs)) times.set(path, lastVisitMs);
    }
    return times;
}

// Obsidian versions are x.y.z numbers.
function isOlderVersion(version: string, than: string): boolean {
    const [a, b] = [version, than].map(v => v.split('.').map(Number));
    for (let i = 0; i < b.length; i++) {
        if ((a[i] ?? 0) !== b[i]) return (a[i] ?? 0) < b[i];
    }
    return false;
}
