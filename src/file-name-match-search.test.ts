// File-name matches through the REAL search path and the modal's paint order
// (tier-2 scenario): the file named like the query is painted before the debounce
// and the model load, and is first again in the final results.

import 'fake-indexeddb/auto';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { TFile, type App, type WorkspaceLeaf } from 'obsidian';
import { Scenario } from './test-harness/scenario';
import { SeekerSearchModal, isTitleNav } from './search-modal';
import { DEFAULT_SETTINGS, type ScoredChunk } from './types';
import { FILE_NAME_MATCH_MAX } from './file-name-match';
import type { LastOpenedLookup } from './open-history';
import type { SeekerLogger } from './logger';

const NAMED = 'inbox/tmp.md';
const LOUD = 'Loud.md';
const MTIME = 1_700_000_000_000;

interface ModalInternals {
    scheduleSearch(query: string): void;
    runSearch(query: string): Promise<void>;
    setSearching(): void;
    renderStatus(msg: string): void;
    renderResults(results: ScoredChunk[], pendingStatus?: string): void;
    timer: number | null;
    settleTimer: number | null;
}

let s: Scenario;

function makeModal(ensureLoaded: () => Promise<void>, ready = false) {
    const paints: Array<{ paths: string[]; pending: string | undefined }> = [];
    const statuses: string[] = [];
    const app = { vault: s.vault, metadataCache: {} } as unknown as App;
    const logger = { append: async () => {}, appendError: async () => {} } as unknown as SeekerLogger;
    const modal = new SeekerSearchModal(
        app, s.orch, logger, { ready, ensureLoaded }, structuredClone(DEFAULT_SETTINGS),
    ) as unknown as ModalInternals;
    modal.setSearching = vi.fn();
    modal.renderStatus = msg => { statuses.push(msg); };
    modal.renderResults = (results, pending) => { paints.push({ paths: results.map(r => r.note_path), pending }); };
    return { modal, paints, statuses };
}

beforeEach(async () => {
    s = new Scenario();
    await s.boot();
    s.vault.write(NAMED, 'scratch notes about gardening #action\n', MTIME);
    s.vault.write(LOUD, '# tmp\ntmp tmp tmp is mentioned here many times\n', MTIME);
    await s.coldStart();
});
afterEach(async () => { await s.teardown(); });

describe('GIVEN a note named "tmp" WHEN searching', () => {
    it('THEN it is first and appears once', async () => {
        const paths = (await s.orch.search('tmp')).results.map(r => r.note_path);
        expect([paths[0], paths.filter(p => p === NAMED).length]).toEqual([NAMED, 1]);
    });

    it('THEN only it carries the marker', async () => {
        const { results } = await s.orch.search('tmp');
        expect(results.filter(r => r.fileNameMatch).map(r => r.note_path)).toEqual([NAMED]);
    });

    it('THEN it opens at the top of the note, even with the title bonus off', async () => {
        expect(isTitleNav((await s.orch.search('tmp')).results[0], 0)).toBe(true);
    });

    it('WHEN its absolute path is pasted THEN it is listed early and stays first', async () => {
        const path = `/Users/me/${s.vault.getName()}/${NAMED}`;
        expect([early(path), (await s.orch.search(path)).results[0].note_path]).toEqual([[NAMED], NAMED]);
    });

    it('AND the query hits a direct-match rule THEN the rule decides, not the file name', () => {
        s.vault.write('tid_1_e.md', 'x\n', MTIME);
        expect(s.orch.fileNameMatches('tid_1_e')).toEqual([]);
    });

    it('AND the note is not indexed yet THEN it is still found', async () => {
        s.vault.write('fresh.md', 'new\n', MTIME);
        expect((await s.orch.search('fresh')).results[0].note_path).toBe('fresh.md');
    });
});

