// Simple search (ticket-id mention search + special mention ranking) through the
// REAL search path — tier-2 scenario (real SearchOrchestrator + IndexStore on
// fake-indexeddb, FakeVault, recording fake embedder). With the simple-search
// toggle ON for the default ticket rule, a query that is only a matching id
// (+ filters) lists notes that mention the id WITHOUT embedding: exact
// frontmatter direct matches first, then mentions, then the rest.

import 'fake-indexeddb/auto';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { Scenario } from './test-harness/scenario';
import type { DirectMatchRule } from './direct-match';

const ONE_DAY_MS = 86_400_000;
// Local noon, so relative day bounds never sit on a DST/midnight edge.
const NOW_MS = new Date(2026, 9, 30, 12).getTime();
const ID = 'tid_724_e';

const PINNED = 'Tickets/Ticket.md';
const MENTION_NEW = 'Work/Action.md';
const MENTION_PROP = 'Work/Related.md';
const MENTION_OLD = 'Work/Note.md';
const TITLE_MENTION = 'tid_724_e.md';
const MULTI_CHUNK = 'Work/Long.md';
const NOT_MENTION = 'Work/Other.md';
const PLAIN = 'Work/Plain.md';

const SIMPLE_RULE: DirectMatchRule[] = [
    { pattern: '^tid_.*_e$', field: 'id', simpleSearch: true },
];
const HYBRID_RULE: DirectMatchRule[] = [
    { pattern: '^tid_.*_e$', field: 'id', simpleSearch: false },
];

let s: Scenario;

function writeCorpus(): void {
    s.vault.write(PINNED, `---\nid: ${ID}\n---\nretro meeting about gardening\n`, NOW_MS - 10 * ONE_DAY_MS);
    s.vault.write(MENTION_NEW, `follow up on ${ID} before Friday #action\n`, NOW_MS - 3_600_000);
    s.vault.write(MENTION_PROP, `---\nrelated: ${ID}\n---\nno mention in this text #action\n`, NOW_MS - 2 * ONE_DAY_MS);
    s.vault.write(MENTION_OLD, `another note about ${ID} #action\n`, NOW_MS - 3 * ONE_DAY_MS);
    s.vault.write(TITLE_MENTION, 'nothing in the body mentions any id\n', NOW_MS - 4 * ONE_DAY_MS);
    s.vault.write(MULTI_CHUNK, `# Intro\n\ngardening notes only.\n\n# Details\n\nthe ticket ${ID} is discussed here.\n`, NOW_MS - 7 * ONE_DAY_MS);
    s.vault.write(NOT_MENTION, 'mentions tid_724_e2 only, not the id #action\n', NOW_MS - 5 * ONE_DAY_MS);
    s.vault.write(PLAIN, 'garden notes #action\n', NOW_MS - 6 * ONE_DAY_MS);
}

async function bootWith(rules: DirectMatchRule[]): Promise<void> {
    s = new Scenario();
    await s.boot({ recencyEpsilon: 0, openedAfterIncludesModified: false, directMatchRules: rules });
    writeCorpus();
    await s.coldStart();
    s.embedder.embedCalls.length = 0;
}

async function notePaths(query: string): Promise<string[]> {
    const { results } = await s.orch.search(query);
    return results.map(r => r.note_path);
}

