import { describe, it, expect } from 'vitest';
import { FILE_NAME_MATCH_MAX, filesNamed, leadingFileNameMatches, type NamedFile } from './file-name-match';

function file(path: string, mtime = 0): NamedFile {
    const name = path.split('/').pop()!;
    const dot = name.lastIndexOf('.');
    return { path, name, basename: name.slice(0, dot), extension: name.slice(dot + 1), stat: { mtime } };
}
const paths = (files: NamedFile[], text: string, eligible: (p: string) => boolean = () => true): string[] =>
    leadingFileNameMatches(filesNamed(files, text, 'CENTER').filter(f => eligible(f.path))).map(f => f.path);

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

describe('GIVEN a note in nested folders of the vault "CENTER"', () => {
    const note = 'cth/honk/tmp.md';
    const files = [file(note), file('other/tmp.md'), file('tmp.md')];

    it.each([
        ['its absolute path', '/Users/me/env/CENTER/cth/honk/tmp.md'],
        ['its absolute path without the extension', '/Users/me/env/CENTER/cth/honk/tmp'],
        ['its Windows path', 'C:\\env\\CENTER\\cth\\honk\\tmp.md'],
        ['its path from the vault folder', 'CENTER/cth/honk/tmp.md'],
        ['its path in the vault', 'cth/honk/tmp.md'],
        ['the last part of its path', 'honk/tmp.md'],
        ['the last part in another case, without the extension', 'Honk/TMP'],
    ])('WHEN the query is %s THEN only that note matches', (_name, text) => {
        expect(paths(files, text)).toEqual([note]);
    });

    it.each([
        ['an absolute path outside the vault', '/Users/me/elsewhere/tmp.md'],
        ['a path that starts inside a folder name', 'nk/tmp.md'],
        ['a path to a vault whose name only ends the same', '/Users/me/MYCENTER/cth/honk/tmp.md'],
        ['a folder', 'cth/honk'],
    ])('WHEN the query is %s THEN nothing matches', (_name, text) => {
        expect(paths(files, text)).toEqual([]);
    });
});

it('GIVEN a newer note deeper in the vault that ends in the same path WHEN the full vault path is typed THEN only the exact note matches', () => {
    expect(paths([file('old/a/x.md', 9), file('a/x.md', 1)], 'a/x.md')).toEqual(['a/x.md']);
});

it('GIVEN several files with one name THEN notes lead, newest first', () => {
    expect(paths([file('x.png', 9), file('a/x.md', 1), file('b/x.md', 2)], 'x')).toEqual(['b/x.md', 'a/x.md', 'x.png']);
});

it('GIVEN more same-named files than the cap THEN only the cap is returned', () => {
    const many = Array.from({ length: FILE_NAME_MATCH_MAX + 3 }, (_, i) => file(`${i}/README.md`));
    expect(paths(many, 'readme')).toHaveLength(FILE_NAME_MATCH_MAX);
});
