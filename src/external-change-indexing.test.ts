// WHEN a changed note is indexed: notes written by an agent, git or sync after 5 s of quiet,
// the note the user edits only after they leave it. Real plugin handlers and timers, fake time.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { Platform } from 'obsidian';
import { LiveSession, QUIET_MS } from './test-harness/live-session';

const notices = vi.hoisted((): string[] => []);
vi.mock('obsidian', async (importOriginal) => ({
    ...await importOriginal<typeof import('obsidian')>(),
    Notice: class { constructor(message: string) { notices.push(message); } },
}));

const NOTE = 'note.md';
const OTHER = 'other.md';
const WORD = 'wbrtklmnq';
const NEW_TEXT = `the agent wrote ${WORD} here\n`;
const IDLE_MS = 5 * 60 * 1000;
const MAX_BATCH_WAIT_MS = 10_000;
const BULK_COUNT = 120;
const SECOND = 1000;

describe('GIVEN a running plugin and an indexed vault', () => {
    let session: LiveSession;
    let flushes: string[][];
    beforeEach(async () => {
        session = new LiveSession();
        await session.start({
            [NOTE]: 'research log about telescopes\n',
            [OTHER]: 'garden ideas and shopping lists\n',
            ...Object.fromEntries(['f1.md', 'f2.md', 'f3.md', 'f4.md'].map(path => [path, `filler text in ${path}\n`])),
        });
        notices.length = 0;
        flushes = [];
        const reindexDelta = session.scenario.orch.reindexDelta.bind(session.scenario.orch);
        vi.spyOn(session.scenario.orch, 'reindexDelta').mockImplementation((dirty, deleted, opts) => {
            flushes.push([...dirty]);
            return reindexDelta(dirty, deleted, opts);
        });
    });
    afterEach(async () => { Platform.isMobile = false; await session.teardown(); });

    describe('WHEN an agent writes an existing note', () => {
        beforeEach(() => { session.write(NOTE, NEW_TEXT); });

        it('THEN it is not indexed before 5 s of quiet', async () => {
            await session.wait(QUIET_MS - 1);
            expect(flushes).toEqual([]);
        });

        it('THEN it is found by its new text after 5 s of quiet', async () => {
            await session.wait(QUIET_MS);
            expect(await session.notesWithWord(WORD)).toEqual([NOTE]);
        });

        it('AND writes it again THEN the 5 s start again', async () => {
            await session.wait(3 * SECOND);
            session.write(NOTE, `${NEW_TEXT} more\n`);
            await session.wait(QUIET_MS - 1);
            expect(flushes).toEqual([]);
        });

        it('AND the note is deleted THEN it is not indexed', async () => {
            session.unlink(NOTE);
            await session.wait(QUIET_MS);
            expect(flushes).toEqual([[]]);
        });

        it('AND the user opens it before it is quiet THEN it is indexed after the idle time', async () => {
            session.openNote(NOTE);
            await session.wait(QUIET_MS);
            const afterQuiet = flushes.length;
            await session.wait(IDLE_MS);
            expect({ afterQuiet, flushes }).toEqual({ afterQuiet: 0, flushes: [[NOTE]] });
        });

        it('AND the user switches to another window THEN it is indexed at once', async () => {
            session.switchToOtherWindow();
            await session.settle();
            expect(flushes).toEqual([[NOTE]]);
        });

        it('AND the flush fails THEN the next flush takes the note again', async () => {
            vi.spyOn(session.plugin.logger as { appendError: () => Promise<void> }, 'appendError').mockResolvedValue();
            vi.mocked(session.scenario.orch.reindexDelta).mockRejectedValueOnce(new Error('embed failed'));
            await session.wait(QUIET_MS);
            session.switchToOtherWindow();
            await session.settle();
            expect(await session.notesWithWord(WORD)).toEqual([NOTE]);
        });
    });

    it('WHEN a note is written during a search THEN it is indexed once the search is done', async () => {
        session.plugin.onQueryInFlight(true);
        session.write(NOTE, NEW_TEXT);
        await session.wait(QUIET_MS);
        const duringSearch = await session.notesWithWord(WORD);
        session.plugin.onQueryInFlight(false);
        await session.settle();
        expect({ duringSearch, after: await session.notesWithWord(WORD) }).toEqual({ duringSearch: [], after: [NOTE] });
    });

    it('WHEN a note is deleted during a flush THEN it is removed soon after it', async () => {
        let finishFlush!: () => void;
        const blocked = new Promise<void>(resolve => { finishFlush = resolve; });
        vi.mocked(session.scenario.orch.reindexDelta).mockImplementationOnce(async () => {
            await blocked;
            return { deletedPaths: 0, deletedChunks: 0, embedded: null, deferredEmbed: 0, sidecarHydrated: 0, carriedOver: 0, committedPaths: [] };
        });
        session.write(NOTE, NEW_TEXT);
        await vi.advanceTimersByTimeAsync(QUIET_MS);
        session.unlink(OTHER);
        await vi.advanceTimersByTimeAsync(QUIET_MS);
        finishFlush();
        await session.wait(QUIET_MS);
        expect(await session.listed('garden')).not.toContain(OTHER);
    });

    it('WHEN a note is written on a phone without a loaded model THEN the model is not loaded for it', async () => {
        Platform.isMobile = true;
        Object.assign(session.scenario.embedder, { loaded: false });
        const loadModel = vi.spyOn(session.plugin, 'ensureModelLoaded');
        session.write(NOTE, NEW_TEXT);
        await session.wait(QUIET_MS);
        expect({ loads: loadModel.mock.calls.length, flushes }).toEqual({ loads: 0, flushes: [[NOTE]] });
    });

    it('WHEN the plugin is unloaded before the note is quiet THEN nothing is indexed', async () => {
        session.write(NOTE, NEW_TEXT);
        session.plugin.quietNotes.dispose();
        await session.wait(QUIET_MS);
        expect(flushes).toEqual([]);
    });

    it('WHEN a note is created THEN it is found after 5 s of quiet', async () => {
        session.write('new.md', NEW_TEXT);
        await session.wait(QUIET_MS);
        expect(await session.notesWithWord(WORD)).toEqual(['new.md']);
    });

    it('WHEN a tool saves by deleting and writing the note again THEN it never leaves the index', async () => {
        session.unlink(NOTE);
        session.write(NOTE, NEW_TEXT);
        await session.wait(QUIET_MS - 1);
        const listedMeanwhile = await session.listed('telescopes');
        await session.wait(1);
        expect({ listedMeanwhile: listedMeanwhile.includes(NOTE), found: await session.notesWithWord(WORD) })
            .toEqual({ listedMeanwhile: true, found: [NOTE] });
    });

    it('WHEN sync changes only the time of a note THEN nothing is indexed', async () => {
        session.restamp(NOTE);
        await session.wait(QUIET_MS);
        expect(flushes).toEqual([]);
    });

    it('WHEN a file type that is not indexed changes THEN nothing is indexed', async () => {
        session.write('data.json', '{}');
        await session.wait(QUIET_MS);
        expect(flushes).toEqual([]);
    });

    it('WHEN another note is written every second THEN the quiet note is still indexed', async () => {
        session.write(NOTE, NEW_TEXT);
        for (let waited = 0; waited < QUIET_MS + MAX_BATCH_WAIT_MS; waited += SECOND) {
            session.write(OTHER, `log line ${waited}\n`);
            await session.wait(SECOND);
        }
        expect(flushes).toEqual([[NOTE]]);
    });

    it('WHEN two notes become quiet a moment apart THEN one flush takes both', async () => {
        session.write(NOTE, NEW_TEXT);
        await session.wait(2 * SECOND);
        session.write(OTHER, NEW_TEXT);
        await session.wait(QUIET_MS);
        expect(flushes).toEqual([[NOTE, OTHER]]);
    });

    it('WHEN notes become quiet during a flush THEN they are indexed right after it', async () => {
        session.write(NOTE, NEW_TEXT);
        let finishFlush!: () => void;
        const blocked = new Promise<void>(resolve => { finishFlush = resolve; });
        vi.mocked(session.scenario.orch.reindexDelta).mockImplementationOnce(async (dirty) => {
            flushes.push([...dirty]);
            await blocked;
            return { deletedPaths: 0, deletedChunks: 0, embedded: null, deferredEmbed: 0, sidecarHydrated: 0, carriedOver: 0, committedPaths: [] };
        });
        await vi.advanceTimersByTimeAsync(QUIET_MS);
        await vi.waitFor(() => { expect(flushes).toEqual([[NOTE]]); });
        session.write(OTHER, NEW_TEXT);
        await vi.advanceTimersByTimeAsync(QUIET_MS);
        finishFlush();
        await session.wait(QUIET_MS);
        expect(flushes).toEqual([[NOTE], [OTHER]]);
    });

    describe('WHEN an agent writes many notes over a few seconds', () => {
        const bulkPaths = Array.from({ length: BULK_COUNT }, (_, i) => `bulk/${i}.md`);
        const writeAll = async (): Promise<void> => {
            for (const [i, path] of bulkPaths.entries()) {
                session.write(path, `bulk note ${i}\n`);
                await vi.advanceTimersByTimeAsync(50);
            }
        };

        it('THEN one flush takes them all', async () => {
            await writeAll();
            await session.wait(QUIET_MS);
            expect(flushes.filter(f => f.length > 0).map(f => f.length)).toEqual([BULK_COUNT]);
        });

        it('THEN there is one start and one end notice', async () => {
            await writeAll();
            await session.wait(QUIET_MS);
            expect(notices.map(n => n.split(' ')[1])).toEqual(['indexing', 'indexed']);
        });

        it('THEN the note the user is editing is not indexed with them', async () => {
            session.openNote(OTHER);
            session.write(OTHER, NEW_TEXT);
            await writeAll();
            await session.wait(QUIET_MS);
            expect({ bulk: flushes[0].length, edited: flushes.flat().includes(OTHER) }).toEqual({ bulk: BULK_COUNT, edited: false });
        });
    });

    describe('AND the user has a note open', () => {
        beforeEach(() => { session.openNote(OTHER); });

        it('WHEN it is written THEN it is not indexed while it stays open', async () => {
            session.write(OTHER, NEW_TEXT);
            await session.wait(IDLE_MS);
            expect(flushes).toEqual([]);
        });

        it('WHEN it is edited while queued THEN a flush for a deleted note leaves it alone', async () => {
            session.openNote(NOTE);
            session.write(OTHER, NEW_TEXT); // saved just after the user left: queued
            session.openNote(OTHER);
            session.write(OTHER, `${NEW_TEXT} still typing\n`);
            session.unlink('f1.md');
            await session.wait(QUIET_MS);
            expect(flushes.flat()).toEqual([]);
        });

        it('WHEN it is written and the user leaves it THEN it is indexed after the idle time', async () => {
            session.write(OTHER, NEW_TEXT);
            session.openNote(NOTE);
            await session.wait(QUIET_MS);
            const afterQuiet = flushes.length;
            await session.wait(IDLE_MS);
            expect({ afterQuiet, flushes }).toEqual({ afterQuiet: 0, flushes: [[OTHER]] });
        });

        it('WHEN it is written and the user switches to another window THEN it is indexed at once', async () => {
            session.write(OTHER, NEW_TEXT);
            session.switchToOtherWindow();
            await session.settle();
            expect(await session.notesWithWord(WORD)).toEqual([OTHER]);
        });

        it('WHEN Obsidian saves the last edit just after the user left THEN it waits out the idle time', async () => {
            session.openNote(NOTE);
            await session.wait(2 * SECOND);
            session.write(OTHER, NEW_TEXT);
            await session.wait(QUIET_MS);
            const afterQuiet = flushes.length;
            await session.wait(IDLE_MS);
            expect({ afterQuiet, flushes }).toEqual({ afterQuiet: 0, flushes: [[OTHER]] });
        });

        it('WHEN an edited note waits out its idle time THEN a flush of an agent note leaves it alone', async () => {
            session.write(OTHER, NEW_TEXT);
            session.openNote('f1.md');
            await session.settle();
            session.write(NOTE, 'agent text\n');
            await session.wait(QUIET_MS);
            expect(flushes).toEqual([[NOTE]]);
        });
    });
});
