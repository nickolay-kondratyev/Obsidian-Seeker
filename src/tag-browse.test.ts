// Tag-only queries through the REAL search path — tier-2 scenario (real
// SearchOrchestrator + IndexStore on fake-indexeddb, FakeVault, deterministic
// embedder), modelled on opened-filter.test.ts. A query with tags and no free
// text is a BROWSE: notes carrying the tag(s), last opened first, then (nothing is
// opened here unless a test says so) newest file-modified first, no
// matter which date the Recency setting picks — so the fixture runs Recency on
// `created` with created dates OPPOSITE to mtimes.

import 'fake-indexeddb/auto';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { Scenario } from './test-harness/scenario';

const ONE_DAY_MS = 86_400_000;
const NOW_MS = new Date(2026, 9, 30, 12).getTime();
const TOKEN = 'zephyrquartz';
const MODIFIED_LONG_AGO = 'ModifiedLongAgo.md';
const MODIFIED_LAST_WEEK = 'ModifiedLastWeek.md';
const MODIFIED_YESTERDAY_NESTED_TAG = 'ModifiedYesterdayNested.md';
const OTHER_TAG_MODIFIED_TODAY = 'OtherTagToday.md';
const UNTAGGED_MODIFIED_TODAY = 'UntaggedToday.md';

const note = (created: string, body: string): string => `---\ncreated: ${created}\n---\n${TOKEN} ${body}\n`;

let s: Scenario;

async function notePaths(query: string): Promise<string[]> {
    const { results } = await s.orch.search(query);
    return results.map(r => r.note_path);
}

describe('GIVEN #project notes whose created dates run opposite to their modified times (Recency on created)', () => {
    beforeEach(async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(NOW_MS);
        s = new Scenario();
        await s.boot({ recencyEpsilon: 0, recencyKey: 'created' });
        s.vault.write(MODIFIED_LONG_AGO, note('2026-10-29', 'alpha #project'), NOW_MS - 30 * ONE_DAY_MS);
        s.vault.write(MODIFIED_LAST_WEEK, note('2026-01-01', 'beta #project'), NOW_MS - 7 * ONE_DAY_MS);
        s.vault.write(MODIFIED_YESTERDAY_NESTED_TAG, note('2020-01-01', 'gamma #project/sub'), NOW_MS - ONE_DAY_MS);
        s.vault.write(OTHER_TAG_MODIFIED_TODAY, note('2019-01-01', 'delta #other'), NOW_MS - 1_000);
        s.vault.write(UNTAGGED_MODIFIED_TODAY, note('2018-01-01', 'epsilon'), NOW_MS - 2_000);
        await s.coldStart();
    });
    afterEach(async () => { await s.teardown(); vi.useRealTimers(); });

    it('WHEN searching only #project THEN tagged notes are listed newest-modified first', async () => {
        expect(await notePaths('#project')).toEqual([MODIFIED_YESTERDAY_NESTED_TAG, MODIFIED_LAST_WEEK, MODIFIED_LONG_AGO]);
    });

    it('WHEN searching only #project THEN nothing is scored', async () => {
        const { results } = await s.orch.search('#project');
        expect(results.every(r => r.score === 0)).toBe(true);
    });

    it('WHEN searching two tags THEN notes with either tag are listed newest-modified first', async () => {
        expect(await notePaths('#project #other')).toEqual([
            OTHER_TAG_MODIFIED_TODAY, MODIFIED_YESTERDAY_NESTED_TAG, MODIFIED_LAST_WEEK, MODIFIED_LONG_AGO,
        ]);
    });

    it('WHEN a tag-only query also carries a filter word THEN the order stays newest-modified first', async () => {
        expect(await notePaths('#project .md')).toEqual([MODIFIED_YESTERDAY_NESTED_TAG, MODIFIED_LAST_WEEK, MODIFIED_LONG_AGO]);
    });

    it('WHEN a tagged note is modified outside Obsidian after indexing THEN its live mtime orders it first', async () => {
        // No reindex: the vault mtime moves, the indexed one does not.
        s.vault.touch(MODIFIED_LONG_AGO, NOW_MS - 500);
        expect((await notePaths('#project'))[0]).toBe(MODIFIED_LONG_AGO);
    });

    it('WHEN a filter-only query has no tag and nothing was opened THEN the last modified come first, not the last created', async () => {
        expect(await notePaths('.md')).toEqual([
            OTHER_TAG_MODIFIED_TODAY, UNTAGGED_MODIFIED_TODAY, MODIFIED_YESTERDAY_NESTED_TAG, MODIFIED_LAST_WEEK, MODIFIED_LONG_AGO,
        ]);
    });

    it.each(['#project', '#project opened-after:7d'])('WHEN searching "%s" and notes were opened THEN the last opened come first', async query => {
        s.orch.setOpenHistory({
            lastOpenedMs: path => (path === MODIFIED_LONG_AGO ? NOW_MS - 1_000 : path === MODIFIED_LAST_WEEK ? NOW_MS - 2_000 : undefined),
            refresh: async () => {},
        });
        expect(await notePaths(query)).toEqual([
            MODIFIED_LONG_AGO, MODIFIED_LAST_WEEK, MODIFIED_YESTERDAY_NESTED_TAG,
        ]);
    });

    it('WHEN a tag comes with free text THEN results are ranked (scored), not browsed', async () => {
        const { results } = await s.orch.search(`${TOKEN} #project`);
        expect(results[0].score).toBeGreaterThan(0);
    });
});

describe('GIVEN a note tagged in frontmatter, a note tagged inline, and an untagged note', () => {
    const FRONTMATTER_TAG = 'FrontmatterTag.md';
    const INLINE_TAG = 'InlineTag.md';
    const UNTAGGED = 'Untagged.md';

    beforeEach(async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(NOW_MS);
        s = new Scenario();
        await s.boot({ recencyEpsilon: 0 });
        s.vault.write(FRONTMATTER_TAG, `---\ntags: [action]\n---\n${TOKEN} frontmatter\n`, NOW_MS - 2_000);
        s.vault.write(INLINE_TAG, `${TOKEN} inline #action\n`, NOW_MS - 1_000);
        s.vault.write(UNTAGGED, `${TOKEN} untagged\n`, NOW_MS - 3_000);
        await s.coldStart();
    });
    afterEach(async () => { await s.teardown(); vi.useRealTimers(); });

    it('WHEN searching only #action THEN exactly the frontmatter-tagged and inline-tagged notes match', async () => {
        expect((await notePaths('#action')).sort()).toEqual([FRONTMATTER_TAG, INLINE_TAG]);
    });
});

describe('GIVEN no #blocks tag, only longer tags that start with it', () => {
    const SOME_STUFF = 'SomeStuff.md';
    const OTHER_STUFF = 'OtherStuff.md';

    beforeEach(async () => {
        s = new Scenario();
        await s.boot({ recencyEpsilon: 0 });
        s.vault.write(SOME_STUFF, `${TOKEN} some #blocks-some-stuff\n`, NOW_MS - 1_000);
        s.vault.write(OTHER_STUFF, `---\ntags: [blocks-other-stuff]\n---\n${TOKEN} other\n`, NOW_MS - 2_000);
        s.vault.write('Unrelated.md', `${TOKEN} unrelated #unblocks\n`, NOW_MS - 3_000);
        await s.coldStart();
    });
    afterEach(async () => { await s.teardown(); });

    it.each(['#blocks', 'tag:blocks', '#BLOCKS'])('WHEN searching only %s THEN the notes with the longer tags are listed', async query => {
        expect(await notePaths(query)).toEqual([SOME_STUFF, OTHER_STUFF]);
    });
});
