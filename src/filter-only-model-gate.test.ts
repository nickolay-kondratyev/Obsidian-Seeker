// Model-load gating: filter-only queries run the model-free browse without
// loading or waiting for the embedding model; free-text queries load it lazily
// (one attempt shared by concurrent searches) before searching. Tier-2 for the
// modal (REAL SeekerSearchModal + REAL SearchOrchestrator/IndexStore scenario),
// plus a plugin wiring test for ensureModelLoadedForQuery.

import 'fake-indexeddb/auto';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import type { App } from 'obsidian';
import { Scenario } from './test-harness/scenario';
import { SeekerSearchModal } from './search-modal';
import { DEFAULT_SETTINGS, type FilterContext, type ScoredChunk, type SeekerSettings } from './types';
import type { SeekerLogger } from './logger';
import type { SearchOrchestrator } from './search';
import { parseQuery } from './query-parser';
import { compileDirectMatchRules, simpleSearchKeys } from './direct-match';
import SeekerPlugin from './main';

const ONE_DAY_MS = 86_400_000;
const NOW_MS = new Date(2026, 9, 30, 12).getTime();
const TOKEN = 'zephyrquartz';
const RECENT_TAG = 'RecentTag.md';
const OLDER_TAG = 'OlderTag.md';
const UNTAGGED = 'Untagged.md';

// The private modal surface the tests drive, reached through a cast because
// onOpen needs the full Obsidian DOM/field runtime.
interface ModalInternals {
    runSearch(query: string): Promise<void>;
    setSearching(): void;
    renderStatus(msg: string): void;
    renderResults(results: ScoredChunk[]): void;
    beginInFlight(): void;
    endInFlight(): void;
}

interface GateHarness {
    modal: ModalInternals;
    ensureLoaded: ReturnType<typeof vi.fn>;
    rendered: ScoredChunk[][];
    statuses: string[];
}

let s: Scenario;

function makeModal(
    ensureLoaded: ReturnType<typeof vi.fn>,
    settingsOverride: Partial<SeekerSettings> = {},
): GateHarness {
    const rendered: ScoredChunk[][] = [];
    const statuses: string[] = [];
    const app = { vault: s.vault, metadataCache: {} } as unknown as App;
    const logger = { append: vi.fn(async () => {}), appendError: vi.fn(async () => {}) } as unknown as SeekerLogger;
    const settings: SeekerSettings = { ...structuredClone(DEFAULT_SETTINGS), ...settingsOverride };
    const modal = new SeekerSearchModal(
        app,
        s.orch,
        logger,
        { ready: false, ensureLoaded: () => ensureLoaded() },
        settings,
    ) as unknown as ModalInternals;
    // Stop DOM work: assert on what the modal decided to paint instead.
    modal.setSearching = vi.fn();
    modal.renderStatus = vi.fn((msg: string) => { statuses.push(msg); });
    modal.renderResults = vi.fn((results: ScoredChunk[]) => { rendered.push(results); });
    modal.beginInFlight = vi.fn();
    modal.endInFlight = vi.fn();
    return { modal, ensureLoaded, rendered, statuses };
}

