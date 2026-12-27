// Semantic search ON/OFF. OFF means: nothing loads or calls the embedding model, text search
// goes on (changed notes included), and ON embeds what was missed. Real orchestrator, store,
// plugin and search window over the scenario harness; the fake embedder records every call.
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { App } from 'obsidian';
import { Scenario } from './test-harness/scenario';
import { LiveSession } from './test-harness/live-session';
import { SeekerSearchModal } from './search-modal';
import { LocalEmbedder } from './embedder';
import { ACTIVE_MODEL_SPEC } from './model-registry';
import { SemanticSearchOffError } from './semantic-search';
import { settingsFromPersisted, type ScoredChunk } from './types';
import type { SeekerLogger } from './logger';

const GARDEN = 'Garden.md';
const TRACTOR = 'Tractor.md';
const COOKING = 'Cooking.md';
const NOTES: Record<string, string> = {
    [GARDEN]: 'tomatoes grow in the garden near the fence\n',
    [TRACTOR]: 'the tractor needs diesel and new tires\n',
    [COOKING]: 'boil the pasta and stir the sauce\n',
};
const T1 = 1000;
const T2 = 2000;
const EDITED = 'the tractor got a zephyrquartz exhaust\n';

let s: Scenario;
async function bootNotes(semanticSearch: boolean, opts: Parameters<Scenario['boot']>[1] = {}): Promise<void> {
    s = new Scenario();
    await s.boot({ semanticSearch, sidecarEnabled: opts.indexDir !== undefined }, opts);
    for (const [path, body] of Object.entries(NOTES)) s.vault.write(path, body, T1);
}
const paths = (results: ScoredChunk[]): string[] => results.map(r => r.note_path);
const search = async (query: string): Promise<ScoredChunk[]> => (await s.orch.search(query)).results;

describe('GIVEN the persisted settings', () => {
    it('WHEN they were saved before the switch existed THEN semantic search is on', () => {
        expect(settingsFromPersisted({}).semanticSearch).toBe(true);
    });
    it('WHEN semantic search was turned off THEN it stays off', () => {
        expect(settingsFromPersisted({ semanticSearch: false }).semanticSearch).toBe(false);
    });
});

describe('GIVEN semantic search is off', () => {
    afterEach(() => s.teardown());

    it('WHEN the vault is indexed, edited, searched, reconciled and reindexed THEN the model is never called', async () => {
        await bootNotes(false, { indexDir: 'idx' });
        await s.coldStart();
        await s.edit(TRACTOR, EDITED, T2);
        await s.del(COOKING);
        await search('tractor exhaust');
        await s.orch.similarNotes(GARDEN, 'best-chunk', 5);
        await s.orch.hydrateSidecar();
        await s.orch.rebuildFromSidecar();
        await s.orch.reconcileSidecarIfChanged();
        await s.orch.compactOwnSidecar();
        await s.orch.reconcileIdentityInPlace();
        await s.orch.reindexAll();
        expect(s.embedder.modelCalls).toEqual([]);
    });

    it('WHEN the index is empty THEN an index update alone makes the notes findable', async () => {
        await bootNotes(false);
        await s.reconcile(false);
        expect(paths(await search('tomatoes'))).toEqual([GARDEN]);
    });

    it('WHEN a note is edited THEN its new text is found', async () => {
        await bootNotes(false);
        await s.coldStart();
        await search('warm');
        await s.edit(TRACTOR, EDITED, T2);
        expect(paths(await search('zephyrquartz'))).toEqual([TRACTOR]);
    });

    it('WHEN Obsidian restarts after an edit THEN the new text is still found', async () => {
        await bootNotes(false);
        await s.coldStart();
        await search('warm');
        await s.edit(TRACTOR, EDITED, T2);
        s.restart({ semanticSearch: false, sidecarEnabled: false });
        expect(paths(await search('zephyrquartz'))).toEqual([TRACTOR]);
    });

    it('WHEN a note was indexed for text THEN it is not indexed again', async () => {
        await bootNotes(false);
        await s.coldStart();
        expect((await s.orch.computeDelta()).dirty).toEqual([]);
    });
});

