import { describe, expect, it } from 'vitest';
import { boardGrid, MAX_TILE_PX, MIN_TILE_PX, TILE_GAP_PX } from './board-grid';

describe('GIVEN the board beside the default list', () => {
    it.each([
        ['1120 x 700', 388, 420, 10, 3, 102],
        ['1120 x 700', 388, 420, 20, 4, 94],
        ['1120 x 700', 388, 420, 50, 4, 94],
        ['1440 x 860', 690, 540, 10, 4, 160],
        ['1440 x 860', 690, 540, 20, 5, 132],
        ['1440 x 860', 690, 540, 50, 7, 96],
        ['1920 x 1000', 936, 650, 10, 5, 160],
        ['1920 x 1000', 936, 650, 20, 5, 160],
        ['1920 x 1000', 936, 650, 50, 9, 101],
    ])('THEN in a %s window (board %d x %d) %d results are %d columns of %d px', (_window, width, height, count, columns, tileSidePx) => {
        expect(boardGrid(count, width, height)).toEqual({ columns, tileSidePx });
    });
});

describe('GIVEN any board size and result count', () => {
    const SIZES_PX = [60, 91, 92, 200, 388, 690, 1500];
    const COUNTS = [1, 2, 7, 20, 50];
    const grids = SIZES_PX.flatMap((width) => SIZES_PX.flatMap((height) => COUNTS.map((count) => ({ count, width, height, ...boardGrid(count, width, height) }))));

    it('THEN the tiles never exceed the width', () => {
        for (const { columns, tileSidePx, width } of grids) {
            expect(columns * tileSidePx + (columns - 1) * TILE_GAP_PX).toBeLessThanOrEqual(width);
        }
    });

    it('THEN no tile is larger than the maximum', () => {
        expect(Math.max(...grids.map((grid) => grid.tileSidePx))).toBe(MAX_TILE_PX);
    });

    it('THEN a tile is smaller than the minimum only where one column has no more room', () => {
        for (const { tileSidePx, width } of grids) expect(tileSidePx).toBeGreaterThanOrEqual(Math.min(width, MIN_TILE_PX));
    });

    it('THEN there is never an empty column', () => {
        for (const { columns, count } of grids) expect(columns).toBeLessThanOrEqual(count);
    });
});

it('GIVEN one result THEN it is one tile of the maximum size', () => {
    expect(boardGrid(1, 690, 540)).toEqual({ columns: 1, tileSidePx: MAX_TILE_PX });
});

it('GIVEN two numbers of columns with equal tiles THEN the board takes more columns', () => {
    // 3 tiles of 100px fit as 2 + 1 and as 3 in one row.
    expect(boardGrid(3, 3 * 100 + 2 * TILE_GAP_PX, 2 * 100 + TILE_GAP_PX).columns).toBe(3);
});

it.each([[0, 400, 400], [5, 0, 400], [5, 400, 0]])('GIVEN %d results on %d x %d px THEN nothing is drawn', (count, width, height) => {
    expect(boardGrid(count, width, height)).toEqual({ columns: 1, tileSidePx: 0 });
});
