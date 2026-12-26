import { describe, expect, it } from 'vitest';
import { TagList } from './tag-list';

describe('GIVEN typed tags', () => {
    it.each([
        ['#pinned, #pin', ['pinned', 'pin']],
        ['pinned pin', ['pinned', 'pin']],
        ['#pin,, #pin, ', ['pin']],
        ['#', []],
        ['', []],
    ])("THEN '%s' parses", (text, expected) => {
        expect(TagList.parse(text)).toEqual(expected);
    });

    it('THEN they format as #tags', () => {
        expect(TagList.format(['pinned', 'pin'])).toBe('#pinned, #pin');
    });
});
