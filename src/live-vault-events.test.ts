// What the user does in Obsidian (create, edit, rename, delete, open a file) → what
// search returns. Drives the REAL SeekerPlugin event handlers over the tier-2
// harness (test-harness/live-session.ts); only Obsidian's event emitters are faked.
// WHEN a change is indexed: external-change-indexing.test.ts.
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { LiveSession } from './test-harness/live-session';

const NOTE = 'note.md';
const OTHER = 'other.md';
const TOKEN = 'zqxjvblorp';
const FILLER = ['f1.md', 'f2.md', 'f3.md', 'f4.md'];

describe('GIVEN a running plugin and an indexed vault', () => {
    let session: LiveSession;
    beforeEach(async () => {
        session = new LiveSession();
        await session.start({
            [NOTE]: `research log about ${TOKEN}\n`,
            [OTHER]: 'garden ideas and shopping lists\n',
            // BM25 gives a word in half of all notes a weight of 0: keep the words rare.
            ...Object.fromEntries(FILLER.map(path => [path, `filler text in ${path}\n`])),
        });
    });
    afterEach(async () => { await session.teardown(); });

    it('WHEN nothing changed THEN the indexed note is found by its word (guards the removal tests)', async () => {
        expect(await session.notesWithWord(TOKEN)).toEqual([NOTE]);
    });

    it('WHEN a note is created THEN it is found by its text', async () => {
        await session.createNote('new.md', 'a wbrtklmnq marker\n');
        expect(await session.notesWithWord('wbrtklmnq')).toEqual(['new.md']);
    });

    it('WHEN a note is deleted THEN it is not listed any more', async () => {
        await session.deleteFile(NOTE);
        expect(await session.listed(TOKEN)).not.toContain(NOTE);
    });

    it('WHEN a word is edited out of a note THEN no note is found by that word', async () => {
        await session.editNoteThenOpen(NOTE, 'research log, marker removed\n', OTHER);
        expect(await session.notesWithWord(TOKEN)).toEqual([]);
    });

    it('WHEN a word is edited into a note THEN the note is found by it', async () => {
        await session.editNoteThenOpen(OTHER, 'garden ideas and wbrtklmnq\n', NOTE);
        expect(await session.notesWithWord('wbrtklmnq')).toEqual([OTHER]);
    });

    it('WHEN a note is renamed THEN it is listed once, under its new path', async () => {
        await session.renameNote(NOTE, 'moved/log.md', `research log about ${TOKEN}\n`);
        expect(await session.notesWithWord(TOKEN)).toEqual(['moved/log.md']);
    });

    describe('AND an image with text in it', () => {
        const IMAGE = 'shot.png';
        beforeEach(async () => {
            await session.createImage(IMAGE, 'photosynthesis quokka zeppelin marmalade telescope narwhal lighthouse');
        });

        it('WHEN a word in the image is searched THEN the image is found', async () => {
            expect(await session.notesWithWord('photosynthesis')).toEqual([IMAGE]);
        });

        it('WHEN the image is deleted THEN it is not listed any more', async () => {
            await session.deleteFile(IMAGE);
            expect(await session.listed('photosynthesis')).not.toContain(IMAGE);
        });
    });

    it('WHEN a note is opened THEN opened-after:0d lists it and not the one never opened', async () => {
        session.openNote(NOTE);
        expect(await session.listed('opened-after:0d')).toEqual([NOTE]);
    });
});
