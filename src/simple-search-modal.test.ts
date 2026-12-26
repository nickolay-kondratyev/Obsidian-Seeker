// Simple-search modal view: the activation indicator turns on only for
// simple-search queries (filters included), turns off for other/blank queries,
// and the results board is suppressed while simple-search results show and restored
// afterwards. Results paint without waiting for the board.
//
// Modal-internals level (no DOM): the modal's real search path drives the view
// state; a fake results board records the suppression calls so we can assert the
// on/off/restore transitions and their order relative to result painting.

import 'fake-indexeddb/auto';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import type { App } from 'obsidian';
import { Scenario } from './test-harness/scenario';
import {
    SeekerSearchModal,
    SIMPLE_SEARCH_INDICATOR_DETAIL,
    SIMPLE_SEARCH_INDICATOR_LABEL,
} from './search-modal';
import { DEFAULT_SETTINGS, type ScoredChunk, type SeekerSettings } from './types';
import type { SeekerLogger } from './logger';
import type { DirectMatchRule } from './direct-match';

const NOW_MS = new Date(2026, 9, 30, 12).getTime();
const SIMPLE_ID = 'tid_724_e';
const ID_NOTE = 'IdNote.md';
const MENTION_NOTE = 'Mention.md';
const PLAIN_NOTE = 'Plain.md';
const SIMPLE_RULE: DirectMatchRule[] = [{ pattern: '^tid_.*_e$', field: 'id', simpleSearch: true }];

interface FakeResultBoard {
    setSuppressed: ReturnType<typeof vi.fn>;
    clear: ReturnType<typeof vi.fn>;
    show: ReturnType<typeof vi.fn>;
    destroy: ReturnType<typeof vi.fn>;
}

interface ModalInternals {
    runSearch(query: string): Promise<void>;
    scheduleSearch(query: string, immediate?: boolean): void;
    setSearching(): void;
    renderStatus(msg: string): void;
    renderResults(results: ScoredChunk[]): void;
    beginInFlight(): void;
    endInFlight(): void;
    simpleSearchActive: boolean;
    resultBoard: FakeResultBoard | null;
}

let s: Scenario;

function makeModal(ready = false): {
    modal: ModalInternals;
    rendered: ScoredChunk[][];
    board: FakeResultBoard;
    events: string[];
} {
    const rendered: ScoredChunk[][] = [];
    const events: string[] = [];
    const app = { vault: s.vault, metadataCache: {} } as unknown as App;
    const logger = { append: vi.fn(async () => {}), appendError: vi.fn(async () => {}) } as unknown as SeekerLogger;
    const settings: SeekerSettings = { ...structuredClone(DEFAULT_SETTINGS), directMatchRules: SIMPLE_RULE };
    const modal = new SeekerSearchModal(
        app,
        s.orch,
        logger,
        { ready, ensureLoaded: vi.fn(async () => {}) },
        settings,
    ) as unknown as ModalInternals;
    // Stop DOM work: assert on what the modal decided to paint instead.
    modal.setSearching = vi.fn();
    modal.renderStatus = vi.fn();
    modal.renderResults = vi.fn((results: ScoredChunk[]) => {
        events.push('renderResults');
        rendered.push(results);
    });
    modal.beginInFlight = vi.fn();
    modal.endInFlight = vi.fn();
    const board: FakeResultBoard = {
        setSuppressed: vi.fn((suppressed: boolean) => { events.push(`setSuppressed:${suppressed}`); }),
        clear: vi.fn(() => { events.push('clear'); }),
        show: vi.fn(() => { events.push('show'); }),
        destroy: vi.fn(),
    };
    modal.resultBoard = board;
    return { modal, rendered, board, events };
}

function clearSettleTimer(modal: ModalInternals): void {
    const internals = modal as unknown as { settleTimer: number | null };
    if (internals.settleTimer != null) {
        window.clearTimeout(internals.settleTimer);
        internals.settleTimer = null;
    }
}

