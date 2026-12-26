import { attentionMarksSidePx } from '../attention-markers/attention-marks-svg';
import type { AttentionMark } from '../attention-markers/attention-marker-rule';

// The next three are also in styles.css (`.seeker-board-tile`).
const TILE_PADDING_PX = 4;
const TITLE_LINE_PX = 14;
const MARKS_TO_TITLE_GAP_PX = 3;
/** WHY a limit: a deep stack must not push out the title, which tells the notes apart. */
const MAX_MARKS_TO_TILE_SIDE = 0.4;

/** How a tile shares its height: the shapes on top, the title in the rest. */
export interface BoardTileLayout {
    /** 0 without shapes. */
    readonly marksSidePx: number;
    /** Whole lines only: a half line at the bottom edge reads as a defect. */
    readonly titleLines: number;
}

export function maxMarksSidePx(tileSidePx: number): number {
    return tileSidePx * MAX_MARKS_TO_TILE_SIDE;
}

export function boardTileLayout(tileSidePx: number, marks: readonly AttentionMark[]): BoardTileLayout {
    const marksSidePx = attentionMarksSidePx(marks, tileSidePx, maxMarksSidePx(tileSidePx));
    const marksHeightPx = marksSidePx === 0 ? 0 : marksSidePx + MARKS_TO_TITLE_GAP_PX;
    const titleHeightPx = tileSidePx - 2 * TILE_PADDING_PX - marksHeightPx;
    return { marksSidePx, titleLines: Math.max(1, Math.floor(titleHeightPx / TITLE_LINE_PX)) };
}
