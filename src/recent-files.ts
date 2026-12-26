// The "files you were at last" order: the blank search box and the filter-only browse
// (search.ts browseFilterOnly) share it. Pure.

export interface RecentFile {
    path: string;
    // undefined: no longer in the vault (the index can be behind).
    modifiedMs: number | undefined;
    lastOpenedMs: number | undefined;
}

// Opened files first, newest open first; then the others, newest edit first. Equal
// times: by path, so the order never depends on the vault's file order.
export function byLastOpenedThenModified(a: RecentFile, b: RecentFile): number {
    const bothUnopened = a.lastOpenedMs === undefined && b.lastOpenedMs === undefined;
    const newestFirst = bothUnopened
        ? newestFirstUnknownLast(a.modifiedMs, b.modifiedMs)
        : newestFirstUnknownLast(a.lastOpenedMs, b.lastOpenedMs);
    if (newestFirst !== 0) return newestFirst;
    return compareText(a.path, b.path);
}

// The same order for index chunks; the chunks of one note stay together, by id.
export function browseByLastOpenedThenModified<T extends { note_path: string; chunk_id: string }>(
    chunks: readonly T[],
    fileAt: (path: string) => RecentFile,
): T[] {
    const files = new Map<string, RecentFile>();
    for (const { note_path } of chunks) if (!files.has(note_path)) files.set(note_path, fileAt(note_path));
    return [...chunks].sort((a, b) =>
        byLastOpenedThenModified(files.get(a.note_path)!, files.get(b.note_path)!) || compareText(a.chunk_id, b.chunk_id));
}

function newestFirstUnknownLast(a: number | undefined, b: number | undefined): number {
    if (a === b) return 0;
    if (a === undefined) return 1;
    if (b === undefined) return -1;
    return b - a;
}

function compareText(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0;
}
