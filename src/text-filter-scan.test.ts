// The body scan behind `filter:word` / `-term` reads only the notes the other filters
// leave, and stops when the query is superseded. Tier-2 scenario (real
// SearchOrchestrator + IndexStore).

import 'fake-indexeddb/auto';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { Platform, type App } from 'obsidian';
import { Scenario } from './test-harness/scenario';
import { SeekerSearchModal } from './search-modal';
import { DEFAULT_SETTINGS } from './types';
import type { SeekerLogger } from './logger';

const MTIME = 1_700_000_000_000;
// Two chunks: the property is on both, each word only in one of them.
const SPLIT = 'Work/Split.md';
const SPLIT_BODY = '---\nstatus: open\n---\n# One\n\nmarigold text\n\n# Two\n\nthistle text\n';
const OTHER_WORK = 'Work/Other.md';
// More than two read batches (TEXT_SCAN_BODY_BATCH).
const PLAIN_COUNT = 600;

interface Internals {
    warming: boolean;
    store: { getBodiesMap(ids: string[]): Promise<Map<string, string>> };
    frameCache: { orderedChunks: Array<{ note_path: string; chunk_id: string }> };
}

let s: Scenario;
const internals = (): Internals => s.orch as unknown as Internals;
const spyReads = () => vi.spyOn(internals().store, 'getBodiesMap');
const found = async (query: string): Promise<string[]> =>
    (await s.orch.search(query)).results.map(r => r.note_path).sort();

// Runs `onFirstRead` while the first batch of bodies is being read.
function duringFirstRead(onFirstRead: () => void) {
    const read = internals().store.getBodiesMap.bind(internals().store);
    let isFirst = true;
    return spyReads().mockImplementation(async ids => {
        const bodies = await read(ids);
        if (isFirst) { isFirst = false; onFirstRead(); }
        return bodies;
    });
}

beforeEach(async () => {
    s = new Scenario();
    await s.boot();
    s.vault.write(SPLIT, SPLIT_BODY, MTIME);
    s.vault.write(OTHER_WORK, '---\nstatus: open\n---\nmarigold only\n', MTIME);
    for (let i = 0; i < PLAIN_COUNT; i++) s.vault.write(`Plain/${i}.md`, `marigold note ${i}\n`, MTIME);
    await s.coldStart();
    // coldStart leaves its cache warm-up running, which reads bodies too.
    await vi.waitFor(() => { expect(internals().warming).toBe(false); });
});
afterEach(async () => { vi.restoreAllMocks(); await s.teardown(); });

describe('GIVEN a filter that leaves few notes', () => {
    it.each(['filter:marigold', '-thistle'])('WHEN %s is added THEN only bodies of those notes are read', async textFilter => {
        const read = spyReads();
        await s.orch.search(`path:"Work/*" ${textFilter}`);
        const pathOf = new Map(internals().frameCache.orderedChunks.map(c => [c.chunk_id, c.note_path]));
        const readPaths = new Set(read.mock.calls.flatMap(([ids]) => ids).map(id => pathOf.get(id)));
        expect([...readPaths].sort()).toEqual([OTHER_WORK, SPLIT]);
    });

    it.each([
        ['path:"Work/*" filter:marigold filter:thistle', [SPLIT]],
        ['[status:open] -thistle', [OTHER_WORK]],
        ['path:"Work/*" filter:marigold -thistle', [OTHER_WORK]],
    ])('WHEN %s is searched THEN each note is judged by all its chunks', async (query, expected) => {
        expect(await found(query)).toEqual(expected);
    });

    it('WHEN a note was deleted THEN it is not listed', async () => {
        await s.del(SPLIT);
        expect(await found('path:"Work/*" filter:marigold')).toEqual([OTHER_WORK]);
    });
});

describe('GIVEN a text filter over the whole vault', () => {
    it('WHEN nothing supersedes it THEN every batch is judged', async () => {
        expect((await s.orch.search('filter:marigold', PLAIN_COUNT * 2)).results).toHaveLength(PLAIN_COUNT + 2);
    });

    it.each(['search', 'lateInstantResults'] as const)('WHEN %s is aborted during the scan THEN it rejects and reads no more', async method => {
        const abort = new AbortController();
        const read = duringFirstRead(() => abort.abort());
        const outcome = method === 'search'
            ? s.orch.search('filter:marigold', 10, undefined, abort.signal)
            : s.orch.lateInstantResults('filter:marigold', 10, abort.signal);
        await expect(outcome).rejects.toThrow('aborted');
        expect(read).toHaveBeenCalledTimes(1);
    });

    it('WHEN the query is already superseded THEN no bulk read starts', async () => {
        const { chunkTexts } = s.orch as unknown as { chunkTexts: { loadInBulk(): Promise<void> } };
        const bulk = vi.spyOn(chunkTexts, 'loadInBulk');
        await s.orch.search('filter:marigold', 10, undefined, AbortSignal.abort()).catch(() => {});
        expect(bulk).not.toHaveBeenCalled();
    });
});

