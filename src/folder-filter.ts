// Folder shorthand filters and folder aliases.
//
// A standalone query word ending in `/` (`parsing/`, `projects/parsing/`) is a
// hard folder filter (see query-parser.ts). This module holds the pure,
// Obsidian-free rules behind it:
//   • path normalization + persisted alias sanitize + plain-language row errors
//   • alias expansion (an alias word resolves to itself AND its configured
//     target folder, transitively and cycle-safe; typing the target does NOT
//     expand back to the alias)
//   • note-path matching: the note's parent directory segments must contain the
//     folder path as a contiguous, case-insensitive run at ANY depth.
//
// Aliases live in SeekerSettings.folderAliases and are edited in the settings
// tab's "Folder aliases" section. Expansion happens in parseQuery using
// FilterContext.folderAliases, so the parser's QueryFilters.includeFolders is
// the single expanded source the matcher reads.

export interface FolderAlias {
    alias: string;   // typed folder word, e.g. 'cth/'
    folder: string;  // target folder, e.g. 'comm-to-human/'
}

// Trim surrounding whitespace and slashes; preserve case and internal spaces.
export function normalizeFolderPath(raw: string): string {
    return raw.trim().replace(/^\/+|\/+$/g, '').trim();
}

// Persisted value → live alias rows. Non-array → []; keep rows whose alias and
// folder are both strings, INCLUDING blank ones so in-progress editor rows
// survive a reload (search ignores invalid rows via folderAliasError).
export function folderAliasesFromPersisted(raw: unknown): FolderAlias[] {
    if (!Array.isArray(raw)) return [];
    const rows: FolderAlias[] = [];
    for (const item of raw) {
        const row = item as Partial<FolderAlias> | null;
        if (row && typeof row.alias === 'string' && typeof row.folder === 'string') {
            rows.push({ alias: row.alias, folder: row.folder });
        }
    }
    return rows;
}

// Plain-language problem with an alias row, or null when it is usable.
// A just-added completely blank row is not an error yet (nothing typed).
export function folderAliasError(row: FolderAlias): string | null {
    if (row.alias.trim() === '' && row.folder.trim() === '') return null;
    const alias = normalizeFolderPath(row.alias);
    if (alias === '' || normalizeFolderPath(row.folder) === '') {
        return 'Fill in both the folder word and the folder it points to. This row is ignored until both are filled in.';
    }
    if (!isTypeableFolderWord(alias)) {
        return 'This folder word can\'t be typed in search. Use non-empty parts separated by /, with no spaces and none of \\ : * ? " < > | [ ], and don\'t start it with -. This row is ignored until fixed.';
    }
    return null;
}

// Alias keys are typed in search as folder shorthand words (see
// folderShorthandPath below), so they must fit that grammar: `/`-separated
// non-empty runs excluding whitespace and the vault-illegal characters, and no
// leading `-` (the parser's folder alternative excludes it so negation syntax
// keeps precedence).
const FOLDER_WORD_SEGMENT_SRC = '[^\\s/\\\\:*?"<>|\\[\\]]';
// The shorthand alternative shared with query-parser's INLINE_FILTER_RE, so the
// parser and the pill commit grammar cannot drift.
export const FOLDER_SHORTHAND_SRC = `(?:${FOLDER_WORD_SEGMENT_SRC}+/)+`;
const FOLDER_WORD_SEGMENT_RE = new RegExp(`^${FOLDER_WORD_SEGMENT_SRC}+$`);

function isTypeableFolderWord(normalized: string): boolean {
    if (normalized.startsWith('-')) return false;
    return normalized.split('/').every(segment => segment !== '' && FOLDER_WORD_SEGMENT_RE.test(segment));
}

