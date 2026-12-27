// Inline query-syntax parser + chunk filter matcher.
//
// A native TS port of the predecessor Python backend's proven filter layer
// (`python-backend/app/routes/search.py` preprocess_query / _apply_chunk_filters,
// with its 40-case test suite). Design rationale lives in
// [[Seek Retrieval Relevance & Query]] §Filters / §Query Processing.
//
// This module is intentionally PURE — it imports only types + a date helper,
// never `obsidian` — so the vitest suite can import it directly without the
// Obsidian runtime shim.
//
// Supported operators (v1 — "proven port only"):
//   #tag, #parent/child            -> tags (hierarchical)
//   tag:#x | tag:x                 -> tags
//   path:pattern                   -> includePaths (fnmatch-style glob)
//   [key:value]                    -> frontmatter match, Obsidian-style:
//                                     substring + case-insensitive + wikilink-aware
//   [key:"value"]                  -> frontmatter whole-value exact match (quoted)
//   frontmatter:key:value          -> frontmatterPrefixes: the property starts with the
//     | fm:key:value                  value, case-insensitive; `!value` = it does not, or
//     | fm:key:!"two words"           is missing. Lists: any item. Several = AND.
//   [key>n] [key<n] [key=n]        -> numeric comparison (colon optional), but ONLY
//                                     when `key` is a Number-typed property (ctx);
//                                     value-inclusive. Operator on a non-Number key
//                                     -> numericTypeMismatch (unsatisfiable, D3).
//   after:DATE / before:DATE       -> dateAfter / dateBefore (day-inclusive), keyed
//                                     off the Recency date field (ctx.dateField) —
//                                     independent of whether Recency RANKING is on.
//   after:7d / before:2w (d|w|m|y) -> relative span, resolved to the absolute local
//                                     date (today minus the span) via ctx.nowMs —
//                                     see resolveRelativeDate.
//   opened-after:DATE | :7d        -> openedAfter: the note's LAST-OPENED time (device
//                                     open history via ctx.lastOpenedMs) is at/after
//                                     the bound. Value grammar + validation exactly
//                                     those of after: (same helpers). A note whose
//                                     modified time (ctx.modifiedMs, when supplied)
//                                     is at/after the bound passes too; otherwise
//                                     never-opened notes never pass.
//   created-after:DATE | :7d       -> createdAfter: the note's CREATION date (see
//                                     createdDateMs) is at/after the bound, whatever
//                                     the Recency date field is. Value grammar as after:.
//   is:folder-note                 -> folderNote: only notes named like their
//                                     IMMEDIATE parent folder (`Alpha/Alpha.md`), see
//                                     isFolderNotePath. `is:` is a namespace of
//                                     keyword values (IS_VALUES); an unknown value
//                                     (`is:banana`) stays plain text.
//   .md / .canvas                  -> fileTypes: only files with that extension.
//                                     A standalone word anywhere in the query
//                                     (`readme.md` stays text); several = OR. An
//                                     unknown extension (`.png`) stays plain text.
//   word/ / a/b/                   -> includeFolders: a standalone word ending in `/`
//                                     is a hard folder filter (parent directory segments
//                                     contain that folder path as a contiguous,
//                                     case-insensitive run at ANY depth; several = OR).
//                                     Aliases from ctx.folderAliases expand a typed
//                                     alias to itself PLUS its target folder(s),
//                                     transitively and cycle-safe (folder-filter.ts).
//   filter:word | f:word | f:"a b" -> requiredPhrases: only notes whose title/text
//                                     contains the whole word (or the quoted words
//                                     next to each other), case-insensitive; several =
//                                     AND. Note-level like `-term`, but it honors
//                                     stop-words; see phraseForMatch().
//   -term                          -> exclude (note-level negation, Obsidian `-`)
// Matched tokens are STRIPPED from the text and NOT re-injected: the residual
// is pure semantic content for the embedder, and tag hierarchy is enforced by
// the filter layer, not by lossy slash->space flattening (removed 2026-05-16).
//
// Negation note: only BARE-WORD `-term` is supported. It mirrors Obsidian's
// native `-` (https://help.obsidian.md/plugins/search): excludes the whole FILE
// when the term appears in it. Matching is on Seek's own token notion (lowercase
// + the BM25 stoplist), so `-cat` excludes the word, never the substring inside
// "category"; a stop-word like `-the` is a no-op. Application is note-level and
// lives in search() (compileMatcher is metadata-only); see excludedNotePaths().
//
// Deferred (treated as plain text in v1): negated operators/phrases/groups
// (`-#tag`, `-"phrase"`, `-(a b)`, `-path:`), `file:`, phrase "…", boolean OR /
// grouping, `match-case:`, line/block/section/task, `/regex/`.

import type { ChunkMeta, QueryFilters, FilterContext, FrontmatterPrefixFilter, RecencyKeyChoice } from './types';
import { parseDateMs } from './fusion';
import { toBindForm, toDisplayForm } from './prop-normalize';
import { compileFolderSegments, isNoteUnderFolderSegments, expandFolderTerms, FOLDER_SHORTHAND_SRC } from './folder-filter';

// Shared query-side tokenizer for `-term` negation (see tokenizeForMatch
// below): the same seekerTokenize + processQueryTerm pipeline BM25 itself uses
// to process a query (bm25.ts distinctQueryTerms), not an ad-hoc duplicate.
import { hasCjk, seekerTokenize } from './tokenize';
import { foldDiacritics, processQueryTerm } from './bm25';

// Tag/property-key character grammar — SHARED with the doc-side inline-tag
// scanner (tag-grammar.ts, where the full derivation comment lives): both
// sides binding the same characters is what keeps a suggested/typed `#tag`
// filter able to match what the chunker extracted (audit R2 #2).
import { TAG_CH, TAG_RUN } from './tag-grammar';

