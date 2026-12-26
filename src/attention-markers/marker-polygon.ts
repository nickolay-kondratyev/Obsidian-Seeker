import type { AttentionMarkerShape } from './attention-marker';

export type PolygonMarkerShape = Exclude<AttentionMarkerShape, 'circle'>;

/** x grows to the right, y grows down. */
export interface MarkerPoint {
    readonly x: number;
    readonly y: number;
}

/** The outer corners of the star are this many times farther from its anchor than the inner ones. Chunky: thin tips vanish on small tiles. */
const STAR_OUTER_TO_INNER_RADIUS = 2;

/**
 * The outline of a marker shape around its anchor (0, 0), scaled so that the line through every edge is at distance 1
 * from the anchor. WHY: a stroke moves each edge by the same distance, so its borders are scaled copies of the outline.
 */
export class MarkerPolygon {
    private constructor(
        readonly vertices: readonly MarkerPoint[],
        /** Unit vectors from the anchor, at right angles to each edge. */
        private readonly edgeNormals: readonly MarkerPoint[],
    ) {}

    /** Null: a circle, which has no corners. */
    static of(shape: PolygonMarkerShape): MarkerPolygon;
    static of(shape: AttentionMarkerShape): MarkerPolygon | null;
    static of(shape: AttentionMarkerShape): MarkerPolygon | null {
        return shape === 'circle' ? null : MARKER_POLYGONS[shape];
    }

    /**
     * The size `outer` needs to hold `inner` of size 1, borders touching. The size of a shape is the distance from its
     * anchor to its edges, or the radius of a circle. A circle in a star keeps some room.
     */
    static sizeAround(inner: AttentionMarkerShape, outer: AttentionMarkerShape): number {
        const innerPolygon = MarkerPolygon.of(inner);
        if (innerPolygon === null) {
            return 1;
        }
        const outerPolygon = MarkerPolygon.of(outer);
        return outerPolygon === null
            ? Math.max(...innerPolygon.vertices.map(({ x, y }) => Math.hypot(x, y)))
            : outerPolygon.sizeToHold(innerPolygon);
    }

    /** Corners at equal angles, clockwise from `firstCornerTurn` (in full turns; 0 = straight up), with `radii` in rotation. */
    static around(cornerCount: number, firstCornerTurn = 0, radii: readonly number[] = [1]): MarkerPolygon {
        const corners = Array.from({ length: cornerCount }, (_, index): MarkerPoint => {
            const angle = 2 * Math.PI * (firstCornerTurn + index / cornerCount);
            const radius = radii[index % radii.length] ?? 1;
            return { x: radius * Math.sin(angle), y: -radius * Math.cos(angle) };
        });
        const edges = corners.map((from, index) => edgeLine(from, corners[(index + 1) % cornerCount] ?? from));
        // By symmetry, every edge has the same distance.
        const distance = edges[0]?.distance ?? 1;
        return new MarkerPolygon(
            corners.map(({ x, y }) => ({ x: x / distance, y: y / distance })),
            edges.map(({ normal }) => normal),
        );
    }

    /**
     * The size this shape needs to hold `inner`. WHY not the farthest reach past any edge line: behind the inner corners
     * of a star there is more room than its edge lines say.
     */
    private sizeToHold(inner: MarkerPolygon): number {
        // The needed size is linear between two corner rays: its maximum is at a corner of `inner`, or on such a ray.
        const points = [...inner.vertices, ...inner.crossingsOfRays(this.vertices)];
        return Math.max(...points.map((point) => this.sizeToReach(point)));
    }

    /** The size at which the outline goes through `point`. */
    private sizeToReach(point: MarkerPoint): number {
        // Exactly one edge has the point between the rays through its two corners.
        const edge = this.vertices.findIndex(
            (from, index) =>
                cross(from, point) >= 0 && cross(point, this.vertices[index + 1] ?? this.vertices[0] ?? from) > 0,
        );
        const normal = this.edgeNormals[edge] ?? point;
        return point.x * normal.x + point.y * normal.y;
    }

    /** Where the outline crosses the rays from the anchor through `throughPoints`. */
    private crossingsOfRays(throughPoints: readonly MarkerPoint[]): MarkerPoint[] {
        return this.vertices.flatMap((from, index) => {
            const to = this.vertices[index + 1] ?? this.vertices[0] ?? from;
            return throughPoints.flatMap((ray) => {
                const [fromSide, toSide] = [cross(ray, from), cross(ray, to)];
                if (fromSide * toSide >= 0) {
                    return [];
                }
                const share = fromSide / (fromSide - toSide);
                const point = { x: from.x + share * (to.x - from.x), y: from.y + share * (to.y - from.y) };
                // The line crosses on both sides of the anchor; a ray only on one.
                return point.x * ray.x + point.y * ray.y > 0 ? [point] : [];
            });
        });
    }
}

/** Positive: `to` is clockwise from `from`, seen from the anchor. */
function cross(from: MarkerPoint, to: MarkerPoint): number {
    return from.x * to.y - from.y * to.x;
}

/** The line through a clockwise edge: its unit normal away from the anchor, and its distance from the anchor. */
function edgeLine(from: MarkerPoint, to: MarkerPoint): { normal: MarkerPoint; distance: number } {
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    const normal = { x: (to.y - from.y) / length, y: (from.x - to.x) / length };
    return { normal, distance: from.x * normal.x + from.y * normal.y };
}

const MARKER_POLYGONS: Record<PolygonMarkerShape, MarkerPolygon> = {
    square: MarkerPolygon.around(4, 1 / 8),
    triangle: MarkerPolygon.around(3),
    diamond: MarkerPolygon.around(4),
    // Flat on top: with a corner on top it looks like the diamond on small tiles.
    hexagon: MarkerPolygon.around(6, 1 / 12),
    star: MarkerPolygon.around(10, 0, [STAR_OUTER_TO_INNER_RADIUS, 1]),
};
