// PillQueryField — the search modal's query input (Component 1 of the redesign).
//
// A horizontal row of: a search glyph, a flex-wrap field holding committed
// operator PILLS followed by an uncontrolled contenteditable for free text, and
// a suggestion dropdown. Operators are acknowledged INLINE as removable pills —
// there is no separate filter-chip echo row (the pills ARE the feedback).
//
// The field is a VIEW over a query STRING: pills + free text serialize back to
// the canonical inline-filter syntax the backend already parses
// (`tag:`, `path:…/*`, `[key:value]`, `[price>50]`, `after:`/`before:`,
// `opened-after:`, `is:folder-note`, folder shorthand `parsing/`), so the search pipeline (scheduleSearch → runSearch →
// parseQuery) is untouched — it still receives a string. `after:`/`before:`
// serialize verbatim (they ARE the canonical date syntax now) and target the
// Recency date field (`opened-after:` the last-opened time); a relative
// span (`after:7d`) commits as its absolute date, so the pill shows the real
// bound and the query stays stable while the modal is open; a numeric
// comparison rides as a `prop` pill whose value carries the operator
// (`[price:>50]`). `is:` takes a keyword value from the parser's IS_VALUES
// (only `folder-note`); an unknown value never becomes a pill, and its pill is
// the one that never duplicates (withPill).
//
// `filter:word` (`f:word`) is the one pill edited IN PLACE: typing `f:` turns into
// an empty pill holding the caret, and ←/→ or a click go back into its value
// (editPill). Its token value is live while it is edited, so results follow.
//
// Caret discipline (ported from the design prototype): the contenteditable is
// UNCONTROLLED — we never rewrite its text on a re-render, only on the discrete
// actions (accept ghost, commit pill, delete pill), each followed by
// "move caret to end". A naively controlled input would fight the caret.

import { Platform, setIcon, setTooltip } from 'obsidian';
import { searchAliasExpansion, type SearchAlias } from './search-alias';
import type { SuggestEngine } from './suggest';
import { parseDateMs } from './fusion';
import { FILE_TYPE_FILTER_EXTENSIONS, FRONTMATTER_FILTER_SRC, IS_FOLDER_NOTE, IS_VALUES, parseNum, parseQuery, parseRelativeDateSpan, phraseForMatch, resolveRelativeDate, WORD_FILTER_ALIAS_SRC, type RelativeDateSpan } from './query-parser';
import { folderShorthandPath } from './folder-filter';
import { TAG_CH } from './tag-grammar';
import { pointerMoved } from './pointer-moved';

export type PillOp = 'tag' | 'path' | 'folder' | 'after' | 'before' | 'created-after' | 'opened-after' | 'is' | 'filter' | 'frontmatter' | 'prop';

export interface PillToken {
    op: PillOp;
    value: string;
    // Frontmatter key for `prop` pills (`[key:value]`); unused by other ops.
    key?: string;
}

// The KEYWORD operators the field auto-completes (typed as `tag:`, `path:`,
// `after:`, `before:`, `created-after:`, `opened-after:`, `is:`, `filter:`). These also commit as pills; bare `#tag`,
// `[key:value]`, and folder shorthand (`parsing/`) commit as pills too (a `tag`,
// `prop`, and `folder` pill respectively — see deriveSuggestions()/pendingCommit()),
// so every filter the backend understands now gets the same inline-pill treatment.
// Only `-term` negation stays free text (parseQuery handles it; it has no value to pill).
// Static operator registry. tag/path/opened-after hints are final; the
// after/before hints are SUFFIXES only — operatorHint() prefixes them with the
// user's configured Recency date-field name at render time, because that field is
// per-vault and these filters compare it, not a fixed `created` property.
// `created-after:` and `opened-after:` never compare the Recency field, so their
// hints stay unprefixed.
const OPS: Array<{ key: PillOp; hint: string }> = [
    { key: 'tag', hint: 'filter by #tag' },
    { key: 'path', hint: 'filter by folder' },
    { key: 'after', hint: 'on/after a date · 7d = last 7 days' },
    { key: 'before', hint: 'on/before a date · 7d = 7+ days ago' },
    { key: 'created-after', hint: 'created on/after a date · 7d = last 7 days' },
    { key: 'opened-after', hint: 'opened on/after a date · 7d = last 7 days' },
    { key: 'is', hint: 'filter by note kind · folder notes' },
    { key: 'filter', hint: 'only notes containing the word · short: f:' },
    { key: 'frontmatter', hint: 'frontmatter:status:open · !open = not open · short: fm:' },
];
const TOK_RE = /^(tag|path|created-after|opened-after|after|before|is|filter):(.*)$/i;
const WORD_FILTER_ALIAS_RE = new RegExp(`^${WORD_FILTER_ALIAS_SRC}(.+)$`);
// The pill of `fm:key:value` holds `key:value` (`status:!closed`).
const FRONTMATTER_FILTER_RE = new RegExp(`^${FRONTMATTER_FILTER_SRC}(.+)$`);
// The property name of a `frontmatter:` / `fm:` token while it is being typed.
const FRONTMATTER_KEY_RE = new RegExp(`^${FRONTMATTER_FILTER_SRC}([^:]*)$`);
// The property names `fm:key:value` binds: no spaces, no punctuation such as `.`.
const FRONTMATTER_BINDABLE_KEY_RE = new RegExp(`^${TAG_CH}+:$`, 'u');

// A just-typed `filter:` / `f:` right before the caret: it becomes an empty pill.
const WORD_FILTER_START_RE = /(^|\s)(?:filter|f):$/i;

/** The text before the caret without its just-typed `filter:` / `f:`; null when there is none. */
export function textBeforeWordFilterStart(textBeforeCaret: string): string | null {
    return WORD_FILTER_START_RE.test(textBeforeCaret) ? textBeforeCaret.replace(WORD_FILTER_START_RE, '$1') : null;
}

// The `is:` value rows, in user terms first, with the shape a folder note has.
const IS_VALUE_HINTS: Record<string, string> = {
    [IS_FOLDER_NOTE]: 'folder notes · e.g. Alpha/Alpha.md',
};

// The `is:` value rows matching what's typed after `is:` (prefix,
// case-insensitive); empty for an unknown value, so no menu opens.
export function isValueSuggestions(typed: string): Array<{ value: string; label: string }> {
    const t = typed.toLowerCase();
    return IS_VALUES.filter(v => v.startsWith(t)).map(v => ({ value: v, label: IS_VALUE_HINTS[v] ?? v }));
}

// The canonical (lowercase) `is:` value, or null when it is not one the parser binds.
function isPillValue(value: string): string | null {
    const v = value.toLowerCase();
    return IS_VALUES.includes(v) ? v : null;
}

// Append a committed pill. An `is:` pill is a flag, so a second identical one is
// dropped (the typed token is still consumed by commit()); every other op keeps
// appending as before.
export function withPill(tokens: readonly PillToken[], t: PillToken): PillToken[] {
    if (t.op === 'is' && tokens.some(x => x.op === 'is' && x.value === t.value)) return [...tokens];
    return [...tokens, t];
}

// The operator keywords a trailing word could be the start of. A keyword is
// letters plus inner hyphens (`opened-after`), so the menu stays open while the
// user types through `opened-`; a leading `-` is `-term` negation, never a keyword.
export function matchingOps(word: string): PillOp[] {
    if (!/^[a-zA-Z][a-zA-Z-]*$/.test(word)) return [];
    const w = word.toLowerCase();
    return OPS.filter(o => o.key.startsWith(w)).map(o => o.key);
}

// The dropdown hint for an operator (see OPS for which hints get the Recency
// date-field name prefixed).
export function operatorHint(op: PillOp, dateFieldLabel: string): string {
    const hint = OPS.find(o => o.key === op)?.hint ?? '';
    return op === 'after' || op === 'before' ? `${dateFieldLabel} ${hint}` : hint;
}

// The ops whose value is a date (absolute or a `7d` span) and whose pill commits
// the absolute date (datePillValue).
function isDateOp(op: PillOp): op is DateOp | 'created-after' | 'opened-after' {
    return op === 'after' || op === 'before' || op === 'created-after' || op === 'opened-after';
}

export interface PillQueryFieldCallbacks {
    // Fired on every change (keystroke, pill commit/remove) with the full,
    // serialized query string. The modal debounces + searches on this.
    onQueryChange: (query: string) => void;
    // Move result selection by ±1 (arrow keys, when the dropdown is closed).
    onNavigate: (dir: 1 | -1) => void;
    // Open the selected result (Enter); newTab when ⌘/Ctrl was held.
    onSubmit: (newTab: boolean) => void;
    // Insert a plain wiki link to the selected result at the active editor
    // cursor (Shift+Enter; Shift+click on a result row routes directly in the
    // modal, not through this callback).
    onInsertLink: () => void;
    // Esc with no dropdown open → close the modal.
    onDismiss: () => void;
    // Fired when claimsEscape() flips. The host must route Escape to
    // dismissEscapable() while it is true: in Obsidian the modal scope's Escape
    // runs in the window CAPTURE phase, before this field's keydown sees the key.
    onClaimsEscapeChange: (claimed: boolean) => void;
    // Does this tag bind to a real vault tag (compileTagFilter)?
    // Drives the warn-pill state for a `tag:` that matches nothing.
    validateTag: (tag: string) => boolean;
    // The user's search aliases, read on each Ctrl+Space or Tab.
    searchAliases: () => readonly SearchAlias[];
}

// One row in the suggestion dropdown. An 'op' row completes the operator
// keyword (sets the editable to `tag:` and re-derives); a 'value' row commits a
// finished filter into a pill (`key` is set only for `prop`/`[key:value]`
// rows); a 'text' row rewrites the editable wholesale — used for the
// intermediate `[key:` key-completion, which re-derives into the value menu
// rather than committing; a 'filter' row is one entry of the search icon's
// "Add filter" menu (see filterMenuRows / applyFilterMenuPick).
export type MenuItem =
    | { type: 'op'; label: string; hint: string; opKey: PillOp }
    | { type: 'value'; label: string; hint?: string; op: PillOp; value: string; key?: string }
    | { type: 'text'; label: string; hint?: string; accept: string }
    | { type: 'filter'; label: string; hint: string; row: FilterMenuRow };

