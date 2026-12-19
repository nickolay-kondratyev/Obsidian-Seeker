import { describe, it, expect } from 'vitest';
import {
    DEFAULT_DIRECT_MATCH_RULES,
    chunkMentionsValue,
    compileDirectMatchRules,
    directMatchKeys,
    directMatchLabel,
    directMatchRuleError,
    directMatchRulesFromPersisted,
    directMatchTooltip,
    matchingDirectMatchKey,
    mentionLabel,
    mentionTooltip,
    mergePinnedResults,
    selectDirectMatchRows,
    simpleSearchKeys,
    textMentionsValue,
    type DirectMatchCandidate,
    type DirectMatchRule,
} from './direct-match';

const DEFAULT_COMPILED = compileDirectMatchRules(DEFAULT_DIRECT_MATCH_RULES);

function rule(pattern: string, field = 'id', simpleSearch = false): DirectMatchRule {
    return { pattern, field, simpleSearch };
}

function chunk(note_path: string, properties: Record<string, string | string[]>, start_line = 1): DirectMatchCandidate {
    return { note_path, start_line, metadata: { properties } };
}

describe('directMatchRulesFromPersisted', () => {
    it('GIVEN no persisted key THEN seeds the default rule with simple search off', () => {
        expect(directMatchRulesFromPersisted(undefined)).toEqual([{ pattern: '^tid_.*_e$', field: 'id', simpleSearch: false }]);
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
        expect(directMatchRulesFromPersisted(raw)).toEqual([{ pattern: '(', field: 'id', simpleSearch: false }]);
    });

    it('GIVEN a non-array value THEN falls back to the defaults', () => {
        expect(directMatchRulesFromPersisted('nope')).toEqual([{ pattern: '^tid_.*_e$', field: 'id', simpleSearch: false }]);
    });

    it('GIVEN a rule saved before simpleSearch existed THEN loads with simpleSearch off', () => {
        expect(directMatchRulesFromPersisted([{ pattern: '^x$', field: 'slug' }])).toEqual([
            { pattern: '^x$', field: 'slug', simpleSearch: false },
        ]);
    });

    it('GIVEN a rule with simpleSearch on THEN keeps it on', () => {
        expect(directMatchRulesFromPersisted([{ pattern: '^x$', field: 'slug', simpleSearch: true }])).toEqual([
            { pattern: '^x$', field: 'slug', simpleSearch: true },
        ]);
    });

    it('GIVEN a non-boolean simpleSearch THEN treats it as off', () => {
        expect(directMatchRulesFromPersisted([{ pattern: '^x$', field: 'slug', simpleSearch: 'yes' }])).toEqual([
            { pattern: '^x$', field: 'slug', simpleSearch: false },
        ]);
    });
});

describe('directMatchRuleError', () => {
    it('GIVEN the default rule THEN reports no problem', () => {
        expect(directMatchRuleError(DEFAULT_DIRECT_MATCH_RULES[0])).toBeNull();
    });

    it('GIVEN an invalid regex THEN explains it in plain language', () => {
        expect(directMatchRuleError(rule('([a-z'))).toMatch(/^This pattern is not a valid regular expression/);
    });

    it('GIVEN an empty pattern THEN asks for one', () => {
        expect(directMatchRuleError(rule('  '))).toMatch(/Enter a pattern/);
    });

    it('GIVEN an empty property THEN asks for the property', () => {
        expect(directMatchRuleError(rule('^x$', ' '))).toMatch(/Enter the property name/);
    });
});

describe('compileDirectMatchRules', () => {
    it('GIVEN an invalid regex among valid rules THEN skips only the invalid one', () => {
        const compiled = compileDirectMatchRules([rule('(', 'id'), rule('^a$', ' slug ')]);
        expect(compiled.map(r => r.field)).toEqual(['slug']);
    });

    it('GIVEN a simple-search rule THEN carries the flag onto the compiled rule', () => {
        const compiled = compileDirectMatchRules([rule('^a$', 'id', true), rule('^b$', 'id')]);
        expect(compiled.map(r => r.simpleSearch)).toEqual([true, false]);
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
        const rules = compileDirectMatchRules([rule('JIRA-\\d+', 'ticket')]);
        expect(directMatchKeys('(JIRA-42)', rules)).toEqual([{ field: 'ticket', value: 'JIRA-42' }]);
    });

    it('GIVEN a pattern that matches empty text THEN ignores the empty match', () => {
        expect(directMatchKeys('word', compileDirectMatchRules([rule('x*')]))).toEqual([]);
    });

    it('GIVEN several rules match THEN yields keys in rule order, deduped', () => {
        const rules = compileDirectMatchRules([rule('^\\d+$', 'num'), rule('^.+$', 'id')]);
        expect(directMatchKeys('7 7', rules)).toEqual([{ field: 'num', value: '7' }, { field: 'id', value: '7' }]);
    });
});