describe('GIVEN a cold model and an indexed vault with tagged notes', () => {
    beforeEach(async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(NOW_MS);
        s = new Scenario();
        await s.boot({ recencyEpsilon: 0, openedAfterIncludesModified: false });
        s.vault.write(RECENT_TAG, `${TOKEN} recent #action`, NOW_MS - 4 * 3_600_000);
        s.vault.write(OLDER_TAG, `${TOKEN} older #action`, NOW_MS - 2 * ONE_DAY_MS);
        s.vault.write(UNTAGGED, `${TOKEN} untagged`, NOW_MS - 1_000);
        await s.coldStart();
        // Open times run OPPOSITE to mtimes: tag + opened-after must order by mtime.
        s.orch.setOpenHistory({
            lastOpenedMs: path =>
                path === OLDER_TAG ? NOW_MS - 1_000
                : path === RECENT_TAG ? NOW_MS - 3 * ONE_DAY_MS
                : undefined,
            refresh: async () => {},
        });
        s.embedder.embedCalls.length = 0;
    });
    afterEach(async () => { await s.teardown(); vi.useRealTimers(); });

    it('WHEN runSearch gets a tag-only query THEN the model is not loaded and results are painted', async () => {
        const ensureLoaded = vi.fn(async () => {});
        const h = makeModal(ensureLoaded);

        await h.modal.runSearch('#action');

        expect(ensureLoaded).not.toHaveBeenCalled();
        expect(h.statuses).toEqual([]);
        expect(h.rendered).toHaveLength(1);
        expect(h.rendered[0].map(r => r.note_path)).toEqual([RECENT_TAG, OLDER_TAG]);
        expect(h.rendered[0].every(r => r.score === 0)).toBe(true);
        expect(s.embedder.embedCalls).toEqual([]);
    });

    it('WHEN runSearch gets opened-after: with a tag THEN the model is not loaded and live-mtime order is painted', async () => {
        const ensureLoaded = vi.fn(async () => {});
        const h = makeModal(ensureLoaded);

        await h.modal.runSearch('opened-after:7d #action');

        expect(ensureLoaded).not.toHaveBeenCalled();
        expect(h.statuses).toEqual([]);
        expect(h.rendered).toHaveLength(1);
        expect(h.rendered[0].map(r => r.note_path)).toEqual([RECENT_TAG, OLDER_TAG]);
        expect(s.embedder.embedCalls).toEqual([]);
    });

    it('WHEN a previous model load failed THEN a filter-only query still paints without a new load attempt', async () => {
        const ensureLoaded = vi.fn(async () => { throw new Error('offline'); });
        const h = makeModal(ensureLoaded);

        await h.modal.runSearch('some words');
        expect(ensureLoaded).toHaveBeenCalledTimes(1);
        expect(h.rendered).toEqual([]);
        expect(h.statuses.some(msg => msg.includes('Model load failed'))).toBe(true);
        const statusCountAfterFailure = h.statuses.length;

        await h.modal.runSearch('#action');

        expect(ensureLoaded).toHaveBeenCalledTimes(1);
        expect(h.statuses).toHaveLength(statusCountAfterFailure);
        expect(h.rendered).toHaveLength(1);
        expect(h.rendered[0].map(r => r.note_path)).toEqual([RECENT_TAG, OLDER_TAG]);
        expect(s.embedder.embedCalls).toEqual([]);
    });

    it('WHEN concurrent free-text searches start during a cold load THEN ensureLoaded is called once before searching', async () => {
        let resolveLoad: (() => void) | undefined;
        const ensureLoaded = vi.fn(() => new Promise<void>(resolve => { resolveLoad = resolve; }));
        const searchSpy = vi.spyOn(s.orch, 'search');
        const h = makeModal(ensureLoaded);

        const first = h.modal.runSearch('some words');
        const second = h.modal.runSearch('other words');
        expect(ensureLoaded).toHaveBeenCalledTimes(1);

        resolveLoad!();
        await Promise.all([first, second]);

        expect(ensureLoaded).toHaveBeenCalledTimes(1);
        expect(searchSpy).toHaveBeenCalledTimes(1);
        expect(searchSpy.mock.calls[0][0]).toBe('other words');
        expect(ensureLoaded.mock.invocationCallOrder[0]).toBeLessThan(searchSpy.mock.invocationCallOrder[0]);
        expect(h.rendered).toHaveLength(1);
        expect(h.rendered[0].length).toBeGreaterThan(0);
    });
});

interface PluginGateInternals {
    ensureModelLoaded(): Promise<void>;
    ensureModelLoadedForQuery(orchestrator: SearchOrchestrator, query: string): Promise<void>;
}

const SIMPLE_ID = 'tid_724_e';
const ID_NOTE = 'IdNote.md';
const MENTION_NOTE = 'Mention.md';
const PLAIN_NOTE = 'Plain.md';
const SIMPLE_RULE = [{ pattern: '^tid_.*_e$', field: 'id', simpleSearch: true }];

