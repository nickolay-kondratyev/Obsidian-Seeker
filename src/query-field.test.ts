// Tests for the pure pill-validation helpers in query-field.ts. The field
// itself (PillQueryField) is a contenteditable DOM component with no jsdom
// environment configured for this suite (see vitest.config.mts) — these tests
// cover only the extracted pure logic, not rendering.

import { describe, it, expect } from 'vitest';
import { propPillNumericError, datePillValue, datePresets, relativeSpanHint, matchingOps, operatorHint, openedAfterPresets, serializePill, pendingCommit, canCommit, pillValueFor, queryDraftFromString, isValueSuggestions, withPill, type PillToken } from './query-field';
import { parseQuery, phraseForMatch } from './query-parser';
import { textBeforeWordFilterStart, applyFilterMenuPick, deriveSuggestions, enterAction, filterMenuRows, highlightedRow, isTagMenu, menuOwnsKeys, rowAfterArrow, textWithoutCommittedPartial, toggleFilterMenu, type DeriveContext, type FilterMenuRow, type QueryDraft, type SuggestState } from './query-field';
import { SuggestEngine } from './suggest';
import type { FilterContext, SeekerSettings } from './types';

describe('propPillNumericError (audit R2 #10)', () => {
    const numericKeys = new Set(['price']);
    const isNumericKey = (k: string): boolean => numericKeys.has(k);

    it('non-comparison values never error (no leading operator)', () => {
        expect(propPillNumericError('context', 'work', isNumericKey)).toBe(false);
    });

    it('a comparison on a non-Number key errors (existing D3 behavior)', () => {
        expect(propPillNumericError('pageType', '>50', isNumericKey)).toBe(true);
    });

    it('a well-formed comparison on a Number key does not error', () => {
        expect(propPillNumericError('price', '>50', isNumericKey)).toBe(false);
        expect(propPillNumericError('price', '<200', isNumericKey)).toBe(false);
        expect(propPillNumericError('price', '=50.00', isNumericKey)).toBe(false);
    });

    it('an unparseable numeric literal on a Number key errors too (the fix)', () => {
        // Previously this rendered as a healthy pill even though parseNum in
        // query-parser.ts fails on the stray comma, hard-zeroing the query.
        expect(propPillNumericError('price', '>49,99', isNumericKey)).toBe(true);
        expect(propPillNumericError('price', '>abc', isNumericKey)).toBe(true);
    });

    it('no key means no error (defensive)', () => {
        expect(propPillNumericError(undefined, '>50', isNumericKey)).toBe(false);
    });
});

// "Now" for the date-pill tests: local noon 2026-10-30.
const NOW_MS = new Date(2026, 9, 30, 12).getTime();

describe('datePillValue — what an after:/before: pill commits', () => {
    it('a relative span commits as its absolute local date', () => {
        expect(datePillValue('7d', NOW_MS)).toBe('2026-10-23');
    });

    it('an absolute date commits unchanged', () => {
        expect(datePillValue('2026-04', NOW_MS)).toBe('2026-04');
    });

    it('a non-date, non-span value does not commit', () => {
        expect(datePillValue('lastweek', NOW_MS)).toBeNull();
    });

    it('a span reaching past year 1000 does not commit', () => {
        expect(datePillValue('2000y', NOW_MS)).toBeNull();
    });

    it('an unknown span unit does not commit', () => {
        expect(datePillValue('0x', NOW_MS)).toBeNull();
    });
});

describe('datePresets — the after:/before: suggestion rows', () => {
    it('offers last 7 / 30 / 90 days first, as absolute dates', () => {
        expect(datePresets('after', NOW_MS).slice(0, 3)).toEqual([
            { value: '2026-10-23', label: 'last 7 days' },
            { value: '2026-09-30', label: 'last 30 days' },
            { value: '2026-08-01', label: 'last 90 days' },
        ]);
    });

    it('keeps the month and year presets', () => {
        expect(datePresets('after', NOW_MS).slice(3).map(p => p.label)).toEqual(['this month', 'this year', 'last year', '2024']);
    });

    it('labels the day spans as the older side for before:', () => {
        expect(datePresets('before', NOW_MS)[0]).toEqual({ value: '2026-10-23', label: '7+ days ago' });
    });
});

describe('relativeSpanHint', () => {
    it('reads a single unit in the singular', () => {
        expect(relativeSpanHint('after', { count: 1, unit: 'm' })).toBe('last 1 month');
    });

    it('reads a week span for before: as the older side', () => {
        expect(relativeSpanHint('before', { count: 2, unit: 'w' })).toBe('2+ weeks ago');
    });
});

