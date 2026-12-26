import { describe, it, expect } from 'vitest';
import type { ScoredChunk } from './types';
import { cliSearchJson, cliSearchText } from './cli-search-output';

// Only the fields the CLI output reads; the rest of ScoredChunk is irrelevant here.
function result(note_path: string, score: number, extra: Partial<ScoredChunk> = {}): ScoredChunk {
    return { note_path, title: note_path, score, snippet: `about ${note_path}`, ...extra } as ScoredChunk;
}

const PINNED = result('Ticket.md', 0, { directMatch: { field: 'id', value: 'tid_abc_e' } });
const MENTION = result('Mention.md', 0, { mention: 'tid_abc_e' });
const RANKED = result('Other.md', 0.4321);

describe('cliSearchText', () => {
    const lines = cliSearchText([PINNED, RANKED], 'tid_abc_e').split('\n');

    it('GIVEN a direct-match row THEN its score column is a dash, not 0.000', () => {
        expect(lines[2]).toBe(' 1    -    Ticket.md');
    });

    it('GIVEN a direct-match row THEN a label line under the path says why', () => {
        expect(lines[3]).toBe('           Direct match · id = tid_abc_e');
    });

    it('GIVEN a ranked row THEN its score column shows the score', () => {
        expect(lines.find(l => l.endsWith('Other.md'))).toBe(' 2  0.432  Other.md');
    });

    it('GIVEN a mention row THEN its score column is a dash and a label line names the id', () => {
        const mentionLines = cliSearchText([MENTION], 'tid_abc_e').split('\n');
        expect(mentionLines[2]).toBe(' 1    -    Mention.md');
        expect(mentionLines[3]).toBe('           Mentions tid_abc_e');
    });

    it('GIVEN a notice THEN it is the last line, also without results', () => {
        expect(cliSearchText([], 'x', 'Heads up')).toBe('Seeker · "x" · no results\n\nHeads up');
    });

    it('GIVEN no results THEN says so', () => {
        expect(cliSearchText([], 'x')).toBe('Seeker · "x" · no results');
    });
});

describe('cliSearchJson', () => {
    it('GIVEN a notice THEN it carries it; otherwise it has no such key', () => {
        expect(JSON.parse(cliSearchJson([], 'x', 'Heads up')).notice).toBe('Heads up');
        expect('notice' in JSON.parse(cliSearchJson([], 'x'))).toBe(false);
    });

    const rows = JSON.parse(cliSearchJson([PINNED, MENTION, RANKED], 'tid_abc_e')).results;

    it('GIVEN a direct-match row THEN it carries directMatch with the property and value', () => {
        expect(rows[0].directMatch).toEqual({ property: 'id', value: 'tid_abc_e' });
    });

    it('GIVEN a mention row THEN it carries the mentioned id and no directMatch', () => {
        expect(rows[1].mention).toBe('tid_abc_e');
        expect('directMatch' in rows[1]).toBe(false);
    });

    it('GIVEN a ranked row THEN it has no directMatch or mention key', () => {
        expect('directMatch' in rows[2]).toBe(false);
        expect('mention' in rows[2]).toBe(false);
    });
});