describe('GIVEN the search modal', () => {
    it('WHEN the name is typed THEN the note is painted at once, before the debounce fires', () => {
        const h = makeModal(async () => {});
        h.modal.scheduleSearch('tmp');
        window.clearTimeout(h.modal.timer!);
        window.clearTimeout(h.modal.settleTimer!);
        expect(h.paints.map(p => p.paths)).toEqual([[NAMED]]);
    });

    it('WHEN an older search finishes after the name is typed THEN it does not paint over the match', async () => {
        const h = makeModal(async () => {}, true);
        const older = h.modal.runSearch('gardening');
        h.modal.scheduleSearch('tmp');
        window.clearTimeout(h.modal.timer!);
        window.clearTimeout(h.modal.settleTimer!);
        await older;
        expect(h.paints.map(p => p.paths)).toEqual([[NAMED]]);
    });

    it('WHEN the model load fails THEN the note stays listed above the error', async () => {
        const h = makeModal(async () => { throw new Error('offline'); });
        await h.modal.runSearch('tmp');
        expect(h.paints.at(-1)).toEqual({ paths: [NAMED], pending: 'Model load failed: offline' });
        expect(h.statuses).toEqual([]);
    });

    it('WHEN the full results arrive THEN the note is still first and nothing is pending', async () => {
        const h = makeModal(async () => {}, true);
        await h.modal.runSearch('tmp');
        const last = h.paints.at(-1)!;
        expect([last.paths[0], last.paths.includes(LOUD), last.pending]).toEqual([NAMED, true, undefined]);
    });
});

// The real renderResults over a stand-in list element; row painting is stubbed out.
interface PaintedModalInternals {
    scheduleSearch(query: string): void;
    renderResults(results: ScoredChunk[], pendingStatus?: string): void;
    runSearch(query: string): Promise<void>;
    openResult(r: ScoredChunk, rank: number, newTab: boolean): Promise<void>;
    selectedIndex: number;
    currentResults: ScoredChunk[];
    rows: object[];
    indexEmpty: boolean;
    timer: number | null;
    settleTimer: number | null;
}

function makePaintedModal(workspace: object = {}, modelStatus = { ready: true, ensureLoaded: async () => {} }) {
    const created: string[] = [];
    const el = {
        removeClass: () => {}, addClass: () => {}, empty: () => {}, addEventListener: () => {},
        querySelectorAll: () => [],
        createDiv: (o?: { cls?: string }) => { created.push(o?.cls ?? ''); return el; },
        createEl: () => el,
    };
    const app = { vault: s.vault, metadataCache: {}, workspace } as unknown as App;
    const logger = { append: async () => {}, appendError: async () => {} } as unknown as SeekerLogger;
    const modal = new SeekerSearchModal(
        app, s.orch, logger, modelStatus, structuredClone(DEFAULT_SETTINGS),
    );
    const internals = modal as unknown as PaintedModalInternals;
    Object.assign(modal, {
        app, resultsEl: el, ensureRow: (i: number) => (internals.rows[i] ??= { el: { remove: () => {} } }), applyRow: () => {}, applySelection: () => {}, updateSentinel: () => {},
        close: () => {},
    });
    const paints: Array<{ paths: string[]; pending: string | undefined }> = [];
    const render = internals.renderResults.bind(modal);
    internals.renderResults = (results, pending) => {
        paints.push({ paths: results.map(r => r.note_path), pending });
        render(results, pending);
    };
    const type = (query: string): void => {
        internals.scheduleSearch(query);
        window.clearTimeout(internals.timer!);
        window.clearTimeout(internals.settleTimer!);
    };
    return { modal: internals, created, type, paints };
}

describe('GIVEN an early file-name match is listed', () => {
    it('WHEN the user types on past the name THEN Enter has no stale file to open', () => {
        const h = makePaintedModal();
        h.type('tmp');
        h.type('tmp plan');
        expect(h.modal.currentResults).toEqual([]);
    });

    it('WHEN the search of an unindexed vault finds nothing more THEN the not-indexed notice shows below it', () => {
        const h = makePaintedModal();
        h.modal.indexEmpty = true;
        h.modal.renderResults(s.orch.fileNameMatches('tmp')!);
        expect(h.created.some(cls => cls.includes('seeker-noindex'))).toBe(true);
    });
});

