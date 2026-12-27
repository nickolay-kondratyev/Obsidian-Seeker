// Tests for the inline filter parser (parseQuery) and the chunk matcher
// (compileMatcher / matchesFilters).
//
// The parseQuery suite is a faithful port of the predecessor backend's
// `tests/test_query_preprocessing.py` (40 cases). The caller-merge class is
// intentionally NOT ported: Seek has no caller-provided filters — parseQuery
// only ever extracts from the raw query string. The matchesFilters suite is
// Seek-specific (the predecessor tests its filter application separately).

import { describe, it, expect } from 'vitest';
import { parseQuery, compileMatcher, matchesFilters, excludedNotePaths, notePathsWithAllPhrases, ChunkWordForms, folderScopeQuery, resolveRelativeDate, OPENED_TODAY_QUERY, OPENED_LAST_7_DAYS_QUERY } from './query-parser';
import type { Chunk, ChunkMetadata, QueryFilters, FilterContext } from './types';
import type { FolderAlias } from './folder-filter';

// "Now" for the relative-date tests: local noon 2026-10-30 (noon keeps day
// arithmetic clear of any midnight/DST edge).
const NOW_MS = new Date(2026, 9, 30, 12).getTime();

// A FilterContext stub: `created` is the date field, the named keys are
// Number-typed, and the clock is NOW_MS. Lets the typed-value tests exercise the
// parser/matcher gates the real search path resolves from app + settings.
function ctx(numericKeys: string[] = [], folderAliases: FolderAlias[] = []): FilterContext {
    return {
        dateField: { key: 'created', createdProp: 'created' },
        numericKeys: new Set(numericKeys),
        nowMs: NOW_MS,
        folderAliases,
    };
}

// ---- helpers ----

function makeChunk(over: Partial<Omit<Chunk, 'metadata'>> & { metadata?: Partial<ChunkMetadata> } = {}): Chunk {
    const { metadata: metaOver, ...rest } = over;
    const metadata: ChunkMetadata = {
        tags: [],
        aliases: [],
        created: null,
        modified: null,
        properties: {},
        ...(metaOver ?? {}),
    };
    return {
        chunk_id: 'c',
        title: 'T',
        content: 'body',
        note_path: 'Note.md',
        heading_path: [],
        start_line: 1,
        end_line: 2,
        ...rest,
        metadata,
    };
}

function filters(over: Partial<QueryFilters>): QueryFilters {
    return {
        tags: null,
        tagsMatchAll: false,
        frontmatter: null,
        includePaths: null,
        includeFolders: null,
        numeric: null,
        dateAfter: null,
        dateBefore: null,
        openedAfter: null,
        createdAfter: null,
        folderNote: false,
        fileTypes: null,
        numericTypeMismatch: null,
        exclude: null,
        requiredPhrases: null,
        frontmatterPrefixes: null,
        ...over,
    };
}

// =====================================================================
// parseQuery — ported from test_query_preprocessing.py
// =====================================================================

describe('parseQuery / baseline', () => {
    it('plain query passes through, no filters', () => {
        const { cleanedQuery, filters } = parseQuery('kubernetes deployment notes');
        expect(cleanedQuery).toBe('kubernetes deployment notes');
        expect(filters).toBeNull();
    });

    it('trims edges but leaves internal whitespace when nothing extracted', () => {
        const { cleanedQuery, filters } = parseQuery('   kubernetes   notes   ');
        expect(cleanedQuery).toBe('kubernetes   notes');
        expect(filters).toBeNull();
    });
});

describe('parseQuery / #tag', () => {
    it('simple hashtag → tag filter, not re-injected', () => {
        const { cleanedQuery, filters } = parseQuery('alex #meetings');
        expect(filters!.tags).toEqual(['meetings']);
        expect(cleanedQuery).toBe('alex');
    });

    it('hierarchical hashtag preserved, not flattened or re-injected', () => {
        const { cleanedQuery, filters } = parseQuery('alex #meetings/1x1');
        expect(filters!.tags).toEqual(['meetings/1x1']);
        expect(cleanedQuery).toBe('alex');
    });

    it('multiple hashtags', () => {
        const { filters } = parseQuery('project #meetings/1x1 #projects/active');
        expect(filters!.tags).toEqual(['meetings/1x1', 'projects/active']);
    });

    it('kebab-case hashtag captured whole, not split at the hyphen', () => {
        const { cleanedQuery, filters } = parseQuery('notes #meeting-prep');
        expect(filters!.tags).toEqual(['meeting-prep']);
        expect(cleanedQuery).toBe('notes'); // not "notes -prep"
    });

    it('kebab-case in a hierarchical hashtag segment', () => {
        const { filters } = parseQuery('#projects/code-review');
        expect(filters!.tags).toEqual(['projects/code-review']);
    });

    it('accented / non-Latin tags bind (Obsidian allows any letter)', () => {
        expect(parseQuery('notes #café').filters!.tags).toEqual(['café']);
        expect(parseQuery('notes #日本語').filters!.tags).toEqual(['日本語']);
        expect(parseQuery('#проект/задача').filters!.tags).toEqual(['проект/задача']);
    });

    it('emoji tag binds as one token (u flag, no surrogate split)', () => {
        expect(parseQuery('done #🎉').filters!.tags).toEqual(['🎉']);
    });

    it('a tag terminates at trailing punctuation (#café. → café)', () => {
        const { cleanedQuery, filters } = parseQuery('the #café. opened');
        expect(filters!.tags).toEqual(['café']);
        expect(cleanedQuery).toBe('the . opened');
    });
});

describe('parseQuery / tag: prefix', () => {
    it('tag:#x', () => {
        const { cleanedQuery, filters } = parseQuery('alex tag:#meetings/1x1');
        expect(filters!.tags).toEqual(['meetings/1x1']);
        expect(cleanedQuery).toBe('alex');
    });

    it('tag:x (no hash)', () => {
        const { filters } = parseQuery('alex tag:meetings/1x1');
        expect(filters!.tags).toEqual(['meetings/1x1']);
    });

    it('tag: and #tag mixed', () => {
        const { filters } = parseQuery('alex tag:#meetings #projects');
        expect(filters!.tags).toEqual(['meetings', 'projects']);
    });

    it('tag: with a kebab-case value', () => {
        const { filters } = parseQuery('alex tag:code-review');
        expect(filters!.tags).toEqual(['code-review']);
    });
});

describe('parseQuery / leading token boundary (audit R2 #9)', () => {
    it('a pasted URL fragment is not parsed as a #tag filter', () => {
        const { cleanedQuery, filters } = parseQuery('see https://example.com/page#fragment');
        expect(filters).toBeNull();
        expect(cleanedQuery).toBe('see https://example.com/page#fragment');
    });

    it('"montag:meeting" does not bind tag:meeting mid-word', () => {
        const { cleanedQuery, filters } = parseQuery('montag:meeting notes');
        expect(filters).toBeNull();
        expect(cleanedQuery).toBe('montag:meeting notes');
    });

    it('a real #tag still binds right after the mid-word non-match', () => {
        const { cleanedQuery, filters } = parseQuery('montag:meeting #meetings');
        expect(filters!.tags).toEqual(['meetings']);
        expect(cleanedQuery).toBe('montag:meeting');
    });
});

describe('parseQuery / adjacent filters with no separating whitespace (audit R2 review-2 #1)', () => {
    it('two bracket filters concatenated with zero space both bind', () => {
        const { cleanedQuery, filters } = parseQuery('[context:work][pageType:task]');
        expect(filters!.frontmatter).toEqual({ context: 'work', pageType: 'task' });
        expect(cleanedQuery).toBe('');
    });

    it('a comparison bracket directly followed by a substring bracket both bind', () => {
        const { filters } = parseQuery('[price>50][pageType:task]', ctx(['price']));
        expect(filters!.numeric).toEqual([{ key: 'price', op: '>', value: 50 }]);
        expect(filters!.frontmatter).toEqual({ pageType: 'task' });
    });

    it('a hashtag directly followed by a bracket filter both bind', () => {
        const { filters } = parseQuery('#tag[key:value]');
        expect(filters!.tags).toEqual(['tag']);
        expect(filters!.frontmatter).toEqual({ key: 'value' });
    });

    it('three bracket filters chained with zero space all bind', () => {
        const { filters } = parseQuery('[a:b][c:d][e:f]');
        expect(filters!.frontmatter).toEqual({ a: 'b', c: 'd', e: 'f' });
    });
});

describe('parseQuery / [key:value] frontmatter', () => {
    it('simple property, bracket consumed', () => {
        const { cleanedQuery, filters } = parseQuery('alex [context:work]');
        expect(filters!.frontmatter).toEqual({ context: 'work' });
        expect(cleanedQuery).toBe('alex');
    });

    it('preserves key case', () => {
        const { filters } = parseQuery('alex [Context:work]');
        expect(filters!.frontmatter).toEqual({ Context: 'work' });
    });

    it('preserves camelCase key', () => {
        const { filters } = parseQuery('alex [pageType:Daily]');
        expect(filters!.frontmatter).toEqual({ pageType: 'Daily' });
    });

    it('kebab-case frontmatter key', () => {
        const { filters } = parseQuery('alex [my-field:work]');
        expect(filters!.frontmatter).toEqual({ 'my-field': 'work' });
    });

    it('value with internal space', () => {
        const { filters } = parseQuery('notes [context:my work]');
        expect(filters!.frontmatter).toEqual({ context: 'my work' });
    });

    it('multiple properties', () => {
        const { filters } = parseQuery('[context:work] [pageType:meeting]');
        expect(filters!.frontmatter).toEqual({ context: 'work', pageType: 'meeting' });
    });

    it('quoted value keeps quotes for the matcher (exact-mode signal)', () => {
        const { filters } = parseQuery('hotels [placeLoc:"Los Angeles"]');
        expect(filters!.frontmatter).toEqual({ placeLoc: '"Los Angeles"' });
    });
});