describe('matchingOps — operator-keyword completion', () => {
    it('keeps offering opened-after while typing through the hyphen', () => {
        expect(matchingOps('opened-')).toEqual(['opened-after']);
    });

    it('offers opened-after from its first letter', () => {
        expect(matchingOps('o')).toEqual(['opened-after']);
    });

    it('does not offer opened-after for a word starting with a', () => {
        expect(matchingOps('a')).toEqual(['after']);
    });

    it('offers nothing for a leading-dash negation', () => {
        expect(matchingOps('-op')).toEqual([]);
    });

    it('offers nothing for a hyphenated word that prefixes no operator', () => {
        expect(matchingOps('well-')).toEqual([]);
    });
});

describe('operatorHint', () => {
    it('reads opened-after in plain language without the Recency field name', () => {
        expect(operatorHint('opened-after', 'modified')).toBe('opened on/after a date · 7d = last 7 days');
    });

    it('still prefixes after: with the Recency field name', () => {
        expect(operatorHint('after', 'modified')).toBe('modified on/after a date · 7d = last 7 days');
    });
});

describe('openedAfterPresets — the opened-after: suggestion rows', () => {
    it('offers today, last 7 days and last 30 days as absolute dates', () => {
        expect(openedAfterPresets(NOW_MS)).toEqual([
            { value: '2026-10-30', label: 'today' },
            { value: '2026-10-23', label: 'last 7 days' },
            { value: '2026-09-30', label: 'last 30 days' },
        ]);
    });
});

describe('created-after: pill', () => {
    it('GIVEN a query with created-after:7d WHEN seeded THEN it is a pill holding the absolute date', () => {
        expect(queryDraftFromString('notes created-after:7d', NOW_MS)).toEqual({
            text: 'notes', tokens: [{ op: 'created-after', value: '2026-10-23', key: undefined }],
        });
    });

    it('re-parses as the same bound', () => {
        expect(parseQuery(serializePill({ op: 'created-after', value: '2026-10-23' })).filters!.createdAfter).toBe('2026-10-23');
    });
});

describe('serializePill — an opened-after: pill round-trips through the parser', () => {
    it('a committed opened-after pill re-parses as the same opened-after bound', () => {
        const value = openedAfterPresets(NOW_MS)[0].value;
        expect(parseQuery(serializePill({ op: 'opened-after', value })).filters!.openedAfter).toBe(value);
    });
});

describe('folder shorthand pills', () => {
    it('GIVEN a standalone folder word ending in / WHEN pendingCommit runs THEN it returns a folder pill token', () => {
        expect(pendingCommit('parsing/')).toEqual({ op: 'folder', value: 'parsing/' });
        expect(pendingCommit('projects/parsing/')).toEqual({ op: 'folder', value: 'projects/parsing/' });
        expect(pendingCommit('#cth/')).toEqual({ op: 'folder', value: '#cth/' });
    });

    it('GIVEN an invalid or negated token WHEN pendingCommit runs THEN it returns null', () => {
        expect(pendingCommit('a/b')).toBeNull();
        expect(pendingCommit('https://example.com/')).toBeNull();
        expect(pendingCommit('-parsing/')).toBeNull();
        expect(pendingCommit('a//b/')).toBeNull();
    });

    it('GIVEN a folder token WHEN pillValueFor runs THEN it normalizes to the bare path', () => {
        expect(pillValueFor('folder', 'parsing/', NOW_MS)).toBe('parsing');
        expect(pillValueFor('folder', 'a/b', NOW_MS)).toBeNull();
        expect(canCommit('folder', 'parsing/', NOW_MS)).toBe(true);
        expect(canCommit('folder', 'a/b', NOW_MS)).toBe(false);
    });

    it('GIVEN a folder pill WHEN serializePill runs THEN it restores the trailing slash', () => {
        expect(serializePill({ op: 'folder', value: 'parsing' })).toBe('parsing/');
        expect(serializePill({ op: 'folder', value: 'projects/parsing' })).toBe('projects/parsing/');
    });

    it('GIVEN a folder pill WHEN parseQuery reads its serialized form THEN includeFolders carries the normalized path', () => {
        const parsed = parseQuery(serializePill({ op: 'folder', value: 'projects/parsing' }));
        expect(parsed.cleanedQuery).toBe('');
        expect(parsed.filters!.includeFolders).toEqual(['projects/parsing']);
    });

    it('GIVEN a seeded folder shorthand query WHEN queryDraftFromString runs THEN it pre-activates a folder pill', () => {
        expect(queryDraftFromString('parsing/ notebook', NOW_MS)).toEqual({
            text: 'notebook',
            tokens: [{ op: 'folder', value: 'parsing' }],
        });
        expect(queryDraftFromString('projects/parsing/', NOW_MS)).toEqual({
            text: '',
            tokens: [{ op: 'folder', value: 'projects/parsing' }],
        });
    });

    it('GIVEN a vault tag extending a #-prefixed folder word WHEN typing #cth/ THEN no tag suggestion hijacks the folder pill', () => {
        const suggester = {
            listSuggestions: () => [{
                accept: '#cth/foo', ghost: 'foo', kind: 'tag', label: 'cth/foo · 1 notes', value: 'cth/foo', count: 1,
            }],
            isNumericKey: () => false,
        } as unknown as SuggestEngine;
        const d = deriveSuggestions('#cth/', { suggester, dateFieldLabel: 'created', nowMs: NOW_MS });
        expect(d.sugg.open).toBe(false);
        expect(d.ghost).toBe('');
    });
});

