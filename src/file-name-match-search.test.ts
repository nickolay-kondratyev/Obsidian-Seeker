// File-name matches through the REAL search path and the modal's paint order
// (tier-2 scenario): the file named like the query is painted before the debounce
// and the model load, and is first again in the final results.

import 'fake-indexeddb/auto';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { TFile, type App, type WorkspaceLeaf } from 'obsidian';
import { Scenario } from './test-harness/scenario';
import { SeekerSearchModal, isTitleNav } from './search-modal';
import { DEFAULT_SETTINGS, type ScoredChunk } from './types';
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

    it('AND the query has a filter THEN there is no early match', () => {
        expect(s.orch.fileNameMatches('tmp #action')).toEqual([]);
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
    indexEmpty: boolean;
    timer: number | null;
    settleTimer: number | null;
}

function makePaintedModal(workspace: object = {}) {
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
        app, s.orch, logger, { ready: true, ensureLoaded: async () => {} }, structuredClone(DEFAULT_SETTINGS),
    );
    const rows: object[] = [];
    Object.assign(modal, {
        app, resultsEl: el, rows, ensureRow: (i: number) => (rows[i] ??= { el: { remove: () => {} } }), applyRow: () => {}, applySelection: () => {}, updateSentinel: () => {},
        close: () => {},
    });
    const internals = modal as unknown as PaintedModalInternals;
    const type = (query: string): void => {
        internals.scheduleSearch(query);
        window.clearTimeout(internals.timer!);
        window.clearTimeout(internals.settleTimer!);
    };
    return { modal: internals, created, type };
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
        h.modal.renderResults(s.orch.fileNameMatches('tmp'));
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
        ({ ...s.orch.fileNameMatches('tmp')[0], note_path: path, ...extra });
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
