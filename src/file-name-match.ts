// Exact file-name matches: the query IS the name of a file ("tmp" → tmp.md).
//
// Read from the live vault file list, so the search modal can list the file on the
// keystroke, before the debounce and the model load. Pure and Obsidian-free.
// SearchOrchestrator.fileNameMatches wires it (and applies the query's filters
// between the two steps below), and search() pins the same files first, so the
// early row never moves.

// Many folders can hold a file with one name (README, index). A few lead; the
// others rank normally, so they cannot push out every other result.
export const FILE_NAME_MATCH_MAX = 5;

export const FILE_NAME_MATCH_LABEL = 'File name match';
export const FILE_NAME_MATCH_TOOLTIP = 'Shown first: its file name is exactly your search text.';

export interface NamedFile {
    path: string;
    name: string;      // with extension
    basename: string;  // without extension
    extension: string;
    stat: { mtime: number };
}

// Case and Unicode form do not count (macOS can store names as NFD). Everything
// else does: this is an exact match, not a fuzzy one.
function normalizeName(name: string): string {
    return name.normalize('NFC').toLowerCase().trim();
}

// Step 1: ALL files whose name, with or without the extension, equals `text`.
export function filesNamed<T extends NamedFile>(files: readonly T[], text: string): T[] {
    const wanted = normalizeName(text);
    if (wanted === '') return [];
    return files.filter(f => normalizeName(f.basename) === wanted || normalizeName(f.name) === wanted);
}

// Step 2: the ones to list. Notes first, then most recently modified, then path;
// capped at FILE_NAME_MATCH_MAX. Drop ineligible files BEFORE this call, so they
// cannot use up a slot.
export function leadingFileNameMatches<T extends NamedFile>(eligible: readonly T[]): T[] {
    const isNote = (f: T): number => (f.extension === 'md' ? 0 : 1);
    return [...eligible]
        .sort((a, b) => isNote(a) - isNote(b) || b.stat.mtime - a.stat.mtime || (a.path < b.path ? -1 : 1))
        .slice(0, FILE_NAME_MATCH_MAX);
}
