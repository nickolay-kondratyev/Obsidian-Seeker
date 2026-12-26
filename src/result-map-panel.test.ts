// Pure logic of the result map panel (the graph's modal host): when it shows.
// The DOM panel itself has no jsdom here (see vitest.config.mts); the
// real-Obsidian e2e covers rendering.

import { describe, it, expect } from 'vitest';
import {
    MAP_MODAL_VIEWPORT_SHARE,
    MIN_DEFAULT_MAP_WIDTH_PX,
    MIN_WINDOW_WIDTH_FOR_MAP_PX,
    resultMapAvailable,
    resultMapChrome,
    resultMapFits,
    resultMapHasGraph,
} from './result-map-panel';
import { DEFAULT_LIST_WIDTH_PX } from './result-board/list-board-divider';
import { MIN_VECTORS_FOR_GRAPH } from './result-cluster-model';

describe('resultMapAvailable', () => {
    it('is true on desktop with the setting on', () => {
        expect(resultMapAvailable({ isMobile: false, showResultMap: true })).toBe(true);
    });

    it('is false on mobile even with the setting on', () => {
        expect(resultMapAvailable({ isMobile: true, showResultMap: true })).toBe(false);
    });

    it('is false on desktop with the setting off', () => {
        expect(resultMapAvailable({ isMobile: false, showResultMap: false })).toBe(false);
    });
});

describe('resultMapFits', () => {
    it('fits at exactly the minimum window width', () => {
        expect(resultMapFits(MIN_WINDOW_WIDTH_FOR_MAP_PX)).toBe(true);
    });

    it('does not fit in a window narrower than the minimum', () => {
        expect(resultMapFits(MIN_WINDOW_WIDTH_FOR_MAP_PX - 1)).toBe(false);
    });

    describe('GIVEN the user resized the search window', () => {
        const minModalWidth = Math.ceil(MIN_WINDOW_WIDTH_FOR_MAP_PX * MAP_MODAL_VIEWPORT_SHARE);

        it('does not fit in a narrow search window, however wide the Obsidian window', () => {
            expect(resultMapFits(3000, minModalWidth - 1)).toBe(false);
        });

        it('fits in a wide search window, even when the default width would not', () => {
            expect(resultMapFits(MIN_WINDOW_WIDTH_FOR_MAP_PX - 1, minModalWidth)).toBe(true);
        });
    });

    it('at the minimum window width the map-showing modal still holds the default list and map', () => {
        const modalWidth = MIN_WINDOW_WIDTH_FOR_MAP_PX * MAP_MODAL_VIEWPORT_SHARE;
        expect(modalWidth).toBeGreaterThanOrEqual(DEFAULT_LIST_WIDTH_PX + MIN_DEFAULT_MAP_WIDTH_PX);
    });
});

describe('resultMapChrome', () => {
    it('shows the map and widens the modal when the window fits and nothing suppresses it', () => {
        expect(resultMapChrome(true, false)).toEqual({
            modalWide: true,
            mapSuppressed: false,
            mapVisible: true,
        });
    });

    it('hides the map when simple search suppresses it while keeping the modal wide', () => {
        expect(resultMapChrome(true, true)).toEqual({
            modalWide: true,
            mapSuppressed: true,
            mapVisible: false,
        });
    });

    it('keeps the narrow modal and hides the map when the window does not fit', () => {
        expect(resultMapChrome(false, false)).toEqual({
            modalWide: false,
            mapSuppressed: false,
            mapVisible: false,
        });
    });

    it('does not mark the modal suppressed when the window does not fit', () => {
        expect(resultMapChrome(false, true)).toEqual({
            modalWide: false,
            mapSuppressed: false,
            mapVisible: false,
        });
    });
});

describe('resultMapHasGraph', () => {
    it('draws a graph at exactly the minimum result count', () => {
        expect(resultMapHasGraph(MIN_VECTORS_FOR_GRAPH)).toBe(true);
    });

    it('shows no graph below the minimum (nothing to compare)', () => {
        expect(resultMapHasGraph(MIN_VECTORS_FOR_GRAPH - 1)).toBe(false);
    });

    it('shows no graph for zero results', () => {
        expect(resultMapHasGraph(0)).toBe(false);
    });
});
