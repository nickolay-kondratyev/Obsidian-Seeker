// What the search window hands to the results board. Modal-internals level (no DOM):
// the real render path runs against a fake board and an empty row container.

import 'fake-indexeddb/auto';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import type { App } from 'obsidian';
import { Scenario } from './test-harness/scenario';
import { SeekerSearchModal } from './search-modal';
import { DEFAULT_SETTINGS, type ScoredChunk, type SeekerSettings } from './types';
import type { LastOpenedLookup } from './open-history';
import type { BoardTile } from './result-board/board-tiles';
import type { SeekerLogger } from './logger';

const TAGGED = 'work/Plan.md';
const PLAIN = 'Plain.md';
const MTIME_MS = 1_700_000_000_000;
const DAY_MS = 86_400_000;

interface ModalInternals {
    renderResults(results: ScoredChunk[], pendingStatus?: string): void;
    onOpenTimesChanged(): void;
    paintFirstRows(): void;
    app: unknown;
    lastQuery: string;
    resultsEl: unknown;
    resultBoard: unknown;
    listsRecentFiles: boolean;
}

let s: Scenario;

function makeModal(settings: Partial<SeekerSettings> = {}) {
    const shown: BoardTile[][] = [];
    const repainted: BoardTile[][] = [];
    const metadataCache = { getCache: (path: string) => (path === TAGGED ? { tags: [{ tag: '#decision' }] } : null) };
    const app = { vault: s.vault, metadataCache } as unknown as App;
    const modal = new SeekerSearchModal(
        app,
        s.orch,
        { append: async () => {}, appendError: async () => {} } as unknown as SeekerLogger,
        { ready: true, ensureLoaded: async () => {} },
        { ...structuredClone(DEFAULT_SETTINGS), ...settings },
    ) as unknown as ModalInternals;
    // The stub of Obsidian's Modal does not keep it.
    modal.app = app;
    modal.lastQuery = 'plan';
    modal.resultsEl = { removeClass: () => {}, querySelectorAll: () => [], createDiv: () => {} };
    modal.paintFirstRows = () => {};
    modal.resultBoard = { show: (tiles: BoardTile[]) => shown.push(tiles), repaint: (tiles: BoardTile[]) => repainted.push(tiles) };
    return { modal, shown, repainted };
}
const results = (...paths: string[]): ScoredChunk[] => paths.map(note_path => ({ note_path, chunk_id: note_path }) as ScoredChunk);
const openedAt = (times: Record<string, number>): void =>
    s.orch.setOpenHistory({ lastOpenedMs: path => times[path], refresh: async () => {} } as LastOpenedLookup);

beforeEach(async () => {
    s = new Scenario();
    await s.boot();
    s.vault.write(TAGGED, 'plan #decision\n', MTIME_MS);
    s.vault.write(PLAIN, 'plain\n', MTIME_MS);
});
afterEach(async () => { await s.teardown(); });

describe('GIVEN a search window with a results board', () => {
    it('WHEN results are listed THEN the board shows them in the same order', () => {
        const h = makeModal();
        h.modal.renderResults(results(PLAIN, TAGGED));
        expect(h.shown.map(tiles => tiles.map(tile => tile.title))).toEqual([['Plain', 'Plan']]);
    });

    it('WHEN only a part of the results is known THEN the board already shows that part', () => {
        const h = makeModal();
        h.modal.renderResults(results(PLAIN), 'Searching the rest of your vault…');
        expect(h.shown.map(tiles => tiles.map(tile => tile.title))).toEqual([['Plain']]);
    });

    it('WHEN a listed note has the tag of a shape rule THEN its tile has the shape', () => {
        const h = makeModal();
        h.modal.renderResults(results(TAGGED, PLAIN));
        const rule = DEFAULT_SETTINGS.attentionMarkers.find(marker => marker.tags.includes('decision'));
        expect(h.shown[0].map(tile => tile.marks)).toEqual([[{ shape: rule?.shape, color: rule?.color }], []]);
    });

    it('WHEN the user chose own tile colors THEN the tiles have them', () => {
        const h = makeModal({ resultBoardHeatScale: { hotColor: '#ff0000', hotUpToMinutes: 5, coldColor: '#0000ff', coldFromMinutes: 10 } });
        openedAt({ [PLAIN]: Date.now() });
        h.modal.renderResults(results(PLAIN, TAGGED));
        expect(h.shown[0].map(tile => tile.fill)).toEqual(['#ff0000', '#0000ff']);
    });

    it('WHEN fresh open times arrive THEN the tiles get their new colors', () => {
        const h = makeModal();
        h.modal.renderResults(results(PLAIN));
        openedAt({ [PLAIN]: Date.now() });
        h.modal.onOpenTimesChanged();
        expect(h.repainted[0][0].fill).not.toBe(h.shown[0][0].fill);
    });

    it('WHEN the recent files are listed THEN fresh open times do not put them on the board', () => {
        const h = makeModal();
        h.modal.listsRecentFiles = true;
        h.modal.onOpenTimesChanged();
        expect(h.repainted).toEqual([]);
    });
});

describe('GIVEN the last touch of a note', () => {
    it('WHEN it was opened after its last change THEN the open time counts', () => {
        openedAt({ [PLAIN]: MTIME_MS + DAY_MS });
        expect(s.orch.lastTouchedMs(PLAIN)).toBe(MTIME_MS + DAY_MS);
    });

    it('WHEN it was changed after it was last opened THEN the change counts', () => {
        openedAt({ [PLAIN]: MTIME_MS - DAY_MS });
        expect(s.orch.lastTouchedMs(PLAIN)).toBe(MTIME_MS);
    });

    it('WHEN it was never opened THEN the change counts', () => {
        openedAt({});
        expect(s.orch.lastTouchedMs(PLAIN)).toBe(MTIME_MS);
    });

    it('WHEN the file is gone and was never opened THEN it is unknown', () => {
        expect(s.orch.lastTouchedMs('Gone.md')).toBeUndefined();
    });
});