describe('queryDraftFromString — a seeded query pre-activates its filters as pills', () => {
    const parseCtx = (): FilterContext => ({
        dateField: { key: 'created', createdProp: 'created' },
        nowMs: NOW_MS,
        numericKeys: new Set(['price']),
    });
    const reserialize = (draft: { text: string; tokens: readonly PillToken[] }): string =>
        [...draft.tokens.map(serializePill), draft.text].filter(Boolean).join(' ');

    it('GIVEN a filter-only opened-after:1d command WHEN seeded THEN it becomes one pill and leaves the text empty', () => {
        expect(queryDraftFromString('opened-after:1d', NOW_MS)).toEqual({
            text: '',
            tokens: [{ op: 'opened-after', value: '2026-10-29' }],
        });
    });

    it('GIVEN a quoted path with spaces WHEN seeded THEN the pill stores the bare glob and re-serializes quoted', () => {
        const draft = queryDraftFromString('path:"Notes/My Work/*"', NOW_MS);
        expect(draft).toEqual({ text: '', tokens: [{ op: 'path', value: 'Notes/My Work/*' }] });
        expect(serializePill(draft.tokens[0])).toBe('path:"Notes/My Work/*"');
        expect(parseQuery(serializePill(draft.tokens[0]), parseCtx()).filters!.includePaths).toEqual(['Notes/My Work/*']);
    });

    it('GIVEN a bare folder path WHEN seeded THEN it is anchored as a subtree glob like a typed commit', () => {
        expect(queryDraftFromString('path:Work', NOW_MS).tokens).toEqual([{ op: 'path', value: 'Work/*' }]);
    });

    it('GIVEN a bracket filter and a negated word WHEN seeded THEN the bracket is a pill and the word stays text', () => {
        expect(queryDraftFromString('[status:draft] -done', NOW_MS)).toEqual({
            text: '-done',
            tokens: [{ op: 'prop', key: 'status', value: 'draft' }],
        });
    });

    it('GIVEN a bracket filter whose value has spaces WHEN seeded THEN the whole bracket stays one pill', () => {
        expect(queryDraftFromString('[place: New York]', NOW_MS)).toEqual({
            text: '',
            tokens: [{ op: 'prop', key: 'place', value: 'New York' }],
        });
    });

    it('GIVEN words before and after filters WHEN seeded THEN only the words remain text', () => {
        expect(queryDraftFromString('recent meeting tag:#meeting after:7d notes', NOW_MS)).toEqual({
            text: 'recent meeting notes',
            tokens: [
                { op: 'tag', value: '#meeting' },
                { op: 'after', value: '2026-10-23' },
            ],
        });
    });

    it('GIVEN an is: pill already present twice WHEN seeded THEN only one is pill survives', () => {
        expect(queryDraftFromString('is:folder-note is:Folder-Note', NOW_MS).tokens).toEqual([
            { op: 'is', value: 'folder-note' },
        ]);
    });

    it('GIVEN tokens that would not commit WHEN seeded THEN they stay free text unchanged', () => {
        expect(queryDraftFromString('after:lastweek is:banana', NOW_MS)).toEqual({
            text: 'after:lastweek is:banana',
            tokens: [],
        });
    });

    it('GIVEN a bracket filter abutting a folder word WHEN seeded THEN the parser sees the same query', () => {
        const raw = '[status:draft]parsing/';
        const draft = queryDraftFromString(raw, NOW_MS);
        expect(draft).toEqual({ text: raw, tokens: [] });
        expect(parseQuery(draft.text, parseCtx())).toEqual(parseQuery(raw, parseCtx()));
    });

    it('GIVEN a text-only query WHEN seeded THEN its interior spacing is preserved', () => {
        expect(queryDraftFromString('  roadmap   deep work  ', NOW_MS)).toEqual({
            text: 'roadmap   deep work',
            tokens: [],
        });
    });

    it('GIVEN a wikilink word sequence WHEN seeded THEN it stays free text', () => {
        expect(queryDraftFromString('see [[My Note]]', NOW_MS)).toEqual({
            text: 'see [[My Note]]',
            tokens: [],
        });
    });

    it.each([
        'opened-after:1d',
        'after:7d',
        'before:2w',
        'path:"Work/*"',
        'path:"Notes/My Work/*"',
        '[status:draft] -done',
        '[price>50]',
        'tag:#meeting after:7d',
        'is:folder-note',
        'tag:#project path:"Work/*" roadmap',
        '#project opened-after:7d',
        'parsing/',
        'projects/parsing/ notebook',
        '#cth/',
    ])('GIVEN %s WHEN hydrated and re-serialized THEN the parser sees the same query', raw => {
        const draft = queryDraftFromString(raw, NOW_MS);
        expect(draft.tokens.length).toBeGreaterThan(0);
        expect(parseQuery(reserialize(draft), parseCtx())).toEqual(parseQuery(raw, parseCtx()));
    });
});