describe('GIVEN a vault with simple search enabled for the ticket rule', () => {
    beforeEach(async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(NOW_MS);
        await bootWith(SIMPLE_RULE);
    });
    afterEach(async () => { await s.teardown(); vi.useRealTimers(); });

    it('WHEN notes were opened THEN the order stays by note date, unlike a filter-only query', async () => {
        const unopened = (await s.orch.search(ID)).results.map(r => r.note_path);
        s.orch.setOpenHistory({ lastOpenedMs: path => (path === PLAIN || path === MENTION_OLD ? NOW_MS : undefined), refresh: async () => {} });
        expect((await s.orch.search(ID)).results.map(r => r.note_path)).toEqual(unopened);
    });

    it('WHEN searching the id THEN no query embed runs and the pinned, mention, and rest groups are ordered', async () => {
        const { results } = await s.orch.search(ID);
        expect(results.map(r => r.note_path)).toEqual([
            PINNED,
            MENTION_NEW,
            MENTION_PROP,
            MENTION_OLD,
            TITLE_MENTION,
            MULTI_CHUNK,
            NOT_MENTION,
            PLAIN,
        ]);
        expect(s.embedder.embedCalls).toEqual([]);
    });

    it('WHEN searching the id THEN the exact frontmatter note stays first with the direct-match marker', () => {
        return s.orch.search(ID).then(({ results }) => {
            expect(results[0].directMatch).toEqual({ field: 'id', value: ID });
            expect(results[0].mention).toBeUndefined();
        });
    });

    it('WHEN searching the id THEN mention rows carry the mention id (title, body, property, later chunk)', () => {
        return s.orch.search(ID).then(({ results }) => {
            const mentions = results.filter(r => r.mention !== undefined).map(r => [r.note_path, r.mention]);
            expect(mentions).toEqual([
                [MENTION_NEW, ID],
                [MENTION_PROP, ID],
                [MENTION_OLD, ID],
                [TITLE_MENTION, ID],
                [MULTI_CHUNK, ID],
            ]);
        });
    });

    it('WHEN a mention is in a later chunk THEN the mention row shows the chunk that mentions it', () => {
        return s.orch.search(ID).then(({ results }) => {
            const multi = results.find(r => r.note_path === MULTI_CHUNK);
            expect(multi?.mention).toBe(ID);
            expect(multi?.snippet).toContain(ID);
        });
    });

    it('WHEN searching the id THEN rows that do not mention it have no marker and all rows are unscored', async () => {
        const { results } = await s.orch.search(ID);
        expect(results.filter(r => r.note_path === NOT_MENTION || r.note_path === PLAIN)
            .every(r => r.mention === undefined && r.directMatch === undefined)).toBe(true);
        expect(results.every(r => r.score === 0)).toBe(true);
    });

    it('WHEN a path filter excludes the pinned note THEN the filter applies and mentions stay first', async () => {
        const { results } = await s.orch.search(`${ID} path:"Work/*"`);
        expect(results.map(r => r.note_path)).toEqual([MENTION_NEW, MENTION_PROP, MENTION_OLD, MULTI_CHUNK, NOT_MENTION, PLAIN]);
        expect(results.some(r => r.directMatch)).toBe(false);
        expect(s.embedder.embedCalls).toEqual([]);
    });

    it('WHEN a tag filter is added THEN only tagged notes are listed and the model is not loaded', async () => {
        const { results } = await s.orch.search(`${ID} #action`);
        expect(results.map(r => r.note_path)).toEqual([MENTION_NEW, MENTION_PROP, MENTION_OLD, NOT_MENTION, PLAIN]);
        expect(results.slice(0, 3).every(r => r.mention === ID)).toBe(true);
        expect(s.embedder.embedCalls).toEqual([]);
    });

    it('WHEN a -term excludes a note THEN it is absent and the id-only query still skips the model', async () => {
        const paths = await notePaths(`${ID} -gardening`);
        expect(paths).not.toContain(PINNED);
        expect(paths).not.toContain(MULTI_CHUNK);
        expect(s.embedder.embedCalls).toEqual([]);
    });

    it('WHEN a date filter is added THEN it applies to the simple-search results', async () => {
        const { results } = await s.orch.search(`${ID} after:2026-10-29`);
        expect(results.map(r => r.note_path)).toEqual([MENTION_NEW]);
        expect(s.embedder.embedCalls).toEqual([]);
    });

    it('WHEN opened-after: is added THEN only notes matching the open history are listed', async () => {
        s.orch.setOpenHistory({
            lastOpenedMs: path => path === MENTION_OLD ? NOW_MS - 1_000 : undefined,
            refresh: async () => {},
        });
        const { results } = await s.orch.search(`${ID} opened-after:7d`);
        expect(results.map(r => r.note_path)).toEqual([MENTION_OLD]);
        expect(results[0].mention).toBe(ID);
        expect(s.embedder.embedCalls).toEqual([]);
    });

    it('WHEN topK is reached THEN the pinned and mention rows win the cap', async () => {
        const { results } = await s.orch.search(ID, 2);
        expect(results.map(r => r.note_path)).toEqual([PINNED, MENTION_NEW]);
    });

    it('WHEN the id rides with extra words THEN the query stays hybrid and embeds', async () => {
        const { results } = await s.orch.search(`${ID} gardening`);
        expect(s.embedder.embedCalls).toHaveLength(1);
        expect(results[0].note_path).toBe(PINNED);
        expect(results[0].directMatch).toEqual({ field: 'id', value: ID });
    });

    it('WHEN a query matches no simple-search rule THEN it stays hybrid and embeds', async () => {
        await notePaths('gardening');
        expect(s.embedder.embedCalls).toHaveLength(1);
    });

    it.each([
        [ID, true],
        [`${ID} #action`, true],
        [`${ID} path:"Work/*"`, true],
        [`${ID} gardening`, false],
        ['#action', false],
        ['', false],
        ['   ', false],
    ])('WHEN classifying %j THEN simple search is %s', (query, expected) => {
        expect(s.orch.isSimpleSearchQuery(query)).toBe(expected);
    });

    it.each([
        [ID, true],
        ['#action', true],
        ['gardening', false],
        ['', false],
    ])('WHEN classifying %j for model-free THEN model-free is %s', (query, expected) => {
        expect(s.orch.isModelFreeQuery(query)).toBe(expected);
    });
});

