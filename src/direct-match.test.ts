import { describe, it, expect } from 'vitest';
import {
    DEFAULT_DIRECT_MATCH_RULES,
    compileDirectMatchRules,
    directMatchKeys,
    directMatchLabel,
    directMatchRuleError,
    directMatchRulesFromPersisted,
    directMatchTooltip,
    matchingDirectMatchKey,
    mergePinnedResults,
    selectDirectMatchRows,
    type DirectMatchCandidate,
} from './direct-match';

const DEFAULT_COMPILED = compileDirectMatchRules(DEFAULT_DIRECT_MATCH_RULES);

function chunk(note_path: string, properties: Record<string, string | string[]>, start_line = 1): DirectMatchCandidate {
    return { note_path, start_line, metadata: { properties } };
}

describe('directMatchRulesFromPersisted', () => {
    it('GIVEN no persisted key THEN seeds the default rule', () => {
        expect(directMatchRulesFromPersisted(undefined)).toEqual([{ pattern: '^tid_.*_e$', field: 'id' }]);
    });

    it('GIVEN a saved empty list THEN keeps it empty (a removed default stays removed)', () => {
        expect(directMatchRulesFromPersisted([])).toEqual([]);
    });

    it('GIVEN the seeded defaults THEN returns a copy the caller can mutate safely', () => {
        directMatchRulesFromPersisted(undefined)[0].field = 'changed';
        expect(DEFAULT_DIRECT_MATCH_RULES[0].field).toBe('id');
    });

    it('GIVEN malformed entries THEN drops them and keeps well-shaped ones, invalid regex included', () => {
        const raw = [{ pattern: '(', field: 'id' }, { pattern: 1, field: 'id' }, null, { field: 'x' }];
        expect(directMatchRulesFromPersisted(raw)).toEqual([{ pattern: '(', field: 'id' }]);
    });

    it('GIVEN a non-array value THEN falls back to the defaults', () => {
        expect(directMatchRulesFromPersisted('nope')).toEqual([{ pattern: '^tid_.*_e$', field: 'id' }]);
    });
});

describe('directMatchRuleError', () => {
    it('GIVEN the default rule THEN reports no problem', () => {
        expect(directMatchRuleError(DEFAULT_DIRECT_MATCH_RULES[0])).toBeNull();
    });

    it('GIVEN an invalid regex THEN explains it in plain language', () => {
        expect(directMatchRuleError({ pattern: '([a-z', field: 'id' })).toMatch(/^This pattern is not a valid regular expression/);
    });

    it('GIVEN an empty pattern THEN asks for one', () => {
        expect(directMatchRuleError({ pattern: '  ', field: 'id' })).toMatch(/Enter a pattern/);
    });

    it('GIVEN an empty property THEN asks for one', () => {
        expect(directMatchRuleError({ pattern: '^x$', field: ' ' })).toMatch(/Enter the property name/);
    });
});

describe('compileDirectMatchRules', () => {
    it('GIVEN an invalid regex among valid rules THEN skips only the invalid one', () => {
        const compiled = compileDirectMatchRules([{ pattern: '(', field: 'id' }, { pattern: '^a$', field: ' slug ' }]);
        expect(compiled.map(r => r.field)).toEqual(['slug']);
    });
});

describe('directMatchKeys', () => {
    it('GIVEN the query is one id THEN yields that id as the key', () => {
        expect(directMatchKeys('tid_abc123_e', DEFAULT_COMPILED)).toEqual([{ field: 'id', value: 'tid_abc123_e' }]);
    });

    it('GIVEN the id rides along with other words THEN still matches the id word', () => {
        expect(directMatchKeys('retro tid_abc123_e notes', DEFAULT_COMPILED)).toEqual([{ field: 'id', value: 'tid_abc123_e' }]);
    });

    it('GIVEN no word matches THEN yields no key', () => {
        expect(directMatchKeys('tid_abc retro', DEFAULT_COMPILED)).toEqual([]);
    });

    it('GIVEN an unanchored pattern THEN the key is the matched text only', () => {
        const rules = compileDirectMatchRules([{ pattern: 'JIRA-\\d+', field: 'ticket' }]);
        expect(directMatchKeys('(JIRA-42)', rules)).toEqual([{ field: 'ticket', value: 'JIRA-42' }]);
    });

    it('GIVEN a pattern that matches empty text THEN ignores the empty match', () => {
        expect(directMatchKeys('word', compileDirectMatchRules([{ pattern: 'x*', field: 'id' }]))).toEqual([]);
    });

    it('GIVEN several rules match THEN yields keys in rule order, deduped', () => {
        const rules = compileDirectMatchRules([{ pattern: '^\\d+$', field: 'num' }, { pattern: '^.+$', field: 'id' }]);
        expect(directMatchKeys('7 7', rules)).toEqual([{ field: 'num', value: '7' }, { field: 'id', value: '7' }]);
    });
});