describe('pillValueFor — shared typed/seed value normalization', () => {
    it('strips syntax quotes from a quoted path and re-quotes only via serializePill', () => {
        expect(pillValueFor('path', '"Work/*"', NOW_MS)).toBe('Work/*');
        expect(pillValueFor('path', '"My Folder/*"', NOW_MS)).toBe('My Folder/*');
    });

    it('resolves a quoted relative date span', () => {
        expect(pillValueFor('opened-after', '"7d"', NOW_MS)).toBe('2026-10-23');
    });

    it('rejects an invalid date and an unknown is: value', () => {
        expect(pillValueFor('after', 'lastweek', NOW_MS)).toBeNull();
        expect(pillValueFor('is', 'banana', NOW_MS)).toBeNull();
    });
});

describe('is: operator — the folder-note filter in the query field', () => {
    it('offers the is: operator while typing "is"', () => {
        expect(matchingOps('is')).toEqual(['is']);
    });

    it('gives the is: operator a plain-language hint', () => {
        expect(operatorHint('is', 'modified')).toBe('filter by note kind · folder notes');
    });

    it('at "is:" offers the folder-note value row with a shape hint', () => {
        expect(isValueSuggestions('')).toEqual([{ value: 'folder-note', label: 'folder notes · e.g. Alpha/Alpha.md' }]);
    });

    it('a partial value narrows the rows case-insensitively', () => {
        expect(isValueSuggestions('FOLD').map(s => s.value)).toEqual(['folder-note']);
    });

    it('an unknown value offers no row', () => {
        expect(isValueSuggestions('banana')).toEqual([]);
    });

    it('a typed is:folder-note is a pending is pill', () => {
        expect(pendingCommit('is:folder-note')).toEqual({ op: 'is', value: 'folder-note' });
    });

    it('is:folder-note may commit as a pill', () => {
        expect(canCommit('is', 'folder-note', NOW_MS)).toBe(true);
    });

    it('a differently-cased is:Folder-Note may commit too', () => {
        expect(canCommit('is', 'Folder-Note', NOW_MS)).toBe(true);
    });

    it('an unknown is: value does not commit (stays text)', () => {
        expect(canCommit('is', 'banana', NOW_MS)).toBe(false);
    });

    it('a committed is pill re-parses as the folder-note filter', () => {
        expect(parseQuery(serializePill({ op: 'is', value: 'folder-note' })).filters!.folderNote).toBe(true);
    });

    it('committing is:folder-note when its pill is already present leaves exactly one', () => {
        const existing: PillToken[] = [{ op: 'is', value: 'folder-note' }];
        expect(withPill(existing, { op: 'is', value: 'folder-note' })).toEqual(existing);
    });

    it('other pills still append duplicates (unchanged behaviour)', () => {
        const existing: PillToken[] = [{ op: 'tag', value: 'work' }];
        expect(withPill(existing, { op: 'tag', value: 'work' })).toHaveLength(2);
    });
});

// ---- Filter menu (the search icon's "Add filter" menu) ----

// Minimal fake of the App surface SuggestEngine.build() reads (same shape as
// suggest.test.ts's fakeApp): one tag and one note with a `status` property, so
// the value step after a menu pick has real rows to show.
function filterMenuSuggester(): SuggestEngine {
    const file = { path: 'Projects/plan.md', parent: { path: 'Projects' } };
    const app = {
        metadataTypeManager: { getAllProperties: () => ({}) },
        metadataCache: {
            getTags: () => ({ '#work': 3 }),
            getFileCache: () => ({ frontmatter: { status: 'draft' }, tags: [{ tag: '#work' }] }),
        },
        vault: { getMarkdownFiles: () => [file], getConfig: () => [] },
    } as unknown as Parameters<SuggestEngine['build']>[0];
    return new SuggestEngine().build(app, { honorIgnoredFolders: false } as unknown as SeekerSettings);
}

