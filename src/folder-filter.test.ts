// Unit tests for folder shorthand filters and folder aliases (folder-filter.ts):
// path normalization, persisted alias sanitize, plain-language row errors,
// cycle-safe alias expansion, and any-depth folder path matching.

import { describe, it, expect } from 'vitest';
import {
    normalizeFolderPath,
    folderAliasesFromPersisted,
    folderAliasError,
    expandFolderTerms,
    folderShorthandPath,
    isNoteUnderAnyFolder,
    type FolderAlias,
} from './folder-filter';

describe('normalizeFolderPath', () => {
    it('trims whitespace and strips leading/trailing slashes, preserving case and internal spaces', () => {
        expect(normalizeFolderPath('  /Projects/Parsing Notes/ ')).toBe('Projects/Parsing Notes');
    });

    it('keeps internal slashes', () => {
        expect(normalizeFolderPath('/a/b/c/')).toBe('a/b/c');
    });

    it('turns a slash-only string into the empty string', () => {
        expect(normalizeFolderPath(' / ')).toBe('');
    });
});

describe('folderAliasesFromPersisted', () => {
    it('GIVEN a non-array THEN returns an empty list', () => {
        expect(folderAliasesFromPersisted(null)).toEqual([]);
        expect(folderAliasesFromPersisted({ alias: 'cth/', folder: 'comm-to-human/' })).toEqual([]);
        expect(folderAliasesFromPersisted('cth/')).toEqual([]);
    });

    it('GIVEN valid and malformed rows THEN keeps only string pair rows, keeping blanks', () => {
        const raw = [
            { alias: 'cth/', folder: 'comm-to-human/' },
            { alias: '', folder: '' },
            { alias: 1, folder: 'x/' },
            { alias: 'x/', folder: null },
            null,
        ];
        expect(folderAliasesFromPersisted(raw)).toEqual([
            { alias: 'cth/', folder: 'comm-to-human/' },
            { alias: '', folder: '' },
        ]);
    });
});

describe('folderAliasError', () => {
    it('GIVEN both fields blank THEN no error (just-added row)', () => {
        expect(folderAliasError({ alias: '', folder: '' })).toBeNull();
        expect(folderAliasError({ alias: '   ', folder: '  ' })).toBeNull();
    });

    it('GIVEN only one field filled THEN explains the row is ignored until both are filled', () => {
        const err = folderAliasError({ alias: 'cth/', folder: '' });
        expect(err).not.toBeNull();
        expect(err).toMatch(/ignored until both/i);
    });

    it('GIVEN a normalized-empty field (slash only) THEN reports an error', () => {
        expect(folderAliasError({ alias: '/', folder: 'comm-to-human/' })).not.toBeNull();
        expect(folderAliasError({ alias: 'cth/', folder: '/' })).not.toBeNull();
    });

    it('GIVEN both fields filled THEN no error', () => {
        expect(folderAliasError({ alias: 'cth/', folder: 'comm-to-human/' })).toBeNull();
    });

    it('GIVEN an alias word search cannot type THEN reports an error', () => {
        expect(folderAliasError({ alias: 'Daily Notes/', folder: 'Journal/' })).not.toBeNull();
        expect(folderAliasError({ alias: 'a//b/', folder: 'Journal/' })).not.toBeNull();
        expect(folderAliasError({ alias: '-cth/', folder: 'Journal/' })).not.toBeNull();
        expect(folderAliasError({ alias: 'cth?/', folder: 'Journal/' })).not.toBeNull();
    });

    it('GIVEN a leading # folder word THEN it is valid (the parser matches folder shorthand before #tag)', () => {
        expect(folderAliasError({ alias: '#cth/', folder: 'Journal/' })).toBeNull();
    });

    it('GIVEN a target folder with spaces THEN the row is valid', () => {
        expect(folderAliasError({ alias: 'dn/', folder: 'Daily Notes/' })).toBeNull();
    });
});

describe('folderShorthandPath', () => {
    it('GIVEN a folder shorthand word ending in / WHEN parsed THEN it returns the normalized folder path', () => {
        expect(folderShorthandPath('parsing/')).toBe('parsing');
        expect(folderShorthandPath('projects/parsing/')).toBe('projects/parsing');
        expect(folderShorthandPath('Projects/Parsing/')).toBe('Projects/Parsing');
        expect(folderShorthandPath('#cth/')).toBe('#cth');
        expect(folderShorthandPath('.md/')).toBe('.md');
    });

    it('GIVEN a token the parser leaves as text or negates WHEN parsed THEN it returns null', () => {
        expect(folderShorthandPath('parsing')).toBeNull();
        expect(folderShorthandPath('/parsing/')).toBeNull();
        expect(folderShorthandPath('parsing//')).toBeNull();
        expect(folderShorthandPath('a//b/')).toBeNull();
        expect(folderShorthandPath('-parsing/')).toBeNull();
        expect(folderShorthandPath('https://example.com/')).toBeNull();
        expect(folderShorthandPath('a b/')).toBeNull();
        expect(folderShorthandPath('a?/')).toBeNull();
        expect(folderShorthandPath('')).toBeNull();
        expect(folderShorthandPath('/')).toBeNull();
    });
});

