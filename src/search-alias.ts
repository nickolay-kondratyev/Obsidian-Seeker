// Search aliases: a short word that Ctrl+Space or Tab in the search box replaces with a
// longer search text, usually a filter (`cth` → `comm-to-human/`).
//
// Unlike a folder alias (folder-filter.ts), which widens a folder filter while the
// query is parsed, a search alias only rewrites what the user typed: the parser and
// the index never see it. The rewrite itself is applySearchAlias in query-field.ts.
//
// Pure and Obsidian-free. Persisted in SeekerSettings.searchAliases.

export interface SearchAlias {
    alias: string;      // typed word, e.g. 'cth'
    expansion: string;  // search text it becomes, e.g. 'comm-to-human/'
}

// The how-to rows shown above the aliases in the settings.
export const SEARCH_ALIAS_EXAMPLES: readonly (SearchAlias & { meaning: string })[] = [
    { alias: 'today', expansion: 'opened-after:0d', meaning: 'opened since the start of today' },
    { alias: 'week', expansion: 'opened-after:7d', meaning: 'opened in the last 7 days' },
    { alias: 'cth', expansion: 'comm-to-human/', meaning: 'in the comm-to-human folder' },
    { alias: 'proj', expansion: '#project', meaning: 'with the tag #project' },
    { alias: 'bud', expansion: 'f:budget', meaning: 'that contain the word budget' },
];

// Persisted value → live rows. Keeps blank and invalid rows, so a half-edited row
// survives a reload; searchAliasExpansion skips them.
export function searchAliasesFromPersisted(raw: unknown): SearchAlias[] {
    if (!Array.isArray(raw)) return [];
    const rows: SearchAlias[] = [];
    for (const item of raw) {
        const row = item as Partial<SearchAlias> | null;
        if (row && typeof row.alias === 'string' && typeof row.expansion === 'string') {
            rows.push({ alias: row.alias, expansion: row.expansion });
        }
    }
    return rows;
}

const aliasKey = (alias: string): string => alias.trim().toLowerCase();

// One plain-language problem per row (null = usable), indexes aligned with `rows`.
// A completely blank, just-added row is not an error yet. Of rows that share a
// word the first one works; the later ones carry the error.
export function searchAliasErrors(rows: readonly SearchAlias[]): (string | null)[] {
    const taken = new Set<string>();
    return rows.map(row => {
        const key = aliasKey(row.alias);
        const expansion = row.expansion.trim();
        if (key === '' && expansion === '') return null;
        if (key === '' || expansion === '') {
            return 'Fill in both the alias and the search text it becomes. This row is ignored until both are filled in.';
        }
        if (/\s/.test(key)) return 'An alias must be one word, without spaces. This row is ignored until fixed.';
        if (taken.has(key)) return 'Another row already uses this alias. This row is ignored until you change its alias.';
        taken.add(key);
        return null;
    });
}

// The search text `word` stands for (capitals don't matter), or null when no usable
// alias equals it.
export function searchAliasExpansion(word: string, rows: readonly SearchAlias[]): string | null {
    const key = aliasKey(word);
    if (key === '') return null;
    const errors = searchAliasErrors(rows);
    const row = rows.find((r, i) => errors[i] === null && aliasKey(r.alias) === key);
    return row ? row.expansion.trim() : null;
}
