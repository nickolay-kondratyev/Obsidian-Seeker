// opened-after: through the REAL search path — tier-2 scenario (real
// SearchOrchestrator + IndexStore on fake-indexeddb, FakeVault, deterministic
// embedder), modelled on date-filter.test.ts. Pins what unit tests can't see:
// the matcher reads last-opened times from the store the orchestrator holds
// (setOpenHistory), a search with the filter awaits the store's refresh() first
// (cold start: the history file has not loaded yet), and the filter-only browse
// is most-recently-opened first.

import 'fake-indexeddb/auto';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { Scenario } from './test-harness/scenario';
import type { LastOpenedLookup } from './open-history';

const ONE_DAY_MS = 86_400_000;
// Local noon, so day-granular bounds never sit on a DST/midnight edge.
const NOW_MS = new Date(2026, 9, 30, 12).getTime();
// A token every note shares, so an unfiltered search returns all of them.
const TOKEN = 'zephyrquartz';
const OPENED_TODAY = 'OpenedToday.md';
const OPENED_EARLIER_TODAY = 'OpenedEarlierToday.md';
const OPENED_LAST_WEEK = 'OpenedLastWeek.md';
const NEVER_OPENED = 'NeverOpened.md';

// How long the fake's "file read" takes. Long enough that a search which only
// FIRES refresh() (without awaiting it) finishes matching against the empty view
// first — so the cold-start test fails plainly if the await is dropped.
const HISTORY_LOAD_DELAY_MS = 50;

// A store whose in-memory view stays EMPTY until refresh() has finished loading —
// the shape of the real store before its file has loaded.
class FakeOpenHistory implements LastOpenedLookup {
    refreshCalls = 0;
    private view = new Map<string, number>();
    constructor(private readonly persisted: Map<string, number>) {}
    lastOpenedMs(path: string): number | undefined { return this.view.get(path); }
    async refresh(): Promise<void> {
        this.refreshCalls++;
        await new Promise(resolve => setTimeout(resolve, HISTORY_LOAD_DELAY_MS));
        this.view = this.persisted;
    }
}

let s: Scenario;
let history: FakeOpenHistory;

async function notePaths(query: string): Promise<string[]> {
    const { results } = await s.orch.search(query);
    return results.map(r => r.note_path);
}

describe('GIVEN notes opened today, earlier today, last week, and never — history not yet loaded (modified-time admission off)', () => {
    beforeEach(async () => {
        // Pin the clock buildFilterContext hands the parser so `0d`/`7d` resolve
        // against NOW_MS. Date only: timers stay real for fake-indexeddb.
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(NOW_MS);
        s = new Scenario();
        // Off: these tests pin the opened-only rule, independent of fixture mtimes.
        await s.boot({ recencyEpsilon: 0, openedAfterIncludesModified: false });
        // Note mtimes run OPPOSITE to open order, so a last-modified browse and a
        // last-opened browse are distinguishable.
        s.vault.write(OPENED_TODAY, `${TOKEN} alpha`, NOW_MS - 40 * ONE_DAY_MS);
        s.vault.write(OPENED_EARLIER_TODAY, `${TOKEN} beta`, NOW_MS - 30 * ONE_DAY_MS);
        s.vault.write(OPENED_LAST_WEEK, `${TOKEN} gamma`, NOW_MS - 20 * ONE_DAY_MS);
        s.vault.write(NEVER_OPENED, `${TOKEN} delta`, NOW_MS - 10 * ONE_DAY_MS);
        await s.coldStart();
        history = new FakeOpenHistory(new Map([
            [OPENED_TODAY, NOW_MS - 1_000],
            [OPENED_EARLIER_TODAY, NOW_MS - 2 * 3_600_000],
            [OPENED_LAST_WEEK, NOW_MS - 5 * ONE_DAY_MS],
        ]));
        s.orch.setOpenHistory(history);
    });
    afterEach(async () => { await s.teardown(); vi.useRealTimers(); });

    it('WHEN searching opened-after:0d first THEN the notes opened today are listed (refresh awaited)', async () => {
        expect((await notePaths('opened-after:0d')).sort()).toEqual([OPENED_EARLIER_TODAY, OPENED_TODAY]);
    });

    it('WHEN searching opened-after:7d THEN the never-opened note is not listed', async () => {
        expect(await notePaths('opened-after:7d')).not.toContain(NEVER_OPENED);
    });

    it('WHEN searching filter-only opened-after:7d THEN results are most-recently-opened first', async () => {
        expect(await notePaths('opened-after:7d')).toEqual([OPENED_TODAY, OPENED_EARLIER_TODAY, OPENED_LAST_WEEK]);
    });

    it('WHEN searching text + opened-after:7d THEN the ranking matches the text query minus unopened notes', async () => {
        const ranked = await notePaths(TOKEN);
        expect(await notePaths(`${TOKEN} opened-after:7d`)).toEqual(ranked.filter(p => p !== NEVER_OPENED));
    });

    it('WHEN combining opened-after: with after: on the note date THEN both bounds apply', async () => {
        // after:25d keeps the notes modified within 25 days (last week's + never);
        // opened-after:7d then drops the never-opened one.
        expect(await notePaths('opened-after:7d after:25d')).toEqual([OPENED_LAST_WEEK]);
    });

    it('WHEN a filter-only query has no opened-after: THEN opened notes come first, newest open first (refresh awaited)', async () => {
        expect(await notePaths('after:2026-01-01')).toEqual([OPENED_TODAY, OPENED_EARLIER_TODAY, OPENED_LAST_WEEK, NEVER_OPENED]);
    });

    it('WHEN searching text without opened-after: THEN the store refresh is not awaited', async () => {
        await s.orch.search(TOKEN);
        expect(history.refreshCalls).toBe(0);
    });
});