describe('expandFolderTerms', () => {
    it('GIVEN no aliases THEN normalizes each term and drops blanks', () => {
        expect(expandFolderTerms(['/parsing/', 'projects/parsing/', '  '])).toEqual(['parsing', 'projects/parsing']);
    });

    it('GIVEN an alias THEN includes the typed alias itself and its target', () => {
        const aliases: FolderAlias[] = [{ alias: 'cth/', folder: 'comm-to-human/' }];
        expect(expandFolderTerms(['cth/'], aliases)).toEqual(['cth', 'comm-to-human']);
    });

    it('matches alias keys case-insensitively with slash/whitespace normalization', () => {
        const aliases: FolderAlias[] = [{ alias: '/CTH/', folder: 'comm-to-human/' }];
        expect(expandFolderTerms(['  cth/ '], aliases)).toEqual(['cth', 'comm-to-human']);
    });

    it('follows nested alias terms', () => {
        const aliases: FolderAlias[] = [{ alias: 'projects/cth/', folder: 'projects/comm-to-human/' }];
        expect(expandFolderTerms(['projects/cth/'], aliases)).toEqual(['projects/cth', 'projects/comm-to-human']);
    });

    it('follows alias chains transitively', () => {
        const aliases: FolderAlias[] = [
            { alias: 'a/', folder: 'b/' },
            { alias: 'b/', folder: 'c/' },
        ];
        expect(expandFolderTerms(['a/'], aliases)).toEqual(['a', 'b', 'c']);
    });

    it('survives an alias cycle without looping', () => {
        const aliases: FolderAlias[] = [
            { alias: 'a/', folder: 'b/' },
            { alias: 'b/', folder: 'a/' },
        ];
        expect(expandFolderTerms(['a/'], aliases)).toEqual(['a', 'b']);
    });

    it('does NOT expand a target folder back to its alias', () => {
        const aliases: FolderAlias[] = [{ alias: 'cth/', folder: 'comm-to-human/' }];
        expect(expandFolderTerms(['comm-to-human/'], aliases)).toEqual(['comm-to-human']);
    });

    it('dedupes case-insensitively across typed terms and expansion', () => {
        const aliases: FolderAlias[] = [{ alias: 'cth/', folder: 'comm-to-human/' }];
        expect(expandFolderTerms(['Parsing/', 'parsing/'], aliases)).toEqual(['Parsing']);
        expect(expandFolderTerms(['CTH/', 'Comm-To-Human/'], aliases)).toEqual(['CTH', 'comm-to-human']);
        expect(expandFolderTerms(['Comm-To-Human/', 'CTH/'], aliases)).toEqual(['Comm-To-Human', 'CTH']);
    });

    it('ignores invalid/blank alias rows', () => {
        const aliases: FolderAlias[] = [
            { alias: '', folder: '' },
            { alias: 'cth/', folder: '' },
            { alias: 'cth/', folder: 'comm-to-human/' },
        ];
        expect(expandFolderTerms(['cth/'], aliases)).toEqual(['cth', 'comm-to-human']);
    });
});

describe('isNoteUnderAnyFolder', () => {
    it('matches a note directly in the folder', () => {
        expect(isNoteUnderAnyFolder('parsing/a.md', ['parsing'])).toBe(true);
    });

    it('matches notes in subfolders', () => {
        expect(isNoteUnderAnyFolder('parsing/sub/a.md', ['parsing'])).toBe(true);
    });

    it('matches at any depth', () => {
        expect(isNoteUnderAnyFolder('Projects/parsing/a.md', ['parsing'])).toBe(true);
    });

    it('compares case-insensitively on both sides', () => {
        expect(isNoteUnderAnyFolder('PARSING/a.md', ['parsing'])).toBe(true);
        expect(isNoteUnderAnyFolder('parsing/a.md', ['PARSING'])).toBe(true);
    });

    it('does not match a partial folder name', () => {
        expect(isNoteUnderAnyFolder('myparsing/a.md', ['parsing'])).toBe(false);
        expect(isNoteUnderAnyFolder('parsing-notes/a.md', ['parsing'])).toBe(false);
    });

    it('does not match a root file named like the folder', () => {
        expect(isNoteUnderAnyFolder('parsing.md', ['parsing'])).toBe(false);
    });

    it('matches a nested folder path as a contiguous run', () => {
        expect(isNoteUnderAnyFolder('projects/parsing/a.md', ['projects/parsing'])).toBe(true);
        expect(isNoteUnderAnyFolder('x/projects/parsing/a.md', ['projects/parsing'])).toBe(true);
        expect(isNoteUnderAnyFolder('projects/a.md', ['projects/parsing'])).toBe(false);
        expect(isNoteUnderAnyFolder('x/parsing/projects/a.md', ['projects/parsing'])).toBe(false);
    });

    it('accepts trailing slashes in folder terms', () => {
        expect(isNoteUnderAnyFolder('parsing/a.md', ['parsing/'])).toBe(true);
    });

    it('ORs several folder terms', () => {
        expect(isNoteUnderAnyFolder('work/a.md', ['parsing', 'work'])).toBe(true);
        expect(isNoteUnderAnyFolder('other/a.md', ['parsing', 'work'])).toBe(false);
    });

    it('returns false for an empty folder list or an empty folder term', () => {
        expect(isNoteUnderAnyFolder('parsing/a.md', [])).toBe(false);
        expect(isNoteUnderAnyFolder('parsing/a.md', ['', '/'])).toBe(false);
    });
});