it('GIVEN the complete results of a file name WHEN the same query is emitted again (trailing space) THEN the selected row is kept', async () => {
    const h = makePaintedModal();
    h.type('tmp');
    await h.modal.runSearch('tmp');
    h.modal.selectedIndex = 1;
    h.type('tmp');
    await h.modal.runSearch('tmp');
    expect(h.modal.selectedIndex).toBe(1);
});

describe('GIVEN a file-name match whose ranked chunk is one part of the file WHEN it is opened', () => {
    const ranked = (path: string, extra: Partial<ScoredChunk>): ScoredChunk =>
        ({ ...s.orch.fileNameMatches('tmp')![0], note_path: path, ...extra });
    const fileAt = (path: string, extension: string): void => {
        const file = Object.assign(new TFile(), { path, extension });
        vi.spyOn(s.vault, 'getAbstractFileByPath').mockReturnValue(file);
    };

    it('THEN a canvas opens whole, not zoomed to the matched card', async () => {
        fileAt('tmp.canvas', 'canvas');
        const openFile = vi.fn(async (_file: TFile, _state: object) => {});
        const leaf = { openFile, view: {} } as unknown as WorkspaceLeaf;
        const h = makePaintedModal({ getLeaf: () => leaf });
        await h.modal.openResult(ranked('tmp.canvas', { canvas_node_id: 'card-1' }), 1, false);
        expect(openFile.mock.calls[0][1]).toEqual({ active: true, eState: undefined });
    });

    it('THEN a base opens on its default view, not the matched view', async () => {
        fileAt('tmp.base', 'base');
        const setViewState = vi.fn(async (_state: { state: object }) => {});
        const h = makePaintedModal({ getLeaf: () => ({ setViewState }) });
        await h.modal.openResult(ranked('tmp.base', { heading_path: ['Board'] }), 1, false);
        expect(setViewState.mock.calls[0][0].state).toEqual({ file: 'tmp.base' });
    });
});

// ---- inline filters ----

const DAY_MS = 86_400_000;
const early = (query: string): string[] | null => s.orch.fileNameMatches(query)?.map(r => r.note_path) ?? null;
const pinned = async (query: string): Promise<string[]> =>
    (await s.orch.search(query)).results.filter(r => r.fileNameMatch).map(r => r.note_path);
// The state of a just-started app: the index is on disk, not in memory.
const coldFrame = (): void => { s.restart(); };
const openedAt = (times: Record<string, number>): void => {
    const history: LastOpenedLookup = { lastOpenedMs: path => times[path], refresh: async () => {} } as LastOpenedLookup;
    s.orch.setOpenHistory(history);
};

