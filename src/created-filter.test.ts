// created-after: through the REAL search path (see date-filter.test.ts for the harness):
// the file creation time comes from the live vault, and edits never count.

import 'fake-indexeddb/auto';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { Scenario } from './test-harness/scenario';

const ONE_DAY_MS = 86_400_000;
// Local noon, so day-granular bounds never sit on a DST/midnight edge.
const NOW_MS = new Date(2026, 9, 30, 12).getTime();
const TOKEN = 'zephyrquartz';
const NEW_FILE = 'NewFile.md';
const OLD_FILE = 'OldFile.md';
const OLD_BY_PROPERTY = 'OldByProperty.md';

let s: Scenario;

async function notePaths(query: string): Promise<string[]> {
    const { results } = await s.orch.search(query);
    return [...new Set(results.map(r => r.note_path))].sort();
}

describe('GIVEN a new file, an old file and a new file whose created property is old, Recency date = modified', () => {
    beforeEach(async () => {
        // Date only: timers stay real for fake-indexeddb.
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(NOW_MS);
        s = new Scenario();
        await s.boot({ recencyKey: 'modified' });
        // The fake vault's creation time equals its mtime.
        s.vault.write(NEW_FILE, `${TOKEN} alpha #fresh`, NOW_MS - 3 * ONE_DAY_MS);
        s.vault.write(OLD_FILE, `${TOKEN} beta #stale`, NOW_MS - 60 * ONE_DAY_MS);
        s.vault.write(OLD_BY_PROPERTY, `---\ncreated: 2026-01-01\n---\n${TOKEN} gamma #stale`, NOW_MS - ONE_DAY_MS);
        await s.coldStart();
    });
    afterEach(async () => { await s.teardown(); vi.useRealTimers(); });

    it.each([`${TOKEN} created-after:7d`, 'created-after:7d'])('WHEN searching "%s" THEN only the new note is listed', async query => {
        expect(await notePaths(query)).toEqual([NEW_FILE]);
    });

    it('WHEN completing a tag beside created-after:7d THEN only tags on matching notes are offered', async () => {
        await s.orch.search('created-after:7d');
        expect([...s.orch.scopedTagCounts('created-after:7d')!.keys()]).toEqual(['fresh']);
    });
});
