import { describe, it, expect } from 'vitest';
import { MultiFieldBM25 } from './bm25';
import { textMentionsValue } from './direct-match';
import { termsRequiredByMention } from './mention-prefilter';
import type { ChunkMeta } from './types';

const chunk = (id: string): ChunkMeta => ({
    chunk_id: id, note_path: `${id}.md`, title: id, heading_path: [], start_line: 0,
    metadata: { tags: [], aliases: [], properties: {} },
} as unknown as ChunkMeta);

describe('GIVEN an id', () => {
    it.each([
        ['tid_724_e', ['724']],
        ['nid_wzsj2saw_e', ['wzsj2saw']],
        ['a-the-1-b', ['1']],        // a stopword is not indexed
        ['ABC-123', null],           // no inner fragment
        ['plain', null],
        ['tid_the_e', null],
        ['tid_東京_e', null],
        ["x_o's_e", null],
    ])('WHEN %s is judged THEN the required terms are %j', (value, terms) => {
        expect(termsRequiredByMention(value)).toEqual(terms);
    });
});

describe('GIVEN bodies that mention an id in different surroundings', () => {
    const value = 'tid_724_e';
    it.each([
        'see tid_724_e now', '`tid_724_e`', '$tid_724_e^', '[[tid_724_e]]', "tid_724_e's plan", 'x-tid_724_e-y',
        'a/tid_724_e.md', '東京tid_724_e', '✅tid_724_e✅', 'https://x.io/?id=tid_724_e&b=1', '**tid_724_e**',
    ])('WHEN the body is %j THEN the index never rules out a real mention', body => {
        const index = new MultiFieldBM25().fit([chunk('c')], new Map([['c', body]]));
        const mayHold = index.contentTermFilter(termsRequiredByMention(value)!);
        expect(mayHold('c') || !textMentionsValue(body, value)).toBe(true);
    });
});

describe('GIVEN an index of two chunks', () => {
    const index = new MultiFieldBM25().fit([chunk('yes'), chunk('no')], new Map([['yes', 'tid_724_e'], ['no', 'tid_725_e']]));

    it('WHEN filtering by a term THEN a chunk without it is ruled out', () => {
        expect(['yes', 'no'].map(index.contentTermFilter(['724']))).toEqual([true, false]);
    });

    it('WHEN a chunk is missing from the index THEN it is not ruled out', () => {
        expect(index.contentTermFilter(['724'])('unindexed')).toBe(true);
    });
});