describe('GIVEN a note named "tmp" and an index in memory WHEN the query also has filters', () => {
    beforeEach(async () => { await s.orch.search('warm'); });

    it.each([
        ['a tag it has', 'tmp #action'],
        ['its folder', 'tmp inbox/'],
        ['its path', 'tmp path:"inbox/*"'],
        ['its file type', 'tmp .md'],
        ['two filters it passes', '#action tmp inbox/'],
    ])('AND it passes (%s) THEN it is listed early and stays first', async (_name, query) => {
        expect([early(query), (await s.orch.search(query)).results[0].note_path]).toEqual([[NAMED], NAMED]);
    });

    it.each([
        ['another tag', 'tmp #other'],
        ['another folder', 'tmp archive/'],
        ['another path', 'tmp path:"archive/*"'],
        ['another file type', '.canvas tmp'],
        ['one of two filters', 'tmp #action archive/'],
    ])('AND it fails (%s) THEN it is neither listed early nor in the results', async (_name, query) => {
        const { results } = await s.orch.search(query);
        expect([early(query), results.map(r => r.note_path).includes(NAMED)]).toEqual([[], false]);
    });

    it('AND it was opened in the last week THEN opened-after:7d keeps it', async () => {
        openedAt({ [NAMED]: Date.now() - DAY_MS });
        expect([early('opened-after:7d tmp'), await pinned('opened-after:7d tmp')]).toEqual([[NAMED], [NAMED]]);
    });

    it('AND it was opened long ago THEN opened-after:7d excludes it', async () => {
        openedAt({ [NAMED]: Date.now() - 30 * DAY_MS });
        expect([early('opened-after:7d tmp'), await pinned('opened-after:7d tmp')]).toEqual([[], []]);
    });

    it.each([
        ['absolute', `/Users/me/FakeVault/${NAMED}`],
        ['partial', NAMED],
    ])('AND the name is typed as an %s path THEN opened-after:7d still decides', async (_name, path) => {
        const query = `opened-after:7d ${path}`;
        openedAt({ [NAMED]: Date.now() - DAY_MS });
        const recent = [early(query), await pinned(query)];
        openedAt({ [NAMED]: Date.now() - 30 * DAY_MS });
        expect([recent, [early(query), await pinned(query)]]).toEqual([[[NAMED], [NAMED]], [[], []]]);
    });

    it('AND the query hits a direct-match rule THEN the rule still decides', async () => {
        await s.create('tid_1_e.md', 'x #action\n', MTIME);
        await s.orch.search('warm');
        expect(early('tid_1_e #action')).toEqual([]);
    });

    it('AND one of them is a -term THEN nothing is listed early', () => {
        expect(early('tmp -draft')).toBeNull();
    });

    it('AND the -term is not in the note THEN the search pins it', async () => {
        expect(await pinned('tmp #action -draft')).toEqual([NAMED]);
    });

    it('AND the -term is in the note body THEN the search does not list it', async () => {
        expect((await s.orch.search('tmp -gardening')).results.map(r => r.note_path)).not.toContain(NAMED);
    });

    it('AND no file has the name THEN there is nothing to wait for, even with a -term', () => {
        expect(early('nothing -draft')).toEqual([]);
    });

    it('AND the file is not indexed THEN it is not listed, since its tags are unknown', async () => {
        s.vault.write('fresh.md', 'new #action\n', MTIME);
        expect([early('fresh #action'), await pinned('fresh #action')]).toEqual([[], []]);
    });

    // These filters need only the live vault and the open history, never the index.
    it.each([
        ['its age', 'opened-after:7d'],
        ['its folder', 'new/'],
        ['its path', 'path:"new/*"'],
        ['its file type', '.md'],
    ])('AND the file is not indexed THEN a filter on %s still lists it early and first', async (_name, filter) => {
        s.vault.write('new/fresh.md', 'new\n', MTIME);
        openedAt({ 'new/fresh.md': Date.now() });
        const query = `${filter} /Users/me/${s.vault.getName()}/new/fresh.md`;
        expect([early(query), (await s.orch.search(query)).results[0]?.note_path]).toEqual([['new/fresh.md'], 'new/fresh.md']);
    });

    it('AND the file is not indexed and fails the filter THEN it is not listed', async () => {
        s.vault.write('new/fresh.md', 'new\n', MTIME);
        expect([early('fresh archive/'), await pinned('fresh archive/')]).toEqual([[], []]);
    });

    it('AND the file was deleted THEN it is not listed', async () => {
        s.vault.remove(NAMED);
        expect([early('tmp #action'), await pinned('tmp #action')]).toEqual([[], []]);
    });

    it('AND an edit removed the tag THEN its old index rows do not let it pass', async () => {
        // Enough other notes that the delta tombstones the old row in place (no compaction).
        for (let i = 0; i < 8; i++) s.vault.write(`filler/${i}.md`, `filler ${i}\n`, MTIME);
        await s.reconcile();
        await s.orch.search('warm');
        await s.edit(NAMED, 'scratch notes, tag removed\n', MTIME + 1);
        const { tombstoneCount } = (s.orch as unknown as { frameCache: { tombstoneCount: number } }).frameCache;
        expect([tombstoneCount, early('tmp #action'), await pinned('tmp #action')]).toEqual([1, [], []]);
    });

    it('AND the index is being updated THEN nothing is listed early', async () => {
        const duringUpdate: Array<string[] | null> = [];
        const putBatchQuantized = s.store.putBatchQuantized.bind(s.store);
        vi.spyOn(s.store, 'putBatchQuantized').mockImplementation((...args) => {
            duringUpdate.push(early('tmp #action'));
            return putBatchQuantized(...args);
        });
        await s.edit(NAMED, 'scratch notes, tag removed\n', MTIME + 1);
        expect(duringUpdate).toEqual([null]);
    });
});