describe('simpleSearchKeys', () => {
    const enabled = compileDirectMatchRules([rule('^tid_.*_e$', 'id', true)]);

    it('GIVEN the free text is one id of an enabled rule THEN yields that key', () => {
        expect(simpleSearchKeys('tid_724_e', enabled)).toEqual([{ field: 'id', value: 'tid_724_e' }]);
    });

    it('GIVEN several ids of enabled rules THEN yields every key', () => {
        expect(simpleSearchKeys('tid_724_e tid_725_e', enabled)).toEqual([
            { field: 'id', value: 'tid_724_e' },
            { field: 'id', value: 'tid_725_e' },
        ]);
    });

    it('GIVEN the query has extra text outside the rule THEN returns null (hybrid)', () => {
        expect(simpleSearchKeys('tid_724_e retro notes', enabled)).toBeNull();
    });

    it('GIVEN the rule toggle is off THEN returns null (hybrid)', () => {
        expect(simpleSearchKeys('tid_724_e', compileDirectMatchRules([rule('^tid_.*_e$', 'id', false)]))).toBeNull();
    });

    it('GIVEN no free text THEN returns null', () => {
        expect(simpleSearchKeys('', enabled)).toBeNull();
    });
});

describe('textMentionsValue', () => {
    it('GIVEN the id is a standalone word THEN matches', () => {
        expect(textMentionsValue('see tid_724_e for context', 'tid_724_e')).toBe(true);
    });

    it('GIVEN the id is wrapped in punctuation or brackets THEN matches', () => {
        expect(textMentionsValue('(tid_724_e).', 'tid_724_e')).toBe(true);
        expect(textMentionsValue('[[tid_724_e]]', 'tid_724_e')).toBe(true);
    });

    it('GIVEN the id is glued to a word character THEN does not match', () => {
        expect(textMentionsValue('tid_724_e2', 'tid_724_e')).toBe(false);
        expect(textMentionsValue('my_tid_724_e', 'tid_724_e')).toBe(false);
        expect(textMentionsValue('Xtid_724_e', 'tid_724_e')).toBe(false);
    });

    it('GIVEN a later standalone occurrence THEN matches', () => {
        expect(textMentionsValue('tid_724_e2 and tid_724_e', 'tid_724_e')).toBe(true);
    });

    it('GIVEN the value is empty THEN never matches', () => {
        expect(textMentionsValue('tid_724_e', '')).toBe(false);
    });
});

describe('chunkMentionsValue', () => {
    const candidate = (title: string, properties: Record<string, string | string[]>) => ({ title, metadata: { properties } });

    it('GIVEN the body mentions the id THEN matches', () => {
        expect(chunkMentionsValue(candidate('Title', {}), 'mentions tid_724_e here', 'tid_724_e')).toBe(true);
    });

    it('GIVEN the title mentions the id THEN matches', () => {
        expect(chunkMentionsValue(candidate('tid_724_e notes', {}), 'body', 'tid_724_e')).toBe(true);
    });

    it('GIVEN a frontmatter property value equals the id THEN matches', () => {
        expect(chunkMentionsValue(candidate('Title', { id: 'tid_724_e' }), 'body', 'tid_724_e')).toBe(true);
    });

    it('GIVEN a list property contains the id THEN matches', () => {
        expect(chunkMentionsValue(candidate('Title', { related: ['other', 'tid_724_e'] }), 'body', 'tid_724_e')).toBe(true);
    });

    it('GIVEN neither title, body, nor properties mention it THEN does not match', () => {
        expect(chunkMentionsValue(candidate('Title', { id: 'tid_999_e' }), 'body', 'tid_724_e')).toBe(false);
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

    it('GIVEN a mention value THEN the label names it', () => {
        expect(mentionLabel('tid_abc_e')).toBe('Mentions tid_abc_e');
    });

    it('GIVEN a mention value THEN the tooltip explains why the row is above non-mentions', () => {
        expect(mentionTooltip('tid_abc_e')).toBe('This note mentions tid_abc_e in its text or properties. Simple search: Settings → Seeker → Direct matches.');
    });
});