// The search-side folder shorthand token (`parsing/`, `projects/parsing/`) →
// its normalized folder path (no trailing slash), or null when the token is
// not what query-parser's folder alternative binds: `/`-separated non-empty
// segments excluding whitespace and the vault-illegal characters, ending in
// exactly one `/`, and not starting with `-` (negation syntax keeps precedence).
export function folderShorthandPath(token: string): string | null {
    if (!token.endsWith('/')) return null;
    const path = token.slice(0, -1);
    return isTypeableFolderWord(path) ? path : null;
}

// Expand typed folder terms into the folder paths the matcher checks, preserving
// first-seen order and deduping case-insensitively. Each term always includes
// itself; when it equals an alias key (case-insensitive, slashes/whitespace
// normalized) its target folder(s) are added too, following alias chains until
// no new folders appear (cycle-safe). Typing a target folder never expands to
// the alias. Invalid/blank alias rows are ignored.
export function expandFolderTerms(terms: readonly string[], aliases: readonly FolderAlias[] = []): string[] {
    const targetsByAlias = new Map<string, string[]>();
    for (const row of aliases) {
        if (folderAliasError(row) !== null) continue;
        const key = normalizeFolderPath(row.alias).toLowerCase();
        const target = normalizeFolderPath(row.folder);
        if (key === '' || target === '') continue;
        const targets = targetsByAlias.get(key) ?? [];
        targets.push(target);
        targetsByAlias.set(key, targets);
    }

    const out: string[] = [];
    const seen = new Set<string>();
    const visit = (start: string): void => {
        const pending = [start];
        while (pending.length > 0) {
            const current = pending.shift()!;
            const key = current.toLowerCase();
            if (seen.has(key)) continue; // already expanded (also breaks alias cycles)
            seen.add(key);
            out.push(current);
            const targets = targetsByAlias.get(key);
            if (targets) pending.push(...targets);
        }
    };

    for (const raw of terms) {
        const term = normalizeFolderPath(raw);
        if (term !== '') visit(term);
    }
    return out;
}

// Precompile folder terms into lowercased segment runs. compileMatcher calls
// this ONCE per query; the hot path then compares against the precompiled runs
// instead of re-normalizing every folder on every chunk.
export function compileFolderSegments(folders: readonly string[]): string[][] {
    const out: string[][] = [];
    for (const raw of folders) {
        const folder = normalizeFolderPath(raw);
        if (folder === '') continue;
        const wanted = folder.split('/').filter(Boolean).map(segment => segment.toLowerCase());
        if (wanted.length > 0) out.push(wanted);
    }
    return out;
}

// True when `notePath`'s parent directory segments contain any precompiled
// folder segment run as a contiguous, case-insensitive run at ANY depth.
export function isNoteUnderFolderSegments(notePath: string, folders: readonly (readonly string[])[]): boolean {
    if (folders.length === 0) return false;
    const slash = notePath.lastIndexOf('/');
    if (slash <= 0) return false; // root file (or empty parent): no folder segments
    const dirs = notePath.slice(0, slash).split('/').map(segment => segment.toLowerCase());

    for (const wanted of folders) {
        for (let start = 0; start + wanted.length <= dirs.length; start++) {
            let matches = true;
            for (let i = 0; i < wanted.length; i++) {
                if (dirs[start + i] !== wanted[i]) { matches = false; break; }
            }
            if (matches) return true;
        }
    }
    return false;
}

// True when `notePath` sits under any folder in `folders`. The note's parent
// directory segments must contain the folder path as a contiguous run at ANY
// depth, compared case-insensitively: `parsing/` matches `parsing/a.md`,
// `parsing/sub/a.md` and `Projects/parsing/a.md`, but not `myparsing/a.md` or
// the root file `parsing.md`; `projects/parsing/` matches `projects/parsing/a.md`
// and `x/projects/parsing/a.md`. Empty folders list or empty folder term → false.
export function isNoteUnderAnyFolder(notePath: string, folders: readonly string[]): boolean {
    return isNoteUnderFolderSegments(notePath, compileFolderSegments(folders));
}
