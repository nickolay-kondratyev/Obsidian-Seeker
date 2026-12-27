import 'fake-indexeddb/auto';
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { SEARCH_ALIAS_EXAMPLES, searchAliasErrors, searchAliasExpansion, type SearchAlias } from './search-alias';
import { applySearchAlias, serializePill, type PillToken } from './query-field';
import { Scenario } from './test-harness/scenario';

const CTH: SearchAlias = { alias: 'cth', expansion: 'comm-to-human/' };
const NOW_MS = new Date(2026, 9, 30, 12).getTime();
const TAG_PILL: PillToken = { op: 'tag', value: 'a' };

// `|` marks the caret.
function expand(marked: string, aliases: SearchAlias[], tokens: PillToken[] = []): { shown: string; pills: string[] } | null {
    const next = applySearchAlias({ text: marked.replace('|', ''), tokens }, marked.indexOf('|'), aliases, NOW_MS);
    return next && {
        shown: `${next.text.slice(0, next.caret)}|${next.text.slice(next.caret)}`,
        pills: next.tokens.map(serializePill),
    };
}

describe('searchAliasErrors', () => {
    it.each<[string, SearchAlias[], boolean[]]>([
        ['a complete row', [CTH], [false]],
        ['a just-added blank row', [{ alias: '', expansion: '' }], [false]],
        ['a row without search text', [{ alias: 'cth', expansion: ' ' }], [true]],
        ['a row without alias', [{ alias: '', expansion: '#a' }], [true]],
        ['an alias of two words', [{ alias: 'c th', expansion: '#a' }], [true]],
        ['a repeated alias', [CTH, { alias: 'CTH', expansion: '#a' }], [false, true]],
    ])('GIVEN %s THEN only wrong rows have an error', (_name, rows, wrong) => {
        expect(searchAliasErrors(rows).map(e => e !== null)).toEqual(wrong);
    });
});

describe('searchAliasExpansion', () => {
    it('ignores capitals', () => {
        expect(searchAliasExpansion('CtH', [CTH])).toBe('comm-to-human/');
    });

    it('skips an invalid row', () => {
        expect(searchAliasExpansion('cth', [{ alias: 'cth', expansion: '' }])).toBeNull();
    });
});

describe('applySearchAlias — Ctrl+Space in the search box', () => {
    it('turns the alias into its filter pill', () => {
        expect(expand('cth|', [CTH])).toEqual({ shown: '|', pills: ['comm-to-human/'] });
    });

    it('keeps the other words, the caret position and the earlier pills', () => {
        expect(expand('one cth| two', [CTH], [TAG_PILL])).toEqual({ shown: 'one | two', pills: [serializePill(TAG_PILL), 'comm-to-human/'] });
    });

    it('puts plain words in the place of the alias, next to several filters', () => {
        expect(expand('my cth|', [{ alias: 'cth', expansion: '#b open question f:reply' }]))
            .toEqual({ shown: 'my open question|', pills: [serializePill({ op: 'tag', value: 'b' }), 'filter:reply'] });
    });

    it('turns today into opened-after the current day', () => {
        expect(expand('today|', [{ alias: 'today', expansion: 'opened-after:0d' }])).toEqual({ shown: '|', pills: ['opened-after:2026-10-30'] });
    });

    it.each(SEARCH_ALIAS_EXAMPLES)('the settings example $alias → $expansion becomes one filter', example => {
        const next = expand(`${example.alias}|`, [...SEARCH_ALIAS_EXAMPLES]);
        expect([next?.shown, next?.pills.length]).toEqual(['|', 1]);
    });

    it.each(['other|', 'cth |', 'c|th', 'xcth|', '|'])('does nothing for %s', marked => {
        expect(expand(marked, [CTH])).toBeNull();
    });
});

describe('GIVEN an indexed vault and the alias cth → comm-to-human/', () => {
    let s: Scenario;
    beforeEach(async () => {
        s = new Scenario();
        await s.boot({ searchAliases: [CTH] });
        s.vault.write('comm-to-human/reply.md', 'zephyrquartz answer', NOW_MS);
        s.vault.write('other/plan.md', 'zephyrquartz cth plan', NOW_MS);
        await s.coldStart();
    });
    afterEach(async () => { await s.teardown(); });

    const paths = async (query: string): Promise<string[]> => (await s.orch.search(query)).results.map(r => r.note_path).sort();

    it('WHEN the alias is expanded THEN only notes in the folder are listed', async () => {
        const { shown, pills } = expand('zephyrquartz cth|', [CTH])!;
        expect(await paths([...pills, shown.replace('|', '')].join(' '))).toEqual(['comm-to-human/reply.md']);
    });

    it('WHEN today → opened-after:0d is expanded THEN only notes opened since midnight are listed', async () => {
        const midnight = new Date().setHours(0, 0, 0, 0);
        await s.create('late.md', 'zephyrquartz yesterday', midnight - 1);
        await s.create('early.md', 'zephyrquartz today', midnight);
        const next = applySearchAlias({ text: 'today', tokens: [] }, 'today'.length, SEARCH_ALIAS_EXAMPLES, Date.now())!;
        const listed = await paths(next.tokens.map(serializePill).join(' '));
        expect([listed.includes('early.md'), listed.includes('late.md')]).toEqual([true, false]);
    });

    it('WHEN the alias is not expanded THEN it stays a normal word', async () => {
        expect(await paths('zephyrquartz cth')).toContain('other/plan.md');
    });
});
