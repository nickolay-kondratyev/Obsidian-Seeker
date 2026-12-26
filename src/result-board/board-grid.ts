export const TILE_GAP_PX = 3;
/** Smaller tiles show too few letters to tell notes apart; the board scrolls instead. */
export const MIN_TILE_PX = 92;
/** Larger tiles add empty room, not information. */
export const MAX_TILE_PX = 160;

export interface BoardGrid {
    readonly columns: number;
    readonly tileSidePx: number;
}

const NOTHING_TO_DRAW: BoardGrid = { columns: 1, tileSidePx: 0 };

/** The largest equal squares that show all `count` results at once, between the two tile limits. */
export function boardGrid(count: number, widthPx: number, heightPx: number): BoardGrid {
    if (count <= 0 || widthPx <= 0 || heightPx <= 0) return NOTHING_TO_DRAW;
    const { columns, tileSidePx } = largestFittingGrid(count, widthPx, heightPx);
    if (tileSidePx > MAX_TILE_PX) return { columns: Math.min(count, columnsOf(MAX_TILE_PX, widthPx)), tileSidePx: MAX_TILE_PX };
    if (tileSidePx < MIN_TILE_PX) return scrollingGrid(count, widthPx);
    return { columns, tileSidePx };
}

function largestFittingGrid(count: number, widthPx: number, heightPx: number): BoardGrid {
    let best = NOTHING_TO_DRAW;
    for (let columns = 1; columns <= count; columns++) {
        const rows = Math.ceil(count / columns);
        const tileSidePx = Math.min(tileSideFor(columns, widthPx), tileSideFor(rows, heightPx));
        // On a tie more columns: the best results share the first row.
        if (tileSidePx >= best.tileSidePx) best = { columns, tileSidePx };
    }
    return best;
}

/** As many columns as fit at the minimum size; the tiles then share the whole width. */
function scrollingGrid(count: number, widthPx: number): BoardGrid {
    const columns = Math.max(1, Math.min(count, columnsOf(MIN_TILE_PX, widthPx)));
    return { columns, tileSidePx: Math.min(MAX_TILE_PX, tileSideFor(columns, widthPx)) };
}

function tileSideFor(tilesInLine: number, lengthPx: number): number {
    return Math.floor((lengthPx - (tilesInLine - 1) * TILE_GAP_PX) / tilesInLine);
}

function columnsOf(tileSidePx: number, widthPx: number): number {
    return Math.floor((widthPx + TILE_GAP_PX) / (tileSidePx + TILE_GAP_PX));
}
