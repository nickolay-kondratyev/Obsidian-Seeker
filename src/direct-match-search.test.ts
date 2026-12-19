// Direct-match rules through the REAL search path — tier-2 scenario (real
// SearchOrchestrator + IndexStore on fake-indexeddb, FakeVault, deterministic
// embedder), modelled on tag-browse.test.ts. A query word matching a rule pins
// the note whose frontmatter property equals it above every hybrid result.

import 'fake-indexeddb/auto';
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { Scenario } from './test-harness/scenario';

const ID = 'tid_abc123_e';
const PINNED = 'Pinned.md';
const PINNED_TWIN = 'PinnedTwin.md';
const OTHER_ID_NOTE = 'OtherId.md';
const LOUD = 'Loud.md';
const QUIET = 'Quiet.md';

const MTIME = 1_700_000_000_000;

let s: Scenario;

function writeCorpus(): void {
    s.vault.write(PINNED, `---\nid: ${ID}\n---\nretro meeting about gardening\n`, MTIME);
    s.vault.write(LOUD, `# ${ID}\n${ID} ${ID} ${ID} mentions the id many times\n`, MTIME);
    s.vault.write(QUIET, 'retro gardening notes unrelated to any id\n', MTIME);
}

async function notePaths(query: string): Promise<string[]> {
    const { results } = await s.orch.search(query);
    return results.map(r => r.note_path);
}

describe('GIVEN a note with frontmatter id and notes that mention the id loudly in their text', () => {
    beforeEach(async () => {
        s = new Scenario();
        await s.boot();
        writeCorpus();
        await s.coldStart();
    });
    afterEach(async () => { await s.teardown(); });

    it('WHEN searching the id THEN the note with that id is result #1', async () => {
        expect((await notePaths(ID))[0]).toBe(PINNED);
    });

    it('WHEN searching the id THEN the pinned result carries the direct-match marker', async () => {
        const { results } = await s.orch.search(ID);
        expect(results[0].directMatch).toEqual({ field: 'id', value: ID });
    });

    it('WHEN searching the id THEN regular results follow and the pinned note appears once', async () => {
        const paths = await notePaths(ID);
        expect(paths.filter(p => p === PINNED)).toHaveLength(1);
        expect(paths).toContain(LOUD);
    });

    it('WHEN the id rides along with other words THEN the note is still pinned first', async () => {
        expect((await notePaths(`gardening ${ID}`))[0]).toBe(PINNED);
    });

    it('WHEN the pinned note is outside the hybrid top-K THEN it is still pinned, with a snippet of its body', async () => {
        const { results } = await s.orch.search(ID, 1);
        expect(results.map(r => [r.note_path, r.snippet?.includes('gardening')])).toEqual([[PINNED, true]]);
    });

    it('WHEN a regular result is not pinned THEN it has no marker', async () => {
        const { results } = await s.orch.search(ID);
        expect(results.slice(1).every(r => r.directMatch === undefined)).toBe(true);
    });

    it('WHEN no note has the id THEN nothing is pinned', async () => {
        const { results } = await s.orch.search('tid_nobody_e');
        expect(results.some(r => r.directMatch)).toBe(false);
    });

    it('WHEN an inline path filter excludes the pinned note THEN it is not pinned', async () => {
        const { results } = await s.orch.search(`${ID} path:elsewhere/`);
        expect(results.some(r => r.directMatch)).toBe(false);
    });

    it('WHEN a -term excludes the pinned note by its body text THEN it is not in the results', async () => {
        expect(await notePaths(`${ID} -gardening`)).not.toContain(PINNED);
    });
});

describe('GIVEN two notes share one id', () => {
    beforeEach(async () => {
        s = new Scenario();
        await s.boot();
        s.vault.write(PINNED_TWIN, `---\nid: ${ID}\n---\nsecond note\n`, MTIME);
        s.vault.write(PINNED, `---\nid: [other, ${ID}]\n---\nfirst note\n`, MTIME);
        s.vault.write(OTHER_ID_NOTE, `---\nid: tid_other_e\n---\nthird note\n`, MTIME);
        s.vault.write(QUIET, 'plain text\n', MTIME);
        await s.coldStart();
    });
    afterEach(async () => { await s.teardown(); });

    it('WHEN searching the id THEN both are pinned first, ordered by path', async () => {
        expect((await notePaths(ID)).slice(0, 2)).toEqual([PINNED, PINNED_TWIN]);
    });
});

describe('GIVEN the same corpus under user-edited rules', () => {
    afterEach(async () => { await s.teardown(); });

    async function bootWith(directMatchRules: { pattern: string; field: string; simpleSearch: boolean }[]): Promise<void> {
        s = new Scenario();
        await s.boot({ directMatchRules });
        writeCorpus();
        await s.coldStart();
    }

    it('WHEN the user removed every rule THEN nothing is pinned', async () => {
        await bootWith([]);
        const { results } = await s.orch.search(ID);
        expect(results.some(r => r.directMatch)).toBe(false);
    });

    it('WHEN the user removed every rule THEN the note that repeats the id ranks first (hybrid order, as before)', async () => {
        await bootWith([]);
        expect((await notePaths(ID))[0]).toBe(LOUD);
    });

    it('WHEN a rule has an invalid regex THEN search still works and the valid rule still pins', async () => {
        await bootWith([{ pattern: '([', field: 'id', simpleSearch: false }, { pattern: '^tid_.*_e$', field: 'id', simpleSearch: false }]);
        expect((await notePaths(ID))[0]).toBe(PINNED);
    });
});