describe('GIVEN more files named "README" than the cap', () => {
    const passing = 'work/README.md';
    beforeEach(async () => {
        // The one with the tag is the oldest, so it sorts behind all the others.
        s.vault.write(passing, 'read me #action\n', MTIME - DAY_MS);
        for (let i = 0; i <= FILE_NAME_MATCH_MAX; i++) s.vault.write(`n${i}/README.md`, `read me ${i} #bulk\n`, MTIME + i);
        await s.reconcile();
        await s.orch.search('warm');
    });

    it('WHEN only one passes the filter THEN the excluded ones do not use up its slot', async () => {
        expect([early('readme #action'), await pinned('readme #action')]).toEqual([[passing], [passing]]);
    });

    it('WHEN more than the cap pass THEN the early rows are exactly the leading final rows', async () => {
        const first = early('readme #bulk')!;
        const { results } = await s.orch.search('readme #bulk');
        expect([first.length, results.slice(0, first.length).map(r => r.note_path)]).toEqual([FILE_NAME_MATCH_MAX, first]);
    });
});

describe('GIVEN the index is not in memory yet', () => {
    beforeEach(() => { coldFrame(); });

    it('WHEN a filtered name is typed THEN nothing is listed early', () => {
        expect(early('tmp #action')).toBeNull();
    });

    it('WHEN an unfiltered name is typed THEN it is still listed', () => {
        expect(early('tmp')).toEqual([NAMED]);
    });

    it('WHEN the opens are not read yet THEN opened-after: is judged after reading them', async () => {
        const times: Record<string, number> = {};
        const history: LastOpenedLookup = {
            lastOpenedMs: path => times[path],
            refresh: async () => { times[NAMED] = Date.now() - DAY_MS; },
        };
        s.orch.setOpenHistory(history);
        const judged = await s.orch.judgedFileNameMatches('opened-after:7d tmp');
        expect(judged.map(r => r.note_path)).toEqual([NAMED]);
    });
});

