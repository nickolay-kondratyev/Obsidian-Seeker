// A tag-only query lists its notes on the keystroke: before the debounce, and while an
// index update is embedding (search() waits for that). Tier-2 scenario: REAL modal
// scheduling + REAL SearchOrchestrator/IndexStore.

import 'fake-indexeddb/auto';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import type { App } from 'obsidian';
import { Scenario } from './test-harness/scenario';
import { SeekerSearchModal } from './search-modal';
import { DEFAULT_SETTINGS, type ScoredChunk } from './types';
import type { SeekerLogger } from './logger';

const OLDER = 'Older.md';
const NEWER = 'Newer.md';
const OTHER_TAG = 'OtherTag.md';
const UNTAGGED = 'Untagged.md';
const T0 = 1_700_000_000_000;

interface ModalInternals {
    scheduleSearch(query: string): void;
    setSearching(): void;
    renderStatus(msg: string): void;
    renderSkeleton(): void;
    renderResults(results: ScoredChunk[], pendingStatus?: string): void;
    timer: number | null;
    settleTimer: number | null;
}

let s: Scenario;

// The rows painted by the keystroke itself: the debounced search never runs.
function paintedOnKeystroke(query: string): string[][] {
    const paints: string[][] = [];
    const app = { vault: s.vault, metadataCache: {} } as unknown as App;
    const logger = { append: async () => {}, appendError: async () => {} } as unknown as SeekerLogger;
    const modal = new SeekerSearchModal(
        app, s.orch, logger, { ready: false, ensureLoaded: async () => {} }, structuredClone(DEFAULT_SETTINGS),
    ) as unknown as ModalInternals;
    modal.setSearching = vi.fn();
    modal.renderStatus = vi.fn();
    modal.renderSkeleton = vi.fn();
    modal.renderResults = results => { paints.push(results.map(r => r.note_path)); };
    modal.scheduleSearch(query);
    window.clearTimeout(modal.timer!);
    window.clearTimeout(modal.settleTimer!);
    return paints;
}

beforeEach(async () => {
    s = new Scenario();
    await s.boot();
    s.vault.write(OLDER, 'alpha #project\n', T0 + 1_000);
    s.vault.write(NEWER, 'beta #project/sub\n', T0 + 3_000);
    s.vault.write(OTHER_TAG, 'gamma #other\n', T0 + 2_000);
    s.vault.write(UNTAGGED, 'delta\n', T0 + 4_000);
    await s.coldStart();
    await s.orch.search('#project'); // the resident frame is loaded
});
afterEach(async () => { await s.teardown(); });

describe('GIVEN an indexed vault with tagged notes', () => {
    it('WHEN a tag is chosen THEN its notes are painted at once, newest-modified first', () => {
        expect(paintedOnKeystroke('tag:project')).toEqual([[NEWER, OLDER]]);
    });

    it('WHEN several tags are chosen THEN notes with any of them are painted at once', () => {
        expect(paintedOnKeystroke('#project #other')).toEqual([[NEWER, OTHER_TAG, OLDER]]);
    });

    it('WHEN a tag comes with text THEN nothing is painted ahead of the ranked search', () => {
        expect(paintedOnKeystroke('#project alpha')).toEqual([]);
    });

    it('WHEN a tag comes with text THEN the search ranks only the tagged notes', async () => {
        const paths = (await s.orch.search('#project delta alpha')).results.map(r => r.note_path);
        expect([paths[0], [...paths].sort()]).toEqual([OLDER, [NEWER, OLDER]]);
    });

    it('WHEN a tagged file was just deleted THEN it is not painted', () => {
        s.vault.remove(NEWER);
        expect(paintedOnKeystroke('#project')).toEqual([[OLDER]]);
    });

    it('WHEN the query excludes a word THEN it waits for the search, which reads the note text', () => {
        expect(paintedOnKeystroke('#project -alpha')).toEqual([]);
    });
});

describe('GIVEN an index update that is still embedding an edited note', () => {
    let finishEmbedding: () => void;
    let update: Promise<void>;

    beforeEach(async () => {
        const embedBatch = s.embedder.embedBatch.bind(s.embedder);
        const gate = new Promise<void>(resolve => { finishEmbedding = resolve; });
        const embedding = new Promise<void>(started => {
            s.embedder.embedBatch = async (...args) => { started(); await gate; return embedBatch(...args); };
        });
        s.vault.write(UNTAGGED, 'delta rewritten #project\n', T0 + 5_000);
        update = s.reconcile();
        await embedding;
    });
    afterEach(async () => { finishEmbedding(); await update; });

    it('WHEN a tag is chosen THEN the notes indexed so far are painted without waiting', () => {
        expect(paintedOnKeystroke('#project')).toEqual([[NEWER, OLDER]]);
    });

    it('WHEN the update finishes THEN the search result includes the edited note', async () => {
        const search = s.orch.search('#project');
        finishEmbedding();
        expect((await search).results.map(r => r.note_path)).toEqual([UNTAGGED, NEWER, OLDER]);
    });
});