describe('GIVEN a text filter that already ran', () => {
    const readIds = (read: ReturnType<typeof spyReads>) => read.mock.calls.flatMap(([ids]) => ids);
    const pathsRead = (read: ReturnType<typeof spyReads>) => {
        const pathOf = new Map(internals().frameCache.orderedChunks.map(c => [c.chunk_id, c.note_path]));
        return [...new Set(readIds(read).map(id => pathOf.get(id)))];
    };
    // Without the result rows' own reads, which come after the scan.
    const scanReads = async (query: string) => {
        const read = spyReads();
        await s.orch.lateInstantResults(query);
        return pathsRead(read);
    };

    beforeEach(async () => { await s.orch.search('filter:marigold'); });
    afterEach(() => { Platform.isMobile = false; });

    it.each(['filter:thistle', '-thistle'])('WHEN %s follows THEN no body is read again', async query => {
        expect(await scanReads(query)).toEqual([]);
    });

    it('WHEN a note was edited THEN only its text is read, and judged as it is now', async () => {
        s.vault.write(OTHER_WORK, '---\nstatus: open\n---\nthistle now\n', MTIME + 1);
        await s.reconcile();
        await vi.waitFor(() => { expect(internals().warming).toBe(false); });
        expect(await scanReads('filter:marigold')).toEqual([OTHER_WORK]);
        expect(await found('path:"Work/*" filter:marigold')).toEqual([SPLIT]);
        expect(await found('path:"Work/*" filter:thistle')).toEqual([OTHER_WORK, SPLIT]);
    });

    it('WHEN the device is a phone THEN bodies are read again, not kept', async () => {
        Platform.isMobile = true;
        expect((await scanReads('filter:thistle')).length).toBe(PLAIN_COUNT + 2);
    });
});

describe('GIVEN the search log', () => {
    it('WHEN a text filter ran THEN its entry says how much text was judged', async () => {
        const { entry } = await s.orch.search('path:"Work/*" filter:marigold');
        expect(entry.textScan).toEqual({ candidateNotes: 2, candidateChunks: 2, readMs: expect.any(Number), matchMs: expect.any(Number) });
    });

    it('WHEN the query has no text filter THEN the entry has no scan', async () => {
        expect((await s.orch.search('path:"Work/*"')).entry.textScan).toBeUndefined();
    });
});

describe('GIVEN a note that is re-indexed during the scan', () => {
    // The first read is held until the note is changed and the delta is applied.
    function editDuringFirstRead() {
        const read = internals().store.getBodiesMap.bind(internals().store);
        let isFirst = true;
        spyReads().mockImplementation(async ids => {
            if (isFirst) {
                isFirst = false;
                s.vault.write(SPLIT, `${SPLIT_BODY}\nmore\n`, MTIME + 1);
                await s.reconcile();
            }
            return read(ids);
        });
    }

    it.each(['-thistle', 'path:"Work/*" -thistle'])('WHEN %s is searched THEN the note with the word is not listed', async query => {
        editDuringFirstRead();
        const paths = (await s.orch.search(query, PLAIN_COUNT * 2)).results.map(r => r.note_path);
        expect(paths).not.toContain(SPLIT);
    });
});

describe('GIVEN the search window scanning for a text filter', () => {
    interface Modal {
        lastQuery: string;
        scheduleSearch(q: string): void;
        runSearch(q: string): Promise<void>;
        renderResults(r: unknown[]): void;
        renderStatus(text: string): void;
        renderSkeleton(): void;
        renderEmpty(): void;
        armSettle(): void;
        onClose(): void;
    }
    let statuses: string[];
    let appendError: ReturnType<typeof vi.fn>;
    let modal: Modal;

    beforeEach(() => {
        statuses = [];
        appendError = vi.fn(async () => {});
        const logger = { append: async () => {}, appendError } as unknown as SeekerLogger;
        modal = new SeekerSearchModal({ vault: s.vault, metadataCache: {} } as unknown as App, s.orch, logger,
            { ready: true, ensureLoaded: async () => {} }, structuredClone(DEFAULT_SETTINGS)) as unknown as Modal;
        modal.renderResults = () => {};
        modal.renderSkeleton = () => {};
        modal.renderEmpty = () => {};
        modal.renderStatus = text => { statuses.push(text); };
        modal.armSettle = () => {};
    });

    it.each([
        ['another key is typed', () => { modal.scheduleSearch('filter:marigolds'); }],
        ['the box is cleared', () => { modal.scheduleSearch(''); }],
        ['the window closes', () => { modal.onClose(); }],
    ])('WHEN %s THEN both scans stop, with no error shown or logged', async (_, supersede) => {
        modal.lastQuery = 'filter:marigold';
        const read = duringFirstRead(supersede);
        await modal.runSearch('filter:marigold');
        // The search and the late instant results scan: together they read less than one whole scan.
        const bodiesRead = read.mock.calls.reduce((n, [ids]) => n + ids.length, 0);
        expect([bodiesRead < PLAIN_COUNT, statuses.filter(t => t.startsWith('Error')), appendError.mock.calls])
            .toEqual([true, [], []]);
    });
});
