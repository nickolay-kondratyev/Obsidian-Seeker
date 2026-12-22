// What the user does in Obsidian (create, edit, rename, delete, open a file) → what
// search returns. Drives the REAL SeekerPlugin event handlers over the tier-2
// harness; only Obsidian's event emitters are faked. Each change is drained through
// flushDirty(), which skips the plugin's debounce timers.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import type { TFile } from 'obsidian';
import { Scenario, FakeVault, encodeImage, fakeOcrEngine } from './test-harness/scenario';
import SeekerPlugin from './main';
import type { OpenHistoryStore } from './open-history';

const INDEX_DIR = 'idx';
const T_INDEXED = 1000;
const T_CHANGED = 2000;
const NOTE = 'note.md';
const OTHER = 'other.md';
const TOKEN = 'zqxjvblorp';
const FILLER = ['f1.md', 'f2.md', 'f3.md', 'f4.md'];

type Handler = (...args: unknown[]) => void;
class Emitter {
    private handlers: Record<string, Handler[]> = {};
    on(name: string, cb: Handler): object { (this.handlers[name] ??= []).push(cb); return {}; }
    emit(name: string, ...args: unknown[]): void { for (const cb of this.handlers[name] ?? []) cb(...args); }
}

class EventVault extends FakeVault {
    readonly events = new Emitter();
    on(name: string, cb: Handler): object { return this.events.on(name, cb); }
}

class EventWorkspace extends Emitter {
    active: TFile | null = null;
    onLayoutReady(cb: () => void): void { cb(); }
    getActiveFile(): TFile | null { return this.active; }
}

interface PluginInternals {
    store: unknown;
    orchestrator: unknown;
    embedder: unknown;
    logger: unknown;
    dirtyQueue: Set<string>;
    deletedQueue: Set<string>;
    idleTimer: number | null;
    structTimer: number | null;
    wireIncrementalIndexing(): void;
    startOpenHistory(indexDir: string): OpenHistoryStore;
    flushDirty(): Promise<void>;
}

// A running plugin over an indexed vault, driven by the user's actions.
class LiveSession {
    readonly vault = new EventVault();
    readonly workspace = new EventWorkspace();
    readonly scenario = new Scenario();
    plugin!: PluginInternals;
    private openHistory!: OpenHistoryStore;

    async start(notes: Record<string, string>): Promise<void> {
        this.scenario.vault = this.vault;
        await this.scenario.boot(
            { indexImages: true, sidecarEnabled: false },
            { indexDir: INDEX_DIR, ocrEngine: fakeOcrEngine() },
        );
        for (const [path, body] of Object.entries(notes)) this.vault.write(path, body, T_INDEXED);
        await this.scenario.coldStart();
        // A session in use. (A change that lands while the first index is still being
        // read into memory is served from the older saved keyword index for a moment.)
        await this.scenario.orch.search('warm');

        const app = { vault: this.vault, workspace: this.workspace };
        const plugin = new SeekerPlugin(app as never, { id: 'seeker' } as never) as unknown as PluginInternals;
        plugin.store = this.scenario.store;
        plugin.orchestrator = this.scenario.orch;
        plugin.embedder = this.scenario.embedder;
        plugin.logger = { deviceId: 'test', producerId: 'test', append: async () => {}, appendError: async (_: string, e: unknown) => { throw e; } };
        plugin.wireIncrementalIndexing();
        this.openHistory = plugin.startOpenHistory(INDEX_DIR);
        this.scenario.orch.setOpenHistory(this.openHistory);
        this.plugin = plugin;
    }

    private file(path: string): TFile { return this.vault.getAbstractFileByPath(path)!; }

    async createNote(path: string, body: string): Promise<void> {
        this.vault.write(path, body, T_CHANGED);
        await this.created(path);
    }
    async createImage(path: string, textInImage: string): Promise<void> {
        this.vault.writeImage(path, encodeImage(textInImage), T_CHANGED);
        await this.created(path);
    }
    private async created(path: string): Promise<void> {
        this.vault.events.emit('create', this.file(path));
        await this.plugin.flushDirty();
    }
    async deleteFile(path: string): Promise<void> {
        const file = this.file(path);
        this.vault.remove(path);
        this.vault.events.emit('delete', file);
        await this.plugin.flushDirty();
    }
    async renameNote(from: string, to: string, body: string): Promise<void> {
        this.vault.remove(from);
        this.vault.write(to, body, T_INDEXED);
        this.vault.events.emit('rename', this.file(to), from);
        await this.plugin.flushDirty();
    }
    openNote(path: string): void {
        this.workspace.active = this.file(path);
        this.workspace.emit('active-leaf-change');
        this.workspace.emit('file-open', this.workspace.active);
    }
    // An edit is picked up when the user leaves the note, not on each save.
    async editNoteThenOpen(path: string, body: string, next: string): Promise<void> {
        this.openNote(path);
        this.vault.write(path, body, T_CHANGED);
        this.workspace.active = this.file(path); // the live TFile carries the new mtime
        this.workspace.emit('active-leaf-change');
        this.openNote(next);
        await vi.waitFor(() => { expect(this.plugin.dirtyQueue.has(path)).toBe(true); });
        await this.plugin.flushDirty();
    }

    // Notes whose indexed text contains the word (bm25 0 = no such word in the note).
    async notesWithWord(word: string): Promise<string[]> {
        const { results } = await this.scenario.orch.search(word);
        return results.filter(r => r.ranking_signals.bm25 > 0).map(r => r.note_path);
    }
    async listed(query: string): Promise<string[]> {
        return (await this.scenario.orch.search(query)).results.map(r => r.note_path);
    }

    async teardown(): Promise<void> {
        if (this.plugin.idleTimer != null) window.clearTimeout(this.plugin.idleTimer);
        if (this.plugin.structTimer != null) window.clearTimeout(this.plugin.structTimer);
        await this.openHistory.dispose();
        await this.scenario.teardown();
    }
}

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
