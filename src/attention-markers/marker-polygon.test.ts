import { describe, expect, it } from 'vitest';
import { ATTENTION_MARKER_SHAPES } from './attention-marker';
import { MarkerPolygon } from './marker-polygon';

describe('GIVEN a star around a mark', () => {
    it.each(['star', 'hexagon'] as const)('THEN it needs no more size than around itself to hold a %s', (inner) => {
        expect(MarkerPolygon.sizeAround(inner, 'star')).toBeLessThan(1.2);
    });

    it('THEN a star of the same size fits', () => {
        expect(MarkerPolygon.sizeAround('star', 'star')).toBeCloseTo(1);
    });
});

describe('GIVEN a mark around the same shape', () => {
    it.each(ATTENTION_MARKER_SHAPES)('THEN a %s needs the size of the inner one', (shape) => {
        expect(MarkerPolygon.sizeAround(shape, shape)).toBeCloseTo(1);
    });
});
