import { beforeEach, describe, expect, it } from 'vitest';
import type { AttentionMarker } from './attention-marker';
import { AttentionMarkerListEditor } from './attention-marker-list-editor';

const named = (tag: string): AttentionMarker => ({ shape: 'circle', tags: [tag], color: '#112233' });

describe('GIVEN the shape rules a, b and c in the editor', () => {
    let saved: readonly AttentionMarker[];
    let editor: AttentionMarkerListEditor;
    beforeEach(() => {
        saved = ['a', 'b', 'c'].map(named);
        editor = new AttentionMarkerListEditor({
            current: () => saved,
            change: async (markers) => { saved = markers; },
        });
    });
    const names = (): string => saved.map(({ tags }) => tags[0] ?? '_').join('');

    it('THEN an edit changes only that rule', () => {
        editor.edit(1, { tags: ['x'] });
        expect(saved).toEqual([named('a'), named('x'), named('c')]);
    });

    it('THEN a new rule comes last', () => {
        editor.add();
        expect(names()).toBe('abc_');
    });

    it.each([
        ['out', 1, 0, 'bac'],
        ['in', 1, 2, 'acb'],
        ['past the first place', 0, -1, 'abc'],
        ['past the last place', 2, 3, 'abc'],
    ])('THEN a move %s gives the new order', (_name, from, to, expected) => {
        editor.move(from, to);
        expect(names()).toBe(expected);
    });

    it('THEN nothing can be undone yet', () => {
        expect(editor.canUndoRemove()).toBe(false);
    });

    describe('WHEN b is removed', () => {
        beforeEach(() => editor.remove(1));

        it('THEN the others stay', () => {
            expect(names()).toBe('ac');
        });

        it('THEN undo puts it back in its place', () => {
            editor.undoRemove();
            expect(names()).toBe('abc');
        });

        it('THEN it can be undone only once', () => {
            editor.undoRemove();
            expect(editor.canUndoRemove()).toBe(false);
        });
    });
});
