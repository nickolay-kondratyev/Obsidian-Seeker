// `frontmatter:key:value` / `fm:key:value`: notes whose property starts with the value, or with
// `!value` the ones whose property does not. Tier-2 scenario: REAL SearchOrchestrator/IndexStore.

import 'fake-indexeddb/auto';
import { describe, it, expect, afterAll, beforeAll, vi } from 'vitest';
import { Scenario } from './test-harness/scenario';

const NOTES: Record<string, string> = {
    'Open.md': 'status: open',
    'OpenP1.md': 'Status: Open_p1',
    'Reopened.md': 'status: reopened',
    'Closed.md': 'status: closed',
    'Dropped.md': 'status: closed_dropped\nteam: core',
    'OpenCore.md': 'status: open_p2\nteam: core',
    'Mixed.md': 'status: [open, closed]',
    'InProgress.md': 'status: in progress',
    'InReview.md': 'status: in review',
    'Linked.md': 'place: "[[Notes/Places/Zurich|Home]]"',
    'Tagged.md': 'tags: [idea]\naliases: [Muse]',
    'NoStatus.md': 'other: open',
};
const allExcept = (...left: string[]): string[] => Object.keys(NOTES).filter(n => !left.includes(n)).sort();

let s: Scenario;
beforeAll(async () => {
    s = new Scenario();
    await s.boot();
    for (const [path, yaml] of Object.entries(NOTES)) s.vault.write(path, `---\n${yaml}\n---\nbody\n`, 1_000_000);
    s.vault.write('NoFrontmatter.md', 'body\n', 1_000_000);
    await s.coldStart();
    await s.orch.search('.md');
});
afterAll(async () => { await s.teardown(); });

const CASES: Array<[string, string[]]> = [
    ['fm:status:open', ['Mixed.md', 'Open.md', 'OpenCore.md', 'OpenP1.md']],
    ['frontmatter:status:open', ['Mixed.md', 'Open.md', 'OpenCore.md', 'OpenP1.md']],
    ['Fm:STATUS:OPEN_P', ['OpenCore.md', 'OpenP1.md']],
    ['fm:status:!closed', [...allExcept('Closed.md', 'Dropped.md', 'Mixed.md'), 'NoFrontmatter.md'].sort()],
    ['fm:status:open fm:team:core', ['OpenCore.md']],
    ['fm:status:open fm:status:!closed', ['Open.md', 'OpenCore.md', 'OpenP1.md']],
    ['fm:status:"in progress"', ['InProgress.md']],
    ['fm:status:!"in progress" fm:status:in', ['InReview.md']],
    ['fm:place:zurich', ['Linked.md']],
    ['fm:place:notes/places', ['Linked.md']],
    ['fm:place:home', ['Linked.md']],
    ['fm:constructor:x', []],
    ['fm:tags:#idea', ['Tagged.md']],
    ['fm:aliases:mu', ['Tagged.md']],
];

describe('GIVEN notes with several status values', () => {
    it.each(CASES)('WHEN searching "%s" THEN the notes that pass are listed', async (query, expected) => {
        const { results } = await s.orch.search(query, 50);
        expect(results.map(r => r.note_path).sort()).toEqual(expected);
    });

    it.each(CASES)('WHEN "%s" is typed THEN the same notes are listed at once', (query, expected) => {
        expect(s.orch.instantResults(query, 50)?.map(r => r.note_path).sort()).toEqual(expected);
    });

    it('WHEN searching THEN neither the model nor a note text is used', async () => {
        const embed = vi.spyOn(s.embedder, 'embedBatch');
        const bodies = vi.spyOn(s.store, 'getBodiesMap');
        const before = [s.orch.isModelFreeQuery('fm:status:!closed'), embed.mock.calls.length];
        await s.orch.search('fm:status:!closed', 50);
        expect([before, embed.mock.calls.length, bodies.mock.calls.length]).toEqual([[true, 0], 0, 0]);
    });
});
