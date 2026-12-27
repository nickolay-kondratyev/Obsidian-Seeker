import { describe, it, expect } from 'vitest';
import { endsInUnfinishedDateFilter } from './query-parser';

const CTX = { nowMs: new Date(2026, 10, 27, 12).getTime() } as Parameters<typeof endsInUnfinishedDateFilter>[1];

describe('GIVEN a query that ends like a date filter', () => {
    it.each([
        ['#project created-after:', true],
        ['before:"', true],
        ['created-after:2026-11-26', false],
        ['f:"the day before:"', false],
        ['#project filter:"see after:"', false],
    ])('WHEN it is %s THEN unfinished = %s', (query, unfinished) => {
        expect(endsInUnfinishedDateFilter(query, CTX)).toBe(unfinished);
    });
});