describe('parseQuery / date filters (before:/after:)', () => {
    it('after: extracts a lower bound', () => {
        const { cleanedQuery, filters } = parseQuery('alex after:2026-04-01', ctx());
        expect(filters!.dateAfter).toBe('2026-04-01');
        expect(filters!.dateBefore).toBeNull();
        expect(filters!.frontmatter).toBeNull();
        expect(cleanedQuery).toBe('alex');
    });

    it('before: extracts an upper bound', () => {
        const { filters } = parseQuery('alex before:2026-05-01', ctx());
        expect(filters!.dateBefore).toBe('2026-05-01');
        expect(filters!.dateAfter).toBeNull();
    });

    it('after: + before: combine into a range', () => {
        const { filters } = parseQuery('after:2026-01-01 before:2026-06-28', ctx());
        expect(filters!.dateAfter).toBe('2026-01-01');
        expect(filters!.dateBefore).toBe('2026-06-28');
    });

    it('no ctx (ad-hoc) still parses before:/after: (permissive default)', () => {
        const { filters } = parseQuery('after:2026-04-01');
        expect(filters!.dateAfter).toBe('2026-04-01');
    });

    it('the old [created:>X] bracket date syntax is gone — now a type mismatch', () => {
        // `created` is not a Number property, so the comparison is unsatisfiable
        // (D2 removed the date pseudo-keys; D3 governs the fallout).
        const { filters } = parseQuery('[created:>2026-04-01]', ctx());
        expect(filters!.dateAfter).toBeNull();
        expect(filters!.numericTypeMismatch).toEqual(['created']);
    });

    it('created without operator is frontmatter equality (substring branch)', () => {
        const { filters } = parseQuery('[created:2026-04-01]', ctx());
        expect(filters!.frontmatter).toEqual({ created: '2026-04-01' });
        expect(filters!.dateAfter).toBeNull();
        expect(filters!.dateBefore).toBeNull();
    });
});

describe('parseQuery / numeric filters', () => {
    it('colon-less comparison on a Number key', () => {
        const { cleanedQuery, filters } = parseQuery('rapha [price>50]', ctx(['price']));
        expect(filters!.numeric).toEqual([{ key: 'price', op: '>', value: 50 }]);
        expect(filters!.frontmatter).toBeNull();
        expect(cleanedQuery).toBe('rapha');
    });

    it('whitespace and colon are both tolerated', () => {
        expect(parseQuery('[price > 50]', ctx(['price'])).filters!.numeric).toEqual([{ key: 'price', op: '>', value: 50 }]);
        expect(parseQuery('[price:>50]', ctx(['price'])).filters!.numeric).toEqual([{ key: 'price', op: '>', value: 50 }]);
        expect(parseQuery('[price : > 50]', ctx(['price'])).filters!.numeric).toEqual([{ key: 'price', op: '>', value: 50 }]);
    });

    it('all three operators, value coerced to number', () => {
        expect(parseQuery('[price<200]', ctx(['price'])).filters!.numeric).toEqual([{ key: 'price', op: '<', value: 200 }]);
        expect(parseQuery('[price=160]', ctx(['price'])).filters!.numeric).toEqual([{ key: 'price', op: '=', value: 160 }]);
        expect(parseQuery('[price=50.00]', ctx(['price'])).filters!.numeric).toEqual([{ key: 'price', op: '=', value: 50 }]);
    });

    it('comparison on a non-Number key is a type mismatch, NOT substring (D3)', () => {
        const { filters } = parseQuery('[pageType<notes]', ctx(['price']));
        expect(filters!.numericTypeMismatch).toEqual(['pageType']);
        expect(filters!.numeric).toBeNull();
        expect(filters!.frontmatter).toBeNull(); // never falls back to substring
    });

    it('a non-numeric literal on a Number key is also a mismatch', () => {
        const { filters } = parseQuery('[price>abc]', ctx(['price']));
        expect(filters!.numericTypeMismatch).toEqual(['price']);
        expect(filters!.numeric).toBeNull();
    });

    it('substring [key:value] is untouched by the comparison branch', () => {
        const { filters } = parseQuery('[context:work]', ctx(['price']));
        expect(filters!.frontmatter).toEqual({ context: 'work' });
        expect(filters!.numeric).toBeNull();
        expect(filters!.numericTypeMismatch).toBeNull();
    });

    it('an operator not adjacent to the key stays a substring value', () => {
        const { filters } = parseQuery('[note:a>b]', ctx(['price']));
        expect(filters!.frontmatter).toEqual({ note: 'a>b' });
        expect(filters!.numeric).toBeNull();
    });

    it('no ctx (ad-hoc) treats any comparison key as numeric (permissive)', () => {
        const { filters } = parseQuery('[price>50]');
        expect(filters!.numeric).toEqual([{ key: 'price', op: '>', value: 50 }]);
        expect(filters!.numericTypeMismatch).toBeNull();
    });
});

describe('parseQuery / path:', () => {
    it('simple path', () => {
        const { cleanedQuery, filters } = parseQuery('alex path:Notes/Work/Meetings');
        expect(filters!.includePaths).toEqual(['Notes/Work/Meetings']);
        expect(cleanedQuery).toBe('alex');
    });

    it('path terminates at whitespace', () => {
        const { cleanedQuery, filters } = parseQuery('path:Notes/Work meetings');
        expect(filters!.includePaths).toEqual(['Notes/Work']);
        expect(cleanedQuery).toBe('meetings');
    });

    it('multiple paths', () => {
        const { filters } = parseQuery('path:Notes/A path:Notes/B');
        expect(filters!.includePaths).toEqual(['Notes/A', 'Notes/B']);
    });

    it('quoted path allows spaces (Obsidian path:"Daily notes/2022-07")', () => {
        const { cleanedQuery, filters } = parseQuery('standup path:"Daily notes/2022-07"');
        expect(filters!.includePaths).toEqual(['Daily notes/2022-07']); // quotes stripped
        expect(cleanedQuery).toBe('standup');
    });

    it('quoted path keeps the trailing glob and binds the rest as text', () => {
        const { cleanedQuery, filters } = parseQuery('path:"My Folder/*" notes');
        expect(filters!.includePaths).toEqual(['My Folder/*']);
        expect(cleanedQuery).toBe('notes');
    });
});

describe('parseQuery / combinations', () => {
    it('tag + property + path, only free text remains', () => {
        const { cleanedQuery, filters } = parseQuery('alex [context:work] #meetings/1x1 path:Notes/Work');
        expect(filters!.tags).toEqual(['meetings/1x1']);
        expect(filters!.frontmatter).toEqual({ context: 'work' });
        expect(filters!.includePaths).toEqual(['Notes/Work']);
        expect(cleanedQuery).toBe('alex');
    });

    it('date + tag', () => {
        const { filters } = parseQuery('alex after:2026-04-01 #meetings/1x1', ctx());
        expect(filters!.dateAfter).toBe('2026-04-01');
        expect(filters!.tags).toEqual(['meetings/1x1']);
    });

    it('numeric + tag + path', () => {
        const { cleanedQuery, filters } = parseQuery('rapha [price<200] #brands path:Notes/Gear', ctx(['price']));
        expect(filters!.numeric).toEqual([{ key: 'price', op: '<', value: 200 }]);
        expect(filters!.tags).toEqual(['brands']);
        expect(filters!.includePaths).toEqual(['Notes/Gear']);
        expect(cleanedQuery).toBe('rapha');
    });
});

