import { describe, it, expect } from 'vitest';
import {
    BOARD_MODAL_VIEWPORT_SHARE,
    MIN_DEFAULT_BOARD_WIDTH_PX,
    MIN_WINDOW_WIDTH_FOR_BOARD_PX,
    resultBoardAvailable,
    resultBoardChrome,
    resultBoardFits,
} from './board-visibility';
import { DEFAULT_LIST_WIDTH_PX } from './list-board-divider';

describe('resultBoardAvailable', () => {
    it('is true on desktop with the setting on', () => {
        expect(resultBoardAvailable({ isMobile: false, showResultBoard: true })).toBe(true);
    });

    it('is false on mobile even with the setting on', () => {
        expect(resultBoardAvailable({ isMobile: true, showResultBoard: true })).toBe(false);
    });

    it('is false on desktop with the setting off', () => {
        expect(resultBoardAvailable({ isMobile: false, showResultBoard: false })).toBe(false);
    });
});

describe('resultBoardFits', () => {
    it('fits at exactly the minimum window width', () => {
        expect(resultBoardFits(MIN_WINDOW_WIDTH_FOR_BOARD_PX)).toBe(true);
    });

    it('does not fit in a window narrower than the minimum', () => {
        expect(resultBoardFits(MIN_WINDOW_WIDTH_FOR_BOARD_PX - 1)).toBe(false);
    });

    describe('GIVEN the user resized the search window', () => {
        const minModalWidth = Math.ceil(MIN_WINDOW_WIDTH_FOR_BOARD_PX * BOARD_MODAL_VIEWPORT_SHARE);

        it('does not fit in a narrow search window, however wide the Obsidian window', () => {
            expect(resultBoardFits(3000, minModalWidth - 1)).toBe(false);
        });

        it('fits in a wide search window, even when the default width would not', () => {
            expect(resultBoardFits(MIN_WINDOW_WIDTH_FOR_BOARD_PX - 1, minModalWidth)).toBe(true);
        });
    });

    it('at the minimum window width the board-showing modal still holds the default list and board', () => {
        const modalWidth = MIN_WINDOW_WIDTH_FOR_BOARD_PX * BOARD_MODAL_VIEWPORT_SHARE;
        expect(modalWidth).toBeGreaterThanOrEqual(DEFAULT_LIST_WIDTH_PX + MIN_DEFAULT_BOARD_WIDTH_PX);
    });
});

describe('resultBoardChrome', () => {
    it('shows the board and widens the modal when the window fits and nothing suppresses it', () => {
        expect(resultBoardChrome(true, false)).toEqual({
            modalWide: true,
            boardSuppressed: false,
            boardVisible: true,
        });
    });

    it('hides the board when simple search suppresses it while keeping the modal wide', () => {
        expect(resultBoardChrome(true, true)).toEqual({
            modalWide: true,
            boardSuppressed: true,
            boardVisible: false,
        });
    });

    it('keeps the narrow modal and hides the board when the window does not fit', () => {
        expect(resultBoardChrome(false, false)).toEqual({
            modalWide: false,
            boardSuppressed: false,
            boardVisible: false,
        });
    });

    it('does not mark the modal suppressed when the window does not fit', () => {
        expect(resultBoardChrome(false, true)).toEqual({
            modalWide: false,
            boardSuppressed: false,
            boardVisible: false,
        });
    });
});
