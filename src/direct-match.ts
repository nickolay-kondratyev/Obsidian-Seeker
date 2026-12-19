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
//
// A rule can also enable SIMPLE SEARCH (rule.simpleSearch). A query whose free
// text is ONLY ids matching such rules (filters allowed) skips hybrid search and
// the embedding model: search.ts lists notes that mention the id (title/body or
// frontmatter values) and ranks direct matches above mentions above the rest.

export interface DirectMatchRule {
    // JavaScript regular expression source, no flags. Tested against one query word.
    pattern: string;
    // Frontmatter property name. Compared case-insensitively (Obsidian treats
    // property names case-insensitively in its Properties UI).
    field: string;
    // ON: answer searches whose free text is only ids matching this rule without
    // the embedding model (simple search). OFF (default; absent in old data.json):
    // the rule only pins in hybrid search, as before.
    simpleSearch: boolean;
}

// Seeded only when data.json has no directMatchRules key at all (fresh install or
// an install from before this setting): a saved empty list stays empty.
export const DEFAULT_DIRECT_MATCH_RULES: readonly DirectMatchRule[] = Object.freeze([
    Object.freeze({ pattern: '^tid_.*_e$', field: 'id', simpleSearch: false }),
]);

// The persisted value → live rules. Absent → a fresh copy of the defaults; any
// other non-array → defaults too (a hand-broken value must not lose the feature);
// an array keeps only well-shaped entries (strings), INCLUDING invalid regexes, so
// the user's in-progress input survives a reload (search skips them). A rule saved
// before simpleSearch existed loads with simpleSearch: false (today's behavior).
export function directMatchRulesFromPersisted(raw: unknown): DirectMatchRule[] {
    if (!Array.isArray(raw)) return DEFAULT_DIRECT_MATCH_RULES.map(r => ({ ...r }));
    const rules: DirectMatchRule[] = [];
    for (const item of raw) {
        const r = item as Partial<DirectMatchRule> | null;
        if (r && typeof r.pattern === 'string' && typeof r.field === 'string') {
            rules.push({ pattern: r.pattern, field: r.field, simpleSearch: r.simpleSearch === true });
        }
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
    simpleSearch: boolean;
}

// Usable rules only: invalid or incomplete ones are skipped, never thrown — a bad
// rule must never break search.
export function compileDirectMatchRules(rules: readonly DirectMatchRule[]): CompiledDirectMatchRule[] {
    const out: CompiledDirectMatchRule[] = [];
    for (const rule of rules) {
        if (directMatchRuleError(rule) !== null) continue;
        out.push({ regex: new RegExp(rule.pattern), field: rule.field.trim(), simpleSearch: rule.simpleSearch === true });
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

// Simple-search keys: non-null only when `cleanedQuery` has free text and EVERY
// whitespace-separated word matches (non-empty) at least one rule whose
// simpleSearch toggle is ON. The keys come from those rules only, deduped in rule
// then word order (see directMatchKeys). Null → not a simple search (hybrid).
export function simpleSearchKeys(
    cleanedQuery: string,
    rules: readonly CompiledDirectMatchRule[],
): DirectMatchKey[] | null {
    const words = cleanedQuery.split(/\s+/).filter(Boolean);
    if (words.length === 0) return null;
    const enabled = rules.filter(r => r.simpleSearch);
    if (enabled.length === 0) return null;
    for (const word of words) {
        const covered = enabled.some(r => {
            const m = r.regex.exec(word);
            return m !== null && m[0] !== '';
        });
        if (!covered) return null;
    }
    return directMatchKeys(cleanedQuery, enabled);
}

// ---- Mention detection (simple search) ----------------------------------------
// A note "mentions" the queried id when that exact id appears as its own token in
// the note's indexed text (title, body) or frontmatter/property values. The id
// comes from the configured rule pattern via directMatchKeys — there is no second
// hardcoded ticket-id regex to drift from the rule.

const TOKEN_CHAR_RE = /[\p{L}\p{N}_]/u;

// True when `value` occurs in `text` not glued to a letter, digit, or underscore
// on either side: `tid_724_e` matches "(tid_724_e)." but not "tid_724_e2" or
// "my_tid_724_e". Case-sensitive, matching the case-sensitive rule pattern.
export function textMentionsValue(text: string, value: string): boolean {
    if (value === '') return false;
    let from = 0;
    while (from <= text.length - value.length) {
        const at = text.indexOf(value, from);
        if (at < 0) return false;
        const before = at > 0 ? text[at - 1] : '';
        const after = at + value.length < text.length ? text[at + value.length] : '';
        if ((before === '' || !TOKEN_CHAR_RE.test(before))
            && (after === '' || !TOKEN_CHAR_RE.test(after))) return true;
        from = at + 1;
    }
    return false;
}

export interface MentionCandidate {
    title?: string;
    metadata: { properties: Readonly<Record<string, string | string[]>> };
}

// True when the chunk's title, body, or any indexed frontmatter/property value
// mentions `value` as a token (see textMentionsValue).
export function chunkMentionsValue(candidate: MentionCandidate, body: string | undefined, value: string): boolean {
    if (textMentionsValue(candidate.title ?? '', value)) return true;
    if (body && textMentionsValue(body, value)) return true;
    for (const prop of Object.values(candidate.metadata.properties)) {
        const values = Array.isArray(prop) ? prop : [prop];
        for (const v of values) if (textMentionsValue(String(v ?? ''), value)) return true;
    }
    return false;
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

// One-line label for a simple-search mention row, e.g. "Mentions tid_abc123_e".
export function mentionLabel(value: string): string {
    return `Mentions ${value}`;
}

// Hover explanation: why the note is listed above non-mentions.
export function mentionTooltip(value: string): string {
    return `This note mentions ${value} in its text or properties. Simple search: Settings → Seeker → Direct matches.`;
}
