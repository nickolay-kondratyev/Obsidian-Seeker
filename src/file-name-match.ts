// Exact file-name matches: the query IS the name of a file ("tmp" → tmp.md) or its
// path: absolute, from the vault root, or only the last folders ("inbox/tmp.md").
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
export const FILE_NAME_MATCH_TOOLTIP = 'Shown first: its file name or path is exactly your search text.';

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

// Step 1: ALL files whose name or path, with or without the extension, equals `text`.
// A file name cannot contain a slash, so a slash means that `text` is a path.
export function filesNamed<T extends NamedFile>(files: readonly T[], text: string, vaultName: string): T[] {
    const wanted = normalizeName(text).replace(/\\/g, '/'); // Windows paths
    if (wanted === '') return [];
    if (wanted.includes('/')) return filesAtPath(files, wanted, normalizeName(vaultName));
    return files.filter(f => normalizeName(f.basename) === wanted || normalizeName(f.name) === wanted);
}

// A path that goes through the vault folder (".../<vault name>/inbox/tmp.md") names one
// place in the vault. The vault's NAME decides, not its absolute location: the location
// differs per device and per symlink, and mobile has none.
function filesAtPath<T extends NamedFile>(files: readonly T[], wanted: string, vaultName: string): T[] {
    const typed = `/${wanted.replace(/^\/+/, '')}`;
    const inVault: T[] = [];
    const partial: T[] = [];
    for (const f of files) {
        const path = `/${normalizeName(f.path)}`;
        const forms = [path, path.slice(0, path.length - f.extension.length - 1)];
        // The full path from the vault root names exactly this file, so files deeper
        // in the vault that end in the same path do not compete with it.
        if (forms.includes(typed)) return [f];
        if (forms.some(form => typed.endsWith(`/${vaultName}${form}`))) inVault.push(f);
        else if (forms.some(form => form.endsWith(typed))) partial.push(f);
    }
    return inVault.length > 0 ? inVault : partial;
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
