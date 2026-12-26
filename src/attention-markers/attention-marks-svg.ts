import type { AttentionMark } from './attention-marker-rule';
import { AttentionMarkerLayout, type PlacedMark } from './attention-marker-layout';

const HALO_CLASS = 'seeker-attention-mark-halo';

/**
 * Draws nested attention marks into `parent`, sized for a tile of `tileSidePx`, without the free room around them.
 * `maxSidePx` limits the drawing; a larger stack is scaled down as a whole.
 */
export function drawAttentionMarks(parent: HTMLElement, marks: readonly AttentionMark[], tileSidePx: number, maxSidePx: number): void {
    const stackSidePx = AttentionMarkerLayout.stackSidePx(tileSidePx, marks);
    const drawnSidePx = attentionMarksSidePx(marks, tileSidePx, maxSidePx);
    // The layout centers the stack in the tile.
    const cornerPx = (tileSidePx - stackSidePx) / 2;
    const svg = parent.createSvg('svg', {
        cls: 'seeker-attention-marks',
        attr: {
            width: drawnSidePx,
            height: drawnSidePx,
            viewBox: `${cornerPx} ${cornerPx} ${stackSidePx} ${stackSidePx}`,
            'aria-hidden': 'true',
        },
    });
    for (const mark of AttentionMarkerLayout.place(tileSidePx, marks)) {
        drawMark(svg.createSvg('g', { attr: { 'data-attention-shape': mark.shape } }), mark);
    }
}

/** Side of the drawing that {@link drawAttentionMarks} makes; 0 without marks. */
export function attentionMarksSidePx(marks: readonly AttentionMark[], tileSidePx: number, maxSidePx: number): number {
    return Math.min(AttentionMarkerLayout.stackSidePx(tileSidePx, marks), maxSidePx);
}

/** Halo first, then the color on the same path; a filled polygon has its halo as outline. */
function drawMark(group: SVGElement, mark: PlacedMark): void {
    if (mark.shape === 'circle') {
        const circle = { cx: mark.centerPx.x, cy: mark.centerPx.y, r: mark.radiusPx, fill: 'none' };
        group.createSvg('circle', { cls: HALO_CLASS, attr: { ...circle, 'stroke-width': mark.haloStrokePx } });
        group.createSvg('circle', { attr: { ...circle, stroke: mark.color, 'stroke-width': mark.strokePx } });
        return;
    }
    const points = mark.cornersPx.map(({ x, y }) => `${x},${y}`).join(' ');
    const isFilled = mark.strokePx === null;
    group.createSvg('polygon', { cls: HALO_CLASS, attr: { points, fill: isFilled ? mark.color : 'none', 'stroke-width': mark.haloStrokePx } });
    if (mark.strokePx !== null) {
        group.createSvg('polygon', { attr: { points, fill: 'none', stroke: mark.color, 'stroke-width': mark.strokePx } });
    }
}