describe('filter: pills', () => {
    it.each([
        ['filter:budget', 'budget'],
        ['f:Budget', 'Budget'],
        ['f:"two words"', 'two words'],
    ])('GIVEN %s seeded THEN it is a filter pill', (raw, value) => {
        expect(queryDraftFromString(`notes ${raw}`, NOW_MS)).toEqual({ text: 'notes', tokens: [{ op: 'filter', value, key: undefined }] });
    });

    it.each(['f:"two', 'f:++', 'F:\\Vault\\a.md', 'f:'])('GIVEN %s THEN it stays text', raw => {
        expect(queryDraftFromString(raw, NOW_MS)).toEqual({ text: raw, tokens: [] });
    });

    it.each(['budget', 'two words', 'two -words', '-draft', 'say "hi"', 'say "-hi"'])('GIVEN a pill holding %s THEN its query token parses to that phrase and nothing else', value => {
        const { cleanedQuery, filters } = parseQuery(serializePill({ op: 'filter', value }));
        expect([cleanedQuery, filters!.requiredPhrases, filters!.exclude]).toEqual(['', [phraseForMatch(value)], null]);
    });

    it.each([
        ['f:', ''],
        ['notes filter:', 'notes '],
        ['half:', null],
        ['f:x', null],
    ])('GIVEN %s before the caret THEN the text kept beside a new pill is %s', (typed, kept) => {
        expect(textBeforeWordFilterStart(typed)).toBe(kept);
    });
});

describe('frontmatter: pills', () => {
    it.each([
        ['fm:status:open', 'status:open'],
        ['Frontmatter:status:!closed', 'status:!closed'],
        ['fm:status:"in progress"', 'status:"in progress"'],
    ])('GIVEN %s seeded THEN it is a frontmatter pill', (raw, value) => {
        expect(queryDraftFromString(`notes ${raw}`, NOW_MS)).toEqual({ text: 'notes', tokens: [{ op: 'frontmatter', value, key: undefined }] });
    });

    it('GIVEN a frontmatter pill THEN its query token is the long form', () => {
        expect(serializePill({ op: 'frontmatter', value: 'status:!closed' })).toBe('frontmatter:status:!closed');
    });

    it.each(['fm:status', 'fm:status:', 'fm:status:!', 'fm:status:"in', 'fm:status:[['])('GIVEN %s THEN it stays text', raw => {
        expect(queryDraftFromString(raw, NOW_MS)).toEqual({ text: raw, tokens: [] });
    });

    it.each(['fm:', 'notes fm:sta'])('GIVEN %s typed THEN the matching property is offered in the long form', text => {
        const d = deriveSuggestions(text, { suggester: filterMenuSuggester(), dateFieldLabel: 'created', nowMs: NOW_MS });
        expect(d.sugg.items).toEqual([{ type: 'text', accept: text.replace(/fm:.*/, 'frontmatter:status:'), label: 'status:', hint: '1 notes' }]);
    });

    it('GIVEN a property name the filter cannot bind THEN it is not offered', () => {
        const suggester = { isNumericKey: () => false, listSuggestions: () => [{ kind: 'fieldkey' as const, value: 'date created:', accept: '[date created:', ghost: '', label: '', count: 1 }] };
        const d = deriveSuggestions('fm:da', { suggester, dateFieldLabel: 'created', nowMs: NOW_MS });
        expect(d.sugg.open).toBe(false);
    });

    it('GIVEN a value being typed THEN no menu opens, so Enter keeps the typed value', () => {
        const d = deriveSuggestions('fm:status:dr', { suggester: filterMenuSuggester(), dateFieldLabel: 'created', nowMs: NOW_MS });
        expect(d.sugg.open).toBe(false);
    });
});

describe('filter menu — rows offered', () => {
    it('lists the filters in order, plain-language label first', () => {
        expect(filterMenuRows('created').map(r => r.label)).toEqual([
            'Tag', 'Folder', 'Contains word', 'Property', 'Property starts with', 'Created on/after', 'Created on/before', 'Opened on/after', 'Folder notes only',
        ]);
    });

    it('shows the syntax each row stands for', () => {
        expect(filterMenuRows('created').map(r => r.syntax)).toEqual([
            'tag:', 'path:', 'filter:', '[key:value]', 'frontmatter:key:value', 'created-after:', 'before:', 'opened-after:', 'is:folder-note',
        ]);
    });

    it('labels the date rows with the vault\'s own date field', () => {
        expect(filterMenuRows('modified').map(r => r.label)).toContain('Modified on/after');
    });

    it('offers created-after: beside after: when the date field is the modified time', () => {
        expect(filterMenuRows('modified').map(r => r.syntax)).toEqual(expect.arrayContaining(['created-after:', 'after:']));
    });
});

