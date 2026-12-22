// The README's inline filters through the REAL search path (tier-2 scenario). The
// parser and matcher are unit-tested in query-parser.test.ts; this pins that each
// filter reaches the results, both next to words and on its own.
// Tags: tag-browse.test.ts. Dates: date-filter.test.ts, opened-filter.test.ts.

import 'fake-indexeddb/auto';
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { Scenario } from './test-harness/scenario';

const MTIME = 1_700_000_000_000;
// In every file, so without a filter every file is a result.
const TOKEN = 'zephyrquartz';

const FOLDER_NOTE = 'Alpha/Alpha.md';
const SIBLING = 'Alpha/plan.md';
const ALIASED = 'comm-to-human/reply.md';
const CANVAS = 'Boards/Map.canvas';
const ALL = [FOLDER_NOTE, SIBLING, ALIASED, CANVAS].sort();

const canvasBody = JSON.stringify({
    nodes: [{ id: 'n1', type: 'text', text: `${TOKEN} card about gardening`, x: 0, y: 0, width: 400, height: 200 }],
    edges: [],
});

let s: Scenario;
const paths = async (query: string): Promise<string[]> =>
    (await s.orch.search(query)).results.map(r => r.note_path).sort();

describe('GIVEN files that all contain one word and differ in folder, type, properties and text', () => {
    beforeEach(async () => {
        s = new Scenario();
        await s.boot({ folderAliases: [{ alias: 'cth/', folder: 'comm-to-human/' }] });
        // The "Number" property type a user sets in Obsidian (its types.json).
        Object.assign((s.orch as unknown as { app: object }).app, {
            metadataTypeManager: { getAllProperties: () => ({ rating: { name: 'rating', widget: 'number', type: 'number' } }) },
        });
        s.vault.write(FOLDER_NOTE, `---\nstatus: draft\nrating: 5\n---\n${TOKEN} overview\n`, MTIME);
        s.vault.write(SIBLING, `---\nstatus: draft-2\nrating: 2\n---\n${TOKEN} obsolete plan\n`, MTIME);
        s.vault.write(ALIASED, `${TOKEN} answer\n`, MTIME);
        s.vault.write(CANVAS, canvasBody, MTIME);
        await s.coldStart();
    });
    afterEach(async () => { await s.teardown(); });

    it('WHEN only the word is searched THEN every file is listed (guards the filter tests)', async () => {
        expect(await paths(TOKEN)).toEqual(ALL);
    });

    it.each([
        ['is:folder-note', [FOLDER_NOTE]],
        ['[status:draft]', [FOLDER_NOTE, SIBLING]],
        ['[status:"draft"]', [FOLDER_NOTE]],
        ['[rating>3]', [FOLDER_NOTE]],
        ['.canvas', [CANVAS]],
        ['.md', [FOLDER_NOTE, SIBLING, ALIASED]],
        ['alpha/', [FOLDER_NOTE, SIBLING]],
        ['cth/', [ALIASED]],
        ['path:"Alpha/*"', [FOLDER_NOTE, SIBLING]],
    ])('WHEN %s is searched with the word and alone THEN only the files it allows are listed', async (filter, expected) => {
        const want = [...expected].sort();
        expect([await paths(`${TOKEN} ${filter}`), await paths(filter)]).toEqual([want, want]);
    });

    it('WHEN a -term is added THEN files that contain it are left out', async () => {
        expect(await paths(`${TOKEN} -obsolete`)).toEqual(ALL.filter(p => p !== SIBLING));
    });

    it('WHEN two filters are combined THEN a file must pass both', async () => {
        expect(await paths(`${TOKEN} alpha/ [rating<3]`)).toEqual([SIBLING]);
    });
});
