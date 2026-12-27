// The search window logs how long a query took (query-timing.ts). Tier-2 scenario
// (real modal + SearchOrchestrator + IndexStore).

import 'fake-indexeddb/auto';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import type { App } from 'obsidian';
import { Scenario } from './test-harness/scenario';
import { SeekerSearchModal } from './search-modal';
import { DEFAULT_SETTINGS, type LogEntry, type QueryTimingEntry, type ScoredChunk } from './types';
import type { SeekerLogger } from './logger';

const ID = 'tid_724_e';

interface Modal { scheduleSearch(q: string): void; renderResults(r: ScoredChunk[]): void; armSettle(): void }

let s: Scenario;
let logged: LogEntry[];
let modal: Modal;

beforeEach(async () => {
    s = new Scenario();
    await s.boot({ directMatchRules: [{ pattern: '^tid_.*_e$', field: 'id', simpleSearch: true }] });
    s.vault.write('Tickets/Ticket.md', `---\nid: ${ID}\n---\nretro\n`, 1_000);
    s.vault.write('Work/Roadmap.md', 'plans\n', 2_000);
    await s.coldStart();
    // coldStart leaves its cache warm-up running; instant rows need the frame.
    await vi.waitFor(() => { expect(s.orch.instantResults(ID)).toHaveLength(1); });
    logged = [];
    const logger = { append: async (e: LogEntry) => { logged.push(e); }, appendError: async () => {} } as unknown as SeekerLogger;
    const app = { vault: s.vault, metadataCache: {} } as unknown as App;
    modal = new SeekerSearchModal(app, s.orch, logger, { ready: true, ensureLoaded: async () => {} },
        structuredClone(DEFAULT_SETTINGS)) as unknown as Modal;
    modal.renderResults = () => {};
    modal.armSettle = () => {};
});

afterEach(async () => { await s.teardown(); });

async function timingOf(query: string): Promise<QueryTimingEntry> {
    modal.scheduleSearch(query);
    return vi.waitFor(() => {
        const entry = logged.find((e): e is QueryTimingEntry => e.type === 'query-timing');
        expect(entry).toBeDefined();
        return entry!;
    });
}

describe('GIVEN the search window', () => {
    it.each([
        { query: ID, kind: 'frontmatter', modelFree: true },
        { query: 'Roadmap', kind: 'file-name', modelFree: false },
    ])('WHEN $query is searched THEN its $kind timing is logged with the instant rows', async ({ query, kind, modelFree }) => {
        expect(await timingOf(query)).toMatchObject({
            kind, modelFree, completed: true, firstRowsSource: 'instant',
            firstRowsMs: expect.any(Number), searchMs: expect.any(Number), fullResultsMs: expect.any(Number),
        });
    });

    it('WHEN a filter excludes the named file THEN the query is timed as semantic', async () => {
        expect((await timingOf('Roadmap path:"Tickets/*"')).kind).toBe('semantic');
    });

    it('WHEN the rows could not be listed on the keystroke THEN their source is late', async () => {
        vi.spyOn(s.orch, 'instantResults').mockReturnValueOnce(null);
        expect((await timingOf('Roadmap')).firstRowsSource).toBe('late');
    });

    it('WHEN only a superseded search answered THEN the unfinished query has no search time', async () => {
        const answers: Array<() => void> = [];
        const search = s.orch.search.bind(s.orch);
        const spy = vi.spyOn(s.orch, 'search').mockImplementation(async (q, topK) => {
            const result = await search(q, topK);
            await new Promise<void>(resolve => answers.push(resolve));
            return result;
        });
        modal.scheduleSearch('Roadmap');
        await vi.waitFor(() => { expect(answers).toHaveLength(1); });
        modal.scheduleSearch('Roadmap ');
        answers[0]();
        await vi.waitFor(() => { expect(spy).toHaveBeenCalledTimes(2); });
        expect((await timingOf('')).searchMs).toBeNull();
    });

    it('WHEN a query is timed THEN the entry holds no query text', async () => {
        expect(JSON.stringify(await timingOf('Roadmap'))).not.toContain('Roadmap');
    });
});