describe('GIVEN a vault indexed with semantic search on, then turned off', () => {
    beforeEach(async () => {
        await bootNotes(true);
        await s.coldStart();
        s.settings.semanticSearch = false;
        s.embedder.modelCalls.length = 0;
        s.embedder.embedBatchCalls.length = 0;
    });
    afterEach(() => s.teardown());

    it('WHEN searching words THEN only notes with a matching word are listed', async () => {
        expect(paths(await search('tractor'))).toEqual([TRACTOR]);
    });
    it('WHEN no note has the words THEN nothing is listed', async () => {
        expect(await search('zephyrquartz')).toEqual([]);
    });
    it('WHEN searching THEN the meaning part adds nothing to the score', async () => {
        const [top] = await search('tractor');
        expect(top.ranking_signals.dense).toBe(0);
        expect(top.ranking_signals.confidence).toBeUndefined();
    });
    it('WHEN any words are typed THEN the search needs no model', () => {
        expect(s.orch.isModelFreeQuery('some words')).toBe(true);
    });

    describe('AND a note changed meanwhile', () => {
        beforeEach(() => s.edit(TRACTOR, EDITED, T2));

        it('THEN the model was not called for it', () => {
            expect(s.embedder.modelCalls).toEqual([]);
        });
        it('WHEN it is turned on THEN only that note is embedded', async () => {
            s.settings.semanticSearch = true;
            await s.reconcile();
            expect(s.embedder.embedBatchCalls).toEqual([expect.stringContaining('zephyrquartz')]);
        });
        it('WHEN it is turned on THEN that note is ranked by meaning in the running session', async () => {
            await search('zephyrquartz');   // the text-only rows are in memory
            s.settings.semanticSearch = true;
            await s.reconcile();
            const top = (await search('zephyrquartz exhaust'))[0];
            expect(top.note_path).toBe(TRACTOR);
            expect(top.ranking_signals.dense).toBeGreaterThan(0);
        });
        it('WHEN it is turned on THEN the index has nothing left to do afterwards', async () => {
            s.settings.semanticSearch = true;
            await s.reconcile();
            expect((await s.orch.computeDelta()).dirty).toEqual([]);
        });
        it('WHEN only its modified time changes THEN it still waits for its vectors', async () => {
            await s.touch(TRACTOR, T2 + 1);
            s.settings.semanticSearch = true;
            expect((await s.orch.computeDelta()).dirty).toEqual([TRACTOR]);
        });
    });
});

describe('GIVEN a saved text index that is older than the last edit, loaded while semantic search is on', () => {
    beforeEach(async () => {
        await bootNotes(true);
        await s.coldStart();
        await s.orch.warmCaches('test');
        s.restart({ sidecarEnabled: false });
        await s.edit(TRACTOR, EDITED, T2);
        s.restart({ sidecarEnabled: false });
        await search('garden');
    });
    afterEach(() => s.teardown());

    it('WHEN semantic search is turned off THEN the edited note is found by its new text', async () => {
        s.settings.semanticSearch = false;
        expect(paths(await search('zephyrquartz'))).toEqual([TRACTOR]);
    });
    it('WHEN that index is saved again and Obsidian restarts with it off THEN the edited note is found', async () => {
        await s.orch.warmCaches('test');
        await new Promise(resolve => setTimeout(resolve, 20));   // the save is fire-and-forget
        s.restart({ semanticSearch: false, sidecarEnabled: false });
        expect(paths(await search('zephyrquartz'))).toEqual([TRACTOR]);
    });
});

describe('GIVEN an indexing pass that uses the model', () => {
    beforeEach(() => bootNotes(true));
    afterEach(() => s.teardown());

    it('WHEN semantic search is turned off during it THEN the pass ends and a text-only update finishes it', async () => {
        const embedBatch = s.embedder.embedBatch.bind(s.embedder);
        s.embedder.embedBatch = async (...args) => {
            const out = await embedBatch(...args);
            s.settings.semanticSearch = false;
            throw Object.assign(new SemanticSearchOffError(), { out });
        };
        await expect(s.coldStart()).rejects.toMatchObject({ code: 'DISPOSED' });
        await s.reconcile();
        expect(paths(await search('tomatoes'))).toEqual([GARDEN]);
    });
});

describe('GIVEN a running plugin with an indexed vault', () => {
    let session: LiveSession;
    let load: ReturnType<typeof vi.fn>;
    beforeEach(async () => {
        session = new LiveSession();
        await session.start(NOTES);
        const { embedder } = session.scenario;
        load = vi.fn(async () => { (embedder as { loaded: boolean }).loaded = true; throw new Error('stop after the load call'); });
        Object.assign(embedder, { load, teardown: () => { (embedder as { loaded: boolean }).loaded = false; } });
        session.plugin.logger = { append: async () => {}, appendError: async () => {}, deviceId: 'test', producerId: 'test' };
        session.plugin.saveSettings = vi.fn(async () => {});
        embedder.modelCalls.length = 0;
        embedder.embedBatchCalls.length = 0;
    });
    afterEach(() => session.teardown());

    it('WHEN it is turned off THEN the setting is saved', async () => {
        await session.plugin.setSemanticSearch(false);
        expect(session.plugin.settings.semanticSearch).toBe(false);
        expect(session.plugin.saveSettings).toHaveBeenCalledTimes(1);
    });
    it('WHEN it is turned off THEN the model is released', async () => {
        await session.plugin.setSemanticSearch(false);
        expect(session.scenario.embedder.loaded).toBe(false);
    });
    it('WHEN a note is edited while off THEN it is found, and the model is neither loaded nor called', async () => {
        await session.plugin.setSemanticSearch(false);
        await session.editNoteThenOpen(TRACTOR, EDITED, GARDEN);
        await session.settle();
        expect(await session.listed('zephyrquartz')).toEqual([TRACTOR]);
        expect(load).not.toHaveBeenCalled();
        expect(session.scenario.embedder.modelCalls).toEqual([]);
    });
    it('WHEN it is turned on again THEN the note edited meanwhile is embedded without another action', async () => {
        await session.plugin.setSemanticSearch(false);
        await session.editNoteThenOpen(TRACTOR, EDITED, GARDEN);
        await session.settle();
        load.mockImplementation(async () => {
            (session.scenario.embedder as { loaded: boolean }).loaded = true;
            return { actualDevice: 'wasm', dtype: 'q4', coldStartMs: 1, pass: true };
        });
        Object.assign(session.plugin, { warnOnModelIndexDrift: async () => {} });
        await session.plugin.setSemanticSearch(true);
        await vi.waitFor(async () => {
            await session.settle();
            expect(session.scenario.embedder.embedBatchCalls).toEqual([expect.stringContaining('zephyrquartz')]);
        });
    });
});

