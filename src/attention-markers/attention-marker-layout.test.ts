import { describe, expect, it } from 'vitest';
import { AttentionMarkerLayout, type PlacedMark } from './attention-marker-layout';
import { ATTENTION_MARKER_SHAPES, type AttentionMarkerShape } from './attention-marker';
import type { AttentionMark } from './attention-marker-rule';
import type { MarkerPoint } from './marker-polygon';

/** `[drawn as, size with halo, colored stroke, halo stroke]`, px with one decimal. */
type Row = [string, string, string, string];

function rowOf(mark: PlacedMark): Row {
    const isRing = mark.shape === 'circle';
    return [
        isRing ? 'ring' : mark.strokePx === null ? `filled ${mark.shape}` : 'frame',
        (pathWidthPx(mark) + mark.haloStrokePx).toFixed(1),
        mark.strokePx?.toFixed(1) ?? '-',
        mark.haloStrokePx.toFixed(1),
    ];
}

function pathWidthPx(mark: PlacedMark): number {
    if (mark.shape === 'circle') {
        return 2 * mark.radiusPx;
    }
    const xs = mark.cornersPx.map(({ x }) => x);
    return Math.max(...xs) - Math.min(...xs);
}

function place(tileSidePx: number, shapes: AttentionMarkerShape[]): Row[] {
    return AttentionMarkerLayout.place(tileSidePx, marksOf(shapes)).map(rowOf);
}

function marksOf(shapes: readonly AttentionMarkerShape[]): AttentionMark[] {
    return shapes.map((shape) => ({ shape, color: '#112233' }));
}

describe("GIVEN the worked examples of Visit History's attention-marker-rendering.md", () => {
    it.each<[number, AttentionMarkerShape[], Row[]]>([
        [100, ['circle'], [['ring', '38.0', '4.6', '9.1']]],
        [100, ['square'], [['filled square', '38.0', '-', '2.3']]],
        [
            100,
            ['circle', 'square'],
            [
                ['ring', '72.7', '4.6', '9.1'],
                ['filled square', '38.0', '-', '2.3'],
            ],
        ],
        [
            200,
            ['square', 'circle', 'circle'],
            [
                ['frame', '112.6', '5.1', '7.7'],
                ['ring', '96.0', '7.7', '15.4'],
                ['ring', '64.0', '7.7', '15.4'],
            ],
        ],
        [
            100,
            ['circle', 'circle', 'circle', 'circle', 'circle'],
            ['94.0', '78.3', '62.7', '47.0', '31.3'].map((size): Row => ['ring', size, '3.8', '7.5']),
        ],
    ])('THEN a %d px tile with %j is drawn as listed there', (tileSidePx, shapes, expected) => {
        expect(place(tileSidePx, shapes)).toEqual(expected);
    });
});

describe('GIVEN a small tile and more marks than fit at the preferred size', () => {
    const SHAPES: AttentionMarkerShape[] = ['circle', 'square', 'circle', 'square', 'square', 'circle', 'circle'];

    it.each([16, 40, 64])('THEN on %d px every mark is drawn, in order', (tileSidePx) => {
        expect(place(tileSidePx, SHAPES).map(([drawnAs]) => drawnAs)).toEqual(
            SHAPES.map((shape) => (shape === 'circle' ? 'ring' : 'frame')),
        );
    });

    it.each([16, 40, 64])('THEN on %d px the outermost mark stays inside the tile', (tileSidePx) => {
        expect(Number(place(tileSidePx, SHAPES)[0]?.[1])).toBeLessThanOrEqual(tileSidePx);
    });
});

describe('GIVEN a tile smaller than the usual free space around marks', () => {
    it.each([6, 1])('THEN on %d px the marks still have a size', (tileSidePx) => {
        expect(AttentionMarkerLayout.stackSidePx(tileSidePx, [{ shape: 'circle', color: '#112233' }])).toBeGreaterThan(0);
    });
});

describe('GIVEN a stack of marks', () => {
    it('THEN its side is the size of the outermost mark with its halo', () => {
        const marks = (['circle', 'square'] as const).map((shape) => ({ shape, color: '#112233' }));
        expect(AttentionMarkerLayout.stackSidePx(100, marks).toFixed(1)).toBe('72.7');
    });
});

describe('GIVEN a lone mark of any shape', () => {
    const sideOf = (shape: AttentionMarkerShape): number => AttentionMarkerLayout.stackSidePx(150, marksOf([shape]));

    it.each(['square', 'triangle', 'diamond', 'hexagon', 'star'] as const)(
        'THEN a %s leaves the tile text about the room a circle leaves',
        (shape) => {
            expect(sideOf(shape)).toBeLessThanOrEqual(1.31 * sideOf('circle'));
        },
    );
});

describe('GIVEN no marks', () => {
    it('THEN the stack has no size', () => {
        expect(AttentionMarkerLayout.stackSidePx(100, [])).toBe(0);
    });

    it('THEN nothing is drawn', () => {
        expect(place(100, [])).toEqual([]);
    });
});

