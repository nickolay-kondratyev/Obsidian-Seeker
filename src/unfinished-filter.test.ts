import { describe, it, expect } from 'vitest';
import { unfinishedFilterAtEnd } from './query-parser';

const CTX = { nowMs: new Date(2026, 10, 27, 12).getTime() } as Parameters<typeof unfinishedFilterAtEnd>[1];

describe('GIVEN a query that ends like a filter', () => {
    it.each([
        ['#project created-after:', 'date'],
        ['before:"', 'date'],
        ['roadmap filter:', 'other'],
        ['f:"two wor', 'other'],
        ['filter:"', 'other'],
        ['path:"My Folder/', 'other'],
        ['is:', 'other'],
        ['#', 'other'],
        ['[status:dr', 'other'],
        ['5" pipe filter:"two wo', 'other'],
        ['fm:', 'other'],
        ['roadmap frontmatter:sta', 'other'],
        ['fm:status:', 'other'],
        ['fm:status:!', 'other'],
        ['fm:status:!"in pro', 'other'],
        ['fm:status:o', null],
        ['fm:status:!closed', null],
        ['fm:status:"in progress"', null],
        ['fm:status:"in progress" budget', null],
        ['fm:title:"see path:"', null],
        ['see [Figure 2: the pipeline', null],
        ['created-after:2026-11-26', null],
        ['after:yesterday', null],
        ['is:banana', null],
        ['filter:budget', null],
        ['f:"two words"', null],
        ['f:"the day before:"', null],
        ['#project filter:"see filter:"', null],
        ['learn C#', null],
        ['[status:draft]', null],
        ['[[note: a', null],
        ['montag:', null],
    ])('WHEN it is %s THEN the unfinished filter is %s', (query, unfinished) => {
        expect(unfinishedFilterAtEnd(query, CTX)).toBe(unfinished);
    });
});