// `kind` 'filter' = the menu the search icon opens. Unlike every other kind it is
// NOT produced by deriveSuggestions from the text: it is held until a pick,
// Escape or the icon closes it, and the next keystroke's re-derive drops it.
export interface SuggestState {
    open: boolean;
    kind: 'op' | 'value' | 'filter';
    items: MenuItem[];
    active: number;
    hintRow?: string;
}

const CLOSED_SUGG: SuggestState = { open: false, kind: 'op', items: [], active: 0 };

// ---- the search icon's "Add filter" menu ----
//
// A BUILDER over the query syntax, not a second filter model: a pick ends as
// text in the editable or a pill in `tokens`, exactly what typing would produce
// (decision: _agent_decisions/needs_review/filter-ui-and-folder-note-filter.md).
// A 'starter' row types its operator as a NEW trailing token so the existing
// value menu takes over; a 'pill' row commits its pill outright.
export type FilterMenuRow =
    | { kind: 'starter'; label: string; syntax: string; starter: string }
    | { kind: 'pill'; label: string; syntax: string; pill: PillToken };

const FOLDER_NOTE_PILL: PillToken = { op: 'is', value: IS_FOLDER_NOTE };

// The menu's rows, in display order. `dateFieldLabel` names the field
// after:/before: compare (see operatorHint), so the rows say what they filter.
// When that field is itself `created`, `created-after:` takes the place of `after:`:
// two rows named "Created on/after" would be a riddle.
export function filterMenuRows(dateFieldLabel: string): FilterMenuRow[] {
    const field = dateFieldLabel.charAt(0).toUpperCase() + dateFieldLabel.slice(1);
    const fieldIsCreated = dateFieldLabel === 'created';
    return [
        { kind: 'starter', label: 'Tag', syntax: 'tag:', starter: 'tag:' },
        { kind: 'starter', label: 'Folder', syntax: 'path:', starter: 'path:' },
        { kind: 'starter', label: 'Contains word', syntax: 'filter:', starter: 'filter:' },
        // `[` alone summons the property-key menu; picking a key moves on to its values.
        { kind: 'starter', label: 'Property', syntax: '[key:value]', starter: '[' },
        { kind: 'starter', label: 'Property starts with', syntax: 'frontmatter:key:value', starter: 'frontmatter:' },
        { kind: 'starter', label: 'Created on/after', syntax: 'created-after:', starter: 'created-after:' },
        ...(fieldIsCreated ? [] : [{ kind: 'starter' as const, label: `${field} on/after`, syntax: 'after:', starter: 'after:' }]),
        { kind: 'starter', label: `${field} on/before`, syntax: 'before:', starter: 'before:' },
        { kind: 'starter', label: 'Opened on/after', syntax: 'opened-after:', starter: 'opened-after:' },
        { kind: 'pill', label: 'Folder notes only', syntax: serializePill(FOLDER_NOTE_PILL), pill: FOLDER_NOTE_PILL },
    ];
}

// The field's content a menu pick works on.
export interface QueryDraft {
    text: string;
    tokens: readonly PillToken[];
}

// Apply a menu pick. NEVER edits what the user typed: a starter is appended as
// its own token (an op-row accept would REPLACE the trailing word), and the pill
// row cuts nothing (commit() would cut the trailing token). Known ceiling: typed
// text with an unclosed `[` keeps the property stage active, so a starter
// picked after it shows the property menu rather than its own.
export function applyFilterMenuPick(draft: QueryDraft, row: FilterMenuRow): { text: string; tokens: PillToken[] } {
    if (row.kind === 'pill') return { text: draft.text, tokens: withPill(draft.tokens, row.pill) };
    const sep = draft.text === '' || /\s$/.test(draft.text) ? '' : ' ';
    return { text: draft.text + sep + row.starter, tokens: [...draft.tokens] };
}

// The icon toggles its menu: closes it when it is the one showing, otherwise
// opens it in place of whatever the text summoned.
export function toggleFilterMenu(current: SuggestState, dateFieldLabel: string): SuggestState {
    if (current.open && current.kind === 'filter') return { ...CLOSED_SUGG };
    const items: MenuItem[] = filterMenuRows(dateFieldLabel).map(row => ({ type: 'filter', label: row.label, hint: row.syntax, row }));
    return { open: true, kind: 'filter', items, active: 0, hintRow: 'Add a filter' };
}

// Whether ↑/↓ act on the open menu instead of the results (Enter: see enterAction). An op-kind
// menu is a passive hint over a plain word being typed, so it needs deliberate
// engagement first (see PillQueryField.menuEngaged); a value menu was summoned
// by an explicit `op:` and the filter menu by clicking the icon, so both own
// the keys from the start.
export function menuOwnsKeys(sugg: SuggestState, engaged: boolean): boolean {
    return sugg.open && sugg.items.length > 0 && (sugg.kind !== 'op' || engaged);
}

/** Is the open menu the suggestions for the tag being typed (`#x` or `tag:x`)? */
export function isTagMenu(sugg: SuggestState): boolean {
    const first = sugg.items[0];
    return sugg.open && first?.type === 'value' && first.op === 'tag';
}

/**
 * The highlighted menu row, or null. A tag menu has none until the user moves into it: Enter
 * keeps the typed tag, so a highlighted row would promise a pick that Enter does not make.
 */
export function highlightedRow(sugg: SuggestState, engaged: boolean): number | null {
    return isTagMenu(sugg) && !engaged ? null : sugg.active;
}

/** The menu row that ↓ (`1`) or ↑ (`-1`) moves to; the first press into a tag menu takes the first row. */
export function rowAfterArrow(sugg: SuggestState, engaged: boolean, delta: 1 | -1): number {
    const from = highlightedRow(sugg, engaged);
    return from === null ? 0 : Math.max(0, Math.min(from + delta, sugg.items.length - 1));
}

