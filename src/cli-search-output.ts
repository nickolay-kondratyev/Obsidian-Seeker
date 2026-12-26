// Output of the `seeker:search` CLI handler (main.ts registerCliHandler): the
// readable text list (default) and the `format=json` machine shape. Pure and
// Obsidian-free so the contract is unit-tested.
//
// Direct-match rows (ScoredChunk.directMatch) are ranked by their rule, not a
// score: text shows a dash in the score column plus the "Direct match · …"
// label line; JSON adds `directMatch: { property, value }`. Mentions from a
// simple search (ScoredChunk.mention) are also unscored: text shows the dash plus
// "Mentions …"; JSON adds `mention: "<id>"`. Their JSON `score` is NOT a
// relevance read (0 when nothing scored them): consumers MUST NOT sort or filter
// rows that carry `directMatch`, `mention` or `fileNameMatch` by `score`.
// `fileNameMatch: true` marks a file whose name or path is exactly the query, pinned first.

// `notice` (text: last line; JSON: `notice`, absent when there is none) says why the
// results can be incomplete.

import type { ScoredChunk } from './types';
import { directMatchLabel, mentionLabel } from './direct-match';
import { FILE_NAME_MATCH_LABEL } from './file-name-match';

const SCORE_DECIMALS = 3;
// Width of a formatted score ("0.000"), so a direct-match dash keeps the columns.
const SCORE_COL_WIDTH = (0).toFixed(SCORE_DECIMALS).length;
const RANK_COL_WIDTH = 2;
const COL_GAP = '  ';
// Continuation lines (label, excerpt) align under the path column.
const INDENT = ' '.repeat(RANK_COL_WIDTH + COL_GAP.length + SCORE_COL_WIDTH + COL_GAP.length);
const EXCERPT_MAX_CHARS = 160;

export function cliSearchJson(results: readonly ScoredChunk[], query: string, notice?: string): string {
    const mapped = results.map(r => {
        const base: Record<string, unknown> = {
            path: r.note_path,
            // displayTitle carries the "(part N)" marker for split chunks (absent
            // otherwise); title itself is the clean, embedded/indexed form.
            title: r.displayTitle ?? r.title,
            score: r.score,
            excerpt: r.snippet ?? '',
        };
        if (r.directMatch) base.directMatch = { property: r.directMatch.field, value: r.directMatch.value };
        if (r.fileNameMatch) base.fileNameMatch = true;
        if (r.mention) base.mention = r.mention;
        return base;
    });
    return JSON.stringify({ results: mapped, query, count: mapped.length, notice });
}

// Minified single-line JSON wraps into an unreadable wall in a terminal. The
// readable form emits real newlines — one record per block: "rank  score  path",
// with the continuation lines indented to align beneath the path.
export function cliSearchText(results: readonly ScoredChunk[], query: string, notice?: string): string {
    const ending = notice ? `\n\n${notice}` : '';
    if (results.length === 0) return `Seeker · "${query}" · no results${ending}`;
    const lines: string[] = [
        `Seeker · "${query}" · ${results.length} result${results.length === 1 ? '' : 's'}`,
        '',
    ];
    results.forEach((r, i) => {
        const scoreCol = r.directMatch || r.mention || r.fileNameMatch
            ? '-'.padStart(Math.ceil(SCORE_COL_WIDTH / 2)).padEnd(SCORE_COL_WIDTH)
            : r.score.toFixed(SCORE_DECIMALS);
        lines.push(`${String(i + 1).padStart(RANK_COL_WIDTH, ' ')}${COL_GAP}${scoreCol}${COL_GAP}${r.note_path}`);
        if (r.directMatch) lines.push(`${INDENT}${directMatchLabel(r.directMatch)}`);
        else if (r.fileNameMatch) lines.push(`${INDENT}${FILE_NAME_MATCH_LABEL}`);
        else if (r.mention) lines.push(`${INDENT}${mentionLabel(r.mention)}`);
        const excerpt = (r.snippet ?? '').replace(/\s+/g, ' ').trim();
        if (excerpt) lines.push(`${INDENT}${excerpt.length > EXCERPT_MAX_CHARS ? excerpt.slice(0, EXCERPT_MAX_CHARS - 1) + '…' : excerpt}`);
        lines.push('');
    });
    return lines.join('\n').replace(/\n+$/, '') + ending;
}
