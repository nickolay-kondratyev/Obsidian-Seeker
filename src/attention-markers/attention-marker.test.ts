import { describe, expect, it } from 'vitest';
import {
    ATTENTION_MARKER_SHAPES,
    attentionMarkersFromPersisted,
    DEFAULT_ATTENTION_MARKERS,
    NEW_ATTENTION_MARKER,
} from './attention-marker';

const WAIT = { shape: 'square', tags: ['wait'], color: '#0000ff' };

describe('GIVEN saved shape rules', () => {
    it.each([
        ['nothing saved', undefined],
        ['a non-array', { shape: 'circle' }],
    ])('THEN %s gives the defaults', (_case, saved) => {
        expect(attentionMarkersFromPersisted(saved)).toEqual(DEFAULT_ATTENTION_MARKERS);
    });

    it('THEN an empty list stays empty', () => {
        expect(attentionMarkersFromPersisted([])).toEqual([]);
    });

    it('THEN an entry that is not an object is dropped', () => {
        expect(attentionMarkersFromPersisted([null, 'x', WAIT])).toEqual([WAIT]);
    });

    it.each(ATTENTION_MARKER_SHAPES)('THEN a %s is kept', (shape) => {
        expect(attentionMarkersFromPersisted([{ ...WAIT, shape }])).toEqual([{ ...WAIT, shape }]);
    });

    it('THEN a rule with a bad shape and color keeps its tags, cleaned', () => {
        expect(attentionMarkersFromPersisted([{ shape: 'blob', tags: ['#decision', 3], color: 'red' }])).toEqual([
            { ...NEW_ATTENTION_MARKER, tags: ['decision'] },
        ]);
    });
});