const PAIRS = ATTENTION_MARKER_SHAPES.flatMap((outer) =>
    ATTENTION_MARKER_SHAPES.map((inner): AttentionMarkerShape[] => [outer, inner]),
);
const DEEP_STACKS: AttentionMarkerShape[][] = [
    [...ATTENTION_MARKER_SHAPES],
    [...ATTENTION_MARKER_SHAPES].reverse(),
    [...ATTENTION_MARKER_SHAPES, ...ATTENTION_MARKER_SHAPES],
];
const SINGLES = ATTENTION_MARKER_SHAPES.map((shape): AttentionMarkerShape[] => [shape]);
const TILE_SIDES_PX = [16, 24, 100, 300];

describe('GIVEN marks of any shape in marks of any shape', () => {
    it.each([...PAIRS, ...DEEP_STACKS].map((shapes) => [shapes.join(' > '), shapes] as const))(
        'THEN no mark of %s touches the one around it',
        (_name, shapes) => {
            for (const tileSidePx of TILE_SIDES_PX) {
                const placed = AttentionMarkerLayout.place(tileSidePx, marksOf(shapes));
                placed.slice(1).forEach((inner, index) => {
                    const clear = strokeBorder(placed[index] ?? inner, 'inner');
                    expect(strokeBorder(inner, 'outer').every((point) => isInside(point, clear))).toBe(true);
                });
            }
        },
    );
});

describe('GIVEN a stack with any shape outside', () => {
    describe.each([...SINGLES, ...PAIRS, ...DEEP_STACKS].map((shapes) => [shapes.join(' > '), shapes] as const))(
        'WHEN %s is placed',
        (_name, shapes) => {
            const boxes = TILE_SIDES_PX.map((tileSidePx) => {
                const marks = marksOf(shapes);
                const points = AttentionMarkerLayout.place(tileSidePx, marks).flatMap((mark) => strokeBorder(mark, 'outer'));
                const [xs, ys] = [points.map(({ x }) => x), points.map(({ y }) => y)];
                const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
                const statedSidePx = AttentionMarkerLayout.stackSidePx(tileSidePx, marks);
                return { tileSidePx, left, right, top, bottom, statedSidePx };
            });

            it('THEN its box is centered on the tile', () => {
                for (const { tileSidePx, left, right, top, bottom } of boxes) {
                    expect(Math.max(Math.abs(left + right - tileSidePx), Math.abs(top + bottom - tileSidePx))).toBeCloseTo(0);
                }
            });

            it('THEN its box is as big as stated', () => {
                for (const { left, right, top, bottom, statedSidePx } of boxes) {
                    expect(Math.max(right - left, bottom - top)).toBeCloseTo(statedSidePx);
                }
            });

            it('THEN it is smaller than the tile', () => {
                for (const { tileSidePx, statedSidePx } of boxes) {
                    expect(statedSidePx).toBeLessThan(tileSidePx);
                }
            });
        },
    );
});

/** A multiple of 4, so that a circle's points include its left, right, top and bottom ends. */
const POINTS_PER_CIRCLE = 720;
const POINTS_PER_EDGE = 20;

/** Points on the inner or outer border of the halo as SVG paints it, with pointed (mitered) corners. */
function strokeBorder(mark: PlacedMark, side: 'inner' | 'outer'): MarkerPoint[] {
    const offsetPx = ((side === 'outer' ? 1 : -1) * mark.haloStrokePx) / 2;
    if (mark.shape === 'circle') {
        const radiusPx = mark.radiusPx + offsetPx;
        return Array.from({ length: POINTS_PER_CIRCLE }, (_, index) => {
            const angle = (2 * Math.PI * index) / POINTS_PER_CIRCLE;
            return { x: mark.centerPx.x + radiusPx * Math.cos(angle), y: mark.centerPx.y + radiusPx * Math.sin(angle) };
        });
    }
    const corners = mark.cornersPx;
    const next = (index: number): MarkerPoint => at(corners, index + 1);
    const moved = corners.map((corner, index) => {
        const before = edgeNormal(at(corners, index - 1), corner);
        const after = edgeNormal(corner, next(index));
        const miter = offsetPx / (1 + before.x * after.x + before.y * after.y);
        return { x: corner.x + miter * (before.x + after.x), y: corner.y + miter * (before.y + after.y) };
    });
    return moved.flatMap((from, index) => {
        const to = at(moved, index + 1);
        return Array.from({ length: POINTS_PER_EDGE }, (_, step) => ({
            x: from.x + ((to.x - from.x) * step) / POINTS_PER_EDGE,
            y: from.y + ((to.y - from.y) * step) / POINTS_PER_EDGE,
        }));
    });
}

function at(points: readonly MarkerPoint[], index: number): MarkerPoint {
    const point = points[(index + points.length) % points.length];
    if (point === undefined) {
        throw new Error('a polygon has corners');
    }
    return point;
}

/** Points out of a clockwise polygon. */
function edgeNormal(from: MarkerPoint, to: MarkerPoint): MarkerPoint {
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    return { x: (to.y - from.y) / length, y: (from.x - to.x) / length };
}

/** Counts how many borders a ray to the right crosses. */
function isInside(point: MarkerPoint, border: readonly MarkerPoint[]): boolean {
    const crossings = border.filter((from, index) => {
        const to = at(border, index + 1);
        return (
            from.y > point.y !== to.y > point.y && point.x < from.x + ((point.y - from.y) * (to.x - from.x)) / (to.y - from.y)
        );
    });
    return crossings.length % 2 === 1;
}
