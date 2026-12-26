import type { AttentionMark } from './attention-marker-rule';
import { MarkerPolygon, type MarkerPoint, type PolygonMarkerShape } from './marker-polygon';

interface PlacedMarkBase {
    /** `#rrggbb` */
    readonly color: string;
    /** Width of the dark halo stroke under (ring, frame) or around (filled polygon) the color. */
    readonly haloStrokePx: number;
}

/** A circle mark is always a ring. */
export interface PlacedRing extends PlacedMarkBase {
    readonly shape: 'circle';
    /** From the top left corner of the tile. */
    readonly centerPx: MarkerPoint;
    /** Radius of the stroke's center line. */
    readonly radiusPx: number;
    readonly strokePx: number;
}

/** Any other mark: filled when innermost, else a frame around the marks inside it. */
export interface PlacedPolygon extends PlacedMarkBase {
    readonly shape: PolygonMarkerShape;
    /** Corners of the stroke's center line, from the top left corner of the tile. */
    readonly cornersPx: readonly MarkerPoint[];
    /** Null: a filled polygon. */
    readonly strokePx: number | null;
}

export type PlacedMark = PlacedRing | PlacedPolygon;

/** Free space between the outermost mark and the tile edge. */
const TILE_PADDING_PX = 3;
/** Limits the padding on tiles below 16px. WHY: a fixed padding leaves no room for marks on a tile of 6px or less. */
const MAX_PADDING_TO_TILE_SIDE = 3 / 16;
/** Base size = twice the distance from the innermost mark's anchor to its edges, halo included (the side of a square), as a share of the tile side, within these bounds. A stack that does not fit gets a smaller base. */
const BASE_TO_TILE_SIDE = 0.38;
const MIN_PREFERRED_BASE_PX = 20;
const MAX_BASE_PX = 64;
/** Widths as shares of the base size, the same for the whole stack: outer marks do not get thicker. */
const RING_STROKE_TO_BASE = 0.12;
const RING_HALO_TO_BASE = 0.24;
const FRAME_STROKE_TO_BASE = 0.08;
const FRAME_HALO_TO_BASE = 0.12;
const FILLED_HALO_TO_BASE = 0.06;
const NESTED_GAP_TO_BASE = 0.02;
/** Half a base size: see BASE_TO_TILE_SIDE. */
const INNERMOST_UNIT_INRADIUS = 0.5;
/** Longest box side of the innermost mark, in base sizes. WHY: at equal inradius a star or triangle is about twice as wide as a circle and takes the room of the tile text. */
const MAX_INNERMOST_SIDE = 1.3;

interface SizedMark {
    readonly mark: AttentionMark;
    /** From the anchor to each edge (or the radius), halo included, in base sizes. */
    readonly unitInradius: number;
}

/** The box around a mark, relative to its anchor. */
interface MarkBox {
    readonly center: MarkerPoint;
    /** The longer one. */
    readonly side: number;
}

const NO_MARKS_BOX: MarkBox = { center: { x: 0, y: 0 }, side: 0 };

/**
 * Sizes nested attention marks like the Visit History heatmap does: see section 4 of its
 * `docs/attention-marker-rendering.md`; the unit test holds that page's worked examples for circles and squares.
 * Differences: square corners are sharp, there are more shapes, and on a small tile that heatmap drops the inner marks.
 * Here every mark stays, because a missing one hides what the note needs from the human.
 *
 * All marks share one anchor. The box of the whole stack, not the anchor, is in the center of the tile: a triangle
 * reaches farther up than down.
 */
export class AttentionMarkerLayout {
    /** All marks, outermost first (= paint order). The whole stack shrinks until it fits the tile. */
    static place(tileSidePx: number, marks: readonly AttentionMark[]): PlacedMark[] {
        const sized = AttentionMarkerLayout.sized(marks);
        const unitBox = AttentionMarkerLayout.unitBoxOf(sized);
        const basePx = AttentionMarkerLayout.fittingBasePx(tileSidePx, unitBox.side);
        const anchorPx = {
            x: tileSidePx / 2 - unitBox.center.x * basePx,
            y: tileSidePx / 2 - unitBox.center.y * basePx,
        };
        return sized.map(({ mark, unitInradius }, depth) =>
            AttentionMarkerLayout.placed(mark, anchorPx, unitInradius * basePx, basePx, depth < sized.length - 1),
        );
    }

