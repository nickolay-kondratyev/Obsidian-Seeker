// A direct filter search (only filters, any mix) lists its notes at once: on the keystroke,
// while an index update is embedding, and with no index in memory yet. It never starts or
// waits for the embedding model, and lists the last visited notes first. Tier-2 scenario:
// REAL modal scheduling + REAL SearchOrchestrator/IndexStore.

import 'fake-indexeddb/auto';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import type { App } from 'obsidian';
import { Scenario } from './test-harness/scenario';
import { SeekerSearchModal, UNFINISHED_FILTER_STATUS } from './search-modal';
import { DEFAULT_SETTINGS, type ScoredChunk } from './types';
import type { SeekerLogger } from './logger';

const VISITED_LAST = 'work/VisitedLast.md';
const VISITED_FIRST = 'work/VisitedFirst.md';
const NEVER_VISITED = 'home/NeverVisited.md';
const OLD = 'work/Old.md';
const CREATED_MS = new Date(2026, 10, 27, 12).getTime();
const OLD_MS = new Date(2026, 9, 1, 12).getTime();
const VISITS = new Map([[VISITED_LAST, CREATED_MS + 9_000], [VISITED_FIRST, CREATED_MS + 8_000]]);
const CREATED_AFTER = 'created-after:2026-11-26';

interface ModalInternals {
    scheduleSearch(query: string): void;
    runSearch(query: string): Promise<void>;
    setSearching(): void;
    renderStatus(msg: string): void;
    renderSkeleton(): void;
    renderResults(results: ScoredChunk[], pendingStatus?: string): void;
    timer: number | null;
    settleTimer: number | null;
}

let s: Scenario;

function openModal() {
    const paints: string[][] = [];
    const statuses: string[] = [];
    // A model that never finishes loading: whatever waits for it never paints.
    const ensureLoaded = vi.fn(() => new Promise<void>(() => {}));
    const modal = new SeekerSearchModal(
        { vault: s.vault, metadataCache: {} } as unknown as App, s.orch,
        { append: async () => {}, appendError: async () => {} } as unknown as SeekerLogger,
        { ready: false, ensureLoaded }, structuredClone(DEFAULT_SETTINGS),
    ) as unknown as ModalInternals;
    modal.setSearching = vi.fn();
    modal.renderStatus = msg => { statuses.push(msg); };
    modal.renderSkeleton = vi.fn();
    modal.renderResults = results => { paints.push(results.map(r => r.note_path)); };
    return { modal, paints, statuses, ensureLoaded };
}

// The rows painted by the keystroke itself: the debounced search never runs.
function paintedOnKeystroke(query: string): string[][] {
    const { modal, paints } = openModal();
    modal.scheduleSearch(query);
    window.clearTimeout(modal.timer!);
    window.clearTimeout(modal.settleTimer!);
    return paints;
}

// Starts an index update that embeds until the returned function is called.
async function startSlowIndexUpdate(): Promise<() => Promise<void>> {
    const embedBatch = s.embedder.embedBatch.bind(s.embedder);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let update!: Promise<void>;
    await new Promise<void>(started => {
        s.embedder.embedBatch = async (...args) => { started(); await gate; return embedBatch(...args); };
        s.vault.write(OLD, 'old rewritten\n', OLD_MS + 1_000);
        update = s.reconcile();
    });
    return async () => { release(); await update; };
}

beforeEach(async () => {
    s = new Scenario();
    await s.boot();
    s.vault.write(VISITED_LAST, 'alpha #project\n', CREATED_MS + 1_000);
    s.vault.write(VISITED_FIRST, 'beta #project\n', CREATED_MS + 2_000);
    s.vault.write(NEVER_VISITED, 'gamma #project\n', CREATED_MS + 3_000);
    s.vault.write(OLD, 'old #project\n', OLD_MS);
    await s.coldStart();
    s.orch.setOpenHistory({ lastOpenedMs: path => VISITS.get(path), refresh: async () => {} });
});
afterEach(async () => { await s.teardown(); });