describe('GIVEN a cold model and a simple-search rule', () => {
    beforeEach(async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(NOW_MS);
        s = new Scenario();
        await s.boot({ directMatchRules: SIMPLE_RULE });
        s.vault.write(ID_NOTE, `---\nid: ${SIMPLE_ID}\n---\nretro about gardening #action\n`, NOW_MS - 3_000);
        s.vault.write(MENTION_NOTE, `follow up on ${SIMPLE_ID} #action\n`, NOW_MS - 2_000);
        s.vault.write(PLAIN_NOTE, 'plain note\n', NOW_MS - 1_000);
        await s.coldStart();
        s.embedder.embedCalls.length = 0;
    });
    afterEach(async () => { await s.teardown(); vi.useRealTimers(); });

    it('WHEN the query is a simple-search id THEN the indicator turns on and the board is suppressed before results paint', async () => {
        const h = makeModal();

        await h.modal.runSearch(SIMPLE_ID);

        expect(h.modal.simpleSearchActive).toBe(true);
        expect(h.board.setSuppressed).toHaveBeenLastCalledWith(true);
        expect(h.board.clear).not.toHaveBeenCalled();
        expect(h.events).toEqual(['setSuppressed:true', 'renderResults']);
        expect(h.rendered).toHaveLength(1);
        expect(h.rendered[0].map(r => r.note_path)).toEqual([ID_NOTE, MENTION_NOTE, PLAIN_NOTE]);
        expect(s.embedder.embedCalls).toEqual([]);
    });

    it('WHEN the simple-search id is combined with a filter THEN the indicator stays on and the board stays suppressed', async () => {
        const h = makeModal();

        await h.modal.runSearch(`${SIMPLE_ID} #action`);

        expect(h.modal.simpleSearchActive).toBe(true);
        expect(h.board.setSuppressed).toHaveBeenLastCalledWith(true);
        expect(h.rendered).toHaveLength(1);
        expect(h.rendered[0].map(r => r.note_path)).toEqual([ID_NOTE, MENTION_NOTE]);
    });

    it('WHEN a filter-only query follows a simple search THEN the indicator turns off and the board is restored', async () => {
        const h = makeModal();
        await h.modal.runSearch(SIMPLE_ID);
        h.events.length = 0;
        h.rendered.length = 0;

        await h.modal.runSearch('#action');

        expect(h.modal.simpleSearchActive).toBe(false);
        expect(h.board.setSuppressed).toHaveBeenLastCalledWith(false);
        expect(h.events).toEqual(['setSuppressed:false', 'renderResults']);
        expect(h.rendered).toHaveLength(1);
        expect(s.embedder.embedCalls).toEqual([]);
    });

    it('WHEN the query is cleared THEN the indicator turns off and the board is restored', async () => {
        const h = makeModal();
        await h.modal.runSearch(SIMPLE_ID);
        h.events.length = 0;

        h.modal.scheduleSearch('');

        expect(h.modal.simpleSearchActive).toBe(false);
        expect(h.events).toEqual(['setSuppressed:false']);
        clearSettleTimer(h.modal);
    });

    it('WHEN classifying the indicator copy THEN it says "Simple search" and leads with exact matches and no model', () => {
        expect(SIMPLE_SEARCH_INDICATOR_LABEL).toBe('Simple search');
        expect(SIMPLE_SEARCH_INDICATOR_DETAIL).toContain('Exact matches first, then mentions');
        expect(SIMPLE_SEARCH_INDICATOR_DETAIL).toContain('embedding model not used');
    });
});

describe('GIVEN a warm model and a simple-search rule', () => {
    beforeEach(async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(NOW_MS);
        s = new Scenario();
        await s.boot({ directMatchRules: SIMPLE_RULE });
        s.vault.write(ID_NOTE, `---\nid: ${SIMPLE_ID}\n---\nretro about gardening\n`, NOW_MS - 3_000);
        s.vault.write(MENTION_NOTE, `follow up on ${SIMPLE_ID}\n`, NOW_MS - 2_000);
        await s.coldStart();
        s.embedder.embedCalls.length = 0;
    });
    afterEach(async () => { await s.teardown(); vi.useRealTimers(); });

    it('WHEN a hybrid query follows a simple search THEN the indicator turns off, the board is restored, and search stays hybrid', async () => {
        const h = makeModal(true);
        await h.modal.runSearch(SIMPLE_ID);
        h.events.length = 0;
        h.rendered.length = 0;

        await h.modal.runSearch('gardening');

        expect(h.modal.simpleSearchActive).toBe(false);
        expect(h.board.setSuppressed).toHaveBeenLastCalledWith(false);
        expect(h.events).toEqual(['setSuppressed:false', 'renderResults']);
        expect(s.embedder.embedCalls).toHaveLength(1);
        expect(h.rendered).toHaveLength(1);
    });
});