    /** Side of the square around the whole stack, halo included, in the center of the tile. 0 without marks. */
    static stackSidePx(tileSidePx: number, marks: readonly AttentionMark[]): number {
        const { side } = AttentionMarkerLayout.unitBoxOf(AttentionMarkerLayout.sized(marks));
        return side === 0 ? 0 : side * AttentionMarkerLayout.fittingBasePx(tileSidePx, side);
    }

    /** The preferred base size, reduced until the stack fits. */
    private static fittingBasePx(tileSidePx: number, unitSide: number): number {
        const preferredPx = Math.min(MAX_BASE_PX, Math.max(MIN_PREFERRED_BASE_PX, tileSidePx * BASE_TO_TILE_SIDE));
        const paddingPx = Math.min(TILE_PADDING_PX, tileSidePx * MAX_PADDING_TO_TILE_SIDE);
        return Math.min(preferredPx, (tileSidePx - 2 * paddingPx) / unitSide);
    }

    /** Sizes grow outward from the innermost mark; input and output are outermost first. */
    private static sized(marks: readonly AttentionMark[]): SizedMark[] {
        const innermostFirst: SizedMark[] = [];
        for (const mark of [...marks].reverse()) {
            const inner = innermostFirst[innermostFirst.length - 1];
            innermostFirst.push({
                mark,
                unitInradius:
                    inner === undefined
                        ? AttentionMarkerLayout.innermostUnitInradius(mark)
                        : AttentionMarkerLayout.wrappingUnitInradius(mark, inner),
            });
        }
        return innermostFirst.reverse();
    }

    private static innermostUnitInradius(mark: AttentionMark): number {
        const sideAtInradiusOne = AttentionMarkerLayout.unitBoxOf([{ mark, unitInradius: 1 }]).side;
        return Math.min(INNERMOST_UNIT_INRADIUS, MAX_INNERMOST_SIDE / sideAtInradiusOne);
    }

    private static wrappingUnitInradius(outer: AttentionMark, inner: SizedMark): number {
        const halo = outer.shape === 'circle' ? RING_HALO_TO_BASE : FRAME_HALO_TO_BASE;
        const innerReach = inner.unitInradius * MarkerPolygon.sizeAround(inner.mark.shape, outer.shape);
        return innerReach + NESTED_GAP_TO_BASE / 2 + halo;
    }

    /** The box around the whole stack, in base sizes. It is the outermost mark's box: that mark holds all others. */
    private static unitBoxOf(sized: readonly SizedMark[]): MarkBox {
        const outermost = sized[0];
        if (outermost === undefined) {
            return NO_MARKS_BOX;
        }
        const { mark, unitInradius } = outermost;
        const polygon = MarkerPolygon.of(mark.shape);
        if (polygon === null) {
            return { center: { x: 0, y: 0 }, side: 2 * unitInradius };
        }
        const xs = polygon.vertices.map(({ x }) => x * unitInradius);
        const ys = polygon.vertices.map(({ y }) => y * unitInradius);
        const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
        return { center: { x: (left + right) / 2, y: (top + bottom) / 2 }, side: Math.max(right - left, bottom - top) };
    }

    /** A stroke is centered on its path, so the path is half a halo inside `inradiusPx`. */
    private static placed(
        mark: AttentionMark,
        anchorPx: MarkerPoint,
        inradiusPx: number,
        basePx: number,
        holdsMark: boolean,
    ): PlacedMark {
        const { shape, color } = mark;
        if (shape === 'circle') {
            const haloStrokePx = basePx * RING_HALO_TO_BASE;
            const strokePx = basePx * RING_STROKE_TO_BASE;
            return { shape, color, haloStrokePx, strokePx, centerPx: anchorPx, radiusPx: inradiusPx - haloStrokePx / 2 };
        }
        const haloStrokePx = basePx * (holdsMark ? FRAME_HALO_TO_BASE : FILLED_HALO_TO_BASE);
        const pathInradiusPx = inradiusPx - haloStrokePx / 2;
        return {
            shape,
            color,
            haloStrokePx,
            strokePx: holdsMark ? basePx * FRAME_STROKE_TO_BASE : null,
            cornersPx: MarkerPolygon.of(shape).vertices.map(({ x, y }) => ({
                x: anchorPx.x + x * pathInradiusPx,
                y: anchorPx.y + y * pathInradiusPx,
            })),
        };
    }
}