describe('parseQuery / negation (-term)', () => {
    it('single -term → exclude token, stripped from cleaned query', () => {
        const { cleanedQuery, filters } = parseQuery('meeting -work');
        expect(filters!.exclude).toEqual(['work']);
        expect(cleanedQuery).toBe('meeting');
    });

    it('multiple -term stack', () => {
        const { cleanedQuery, filters } = parseQuery('meeting -work -meetup');
        expect(filters!.exclude).toEqual(['work', 'meetup']);
        expect(cleanedQuery).toBe('meeting');
    });

    it('negation lowercases the token', () => {
        const { filters } = parseQuery('notes -Work');
        expect(filters!.exclude).toEqual(['work']);
    });

    it('mid-word hyphen is NOT negation (covid-19 stays text)', () => {
        const { cleanedQuery, filters } = parseQuery('covid-19 cases');
        expect(filters).toBeNull();
        expect(cleanedQuery).toBe('covid-19 cases');
    });

    it('stop-word negation is a no-op (-the → no exclude, left as text)', () => {
        const { cleanedQuery, filters } = parseQuery('report -the');
        expect(filters).toBeNull();
        expect(cleanedQuery).toBe('report -the');
    });

    it('negated operator forms are dropped (no-op), never inverted to positive', () => {
        // -#tag must NOT become a positive #tag filter; deferred → dropped.
        const a = parseQuery('notes -#meetings');
        expect(a.filters).toBeNull();
        expect(a.cleanedQuery).toBe('notes');
        const b = parseQuery('notes -path:Work');
        expect(b.filters).toBeNull();
        expect(b.cleanedQuery).toBe('notes');
    });

    it('hyphenated negation splits into tokens, plus the glued compound (shared seekerTokenize)', () => {
        // seekerTokenize is now the shared tokenizer (audit R2 #11): hyphen is
        // glue punctuation, so "foo-bar" additively emits the joined "foobar"
        // alongside the split "foo"/"bar" — exactly as it would on the BM25
        // query side (bm25.ts distinctQueryTerms), so a doc indexed under the
        // compound form is excludable too.
        const { filters } = parseQuery('x -foo-bar');
        expect(filters!.exclude).toEqual(['foo', 'bar', 'foobar']);
    });

    it('combines with other operators', () => {
        const { cleanedQuery, filters } = parseQuery('alex #meetings -draft');
        expect(filters!.tags).toEqual(['meetings']);
        expect(filters!.exclude).toEqual(['draft']);
        expect(cleanedQuery).toBe('alex');
    });

    it('negation-only query yields empty cleaned text + exclude filter', () => {
        const { cleanedQuery, filters } = parseQuery('-work');
        expect(cleanedQuery).toBe('');
        expect(filters!.exclude).toEqual(['work']);
    });

    it('negation shares the pipeline depluralizer (audit R2 #11: -cat now folds like a query term)', () => {
        const { filters } = parseQuery('x -cat');
        expect(filters!.exclude).toEqual(['cat']);
    });

    it('negation shares the pipeline diacritic fold (-café → cafe)', () => {
        const { filters } = parseQuery('x -café');
        expect(filters!.exclude).toEqual(['cafe']);
    });
});

describe('parseQuery / filter:word', () => {
    it.each(['filter:Budget', 'Filter:budget', 'f:budget', 'F:BUDGET'])('%s requires the word, case-insensitively, and leaves the text', token => {
        const { cleanedQuery, filters } = parseQuery(`plan ${token} notes`);
        expect([cleanedQuery, filters!.requiredPhrases]).toEqual(['plan notes', [' budget ']]);
    });

    it('a stop-word is required too, not ignored', () => {
        expect(parseQuery('f:the').filters!.requiredPhrases).toEqual([' the ']);
    });

    it('a dash inside a quoted value belongs to the value, not to an exclusion', () => {
        const { cleanedQuery, filters } = parseQuery('f:"rm -rf" linux -draft');
        expect([cleanedQuery, filters!.requiredPhrases, filters!.exclude]).toEqual(['linux', [' rm rf '], ['draft']]);
    });

    it.each(['f:', 'f:++', 'F:\\Vault\\a.md', 'pdf:budget'])('%s stays text', raw => {
        expect(parseQuery(raw)).toEqual({ cleanedQuery: raw, filters: null });
    });
});

describe('notePathsWithAllPhrases', () => {
    it.each([
        ['thesis', 'Two theses compared'],
        ['countries', 'One country only'],
        ['analysis', 'ANALYSES of data'],
        ['cafe', 'ガイド: the Café'],
        ['às', 'às vezes'],
        ['İstanbul', 'trip to istanbul'],
        ['プラン', '東京 プラン'],
        ['a', 'only a word'],
        ['369', 'tickets 369 and 370'],
        ['box', 'two boxes'],
        ['class', 'all classes'],
        ['movie', 'old movies'],
        ['oasis', 'green oases'],
        ['this', 'and this too'],
        ['y', 'x or y'],
    ])('f:%s passes a note with the text "%s"', (word, body) => {
        const chunk = makeChunk({ note_path: 'n.md', title: '' });
        const phrases = parseQuery(`f:${word}`).filters!.requiredPhrases!;
        expect([...notePathsWithAllPhrases([chunk], phrases, () => body)]).toEqual(['n.md']);
    });
});

describe('GIVEN word forms kept from an earlier query', () => {
    const chunk = makeChunk({ note_path: 'n.md', title: 'Plan' });
    const phrases = (word: string) => parseQuery(`f:${word}`).filters!.requiredPhrases!;

    it('WHEN the earlier phrase was not in the text THEN a later one is still found', () => {
        const forms = new ChunkWordForms();
        notePathsWithAllPhrases([chunk], phrases('zebra'), () => 'red apple', forms);
        expect([...notePathsWithAllPhrases([chunk], phrases('apple'), () => 'red apple', forms)]).toEqual(['n.md']);
    });

    it('WHEN the body was missing the first time THEN the note is judged with it later', () => {
        const forms = new ChunkWordForms();
        notePathsWithAllPhrases([chunk], phrases('plan'), () => undefined, forms);
        excludedNotePaths([chunk], ['apple'], () => undefined, forms);
        expect([notePathsWithAllPhrases([chunk], phrases('apple'), () => 'red apple', forms).size,
            excludedNotePaths([chunk], ['apple'], () => 'red apple', forms).size]).toEqual([1, 1]);
    });
});

describe('excludedNotePaths (note-level, token match)', () => {
    // Bodies are supplied via getBody(chunkId) since the v8 frame-lite split.
    // Map by chunk_id (unique per fixture, as in prod) → the chunk's content.
    const getBody = (cs: Chunk[]) => {
        const m = new Map(cs.map(c => [c.chunk_id, c.content]));
        return (id: string): string | undefined => m.get(id);
    };

    it('excludes a note whose content contains the token', () => {
        const chunks = [
            makeChunk({ chunk_id: 'a', note_path: 'A.md', content: 'about work stuff' }),
            makeChunk({ chunk_id: 'b', note_path: 'B.md', content: 'about play stuff' }),
        ];
        const out = excludedNotePaths(chunks, ['work'], getBody(chunks));
        expect(out.has('A.md')).toBe(true);
        expect(out.has('B.md')).toBe(false);
    });

    it('token match, not substring (work ≠ workout/network)', () => {
        const chunks = [makeChunk({ note_path: 'A.md', content: 'my workout and network' })];
        expect(excludedNotePaths(chunks, ['work'], getBody(chunks)).size).toBe(0);
    });

    it('excludes whole note when ANY chunk matches (note-level)', () => {
        const chunks = [
            makeChunk({ chunk_id: 'a1', note_path: 'A.md', content: 'intro text' }),
            makeChunk({ chunk_id: 'a2', note_path: 'A.md', content: 'deadline work item' }),
        ];
        expect(excludedNotePaths(chunks, ['work'], getBody(chunks)).has('A.md')).toBe(true);
    });

    it('matches the title too', () => {
        const chunks = [makeChunk({ note_path: 'Work Log.md', title: 'Work Log', content: 'body' })];
        expect(excludedNotePaths(chunks, ['work'], getBody(chunks)).has('Work Log.md')).toBe(true);
    });

    it('any of multiple tokens triggers exclusion (OR across exclude terms)', () => {
        const chunks = [
            makeChunk({ chunk_id: 'a', note_path: 'A.md', content: 'has draft only' }),
            makeChunk({ chunk_id: 'b', note_path: 'B.md', content: 'clean note' }),
        ];
        const out = excludedNotePaths(chunks, ['work', 'draft'], getBody(chunks));
        expect(out.has('A.md')).toBe(true);
        expect(out.has('B.md')).toBe(false);
    });

    it('empty exclude list excludes nothing', () => {
        const chunks = [makeChunk({ note_path: 'A.md', content: 'work' })];
        expect(excludedNotePaths(chunks, [], getBody(chunks)).size).toBe(0);
    });

    it('-cat (end to end) suppresses a note that only contains the plural "cats" (audit R2 #11)', () => {
        const { filters } = parseQuery('meeting -cat');
        const chunks = [makeChunk({ note_path: 'A.md', content: 'I love cats' })];
        const out = excludedNotePaths(chunks, filters!.exclude!, getBody(chunks));
        expect(out.has('A.md')).toBe(true);
    });
});

describe('parseQuery / malformed → plain text', () => {
    it('unclosed bracket', () => {
        const { cleanedQuery, filters } = parseQuery('alex [unclosed');
        expect(filters).toBeNull();
        expect(cleanedQuery).toBe('alex [unclosed');
    });

    it('empty bracket value', () => {
        const { cleanedQuery, filters } = parseQuery('alex [empty:]');
        expect(filters).toBeNull();
        expect(cleanedQuery).toBe('alex [empty:]');
    });

    it('path: with no value', () => {
        const { cleanedQuery, filters } = parseQuery('alex path: meetings');
        expect(filters).toBeNull();
        expect(cleanedQuery).toBe('alex path: meetings');
    });

    it('tag: with no value', () => {
        const { cleanedQuery, filters } = parseQuery('alex tag: meetings');
        expect(filters).toBeNull();
        expect(cleanedQuery).toBe('alex tag: meetings');
    });
});

describe('parseQuery / cleaned query', () => {
    it('all structural tokens stripped, no re-injection', () => {
        const { cleanedQuery } = parseQuery('alex [context:work] path:Notes #meetings/1x1');
        expect(cleanedQuery).toBe('alex');
    });

    it('filter-only query yields empty cleaned text', () => {
        const { cleanedQuery, filters } = parseQuery('[context:work] #meetings');
        expect(cleanedQuery).toBe('');
        expect(filters!.frontmatter).toEqual({ context: 'work' });
        expect(filters!.tags).toEqual(['meetings']);
    });

    it('tagsMatchAll defaults to false (OR semantics in v1)', () => {
        const { filters } = parseQuery('#a #b');
        expect(filters!.tagsMatchAll).toBe(false);
    });
});