describe('matchingDirectMatchKey', () => {
    const key = { field: 'id', value: 'tid_1_e' };

    it('GIVEN the property equals the key THEN matches', () => {
        expect(matchingDirectMatchKey({ id: 'tid_1_e' }, [key])).toBe(key);
    });

    it('GIVEN the property name differs only in case THEN matches', () => {
        expect(matchingDirectMatchKey({ ID: 'tid_1_e' }, [key])).toBe(key);
    });

    it('GIVEN the value only contains the key THEN does not match (exact equality)', () => {
        expect(matchingDirectMatchKey({ id: 'tid_1_e_old' }, [key])).toBeNull();
    });

    it('GIVEN a list property with the key as one element THEN matches', () => {
        expect(matchingDirectMatchKey({ id: ['other', 'tid_1_e'] }, [key])).toBe(key);
    });

    it('GIVEN a number property (string-coerced at index time) THEN matches its text', () => {
        const numKey = { field: 'id', value: '42' };
        expect(matchingDirectMatchKey({ id: '42' }, [numKey])).toBe(numKey);
    });

    it('GIVEN the property is missing THEN does not match', () => {
        expect(matchingDirectMatchKey({ other: 'tid_1_e' }, [key])).toBeNull();
    });
});

describe('selectDirectMatchRows', () => {
    const keys = [{ field: 'id', value: 'tid_1_e' }];
    const all = () => true;

    it('GIVEN a multi-chunk note THEN returns one row, its first chunk', () => {
        const chunks = [chunk('a.md', { id: 'tid_1_e' }, 10), chunk('a.md', { id: 'tid_1_e' }, 1)];
        expect(selectDirectMatchRows(chunks, keys, all).map(r => r.row)).toEqual([1]);
    });

    it('GIVEN two notes share the id THEN returns both, ordered by path', () => {
        const chunks = [chunk('z.md', { id: 'tid_1_e' }), chunk('b.md', { id: 'tid_1_e' })];
        expect(selectDirectMatchRows(chunks, keys, all).map(r => chunks[r.row].note_path)).toEqual(['b.md', 'z.md']);
    });

    it('GIVEN the matching row is not eligible THEN skips it', () => {
        expect(selectDirectMatchRows([chunk('a.md', { id: 'tid_1_e' })], keys, () => false)).toEqual([]);
    });

    it('GIVEN matches for two keys THEN orders by key order before path', () => {
        const twoKeys = [{ field: 'id', value: 'x' }, { field: 'id', value: 'y' }];
        const chunks = [chunk('a.md', { id: 'y' }), chunk('b.md', { id: 'x' })];
        expect(selectDirectMatchRows(chunks, twoKeys, all).map(r => chunks[r.row].note_path)).toEqual(['b.md', 'a.md']);
    });
});

describe('mergePinnedResults', () => {
    const r = (note_path: string) => ({ note_path });

    it('GIVEN a pinned note also in regular results THEN lists it once, first', () => {
        expect(mergePinnedResults([r('p')], [r('a'), r('p'), r('b')], 10).map(x => x.note_path)).toEqual(['p', 'a', 'b']);
    });

    it('GIVEN more rows than topK THEN caps at topK, pinned kept', () => {
        expect(mergePinnedResults([r('p')], [r('a'), r('b')], 2).map(x => x.note_path)).toEqual(['p', 'a']);
    });

    it('GIVEN nothing pinned THEN returns the regular results unchanged', () => {
        expect(mergePinnedResults([], [r('a'), r('b')], 10).map(x => x.note_path)).toEqual(['a', 'b']);
    });
});

describe('directMatch display copy', () => {
    const key = { field: 'id', value: 'tid_abc_e' };

    it('GIVEN a key THEN the label names the property and the value', () => {
        expect(directMatchLabel(key)).toBe('Direct match · id = tid_abc_e');
    });

    it('GIVEN a key THEN the tooltip explains why the row is first and where the rules live', () => {
        expect(directMatchTooltip(key)).toBe('Shown first: its "id" property equals tid_abc_e. Rules: Settings → Seeker → Direct matches.');
    });
});
