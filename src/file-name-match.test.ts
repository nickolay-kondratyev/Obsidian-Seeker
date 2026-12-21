import { describe, it, expect } from 'vitest';
import { FILE_NAME_MATCH_MAX, filesNamed, leadingFileNameMatches, type NamedFile } from './file-name-match';

function file(path: string, mtime = 0): NamedFile {
    const name = path.split('/').pop()!;
    const dot = name.lastIndexOf('.');
    return { path, name, basename: name.slice(0, dot), extension: name.slice(dot + 1), stat: { mtime } };
}
const paths = (files: NamedFile[], text: string, eligible: (p: string) => boolean = () => true): string[] =>
    leadingFileNameMatches(filesNamed(files, text).filter(f => eligible(f.path))).map(f => f.path);

describe('GIVEN files whose names resemble the query', () => {
    const files = [file('a/tmp.md'), file('tmp2.md'), file('my tmp.md')];

    it('WHEN the query equals one name THEN only that file matches', () => {
        expect(paths(files, 'tmp')).toEqual(['a/tmp.md']);
    });
    it('WHEN the case differs THEN it still matches', () => {
        expect(paths(files, 'TMP')).toEqual(['a/tmp.md']);
    });
    it('WHEN the extension is typed THEN it still matches', () => {
        expect(paths(files, 'tmp.md')).toEqual(['a/tmp.md']);
    });
    it('WHEN the query is blank THEN nothing matches', () => {
        expect(paths(files, ' ')).toEqual([]);
    });
    it('WHEN the file is excluded from search THEN it does not match', () => {
        expect(paths(files, 'tmp', () => false)).toEqual([]);
    });
});

it('GIVEN a decomposed (NFD) file name WHEN the composed form is typed THEN it matches', () => {
    expect(paths([file('cafe\u0301.md')], 'caf\u00e9')).toEqual(['cafe\u0301.md']);
});

it('GIVEN several files with one name THEN notes lead, newest first', () => {
    expect(paths([file('x.png', 9), file('a/x.md', 1), file('b/x.md', 2)], 'x')).toEqual(['b/x.md', 'a/x.md', 'x.png']);
});

it('GIVEN more same-named files than the cap THEN only the cap is returned', () => {
    const many = Array.from({ length: FILE_NAME_MATCH_MAX + 3 }, (_, i) => file(`${i}/README.md`));
    expect(paths(many, 'readme')).toHaveLength(FILE_NAME_MATCH_MAX);
});
