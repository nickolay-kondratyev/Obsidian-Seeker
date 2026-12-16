// Direct-match rules: pin notes whose frontmatter property EQUALS a query word.
//
// A rule is a query regex + a frontmatter property name (SeekerSettings.
// directMatchRules). Each whitespace-separated word of the query's free text
// (parseQuery's cleanedQuery, so filter operators never count) is tested against
// every rule; the regex's matched text becomes a lookup key, and every note whose
// property equals that key exactly ranks ABOVE all hybrid results. Example: the
// default rule `^tid_.*_e$` → `id` pins the note with `id: tid_abc123_e` for the
// query `tid_abc123_e`.
//
// WHY per word, not the whole query: an id usually rides along with other words
// ("tid_abc123_e retro notes"), and anchored patterns like the default would never
// match a multi-word query. Cost: a pattern that contains whitespace never matches.
//
// Pure and Obsidian-free. search.ts (SearchOrchestrator.search) wires it to the
// resident frame, whose chunk metadata.properties already carries every
// frontmatter value (chunker.ts extractProperties: scalars string-coerced, lists
// as string[], tags/aliases skipped) — so no index change and no version bump.

export interface DirectMatchRule {
    // JavaScript regular expression source, no flags. Tested against one query word.
    pattern: string;
    // Frontmatter property name. Compared case-insensitively (Obsidian treats
    // property names case-insensitively in its Properties UI).
    field: string;
}

// Seeded only when data.json has no directMatchRules key at all (fresh install or
// an install from before this setting): a saved empty list stays empty.
export const DEFAULT_DIRECT_MATCH_RULES: readonly DirectMatchRule[] = Object.freeze([
    Object.freeze({ pattern: '^tid_.*_e$', field: 'id' }),
]);

// The persisted value → live rules. Absent → a fresh copy of the defaults; any
// other non-array → defaults too (a hand-broken value must not lose the feature);
// an array keeps only well-shaped entries (strings), INCLUDING invalid regexes, so
// the user's in-progress input survives a reload (search skips them).
export function directMatchRulesFromPersisted(raw: unknown): DirectMatchRule[] {
    if (!Array.isArray(raw)) return DEFAULT_DIRECT_MATCH_RULES.map(r => ({ ...r }));
    const rules: DirectMatchRule[] = [];
    for (const item of raw) {
        const r = item as Partial<DirectMatchRule> | null;
        if (r && typeof r.pattern === 'string' && typeof r.field === 'string') rules.push({ pattern: r.pattern, field: r.field });
    }
    return rules;
}

// Plain-language problem with a rule, or null when the rule is usable.
export function directMatchRuleError(rule: DirectMatchRule): string | null {
    if (rule.pattern.trim() === '') return 'Enter a pattern to match against search words.';
    try {
        new RegExp(rule.pattern);
    } catch (e) {
        const detail = e instanceof Error ? e.message.replace(/^Invalid regular expression: /, '') : String(e);
        return `This pattern is not a valid regular expression (${detail}). The rule is skipped until you fix it.`;
    }
    if (rule.field.trim() === '') return 'Enter the property name to look up. The rule is skipped until you add one.';
    return null;
}

export interface CompiledDirectMatchRule {
    regex: RegExp;
    field: string; // trimmed
}

// Usable rules only: invalid or incomplete ones are skipped, never thrown — a bad
// rule must never break search.
export function compileDirectMatchRules(rules: readonly DirectMatchRule[]): CompiledDirectMatchRule[] {
    const out: CompiledDirectMatchRule[] = [];
    for (const rule of rules) {
        if (directMatchRuleError(rule) !== null) continue;
        out.push({ regex: new RegExp(rule.pattern), field: rule.field.trim() });
    }
    return out;
}

// One lookup: notes whose `field` equals `value` exactly. Also the marker carried
// on each pinned result (ScoredChunk.directMatch).
export interface DirectMatchKey {
    field: string;
    value: string;
}

