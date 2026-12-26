import { describe, it, expect } from 'vitest';
import { byLastOpenedThenModified, type RecentFile } from './recent-files';

const file = (path: string, modifiedMs: number, lastOpenedMs?: number): RecentFile => ({ path, modifiedMs, lastOpenedMs });
const ordered = (...files: RecentFile[]): string[] => files.sort(byLastOpenedThenModified).map(f => f.path);

describe('byLastOpenedThenModified', () => {
    it.each([
        ['opened files are newest open first, whatever their edits', [file('old', 900, 10), file('new', 1, 20)], ['new', 'old']],
        ['a file never opened comes after every opened one', [file('edited', 900), file('opened', 1, 1)], ['opened', 'edited']],
        ['files never opened are newest edit first', [file('a', 1), file('b', 2)], ['b', 'a']],
        ['equal times are ordered by path', [file('b', 1, 5), file('a', 1, 5), file('d', 1), file('c', 1)], ['a', 'b', 'c', 'd']],
        ['an open at time 0 still counts as opened', [file('edited', 9), file('opened', 1, 0)], ['opened', 'edited']],
    ])('%s', (_rule, files, expected) => {
        expect(ordered(...files)).toEqual(expected);
    });
});
