import { describe, expect, it } from 'vitest';
import { boardTileLayout } from './board-tile-layout';
import type { AttentionMark } from '../attention-markers/attention-marker-rule';

const CIRCLE: AttentionMark = { shape: 'circle', color: '#ff0000' };
const SQUARE: AttentionMark = { shape: 'square', color: '#00ff00' };

describe('GIVEN a tile without shapes', () => {
    it.each([[92, 6], [132, 8], [160, 10]])('THEN a %dpx tile has %d title lines', (side, lines) => {
        expect(boardTileLayout(side, [])).toEqual({ marksSidePx: 0, titleLines: lines });
    });
});

describe('GIVEN a tile with one shape', () => {
    it.each([[92, 3], [132, 5], [160, 6]])('THEN a %dpx tile has %d title lines', (side, lines) => {
        expect(boardTileLayout(side, [CIRCLE]).titleLines).toBe(lines);
    });
});

describe('GIVEN a tile with a deep stack of shapes', () => {
    const DEEP_STACK = [CIRCLE, SQUARE, CIRCLE, SQUARE];

    it.each([[92, 3], [132, 4], [160, 6]])('THEN a %dpx tile still has %d title lines', (side, lines) => {
        expect(boardTileLayout(side, DEEP_STACK).titleLines).toBe(lines);
    });

    it('THEN the shapes take at most 40% of the side', () => {
        expect(boardTileLayout(100, DEEP_STACK).marksSidePx).toBe(40);
    });
});

it('GIVEN a tile that is too low for one line THEN it still shows one', () => {
    expect(boardTileLayout(12, []).titleLines).toBe(1);
});