// =====================================================================
// matchesFilters / compileMatcher — Seek-specific filter application
// =====================================================================

describe('matchesFilters / tags (prefix, OR)', () => {
    it('parent filter matches child tag', () => {
        const c = makeChunk({ metadata: { tags: ['meetings/1x1'] } });
        expect(matchesFilters(c, filters({ tags: ['meetings'] }))).toBe(true);
    });

    it('exact tag matches', () => {
        const c = makeChunk({ metadata: { tags: ['projects'] } });
        expect(matchesFilters(c, filters({ tags: ['projects'] }))).toBe(true);
    });

    it('a filter matches a longer tag that starts with it (meeting vs meetings)', () => {
        const c = makeChunk({ metadata: { tags: ['meetings'] } });
        expect(matchesFilters(c, filters({ tags: ['meeting'] }))).toBe(true);
    });

    it('a nested filter matches a longer last segment (1x1 vs 1x1s)', () => {
        const c = makeChunk({ metadata: { tags: ['meetings/1x1s'] } });
        expect(matchesFilters(c, filters({ tags: ['meetings/1x1'] }))).toBe(true);
    });

    it('a tag shorter than the filter does NOT match (meetings vs meeting)', () => {
        const c = makeChunk({ metadata: { tags: ['meeting'] } });
        expect(matchesFilters(c, filters({ tags: ['meetings'] }))).toBe(false);
    });

    it('OR across multiple filter tags', () => {
        const c = makeChunk({ metadata: { tags: ['projects'] } });
        expect(matchesFilters(c, filters({ tags: ['meetings', 'projects'] }))).toBe(true);
    });

    it('# prefix on chunk tag is normalized away', () => {
        const c = makeChunk({ metadata: { tags: ['#meetings'] } });
        expect(matchesFilters(c, filters({ tags: ['meetings'] }))).toBe(true);
    });

    it('tagsMatchAll = AND semantics', () => {
        const one = makeChunk({ metadata: { tags: ['a'] } });
        const both = makeChunk({ metadata: { tags: ['a', 'b'] } });
        const f = filters({ tags: ['a', 'b'], tagsMatchAll: true });
        expect(matchesFilters(one, f)).toBe(false);
        expect(matchesFilters(both, f)).toBe(true);
    });
});

describe('matchesFilters / path globs', () => {
    const c = makeChunk({ note_path: 'Notes/Work/standup.md' });

    it('trailing /* matches', () => {
        expect(matchesFilters(c, filters({ includePaths: ['Notes/Work/*'] }))).toBe(true);
    });

    it('no-wildcard pattern matches nothing (documented fnmatch quirk)', () => {
        expect(matchesFilters(c, filters({ includePaths: ['Notes/Work'] }))).toBe(false);
    });

    it('top-level glob matches', () => {
        expect(matchesFilters(c, filters({ includePaths: ['Notes/*'] }))).toBe(true);
    });

    it('*/pattern fallback matches a nested path', () => {
        const nested = makeChunk({ note_path: 'Vault/Notes/Tasks/a.md' });
        expect(matchesFilters(nested, filters({ includePaths: ['Notes/Tasks/*'] }))).toBe(true);
    });

    it('non-matching path rejected', () => {
        expect(matchesFilters(c, filters({ includePaths: ['Personal/*'] }))).toBe(false);
    });
});

describe('matchesFilters / frontmatter (Obsidian-style: substring + wikilink + quoted-exact)', () => {
    const c = makeChunk({ metadata: { properties: { context: 'work', pageType: 'meeting' } } });

    it('exact value matches', () => {
        expect(matchesFilters(c, filters({ frontmatter: { context: 'work' } }))).toBe(true);
    });

    it('case-insensitive value', () => {
        expect(matchesFilters(c, filters({ frontmatter: { context: 'Work' } }))).toBe(true);
    });

    it('non-matching value rejected', () => {
        expect(matchesFilters(c, filters({ frontmatter: { context: 'personal' } }))).toBe(false);
    });

    it('missing key rejected', () => {
        expect(matchesFilters(c, filters({ frontmatter: { status: 'open' } }))).toBe(false);
    });

    it('all keys must match (AND across frontmatter)', () => {
        expect(matchesFilters(c, filters({ frontmatter: { context: 'work', pageType: 'daily' } }))).toBe(false);
    });

    // ---- Obsidian-style substring (default, unquoted) ----
    it('substring of value matches by default', () => {
        const h = makeChunk({ metadata: { properties: { placeType: 'accommodations' } } });
        expect(matchesFilters(h, filters({ frontmatter: { placeType: 'accom' } }))).toBe(true);
    });

    it('substring that is absent still rejects', () => {
        const h = makeChunk({ metadata: { properties: { placeType: 'accommodations' } } });
        expect(matchesFilters(h, filters({ frontmatter: { placeType: 'restaurant' } }))).toBe(false);
    });

    // ---- wikilink-aware (the placeLoc gotcha) ----
    it('plain wikilink value matches unbracketed query', () => {
        const h = makeChunk({ metadata: { properties: { placeLoc: '[[Los Angeles]]' } } });
        expect(matchesFilters(h, filters({ frontmatter: { placeLoc: 'Los Angeles' } }))).toBe(true);
    });

    it('aliased wikilink matches either target or alias', () => {
        const h = makeChunk({ metadata: { properties: { when: '[[2026-05-31|May 31]]' } } });
        expect(matchesFilters(h, filters({ frontmatter: { when: '2026-05-31' } }))).toBe(true);
        expect(matchesFilters(h, filters({ frontmatter: { when: 'May 31' } }))).toBe(true);
    });

    // ---- double-quoted = whole-value exact ----
    it('quoted value forces exact match (partial rejected)', () => {
        expect(matchesFilters(c, filters({ frontmatter: { context: '"wor"' } }))).toBe(false);
        expect(matchesFilters(c, filters({ frontmatter: { context: '"work"' } }))).toBe(true);
    });

    it('quoted exact still sees through wikilinks', () => {
        const h = makeChunk({ metadata: { properties: { placeLoc: '[[Los Angeles]]' } } });
        expect(matchesFilters(h, filters({ frontmatter: { placeLoc: '"Los Angeles"' } }))).toBe(true);
    });
});

describe('matchesFilters / dates (day-inclusive, missing→reject)', () => {
    const c = makeChunk({ metadata: { created: '2026-05-16', modified: '2026-05-19' } });

    it('after: passes when on/after the bound', () => {
        expect(matchesFilters(c, filters({ dateAfter: '2026-05-01' }), ctx())).toBe(true);
        expect(matchesFilters(c, filters({ dateAfter: '2026-05-16' }), ctx())).toBe(true); // inclusive of the day itself
    });

    it('after: rejects when before the bound', () => {
        expect(matchesFilters(c, filters({ dateAfter: '2026-06-01' }), ctx())).toBe(false);
    });

    it('before: passes when on/before the bound', () => {
        expect(matchesFilters(c, filters({ dateBefore: '2026-05-20' }), ctx())).toBe(true);
        expect(matchesFilters(c, filters({ dateBefore: '2026-05-16' }), ctx())).toBe(true); // inclusive of the day itself
    });

    it('before: rejects when after the bound', () => {
        expect(matchesFilters(c, filters({ dateBefore: '2026-05-10' }), ctx())).toBe(false);
    });

    it('before: includes a same-day afternoon timestamp (the inclusivity fix)', () => {
        const afternoon = makeChunk({ metadata: { created: '2026-05-16T15:30:00' } });
        expect(matchesFilters(afternoon, filters({ dateBefore: '2026-05-16' }), ctx())).toBe(true);
    });

    it('before: includes a same-day LATE-EVENING timestamp (local-time-consistent boundary)', () => {
        // Regression for a UTC-anchored `before:` bound vs a local-time property
        // parse: an evening event would fall on the *next* UTC calendar day and
        // get rejected west of UTC even though it's still the same local day.
        // Both sides must live in the same (local) frame.
        const evening = makeChunk({ metadata: { created: '2026-05-16T23:45:00' } });
        expect(matchesFilters(evening, filters({ dateBefore: '2026-05-16' }), ctx())).toBe(true);
    });

    it('before: a bare year covers the whole year', () => {
        const dec = makeChunk({ metadata: { created: '2026-12-31' } });
        expect(matchesFilters(dec, filters({ dateBefore: '2026' }), ctx())).toBe(true);
        const next = makeChunk({ metadata: { created: '2027-01-01' } });
        expect(matchesFilters(next, filters({ dateBefore: '2026' }), ctx())).toBe(false);
    });

    it('missing date rejects a date filter', () => {
        const noDate = makeChunk({ metadata: { created: null, modified: null } });
        expect(matchesFilters(noDate, filters({ dateAfter: '2026-01-01' }), ctx())).toBe(false);
    });

    it('the date field follows ctx.dateField (modified vs created)', () => {
        const onModified: FilterContext = { ...ctx(), dateField: { key: 'modified', createdProp: 'created' } };
        // created 05-16, modified 05-19 → after:05-18 passes on modified, fails on created.
        expect(matchesFilters(c, filters({ dateAfter: '2026-05-18' }), onModified)).toBe(true);
        expect(matchesFilters(c, filters({ dateAfter: '2026-05-18' }), ctx())).toBe(false);
    });

    it('NO filename-date fallback (D4): a dated filename with no property is rejected', () => {
        const dailyNote = makeChunk({ note_path: 'Daily/2026-05-16.md', metadata: { created: null, modified: null } });
        expect(matchesFilters(dailyNote, filters({ dateAfter: '2026-01-01' }), ctx())).toBe(false);
    });
});