describe('GIVEN no open-history store is wired (modified-time admission off)', () => {
    beforeEach(async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(NOW_MS);
        s = new Scenario();
        // Off: the note is modified today, which would otherwise admit it.
        await s.boot({ recencyEpsilon: 0, openedAfterIncludesModified: false });
        s.vault.write(OPENED_TODAY, `${TOKEN} alpha`, NOW_MS);
        await s.coldStart();
    });
    afterEach(async () => { await s.teardown(); vi.useRealTimers(); });

    it('WHEN searching opened-after:0d THEN nothing matches', async () => {
        expect(await notePaths('opened-after:0d')).toEqual([]);
    });
});

// openedAfterIncludesModified: a note edited outside Obsidian (never opened here)
// counts for opened-after: by its LIVE vault mtime.
const MODIFIED_TODAY_NEVER_OPENED = 'ModifiedTodayNeverOpened.md';
const OPENED_YESTERDAY = 'OpenedYesterday.md';

async function bootWithModifiedNote(openedAfterIncludesModified: boolean): Promise<void> {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW_MS);
    s = new Scenario();
    await s.boot({ recencyEpsilon: 0, openedAfterIncludesModified });
    s.vault.write(MODIFIED_TODAY_NEVER_OPENED, `${TOKEN} alpha`, NOW_MS - 2 * 3_600_000);
    s.vault.write(OPENED_YESTERDAY, `${TOKEN} beta`, NOW_MS - 40 * ONE_DAY_MS);
    s.vault.write(NEVER_OPENED, `${TOKEN} gamma`, NOW_MS - 40 * ONE_DAY_MS);
    await s.coldStart();
    history = new FakeOpenHistory(new Map([[OPENED_YESTERDAY, NOW_MS - ONE_DAY_MS]]));
    s.orch.setOpenHistory(history);
}

describe('GIVEN openedAfterIncludesModified is ON and a note modified today was never opened', () => {
    beforeEach(async () => { await bootWithModifiedNote(true); });
    afterEach(async () => { await s.teardown(); vi.useRealTimers(); });

    it('WHEN searching opened-after:0d THEN the modified note is listed', async () => {
        expect(await notePaths('opened-after:0d')).toEqual([MODIFIED_TODAY_NEVER_OPENED]);
    });

    it('WHEN filter-only opened-after:7d THEN results are latest of opened/modified first', async () => {
        expect(await notePaths('opened-after:7d')).toEqual([MODIFIED_TODAY_NEVER_OPENED, OPENED_YESTERDAY]);
    });

    it('WHEN the note is modified outside Obsidian after indexing THEN the live mtime counts', async () => {
        // No reindex: the vault mtime moves, the indexed one does not.
        s.vault.touch(NEVER_OPENED, NOW_MS - 1_000);
        expect(await notePaths('opened-after:0d')).toContain(NEVER_OPENED);
    });
});