describe('GIVEN no rule enables simple search', () => {
    beforeEach(async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(NOW_MS);
        await bootWith(HYBRID_RULE);
    });
    afterEach(async () => { await s.teardown(); vi.useRealTimers(); });

    it('WHEN searching the id THEN the query stays hybrid and embeds as today', async () => {
        const { results } = await s.orch.search(ID);
        expect(s.embedder.embedCalls).toHaveLength(1);
        expect(results[0].note_path).toBe(PINNED);
        expect(results[0].directMatch).toEqual({ field: 'id', value: ID });
        expect(results.every(r => r.mention === undefined)).toBe(true);
    });

    it('WHEN classifying the id THEN it is not a simple or model-free query', () => {
        expect(s.orch.isSimpleSearchQuery(ID)).toBe(false);
        expect(s.orch.isModelFreeQuery(ID)).toBe(false);
    });
});

describe('GIVEN a simple-search rule configured for a custom field (ticket)', () => {
    const TICKET = 'PROJ-1';
    const RULE: DirectMatchRule[] = [{ pattern: '^PROJ-\\d+$', field: 'ticket', simpleSearch: true }];
    const EXACT = 'Archive/Exact.md';
    const MENTION = 'Work/Mention.md';
    const WRONG_FIELD = 'Work/WrongField.md';
    const PLAIN = 'Work/Plain.md';

    beforeEach(async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(NOW_MS);
        s = new Scenario();
        await s.boot({ recencyEpsilon: 0, openedAfterIncludesModified: false, directMatchRules: RULE });
        // Older exact match that also mentions the id in its body: the direct
        // match must still lead the newer mention rows.
        s.vault.write(EXACT, `---\nticket: ${TICKET}\n---\nretro notes mention ${TICKET} too\n`, NOW_MS - 10 * ONE_DAY_MS);
        s.vault.write(MENTION, `follow up on ${TICKET} before Friday\n`, NOW_MS - 3_600_000);
        // Same id in a different property: mention (property value), not a direct match.
        s.vault.write(WRONG_FIELD, `---\nid: ${TICKET}\n---\nno mention in this text\n`, NOW_MS - 8 * ONE_DAY_MS);
        s.vault.write(PLAIN, 'garden notes\n', NOW_MS - 3 * ONE_DAY_MS);
        await s.coldStart();
        s.embedder.embedCalls.length = 0;
    });
    afterEach(async () => { await s.teardown(); vi.useRealTimers(); });

    it('WHEN searching the id THEN the configured-field match ranks first exactly once, above every mention', async () => {
        const { results } = await s.orch.search(TICKET);
        expect(results.map(r => r.note_path)).toEqual([EXACT, MENTION, WRONG_FIELD, PLAIN]);
        expect(results[0].directMatch).toEqual({ field: 'ticket', value: TICKET });
        expect(results[0].mention).toBeUndefined();
        expect(results.filter(r => r.note_path === EXACT)).toHaveLength(1);
        const wrongField = results.find(r => r.note_path === WRONG_FIELD);
        expect(wrongField?.directMatch).toBeUndefined();
        expect(wrongField?.mention).toBe(TICKET);
        expect(s.embedder.embedCalls).toEqual([]);
    });
});

describe('GIVEN two notes mention the id with the same mtime', () => {
    beforeEach(async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(NOW_MS);
        s = new Scenario();
        await s.boot({ directMatchRules: SIMPLE_RULE });
        s.vault.write('b.md', `mentions ${ID}\n`, NOW_MS);
        s.vault.write('a.md', `also mentions ${ID}\n`, NOW_MS);
        s.vault.write('z.md', 'plain note\n', NOW_MS);
        s.vault.write('y.md', 'another plain note\n', NOW_MS);
        await s.coldStart();
        s.embedder.embedCalls.length = 0;
    });
    afterEach(async () => { await s.teardown(); vi.useRealTimers(); });

    it('WHEN searching the id THEN mentions and non-mentions are ordered by path (deterministic)', async () => {
        expect(await notePaths(ID)).toEqual(['a.md', 'b.md', 'y.md', 'z.md']);
    });
});
