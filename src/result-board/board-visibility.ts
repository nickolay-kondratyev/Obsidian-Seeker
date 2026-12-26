// When the results board shows beside the list, and how wide the search window then is.

/** The `94vw` of `.seeker-has-board` in styles.css. */
export const BOARD_MODAL_VIEWPORT_SHARE = 0.94;
/** The smallest board of the default split, at {@link MIN_WINDOW_WIDTH_FOR_BOARD_PX}. */
export const MIN_DEFAULT_BOARD_WIDTH_PX = 400;
/**
 * Below this Obsidian window width the search window keeps its list-only width.
 * It must hold the default list and {@link MIN_DEFAULT_BOARD_WIDTH_PX} (unit-tested): the default split never makes
 * the list narrower than it is without a board. The divider limits a dragged split.
 */
export const MIN_WINDOW_WIDTH_FOR_BOARD_PX = 1120;

export interface ResultBoardAvailability {
    isMobile: boolean;
    // SeekerSettings.showResultBoard
    showResultBoard: boolean;
}

/** Per modal open: may this modal ever show the board? False: it is not built at all. */
export function resultBoardAvailable({ isMobile, showResultBoard }: ResultBoardAvailability): boolean {
    return !isMobile && showResultBoard;
}

/**
 * Is there room for the board? `chosenModalWidth` is the width the user resized the search window to; null is the
 * default width, which follows the Obsidian window. A chosen width needs what the default one has at the threshold.
 * WHY only widths, never the results: the query field must hold still while searching.
 */
export function resultBoardFits(windowWidth: number, chosenModalWidth: number | null = null): boolean {
    if (chosenModalWidth !== null) return chosenModalWidth >= MIN_WINDOW_WIDTH_FOR_BOARD_PX * BOARD_MODAL_VIEWPORT_SHARE;
    return windowWidth >= MIN_WINDOW_WIDTH_FOR_BOARD_PX;
}

export interface ResultBoardChrome {
    modalWide: boolean;
    boardSuppressed: boolean;
    boardVisible: boolean;
}

/** Simple search hides (suppresses) the board but keeps the wide window: the query field must not jump between query kinds. */
export function resultBoardChrome(fits: boolean, suppressed: boolean): ResultBoardChrome {
    return {
        modalWide: fits,
        boardSuppressed: fits && suppressed,
        boardVisible: fits && !suppressed,
    };
}
