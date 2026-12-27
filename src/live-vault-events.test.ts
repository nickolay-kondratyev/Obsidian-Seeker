// What the user does in Obsidian (create, edit, rename, delete, open a file) → what
// search returns. Drives the REAL SeekerPlugin event handlers over the tier-2
// harness (test-harness/live-session.ts); only Obsidian's event emitters are faked.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { LiveSession, STRUCTURAL_FLUSH_WAIT_MS } from './test-harness/live-session';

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

    describe('AND an edited note the user came back to', () => {
        beforeEach(async () => {
            session.openNote(NOTE);
            session.write(NOTE, 'research log wbrtklmnq half a sen\n');
            session.openNote(OTHER);
            await session.settle();
            session.openNote(NOTE);
        });

        it('WHEN another note is deleted THEN the half-written note is not indexed with it', async () => {
            session.unlink('f1.md');
            await session.wait(STRUCTURAL_FLUSH_WAIT_MS);
            expect({ edited: await session.notesWithWord('wbrtklmnq'), deletedListed: (await session.listed('filler')).includes('f1.md') })
                .toEqual({ edited: [], deletedListed: false });
        });

        it('WHEN the user renames it THEN it is listed under its new path soon', async () => {
            session.renameOpenNote(NOTE, 'renamed.md', `research log about ${TOKEN}\n`);
            await session.wait(STRUCTURAL_FLUSH_WAIT_MS);
            expect(await session.notesWithWord(TOKEN)).toEqual(['renamed.md']);
        });
    });

    it('WHEN a note is deleted during a flush THEN it is removed soon after it', async () => {
        let finishFlush!: () => void;
        const blocked = new Promise<void>(resolve => { finishFlush = resolve; });
        vi.spyOn(session.scenario.orch, 'reindexDelta').mockImplementationOnce(async () => {
            await blocked;
            return { deletedPaths: 0, deletedChunks: 0, embedded: null, deferredEmbed: 0, sidecarHydrated: 0, carriedOver: 0, committedPaths: [] };
        });
        session.unlink('f1.md');
        await vi.advanceTimersByTimeAsync(STRUCTURAL_FLUSH_WAIT_MS);
        session.unlink(OTHER);
        await vi.advanceTimersByTimeAsync(STRUCTURAL_FLUSH_WAIT_MS);
        finishFlush();
        await session.wait(STRUCTURAL_FLUSH_WAIT_MS);
        expect(await session.listed('garden')).not.toContain(OTHER);
    });
});
