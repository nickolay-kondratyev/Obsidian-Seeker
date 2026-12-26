// Exact id searches are fast: direct matches list on the keystroke, before the debounce,
// the model and a running index update, and simple search reads only the note bodies
// that can mention the id. Tier-2 scenario (real SearchOrchestrator + IndexStore).

import 'fake-indexeddb/auto';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import type { App } from 'obsidian';
import { Scenario } from './test-harness/scenario';
import { SeekerSearchModal } from './search-modal';
import { DEFAULT_SETTINGS, type ScoredChunk } from './types';
import type { SeekerLogger } from './logger';

const ID = 'tid_724_e';
const TICKET = 'Tickets/Ticket.md';
const MENTION = 'Work/Mention.md';
const PLAIN_COUNT = 20;

interface Internals {
    frameCache: unknown;
    bm25Cache: unknown;
    warming: boolean;
    coord: { currentDelta: Promise<void> | null };
    store: { getBodiesMap(ids: string[]): Promise<Map<string, string>> };
}

let s: Scenario;
const internals = (): Internals => s.orch as unknown as Internals;
const paths = (rows: ScoredChunk[] | null): string[] | undefined => rows?.map(r => r.note_path);

async function boot(simpleSearch: boolean): Promise<void> {
    s = new Scenario();
    await s.boot({ directMatchRules: [{ pattern: '^tid_.*_e$', field: 'id', simpleSearch }] });
    s.vault.write(TICKET, `---\nid: ${ID}\n---\nretro #action\n`, 1_000);
    s.vault.write(MENTION, `follow up on \`${ID}\`\n`, 2_000);
    for (let i = 0; i < PLAIN_COUNT; i++) s.vault.write(`Plain/${i}.md`, `plain note ${i}\n`, 3_000 + i);
    await s.coldStart();
    // coldStart leaves its cache warm-up running.
    await vi.waitFor(() => { expect([internals().warming, internals().bm25Cache !== null]).toEqual([false, true]); });
}

async function bodiesReadBy(query: string): Promise<number> {
    const read = vi.spyOn(internals().store, 'getBodiesMap');
    await s.orch.search(query, 2); // 2 result rows, so the rest is the scan
    return read.mock.calls.reduce((n, [ids]) => n + ids.length, 0);
}

afterEach(async () => { vi.restoreAllMocks(); await s.teardown(); });

describe.each([true, false])('GIVEN a warm index and simple search = %s', simple => {
    beforeEach(() => boot(simple));

    it('WHEN an id is typed THEN its note is listed synchronously, marked as a direct match', () => {
        expect(s.orch.instantResults(ID)?.map(r => [r.note_path, r.directMatch?.value])).toEqual([[TICKET, ID]]);
    });

    it('WHEN an index update is running THEN the note is still listed at once', () => {
        internals().coord.currentDelta = new Promise(() => {});
        const listed = paths(s.orch.instantResults(ID));
        internals().coord.currentDelta = null;
        expect(listed).toEqual([TICKET]);
    });

    it('WHEN a filter excludes the note THEN it is not listed', () => {
        expect(s.orch.instantResults(`${ID} #other`)).toEqual([]);
    });

    it('WHEN the note file was deleted THEN it is not listed', () => {
        s.vault.remove(TICKET);
        expect(s.orch.instantResults(ID)).toEqual([]);
    });

    it.each([['-retro', []], ['-absent', [TICKET]]])('WHEN the text filter %s needs the note text THEN the late rows obey it', async (filter, expected) => {
        const query = `${ID} ${filter}`;
        expect([s.orch.instantResults(query), paths(await s.orch.lateInstantResults(query))]).toEqual([null, expected]);
    });
});

describe('GIVEN simple search', () => {
    beforeEach(() => boot(true));

    it('WHEN the word index is warm THEN only the mentioning body is scanned', async () => {
        expect(await bodiesReadBy(ID)).toBe(1 + 2); // the mention + the 2 rows' snippets
    });

    it('WHEN the word index is cold THEN every other body is scanned and the results are the same', async () => {
        const warm = paths((await s.orch.search(ID)).results);
        internals().bm25Cache = null;
        const scanned = await bodiesReadBy(ID);
        expect([scanned, paths((await s.orch.search(ID)).results)]).toEqual([1 + PLAIN_COUNT + 2, warm]);
    });
});

describe('GIVEN the search window', () => {
    interface Modal { scheduleSearch(q: string): void; runSearch(q: string): Promise<void>; renderResults(r: ScoredChunk[]): void; armSettle(): void }
    let painted: string[][];

    function makeModal(): Modal {
        painted = [];
        const logger = { append: async () => {}, appendError: async () => {} } as unknown as SeekerLogger;
        const modal = new SeekerSearchModal({ vault: s.vault, metadataCache: {} } as unknown as App, s.orch, logger,
            { ready: false, ensureLoaded: () => new Promise<void>(() => {}) }, structuredClone(DEFAULT_SETTINGS)) as unknown as Modal;
        modal.renderResults = rows => { painted.push(rows.map(r => r.note_path)); };
        modal.armSettle = () => {};
        return modal;
    }

    it('WHEN an id is typed in simple search THEN the direct match paints at once and the search skips the debounce', async () => {
        await boot(true);
        const modal = makeModal();
        const run = vi.spyOn(modal, 'runSearch');
        modal.scheduleSearch(ID);
        expect([painted[0], run.mock.calls]).toEqual([[TICKET], [[ID]]]);
        await run.mock.results[0].value;
    });

    it('WHEN the index is still cold and the model never loads THEN the direct match is painted late', async () => {
        await boot(false);
        internals().frameCache = null;
        makeModal().scheduleSearch(ID); // the search runs after the debounce
        await vi.waitFor(() => { expect(painted).toEqual([[TICKET]]); });
    });
});