describe('GIVEN openedAfterIncludesModified is OFF and a note modified today was never opened', () => {
    beforeEach(async () => { await bootWithModifiedNote(false); });
    afterEach(async () => { await s.teardown(); vi.useRealTimers(); });

    it('WHEN searching opened-after:0d THEN the modified note is not listed', async () => {
        expect(await notePaths('opened-after:0d')).toEqual([]);
    });
});

describe('GIVEN default settings', () => {
    it('THEN openedAfterIncludesModified is ON', async () => {
        const { DEFAULT_SETTINGS } = await import('./types');
        expect(DEFAULT_SETTINGS.openedAfterIncludesModified).toBe(true);
    });
});

describe('GIVEN tagged notes opened vs never opened — scoped tag suggestions', () => {
    const OPENED_RECENT = 'OpenedRecent.md';
    const OPENED_OTHER = 'OpenedOther.md';
    const LONG_OPENED = 'LongOpened.md';
    const NEVER_TAGGED = 'NeverTagged.md';

    beforeEach(async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(NOW_MS);
        s = new Scenario();
        // Off: only the open history (not fixture mtimes) admits the opened notes.
        await s.boot({ recencyEpsilon: 0, openedAfterIncludesModified: false });
        s.vault.write(OPENED_RECENT, `${TOKEN} #recent #shared`, NOW_MS - 30 * ONE_DAY_MS);
        s.vault.write(OPENED_OTHER, `${TOKEN} #other`, NOW_MS - 30 * ONE_DAY_MS);
        // Long enough for several chunks: its tags must count once per note.
        s.vault.write(LONG_OPENED, `${TOKEN} #recent ` + 'lorem ipsum '.repeat(500), NOW_MS - 30 * ONE_DAY_MS);
        s.vault.write(NEVER_TAGGED, `${TOKEN} #stale`, NOW_MS - 10 * ONE_DAY_MS);
        await s.coldStart();
        history = new FakeOpenHistory(new Map([
            [OPENED_RECENT, NOW_MS - 1_000],
            [OPENED_OTHER, NOW_MS - 2_000],
            [LONG_OPENED, NOW_MS - 3_000],
        ]));
        s.orch.setOpenHistory(history);
    });
    afterEach(async () => { await s.teardown(); vi.useRealTimers(); });

    it('WHEN scopedTagCounts runs for opened-after:7d THEN only tags on opened notes are counted once per note', async () => {
        // Warm the resident frame + open history through the real search path.
        await s.orch.search('opened-after:7d');
        const counts = s.orch.scopedTagCounts('opened-after:7d');
        expect(counts).not.toBeNull();
        expect(Object.fromEntries(counts!)).toEqual({ recent: 2, shared: 1, other: 1 });
        expect(counts!.has('stale')).toBe(false);
    });

    it('WHEN the query has no metadata filter THEN scopedTagCounts returns null (vault-wide fallback)', async () => {
        await s.orch.search(TOKEN);
        expect(s.orch.scopedTagCounts('')).toBeNull();
        expect(s.orch.scopedTagCounts('just some words')).toBeNull();
    });

    it('WHEN a tag filter is already in the query THEN it narrows the scoped counts too', async () => {
        await s.orch.search('opened-after:7d');
        const counts = s.orch.scopedTagCounts('opened-after:7d tag:recent');
        expect(Object.fromEntries(counts!)).toEqual({ recent: 2, shared: 1 });
    });

    it('WHEN the filters match no notes THEN the scoped map is empty (no tags offered)', async () => {
        await s.orch.search('opened-after:7d');
        const counts = s.orch.scopedTagCounts('opened-after:7d path:Nowhere/*');
        expect(counts!.size).toBe(0);
    });
});