// Ported from search.py:25-30, then widened to Obsidian's full grammar.
// Alternatives are tried left-to-right at each position, so the bracket and
// `tag:`/`path:` prefixed forms win before a bare `#` match. Named groups + the
// `g`/`u` flags (u = codepoint-aware so astral emoji match as one unit).
//   path: takes a quoted form ("…") so paths with spaces bind — Obsidian's
//   path:"Daily notes/2022-07"; the bare \S+ form covers everything else.
// Two bracket alternatives, comparison tried first:
//   COMPARISON `[key>n]` `[key < n]` `[key:>n]` — an operator is REQUIRED and the
//     colon is OPTIONAL (so the readable colon-less form binds). TAG_CH excludes
//     `<`/`=`/`>`, so `key` stops cleanly before the operator. Routes to the numeric
//     path (or numericTypeMismatch) — never substring.
//   SUBSTRING `[key:value]` — a colon is REQUIRED and there is no operator. The
//     unchanged Obsidian-style frontmatter match. Reached only when the comparison
//     branch fails (no operator right after the key/colon), so `[context:work]` and
//     `[note:a>b]` (operator not adjacent) stay substring.
// after:/before: are bare prefixed date operators (like path:/tag:); a quoted form
// is accepted for symmetry though dates carry no spaces. `opened-after:` is one
// more bare-prefix alternative inside the boundary group (so is `created-after:`); it can never also bind
// `after:` because the `after:` alternative needs the boundary char RIGHT before
// it and in `opened-after:` that char is `-`. NEGATION_RE needs a LEADING `-`, so
// the mid-token hyphen is not a `-term` either. `is:` is one more bare prefix; its
// value is a keyword checked against IS_VALUES in the callback. The folder
// shorthand `(?<folder>...)` matches a full whitespace-delimited word ending in
// `/` (`parsing/`, `projects/parsing/`): each segment is a run of chars that
// excludes whitespace, slash, and the vault-illegal filename characters, and the
// lookahead keeps `a/b` (no trailing slash) plain text. It sits AFTER the
// `path:`/`tag:`/date/time prefixed alternatives so `path:Work/` still binds
// includePaths, and is inside the leading-boundary group so a URL like
// `https://example.com/` (whose `:` breaks the first segment) never binds.
//
// Leading token boundary `(?:^|\s)` (audit R2 #9, same fix shape as
// NEGATION_RE below) guards only the BARE-PREFIX alternatives — `tag:`,
// `path:`, `after:`, `before:`, `#tag` — because those are the ones a
// mid-word substring can spoof: without it, a pasted URL's trailing
// `#fragment` parsed as a `#tag` filter, and typing "montag:meeting" bound a
// `tag:` filter on "meeting". Non-capturing so the named groups'
// indices/positions are untouched; `\s` (not `\s*`) consumes exactly one
// boundary char, mirrored by the callback returning a single space for a
// real match, or the untouched `args[0]` (the full match, boundary included)
// for a no-op fallthrough — either way behavior is identical to before the
// boundary was added.
//   The two `[key:value]`/`[key>n]` bracket alternatives deliberately stay
// OUTSIDE the boundary group: the leading `[` is already a self-delimiting
// signal (no mid-word-substring risk the way `tag:` or `#` have), so they
// never needed it. Originally (audit R2 #9) the boundary wrapped the WHOLE
// alternation, including the brackets — that over-application is what broke
// two filter tokens placed with zero separating whitespace (e.g.
// `[a:b][c:d]`, `#tag[key:value]`): the FIRST match consumed its boundary
// (or matched at `^` with none to give back), so the very next `[`/`#`/etc.
// sat at a position with no whitespace before it and the shared boundary
// rejected it, silently dropping every filter after the first (audit R2
// review-2 #1, verified via `parseQuery('[context:work][pageType:task]')`
// returning only the first filter). Scoping the boundary to just the
// literal-prefix alternatives restores pre-R2-#9 bracket-to-bracket (and
// prefix-to-bracket) adjacency while keeping the mid-word guard where it's
// actually needed.
//
// `f:` never binds before a slash: that is a pasted Windows path (`F:\\Vault\\a.md`),
// which the file-name match reads. A capital F is accepted because phones capitalize
// the first letter.
export const WORD_FILTER_ALIAS_SRC = '[Ff]:(?![\\\\/])';
// `frontmatter:` and its short form.
export const FRONTMATTER_FILTER_SRC = '(?:[Ff]rontmatter|[Ff]m):';
// An unclosed quote or a lone `!` is not a value.
const FRONTMATTER_VALUE_SRC = '"[^"]+"|[^\\s!"]\\S*';
const INLINE_FILTER_RE = new RegExp(
    `\\[(?<ckey>${TAG_CH}+)\\s*(?::\\s*)?(?<cop>[<>=])\\s*(?<cval>[^\\]]+?)\\s*\\]` +
    `|\\[(?<skey>${TAG_CH}+)\\s*:\\s*(?<sval>[^\\]]+?)\\s*\\]` +
    `|(?:^|\\s)(?:tag:(?<texp>#?${TAG_RUN})` +
    `|path:(?<ipath>"[^"]+"|\\S+)` +
    `|opened-after:(?<oafter>"[^"]+"|\\S+)` +
    `|created-after:(?<cafter>"[^"]+"|\\S+)` +
    `|after:(?<dafter>"[^"]+"|\\S+)` +
    `|before:(?<dbefore>"[^"]+"|\\S+)` +
    `|is:(?<isval>\\S+)` +
    `|${FRONTMATTER_FILTER_SRC}(?<fmkey>${TAG_CH}+):(?<fmneg>!?)(?<fmval>${FRONTMATTER_VALUE_SRC})` +
    `|(?:[Ff]ilter:|${WORD_FILTER_ALIAS_SRC})(?<word>"[^"]+"|\\S+)` +
    `|\\.(?<ftype>[\\p{L}\\p{N}]+)(?=\\s|$)` +
    `|(?<folder>(?!-)${FOLDER_SHORTHAND_SRC})(?=\\s|$)` +
    `|#(?<thash>${TAG_RUN}))`,
    'gu',
);

