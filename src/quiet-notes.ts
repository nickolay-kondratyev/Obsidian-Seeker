// Notes changed outside the editor (agents, git, sync), each waiting until nobody has
// written to it for `quietMs`. Obsidian-free.
//
// Notes that are quiet are handed over TOGETHER: while other notes are still settling, a
// quiet note waits for them, but never longer than `maxBatchWaitMs`. So a bulk write makes
// one or a few batches instead of one per file, and a constant stream of writes elsewhere
// cannot starve a quiet note.

export interface QuietNotesTimers {
    setTimeout: (fn: () => void, ms: number) => number;
    clearTimeout: (handle: number) => void;
}

export interface QuietNotesOptions {
    quietMs: number;
    maxBatchWaitMs: number;
    now: () => number;
    timers: QuietNotesTimers;
    onQuiet: (paths: string[]) => void;
}

export class QuietNotes {
    // path → time of its last change. Insertion order is change order (touch re-inserts),
    // so the first entry is the longest-quiet note.
    private changedAt = new Map<string, number>();
    private newestChangeAt = 0;
    private timer: number | null = null;

    constructor(private readonly opts: QuietNotesOptions) {}

    get size(): number { return this.changedAt.size; }
    has(path: string): boolean { return this.changedAt.has(path); }

    // The note changed: its quiet period starts again.
    touch(path: string): void {
        this.newestChangeAt = this.opts.now();
        this.changedAt.delete(path);
        this.changedAt.set(path, this.newestChangeAt);
        this.schedule();
    }

    // The note is gone from this path, or is handled elsewhere.
    forget(path: string): void {
        if (this.changedAt.delete(path)) this.schedule();
    }

    // Every waiting note, quiet or not; none is waiting afterwards.
    takeAll(): string[] {
        const paths = [...this.changedAt.keys()];
        this.changedAt.clear();
        this.schedule();
        return paths;
    }

    dispose(): void { this.takeAll(); }

    private schedule(): void {
        if (this.timer != null) { this.opts.timers.clearTimeout(this.timer); this.timer = null; }
        const oldest = this.changedAt.values().next();
        if (oldest.done) return;
        const allQuietAt = this.newestChangeAt + this.opts.quietMs;
        const longestWaitAt = oldest.value + this.opts.quietMs + this.opts.maxBatchWaitMs;
        const delay = Math.max(0, Math.min(allQuietAt, longestWaitAt) - this.opts.now());
        this.timer = this.opts.timers.setTimeout(() => { this.timer = null; this.handOverQuiet(); }, delay);
    }

    private handOverQuiet(): void {
        const quietSince = this.opts.now() - this.opts.quietMs;
        const quiet = [...this.changedAt].filter(([, at]) => at <= quietSince).map(([path]) => path);
        for (const path of quiet) this.changedAt.delete(path);
        this.schedule();
        if (quiet.length > 0) this.opts.onQuiet(quiet);
    }
}