const DIRECT_FILTER_QUERIES: Array<[string, string[]]> = [
    [CREATED_AFTER, [VISITED_LAST, VISITED_FIRST, NEVER_VISITED]],
    [`${CREATED_AFTER} #project`, [VISITED_LAST, VISITED_FIRST, NEVER_VISITED]],
    [`${CREATED_AFTER} work/`, [VISITED_LAST, VISITED_FIRST]],
    [`${CREATED_AFTER} #project work/`, [VISITED_LAST, VISITED_FIRST]],
];

describe('GIVEN an index in memory', () => {
    beforeEach(async () => { await s.orch.search('#project'); });

    it.each(DIRECT_FILTER_QUERIES)('WHEN "%s" is typed THEN its notes are painted at once, last visited first', (query, expected) => {
        expect(paintedOnKeystroke(query)).toEqual([expected]);
    });

    it.each(DIRECT_FILTER_QUERIES)('WHEN searching "%s" THEN the search keeps the painted order', async (query, expected) => {
        expect((await s.orch.search(query)).results.map(r => r.note_path)).toEqual(expected);
    });

    it('WHEN an index update is embedding THEN the notes are painted without waiting for it', async () => {
        const finish = await startSlowIndexUpdate();
        const painted = paintedOnKeystroke(CREATED_AFTER);
        await finish();
        expect(painted).toEqual([[VISITED_LAST, VISITED_FIRST, NEVER_VISITED]]);
    });

    it('WHEN a word is excluded while an index update is embedding THEN the notes are painted without waiting for it', async () => {
        const finish = await startSlowIndexUpdate();
        const { modal, paints } = openModal();
        modal.scheduleSearch(`${CREATED_AFTER} -beta`);
        await vi.waitFor(() => expect(paints).toEqual([[VISITED_LAST, NEVER_VISITED]]));
        window.clearTimeout(modal.settleTimer!);
        await finish();
    });
});

describe('GIVEN no index in memory and an index update that is embedding', () => {
    it('WHEN searching by filters THEN the stored notes are painted without waiting for it', async () => {
        const finish = await startSlowIndexUpdate();
        const { modal, paints } = openModal();
        modal.scheduleSearch(`${CREATED_AFTER} #project`);
        await vi.waitFor(() => expect(paints).toEqual([[VISITED_LAST, VISITED_FIRST, NEVER_VISITED]]));
        window.clearTimeout(modal.settleTimer!);
        await finish();
    });
});

describe('GIVEN a model that is not loaded', () => {
    it.each(['created-after:', '#project created-after:', 'created-after:20', 'opened-after:', 'before:"'])(
        'WHEN the date in "%s" is not finished THEN the model is not loaded', async query => {
            const { modal, ensureLoaded, statuses } = openModal();
            void modal.runSearch(query);
            expect([ensureLoaded.mock.calls.length, statuses]).toEqual([0, [UNFINISHED_FILTER_STATUS.date]]);
        });

    it.each(['filter:', '#project f:', 'filter:"two wor', 'path:"My Fo', 'tag:', '[status:dr', 'fm:', 'fm:status:', 'fm:status:!'])(
        'WHEN the filter "%s" is not finished THEN the model is not loaded', async query => {
            const { modal, ensureLoaded, statuses } = openModal();
            void modal.runSearch(query);
            expect([ensureLoaded.mock.calls.length, statuses]).toEqual([0, [UNFINISHED_FILTER_STATUS.other]]);
        });

    it.each([
        ['filter:alpha', [VISITED_LAST]],
        [`${CREATED_AFTER} #project work/ f:beta`, [VISITED_FIRST]],
        ['filter:project', [VISITED_LAST, VISITED_FIRST, NEVER_VISITED, OLD]],
    ])('WHEN searching the word filter "%s" THEN its notes are listed, last visited first, without the model', async (query, expected) => {
        const { modal, paints, ensureLoaded } = openModal();
        await modal.runSearch(query);
        expect([ensureLoaded.mock.calls.length, paints.at(-1)]).toEqual([0, expected]);
    });
});