// Every (rule, query word) hit → lookup key, deduped, in rule order then word
// order. The key value is the regex's matched text (the whole word for an
// anchored pattern); an empty match is ignored (it would equal nothing useful).
export function directMatchKeys(cleanedQuery: string, rules: readonly CompiledDirectMatchRule[]): DirectMatchKey[] {
    const words = cleanedQuery.split(/\s+/).filter(Boolean);
    const keys: DirectMatchKey[] = [];
    const seen = new Set<string>();
    for (const rule of rules) {
        for (const word of words) {
            const m = rule.regex.exec(word);
            if (!m || m[0] === '') continue;
            const id = `${rule.field.toLowerCase()}\u0000${m[0]}`;
            if (seen.has(id)) continue;
            seen.add(id);
            keys.push({ field: rule.field, value: m[0] });
        }
    }
    return keys;
}

// The first key the note's properties satisfy, or null. Property name compared
// case-insensitively; value compared exactly after trimming. A list property
// matches when any element equals the key (Obsidian's list-property semantics,
// same as the `[key:value]` filter). Numbers/booleans arrive string-coerced.
export function matchingDirectMatchKey(
    properties: Readonly<Record<string, string | string[]>>,
    keys: readonly DirectMatchKey[],
): DirectMatchKey | null {
    for (const key of keys) {
        const wanted = key.field.toLowerCase();
        for (const [name, value] of Object.entries(properties)) {
            if (name.toLowerCase() !== wanted) continue;
            const values = Array.isArray(value) ? value : [value];
            if (values.some(v => v.trim() === key.value)) return key;
        }
    }
    return null;
}

export interface DirectMatchCandidate {
    note_path: string;
    start_line: number;
    metadata: { properties: Readonly<Record<string, string | string[]>> };
}

export interface DirectMatchRow {
    row: number;          // index into the scanned chunk list
    key: DirectMatchKey;  // the lookup the note satisfied
}

// One row per matching note: its first chunk (lowest start_line — the note's
// top, where the frontmatter sits). `isEligible(row)` drops rows the search
// must not return (tombstoned, filtered out). Ordered by key order, then note
// path, so several notes sharing one id list deterministically.
export function selectDirectMatchRows(
    chunks: readonly DirectMatchCandidate[],
    keys: readonly DirectMatchKey[],
    isEligible: (row: number) => boolean,
): DirectMatchRow[] {
    if (keys.length === 0) return [];
    const byNote = new Map<string, DirectMatchRow>();
    for (let row = 0; row < chunks.length; row++) {
        if (!isEligible(row)) continue;
        const chunk = chunks[row];
        const seen = byNote.get(chunk.note_path);
        if (seen) {
            if (chunk.start_line < chunks[seen.row].start_line) seen.row = row;
            continue;
        }
        const key = matchingDirectMatchKey(chunk.metadata.properties, keys);
        if (key) byNote.set(chunk.note_path, { row, key });
    }
    const keyOrder = new Map(keys.map((k, i) => [k, i]));
    return [...byNote.values()].sort((a, b) =>
        (keyOrder.get(a.key)! - keyOrder.get(b.key)!)
        || (chunks[a.row].note_path < chunks[b.row].note_path ? -1 : chunks[a.row].note_path > chunks[b.row].note_path ? 1 : 0));
}

// Pinned results first (in the given order), then the regular results minus any
// note already pinned; capped at topK. Keyed on note_path: one row per note.
export function mergePinnedResults<T extends { note_path: string }>(pinned: readonly T[], regular: readonly T[], topK: number): T[] {
    const pinnedPaths = new Set(pinned.map(p => p.note_path));
    return [...pinned, ...regular.filter(r => !pinnedPaths.has(r.note_path))].slice(0, topK);
}

// ---- Display copy (search modal row badge + seeker:search CLI) ----------------
// User words: "Direct match" is the settings section name, "property" the
// frontmatter term. Shown INSTEAD of the hybrid score on a pinned row: its rank
// comes from the rule, not from a score.

// One-line label, e.g. "Direct match · id = tid_abc123_e".
export function directMatchLabel(key: DirectMatchKey): string {
    return `Direct match · ${key.field} = ${key.value}`;
}

// Hover explanation: why the row is first and where the rule lives.
export function directMatchTooltip(key: DirectMatchKey): string {
    return `Shown first: its "${key.field}" property equals ${key.value}. Rules: Settings → Seeker → Direct matches.`;
}