// Coerce a stored property value to a finite number, defensively — frontmatter is
// stored as strings and real data is messy (quoted "299.00", empty, null, even
// malformed "197, 344, 218"). A non-number yields null, which the matcher treats
// as "does not match" — so a numeric comparison is robust even if a value slips
// past type detection. Mirrors parseDateMs's quote-stripping posture.
// Exported so the pill UI (query-field.ts) can validate a numeric-comparison
// value with the SAME parser this module's own comparison branch (below) and
// compileMatcher's numeric clause use — a single source of truth, so a value
// that fails to parse here also renders as the red error-pill (audit R2 #10).
export function parseNum(raw: string | null | undefined): number | null {
    const cleaned = String(raw ?? '').trim().replace(/^["']+|["']+$/g, '').trim();
    if (!cleaned) return null;
    const n = Number(cleaned);          // strict: "197, 344, 218" → NaN
    return Number.isFinite(n) ? n : null;
}

// The `is:` keyword values, lowercase. Only one today; the namespace leaves room
// for more without a new operator each time. The pill UI (query-field.ts) offers
// and gates on this same list.
export const IS_FOLDER_NOTE = 'folder-note';
export const IS_VALUES: readonly string[] = [IS_FOLDER_NOTE];

// File types a standalone `.ext` query word filters to (lowercase, no dot).
// Any other `.ext` word stays plain text.
export const FILE_TYPE_FILTER_EXTENSIONS: readonly string[] = ['md', 'canvas'];

/** Lowercase extension after the last dot of the FILE name; '' when it has none. */
function fileExtension(notePath: string): string {
    const fileName = notePath.slice(notePath.lastIndexOf('/') + 1);
    const dot = fileName.lastIndexOf('.');
    return dot < 0 ? '' : fileName.slice(dot + 1).toLowerCase();
}

// Extensions a folder note may have — notes only, so an image named like its
// folder (`Alpha/Alpha.png`, an OCR'd screenshot) never counts.
const FOLDER_NOTE_EXTENSIONS = new Set(['md', 'canvas', 'base']);

/**
 * Is `notePath` a folder note? True when the file sits in a folder and its name
 * minus the LAST extension equals that IMMEDIATE parent folder's name,
 * case-insensitively, and the extension is md/canvas/base. Only the "note INSIDE
 * the folder" style (`Projects/Alpha/Alpha.md`); `Projects/Alpha.md` beside a
 * `Projects/Alpha/` folder does not count (explicit requirement) — and could not
 * be judged from the path alone anyway.
 */
export function isFolderNotePath(notePath: string): boolean {
    const slash = notePath.lastIndexOf('/');
    if (slash < 0) return false; // vault root
    const fileName = notePath.slice(slash + 1);
    const dot = fileName.lastIndexOf('.');
    if (dot <= 0) return false;
    if (!FOLDER_NOTE_EXTENSIONS.has(fileName.slice(dot + 1).toLowerCase())) return false;
    const folder = notePath.slice(notePath.lastIndexOf('/', slash - 1) + 1, slash);
    return fileName.slice(0, dot).toLowerCase() === folder.toLowerCase();
}

const ONE_DAY_MS = 86_400_000;
const DAYS_PER_WEEK = 7;
const MONTHS_PER_YEAR = 12;

// A relative date span: count + unit (d days, w weeks, m calendar months, y calendar
// years), case-insensitive. 4 digits bounds the input; a span that still reaches
// past year MIN_RESOLVED_YEAR (`2000y`) is rejected by resolveRelativeDate.
const RELATIVE_DATE_RE = /^(\d{1,4})([dwmy])$/i;
// The earliest year a span may resolve to: the YYYY-MM-DD form parseDateMs reads
// needs a 4-digit year, so an earlier one would bind a bound the matcher can't parse.
const MIN_RESOLVED_YEAR = 1000;

export type RelativeDateUnit = 'd' | 'w' | 'm' | 'y';
export interface RelativeDateSpan { count: number; unit: RelativeDateUnit }

/** Parse `7d` / `2w` / `3m` / `1y` into a span; null for anything else. */
export function parseRelativeDateSpan(value: string): RelativeDateSpan | null {
    const m = RELATIVE_DATE_RE.exec(value.trim());
    return m ? { count: +m[1], unit: m[2].toLowerCase() as RelativeDateUnit } : null;
}

// Local YYYY-MM-DD — the bare-date form parseDateMs reads as LOCAL midnight.
function localIsoDate(d: Date): string {
    const p = (n: number): string => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * Resolve a relative after:/before: value (`7d`, `2w`, `3m`, `1y`) to the absolute
 * LOCAL date `YYYY-MM-DD` = today (per `nowMs`) minus the span; null when `value`
 * is not a relative span. Months/years are calendar steps that clamp to the target
 * month's last day (Mar 31 − 1m → Feb 28/29), never roll over into the next month.
 * Also null when the result falls before year MIN_RESOLVED_YEAR (`2000y`).
 * The ONE resolver for both the parser (raw query text) and the pill UI (commit),
 * so the two can't drift. `nowMs` is explicit: no wall-clock read in here.
 */
export function resolveRelativeDate(value: string, nowMs: number): string | null {
    const span = parseRelativeDateSpan(value);
    if (span === null) return null;
    const now = new Date(nowMs);
    const y = now.getFullYear(), mo = now.getMonth(), d = now.getDate();
    const target = spanStart(span, y, mo, d);
    return target.getFullYear() < MIN_RESOLVED_YEAR ? null : localIsoDate(target);
}

// The local calendar day `span` before (y, mo, d).
function spanStart(span: RelativeDateSpan, y: number, mo: number, d: number): Date {
    if (span.unit === 'd' || span.unit === 'w') {
        const days = span.unit === 'w' ? span.count * DAYS_PER_WEEK : span.count;
        return new Date(y, mo, d - days); // Date normalizes the day underflow
    }
    const months = span.unit === 'y' ? span.count * MONTHS_PER_YEAR : span.count;
    const lastDayOfTarget = new Date(y, mo - months + 1, 0).getDate(); // day 0 = previous month's last
    return new Date(y, mo - months, Math.min(d, lastDayOfTarget));
}

// Inclusive upper bound for `before:D`: the first instant AFTER the whole period
// D names, so everything up to and including that period is kept. Granularity
// follows what the user typed — a bare year covers the year, YYYY-MM the month,
// YYYY-MM-DD the day. LOCAL-anchored (via the Date constructor's local
// year/month/day fields, which also normalizes overflow — e.g. day 32 or
// month 12 rolls into the next period for free) to match parseDateMs's
// local-midnight treatment of bare dates, so both sides of the comparison
// live in one frame — a UTC anchor here would roll boundary-day evening
// events out of range for anyone west of UTC. Returns null when D doesn't
// parse.
function endBoundMs(d: string): number | null {
    const cleaned = String(d).trim().replace(/^["'{]+|["'}]+$/g, '').trim();
    let m = /^(\d{4})$/.exec(cleaned);
    if (m) return new Date(+m[1] + 1, 0, 1).getTime();
    m = /^(\d{4})-(\d{2})$/.exec(cleaned);
    if (m) return new Date(+m[1], +m[2], 1).getTime();
    m = /^(\d{4})-(\d{2})-(\d{2})/.exec(cleaned);
    if (m) {
        // Validate the SYNTACTIC range (month 1-12, day 1-31) before handing
        // off to the numeric-args Date constructor, which normalizes rather
        // than rejects out-of-range fields (month 13 silently rolls into next
        // January) — unlike the old Date.parse-based code this replaced. The
        // `+1` below is the deliberate exclusive-bound arithmetic (day 31 + 1
        // = 32, which legitimately rolls into next month "for free" per the
        // doc comment above) and stays untouched — only the raw typed-in
        // month/day get validated.
        const mo = +m[2], day = +m[3];
        if (mo < 1 || mo > 12 || day < 1 || day > 31) return null;
        return new Date(+m[1], mo - 1, day + 1).getTime();
    }
    const base = parseDateMs(cleaned); // a parseable datetime → +1 day from its instant
    return base === null ? null : base + ONE_DAY_MS;
}

// The date a date-FILTER reads for a chunk: the user's selected Recency field,
// then mtime — and nothing else. Deliberately NARROWER than fusion.ts recencyDate
// (the RANKING ladder), which also falls back to a filename date: parsing a date
// out of a filename is too vault-specific to be a safe FILTER behavior (D4).
// Missing both the selected property and mtime → null → the chunk is rejected.
function filterDate(
    meta: ChunkMeta['metadata'] | undefined,
    dateField: { key: RecencyKeyChoice; createdProp: string },
): number | null {
    const rawProp = dateField.createdProp === 'created' ? meta?.created : meta?.properties?.[dateField.createdProp];
    const prop = dateField.key === 'modified'
        ? meta?.modified
        : (Array.isArray(rawProp) ? rawProp[0] : rawProp);
    return parseDateMs(prop ?? meta?.modified);
}

// The creation date `created-after:` judges a note by: the created property, else the
// file's creation time (the "Created" the result rows show). WHY-NOT filterDate: its
// modified-time fallback would list old notes that were only edited.
function createdDateMs(chunk: ChunkMeta, createdProp: string, ctx: FilterContext | undefined): number | null {
    return createdPropMs(chunk.metadata, createdProp) ?? ctx?.createdMs?.(chunk.note_path ?? '') ?? null;
}

// The first readable date of: `created` as indexed, `created` as written, the configured
// property. As written, because the indexed field holds only an ISO date under the exact
// lowercase key, so `Created:` or `January 1, 2026` would be missed. The configured one is
// last because the Recency picker offers any date property, also `updated` or `due`.
function createdPropMs(meta: ChunkMeta['metadata'], createdProp: string): number | null {
    const propMs = (key: string): number | null => {
        const raw = lookupProp(meta.properties, key);
        return parseDateMs(Array.isArray(raw) ? raw[0] : raw);
    };
    return parseDateMs(meta.created) ?? propMs('created') ?? propMs(createdProp);
}

// Default date field for the permissive path (no ctx supplied): this vault's
// `created` convention. The real search path always passes ctx.dateField.
const DEFAULT_DATE_FIELD = { key: 'created' as RecencyKeyChoice, createdProp: 'created' };

// Bare-word negation: a `-` that STARTS a token (preceded by start-of-string or
// whitespace) and is followed by a non-space run. The leading `(?:^|\s)` boundary
// keeps mid-word hyphens inert ("covid-19", "well-known" never match), so only a
// leading dash is an exclusion — matching Obsidian's `-term`. Operator-like
// negations (`-#x`, `-[k:v]`, `-path:…`, `-tag:…`) are left as text in v1 (see
// header). NON-capturing on the boundary (not a lookbehind): `(?<=…)` throws at
// parse time on iOS WKWebView before 16.4 and would take the whole module down.
// `(?:^|\s)` consumes one leading whitespace, which the callback replaces with a
// single space anyway, so behaviour is identical and the term stays group 1.
// The first alternatives step over a quoted word or frontmatter filter, so the dash in
// `f:"rm -rf"` stays part of its value (group 1 is then undefined).
const NEGATION_RE = new RegExp(
    `(?:^|\\s)(?:[Ff]ilter|[Ff]):"[^"]+"` +
    `|(?:^|\\s)${FRONTMATTER_FILTER_SRC}${TAG_CH}+:!?"[^"]+"` +
    `|(?:^|\\s)-(\\S+)`,
    'gu',
);

// Negation tokenization routes through the SAME shared pipeline BM25 query
// terms use (seekerTokenize, default derived:true, then processQueryTerm — see
// bm25.ts distinctQueryTerms, which follows the identical shape) instead of an
// ad-hoc fourth tokenizer. The old bare `text.toLowerCase().split(/[^\p{L}\p{N}_]+/u)`
// + a locally-duplicated stoplist had none of seekerTokenize's CJK dictionary
// segmentation or processQueryTerm's diacritic-fold/depluralize — so `-cat`
// never suppressed `cats` (no depluralize) and non-Latin negated terms didn't
// fold correctly (no CJK segmentation). Reusing the real pipeline fixes both
// and retires the duplicated stoplist (audit R2 #11). This is used
// symmetrically on BOTH sides of a negation: extracting the excluded token(s)
// from `-term` below, and scanning the candidate note's title+body in
// excludedNotePaths() — so as long as both calls route through the one
// function they can never drift from each other, and now also can't drift
// from what BM25 itself would consider a match.
function tokenizeForMatch(text: string): string[] {
    const out: string[] = [];
    for (const raw of seekerTokenize(text)) {
        const t = processQueryTerm(raw);
        if (t) out.push(t);
    }
    return out;
}

/**
 * The form `filter:` compares: the text's words in order (lowercase, accents folded,
 * plural = singular), space-separated with a space at both ends, so `includes` on two
 * of them is a whole-word, adjacent-words match. '' when the text has no word.
 * Unlike tokenizeForMatch it keeps stop-words (a hard filter must not ignore what was
 * typed) and leaves out derived tokens, which would break the adjacency.
 */
export function phraseForMatch(text: string): string {
    const words = seekerTokenize(text, { derived: false }).map(w => processQueryTerm(w) ?? w.toLowerCase());
    return words.length === 0 ? '' : ` ${words.join(' ')} `;
}

// The start that a word must have in the folded text to get the form `word`: all of it but
// an ending that depluralize (bm25.ts) can have changed. '' (always there) for CJK, which
// is never folded.
function precheckStem(word: string): string {
    if (hasCjk(word)) return '';
    return foldDiacritics(word).replace(/(?:is|y)$/, '');      // thesis <- theses, country <- countries
}

// Unlike foldDiacritics, this also folds a text that contains CJK.
function foldForPrecheck(text: string): string {
    return text.toLowerCase().normalize('NFD').replace(/\p{M}+/gu, '');
}

interface ParsedGroups {
    ckey?: string;   // comparison: [key>n]
    cop?: string;
    cval?: string;
    skey?: string;   // substring: [key:value]
    sval?: string;
    texp?: string;
    ipath?: string;
    dafter?: string;  // after:DATE
    dbefore?: string; // before:DATE
    oafter?: string;  // opened-after:DATE
    cafter?: string;  // created-after:DATE
    isval?: string;   // is:VALUE
    word?: string;    // filter:WORD / f:WORD
    fmkey?: string;   // frontmatter:KEY:VALUE / fm:KEY:!VALUE
    fmneg?: string;
    fmval?: string;
    ftype?: string;   // .md / .canvas (standalone word)
    folder?: string;  // standalone word ending in `/` (folder shorthand)
    thash?: string;
}

/**
 * Extract inline filter syntax from a raw query.
 *
 * Returns the cleaned (operator-stripped) semantic text and the structured
 * filters. When no operators are found, `filters` is null and `cleanedQuery`
 * is the trimmed original — byte-identical search behavior to a no-parser build.
 */
export function parseQuery(raw: string, ctx?: FilterContext): { cleanedQuery: string; filters: QueryFilters | null } {
    const tags: string[] = [];
    const frontmatter: Record<string, string> = {};
    const includePaths: string[] = [];
    const exclude: string[] = [];
    const requiredPhrases: string[] = [];
    const frontmatterPrefixes: FrontmatterPrefixFilter[] = [];
    const numeric: Array<{ key: string; op: '<' | '>' | '='; value: number }> = [];
    const numericMismatch: string[] = [];
    let dateAfter: string | null = null;
    let dateBefore: string | null = null;
    let openedAfter: string | null = null;
    let createdAfter: string | null = null;
    let folderNote = false;
    const fileTypes = new Set<string>();
    const folderTerms: string[] = [];

    // Type gate from the call site. No ctx ⇒ permissive (ad-hoc callers and the
    // vitest matcher tests): any key may compare. A provided ctx enforces the
    // design's gate: numericKeys decides comparison vs mismatch (D3).
    const numericKeys = ctx?.numericKeys;
    const isNumericKey = (k: string): boolean => numericKeys ? numericKeys.has(k) : true;
    const stripQuotes = (s: string): string =>
        s.length >= 2 && s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1) : s;
    // A relative after:/before: value (`7d`) binds as its resolved absolute date, so
    // the filter, the matcher and the logged query all carry one concrete date. It
    // needs a clock, which only ctx supplies: with no ctx it stays plain text.
    const dateValue = (raw: string): string => {
        const v = stripQuotes(raw).trim();
        return (ctx ? resolveRelativeDate(v, ctx.nowMs) : null) ?? v;
    };

    // Negation pass FIRST, so `-term` is consumed before the inline-filter
    // regex sees the residual text. A captured run that looks like a negated
    // operator (`-#x`, `-[k:v]`, `-path:…`, anything with `:`) is left in place
    // as plain text — v1 only handles bare-word exclusion (see header).
    // True once the negation pass strips a DEFERRED operator form (no exclude
    // token produced). It means the text was transformed even though no filter
    // was extracted, so the no-op early-return below must not resurrect the raw.
    let droppedDeferredNegation = false;
    const afterNegation = raw.replace(NEGATION_RE, (match: string, term: string | undefined): string => {
        if (term === undefined) return match; // a quoted filter value, read below
        // Negated operator/phrase forms (`-#tag`, `-[k:v]`, `-path:…`, anything
        // with `:`) are deferred. DROP them rather than leaving them as text —
        // otherwise the inline-filter regex below would re-parse the bare
        // `#tag`/`path:…` as a POSITIVE filter, silently inverting the intent.
        if (term.startsWith('#') || term.startsWith('[') || term.includes(':')) {
            droppedDeferredNegation = true;
            return ' ';
        }
        const toks = tokenizeForMatch(term);
        if (toks.length === 0) return match; // pure stop-word / punctuation → leave as text
        for (const t of toks) exclude.push(t);
        return ' ';
    });

    const stripped = afterNegation.replace(INLINE_FILTER_RE, (...args: unknown[]): string => {
        // With named groups, the final replace() argument is the groups object.
        const groups = args[args.length - 1] as ParsedGroups;
        const { ckey, cop, cval, skey, sval, texp, ipath, dafter, dbefore, oafter, cafter, isval, word, fmkey, fmneg, fmval, ftype, folder, thash } = groups;

        // Comparison `[key>n]` — operator present, colon optional. Routes by the
        // key's DECLARED type (key case preserved for property lookup):
        if (ckey !== undefined && cop !== undefined && cval !== undefined) {
            const op = cop as '<' | '>' | '=';
            if (isNumericKey(ckey)) {
                const value = parseNum(cval);
                // A finite value is a real numeric filter; a non-number on a Number
                // key (`[price>abc]`) can't be honored → mismatch (0 results, D3).
                if (value !== null) numeric.push({ key: ckey, op, value });
                else numericMismatch.push(ckey);
            } else {
                // Operator on a non-Number property: unsatisfiable, never substring
                // (D3 — substring would be plausibly-but-silently wrong).
                numericMismatch.push(ckey);
            }
            return ' ';
        }
        // Substring `[key:value]` — preserve key case so camelCase fields like
        // `pageType` resolve correctly against the metadata index.
        if (skey !== undefined && sval !== undefined) {
            frontmatter[skey] = sval.trim();
            return ' ';
        }
        if (texp !== undefined) { tags.push(texp.replace(/^#/, '')); return ' '; }
        if (ipath !== undefined) {
            includePaths.push(stripQuotes(ipath));
            return ' ';
        }
        // after:/before: bind only when the value parses as a date — validated
        // with the SAME function the compiled matcher will use, so bind and bound
        // can't drift. An unparseable value (`after:yesterday`) previously bound
        // anyway: the token was stripped from the text AND compiled to a null
        // bound — the filter silently vanished from BOTH channels. Verbatim
        // fallthrough keeps it searchable text instead. (The pill UI already
        // declines these at commit — this closes the raw-string inlets: CLI,
        // pasted text.)
        if (dafter !== undefined) {
            const v = dateValue(dafter);
            if (parseDateMs(v) === null) return args[0] as string;
            dateAfter = v;
            return ' ';
        }
        // opened-after: validates and binds exactly like after: (same dateValue +
        // parseDateMs), so the two value grammars cannot drift.
        if (oafter !== undefined) {
            const v = dateValue(oafter);
            if (parseDateMs(v) === null) return args[0] as string;
            openedAfter = v;
            return ' ';
        }
        if (cafter !== undefined) {
            const v = dateValue(cafter);
            if (parseDateMs(v) === null) return args[0] as string;
            createdAfter = v;
            return ' ';
        }
        if (dbefore !== undefined) {
            const v = dateValue(dbefore);
            if (endBoundMs(v) === null) return args[0] as string;
            dateBefore = v;
            return ' ';
        }
        // is: binds only a known keyword value; an unknown one stays text, the
        // same verbatim fallthrough as an unparseable date.
        if (isval !== undefined) {
            if (isval.toLowerCase() !== IS_FOLDER_NOTE) return args[0] as string;
            folderNote = true;
            return ' ';
        }
        // Punctuation alone has no word to require, so it stays text.
        if (word !== undefined) {
            const phrase = phraseForMatch(word);
            if (phrase === '') return args[0] as string;
            requiredPhrases.push(phrase);
            return ' ';
        }
        // Wikilink brackets alone would match every value, so they stay text.
        if (fmkey !== undefined && fmval !== undefined) {
            const prefix = normalizePropValue(stripQuotes(fmval));
            if (prefix === '') return args[0] as string;
            frontmatterPrefixes.push({ key: fmkey, prefix, negated: fmneg === '!' });
            return ' ';
        }
        // A standalone `.ext` word binds only a known file type; any other
        // extension stays text, the same fallthrough as an unknown is: value.
        if (ftype !== undefined) {
            const ext = ftype.toLowerCase();
            if (!FILE_TYPE_FILTER_EXTENSIONS.includes(ext)) return args[0] as string;
            fileTypes.add(ext);
            return ' ';
        }
        // A standalone word ending in `/` is a folder shorthand filter; alias
        // expansion runs after the pass so chains resolve against ctx.folderAliases.
        if (folder !== undefined) { folderTerms.push(folder); return ' '; }
        if (thash !== undefined) { tags.push(thash); return ' '; }
        return args[0] as string; // unreachable: some alternative always matched
    });

    const cleanedQuery = stripped.replace(/\s+/g, ' ').trim();
    const includeFolders = expandFolderTerms(folderTerms, ctx?.folderAliases);

    const nothingExtracted =
        tags.length === 0 &&
        Object.keys(frontmatter).length === 0 &&
        includePaths.length === 0 &&
        includeFolders.length === 0 &&
        exclude.length === 0 && requiredPhrases.length === 0 && frontmatterPrefixes.length === 0 &&
        numeric.length === 0 && numericMismatch.length === 0 &&
        dateAfter === null && dateBefore === null && openedAfter === null && createdAfter === null &&
        !folderNote && fileTypes.size === 0;

    if (nothingExtracted) {
        // No filters. Preserve the raw text byte-for-byte (no-parser-identical)
        // UNLESS the negation pass dropped a deferred `-operator` — then return
        // the cleaned residual so the dropped token doesn't leak back as text.
        return { cleanedQuery: droppedDeferredNegation ? cleanedQuery : raw.trim(), filters: null };
    }

    const filters: QueryFilters = {
        tags: tags.length ? tags : null,
        tagsMatchAll: false, // reserved; always OR in v1
        frontmatter: Object.keys(frontmatter).length ? frontmatter : null,
        includePaths: includePaths.length ? includePaths : null,
        includeFolders: includeFolders.length ? includeFolders : null,
        numeric: numeric.length ? numeric : null,
        dateAfter,
        dateBefore,
        openedAfter,
        createdAfter,
        folderNote,
        fileTypes: fileTypes.size ? [...fileTypes] : null,
        numericTypeMismatch: numericMismatch.length ? numericMismatch : null,
        exclude: exclude.length ? exclude : null,
        requiredPhrases: requiredPhrases.length ? requiredPhrases : null,
        frontmatterPrefixes: frontmatterPrefixes.length ? frontmatterPrefixes : null,
    };
    return { cleanedQuery, filters };
}

// A date filter at the end of the query whose date has no value yet, or only its first digits.
const TRAILING_DATE_START_RE = /(?:^|\s)(?:opened-|created-)?(?:after|before):"?[\d-]*$/;
// Any other filter at the end of the query that has no value yet.
const TRAILING_EMPTY_FILTER_RE = /(?:^|\s)(?:(?:tag|path|is|[Ff]ilter|[Ff]):"?|#)$/;
// A quoted value or a property filter at the end of the query that is not closed yet.
const TRAILING_OPEN_QUOTE_RE = /(?:^|\s)(?:path|[Ff]ilter|[Ff]):"[^"]*$/;
const TRAILING_OPEN_PROPERTY_RE = new RegExp(`(?:^|\\s)\\[${TAG_CH}+\\s*[:<>=][^\\]]*$`, 'u');
// `frontmatter:` at the end of the query still without a full `key:value`, or with an open quote.
const TRAILING_FRONTMATTER_START_RE = new RegExp(`(?:^|\\s)${FRONTMATTER_FILTER_SRC}(?:${TAG_CH}+(?::!?(?:"[^"]*)?)?)?$`, 'u');
// A quoted value that is closed: its quotes cannot open another one.
const CLOSED_QUOTED_VALUE_RE = new RegExp(`(?:^|\\s)(?:(?:path|[Ff]ilter|[Ff]):|${FRONTMATTER_FILTER_SRC}${TAG_CH}+:!?)"[^"]*"`, 'gu');

export type UnfinishedFilter = 'date' | 'other';

/**
 * The kind of the last filter while the user is still typing it (`created-after:`,
 * `filter:`, `path:"My Fo`), else null. parseQuery reads such a filter as plain text,
 * which nobody means to search for. A finished value that binds nothing
 * (`after:yesterday`, `is:banana`) stays searchable text.
 */
export function unfinishedFilterAtEnd(query: string, ctx: FilterContext): UnfinishedFilter | null {
    const typed = query.trimEnd();
    // Not a count of all quotes: a stray one (`5" pipe`) must not hide the open one.
    if (TRAILING_OPEN_QUOTE_RE.test(typed.replace(CLOSED_QUOTED_VALUE_RE, ' '))) return 'other';
    // The parsed text: in `f:"the day before:"` the ending is part of a complete filter.
    const text = parseQuery(typed, ctx).cleanedQuery;
    if (TRAILING_DATE_START_RE.test(typed) && TRAILING_DATE_START_RE.test(text)) return 'date';
    const isUnfinished = [TRAILING_EMPTY_FILTER_RE, TRAILING_OPEN_PROPERTY_RE, TRAILING_FRONTMATTER_START_RE].some(re => re.test(typed) && re.test(text));
    return isUnfinished ? 'other' : null;
}

// Prefills of the "Search: opened today" / "Search: opened in last 7 days"
// commands (main.ts), like folderScopeQuery's `path:`: the modal activates the
// token as a pill (queryDraftFromString in query-field.ts). Relative spans, so
// each search resolves them against its own clock: `0d` = today (local
// midnight), `7d` = today plus the 7 days before it. The trailing space is
// harmless and keeps the string a valid prefill where shown as raw text.
export const OPENED_TODAY_QUERY = 'opened-after:0d ';
export const OPENED_LAST_7_DAYS_QUERY = 'opened-after:7d ';

/**
 * Query prefix that scopes a search to `folderPath` and everything below it —
 * the "Search in current folder" command's prefill. Emits the same
 * `path:"<folder>/*"` form the folder autosuggest does (suggest.ts), always
 * quoted so folder names with spaces parse; the modal activates it as a pill
 * (queryDraftFromString in query-field.ts) so the user types words straight
 * after it. The vault root (`''`/`'/'`) returns `''`: the whole vault IS "this
 * folder and below", so no filter is needed.
 *
 * Known ceiling (shared by every `path:` filter, not specific to this helper):
 * compileMatcher's `*\/pattern` suffix fallback means `path:"Projects/*"` also
 * matches `Archive/Projects/x.md`. Also shared: parseQuery's negation pass runs
 * before quotes are honored, so a folder with a space-then-dash segment
 * (`My -Draft`) splits into a broken path plus an exclusion. A folder name
 * containing `"` can't be quoted, but Obsidian disallows that character in names.
 * Upgrade path: root-anchored path matching, quote-aware negation.
 */
export function folderScopeQuery(folderPath: string): string {
    const folder = folderPath.replace(/\/+$/, '');
    return folder === '' ? '' : `path:"${folder}/*" `;
}

// fnmatch-equivalent glob → anchored, case-insensitive RegExp. `*` matches any
// run (including `/`, matching Python fnmatch); `?` matches one char. All other
// regex metacharacters are escaped. Case-insensitive to mirror macOS fnmatch.
function globToRegExp(glob: string): RegExp {
    let pattern = '';
    for (const ch of glob) {
        if (ch === '*') pattern += '.*';
        else if (ch === '?') pattern += '.';
        else pattern += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
    return new RegExp(`^${pattern}$`, 'i');
}

// Normalize a frontmatter value for Obsidian-style property matching: this is
// the BIND-form surface (toBindForm) — lowercase, with `[[`, `]]`, and the
// alias `|` all flattened to spaces so the link TARGET, its PATH, and its
// ALIAS all stay substring-matchable (a stored `[[Los Angeles]]` matches a
// typed `Los Angeles`; `[[.../Places/Zurich]]` matches both `Places` and
// `Zurich`). Mirrors how Obsidian's native property search sees through
// wikilink syntax. Distinct from the DISPLAY-form used for indexing — see
// [[Seek Index Processing Audit]] / prop-normalize.ts.
function normalizePropValue(s: string): string {
    return toBindForm(s);
}

// Case-insensitive property lookup with an exact-case fast path. Property maps
// are small (a handful of keys), so the fallback scan is cheap and only runs on
// queries that carry property filters at all.
function lookupProp(
    props: Record<string, string | string[]> | undefined,
    key: string,
): string | string[] | undefined {
    if (!props) return undefined;
    // Own keys only: a query for `constructor` must not read Object.prototype.
    if (Object.prototype.hasOwnProperty.call(props, key)) return props[key];
    const lk = key.toLowerCase();
    for (const k of Object.keys(props)) {
        if (k.toLowerCase() === lk) return props[k];
    }
    return undefined;
}

// The values `frontmatter:key:` reads. Tags and aliases are indexed in fields of their own
// (tags together with the note's inline #tags), not among the properties.
function frontmatterValues(meta: ChunkMeta['metadata'], key: string): string[] {
    const lk = key.toLowerCase();
    if (lk === 'tags') return (meta.tags ?? []).map(t => t.replace(/^#/, ''));
    if (lk === 'aliases' || lk === 'alias') return meta.aliases ?? [];
    const value = lookupProp(meta.properties, key);
    return value === undefined ? [] : Array.isArray(value) ? value : [value];
}

const ALIASED_WIKILINK_RE = /\[\[[^\]|]*\|([^\]]*)\]\]/g;

// A link can be typed by its path, its note name or its alias (the text Obsidian shows).
function valueStartsWith(value: string, prefix: string): boolean {
    return [normalizePropValue(value), toDisplayForm(value), value.replace(ALIASED_WIKILINK_RE, '$1')]
        .some(form => form.toLowerCase().startsWith(prefix));
}

// The time `opened-after:` judges a note by: the later of its last-opened time
// and (when the ctx supplies modifiedMs) its modified time; undefined when it has
// neither. ONE rule shared by the matcher and the filter-only browse order
// (search.ts), so what passes and how it sorts can't drift.
export function openedAfterActivityMs(ctx: FilterContext | undefined, path: string): number | undefined {
    const opened = ctx?.lastOpenedMs?.(path);
    const modified = ctx?.modifiedMs?.(path);
    if (opened === undefined) return modified;
    if (modified === undefined) return opened;
    return Math.max(opened, modified);
}

// Which filters the file's path and its open/modified times decide, without the index.
// A Record over every key, so a new filter must state its answer here.
const DECIDED_WITHOUT_INDEX: Record<keyof QueryFilters, boolean> = {
    includePaths: true,
    includeFolders: true,
    folderNote: true,
    fileTypes: true,
    openedAfter: true,
    tags: false,
    tagsMatchAll: false,
    frontmatter: false,
    numeric: false,
    numericTypeMismatch: false,
    dateAfter: false,
    dateBefore: false,
    createdAfter: false, // the created property lives in the index
    exclude: false,
    requiredPhrases: false,
    frontmatterPrefixes: false,
};

/** True when judging the filters needs the notes' text, which the resident frame lacks. */
export function filtersNeedNoteText(f: QueryFilters): boolean {
    return (f.exclude?.length ?? 0) > 0 || (f.requiredPhrases?.length ?? 0) > 0;
}

/** True when compileMatcher(f) reads nothing of a chunk but its `note_path`, so it can
 *  also judge a file that is not indexed yet. */
export function filtersNeedNoIndex(f: QueryFilters): boolean {
    return (Object.keys(DECIDED_WITHOUT_INDEX) as Array<keyof QueryFilters>)
        .every(key => DECIDED_WITHOUT_INDEX[key] || !f[key]);
}

/**
 * Compile a QueryFilters into a fast per-chunk predicate. Globs, lowercased
 * filter tags, numeric clauses, and parsed date bounds are computed ONCE here;
 * the returned closure is the hot path applied across every chunk to build the
 * match-mask. Ported from _apply_chunk_filters (search.py:565-657); frontmatter
 * matching diverges from the port toward Obsidian semantics. `ctx.dateField`
 * resolves which per-chunk date the date filter reads (defaults to `created`).
 */
export function compileMatcher(f: QueryFilters, ctx?: FilterContext): (chunk: ChunkMeta) => boolean {
    // D3: a comparison on a non-Number key makes the whole query unsatisfiable —
    // every chunk is rejected, never substring-matched. Short-circuit the closure.
    if (f.numericTypeMismatch && f.numericTypeMismatch.length > 0) return () => false;

    // Each include pattern matches the full path OR a `*/pattern` suffix, and
    // any one pattern matching is enough (OR across patterns).
    const pathRes = (f.includePaths ?? []).flatMap(p => [globToRegExp(p), globToRegExp(`*/${p}`)]);
    // Folder shorthand terms, normalized and lowercased once (hot-path check).
    const folderRuns = compileFolderSegments(f.includeFolders ?? []);
    const filterTags = (f.tags ?? []).map(t => t.replace(/^#/, '').toLowerCase());
    // Obsidian-style property matching, precompiled once per query: substring +
    // case-insensitive + wikilink-aware by DEFAULT; a double-quoted value
    // (`[key:"v"]`) forces a whole-value exact match. The quote check runs on the
    // raw value before normalization so the literal `"` delimiters are visible.
    const fmMatchers = (f.frontmatter ? Object.entries(f.frontmatter) : []).map(([k, v]) => {
        const raw = String(v).trim();
        const exact = raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"');
        return { key: k, expected: normalizePropValue(exact ? raw.slice(1, -1) : raw), exact };
    });
    // A tag may be typed with its `#`.
    const prefixClauses = (f.frontmatterPrefixes ?? []).map(c =>
        c.key.toLowerCase() === 'tags' ? { ...c, prefix: c.prefix.replace(/^#/, '') } : c);
    const numericClauses = f.numeric ?? [];
    // Date bounds: `after:D` lower bound = start-of-period(D) (parseDateMs already
    // floors a bare year/month/day to its start); `before:D` upper bound is the
    // first instant AFTER D's whole period, so it's exclusive at the top → both
    // bounds day-INCLUSIVE. The date field is the user's Recency selection.
    const afterMs = f.dateAfter ? parseDateMs(f.dateAfter) : null;
    const beforeBoundMs = f.dateBefore ? endBoundMs(f.dateBefore) : null;
    const dateField = ctx?.dateField ?? DEFAULT_DATE_FIELD;
    // Same lower-bound semantics as afterMs, against the note's last-opened time.
    const openedAfterMs = f.openedAfter ? parseDateMs(f.openedAfter) : null;
    const createdAfterMs = f.createdAfter ? parseDateMs(f.createdAfter) : null;

    const tagMatches = (chunkTags: string[], ft: string): boolean =>
        chunkTags.some(ct => ct === ft || ct.startsWith(ft + '/'));

    return (chunk: ChunkMeta): boolean => {
        const meta = chunk.metadata;
        const notePath = chunk.note_path ?? '';

        if (f.folderNote && !isFolderNotePath(notePath)) return false;
        if (f.fileTypes && !f.fileTypes.includes(fileExtension(notePath))) return false;
        // Folder shorthand filters (OR across expanded folder paths, any depth).
        if (folderRuns.length > 0
            && !isNoteUnderFolderSegments(notePath, folderRuns)) return false;

        // Path inclusion (glob).
        if (pathRes.length > 0 && !pathRes.some(re => re.test(notePath))) return false;

        // Tag filtering (hierarchical: "meetings" matches "meetings/1x1").
        if (filterTags.length > 0) {
            const chunkTags = (meta.tags ?? []).map(t => t.replace(/^#/, '').toLowerCase());
            if (f.tagsMatchAll) {
                if (!filterTags.every(ft => tagMatches(chunkTags, ft))) return false;
            } else {
                if (!filterTags.some(ft => tagMatches(chunkTags, ft))) return false;
            }
        }

        // Frontmatter (Obsidian-style: substring + wikilink-aware by default,
        // `"quoted"` = whole-value exact). Missing key → reject. Key resolution
        // is case-INSENSITIVE (exact case fast-path first): Obsidian property
        // names are display labels ('pageType'), and a hand-typed `[pagetype:…]`
        // used to reject every chunk with zero signal. List-valued properties
        // match if ANY element matches (Obsidian's own list-property semantics).
        for (const { key, expected, exact } of fmMatchers) {
            const actual = lookupProp(meta.properties, key);
            if (actual === undefined) return false;
            const values = Array.isArray(actual) ? actual : [actual];
            const hit = values.some(v => {
                const actNorm = normalizePropValue(v);
                return exact ? actNorm === expected : actNorm.includes(expected);
            });
            if (!hit) return false;
        }

        for (const { key, prefix, negated } of prefixClauses) {
            if (frontmatterValues(meta, key).some(v => valueStartsWith(v, prefix)) === negated) return false;
        }

        // Numeric comparison (value-inclusive). Missing key / non-numeric value →
        // reject (consistent with "missing field → reject"; robust to bad data).
        // Case-insensitive key resolution as above; a list value satisfies the
        // clause if ANY element does.
        for (const { key, op, value } of numericClauses) {
            const actual = lookupProp(meta.properties, key);
            const values = Array.isArray(actual) ? actual : [actual];
            const hit = values.some(v => {
                const n = parseNum(v);
                if (n === null) return false;
                return op === '>' ? n >= value : op === '<' ? n <= value : n === value;
            });
            if (!hit) return false;
        }

        // Date filtering (day-inclusive). Missing/unparseable date → reject.
        if (afterMs !== null || beforeBoundMs !== null) {
            const dt = filterDate(meta, dateField);
            if (dt === null) return false;
            if (afterMs !== null && dt < afterMs) return false;
            if (beforeBoundMs !== null && dt >= beforeBoundMs) return false;
        }

        // Creation-date filtering (see createdDateMs). No creation date → reject.
        if (createdAfterMs !== null) {
            const created = createdDateMs(chunk, dateField.createdProp, ctx);
            if (created === null || created < createdAfterMs) return false;
        }

        // Last-opened filtering (see openedAfterActivityMs). No activity → reject.
        if (openedAfterMs !== null) {
            const activity = openedAfterActivityMs(ctx, notePath);
            if (activity === undefined || activity < openedAfterMs) return false;
        }

        return true;
    };
}

/** Convenience single-shot matcher (compiles per call) — for tests/ad-hoc use.
 *  In the search hot path use compileMatcher() once and reuse the closure. */
export function matchesFilters(chunk: ChunkMeta, f: QueryFilters, ctx?: FilterContext): boolean {
    return compileMatcher(f, ctx)(chunk);
}

/**
 * The words of each chunk, in the two forms the note-text filters compare. Tokenizing is
 * ~100x slower than a substring check, so each form is made once: pass the same instance
 * to later calls to reuse them.
 */
export class ChunkWordForms {
    private readonly phrases = new WeakMap<ChunkMeta, string>();
    private readonly tokens = new WeakMap<ChunkMeta, string>();

    // phraseForMatch of title + body + link_terms (the link targets cleaned out of the body).
    // `mayMatch` is a fast check on the folded text; when it says no, the form is not made: null.
    phraseForm(c: ChunkMeta, body: string | undefined, mayMatch: (folded: string) => boolean): string | null {
        return this.form(this.phrases, c, body, () => {
            const raw = `${c.title ?? ''}\n${body ?? ''}\n${c.link_terms ?? ''}`;
            return mayMatch(foldForPrecheck(raw)) ? phraseForMatch(raw) : null;
        });
    }

    // The distinct tokenizeForMatch tokens of title + body, each between spaces.
    // No substring check first: a token can be joined from parts (gpt-4 -> gpt4).
    tokenForm(c: ChunkMeta, body: string | undefined): string {
        return this.form(this.tokens, c, body, () =>
            ` ${[...new Set(tokenizeForMatch(`${c.title ?? ''}\n${body ?? ''}`))].join(' ')} `);
    }

    private form<Form extends string | null>(known: WeakMap<ChunkMeta, string>, c: ChunkMeta, body: string | undefined, make: () => Form): Form | string {
        const found = known.get(c);
        if (found !== undefined) return found;
        const form = make();
        // Without its body the form is incomplete.
        if (form !== null && body !== undefined) known.set(c, form);
        return form;
    }
}

/**
 * Resolve `-term` negation to the set of note paths to drop. Obsidian's `-`
 * excludes the whole FILE when a term appears in it, so this works note-level:
 * one scan over every chunk, and the moment any chunk of a note contains any
 * excluded token, that note's path is excluded (and its other chunks short-
 * circuit). Matching is on Seek's own token notion (tokenizeForMatch — lowercase
 * + stoplist), against the chunk's title + body (the text a reader sees), so
 * `-cat` drops notes with the word `cat`, never ones that merely contain
 * "category". `excludeTokens` are the already-normalized tokens from parseQuery.
 *
 * Body text is supplied via `getBody(chunkId)` (v8 frame-lite: the frame is
 * metadata-only). The caller fetches the corpus bodies — paid ONLY on negation
 * queries; the per-note short-circuit keeps multi-chunk notes cheap. Called from
 * search() to fold the result into the same selection mask the inline filters build.
 */
export function excludedNotePaths(
    chunks: ChunkMeta[],
    excludeTokens: string[],
    getBody: (chunkId: string) => string | undefined,
    wordForms = new ChunkWordForms(),
): Set<string> {
    const excluded = new Set<string>();
    if (excludeTokens.length === 0) return excluded;
    const terms = excludeTokens.map(t => ` ${t} `);
    for (const c of chunks) {
        const path = c.note_path ?? '';
        if (excluded.has(path)) continue; // a sibling chunk already excluded this note
        const tokens = wordForms.tokenForm(c, getBody(c.chunk_id));
        if (terms.some(t => tokens.includes(t))) excluded.add(path);
    }
    return excluded;
}

/**
 * Resolve `filter:word` to the notes that pass: those whose chunks (title + body +
 * link_terms: the link targets cleaned out of the body) together contain every phrase.
 * `phrases` come from parseQuery (phraseForMatch form); `getBody` as in excludedNotePaths.
 */
export function notePathsWithAllPhrases(
    chunks: ChunkMeta[],
    phrases: string[],
    getBody: (chunkId: string) => string | undefined,
    wordForms = new ChunkWordForms(),
): Set<string> {
    const stemsOf = new Map(phrases.map(p => [p, p.trim().split(' ').map(precheckStem)]));
    const missingByPath = new Map<string, string[]>();
    for (const c of chunks) {
        const path = c.note_path ?? '';
        const missing = missingByPath.get(path) ?? phrases;
        if (missing.length === 0) continue; // sibling chunks already have them all
        const text = wordForms.phraseForm(c, getBody(c.chunk_id),
            folded => missing.some(p => stemsOf.get(p)?.every(stem => folded.includes(stem)))) ?? '';
        missingByPath.set(path, missing.filter(p => !text.includes(p)));
    }
    return new Set([...missingByPath].filter(([, missing]) => missing.length === 0).map(([path]) => path));
}
