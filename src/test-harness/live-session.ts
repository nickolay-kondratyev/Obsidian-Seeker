// A running SeekerPlugin over the scenario harness: Obsidian's vault, workspace and window
// events come from the test, the plugin's handlers and debounce timers are the real ones.
// Time is fake from the end of start() on: pass it with wait().
import { expect, vi } from 'vitest';
import type { TFile } from 'obsidian';
import { Scenario, FakeVault, encodeImage, fakeOcrEngine } from './scenario';
import SeekerPlugin from '../main';
import type { OpenHistoryStore } from '../open-history';
import type { SeekerSettings } from '../types';

const INDEX_DIR = 'idx';
const T_INDEXED = 1000;
const T_CHANGED = 2000;
// Longer than the plugin's short timer for deletes and moves, far below its idle time for edits.
export const STRUCTURAL_FLUSH_WAIT_MS = 5000;
// Longer than the chain of IndexedDB reads between a timer and the flush it starts.
const IDLE_TURNS_TO_SETTLE = 50;

type Handler = (...args: unknown[]) => void;
class Emitter {
    private handlers: Record<string, Handler[]> = {};
    on(name: string, cb: Handler): object { (this.handlers[name] ??= []).push(cb); return {}; }
    emit(name: string, ...args: unknown[]): void { for (const cb of this.handlers[name] ?? []) cb(...args); }
}

class EventVault extends FakeVault {
    readonly events = new Emitter();
    on(name: string, cb: Handler): object { return this.events.on(name, cb); }

    // Obsidian keeps ONE TFile per file and updates its stat; the plugin holds on to it.
    private readonly liveFiles = new Map<string, TFile>();
    override getAbstractFileByPath(path: string): TFile | null {
        const current = super.getAbstractFileByPath(path);
        if (!current) { this.liveFiles.delete(path); return null; }
        const live = this.liveFiles.get(path) ?? current;
        live.stat = current.stat;
        this.liveFiles.set(path, live);
        return live;
    }
}

class EventWorkspace extends Emitter {
    active: TFile | null = null;
    readonly layoutReady = true;
    onLayoutReady(cb: () => void): void { cb(); }
    getActiveFile(): TFile | null { return this.active; }
    getLeavesOfType(): never[] { return []; }
}

interface PluginInternals {
    settings: SeekerSettings;
    setSemanticSearch(on: boolean): Promise<void>;
    saveSettings(): Promise<void>;
    store: unknown;
    orchestrator: unknown;
    embedder: unknown;
    logger: unknown;
    dirtyQueue: Set<string>;
    deletedQueue: Set<string>;
    idleTimer: number | null;
    structTimer: number | null;
    flushing: boolean;
    catchUpRunning: boolean;
    registerDomEvent(el: unknown, type: string, cb: () => void): void;
    wireIncrementalIndexing(): void;
    startOpenHistory(indexDir: string): OpenHistoryStore;
    flushDirty(): Promise<void>;
}

// A running plugin over an indexed vault, driven by the user's actions.
export class LiveSession {
    readonly vault = new EventVault();
    readonly workspace = new EventWorkspace();
    readonly scenario = new Scenario();
    plugin!: PluginInternals;
    private openHistory!: OpenHistoryStore;
    private blurWindow!: () => void;
    private lastMtime = T_CHANGED;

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

        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        vi.stubGlobal('activeDocument', { hidden: false });
        const app = { vault: this.vault, workspace: this.workspace };
        const plugin = new SeekerPlugin(app as never, { id: 'seeker' } as never) as unknown as PluginInternals;
        plugin.settings = this.scenario.settings;
        plugin.store = this.scenario.store;
        plugin.orchestrator = this.scenario.orch;
        plugin.embedder = this.scenario.embedder;
        plugin.logger = { deviceId: 'test', producerId: 'test', append: async () => {}, appendError: async (_: string, e: unknown) => { throw e; } };
        plugin.registerDomEvent = (_el, type, cb) => { if (type === 'blur') this.blurWindow = cb; };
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
        await this.flushNow();
    }
    // The user types in the open note. Nothing is drained.
    write(path: string, body: string): void { this.vault.write(path, body, ++this.lastMtime); }
    // Deleted without draining.
    unlink(path: string): void {
        const file = this.file(path);
        this.vault.remove(path);
        this.vault.events.emit('delete', file);
    }
    switchToOtherWindow(): void { this.blurWindow(); }

    private async flushNow(): Promise<void> {
        const flushed = this.plugin.flushDirty();
        await this.settle();
        await flushed;
    }

    // Time passes, and the indexing work it triggered finishes.
    async wait(ms: number): Promise<void> {
        await vi.advanceTimersByTimeAsync(ms);
        await this.settle();
    }
    async settle(): Promise<void> {
        let idleTurns = 0;
        while (idleTurns < IDLE_TURNS_TO_SETTLE) {
            const busy = this.plugin.flushing || this.plugin.catchUpRunning;
            // IndexedDB runs on real setImmediate. The pacer yields on fake zero timers; one
            // set inside a timer callback is due 1 ms later. Idle turns take no fake time.
            await new Promise(resolve => setImmediate(resolve));
            await vi.advanceTimersByTimeAsync(busy ? 1 : 0);
            idleTurns = busy ? 0 : idleTurns + 1;
        }
    }
    async deleteFile(path: string): Promise<void> {
        const file = this.file(path);
        this.vault.remove(path);
        this.vault.events.emit('delete', file);
        await this.flushNow();
    }
    async renameNote(from: string, to: string, body: string): Promise<void> {
        this.vault.remove(from);
        this.vault.write(to, body, T_INDEXED);
        this.vault.events.emit('rename', this.file(to), from);
        await this.flushNow();
    }
    // Renamed without draining, while it is the open note.
    renameOpenNote(from: string, to: string, body: string): void {
        this.vault.remove(from);
        this.vault.write(to, body, ++this.lastMtime);
        this.workspace.active = this.file(to);
        this.vault.events.emit('rename', this.file(to), from);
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
        this.openNote(next);
        await vi.waitFor(() => { expect(this.plugin.dirtyQueue.has(path)).toBe(true); });
        await this.flushNow();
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
        vi.useRealTimers();
        vi.unstubAllGlobals();
        await this.openHistory.dispose();
        await this.scenario.teardown();
    }
}