describe('filter menu — picking a row', () => {
    const rows = filterMenuRows('created');
    const row = (label: string): FilterMenuRow => rows.find(r => r.label === label)!;
    const ctx = (): DeriveContext => ({ suggester: filterMenuSuggester(), dateFieldLabel: 'created', nowMs: NOW_MS });

    describe('GIVEN "meeting notes" typed', () => {
        const typed: QueryDraft = { text: 'meeting notes', tokens: [] };

        it('WHEN Tag is picked THEN tag: starts as a new token after the typed text', () => {
            expect(applyFilterMenuPick(typed, row('Tag')).text).toBe('meeting notes tag:');
        });

        it('WHEN Tag is picked THEN the tag value menu shows', () => {
            const d = deriveSuggestions(applyFilterMenuPick(typed, row('Tag')).text, ctx());
            expect(d.sugg.items.map(i => i.label)).toEqual(['#work']);
        });

        it('WHEN Tag then a tag is picked THEN the typed text is kept beside the pill', () => {
            expect(textWithoutCommittedPartial(`${applyFilterMenuPick(typed, row('Tag')).text}work`, 'tag')).toBe('meeting notes ');
        });

        it('WHEN Property is picked THEN the property-key menu shows', () => {
            const d = deriveSuggestions(applyFilterMenuPick(typed, row('Property')).text, ctx());
            expect(d.sugg.items.map(i => i.label)).toEqual(['[status:']);
        });

        it('WHEN Property then a value is picked THEN the typed text is kept beside the pill', () => {
            expect(textWithoutCommittedPartial(`${applyFilterMenuPick(typed, row('Property')).text}status:draft`, 'prop')).toBe('meeting notes ');
        });

        it('WHEN "Created on/after" is picked THEN its date presets commit created-after pills', () => {
            const d = deriveSuggestions(applyFilterMenuPick(typed, row('Created on/after')).text, ctx());
            expect(d.sugg.items[0]).toMatchObject({ op: 'created-after', value: '2026-10-23', hint: 'last 7 days' });
        });

        it('WHEN a date row is picked THEN the date presets show', () => {
            const d = deriveSuggestions(applyFilterMenuPick(typed, row('Created on/after')).text, ctx());
            expect(d.sugg.items.map(i => i.hint)).toContain('last 7 days');
        });

        it('WHEN Folder notes only is picked THEN the is:folder-note pill is added', () => {
            expect(applyFilterMenuPick(typed, row('Folder notes only')).tokens).toEqual([{ op: 'is', value: 'folder-note' }]);
        });

        it('WHEN Folder notes only is picked THEN the typed text is untouched', () => {
            expect(applyFilterMenuPick(typed, row('Folder notes only')).text).toBe('meeting notes');
        });
    });

    it('GIVEN empty text WHEN Folder is picked THEN the text is just path:', () => {
        expect(applyFilterMenuPick({ text: '', tokens: [] }, row('Folder')).text).toBe('path:');
    });

    it('GIVEN text ending in a space WHEN Tag is picked THEN no second space is added', () => {
        expect(applyFilterMenuPick({ text: 'notes ', tokens: [] }, row('Tag')).text).toBe('notes tag:');
    });

    it('GIVEN the folder-note pill present WHEN Folder notes only is picked THEN it is not duplicated', () => {
        const existing: PillToken[] = [{ op: 'is', value: 'folder-note' }];
        expect(applyFilterMenuPick({ text: '', tokens: existing }, row('Folder notes only')).tokens).toEqual(existing);
    });
});

describe('filter menu — open/close toggling', () => {
    const closed: SuggestState = { open: false, kind: 'op', items: [], active: 0 };

    it('GIVEN no menu WHEN the icon is clicked THEN the filter menu opens', () => {
        expect(toggleFilterMenu(closed, 'created').kind).toBe('filter');
    });

    it('GIVEN the filter menu WHEN the icon is clicked again THEN it closes', () => {
        expect(toggleFilterMenu(toggleFilterMenu(closed, 'created'), 'created').open).toBe(false);
    });

    it('GIVEN an operator hint open WHEN the icon is clicked THEN the filter menu replaces it', () => {
        const opHint: SuggestState = { open: true, kind: 'op', items: [{ type: 'op', label: 'tag:', hint: '', opKey: 'tag' }], active: 0 };
        expect(toggleFilterMenu(opHint, 'created').kind).toBe('filter');
    });

    it('GIVEN the filter menu just opened THEN arrows/Enter act on it without hovering first', () => {
        expect(menuOwnsKeys(toggleFilterMenu(closed, 'created'), false)).toBe(true);
    });

    it('GIVEN an unengaged operator hint THEN arrows/Enter are not hijacked (unchanged)', () => {
        const opHint: SuggestState = { open: true, kind: 'op', items: [{ type: 'op', label: 'tag:', hint: '', opKey: 'tag' }], active: 0 };
        expect(menuOwnsKeys(opHint, false)).toBe(false);
    });
});

