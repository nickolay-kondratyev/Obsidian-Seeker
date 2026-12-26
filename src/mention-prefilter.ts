// Which BM25 content terms MUST a chunk body hold if it mentions an id
// (direct-match.ts textMentionsValue)? Lets simple search read only the bodies that
// can mention it. Pure and Obsidian-free.

import { processQueryTerm } from './bm25';
import { hasCjk, seekerTokenize } from './tokenize';

const APOSTROPHE_RE = /['’]/;

// The index terms every mentioning body holds, or null when none is certain (the
// caller must then read every body).
// Only the INNER fragments count (`tid_724_e` → `724`): the outer ones can be glued to
// a symbol the tokenizer keeps (`tid_724_e` in backticks indexes "`tid" and "e`"), while
// an inner one has the id's own delimiters on both sides. CJK is segmented by context
// and a possessive 's is stripped, so ids with either are not judged.
export function termsRequiredByMention(value: string): string[] | null {
    if (hasCjk(value) || APOSTROPHE_RE.test(value)) return null;
    const inner = seekerTokenize(value, { derived: false }).slice(1, -1);
    const terms = inner.map(processQueryTerm).filter((t): t is string => !!t);
    return terms.length > 0 ? [...new Set(terms)] : null;
}