describe('GIVEN the modal and a query with a filter', () => {
    const LOADING = 'Loading model… your query will run as soon as it’s ready.';
    const neverLoads = { ready: false, ensureLoaded: () => new Promise<void>(() => {}) };
    const allPaths = (h: ReturnType<typeof makePaintedModal>): string[] => h.paints.flatMap(p => p.paths);

    it('WHEN the note passes THEN it is painted on the keystroke', async () => {
        await s.orch.search('warm');
        const h = makePaintedModal();
        h.type('tmp #action');
        expect(h.modal.currentResults.map(r => r.note_path)).toEqual([NAMED]);
    });

    it('WHEN a filter that excludes the listed note is added THEN the note is gone at once', async () => {
        await s.orch.search('warm');
        const h = makePaintedModal();
        h.type('tmp');
        h.type('tmp #other');
        expect(h.modal.currentResults).toEqual([]);
    });

    it('WHEN the filter excludes the note THEN it is never painted, in any phase', async () => {
        coldFrame();
        const h = makePaintedModal();
        h.type('tmp #other');
        await h.modal.runSearch('tmp #other');
        h.type('tmp #other -draft');
        await h.modal.runSearch('tmp #other -draft');
        expect(allPaths(h)).not.toContain(NAMED);
    });

    it.each(['tmp #action', 'tmp -draft'])('WHEN "%s" cannot be judged on the keystroke THEN it is painted before the model is loaded', async query => {
        coldFrame();
        const h = makePaintedModal({}, neverLoads);
        h.type(query);
        void h.modal.runSearch(query);
        await vi.waitFor(() => { expect(h.paints).toEqual([{ paths: [NAMED], pending: LOADING }]); });
    });

    it('WHEN a late match lands after the model load failed THEN the error stays below it', async () => {
        const h = makePaintedModal({}, { ready: false, ensureLoaded: async () => { throw new Error('offline'); } });
        const judged = s.orch.judgedFileNameMatches.bind(s.orch);
        let release = (): void => {};
        const gate = new Promise<void>(resolve => { release = resolve; });
        vi.spyOn(s.orch, 'judgedFileNameMatches').mockImplementation(async q => { await gate; return judged(q); });
        h.type('tmp -draft');
        await h.modal.runSearch('tmp -draft');
        release();
        await vi.waitFor(() => { expect(h.paints).toEqual([{ paths: [NAMED], pending: 'Model load failed: offline' }]); });
    });

    it('WHEN a late match cannot be judged and no search runs THEN the error is logged', async () => {
        const h = makePaintedModal({}, neverLoads);
        const failure = new Error('store unreadable');
        vi.spyOn(s.orch, 'judgedFileNameMatches').mockRejectedValue(failure);
        const logged = vi.spyOn((h.modal as unknown as { logger: SeekerLogger }).logger, 'appendError');
        void h.modal.runSearch('tmp -draft');
        await vi.waitFor(() => { expect(logged).toHaveBeenCalledWith('instant-results:late', failure); });
    });

    it('WHEN the listed match turns out to fail the filter once it can be judged THEN it is removed', async () => {
        await s.orch.search('warm');
        const h = makePaintedModal({}, neverLoads);
        h.type('tmp #action');
        vi.spyOn(s.orch, 'fileNameMatches').mockReturnValue(null); // an index update started
        vi.spyOn(s.orch, 'judgedFileNameMatches').mockResolvedValue([]); // it removed the tag
        void h.modal.runSearch('tmp #action');
        await vi.waitFor(() => { expect(h.modal.currentResults).toEqual([]); });
    });

    it('WHEN the modal is closed before a late match lands THEN nothing is painted', async () => {
        const h = makePaintedModal({}, neverLoads);
        const landed = vi.spyOn(s.orch, 'judgedFileNameMatches');
        h.type('tmp -draft');
        void h.modal.runSearch('tmp -draft');
        Object.assign(h.modal, { closed: true });
        await landed.mock.results[0].value;
        await Promise.resolve();
        expect(h.paints).toEqual([]);
    });

    it('WHEN the user types on before a late match lands THEN it is dropped', async () => {
        const h = makePaintedModal({}, neverLoads);
        const landed = vi.spyOn(s.orch, 'judgedFileNameMatches');
        h.type('tmp -draft');
        void h.modal.runSearch('tmp -draft');
        h.type('tmp -draft plan');
        await landed.mock.results[0].value.catch(() => {}); // typing on aborts it
        await Promise.resolve();
        expect(h.paints).toEqual([]);
    });

    it('WHEN an older search finishes after the filtered name is typed THEN it does not paint over the match', async () => {
        await s.orch.search('warm');
        const h = makePaintedModal();
        const older = h.modal.runSearch('gardening');
        h.type('tmp #action');
        await older;
        expect(h.paints.map(p => p.paths)).toEqual([[NAMED]]);
    });

    it('WHEN the listed match can no longer be judged THEN it stays listed while the search waits', async () => {
        await s.orch.search('warm');
        const h = makePaintedModal({}, neverLoads);
        h.type('tmp #action');
        coldFrame();
        Object.assign(h.modal, { orchestrator: s.orch });
        void h.modal.runSearch('tmp #action');
        expect(h.modal.currentResults.map(r => r.note_path)).toEqual([NAMED]);
    });

    it('WHEN the results of a -term query are complete THEN a late match does not replace them', async () => {
        const h = makePaintedModal();
        h.type('tmp -draft');
        await h.modal.runSearch('tmp -draft');
        const complete = h.paints.at(-1)!;
        h.paints.length = 0;
        await h.modal.runSearch('tmp -draft');
        expect([complete.paths.length > 1, h.paints]).toEqual([true, [complete]]);
    });
});