describe('GIVEN a cold model and simple search enabled for the ticket rule', () => {
    beforeEach(async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(NOW_MS);
        s = new Scenario();
        await s.boot({ directMatchRules: SIMPLE_RULE });
        s.vault.write(ID_NOTE, `---\nid: ${SIMPLE_ID}\n---\nretro about gardening\n`, NOW_MS - 3_000);
        s.vault.write(MENTION_NOTE, `follow up on ${SIMPLE_ID}\n`, NOW_MS - 2_000);
        s.vault.write(PLAIN_NOTE, 'plain note\n', NOW_MS - 1_000);
        await s.coldStart();
        s.embedder.embedCalls.length = 0;
    });
    afterEach(async () => { await s.teardown(); vi.useRealTimers(); });

    it('WHEN runSearch gets an id-only query THEN the model is not loaded, no embed runs, and pinned/mention rows paint', async () => {
        const ensureLoaded = vi.fn(async () => {});
        const h = makeModal(ensureLoaded, { directMatchRules: SIMPLE_RULE });

        await h.modal.runSearch(SIMPLE_ID);

        expect(ensureLoaded).not.toHaveBeenCalled();
        expect(h.statuses).toEqual([]);
        expect(h.rendered).toHaveLength(1);
        expect(h.rendered[0].map(r => r.note_path)).toEqual([ID_NOTE, MENTION_NOTE, PLAIN_NOTE]);
        expect(h.rendered[0][0].directMatch).toEqual({ field: 'id', value: SIMPLE_ID });
        expect(h.rendered[0][1].mention).toBe(SIMPLE_ID);
        expect(s.embedder.embedCalls).toEqual([]);
    });

    it('WHEN a previous model load failed THEN an id-only query still paints without a new load attempt', async () => {
        const ensureLoaded = vi.fn(async () => { throw new Error('offline'); });
        const h = makeModal(ensureLoaded, { directMatchRules: SIMPLE_RULE });

        await h.modal.runSearch('some words');
        expect(ensureLoaded).toHaveBeenCalledTimes(1);
        expect(h.statuses.some(msg => msg.includes('Model load failed'))).toBe(true);
        const statusCountAfterFailure = h.statuses.length;

        await h.modal.runSearch(SIMPLE_ID);

        expect(ensureLoaded).toHaveBeenCalledTimes(1);
        expect(h.statuses).toHaveLength(statusCountAfterFailure);
        expect(h.rendered).toHaveLength(1);
        expect(h.rendered[0].map(r => r.note_path)).toEqual([ID_NOTE, MENTION_NOTE, PLAIN_NOTE]);
        expect(s.embedder.embedCalls).toEqual([]);
    });

    it('WHEN the id rides along with extra words THEN the model is loaded before searching', async () => {
        const ensureLoaded = vi.fn(async () => {});
        const h = makeModal(ensureLoaded, { directMatchRules: SIMPLE_RULE });

        await h.modal.runSearch(`${SIMPLE_ID} gardening`);

        expect(ensureLoaded).toHaveBeenCalledTimes(1);
        expect(h.rendered).toHaveLength(1);
    });
});

describe('GIVEN SeekerPlugin gating the model load on the query', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(NOW_MS);
    });
    afterEach(() => { vi.useRealTimers(); });

    // Real classifiers (parseQuery + simpleSearchKeys), with the same runtime
    // context buildFilterContext supplies (nowMs makes `opened-after:7d` resolve)
    // and the default ticket rule switched ON.
    const orchestrator = {
        isModelFreeQuery: (query: string): boolean => {
            if (!query.trim()) return false;
            const ctx: FilterContext = {
                dateField: { key: 'modified', createdProp: 'created' },
                nowMs: Date.now(),
                numericKeys: new Set<string>(),
            };
            const { cleanedQuery } = parseQuery(query, ctx);
            if (cleanedQuery === '') return true;
            return simpleSearchKeys(
                cleanedQuery,
                compileDirectMatchRules([{ pattern: '^tid_.*_e$', field: 'id', simpleSearch: true }]),
            ) !== null;
        },
    } as unknown as SearchOrchestrator;

    function pluginWithStubbedLoad(): { plugin: PluginGateInternals; ensureModelLoaded: ReturnType<typeof vi.spyOn> } {
        const plugin = new SeekerPlugin(
            { vault: {} } as never,
            { id: 'seeker', dir: '.obsidian/plugins/seeker' } as never,
        ) as unknown as PluginGateInternals;
        const ensureModelLoaded = vi.spyOn(plugin, 'ensureModelLoaded').mockResolvedValue(undefined);
        return { plugin, ensureModelLoaded };
    }

    it.each(['#action', 'opened-after:7d #action', SIMPLE_ID])('WHEN ensureModelLoadedForQuery gets model-free %s THEN it skips ensureModelLoaded', async query => {
        const { plugin, ensureModelLoaded } = pluginWithStubbedLoad();

        await plugin.ensureModelLoadedForQuery(orchestrator, query);

        expect(ensureModelLoaded).not.toHaveBeenCalled();
    });

    it.each(['fix action', `${SIMPLE_ID} gardening`])('WHEN ensureModelLoadedForQuery gets embedding query %s THEN it calls ensureModelLoaded', async query => {
        const { plugin, ensureModelLoaded } = pluginWithStubbedLoad();

        await plugin.ensureModelLoadedForQuery(orchestrator, query);

        expect(ensureModelLoaded).toHaveBeenCalledTimes(1);
    });
});