describe('matchesFilters / numeric (value-inclusive, missing→reject)', () => {
    const c = makeChunk({ metadata: { properties: { price: '160', importance: '3' } } });

    it('> is inclusive of the bound', () => {
        expect(matchesFilters(c, filters({ numeric: [{ key: 'price', op: '>', value: 160 }] }))).toBe(true);
        expect(matchesFilters(c, filters({ numeric: [{ key: 'price', op: '>', value: 161 }] }))).toBe(false);
    });

    it('< is inclusive of the bound', () => {
        expect(matchesFilters(c, filters({ numeric: [{ key: 'price', op: '<', value: 160 }] }))).toBe(true);
        expect(matchesFilters(c, filters({ numeric: [{ key: 'price', op: '<', value: 159 }] }))).toBe(false);
    });

    it('= is exact (post-coercion)', () => {
        expect(matchesFilters(c, filters({ numeric: [{ key: 'price', op: '=', value: 160 }] }))).toBe(true);
        expect(matchesFilters(c, filters({ numeric: [{ key: 'price', op: '=', value: 16 }] }))).toBe(false);
    });

    it('coerces a quoted / messy stored value', () => {
        const q = makeChunk({ metadata: { properties: { price: '"299.00"' } } });
        expect(matchesFilters(q, filters({ numeric: [{ key: 'price', op: '=', value: 299 }] }))).toBe(true);
        const bad = makeChunk({ metadata: { properties: { price: '197, 344, 218' } } });
        expect(matchesFilters(bad, filters({ numeric: [{ key: 'price', op: '>', value: 1 }] }))).toBe(false); // NaN → reject
    });

    it('missing key rejects', () => {
        const none = makeChunk({ metadata: { properties: {} } });
        expect(matchesFilters(none, filters({ numeric: [{ key: 'price', op: '>', value: 1 }] }))).toBe(false);
    });

    it('numericTypeMismatch makes the whole query reject everything (D3)', () => {
        const f = filters({ numericTypeMismatch: ['pageType'], tags: null });
        expect(matchesFilters(c, f)).toBe(false);
        // even a chunk that would satisfy every OTHER clause is rejected:
        const f2 = filters({ frontmatter: { price: '160' }, numericTypeMismatch: ['pageType'] });
        expect(matchesFilters(c, f2)).toBe(false);
    });
});

describe('matchesFilters / combined predicates (AND across filter types)', () => {
    const c = makeChunk({
        note_path: 'Notes/Work/q2.md',
        metadata: { tags: ['projects'], properties: { context: 'work', price: '120' }, created: '2026-05-16' },
    });

    it('all conditions satisfied', () => {
        const f = filters({
            tags: ['projects'], frontmatter: { context: 'work' }, dateAfter: '2026-05-01',
            numeric: [{ key: 'price', op: '<', value: 200 }], includePaths: ['Notes/*'],
        });
        expect(matchesFilters(c, f, ctx(['price']))).toBe(true);
    });

    it('one failing condition fails the whole match', () => {
        const f = filters({ tags: ['projects'], numeric: [{ key: 'price', op: '>', value: 200 }] });
        expect(matchesFilters(c, f, ctx(['price']))).toBe(false);
    });
});

describe('compileMatcher is reusable across chunks', () => {
    it('returns a closure applied to many chunks', () => {
        const m = compileMatcher(filters({ tags: ['meetings'] }));
        expect(m(makeChunk({ metadata: { tags: ['meetings/1x1'] } }))).toBe(true);
        expect(m(makeChunk({ metadata: { tags: ['projects'] } }))).toBe(false);
    });
});

// ── v10 query-side silent-zero fixes (audit R2 #3/#4 + case-sensitive keys) ──

describe('parseQuery / unparseable date values fall through as text (audit R2 #4)', () => {
    it('after:yesterday binds NO filter and stays searchable text', () => {
        // Pre-fix: the token was stripped from the text AND compiled to a null
        // bound — deleted from both channels.
        const { cleanedQuery, filters } = parseQuery('standup after:yesterday', ctx());
        expect(filters).toBeNull();
        expect(cleanedQuery).toBe('standup after:yesterday');
    });

    it('before:not-a-date likewise', () => {
        const { cleanedQuery, filters } = parseQuery('report before:soon', ctx());
        expect(filters).toBeNull();
        expect(cleanedQuery).toBe('report before:soon');
    });

    it('a parseable date still binds (guard is validation, not a regression)', () => {
        const { filters } = parseQuery('after:2026-04-01', ctx());
        expect(filters!.dateAfter).toBe('2026-04-01');
    });

    // 2026-07-02 review: endBoundMs's day-branch used the numeric-args Date
    // constructor, which NORMALIZES an out-of-range month/day (e.g. month 13
    // rolls into next January) instead of rejecting it like the old
    // Date.parse-based code did — so a typo'd before:/after: bound would
    // silently bind to the wrong date instead of falling through as text.
    it('before:2026-13-01 (typo month) falls through as text, does not bind', () => {
        const { cleanedQuery, filters } = parseQuery('report before:2026-13-01', ctx());
        expect(filters).toBeNull();
        expect(cleanedQuery).toBe('report before:2026-13-01');
    });

    it('after:2026-01-32 (out-of-range day) falls through as text, does not bind', () => {
        const { cleanedQuery, filters } = parseQuery('report after:2026-01-32', ctx());
        expect(filters).toBeNull();
        expect(cleanedQuery).toBe('report after:2026-01-32');
    });
});

describe('resolveRelativeDate', () => {
    const at = (y: number, monthIndex: number, d: number): number => new Date(y, monthIndex, d, 12).getTime();

    it('7d resolves to today minus 7 days', () => {
        expect(resolveRelativeDate('7d', NOW_MS)).toBe('2026-10-23');
    });

    it('0d resolves to today', () => {
        expect(resolveRelativeDate('0d', NOW_MS)).toBe('2026-10-30');
    });

    it('a day span crosses a month and year boundary', () => {
        expect(resolveRelativeDate('10d', at(2026, 0, 5))).toBe('2025-12-26');
    });

    it('2w resolves to today minus 14 days', () => {
        expect(resolveRelativeDate('2w', NOW_MS)).toBe('2026-10-16');
    });

    it('3m resolves to the same day 3 calendar months back', () => {
        expect(resolveRelativeDate('3m', NOW_MS)).toBe('2026-07-30');
    });

    it('1m from Mar 31 clamps to the last day of February, not early March', () => {
        expect(resolveRelativeDate('1m', at(2026, 2, 31))).toBe('2026-02-28');
    });

    it('1m from Mar 31 in a leap year clamps to Feb 29', () => {
        expect(resolveRelativeDate('1m', at(2028, 2, 31))).toBe('2028-02-29');
    });

    it('a month span crosses a year boundary', () => {
        expect(resolveRelativeDate('2m', at(2026, 0, 15))).toBe('2025-11-15');
    });

    it('1y resolves to the same day last year', () => {
        expect(resolveRelativeDate('1y', NOW_MS)).toBe('2025-10-30');
    });

    it('1y from Feb 29 clamps to Feb 28', () => {
        expect(resolveRelativeDate('1y', at(2028, 1, 29))).toBe('2027-02-28');
    });

    it('the unit is case-insensitive', () => {
        expect(resolveRelativeDate('7D', NOW_MS)).toBe('2026-10-23');
    });

    it.each(['2000y', '9999y'])('%s reaches past year 1000 and resolves to nothing', (v) => {
        expect(resolveRelativeDate(v, NOW_MS)).toBeNull();
    });

    it('a span landing in year 1000 still resolves', () => {
        expect(resolveRelativeDate('1026y', NOW_MS)).toBe('1000-10-30');
    });

    it.each(['0x', 'lastweek', 'd', '7', '-7d', '7 d', '7dd', '2026-10-01', '12345d'])('%s is not a relative span', (v) => {
        expect(resolveRelativeDate(v, NOW_MS)).toBeNull();
    });
});

describe('parseQuery / relative date values (after:7d)', () => {
    it('after:7d binds the resolved absolute date', () => {
        expect(parseQuery('standup after:7d', ctx()).filters!.dateAfter).toBe('2026-10-23');
    });

    it('after:7d is stripped from the semantic text', () => {
        expect(parseQuery('standup after:7d', ctx()).cleanedQuery).toBe('standup');
    });

    it('before:3m binds the resolved absolute date', () => {
        expect(parseQuery('standup before:3m', ctx()).filters!.dateBefore).toBe('2026-07-30');
    });

    it('a quoted relative value binds too', () => {
        expect(parseQuery('after:"2w"', ctx()).filters!.dateAfter).toBe('2026-10-16');
    });

    it('after:0x stays plain text', () => {
        expect(parseQuery('standup after:0x', ctx())).toEqual({ cleanedQuery: 'standup after:0x', filters: null });
    });

    it('after:lastweek stays plain text', () => {
        expect(parseQuery('standup after:lastweek', ctx())).toEqual({ cleanedQuery: 'standup after:lastweek', filters: null });
    });

    it('with no ctx (no clock) a relative value stays plain text', () => {
        expect(parseQuery('standup after:7d').filters).toBeNull();
    });

    it('the resolved bound matches like the absolute date it stands for', () => {
        const c = ctx();
        const onBound = makeChunk({ metadata: { created: '2026-10-23' } });
        expect(matchesFilters(onBound, parseQuery('after:7d', c).filters!, c)).toBe(true);
    });

    it('a note older than the span is rejected', () => {
        const c = ctx();
        const older = makeChunk({ metadata: { created: '2026-10-22' } });
        expect(matchesFilters(older, parseQuery('after:7d', c).filters!, c)).toBe(false);
    });
});