interface ModalInternals {
    lastQuery: string;
    currentResults: ScoredChunk[];
    runSearch(query: string): Promise<void>;
    toggleSemanticSearch(): void;
    [stubbed: string]: unknown;
}

describe('GIVEN a search window with a query', () => {
    let ensureLoaded: ReturnType<typeof vi.fn>;
    let painted: string[][];
    let modal: ModalInternals;
    beforeEach(async () => {
        await bootNotes(true);
        await s.coldStart();
        ensureLoaded = vi.fn(async () => {});
        painted = [];
        const logger = { append: async () => {}, appendError: async () => {} } as unknown as SeekerLogger;
        modal = new SeekerSearchModal(
            { vault: s.vault, metadataCache: {} } as unknown as App, s.orch, logger,
            { ready: true, ensureLoaded: () => ensureLoaded() as Promise<void> }, s.settings,
            undefined, undefined, undefined, '', null, null, null, null,
            async on => { s.settings.semanticSearch = on; },
        ) as unknown as ModalInternals;
        for (const paint of ['setSearching', 'renderStatus', 'showSearchStatus', 'renderSkeleton']) modal[paint] = vi.fn();
        modal.showEarlyResults = () => false;
        modal.renderResults = (results: ScoredChunk[]) => { painted.push(paths(results)); };
        modal.lastQuery = 'tractor';
        await modal.runSearch('tractor');
    });
    afterEach(() => s.teardown());

    it('WHEN it is switched off THEN the query runs again, by text only', async () => {
        modal.toggleSemanticSearch();
        await vi.waitFor(() => expect(painted).toHaveLength(2));
        expect(painted[1]).toEqual([TRACTOR]);
        expect(ensureLoaded).not.toHaveBeenCalled();
    });
    it('WHEN it is switched off and on THEN the query runs again with the model', async () => {
        modal.toggleSemanticSearch();
        await vi.waitFor(() => expect(painted).toHaveLength(2));
        modal.toggleSemanticSearch();
        await vi.waitFor(() => expect(painted).toHaveLength(3));
        expect(ensureLoaded).toHaveBeenCalledTimes(1);
        expect(s.embedder.embedCalls.length).toBeGreaterThan(1);
    });
});

describe('GIVEN the real embedder while semantic search is off', () => {
    const embedder = new LocalEmbedder(() => false);
    const spec = ACTIVE_MODEL_SPEC;
    it.each<[string, () => Promise<unknown>]>([
        ['init', () => embedder.init()],
        ['load', () => embedder.load(spec, 'wasm')],
        ['recycle', () => embedder.recycle()],
        ['embed', () => embedder.embed('x')],
        ['embedBatch', () => embedder.embedBatch(['x'])],
        ['tokenCounts', () => embedder.tokenCounts(['x'])],
        ['ensureTokenizer', () => embedder.ensureTokenizer(spec)],
        ['appLocalFetch', () => embedder.appLocalFetch('app://x')],
        ['profile', () => embedder.profile([1], [64], 1)],
    ])('WHEN %s is called THEN it refuses', async (_name, call) => {
        await expect(call()).rejects.toBeInstanceOf(SemanticSearchOffError);
    });
});

describe('GIVEN a model load in progress', () => {
    it('WHEN the embedder is torn down THEN the load fails and the model does not count as loaded', async () => {
        const embedder = new LocalEmbedder();
        let runtimeReady!: (init: unknown) => void;
        Object.assign((embedder as unknown as { runner: object }).runner, {
            init: () => new Promise(resolve => { runtimeReady = resolve; }), dispose: () => {},
        });
        const load = embedder.load(ACTIVE_MODEL_SPEC, 'wasm');
        embedder.teardown();
        runtimeReady({ ready: true, error: null });
        await expect(load).rejects.toMatchObject({ code: 'DISPOSED' });
        expect(embedder.loaded).toBe(false);
    });
});
