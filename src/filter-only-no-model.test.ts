// Filter-only queries (tags/filters with no free text) run the model-free browse
// path — tier-2 scenario (real SearchOrchestrator + IndexStore on fake-indexeddb,
// FakeVault, recording fake embedder). Pins that no query embed happens while
// the browse results stay unscored, and classifies the query shapes callers gate
// model loading on.

import 'fake-indexeddb/auto';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { Scenario } from './test-harness/scenario';

const ONE_DAY_MS = 86_400_000;
// Local noon, so relative day bounds never sit on a DST/midnight edge.
const NOW_MS = new Date(2026, 9, 30, 12).getTime();
// A token every note shares, so a mixed free-text query has text to embed.
const TOKEN = 'zephyrquartz';
const RECENT_TAG = 'Home/Action.md';
const OLDER_TAG = 'Work/Action.md';
const OLD_TAG = 'Old/Action.md';
const UNTAGGED = 'Work/Plain.md';

let s: Scenario;

describe('GIVEN an indexed vault with tag-bearing notes and the model cold', () => {
    beforeEach(async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(NOW_MS);
        s = new Scenario();
        await s.boot({ recencyEpsilon: 0, openedAfterIncludesModified: false });
        s.vault.write(RECENT_TAG, `${TOKEN} recent #action`, NOW_MS - 4 * 3_600_000);
        s.vault.write(OLDER_TAG, `${TOKEN} older #action`, NOW_MS - 2 * ONE_DAY_MS);
        s.vault.write(OLD_TAG, `${TOKEN} old #action`, NOW_MS - 40 * ONE_DAY_MS);
        s.vault.write(UNTAGGED, `${TOKEN} plain`, NOW_MS - 1_000);
        await s.coldStart();
        // Open times run OPPOSITE to mtimes: tag + opened-after must order by mtime.
        s.orch.setOpenHistory({
            lastOpenedMs: path =>
                path === OLDER_TAG ? NOW_MS - 1_000
                : path === RECENT_TAG ? NOW_MS - 3 * ONE_DAY_MS
                : path === OLD_TAG ? NOW_MS - 40 * ONE_DAY_MS
                : undefined,
            refresh: async () => {},
        });
        s.embedder.embedCalls.length = 0;
    });
    afterEach(async () => { await s.teardown(); vi.useRealTimers(); });

    it('WHEN searching only a tag THEN no query embed runs and results are unscored browse rows', async () => {
        const { results } = await s.orch.search('#action');
        expect(results.map(r => r.note_path)).toEqual([RECENT_TAG, OLDER_TAG, OLD_TAG]);
        expect(results.every(r => r.score === 0 && r.directMatch === undefined)).toBe(true);
        expect(s.embedder.embedCalls).toEqual([]);
    });

    it('WHEN searching opened-after: with a tag THEN no query embed runs and live-mtime order applies', async () => {
        const { results } = await s.orch.search('opened-after:7d #action');
        expect(results.map(r => r.note_path)).toEqual([RECENT_TAG, OLDER_TAG]);
        expect(results.every(r => r.score === 0)).toBe(true);
        expect(s.embedder.embedCalls).toEqual([]);
    });

    it('WHEN searching a path: filter with a tag THEN no query embed runs and results are unscored browse rows', async () => {
        const { results } = await s.orch.search('path:"Work/*" #action');
        expect(results.map(r => r.note_path)).toEqual([OLDER_TAG]);
        expect(results.every(r => r.score === 0)).toBe(true);
        expect(s.embedder.embedCalls).toEqual([]);
    });

    it('WHEN searching free text with a tag THEN the query is embedded and results are scored', async () => {
        const { results } = await s.orch.search(`${TOKEN} #action`);
        expect(s.embedder.embedCalls).toHaveLength(1);
        expect(results[0].score).toBeGreaterThan(0);
    });

    it('WHEN searching a folder shorthand THEN only notes under it list, opened ones first, with no query embed', async () => {
        const { results } = await s.orch.search('Work/');
        expect(results.map(r => r.note_path)).toEqual([OLDER_TAG, UNTAGGED]);
        expect(results.every(r => r.score === 0)).toBe(true);
        expect(s.embedder.embedCalls).toEqual([]);
    });
});

describe('GIVEN an indexed vault with folder aliases configured and the model cold', () => {
    beforeEach(async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(NOW_MS);
        s = new Scenario();
        await s.boot({
            recencyEpsilon: 0,
            openedAfterIncludesModified: false,
            folderAliases: [{ alias: 'cth/', folder: 'comm-to-human/' }],
        });
        s.vault.write('cth/One.md', `${TOKEN} one`, NOW_MS - 1_000);
        s.vault.write('comm-to-human/Two.md', `${TOKEN} two`, NOW_MS - 2_000);
        s.vault.write('Other/Three.md', `${TOKEN} three`, NOW_MS - 3_000);
        await s.coldStart();
        s.embedder.embedCalls.length = 0;
    });
    afterEach(async () => { await s.teardown(); vi.useRealTimers(); });

    it('WHEN searching an alias folder THEN notes under both the alias and target list, no query embed', async () => {
        const { results } = await s.orch.search('cth/');
        expect(results.map(r => r.note_path)).toEqual(['cth/One.md', 'comm-to-human/Two.md']);
        expect(results.every(r => r.score === 0)).toBe(true);
        expect(s.embedder.embedCalls).toEqual([]);
    });

    it('WHEN searching the target folder THEN the alias folder is not included', async () => {
        const { results } = await s.orch.search('comm-to-human/');
        expect(results.map(r => r.note_path)).toEqual(['comm-to-human/Two.md']);
        expect(s.embedder.embedCalls).toEqual([]);
    });
});

describe('GIVEN the filter-only query classifier with a pinned clock', () => {
    beforeEach(async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(NOW_MS);
        s = new Scenario();
        await s.boot();
    });
    afterEach(async () => { await s.teardown(); vi.useRealTimers(); });

    it.each([
        '#action',
        'opened-after:7d #action',
        'path:"Work/*"',
        '[status:draft] #action',
        'Work/',
    ])('WHEN checking %j THEN it is classified filter-only', query => {
        expect(s.orch.isFilterOnlyQuery(query)).toBe(true);
    });

    it.each([
        'fix action',
        'action',
        'opened-after:yesterday #action',
        '',
        '   ',
    ])('WHEN checking %j THEN it is not classified filter-only', query => {
        expect(s.orch.isFilterOnlyQuery(query)).toBe(false);
    });
});