describe('file-type word completion (.md / .canvas)', () => {
    const ctx = (): DeriveContext => ({ suggester: filterMenuSuggester(), dateFieldLabel: 'created', nowMs: NOW_MS });

    it('GIVEN ".ca" typed THEN the ghost completes it to .canvas', () => {
        expect(deriveSuggestions('.ca', ctx()).ghost).toBe('nvas');
    });

    it('GIVEN ".m" after other words THEN the ghost completes it to .md', () => {
        expect(deriveSuggestions('meeting notes .m', ctx()).ghost).toBe('d');
    });

    it('GIVEN ".CA" typed THEN the ghost still completes (the filter binds case-insensitively)', () => {
        expect(deriveSuggestions('.CA', ctx()).ghost).toBe('nvas');
    });

    it('GIVEN ".ca" typed THEN no menu opens (Enter keeps its normal meaning)', () => {
        expect(deriveSuggestions('.ca', ctx()).sugg.open).toBe(false);
    });

    it('GIVEN a bare "." THEN there is no ghost', () => {
        expect(deriveSuggestions('notes .', ctx()).ghost).toBe('');
    });

    it('GIVEN the full ".canvas" typed THEN there is no ghost', () => {
        expect(deriveSuggestions('.canvas', ctx()).ghost).toBe('');
    });

    it('GIVEN "readme.ca" (dot inside a word) THEN there is no ghost', () => {
        expect(deriveSuggestions('readme.ca', ctx()).ghost).toBe('');
    });

    it('GIVEN ".png" (unknown type) THEN there is no ghost', () => {
        expect(deriveSuggestions('.pn', ctx()).ghost).toBe('');
    });
});

describe('tag suggestions — committed filter pills scope the tag list', () => {
    // Effective "now" resolved locally for the pill's absolute date, mirroring
    // what PillQueryField passes in its DeriveContext.
    const scopePrefix = 'opened-after:2026-10-23';
    const app = {
        metadataTypeManager: { getAllProperties: () => ({}) },
        metadataCache: {
            getTags: () => ({ '#work': 5, '#week': 2 }),
            getFileCache: () => ({ frontmatter: {}, tags: [] }),
        },
        vault: { getMarkdownFiles: () => [], getConfig: () => [] },
    } as unknown as Parameters<SuggestEngine['build']>[0];

    function scopedSuggester() {
        const seen: string[] = [];
        const engine = new SuggestEngine().build(app, undefined, q => {
            seen.push(q);
            // Only notes passing opened-after carry #week, while #work is on
            // the unfiltered vault.
            return q.includes(scopePrefix) ? new Map([['week', 1]]) : null;
        });
        return { engine, seen };
    }

    it('GIVEN a committed opened-after pill WHEN typing # THEN only tags on matching notes are offered', () => {
        const { engine, seen } = scopedSuggester();
        const d = deriveSuggestions('#', { suggester: engine, dateFieldLabel: 'created', nowMs: NOW_MS, committedPrefix: scopePrefix });
        expect(d.sugg.items.map(i => i.label)).toEqual(['#week']);
        expect(d.sugg.items[0].hint).toBe('1 notes');
        expect(d.ghost).toBe('week');
        expect(seen).toEqual([scopePrefix]);
    });

    it('GIVEN a committed opened-after pill WHEN typing tag: THEN the value menu is scoped too', () => {
        const { engine } = scopedSuggester();
        const d = deriveSuggestions('tag:', { suggester: engine, dateFieldLabel: 'created', nowMs: NOW_MS, committedPrefix: scopePrefix });
        expect(d.sugg.items.map(i => i.label)).toEqual(['#week']);
    });

    it('GIVEN no committed filter WHEN typing # THEN the vault-wide tag list is unchanged', () => {
        const { engine, seen } = scopedSuggester();
        const d = deriveSuggestions('#', { suggester: engine, dateFieldLabel: 'created', nowMs: NOW_MS });
        expect(d.sugg.items.map(i => i.label)).toEqual(['#work', '#week']);
        expect(d.ghost).toBe('work');
        expect(seen).toEqual([]);
    });
});