describe('matchesFilters / case-insensitive property keys', () => {
    it('[pagetype:task] matches a stored pageType key', () => {
        const chunk = makeChunk({ metadata: { properties: { pageType: 'task' } } });
        expect(matchesFilters(chunk, filters({ frontmatter: { pagetype: 'task' } }))).toBe(true);
        expect(matchesFilters(chunk, filters({ frontmatter: { PAGETYPE: 'task' } }))).toBe(true);
    });

    it('exact-case lookup still wins the fast path', () => {
        const chunk = makeChunk({ metadata: { properties: { pageType: 'task' } } });
        expect(matchesFilters(chunk, filters({ frontmatter: { pageType: 'task' } }))).toBe(true);
    });

    it('numeric clauses resolve keys case-insensitively too', () => {
        const chunk = makeChunk({ metadata: { properties: { Price: '160' } } });
        expect(matchesFilters(chunk, filters({ numeric: [{ key: 'price', op: '=', value: 160 }] }))).toBe(true);
    });
});

describe('matchesFilters / list-valued properties (audit R2 #3)', () => {
    it('matches when ANY element matches (Obsidian list-property semantics)', () => {
        const chunk = makeChunk({ metadata: { properties: { genre: ['scifi', 'fantasy'] } } });
        expect(matchesFilters(chunk, filters({ frontmatter: { genre: 'scifi' } }))).toBe(true);
        expect(matchesFilters(chunk, filters({ frontmatter: { genre: 'fantasy' } }))).toBe(true);
        expect(matchesFilters(chunk, filters({ frontmatter: { genre: 'romance' } }))).toBe(false);
    });

    it('quoted-exact matches a whole ELEMENT, not the joined list', () => {
        const chunk = makeChunk({ metadata: { properties: { genre: ['scifi', 'fantasy'] } } });
        expect(matchesFilters(chunk, filters({ frontmatter: { genre: '"scifi"' } }))).toBe(true);
        expect(matchesFilters(chunk, filters({ frontmatter: { genre: '"sci"' } }))).toBe(false);
    });

    it('wikilink list elements stay substring-matchable through toBindForm', () => {
        const chunk = makeChunk({ metadata: { properties: { relatedPages: ['[[Notes/People/Alex Goel|Alex]]'] } } });
        expect(matchesFilters(chunk, filters({ frontmatter: { relatedpages: 'alex' } }))).toBe(true);
    });

    it('numeric clause satisfied by any list element', () => {
        const chunk = makeChunk({ metadata: { properties: { sizes: ['12', '40'] } } });
        expect(matchesFilters(chunk, filters({ numeric: [{ key: 'sizes', op: '>', value: 30 }] }))).toBe(true);
        expect(matchesFilters(chunk, filters({ numeric: [{ key: 'sizes', op: '>', value: 50 }] }))).toBe(false);
    });
});

describe('folderScopeQuery (Search in current folder)', () => {
    // GIVEN the scope prefix for a folder with a space, followed by user text,
    // parsed + compiled through the REAL parser and matcher.
    const scoped = parseQuery(folderScopeQuery('Notes/My Work') + 'quarterly plan');
    const inScope = (notePath: string): boolean =>
        compileMatcher(scoped.filters!)(makeChunk({ note_path: notePath }));

    it('WHEN a note sits directly in the folder THEN it matches', () => {
        expect(inScope('Notes/My Work/a.md')).toBe(true);
    });

    it('WHEN a note is nested in a subfolder THEN it matches', () => {
        expect(inScope('Notes/My Work/sub/deep/b.md')).toBe(true);
    });

    it('WHEN a note is in a sibling folder THEN it is rejected', () => {
        expect(inScope('Notes/Other/c.md')).toBe(false);
    });

    it('WHEN a sibling folder shares the name prefix THEN it is rejected', () => {
        expect(inScope('Notes/My Workshop/d.md')).toBe(false);
    });

    it('WHEN the user types after the prefix THEN the text survives as the semantic query', () => {
        expect(scoped.cleanedQuery).toBe('quarterly plan');
    });

    it('WHEN the folder is the vault root ("") THEN no filter is emitted', () => {
        expect(folderScopeQuery('')).toBe('');
    });

    it('WHEN the folder is the vault root ("/") THEN no filter is emitted', () => {
        expect(folderScopeQuery('/')).toBe('');
    });
});

// =====================================================================
// opened-after: — the note's last-opened time (device open history)
// =====================================================================

const ONE_DAY_MS = 86_400_000;

// ctx() plus a last-opened lookup over `opened` (path → epoch ms).
function openedCtx(opened: Record<string, number>): FilterContext {
    return { ...ctx(), lastOpenedMs: path => opened[path] };
}

describe('parseQuery / opened-after: binding', () => {
    it('opened-after:YYYY-MM-DD binds the date', () => {
        expect(parseQuery('opened-after:2026-10-01', ctx()).filters!.openedAfter).toBe('2026-10-01');
    });

    it('opened-after:YYYY-MM binds the month', () => {
        expect(parseQuery('opened-after:2026-10', ctx()).filters!.openedAfter).toBe('2026-10');
    });

    it('opened-after:7d binds the resolved absolute date, same as after:7d', () => {
        expect(parseQuery('opened-after:7d', ctx()).filters!.openedAfter).toBe(parseQuery('after:7d', ctx()).filters!.dateAfter);
    });

    it('opened-after:0d binds today', () => {
        expect(parseQuery('opened-after:0d', ctx()).filters!.openedAfter).toBe('2026-10-30');
    });

    it('opened-after: is stripped from the semantic text', () => {
        expect(parseQuery('standup opened-after:7d', ctx()).cleanedQuery).toBe('standup');
    });

    it('opened-after:yesterday stays plain text, like after:yesterday', () => {
        expect(parseQuery('standup opened-after:yesterday', ctx())).toEqual({ cleanedQuery: 'standup opened-after:yesterday', filters: null });
    });

    it('opened-after: never also binds the after: filter', () => {
        expect(parseQuery('opened-after:2026-10-01', ctx()).filters!.dateAfter).toBeNull();
    });

    it('opened-after: is never read as -term negation', () => {
        expect(parseQuery('opened-after:2026-10-01', ctx()).filters!.exclude).toBeNull();
    });

    it('after: alone does not bind openedAfter', () => {
        expect(parseQuery('after:2026-10-01', ctx()).filters!.openedAfter).toBeNull();
    });

    it('after: and opened-after: in one query each bind their own bound', () => {
        const f = parseQuery('after:2026-01-01 opened-after:2026-10-01', ctx()).filters!;
        expect({ dateAfter: f.dateAfter, openedAfter: f.openedAfter }).toEqual({ dateAfter: '2026-01-01', openedAfter: '2026-10-01' });
    });

    it('a mid-word opened-after: (no leading boundary) stays plain text', () => {
        expect(parseQuery('reopened-after:2026-10-01', ctx()).filters).toBeNull();
    });
});

describe('matchesFilters / opened-after: (last-opened lower bound)', () => {
    const chunk = makeChunk({ note_path: 'A.md' });
    const f = filters({ openedAfter: '2026-10-23' });
    const boundMs = new Date(2026, 9, 23).getTime(); // local midnight of the bound

    it('passes when last opened exactly at the bound', () => {
        expect(matchesFilters(chunk, f, openedCtx({ 'A.md': boundMs }))).toBe(true);
    });

    it('rejects when last opened before the bound', () => {
        expect(matchesFilters(chunk, f, openedCtx({ 'A.md': boundMs - 1 }))).toBe(false);
    });

    it('rejects a note with no recorded open', () => {
        expect(matchesFilters(chunk, f, openedCtx({ 'Other.md': boundMs }))).toBe(false);
    });

    it('rejects everything when no last-opened lookup is supplied', () => {
        expect(matchesFilters(chunk, f, ctx())).toBe(false);
    });

    it('ANDs with the other filters (a tag miss rejects an opened note)', () => {
        const both = filters({ openedAfter: '2026-10-23', tags: ['work'] });
        expect(matchesFilters(chunk, both, openedCtx({ 'A.md': boundMs }))).toBe(false);
    });

    it('ANDs with after: on the note date (an old note opened today fails after:)', () => {
        const old = makeChunk({ note_path: 'A.md', metadata: { created: '2026-01-01' } });
        const both = filters({ openedAfter: '2026-10-23', dateAfter: '2026-10-01' });
        expect(matchesFilters(old, both, openedCtx({ 'A.md': NOW_MS }))).toBe(false);
    });
});