// A tag filter with no tag typed yet.
const TAG_START_RE = /^(?:#|tag:#?)$/i;

export type EnterAction =
    | { type: 'accept' } // the highlighted menu row
    | { type: 'commit'; op: PillOp; value: string; key?: string } // the typed filter, as a pill
    | { type: 'wait' } // half a tag filter: nothing to do yet
    | { type: 'submit' };

/**
 * What a desktop Enter does. An op-kind menu needs engagement, so Enter mid-sentence
 * ("what would be↵") doesn't rewrite the field to "what would before:". A tag menu needs
 * it too: a typed tag is already a complete (prefix) filter, and Enter must keep it.
 * ⌘/Ctrl+Enter (`accel`) always means "open in new tab", so it skips value and filter menus.
 */
export function enterAction(text: string, sugg: SuggestState, engaged: boolean, accel: boolean, nowMs: number): EnterAction {
    const menuTakesEnter = menuOwnsKeys(sugg, engaged) && (engaged || !isTagMenu(sugg));
    if (menuTakesEnter && (sugg.kind === 'op' || !accel)) return { type: 'accept' };
    if (accel) return { type: 'submit' };
    const last = (text.match(/(\S*)$/)?.[1]) ?? '';
    // The results may still be those of the text before it: do not open one. With the menu
    // closed (Escape, no tag to suggest) ↑/↓ select results, so Enter opens the selected one.
    if (isTagMenu(sugg) && TAG_START_RE.test(last)) return { type: 'wait' };
    const pc = pendingCommit(last);
    return pc && canCommit(pc.op, pc.value, nowMs) ? { type: 'commit', ...pc } : { type: 'submit' };
}

type DateOp = 'after' | 'before';

// Day spans offered as one-click presets ("last 7 days" …) ahead of the calendar ones.
const PRESET_DAY_SPANS = [7, 30, 90];

const UNIT_WORDS: Record<RelativeDateSpan['unit'], string> = { d: 'day', w: 'week', m: 'month', y: 'year' };

// Plain-language reading of a span for the given operator: after: keeps the recent
// side ("last 7 days"), before: the older side ("7+ days ago" — before:D is
// day-inclusive, so the boundary day itself is kept).
export function relativeSpanHint(op: DateOp, span: RelativeDateSpan): string {
    const units = `${UNIT_WORDS[span.unit]}${span.count === 1 ? '' : 's'}`;
    return op === 'after' ? `last ${span.count} ${units}` : `${span.count}+ ${units} ago`;
}

// Date presets offered for after:/before:. Every value is an ABSOLUTE date string
// parseDateMs accepts (YYYY-MM-DD, YYYY-MM, YYYY), so the pill shows the real bound;
// the day spans resolve through the parser's resolveRelativeDate so a preset and a
// typed `7d` commit the same date. `nowMs` is the caller's clock (Date.now() in the
// plugin runtime), explicit so tests can pin it.
export function datePresets(op: DateOp, nowMs: number): Array<{ value: string; label: string }> {
    const now = new Date(nowMs);
    const y = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const daySpans = PRESET_DAY_SPANS.map(count => ({
        value: resolveRelativeDate(`${count}d`, nowMs) as string, // `${n}d` always parses
        label: relativeSpanHint(op, { count, unit: 'd' }),
    }));
    return [
        ...daySpans,
        { value: `${y}-${mm}`, label: 'this month' },
        { value: `${y}`, label: 'this year' },
        { value: `${y - 1}`, label: 'last year' },
        { value: `${y - 2}`, label: String(y - 2) },
    ];
}

// Presets offered for opened-after: — "what did I open lately", so a short list
// that starts at today. Absolute dates like datePresets; `0d` resolves to today.
const OPENED_PRESETS: Array<{ span: string; label: string }> = [
    { span: '0d', label: 'today' },
    { span: '7d', label: 'last 7 days' },
    { span: '30d', label: 'last 30 days' },
];

export function openedAfterPresets(nowMs: number): Array<{ value: string; label: string }> {
    return OPENED_PRESETS.map(p => ({ value: resolveRelativeDate(p.span, nowMs) as string, label: p.label }));
}

// The value an after:/before: pill commits, or null when it must not commit. A
// relative span (`7d`) becomes its absolute date; an absolute date must parse
// (parseDateMs — the same parser the compiled matcher runs) or it would commit a
// confident-looking pill whose clause the matcher silently DROPS.
export function datePillValue(value: string, nowMs: number): string | null {
    return resolveRelativeDate(value, nowMs) ?? (parseDateMs(value) !== null ? value : null);
}

// A `filter:` value as the query can carry it: no quotes and no word-leading dashes
// (the parser would read `-x` as an exclusion). Matching ignores both anyway.
function wordFilterText(value: string): string {
    // Quotes first: removing one can put the dash after it at the start of a word.
    return value.replace(/"/g, ' ').replace(/(^|\s)-+/g, ' ').replace(/\s+/g, ' ').trim();
}

// Inside `"two wor` a Space belongs to the value instead of ending it.
function hasOpenQuote(value: string): boolean {
    return (value.match(/"/g) ?? []).length % 2 === 1;
}

// A committed pill → its canonical query token (the syntax parseQuery binds).
export function serializePill(t: PillToken): string {
    switch (t.op) {
        case 'tag':
            return `tag:${t.value}`;
        case 'path':
            return /\s/.test(t.value) ? `path:"${t.value}"` : `path:${t.value}`;
        case 'folder':
            // Stored normalized without the trailing slash; the query syntax
            // keeps the slash the parser binds (`parsing/`).
            return `${t.value}/`;
        case 'after':
            return `after:${t.value}`;
        case 'before':
            return `before:${t.value}`;
        case 'created-after':
            return `created-after:${t.value}`;
        case 'opened-after':
            return `opened-after:${t.value}`;
        case 'is':
            return `is:${t.value}`;
        case 'filter': {
            const words = wordFilterText(t.value);
            return /\s/.test(words) ? `filter:"${words}"` : `filter:${words}`;
        }
        case 'frontmatter':
            return `frontmatter:${t.value}`;
        case 'prop':
            // Round-trips any `[key:value]` parseQuery accepts: a plain
            // substring match, a `"quoted"` exact value, or a numeric
            // comparison like `price:>50` (the operator rides inside `value`,
            // and the colon is harmless — the comparison grammar accepts it).
            return `[${t.key}:${t.value}]`;
    }
}

// What pill (if any) the trailing token would commit to on Space/Enter.
// Unifies the committable surface forms so the keyboard handlers stay
// identical across them:
//   tag:/path:/after:/before:/created-after:/opened-after:/is:value  → that op (TOK_RE)
//   frontmatter:key:value / fm:key:value  → a frontmatter pill (shown in the long form)
//   folder shorthand (`parsing/`)   → a folder pill (raw token; normalized on commit)
//   #tag                            → a tag pill (sans sigil)
//   [key:value]  (closed bracket)   → a prop pill (split on first colon)
// An unclosed `[key:value` returns null — parseQuery needs the `]` to bind,
// so it stays free text until the bracket is closed (or a menu row accepted).
export function pendingCommit(last: string): { op: PillOp; value: string; key?: string } | null {
    const tm = last.match(TOK_RE);
    if (tm && tm[2]) return { op: tm[1].toLowerCase() as PillOp, value: tm[2] };
    const word = last.match(WORD_FILTER_ALIAS_RE);
    if (word) return { op: 'filter', value: word[1] };
    const frontmatter = last.match(FRONTMATTER_FILTER_RE);
    if (frontmatter) return { op: 'frontmatter', value: frontmatter[1] };
    // Folder shorthand is checked before `#tag` because query-parser's folder
    // alternative also precedes `#`, so `#cth/` is a folder filter, not a tag.
    if (folderShorthandPath(last) !== null) return { op: 'folder', value: last };
    if (last.startsWith('#') && last.length > 1 && !last.startsWith('##')) {
        return { op: 'tag', value: last.slice(1) };
    }
    // Numeric comparison `[price>50]` / `[price > 50]` — operator required,
    // colon optional (mirrors the parser's comparison branch). Commit a `prop`
    // pill whose value carries the operator (`>50`), which serializes to
    // `[price:>50]` and re-parses as a numeric filter. Tried BEFORE the
    // substring form so the colon-less comparison binds; the substring regex
    // (which needs a colon) never matches `price > 50` anyway.
    const cm = last.match(/^\[([^\]:[<>=]+?)\s*([<>=])\s*([^\]]*)\]$/);
    if (cm && cm[3].trim()) return { op: 'prop', key: cm[1].trim(), value: `${cm[2]}${cm[3].trim()}` };
    // Complete `[key:value]`: key is any non-`]:[` run, value any non-`]`
    // run, split on the FIRST colon (a value may contain `:`).
    const bm = last.match(/^\[([^\]:[]+):([^\]]*)\]$/);
    if (bm && bm[2].trim()) return { op: 'prop', key: bm[1].trim(), value: bm[2].trim() };
    return null;
}

// Strip one pair of syntax quotes around a filter value (`path:"My Folder/*"`).
function stripFilterQuotes(value: string): string {
    const v = value.trim();
    return v.length >= 2 && v.startsWith('"') && v.endsWith('"') ? v.slice(1, -1) : v;
}

// Normalize a token value into the value its pill stores, or null when the token
// must stay free text. The ONE normalization shared by commit() (typed tokens)
// and queryDraftFromString() (seeded commands/recents), so a seeded filter
// commits exactly as the same filter typed by hand does.
export function pillValueFor(op: PillOp, value: string, nowMs: number): string | null {
    if (isDateOp(op)) return datePillValue(stripFilterQuotes(value), nowMs);
    if (op === 'is') return isPillValue(value);
    if (op === 'folder') return folderShorthandPath(value);
    if (op === 'filter') {
        // A half-typed `"two wor` keeps the space for its next word.
        if (/^"[^"]*$/.test(value)) return null;
        const words = wordFilterText(value);
        return phraseForMatch(words) === '' ? null : words;
    }
    // The parser decides what binds, so a pill never shows a filter that filters nothing.
    if (op === 'frontmatter') {
        const { cleanedQuery, filters } = parseQuery(serializePill({ op, value }));
        return cleanedQuery === '' && filters?.frontmatterPrefixes ? value : null;
    }
    // `tag:area/`: a filter matches by prefix, and the parser would leave the slash as text.
    if (op === 'tag') return value.replace(/\/+$/, '') || null;
    if (op === 'path') {
        // Quoted forms (`path:"My Folder/*"`) strip the syntax quotes so the pill
        // stores the bare glob; serializePill re-quotes when it has spaces.
        const bare = stripFilterQuotes(value);
        // Hand-typed paths get the anchored-glob form the suggestion rows
        // already emit (suggest.ts appends `/*`): globToRegExp anchors with
        // ^…$, so a bare `path:Work` would compile to a regex that can never
        // match "Work/foo.md" — a confident-looking pill that filters
        // everything out. Values that already carry a glob char are the
        // user's own pattern and pass through untouched.
        return /[*?]/.test(bare) ? bare : bare.replace(/\/$/, '') + '/*';
    }
    return value;
}

// Gate on a value before it may become a pill. after:/before compound values
// must be a date or a relative span; is: values must be a known keyword. An
// invalid value stays text in the editable instead.
export function canCommit(op: PillOp, value: string, nowMs: number): boolean {
    return pillValueFor(op, value, nowMs) !== null;
}

// Split a raw query into whitespace-delimited tokens while keeping quoted
// values (`path:"My Folder/*"`) and bracketed property filters (`[place:New
// York]`) intact — the two filter forms whose values may contain spaces. A
// `[[wikilink]]` is left to normal word splitting.
function tokenizeQuery(raw: string): string[] {
    const tokens: string[] = [];
    let i = 0;
    while (i < raw.length) {
        if (/\s/.test(raw[i])) {
            i++;
            continue;
        }
        const start = i;
        if (raw[i] === '[' && raw[i + 1] !== '[') {
            const close = raw.indexOf(']', i + 1);
            if (close >= 0) {
                // Absorb an immediately-abutting non-whitespace run (unless it
                // is another bracket, which parseQuery binds without a
                // boundary). The parser requires a whitespace boundary before
                // a bare-prefix/folder token, so `[k:v]word/` is NOT two filter
                // tokens; splitting it and re-joining with a space on
                // serialization would silently turn `word/` into a filter.
                let end = close + 1;
                if (end < raw.length && raw[end] !== '[') {
                    while (end < raw.length && !/\s/.test(raw[end])) end++;
                }
                tokens.push(raw.slice(start, end));
                i = end;
                continue;
            }
        }
        let inQuotes = false;
        while (i < raw.length && (inQuotes || !/\s/.test(raw[i]))) {
            if (raw[i] === '"') inQuotes = !inQuotes;
            i++;
        }
        tokens.push(raw.slice(start, i));
    }
    return tokens;
}

// Inverse of the field's serialization: split a raw query string into the
// filter pills it contains (recognized by the same pendingCommit + pillValueFor
// rules a typed Space/Enter commit uses) and the remaining free text. A seeded
// query (custom command, deep link, recent search) therefore comes up with its
// filters already active as pills, leaving the editable for words the user
// types straight away. Tokens that would not commit when typed (`after:lastweek`,
// an unknown `is:` value) stay text. With no pills, the raw text is returned
// trimmed, preserving it byte-for-byte apart from surrounding whitespace.
export function queryDraftFromString(raw: string, nowMs: number): { text: string; tokens: PillToken[] } {
    let tokens: PillToken[] = [];
    const rest: string[] = [];
    for (const token of tokenizeQuery(raw)) {
        const pc = pendingCommit(token);
        if (pc) {
            const value = pillValueFor(pc.op, pc.value, nowMs);
            if (value !== null) {
                tokens = withPill(tokens, { op: pc.op, value, key: pc.key });
                continue;
            }
        }
        rest.push(token);
    }
    if (tokens.length === 0) return { text: raw.trim(), tokens: [] };
    return { text: rest.join(' '), tokens };
}

// Replace the alias word that ends at `caret` with its search text: filters in it
// become pills, other words take the alias's place in the text. Null when the caret
// is not at the end of an alias word (the caller then leaves everything as it is).
export function applySearchAlias(
    draft: QueryDraft, caret: number, aliases: readonly SearchAlias[], nowMs: number,
): { text: string; tokens: PillToken[]; caret: number } | null {
    const before = draft.text.slice(0, caret);
    const after = draft.text.slice(caret);
    if (/^\S/.test(after)) return null; // inside a longer word
    const word = (before.match(/(\S*)$/)?.[1]) ?? '';
    const expansion = searchAliasExpansion(word, aliases);
    if (expansion === null) return null;
    const expanded = queryDraftFromString(expansion, nowMs);
    const head = before.slice(0, before.length - word.length) + expanded.text;
    return {
        text: head + after,
        tokens: expanded.tokens.reduce<PillToken[]>((all, t) => withPill(all, t), [...draft.tokens]),
        caret: head.length,
    };
}

// The editable's text once the partial that produced an `op` pill is stripped.
// For `prop` the partial is the open `[key:value…` block, whose value can hold
// spaces (`[place: New York`), so the `\S*$` last-token rule (right for the
// other ops) would only cut the final word — cut from the last `[` instead.
export function textWithoutCommittedPartial(text: string, op: PillOp): string {
    if (op === 'prop') {
        const lb = text.lastIndexOf('[');
        return text.slice(0, lb >= 0 ? lb : text.length);
    }
    const last = (text.match(/(\S*)$/)?.[1]) ?? '';
    return text.slice(0, text.length - last.length);
}

function caretToEnd(el: HTMLElement): void {
    const r = activeDocument.createRange();
    r.selectNodeContents(el);
    r.collapse(false);
    const s = activeWindow.getSelection();
    if (!s) return;
    s.removeAllRanges();
    s.addRange(r);
}

// Put the caret `offset` characters into the editable, which holds one text node
// right after its textContent was assigned (none when that text was empty).
function caretToOffset(el: HTMLElement, offset: number): void {
    if (!el.firstChild) {
        caretToEnd(el);
        return;
    }
    activeWindow.getSelection()?.collapse(el.firstChild, offset);
}

// Drop the caret at the very START of the editable (just past the last pill).
// Used when ←/→ pill-navigation hands focus back to the text: the user arrived
// from the left edge, so the natural landing spot is before the first typed
// character, not at the end (where caretToEnd would wrongly jump if text exists).
function caretToStart(el: HTMLElement): void {
    const r = activeDocument.createRange();
    r.selectNodeContents(el);
    r.collapse(true);
    const s = activeWindow.getSelection();
    if (!s) return;
    s.removeAllRanges();
    s.addRange(r);
}

// Bare modifier keydowns (the user is mid-chord, e.g. about to press ⌘A). These
// must NOT clear an active pill selection — only a key that actually edits or
// navigates should. Everything else does.
function isModifierKey(key: string): boolean {
    return key === 'Shift' || key === 'Control' || key === 'Alt' || key === 'Meta';
}

// The text of `el` before the collapsed caret; null when the caret is not in it.
function textBeforeCaret(el: HTMLElement): string | null {
    const s = activeWindow.getSelection();
    if (!s || !s.rangeCount) return null;
    const r = s.getRangeAt(0);
    if (!r.collapsed || !el.contains(r.endContainer)) return null;
    const pre = r.cloneRange();
    pre.selectNodeContents(el);
    pre.setEnd(r.endContainer, r.endOffset);
    return pre.toString();
}

// True when nothing is typed before the caret — the condition under which
// Backspace deletes the last pill.
function caretAtStart(el: HTMLElement): boolean {
    return textBeforeCaret(el) === '';
}

function caretAtEnd(el: HTMLElement): boolean {
    return textBeforeCaret(el) === (el.textContent ?? '');
}

// Whether a `prop` pill's value would fail to bind as a numeric filter at match
// time (D3/audit R2 #10) — the red error-pill condition. TWO ways this happens:
//   1. the key isn't a declared Number property (comparison syntax on a
//      substring-only key is unsatisfiable, never falls back to substring);
//   2. the key IS Number-typed but the value itself doesn't parse (`[price>49,99]`
//      — a stray comma). Previously only (1) was checked, so a bad numeric
//      LITERAL rendered as a healthy-looking pill while compileMatcher's
//      numericTypeMismatch short-circuit hard-zeroed the whole query at match
//      time. Reuses query-parser's own `parseNum` (the exact function the
//      comparison branch and compileMatcher's numeric clause use) — a single
//      source of truth, so this can never drift from what actually matches.
export function propPillNumericError(
    key: string | undefined,
    value: string,
    isNumericKey: (k: string) => boolean,
): boolean {
    if (!key || !/^\s*[<>=]/.test(value)) return false;
    if (!isNumericKey(key)) return true;
    return parseNum(value.replace(/^\s*[<>=]\s*/, '')) === null;
}

// What the field needs from the vault-backed suggester (a test can pass a real
// SuggestEngine built over a fake app, or any object with these two methods).
export type SuggestSource = Pick<SuggestEngine, 'listSuggestions' | 'isNumericKey'>;

export interface DeriveContext {
    suggester: SuggestSource;
    // See PillQueryField's constructor `dateFieldLabel`.
    dateFieldLabel: string;
    nowMs: number;
    // Serialized committed filter pills ahead of the editable text. Pills are
    // separate DOM nodes, so `text` alone omits them; tag completion scopes its
    // suggestions to the filters already in force using this prefix.
    committedPrefix?: string;
}

export interface Derived {
    ghost: string;
    sugg: SuggestState;
}

// The ghost completion + dropdown the editable's current text summons. Pure over
// its inputs, so the field re-derives it on every keystroke (refresh) and tests
// can drive it without a DOM.
// A trailing standalone `.ext` word being typed (`.ca`): the letters after the dot.
const FILE_TYPE_WORD_RE = /^\.(\p{L}+)$/u;

export function deriveSuggestions(text: string, ctx: DeriveContext): Derived {
    const last = (text.match(/(\S*)$/)?.[1]) ?? '';

    // Property-filter stage: an open `[…` block (the `[key:value]` syntax).
    // Must run FIRST — inside a bracket the trailing word is a property
    // key/value being typed, so the op-keyword stage below must not see it
    // ("[pageType: t" is not a `tag:` summons). SuggestEngine already
    // builds the key/value dictionaries; rows rewrite the editable via
    // their accept string (free text, not a pill — the 4-op scope line
    // stands) and the completed [key:value] binds through parseQuery.
    const lastOpen = text.lastIndexOf('[');
    if (lastOpen > text.lastIndexOf(']') && !text.slice(lastOpen).startsWith('[[')) {
        // Numeric-key operator scaffolds: at `[price:` (colon typed, no value
        // yet) on a Number-typed property, offer the three comparison operators
        // instead of categorical values. Accepting rewrites to `[price:>` and
        // re-derives; the user then types the number → `[price:>50]` binds.
        const inner = text.slice(lastOpen + 1);
        const ci = inner.indexOf(':');
        const bracketKey = (ci >= 0 ? inner.slice(0, ci) : inner).trim();
        const valuePart = ci >= 0 ? inner.slice(ci + 1) : null;
        if (valuePart !== null && valuePart.trim() === '' && ctx.suggester.isNumericKey(bracketKey)) {
            const head = text.slice(0, lastOpen);
            const ops: Array<{ o: '>' | '<' | '='; lbl: string }> = [
                { o: '>', lbl: 'greater than (incl.)' },
                { o: '<', lbl: 'less than (incl.)' },
                { o: '=', lbl: 'equal to' },
            ];
            const items: MenuItem[] = ops.map(({ o, lbl }) => ({
                type: 'text', accept: `${head}[${bracketKey}:${o}`, label: `[${bracketKey} ${o}`, hint: lbl,
            }));
            return { ghost: '', sugg: { open: true, kind: 'value', items, active: 0, hintRow: 'type a number' } };
        }

        const list = ctx.suggester.listSuggestions(text, 8)
            .filter(s => s.kind === 'field' || s.kind === 'fieldkey');
        const items: MenuItem[] = list.map(s => {
            // `fieldkey` rows are the intermediate `[key:` step: rewrite the
            // editable (free text) and re-derive into the value menu.
            if (s.kind === 'fieldkey') {
                return { type: 'text', accept: s.accept, label: `[${s.value}`, hint: `${s.count} notes` };
            }
            // `field` rows are a complete `[key:value]` — commit a prop pill.
            // s.value is the bare `key:value`; split on the first colon so a
            // value that itself contains `:` (a time, a URL) stays intact.
            const ci = s.value.indexOf(':');
            return {
                type: 'value', op: 'prop',
                key: s.value.slice(0, ci), value: s.value.slice(ci + 1),
                label: `[${s.value}]`, hint: `${s.count} notes`,
            };
        });
        return {
            ghost: list[0]?.ghost ?? '',
            sugg: { open: items.length > 0, kind: 'value', items, active: 0 },
        };
    }

    // Property name of `frontmatter:` / `fm:`; accepting writes the long form. WHY-NOT
    // offer values: the start of a value is a complete filter, and Enter must keep it.
    const frontmatterKey = last.match(FRONTMATTER_KEY_RE);
    if (frontmatterKey) {
        const head = text.slice(0, text.length - last.length);
        // Filtered before the cap, so unbindable names do not crowd out the others.
        const keys = ctx.suggester.listSuggestions(`[${frontmatterKey[1]}`, Infinity)
            .filter(s => s.kind === 'fieldkey' && FRONTMATTER_BINDABLE_KEY_RE.test(s.value))
            .slice(0, 8);
        const items: MenuItem[] = keys.map(s => ({
            type: 'text', accept: `${head}frontmatter:${s.value}`, label: s.value, hint: `${s.count} notes`,
        }));
        return { ghost: keys[0]?.ghost ?? '', sugg: { open: items.length > 0, kind: 'value', items, active: 0 } };
    }

    // Bare `#tag` stage: mirror `tag:` completion (same dictionary, same
    // value rows) so `#` gets the menu + ghost + pill that `tag:` has. Runs
    // before the op-keyword stage, which only sees pure-alpha runs and would
    // skip a `#`-prefixed token anyway. `##` is not a tag — let it fall
    // through. Committed rows produce a `tag` pill (op below), identical to
    // the `tag:` path, so the warn-pill + serialization are shared. A
    // `#`-prefixed folder shorthand (`#cth/`) skips this branch: pendingCommit
    // commits it as a folder pill, so tag suggestions must not replace it.
    if (folderShorthandPath(last) === null && last.startsWith('#') && !last.startsWith('##')) {
        const list = ctx.suggester.listSuggestions(text, 8, ctx.committedPrefix).filter(s => s.kind === 'tag');
        const items: MenuItem[] = list.map(s => ({
            type: 'value', op: 'tag', value: s.value, label: `#${s.value}`, hint: `${s.count} notes`,
        }));
        return {
            ghost: list[0]?.ghost ?? '',
            sugg: { open: items.length > 0, kind: 'value', items, active: 0 },
        };
    }

    // File-type word stage: `.ca` ghosts to `.canvas` (Tab accepts). Ghost only,
    // no menu: the word stays free text that parseQuery binds, and a menu would
    // let Enter rewrite the query mid-typing. Needs a letter after the dot so a
    // lone `.` never ghosts. Extensions come from the parser, so only a word
    // that binds is offered.
    const fileTypeWord = last.match(FILE_TYPE_WORD_RE);
    if (fileTypeWord) {
        const typedExt = fileTypeWord[1].toLowerCase();
        const ext = FILE_TYPE_FILTER_EXTENSIONS.find(e => e.length > typedExt.length && e.startsWith(typedExt));
        return { ghost: ext ? ext.slice(typedExt.length) : '', sugg: { ...CLOSED_SUGG } };
    }

    // Operator-keyword stage: a trailing word that prefixes an operator.
    const matches = matchingOps(last);
    if (matches.length) {
        return {
            ghost: matches[0].slice(last.length) + ':',
            sugg: {
                open: true, kind: 'op', active: 0,
                items: matches.map(op => ({ type: 'op', label: op + ':', hint: operatorHint(op, ctx.dateFieldLabel), opKey: op })),
            },
        };
    }

    // Value stage: a trailing `op:value` token.
    const tm = last.match(TOK_RE);
    if (tm) {
        const op = tm[1].toLowerCase() as PillOp;
        const val = tm[2];

        if (op === 'is') {
            const rows = isValueSuggestions(val);
            const items: MenuItem[] = rows.map(r => ({ type: 'value', op, value: r.value, label: r.value, hint: r.label }));
            const ghost = val && rows[0] ? rows[0].value.slice(val.length) : '';
            return { ghost, sugg: { open: items.length > 0, kind: 'value', items, active: 0 } };
        }

        // Any word may be required, so there is nothing to suggest.
        if (op === 'filter') return { ghost: '', sugg: { ...CLOSED_SUGG } };

        if (op === 'tag' || op === 'path') {
            const list = ctx.suggester.listSuggestions(text, 8, ctx.committedPrefix).filter(s => s.kind === op);
            const items: MenuItem[] = list.map(s => ({
                type: 'value', op, value: s.value,
                label: op === 'tag' ? `#${s.value}` : s.value,
                hint: `${s.count} notes`,
            }));
            return {
                ghost: list[0]?.ghost ?? '',
                sugg: { open: items.length > 0, kind: 'value', items, active: 0 },
            };
        }

        // after: / before: / created-after: / opened-after: — a typed span (`7d`) previews the one
        // date it will commit; otherwise the presets matching what's typed + a
        // free-entry hint. The *-after: ops are lower bounds, read like after:.
        const dateOp: DateOp = op === 'before' ? 'before' : 'after';
        const nowMs = ctx.nowMs;
        const hintRow = 'type a date (YYYY-MM-DD, YYYY-MM, YYYY) or a span: 7d, 2w, 3m, 1y';
        const span = parseRelativeDateSpan(val);
        if (span) {
            const value = resolveRelativeDate(val, nowMs) as string; // span parsed above
            const items: MenuItem[] = [{ type: 'value', op, value, label: value, hint: relativeSpanHint(dateOp, span) }];
            return { ghost: '', sugg: { open: true, kind: 'value', items, active: 0, hintRow } };
        }
        const allPresets = op === 'opened-after' ? openedAfterPresets(nowMs) : datePresets(dateOp, nowMs);
        const presets = allPresets.filter(p => p.value.startsWith(val));
        const items: MenuItem[] = presets.map(p => ({
            type: 'value', op, value: p.value, label: p.value, hint: p.label,
        }));
        const ghost = (val && presets[0]?.value.startsWith(val)) ? presets[0].value.slice(val.length) : '';
        return {
            ghost,
            sugg: { open: true, kind: 'value', items, active: 0, hintRow },
        };
    }

    return { ghost: '', sugg: { open: false, kind: 'op', items: [], active: 0 } };
}

export class PillQueryField {
    private tokens: PillToken[] = [];
    private ghost = '';
    private sugg: SuggestState = { open: false, kind: 'op', items: [], active: 0 };
    // Has the user DELIBERATELY engaged the open suggestion menu (moved its
    // selection via hover, or via arrows once engaged)? deriveSuggestions() opens an
    // 'op'-kind menu for ANY trailing alpha run that prefixes an operator
    // ("a", "be", "t", "pa"…), so an unengaged op menu must NOT hijack
    // ↑/↓/Enter — typing "what would be" then Enter should submit the query,
    // not rewrite the field to "what would before:". Value-kind menus only
    // open after an explicit `op:` prefix, so they keep the always-on arrow/
    // Enter behavior, except that Enter keeps a typed tag (see enterAction). Tab remains the always-on accept affordance for both.
    // Reset on every re-derive (refresh) and on Escape-close.
    private menuEngaged = false;

    // Keyboard pill selection. Index into `tokens` of the committed pill the
    // user has stepped onto with ←/→, or null when the editable holds focus.
    // The contenteditable NEVER loses DOM focus while this is set (pills aren't
    // focusable nodes — the highlight is purely logical via the .is-selected
    // class), so keydowns keep arriving here. Backspace/Delete removes the
    // selected pill; any edit/navigation key clears the selection and resumes
    // normal typing. Kept in range by renderPills().
    private selectedPill: number | null = null;
    // Index of the `filter:` pill whose value holds the caret, and that value's
    // element; null when none is edited. Unlike a selected pill it HAS DOM focus.
    private editingPill: number | null = null;
    private pillEditEl: HTMLElement | null = null;
    // Last claimsEscape() reported to the host (see syncEscapeClaim).
    private escapeClaimed = false;

    // The whole query row; the search window's frame measures it.
    readonly rootEl: HTMLElement;
    private magEl: HTMLElement;
    private fieldEl: HTMLElement;
    private editEl: HTMLElement;
    private caretEl: HTMLElement;
    private placeholderEl: HTMLElement;
    private suggEl: HTMLElement;
    private suggLis: HTMLElement[] = [];

    constructor(
        parent: HTMLElement,
        private suggester: SuggestEngine,
        private cb: PillQueryFieldCallbacks,
        // Display name of the date field `after:`/`before:` compare against — the
        // user's Recency selection (their chosen frontmatter property name, or
        // 'modified' for file-modified time). Surfaced in the suggestion hint via
        // opHint() so it names the real field, not a hardcoded `created`. Defaults
        // to 'created' so ad-hoc/test construction still reads sensibly.
        private dateFieldLabel = 'created',
    ) {
        this.rootEl = parent.createDiv({ cls: 'seeker-q' });

        // The glyph doubles as the "Add filter" menu button. Deliberately NOT
        // focusable (no tabindex): focus must stay in the editable, so the menu
        // is a pointer/tap affordance and the keyboard keeps typing the syntax.
        // The rootEl mousedown handler below already keeps the editable focused
        // for a press here; the click toggles the menu.
        // WHY-NOT aria-haspopup="listbox": the dropdown is not an ARIA listbox (no
        // option roles / aria-activedescendant), so the icon is a plain disclosure
        // button — aria-expanded only, like the graph's "Tune map" button.
        this.magEl = this.rootEl.createDiv({ cls: 'seeker-mag', attr: { role: 'button', 'aria-label': 'Add filter', 'aria-expanded': 'false' } });
        setIcon(this.magEl, 'search');
        setTooltip(this.magEl, 'Add filter');
        this.magEl.addEventListener('click', () => this.toggleFilterMenu());

        this.fieldEl = this.rootEl.createDiv({ cls: 'seeker-field' });

        // editwrap holds the contenteditable (it draws the trailing ghost) + the
        // placeholder overlay. Pills are inserted BEFORE it so they wrap inline
        // ahead of the editable.
        const editWrap = this.fieldEl.createSpan({ cls: 'seeker-editwrap' });
        this.editEl = editWrap.createSpan({ cls: 'seeker-edit' });
        this.editEl.contentEditable = 'true';
        this.editEl.spellcheck = false;
        // Label the mobile keyboard's action key "Search" (vs the meaningless
        // default ↵). Pressing it follows the iOS search-as-you-type convention:
        // dismiss the keyboard to browse the live results — see the Enter handler.
        this.editEl.setAttribute('enterkeyhint', 'search');
        // Synthetic caret. An empty inline contenteditable collapses to 0×0, and
        // iOS WKWebView paints no native caret into a zero-area box — so a focused
        // but empty field (e.g. right after a pill) gives no cursor and no focus
        // cue. This bar fills that gap; CSS shows it only when the field is
        // focused AND the editable is empty, suppressing the native caret in the
        // same state so they never double up (see .seeker-caret in styles.css).
        this.caretEl = editWrap.createSpan({ cls: 'seeker-caret' });
        this.placeholderEl = editWrap.createSpan({ cls: 'seeker-ph', text: 'Search your vault…' });

        this.suggEl = this.rootEl.createEl('ul', { cls: 'seeker-sugg' });
        this.suggEl.hide();
        // Keep the editable focused when interacting with the dropdown.
        this.suggEl.addEventListener('mousedown', e => e.preventDefault());

        this.editEl.addEventListener('input', e => {
            if ((e as InputEvent).isComposing || !this.startWordFilter()) this.refresh();
        });
        this.editEl.addEventListener('keydown', e => this.onKeyDown(e));
        // Focus state drives the synthetic caret + the field's focus accent. Fires
        // for both user taps and the modal's programmatic focus()/blur() (the
        // mobile "scroll results → drop keyboard" gesture blurs, correctly hiding
        // the caret until the user taps back in).
        this.editEl.addEventListener('focus', () => this.rootEl.addClass('is-focused'));
        this.editEl.addEventListener('blur', () => {
            this.rootEl.removeClass('is-focused');
            // A pill highlight is a focus affordance — drop it when focus leaves
            // (mobile keyboard dismiss, tapping a result) so it can't strand on.
            this.clearPillSelection();
        });

        // Clicking anywhere in the query ROW — the glyph, the field padding, the
        // empty space past the caret — should focus the editable and drop the
        // caret at the end. The listener lives on the whole .seeker-q row (rootEl),
        // NOT just .seeker-field: the magnifier (.seeker-mag) and the row's padding
        // sit OUTSIDE .seeker-field, so a tap there — the natural "reactivate the
        // search" gesture after the field blurs — was landing on dead space and
        // never re-focused (the empty contenteditable collapses to 0×0, so most
        // taps miss it otherwise). Native clicks ON existing editable text, on a
        // pill (its own button), or on a suggestion row (the dropdown keeps focus
        // via its own mousedown) are left alone. The native close button is a
        // sibling under .modal, not a descendant of .seeker-q, so it never reaches
        // this handler.
        this.rootEl.addEventListener('mousedown', e => {
            const t = e.target as HTMLElement;
            if (t === this.editEl || this.editEl.contains(t)) return;
            if (t.closest('.seeker-pill') || t.closest('.seeker-sugg')) return;
            // Nothing editable under the pointer: the glyph, the row's padding, or the
            // empty field (with text, CSS makes .seeker-edit fill its line, so a press
            // past the text is native and can start a drag selection). preventDefault,
            // because the native press would blur the editable or anchor the selection
            // in the non-editable wrapper, which clobbers our caret and leaves the
            // field dead.
            e.preventDefault();
            this.editEl.focus();
            caretToEnd(this.editEl);
        });

        this.renderGhost();
        this.updatePlaceholder();
        // Normalize the dropdown state (hidden) + clear any stale
        // .seeker-sugg-open left on the reused .modal-content from a prior open.
        this.renderSugg();
    }

    focus(): void {
        this.editEl.focus();
        caretToEnd(this.editEl);
    }

    // Blur the editable — on mobile this dismisses the soft keyboard. Used by the
    // modal's "touch the results to scroll → drop the keyboard" gesture; a no-op
    // on desktop (nothing visible changes, the field just loses focus).
    blur(): void {
        this.pillEditEl?.blur();
        this.editEl.blur();
    }

    // Reflects embedder readiness in the search glyph. The glyph rests dimmed
    // (model not loaded) and brightens to full strength once it's ready —
    // purely ambient, the field stays editable; filter-only queries run right
    // away while model-needing queries wait for the load. See
    // `.seeker-mag` / `.seeker-mag.is-ready` in styles.css for the fade.
    setModelReady(ready: boolean): void {
        this.magEl.toggleClass('is-ready', ready);
    }

    // Seed the field from a raw query string (a custom command, built-in
    // prefill, obsidian://seeker?query= deep link, or recent search). Recognized
    // filters become committed pills and the remaining words stay in the
    // uncontrolled editable (see queryDraftFromString), so a filter-only seed
    // leaves the editable empty — typing starts straight after the pill with no
    // separating Space. A trailing space after leftover words gives the same
    // typing-readiness (getQueryString trims it, so the search sees the same
    // query). Writing textContent directly mirrors accept()/commit(); refresh()
    // emits onQueryChange, which is what schedules the search.
    setQuery(raw: string): void {
        const draft = queryDraftFromString(raw, Date.now());
        this.tokens = draft.tokens;
        this.selectedPill = null;
        this.editingPill = null;
        this.renderPills();
        this.editEl.textContent = draft.text ? `${draft.text} ` : '';
        caretToEnd(this.editEl);
        this.refresh();
    }

    // ---- serialization: pills + free text → canonical query string ----

    private getQueryString(): string {
        const parts = this.committedPills();
        const text = this.readText().trim();
        if (text) parts.push(text);
        return parts.join(' ');
    }

    // The pills' query tokens. A `filter:` pill with no word in it yet filters nothing.
    private committedPills(): string[] {
        return this.tokens.filter(t => t.op !== 'filter' || phraseForMatch(t.value) !== '').map(serializePill);
    }

    private readText(): string {
        return this.editEl.textContent ?? '';
    }

    // Re-read the DOM, re-derive suggestions + ghost, and emit the new query.
    // Never writes editable text (uncontrolled discipline).
    private refresh(): void {
        // Height-explosion guard. After a delete-to-empty, WebKit/iOS leaves DOM
        // residue in the contenteditable — a stray <br>, a wrapping <div>, or a
        // trailing "\n" — which under .seeker-edit's `white-space: pre-wrap` paints a
        // phantom second line: the field "explodes" even though the query is empty
        // (see Inbox/Seek mobile issues). textContent is already effectively empty
        // here, so normalize the node back to truly-empty. Assigning textContent
        // fires no 'input' event, so this can't re-enter; only a focused field's
        // caret is repositioned. The `trim() === ''` gate leaves all real input
        // alone — including mid-IME composition, whose buffer is never empty.
        if (this.editEl.firstChild && this.readText().trim() === '') {
            this.editEl.textContent = '';
            if (activeDocument.activeElement === this.editEl) caretToEnd(this.editEl);
        }
        const text = this.readText();
        const committedPrefix = this.committedPills().join(' ');
        const d = deriveSuggestions(text, { suggester: this.suggester, dateFieldLabel: this.dateFieldLabel, nowMs: Date.now(), committedPrefix });
        this.ghost = d.ghost;
        this.sugg = d.sugg;
        // Each re-derive is a fresh menu — engagement doesn't carry across
        // keystrokes (the items under the highlight just changed).
        this.menuEngaged = false;
        this.renderGhost();
        this.renderSugg();
        this.updatePlaceholder();
        this.cb.onQueryChange(this.getQueryString());
    }

    // ---- the search icon's filter menu ----

    private toggleFilterMenu(): void {
        this.endPillEdit();
        this.clearPillSelection();
        this.sugg = toggleFilterMenu(this.sugg, this.dateFieldLabel);
        // A ghost completion belongs to the text's own menu; Tab now accepts a
        // filter row instead, so drop the preview rather than leave it stale.
        this.ghost = '';
        this.menuEngaged = false;
        this.renderGhost();
        this.renderSugg();
        if (activeDocument.activeElement !== this.editEl) this.editEl.focus();
        caretToEnd(this.editEl);
    }

    // ---- accept / commit / remove ----

    private accept(item: MenuItem): void {
        if (item.type === 'op') {
            const text = this.readText();
            const last = (text.match(/(\S*)$/)?.[1]) ?? '';
            const base = text.slice(0, text.length - last.length);
            this.editEl.textContent = base + item.opKey + ':';
            caretToEnd(this.editEl);
            if (!this.startWordFilter()) this.refresh();
        } else if (item.type === 'filter') {
            const next = applyFilterMenuPick({ text: this.readText(), tokens: this.tokens }, item.row);
            this.editEl.textContent = next.text;
            caretToEnd(this.editEl);
            this.tokens = next.tokens;
            this.renderPills();
            // Re-derives from the new trailing `op:` — the value menu typing it shows.
            if (!this.startWordFilter()) this.refresh();
        } else if (item.type === 'text') {
            // Property-filter rows replace the editable wholesale: the accept
            // string is head + canonical token, which also normalizes away any
            // space the user typed after the colon. A `[key:` row re-derives
            // into the value menu; a complete `[key:value]` stays as free text.
            this.editEl.textContent = item.accept;
            caretToEnd(this.editEl);
            this.refresh();
        } else {
            this.commit(item.op, item.value, item.key);
        }
    }

    // Commit a finished `op:value` into a pill: strip the trailing token from
    // the editable, append the pill, re-render.
    private commit(op: PillOp, value: string, key?: string): void {
        const normalized = pillValueFor(op, value, Date.now());
        if (normalized === null) return;
        value = normalized;
        this.editEl.textContent = textWithoutCommittedPartial(this.readText(), op);
        caretToEnd(this.editEl);
        this.tokens = withPill(this.tokens, { op, value, key });
        this.renderPills();
        this.refresh();
    }

    // Ctrl+Space or Tab: false when no alias word ends at the caret.
    private expandSearchAlias(): boolean {
        const before = textBeforeCaret(this.editEl);
        if (before === null) return false;
        const next = applySearchAlias({ text: this.readText(), tokens: this.tokens }, before.length, this.cb.searchAliases(), Date.now());
        if (next === null) return false;
        this.editEl.textContent = next.text;
        caretToOffset(this.editEl, next.caret);
        this.tokens = next.tokens;
        this.renderPills();
        this.refresh();
        return true;
    }

    private removeToken(i: number): void {
        const token = this.tokens[i];
        this.endPillEdit(); // may itself drop a pill, so find the index again
        this.tokens = this.tokens.filter(t => t !== token);
        // The × button can fire while a different pill is keyboard-selected;
        // drop the now-possibly-stale selection rather than let it dangle.
        this.selectedPill = null;
        this.renderPills();
        this.editEl.focus();
        caretToEnd(this.editEl);
        this.refresh();
    }

    // ---- editing a `filter:` pill in place ----

    // Turn a `filter:` / `f:` just typed before the caret into an empty pill that
    // takes the caret, so the next letters land in the filter. False when there is none.
    private startWordFilter(): boolean {
        const before = textBeforeCaret(this.editEl);
        const kept = before === null ? null : textBeforeWordFilterStart(before);
        if (before === null || kept === null) return false;
        this.editEl.textContent = kept + this.readText().slice(before.length);
        this.tokens = [...this.tokens, { op: 'filter', value: '' }];
        this.refresh();
        this.editPill(this.tokens.length - 1, 'end');
        return true;
    }

    private editPill(i: number, caret: 'start' | 'end'): void {
        this.selectedPill = null;
        this.editingPill = i;
        this.sugg = { ...CLOSED_SUGG };
        this.ghost = '';
        this.renderGhost();
        this.renderSugg();
        this.renderPills();
        const el = this.pillEditEl;
        if (!el) return;
        el.focus();
        if (caret === 'start') caretToStart(el);
        else caretToEnd(el);
    }

    // Leave the edited pill; one left without a word is dropped. Moves no focus and
    // emits nothing: the query already followed every keystroke.
    private endPillEdit(): void {
        if (this.editingPill == null) return;
        const token = this.tokens[this.editingPill];
        this.editingPill = null;
        const value = pillValueFor('filter', wordFilterText(token.value), Date.now());
        if (value === null) this.tokens = this.tokens.filter(t => t !== token);
        else token.value = value;
        this.renderPills();
        this.updatePlaceholder();
    }

    private finishPillEdit(): void {
        this.endPillEdit();
        this.focus();
    }

    // Step from the edited pill to its neighbour, or past the last one into the text.
    private leavePillEdit(dir: -1 | 1): void {
        const i = this.editingPill;
        if (i == null || (dir < 0 && i === 0)) return;
        const token = this.tokens[i];
        this.endPillEdit();
        const next = dir < 0 ? i - 1 : this.tokens.includes(token) ? i + 1 : i;
        if (next < this.tokens.length) {
            this.enterPill(next, dir);
            return;
        }
        this.editEl.focus();
        caretToStart(this.editEl);
    }

    private onPillEditInput(token: PillToken, el: HTMLElement): void {
        token.value = el.textContent ?? '';
        // Same WebKit delete-to-empty residue as in refresh().
        if (el.firstChild && token.value.trim() === '') {
            el.textContent = '';
            caretToEnd(el);
        }
        this.cb.onQueryChange(this.getQueryString());
    }

    // Android soft keyboards send no usable keydown (keyCode 229), only this event.
    private onPillEditBeforeInput(e: InputEvent, el: HTMLElement): void {
        if (e.inputType !== 'insertText' || e.data !== ' ' || hasOpenQuote(el.textContent ?? '')) return;
        e.preventDefault();
        this.finishPillEdit();
    }

    private onPillEditKeyDown(e: KeyboardEvent, el: HTMLElement): void {
        if (e.isComposing || e.keyCode === 229) return; // the IME owns the key, see onKeyDown
        const text = el.textContent ?? '';
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            this.cb.onNavigate(e.key === 'ArrowDown' ? 1 : -1);
        } else if (e.key === 'ArrowLeft' && !e.shiftKey && caretAtStart(el)) {
            e.preventDefault();
            this.leavePillEdit(-1);
        } else if (e.key === 'ArrowRight' && !e.shiftKey && caretAtEnd(el)) {
            e.preventDefault();
            this.leavePillEdit(1);
        } else if ((e.key === 'Backspace' || e.key === 'Delete') && text === '') {
            e.preventDefault();
            this.finishPillEdit(); // drops the empty pill
        } else if (e.key === 'Enter') {
            if (Platform.isMobile) {
                e.preventDefault();
                if (!e.shiftKey) this.blur();
                return;
            }
            e.preventDefault();
            if (e.metaKey || e.ctrlKey) this.cb.onSubmit(true);
            else if (e.shiftKey) this.cb.onInsertLink();
            else this.finishPillEdit();
        } else if (e.key === 'Tab' || (e.key === ' ' && !hasOpenQuote(text))) {
            e.preventDefault();
            this.finishPillEdit();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            this.dismissEscapable();
        }
    }

    // ---- keyboard pill selection ----

    // Arrive on pill `i` with ← (dir -1) or →: a `filter:` pill opens for editing
    // with the caret on the side the user came from, any other is highlighted.
    private enterPill(i: number, dir: -1 | 1): void {
        if (this.tokens[i].op === 'filter') this.editPill(i, dir < 0 ? 'end' : 'start');
        else this.selectPill(i);
    }

    // Highlight the pill at index `i`. The editable keeps DOM focus (pills aren't
    // focusable), so this only repaints the highlight and never moves the caret.
    private selectPill(i: number): void {
        this.selectedPill = i;
        this.renderPills();
        // Guard against an upstream blur having dropped focus, so subsequent
        // keystrokes still reach onKeyDown. Only re-focus if needed — a redundant
        // focus() could nudge the caret.
        if (activeDocument.activeElement !== this.editEl) this.editEl.focus();
    }

    // Drop the pill highlight and return to plain text-editing state. The caret
    // is left where it was (the caller positions it when leaving via →).
    private clearPillSelection(): void {
        if (this.selectedPill == null) return;
        this.selectedPill = null;
        this.renderPills();
    }

    // Remove the keyboard-selected pill and keep a neighbour selected so repeated
    // Backspace/Delete walks through the filters: the pill that shifts into the
    // freed slot, or the new last pill, or — when none remain — back to the text.
    private removeSelectedPill(): void {
        const i = this.selectedPill;
        if (i == null) return;
        this.tokens.splice(i, 1);
        this.selectedPill = this.tokens.length === 0 ? null : Math.min(i, this.tokens.length - 1);
        this.renderPills();
        this.editEl.focus();
        if (this.selectedPill == null) caretToEnd(this.editEl);
        this.refresh();
    }

    // ---- keyboard ----

    private onKeyDown(e: KeyboardEvent): void {
        // IME composition (audit R2 #10): during CJK composition, Enter
        // confirms the composition, Space picks a candidate, and arrows
        // navigate the IME's candidate window — none of them are meant for the
        // modal. Acting here would submit the search or commit a half-composed
        // pill. Bail and let the browser/IME own the key. keyCode 229 covers
        // WebKit fires where the composition-commit keydown lacks isComposing.
        if (e.isComposing || e.keyCode === 229) return;

        const text = this.readText();
        const last = (text.match(/(\S*)$/)?.[1]) ?? '';
        const openSugg = this.sugg.open && this.sugg.items.length > 0;
        const accel = e.metaKey || e.ctrlKey;

        // While a pill is keyboard-selected, only ←/→ (move) and Backspace/Delete
        // (remove) act on it; the handlers for those live below. ANY other
        // editing/navigation key abandons the selection and falls through to its
        // normal behaviour (the char types into the still-focused editable, ↑/↓
        // navigate results, Enter submits…). Bare modifiers are left alone so a
        // chord-in-progress doesn't drop the selection.
        // Escape is excluded here so its own handler can deselect-without-dismiss.
        const pillNavKey = e.key === 'ArrowLeft' || e.key === 'ArrowRight'
            || e.key === 'Backspace' || e.key === 'Delete' || e.key === 'Escape';
        if (this.selectedPill != null && !pillNavKey && !isModifierKey(e.key)) {
            this.clearPillSelection();
            // fall through — the key does its usual job
        }

        // Arrow keys move the MENU selection only when the menu owns them (see
        // menuOwnsKeys); otherwise ↑/↓ keep navigating results.
        const menuOwnsArrows = menuOwnsKeys(this.sugg, this.menuEngaged);
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (menuOwnsArrows) this.moveInMenu(1);
            else this.cb.onNavigate(1);
            return;
        }
        if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (menuOwnsArrows) this.moveInMenu(-1);
            else this.cb.onNavigate(-1);
            return;
        }
        // ←/→ step the keyboard selection across the committed pills. We only
        // hijack the arrow when it has nowhere to go in the text — entering pill
        // mode requires the caret at the very start (← ) and leaving it drops
        // the caret back at the start of the editable (→ past the last pill);
        // anywhere else the arrow is an ordinary caret move (no preventDefault).
        if (e.key === 'ArrowLeft') {
            if (this.selectedPill != null) {
                e.preventDefault();
                this.enterPill(Math.max(0, this.selectedPill - 1), -1);
                return;
            }
            if (this.tokens.length && caretAtStart(this.editEl)) {
                e.preventDefault();
                this.enterPill(this.tokens.length - 1, -1);
                return;
            }
            return;
        }
        if (e.key === 'ArrowRight') {
            if (this.selectedPill != null) {
                e.preventDefault();
                const next = this.selectedPill + 1;
                if (next >= this.tokens.length) {
                    // Stepped off the right edge → hand focus back to the text.
                    this.clearPillSelection();
                    caretToStart(this.editEl);
                } else {
                    this.enterPill(next, 1);
                }
                return;
            }
            return;
        }
        if (e.key === 'Tab') {
            // A typed alias beats the menu and the ghost, unless the user moved
            // into the menu. Shift+Tab stays plain focus navigation.
            if (!e.shiftKey && !this.menuEngaged && this.expandSearchAlias()) { e.preventDefault(); return; }
            if (openSugg) { e.preventDefault(); this.accept(this.sugg.items[this.sugg.active]); return; }
            if (this.ghost) {
                e.preventDefault();
                this.editEl.textContent = text + this.ghost;
                caretToEnd(this.editEl);
                this.refresh();
                return;
            }
            return;
        }
        if (e.key === 'Enter' && e.shiftKey && !e.ctrlKey && !e.metaKey) {
            if (Platform.isMobile) return;
            e.preventDefault();
            this.cb.onInsertLink();
            return;
        }
        if (e.key === 'Enter') {
            // Mobile follows the iOS search-as-you-type convention: the "Search"
            // key (enterkeyhint above) DISMISSES the keyboard so the live results
            // get the full screen to browse/tap — it never opens the top hit (you
            // tap a result for that). Tear down the suggestion affordance like
            // Escape does, then drop focus. Desktop keeps the accept/commit/open
            // behavior below, where a pointer-free workflow needs Enter to act.
            if (Platform.isMobile) {
                e.preventDefault();
                this.sugg = { ...CLOSED_SUGG };
                this.ghost = '';
                this.menuEngaged = false;
                this.renderGhost();
                this.renderSugg();
                this.blur();
                return;
            }
            e.preventDefault();
            const action = enterAction(text, this.sugg, this.menuEngaged, accel, Date.now());
            if (action.type === 'accept') this.accept(this.sugg.items[this.sugg.active]);
            else if (action.type === 'commit') this.commit(action.op, action.value, action.key);
            else if (action.type === 'submit') this.cb.onSubmit(accel);
            return;
        }
        if (e.key === ' ' && e.ctrlKey) {
            // As for Tab: a tag the user moved to beats an alias.
            const onTagRow = this.menuEngaged && isTagMenu(this.sugg);
            if (!onTagRow && this.expandSearchAlias()) { e.preventDefault(); return; }
            if (isTagMenu(this.sugg)) { e.preventDefault(); this.accept(this.sugg.items[this.sugg.active]); return; }
        }
        if (e.key === ' ') {
            // An uncommittable token (e.g. after:lastweek, or an unclosed
            // `[key:value`) lets the space type through normally — no pill, text
            // stays editable as-is.
            const pc = pendingCommit(last);
            if (pc && canCommit(pc.op, pc.value, Date.now())) {
                e.preventDefault();
                this.commit(pc.op, pc.value, pc.key);
                return;
            }
            return;
        }
        if (e.key === 'Escape') {
            // A selected pill swallows the first Escape (deselect only) so it
            // doesn't also close the modal — step back to the editable instead.
            // Reached only where no host scope pre-empts Escape (see
            // onClaimsEscapeChange); the same dismissal either way.
            if (this.dismissEscapable()) {
                e.preventDefault();
                return;
            }
            this.cb.onDismiss();
            return;
        }
        // A keyboard-selected pill is removed by Backspace OR Delete, and the
        // selection hops to a neighbour so repeated presses chew through filters.
        if ((e.key === 'Backspace' || e.key === 'Delete') && this.selectedPill != null) {
            e.preventDefault();
            this.removeSelectedPill();
            return;
        }
        // No pill selected: Backspace at the start of empty-prefixed text deletes
        // the last pill outright (the long-standing quick-delete affordance).
        if (e.key === 'Backspace' && caretAtStart(this.editEl) && this.tokens.length) {
            e.preventDefault();
            this.removeToken(this.tokens.length - 1);
            return;
        }
    }

    // ---- Escape ----

    // Is something showing that Escape should dismiss before the modal closes:
    // a selected or edited pill or a visible suggestion menu?
    claimsEscape(): boolean {
        return this.selectedPill != null || this.editingPill != null || (this.sugg.open && this.sugg.items.length > 0);
    }

    // Escape's job inside the field: a selected pill takes the first press
    // (deselect only), then an open menu. Returns false when there was nothing
    // to dismiss, i.e. Escape should close the modal.
    dismissEscapable(): boolean {
        if (this.editingPill != null) {
            this.finishPillEdit();
            return true;
        }
        if (this.selectedPill != null) {
            this.clearPillSelection();
            return true;
        }
        if (this.sugg.open && this.sugg.items.length > 0) {
            this.sugg = { ...CLOSED_SUGG };
            this.ghost = '';
            this.menuEngaged = false;
            this.renderGhost();
            this.renderSugg();
            return true;
        }
        return false;
    }

    // Tell the host when claimsEscape() flips. Called after every pill / menu
    // repaint — the only places its inputs change.
    private syncEscapeClaim(): void {
        const claimed = this.claimsEscape();
        if (claimed === this.escapeClaimed) return;
        this.escapeClaimed = claimed;
        this.cb.onClaimsEscapeChange(claimed);
    }

    // ---- rendering ----

    private renderPills(): void {
        this.fieldEl.querySelectorAll('.seeker-pill').forEach(el => el.remove());
        const editWrap = this.fieldEl.querySelector('.seeker-editwrap');
        // Keep the keyboard selection in range — a delete/seed can shrink or
        // empty the token list out from under a stale index.
        if (this.selectedPill != null && this.selectedPill >= this.tokens.length) {
            this.selectedPill = this.tokens.length ? this.tokens.length - 1 : null;
        }
        // Root flag the synthetic-caret CSS keys off: while a pill owns the
        // keyboard, the blinking text caret would be a second, competing cursor.
        this.rootEl.toggleClass('is-pill-selected', this.selectedPill != null);
        this.rootEl.toggleClass('is-pill-editing', this.editingPill != null);
        this.pillEditEl = null;
        this.tokens.forEach((t, i) => {
            const pill = createSpan({ cls: `seeker-pill seeker-pill-${t.op}` });
            if (i === this.selectedPill) pill.addClass('is-selected');
            if (t.op === 'tag' && !this.cb.validateTag(t.value)) {
                pill.addClass('seeker-pill-warn');
                pill.setAttr('aria-label', `No vault tag starts with "${t.value}", so this filter finds nothing.`);
            }
            // D3 / audit R2 #10: a numeric comparison (`[price>50]`, value starts
            // with an operator) that can't be honored — either the key isn't a
            // declared Number property, or the value itself won't parse
            // (`[price>49,99]`) — flag the pill red. It serializes fine but
            // matches nothing (the matcher returns 0 results for the whole
            // query). propPillNumericError shares query-parser's own parseNum,
            // so this can't drift from what the matcher actually accepts.
            if (t.op === 'prop' && propPillNumericError(t.key, t.value, k => this.suggester.isNumericKey(k))) {
                pill.addClass('seeker-pill-error');
                pill.setAttr('aria-label', this.suggester.isNumericKey(t.key ?? '')
                    ? `"${t.value.replace(/^\s*[<>=]\s*/, '').trim()}" isn't a valid number — this filter currently matches nothing.`
                    : `"${t.key}" isn't a Number property — set its type to Number in Obsidian to filter numerically. This filter currently matches nothing.`);
            }
            // A prop pill's keycap is its frontmatter key (`context:`), not the
            // internal op name; every other op labels with the op itself.
            pill.createSpan({ cls: 'seeker-pill-k', text: t.op === 'prop' ? `${t.key}:` : `${t.op}:` });
            const valueEl = pill.createSpan({ cls: 'seeker-pill-v', text: t.op === 'folder' ? serializePill(t) : t.value });
            if (t.op === 'filter') {
                // A native press outside the edited value would blur it, and the blur
                // repaints the pills: the pressed one is gone before its click arrives.
                pill.addEventListener('mousedown', e => {
                    if (this.pillEditEl !== valueEl || !valueEl.contains(e.target as Node)) e.preventDefault();
                });
            }
            if (i === this.editingPill) this.makePillValueEditable(pill, valueEl, t);
            else if (t.op === 'filter') {
                pill.addEventListener('click', e => {
                    if ((e.target as HTMLElement).closest('.seeker-pill-x')) return;
                    this.endPillEdit(); // may drop an empty pill, so find the index again
                    this.editPill(this.tokens.indexOf(t), 'end');
                });
            }
            const x = pill.createEl('button', { cls: 'seeker-pill-x', text: '×' });
            x.setAttr('aria-label', 'remove filter');
            // Pointer affordance only: Obsidian's Modal.open() focuses the FIRST
            // focusable element in the modal, and a seeded pill sits before the
            // editable — tabbable here would steal focus from the query field on
            // open. Keyboard removal is ←/→ pill selection + Backspace/Delete.
            x.tabIndex = -1;
            x.addEventListener('mousedown', e => e.preventDefault());
            x.addEventListener('click', () => this.removeToken(i));
            this.fieldEl.insertBefore(pill, editWrap);
        });
        this.syncEscapeClaim();
    }

    private makePillValueEditable(pill: HTMLElement, valueEl: HTMLElement, token: PillToken): void {
        this.pillEditEl = valueEl;
        pill.addClass('is-editing');
        valueEl.contentEditable = 'true';
        valueEl.spellcheck = false;
        valueEl.setAttribute('enterkeyhint', 'search');
        valueEl.setAttribute('autocapitalize', 'off');
        valueEl.setAttribute('aria-label', 'Word the notes must contain');
        valueEl.addEventListener('input', () => this.onPillEditInput(token, valueEl));
        valueEl.addEventListener('beforeinput', e => this.onPillEditBeforeInput(e, valueEl));
        valueEl.addEventListener('keydown', e => this.onPillEditKeyDown(e, valueEl));
        valueEl.addEventListener('focus', () => this.rootEl.addClass('is-focused'));
        valueEl.addEventListener('blur', () => {
            // Still the active element = the whole window lost focus: keep the edit.
            if (this.pillEditEl !== valueEl || activeDocument.activeElement === valueEl) return;
            this.rootEl.removeClass('is-focused');
            this.endPillEdit();
        });
    }

    private renderGhost(): void {
        // Drawn by CSS as the editable's ::after: it follows the text without being
        // part of it, and leaves the whole line editable for a mouse drag.
        if (this.ghost) this.editEl.dataset.ghost = this.ghost;
        else delete this.editEl.dataset.ghost;
        // The synthetic caret only stands in when the editable has no text AND no
        // ghost preview — the one case the native caret can't render. Every text/
        // ghost mutation funnels through here (refresh, commit, backspace-remove,
        // initial build), so this is the single place to keep the flag current.
        this.rootEl.toggleClass('is-empty-edit', !this.readText() && this.ghost.length === 0);
    }

    private updatePlaceholder(): void {
        const empty = !this.readText() && this.tokens.length === 0;
        this.placeholderEl.toggle(empty);
    }

    private renderSugg(): void {
        this.suggLis = [];
        this.suggEl.empty();
        const open = this.sugg.open && this.sugg.items.length > 0;
        // Reserve modal-body height while the menu is open so a tall dropdown
        // over a short result set isn't clipped by .modal-content's
        // overflow:hidden (the dropdown is absolutely positioned, so it adds no
        // height itself). The class drives a desktop-only min-height in
        // styles.css and clears the moment the menu closes. .seeker-q's parent is
        // .modal-content (PillQueryField is constructed with it as `parent`).
        this.rootEl.parentElement?.toggleClass('seeker-sugg-open', open);
        this.magEl.setAttr('aria-expanded', String(open && this.sugg.kind === 'filter'));
        this.syncEscapeClaim();
        if (!open) {
            this.suggEl.hide();
            return;
        }
        if (this.sugg.hintRow) {
            this.suggEl.createEl('li', { cls: 'seeker-sugg-hint', text: this.sugg.hintRow });
        }
        const highlighted = highlightedRow(this.sugg, this.menuEngaged);
        this.sugg.items.forEach((it, i) => {
            const li = this.suggEl.createEl('li', { cls: 'seeker-sugg-item' + (i === highlighted ? ' is-active' : '') });
            li.createSpan({ cls: 'seeker-sugg-label', text: it.label });
            // A filter row's hint is the syntax it stands for — set as code so the
            // menu also teaches what to type next time.
            if (it.hint) li.createSpan({ cls: 'seeker-sugg-meta' + (it.type === 'filter' ? ' seeker-sugg-syntax' : ''), text: it.hint });
            // Hover is a deliberate act on the menu, so it engages it — after
            // hovering, ↑/↓/Enter operate on the menu even for an op-kind one.
            // A menu that opens under a resting pointer is not a hover.
            li.addEventListener('mousemove', e => {
                if (!pointerMoved(e) || (this.menuEngaged && this.sugg.active === i)) return;
                this.menuEngaged = true;
                this.sugg.active = i;
                this.updateActive();
            });
            li.addEventListener('click', () => this.accept(it));
            this.suggLis.push(li);
        });
        this.suggEl.show();
    }

    private moveInMenu(delta: 1 | -1): void {
        this.sugg.active = rowAfterArrow(this.sugg, this.menuEngaged, delta);
        this.menuEngaged = true;
        this.updateActive();
    }

    private updateActive(): void {
        const highlighted = highlightedRow(this.sugg, this.menuEngaged);
        this.suggLis.forEach((li, i) => li.toggleClass('is-active', i === highlighted));
        this.suggLis[this.sugg.active]?.scrollIntoView({ block: 'nearest' });
    }
}