describe('Enter in the search box', () => {
    const MODIFIED_ENTER = true;
    const suggester = (): SuggestEngine => {
        const app = {
            metadataTypeManager: { getAllProperties: () => ({}) },
            metadataCache: { getTags: () => ({ '#blocks-some-stuff': 2, '#blocks-other-stuff': 1 }), getFileCache: () => null },
            vault: { getMarkdownFiles: () => [{ path: 'Work/a.md', parent: { path: 'Work' } }], getConfig: () => [] },
        } as unknown as Parameters<SuggestEngine['build']>[0];
        return new SuggestEngine().build(app, { honorIgnoredFolders: false } as unknown as SeekerSettings);
    };
    const menuFor = (text: string): SuggestState =>
        deriveSuggestions(text, { suggester: suggester(), dateFieldLabel: 'created', nowMs: NOW_MS }).sugg;
    const enter = (text: string, engaged = false, accel = false) => enterAction(text, menuFor(text), engaged, accel, NOW_MS);

    it.each(['#blocks', 'tag:blocks', 'roadmap #blocks'])('GIVEN %s and only longer tags suggested WHEN Enter THEN the typed tag is committed', text => {
        expect([menuFor(text).items.length, enter(text)]).toEqual([2, { type: 'commit', op: 'tag', value: 'blocks' }]);
    });

    it.each(['#blocks', 'tag:blocks', '#', 'tag:'])('GIVEN %s and the user moved into the menu WHEN Enter THEN the highlighted tag is accepted', text => {
        expect(enter(text, true)).toEqual({ type: 'accept' });
    });

    it.each(['#', 'tag:', 'roadmap #'])('GIVEN the unfinished %s WHEN Enter THEN nothing is accepted or opened', text => {
        expect(enter(text)).toEqual({ type: 'wait' });
    });

    it.each(['#', 'tag:', 'roadmap #'])('GIVEN the unfinished %s and its menu closed WHEN Enter THEN the selected result opens', text => {
        expect(enterAction(text, { ...menuFor(text), open: false, items: [] }, false, false, NOW_MS)).toEqual({ type: 'submit' });
    });

    it.each([['#blocks', null], ['tag:blocks', null], ['path:Wo', 0], ['is:', 0]])('GIVEN the menu of %s just opened THEN the highlighted row = %s', (text, row) => {
        expect(highlightedRow(menuFor(text), false)).toBe(row);
    });

    it('GIVEN a tag menu WHEN ↓ is pressed twice THEN it goes to the first row, then the second', () => {
        const menu = menuFor('#blocks');
        const first = rowAfterArrow(menu, false, 1);
        expect([first, rowAfterArrow({ ...menu, active: first }, true, 1)]).toEqual([0, 1]);
    });

    it('GIVEN the date menu of after: WHEN ↓ is pressed THEN it goes to the second row (unchanged)', () => {
        expect(rowAfterArrow(menuFor('after:'), false, 1)).toBe(1);
    });

    it.each(['#', '#blocks'])('GIVEN %s WHEN Cmd/Ctrl+Enter THEN it opens the result (unchanged)', text => {
        expect(enter(text, false, MODIFIED_ENTER)).toEqual({ type: 'submit' });
    });

    it.each(['path:Wo', 'after:', 'is:'])('GIVEN another filter %s WHEN Enter THEN its suggestion is accepted (unchanged)', text => {
        expect(enter(text)).toEqual({ type: 'accept' });
    });

    it('GIVEN the filter menu opened over a typed tag WHEN Enter THEN its row is accepted (unchanged)', () => {
        expect(enterAction('#blocks', toggleFilterMenu(menuFor('#blocks'), 'created'), false, false, NOW_MS)).toEqual({ type: 'accept' });
    });

    it('GIVEN plain words WHEN Enter THEN the result opens (unchanged)', () => {
        expect(enter('what would be')).toEqual({ type: 'submit' });
    });

    it.each([['#blo', true], ['tag:blo', true], ['path:Wo', false], ['roadmap', false]])('GIVEN %s THEN Ctrl+Space has a tag suggestion = %s', (text, expected) => {
        expect(isTagMenu(menuFor(text))).toBe(expected);
    });
});

describe('a tag typed up to its slash', () => {
    it('GIVEN tag:area/ THEN the pill holds the tag without the slash', () => {
        expect(pillValueFor('tag', 'area/', NOW_MS)).toBe('area');
    });

    it('GIVEN tag:/ THEN it stays text', () => {
        expect(pillValueFor('tag', '/', NOW_MS)).toBeNull();
    });
});