describe('matchesFilters / opened-after: with a modified-time lookup', () => {
    const chunk = makeChunk({ note_path: 'A.md' });
    const f = filters({ openedAfter: '2026-10-23' });
    const boundMs = new Date(2026, 9, 23).getTime(); // local midnight of the bound
    // ctx() plus last-opened (`opened`) and modified (`modified`) lookups.
    const activityCtx = (opened: Record<string, number>, modified: Record<string, number>): FilterContext =>
        ({ ...ctx(), lastOpenedMs: path => opened[path], modifiedMs: path => modified[path] });

    it('passes a never-opened note modified exactly at the bound', () => {
        expect(matchesFilters(chunk, f, activityCtx({}, { 'A.md': boundMs }))).toBe(true);
    });

    it('rejects a never-opened note modified before the bound', () => {
        expect(matchesFilters(chunk, f, activityCtx({}, { 'A.md': boundMs - 1 }))).toBe(false);
    });

    it('passes a note opened in range even when modified long before', () => {
        expect(matchesFilters(chunk, f, activityCtx({ 'A.md': boundMs }, { 'A.md': 0 }))).toBe(true);
    });

    it('passes a note opened before the bound but modified in range', () => {
        expect(matchesFilters(chunk, f, activityCtx({ 'A.md': boundMs - 1 }, { 'A.md': boundMs }))).toBe(true);
    });

    it('still ANDs with the other filters (a tag miss rejects a modified note)', () => {
        const both = filters({ openedAfter: '2026-10-23', tags: ['work'] });
        expect(matchesFilters(chunk, both, activityCtx({}, { 'A.md': boundMs }))).toBe(false);
    });
});

describe('parseQuery / created-after: binding', () => {
    it('created-after:7d binds only its own bound, as the absolute date', () => {
        expect(parseQuery('standup created-after:7d', ctx())).toEqual({
            cleanedQuery: 'standup', filters: filters({ createdAfter: '2026-10-23' }),
        });
    });

    it('created-after:yesterday stays plain text', () => {
        expect(parseQuery('created-after:yesterday', ctx())).toEqual({ cleanedQuery: 'created-after:yesterday', filters: null });
    });
});

describe('matchesFilters / created-after:', () => {
    const BOUND_MS = new Date(2026, 9, 23).getTime();
    const f = filters({ createdAfter: '2026-10-23' });
    const fileCreatedAt = (ms: number | undefined, createdProp = 'created'): FilterContext =>
        ({ ...ctx(), dateField: { key: 'modified', createdProp }, createdMs: () => ms });

    it('the created property wins over the file creation time', () => {
        const old = makeChunk({ metadata: { created: '2026-01-01' } });
        expect(matchesFilters(old, f, fileCreatedAt(NOW_MS))).toBe(false);
    });

    it('a custom created property is read', () => {
        const recent = makeChunk({ metadata: { properties: { born: '2026-10-23' } } });
        expect(matchesFilters(recent, f, fileCreatedAt(BOUND_MS - 1, 'born'))).toBe(true);
    });

    it('a note without the custom property is judged by its created property, not the file creation time', () => {
        const old = makeChunk({ metadata: { created: '2026-01-01', properties: { created: '2026-01-01' } } });
        expect(matchesFilters(old, f, fileCreatedAt(NOW_MS, 'born'))).toBe(false);
    });

    it.each([
        ['another letter case', { Created: '2026-01-01' }],
        ['a non-ISO date', { created: 'January 1, 2026' }],
    ])('a created property with %s wins over the file creation time', (_case, properties) => {
        const old = makeChunk({ metadata: { created: null, properties } });
        expect(matchesFilters(old, f, fileCreatedAt(NOW_MS))).toBe(false);
    });

    it('the created property wins over a configured property that holds another date', () => {
        const old = makeChunk({ metadata: { created: '2026-01-01', properties: { created: '2026-01-01', updated: '2026-10-29' } } });
        expect(matchesFilters(old, f, fileCreatedAt(NOW_MS, 'updated'))).toBe(false);
    });

    it('without the property, a file created at the bound passes', () => {
        expect(matchesFilters(makeChunk(), f, fileCreatedAt(BOUND_MS))).toBe(true);
    });

    it('an unreadable property falls back to the file creation time', () => {
        const vague = makeChunk({ metadata: { created: 'some day' } });
        expect(matchesFilters(vague, f, fileCreatedAt(BOUND_MS - 1))).toBe(false);
    });

    it('the modified time never stands in for a missing creation date', () => {
        const edited = makeChunk({ metadata: { modified: '2026-10-29' } });
        expect(matchesFilters(edited, f, fileCreatedAt(undefined))).toBe(false);
    });
});

describe('opened-after command prefills', () => {
    it('"opened today" binds today (local midnight)', () => {
        expect(parseQuery(OPENED_TODAY_QUERY, ctx()).filters!.openedAfter).toBe('2026-10-30');
    });

    it('"opened in last 7 days" binds exactly what opened-after:7d binds', () => {
        expect(parseQuery(OPENED_LAST_7_DAYS_QUERY, ctx()).filters).toEqual(parseQuery('opened-after:7d', ctx()).filters);
    });

    it('a note opened 7 days ago passes the 7-day prefill', () => {
        const c = openedCtx({ 'A.md': NOW_MS - 7 * ONE_DAY_MS });
        expect(matchesFilters(makeChunk({ note_path: 'A.md' }), parseQuery(OPENED_LAST_7_DAYS_QUERY, c).filters!, c)).toBe(true);
    });

    it('a note opened yesterday fails the today prefill', () => {
        const c = openedCtx({ 'A.md': NOW_MS - ONE_DAY_MS });
        expect(matchesFilters(makeChunk({ note_path: 'A.md' }), parseQuery(OPENED_TODAY_QUERY, c).filters!, c)).toBe(false);
    });
});

describe('parseQuery / is:folder-note binding', () => {
    it('is:folder-note is stripped from the semantic text', () => {
        expect(parseQuery('is:folder-note roadmap', ctx()).cleanedQuery).toBe('roadmap');
    });

    it('is:folder-note sets the folder-note flag', () => {
        expect(parseQuery('is:folder-note roadmap', ctx()).filters!.folderNote).toBe(true);
    });

    it('is:folder-note alone is a filter-only query (empty semantic text)', () => {
        expect(parseQuery('is:folder-note', ctx()).cleanedQuery).toBe('');
    });

    it('the value binds case-insensitively', () => {
        expect(parseQuery('is:Folder-Note', ctx()).filters!.folderNote).toBe(true);
    });

    it('an unknown is: value stays plain text, like after:yesterday', () => {
        expect(parseQuery('roadmap is:banana', ctx())).toEqual({ cleanedQuery: 'roadmap is:banana', filters: null });
    });

    it('a mid-word is: (this:folder-note) stays plain text', () => {
        expect(parseQuery('this:folder-note', ctx()).filters).toBeNull();
    });

    it('a mid-word is: (analysis:folder-note) stays plain text', () => {
        expect(parseQuery('analysis:folder-note', ctx()).filters).toBeNull();
    });

    it('a query without is:folder-note leaves the flag off', () => {
        expect(parseQuery('#work', ctx()).filters!.folderNote).toBe(false);
    });
});

describe('matchesFilters / is:folder-note (name equals the immediate parent folder)', () => {
    const f = filters({ folderNote: true });
    const at = (note_path: string): boolean => matchesFilters(makeChunk({ note_path }), f);

    it('passes a note named like its folder', () => {
        expect(at('Projects/Alpha/Alpha.md')).toBe(true);
    });

    it('rejects a vault-root file', () => {
        expect(at('Alpha.md')).toBe(false);
    });

    it('rejects a note whose name differs from its folder', () => {
        expect(at('Projects/Alpha/Plan.md')).toBe(false);
    });

    it('compares names case-insensitively', () => {
        expect(at('projects/alpha/Alpha.md')).toBe(true);
    });

    it('strips only the last extension (dotted names count)', () => {
        expect(at('v1.2/v1.2.md')).toBe(true);
    });

    it('passes a .canvas folder note', () => {
        expect(at('Alpha/Alpha.canvas')).toBe(true);
    });

    it('passes a .base folder note', () => {
        expect(at('Alpha/Alpha.base')).toBe(true);
    });

    it('accepts the extension case-insensitively', () => {
        expect(at('Alpha/Alpha.MD')).toBe(true);
    });

    it('rejects an image named like its folder', () => {
        expect(at('Alpha/Alpha.png')).toBe(false);
    });

    it('rejects a note beside a same-named folder', () => {
        expect(at('Projects/Alpha.md')).toBe(false);
    });

    it('matches only the IMMEDIATE parent, not a higher ancestor', () => {
        expect(at('Alpha/Sub/Alpha.md')).toBe(false);
    });

    it('passes a folder note nested deeper in the vault', () => {
        expect(at('Areas/Work/Projects/Alpha/Alpha.md')).toBe(true);
    });

    it('ANDs with path: and #tag (keeps only tagged folder notes under the folder)', () => {
        const parsed = parseQuery('is:folder-note path:"Projects/*" #active', ctx()).filters!;
        const keep = makeChunk({ note_path: 'Projects/Alpha/Alpha.md', metadata: { tags: ['active'] } });
        const untagged = makeChunk({ note_path: 'Projects/Beta/Beta.md' });
        const notFolderNote = makeChunk({ note_path: 'Projects/Alpha/Plan.md', metadata: { tags: ['active'] } });
        const outside = makeChunk({ note_path: 'Areas/Gamma/Gamma.md', metadata: { tags: ['active'] } });
        expect([keep, untagged, notFolderNote, outside].map(c => matchesFilters(c, parsed))).toEqual([true, false, false, false]);
    });
});

describe('parseQuery / .md and .canvas file-type tokens', () => {
    it('.canvas is stripped from the semantic text', () => {
        expect(parseQuery('roadmap .canvas', ctx()).cleanedQuery).toBe('roadmap');
    });

    it('.canvas binds the canvas file type', () => {
        expect(parseQuery('roadmap .canvas', ctx()).filters!.fileTypes).toEqual(['canvas']);
    });

    it('.md binds the markdown file type anywhere in the query', () => {
        expect(parseQuery('.md roadmap', ctx()).filters!.fileTypes).toEqual(['md']);
    });

    it('.md in the middle of the query binds too', () => {
        expect(parseQuery('road .md map', ctx()).cleanedQuery).toBe('road map');
    });

    it('binds case-insensitively', () => {
        expect(parseQuery('.CANVAS', ctx()).filters!.fileTypes).toEqual(['canvas']);
    });

    it('both tokens together allow either type', () => {
        expect(parseQuery('.md .canvas', ctx()).filters!.fileTypes).toEqual(['md', 'canvas']);
    });

    it('a repeated token binds once', () => {
        expect(parseQuery('.md x .md', ctx()).filters!.fileTypes).toEqual(['md']);
    });

    it('a file name ending in .md stays plain text', () => {
        expect(parseQuery('readme.md', ctx()).filters).toBeNull();
    });

    it('an unknown extension stays plain text', () => {
        expect(parseQuery('roadmap .png', ctx()).filters).toBeNull();
    });

    it('a dotted word starting with md (.mdx) stays plain text', () => {
        expect(parseQuery('.mdx', ctx()).filters).toBeNull();
    });

    it('a query without a file-type token leaves the filter off', () => {
        expect(parseQuery('#work', ctx()).filters!.fileTypes).toBeNull();
    });
});

describe('parseQuery / folder shorthand', () => {
    it('parsing/ is stripped from semantic text and lands in includeFolders', () => {
        const { cleanedQuery, filters } = parseQuery('parsing/');
        expect(cleanedQuery).toBe('');
        expect(filters!.includeFolders).toEqual(['parsing']);
    });

    it('mixed query keeps the free text and strips the folder word', () => {
        const { cleanedQuery, filters } = parseQuery('alex parsing/ notes');
        expect(cleanedQuery).toBe('alex notes');
        expect(filters!.includeFolders).toEqual(['parsing']);
    });

    it('nested folder path binds as one term', () => {
        const { cleanedQuery, filters } = parseQuery('projects/parsing/');
        expect(cleanedQuery).toBe('');
        expect(filters!.includeFolders).toEqual(['projects/parsing']);
    });

    it('multiple folder words OR together', () => {
        expect(parseQuery('parsing/ work/').filters!.includeFolders).toEqual(['parsing', 'work']);
    });

    it('alias ctx expands a typed alias to itself plus its target folder', () => {
        const aliases: FolderAlias[] = [{ alias: 'cth/', folder: 'comm-to-human/' }];
        const { filters } = parseQuery('cth/', ctx([], aliases));
        expect(filters!.includeFolders).toEqual(['cth', 'comm-to-human']);
    });

    it('typing the target folder does not expand to the alias', () => {
        const aliases: FolderAlias[] = [{ alias: 'cth/', folder: 'comm-to-human/' }];
        const { filters } = parseQuery('comm-to-human/', ctx([], aliases));
        expect(filters!.includeFolders).toEqual(['comm-to-human']);
    });

    it('GIVEN a #-prefixed shorthand with a matching alias WHEN parsed THEN it binds as a folder term, not a tag', () => {
        const aliases: FolderAlias[] = [{ alias: '#cth/', folder: 'comm-to-human/' }];
        const { cleanedQuery, filters } = parseQuery('#cth/', ctx([], aliases));
        expect(cleanedQuery).toBe('');
        expect(filters!.tags).toBeNull();
        expect(filters!.includeFolders).toEqual(['#cth', 'comm-to-human']);
    });

    it('GIVEN a leading-dash shorthand whose negated term has no match tokens WHEN parsed THEN it stays plain text', () => {
        const { cleanedQuery, filters } = parseQuery('-the/');
        expect(filters).toBeNull();
        expect(cleanedQuery).toBe('-the/');
    });

    it('URL stays plain text', () => {
        const { cleanedQuery, filters } = parseQuery('https://example.com/');
        expect(filters).toBeNull();
        expect(cleanedQuery).toBe('https://example.com/');
    });

    it('a/b without a trailing slash stays plain text', () => {
        const { cleanedQuery, filters } = parseQuery('a/b');
        expect(filters).toBeNull();
        expect(cleanedQuery).toBe('a/b');
    });

    it('path:Work/ still binds includePaths, not includeFolders', () => {
        const { cleanedQuery, filters } = parseQuery('path:Work/');
        expect(cleanedQuery).toBe('');
        expect(filters!.includePaths).toEqual(['Work/']);
        expect(filters!.includeFolders).toBeNull();
    });

    it('ANDs with other filters', () => {
        const { cleanedQuery, filters } = parseQuery('#work parsing/ path:"Projects/*"');
        expect(cleanedQuery).toBe('');
        expect(filters!.tags).toEqual(['work']);
        expect(filters!.includePaths).toEqual(['Projects/*']);
        expect(filters!.includeFolders).toEqual(['parsing']);
    });
});

describe('matchesFilters / folder shorthand', () => {
    const at = (note_path: string, folders: string[]): boolean =>
        matchesFilters(makeChunk({ note_path }), filters({ includeFolders: folders }));

    it('matches a note under the folder', () => {
        expect(at('parsing/a.md', ['parsing'])).toBe(true);
    });

    it('matches at any depth and in subfolders', () => {
        expect(at('parsing/sub/a.md', ['parsing'])).toBe(true);
        expect(at('Projects/parsing/a.md', ['parsing'])).toBe(true);
    });

    it('matches case-insensitively', () => {
        expect(at('PARSING/a.md', ['parsing'])).toBe(true);
    });

    it('rejects a partial folder name or root file', () => {
        expect(at('myparsing/a.md', ['parsing'])).toBe(false);
        expect(at('parsing.md', ['parsing'])).toBe(false);
    });

    it('ORs several folder terms', () => {
        expect(at('work/a.md', ['parsing', 'work'])).toBe(true);
        expect(at('other/a.md', ['parsing', 'work'])).toBe(false);
    });

    it('applies alias-expanded parsed filters', () => {
        const aliases: FolderAlias[] = [{ alias: 'cth/', folder: 'comm-to-human/' }];
        const parsed = parseQuery('cth/', ctx([], aliases)).filters!;
        const hitAlias = makeChunk({ note_path: 'cth/a.md' });
        const hitTarget = makeChunk({ note_path: 'comm-to-human/b.md' });
        const other = makeChunk({ note_path: 'other/c.md' });
        expect([hitAlias, hitTarget, other].map(c => matchesFilters(c, parsed))).toEqual([true, true, false]);
    });

    it('ANDs with another filter', () => {
        const parsed = parseQuery('parsing/ #work', ctx()).filters!;
        const tagged = makeChunk({ note_path: 'parsing/a.md', metadata: { tags: ['work'] } });
        const untagged = makeChunk({ note_path: 'parsing/b.md' });
        const outside = makeChunk({ note_path: 'other/c.md', metadata: { tags: ['work'] } });
        expect([tagged, untagged, outside].map(c => matchesFilters(c, parsed))).toEqual([true, false, false]);
    });
});

describe('matchesFilters / file-type filter', () => {
    const at = (types: string[], note_path: string): boolean =>
        matchesFilters(makeChunk({ note_path }), filters({ fileTypes: types }));

    it('canvas keeps a .canvas note', () => {
        expect(at(['canvas'], 'Maps/Plan.canvas')).toBe(true);
    });

    it('canvas drops a markdown note', () => {
        expect(at(['canvas'], 'Notes/Plan.md')).toBe(false);
    });

    it('md keeps a markdown note', () => {
        expect(at(['md'], 'Notes/Plan.md')).toBe(true);
    });

    it('md drops a .base file', () => {
        expect(at(['md'], 'Views/Plan.base')).toBe(false);
    });

    it('md drops an image', () => {
        expect(at(['md'], 'Assets/shot.png')).toBe(false);
    });

    it('md drops a note whose folder name contains .md', () => {
        expect(at(['md'], 'x.md/Plan.canvas')).toBe(false);
    });

    it('matches the extension case-insensitively', () => {
        expect(at(['md'], 'Notes/Plan.MD')).toBe(true);
    });

    it('md and canvas together keep both', () => {
        expect([at(['md', 'canvas'], 'a.md'), at(['md', 'canvas'], 'b.canvas')]).toEqual([true, true]);
    });
});

describe('parseQuery — frontmatter:key:value', () => {
    it.each([
        ['fm:status:open', { key: 'status', prefix: 'open', negated: false }],
        ['frontmatter:status:!closed', { key: 'status', prefix: 'closed', negated: true }],
        ['fm:cmd:"rm -rf"', { key: 'cmd', prefix: 'rm -rf', negated: false }],
        ['fm:url:https://a.b/', { key: 'url', prefix: 'https://a.b/', negated: false }],
    ])('GIVEN %s beside words THEN it binds and leaves the words', (token, filter) => {
        const { cleanedQuery, filters } = parseQuery(`plan ${token} notes`);
        expect([cleanedQuery, filters!.frontmatterPrefixes, filters!.exclude]).toEqual(['plan notes', [filter], null]);
    });

    it.each(['fm:', 'fm:status', 'fm:status:', 'fm:status:!', 'fm:status:"in', 'fm:status:[[', 'xfm:status:open'])(
        'GIVEN %s THEN it stays text', raw => {
            expect(parseQuery(raw)).toEqual({ cleanedQuery: raw, filters: null });
        });
});
