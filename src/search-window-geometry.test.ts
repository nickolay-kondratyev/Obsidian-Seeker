// The search window's bounds, drag maths, saved-value repair and per-device store.

import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import {
    clampWindowHeight, clampWindowPosition, clampWindowWidth, defaultWindowPosition, geometryFromPersisted,
    isDefaultGeometry, maxAutoHeight, resizeWindowRect, SearchWindowStore,
    DEFAULT_MAX_HEIGHT_SHARE, DEFAULT_TOP_SHARE,
    MIN_VISIBLE_WIDTH_PX, MIN_WINDOW_WIDTH_PX, VIEWPORT_MARGIN_PX,
    type WindowBounds, type WindowRect,
} from './search-window-geometry';

const LAPTOP: WindowBounds = { viewportWidth: 1280, viewportHeight: 800, minHeight: 260 };
const TINY: WindowBounds = { viewportWidth: 300, viewportHeight: 200, minHeight: 260 };

describe('GIVEN the modal rule in styles.css', () => {
    const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
    const modalRule = /^\.seeker-modal\.modal \{([^}]*)\}/m.exec(css)?.[1];
    const vh = (share: number): string => `${Math.round(share * 100)}vh`;

    it('THEN a placed window starts at the same default top', () => {
        expect(modalRule).toContain(`margin-top: ${vh(DEFAULT_TOP_SHARE)};`);
    });
    it('THEN a placed window has the same default height cap', () => {
        expect(modalRule).toContain(`max-height: ${vh(DEFAULT_MAX_HEIGHT_SHARE)};`);
    });
});

describe('clampWindowWidth', () => {
    it('keeps a width that fits', () => {
        expect(clampWindowWidth(900, LAPTOP)).toBe(900);
    });
    it('raises a too small width to the minimum', () => {
        expect(clampWindowWidth(1, LAPTOP)).toBe(MIN_WINDOW_WIDTH_PX);
    });
    it('cuts a width from a larger monitor down to the viewport', () => {
        expect(clampWindowWidth(3400, LAPTOP)).toBe(1280);
    });
    it('lets a viewport smaller than the minimum win', () => {
        expect(clampWindowWidth(900, TINY)).toBe(300);
    });
});

describe('clampWindowHeight', () => {
    it('raises a too small height to one full result', () => {
        expect(clampWindowHeight(10, LAPTOP)).toBe(260);
    });
    it('cuts a height from a larger monitor down to the viewport minus its margins', () => {
        expect(clampWindowHeight(2000, LAPTOP)).toBe(800 - 2 * VIEWPORT_MARGIN_PX);
    });
    it('lets a viewport smaller than the minimum win', () => {
        expect(clampWindowHeight(260, TINY)).toBe(200 - 2 * VIEWPORT_MARGIN_PX);
    });
    it('is never negative', () => {
        expect(clampWindowHeight(260, { ...TINY, viewportHeight: 4 })).toBe(0);
    });
});

describe('clampWindowPosition', () => {
    const at = (left: number, top: number, b = LAPTOP) => clampWindowPosition({ left, top }, 640, 300, b);

    it('keeps a position that fits', () => {
        expect(at(100, 50)).toEqual({ left: 100, top: 50 });
    });
    it('keeps a usable part on screen on the left', () => {
        expect(at(-5000, 50).left).toBe(MIN_VISIBLE_WIDTH_PX - 640);
    });
    it('keeps a usable part on screen on the right', () => {
        expect(at(5000, 50).left).toBe(1280 - MIN_VISIBLE_WIDTH_PX);
    });
    it('keeps the top edge, and so the drag strip, on screen', () => {
        expect(at(100, -5000).top).toBe(VIEWPORT_MARGIN_PX);
    });
    it('keeps the needed height above the bottom', () => {
        expect(at(100, 5000).top).toBe(800 - VIEWPORT_MARGIN_PX - 300);
    });
    it('keeps the drag strip on screen when the viewport is too low for the window', () => {
        expect(at(100, 150, TINY).top).toBe(VIEWPORT_MARGIN_PX);
    });
    it('keeps a window as wide as the viewport reachable in a tiny viewport', () => {
        expect(clampWindowPosition({ left: 900, top: 0 }, 300, 184, TINY).left).toBe(300 - MIN_VISIBLE_WIDTH_PX);
    });
});

describe('defaultWindowPosition', () => {
    it('is centred at the default top', () => {
        expect(defaultWindowPosition(640, LAPTOP)).toEqual({ left: 320, top: 88 });
    });
});

describe('maxAutoHeight', () => {
    it('is the default cap while there is room for it', () => {
        expect(maxAutoHeight(88, 800)).toBe(592);
    });
    it('is the room below the top of a low window', () => {
        expect(maxAutoHeight(500, 800)).toBe(800 - VIEWPORT_MARGIN_PX - 500);
    });
    it('is never negative', () => {
        expect(maxAutoHeight(900, 800)).toBe(0);
    });
});

describe('resizeWindowRect', () => {
    const start: WindowRect = { left: 300, top: 100, width: 640, height: 400 };
    const right = start.left + start.width;

    it('moves only the right edge', () => {
        expect(resizeWindowRect(start, { horizontal: 'right' }, 50, 70, LAPTOP)).toEqual({ ...start, width: 690 });
    });
    it('moves only the left edge', () => {
        expect(resizeWindowRect(start, { horizontal: 'left' }, -50, 70, LAPTOP)).toEqual({ ...start, left: 250, width: 690 });
    });
    it('moves only the bottom edge', () => {
        expect(resizeWindowRect(start, { bottom: true }, 50, 70, LAPTOP)).toEqual({ ...start, height: 470 });
    });
    it('moves both edges of a corner', () => {
        expect(resizeWindowRect(start, { horizontal: 'left', bottom: true }, -50, 70, LAPTOP))
            .toEqual({ left: 250, top: 100, width: 690, height: 470 });
    });
    it('keeps the right edge when the left one hits the minimum width', () => {
        expect(resizeWindowRect(start, { horizontal: 'left' }, 5000, 0, LAPTOP))
            .toEqual({ ...start, left: right - MIN_WINDOW_WIDTH_PX, width: MIN_WINDOW_WIDTH_PX });
    });
    it('keeps the left edge when the right one hits the minimum width', () => {
        expect(resizeWindowRect(start, { horizontal: 'right' }, -5000, 0, LAPTOP)).toEqual({ ...start, width: MIN_WINDOW_WIDTH_PX });
    });
    it('stops the right edge at the viewport', () => {
        expect(resizeWindowRect(start, { horizontal: 'right' }, 5000, 0, LAPTOP)).toEqual({ ...start, width: 1280 - 300 });
    });
    it('stops the left edge at the viewport', () => {
        expect(resizeWindowRect(start, { horizontal: 'left' }, -5000, 0, LAPTOP)).toEqual({ ...start, left: 0, width: right });
    });
    it('stops the bottom edge above the viewport edge', () => {
        expect(resizeWindowRect(start, { bottom: true }, 0, 5000, LAPTOP).height).toBe(800 - VIEWPORT_MARGIN_PX - 100);
    });
    it('stops the bottom edge at one full result', () => {
        expect(resizeWindowRect(start, { bottom: true }, 0, -5000, LAPTOP).height).toBe(LAPTOP.minHeight);
    });
    it('does not shrink a window hanging over the left side off the screen', () => {
        const overhanging = { ...start, left: -900, width: 1200 };
        expect(resizeWindowRect(overhanging, { horizontal: 'right' }, -5000, 0, LAPTOP))
            .toEqual({ ...overhanging, width: 900 + MIN_VISIBLE_WIDTH_PX });
    });
    it('does not shrink a window hanging over the right side off the screen', () => {
        const overhanging = { ...start, left: 1000, width: 1200 };
        expect(resizeWindowRect(overhanging, { horizontal: 'left' }, 5000, 0, LAPTOP).left).toBe(1280 - MIN_VISIBLE_WIDTH_PX);
    });
    it('does not jump when an overhanging left edge is grabbed', () => {
        const overhanging = { ...start, left: -200 };
        expect(resizeWindowRect(overhanging, { horizontal: 'left' }, 0, 0, LAPTOP)).toEqual(overhanging);
    });
});

describe('geometryFromPersisted', () => {
    it('keeps a full record', () => {
        const saved = { position: { left: -40, top: 12 }, width: 700, height: 500 };
        expect(geometryFromPersisted(saved)).toEqual(saved);
    });
    it('keeps a position without a size', () => {
        expect(geometryFromPersisted({ position: { left: 1, top: 2 } })).toEqual({ position: { left: 1, top: 2 } });
    });
    it.each([null, undefined, 7, 'x', [], {}])('reads %j as the default', raw => {
        expect(isDefaultGeometry(geometryFromPersisted(raw))).toBe(true);
    });
    it.each([NaN, Infinity, -100, 0, '700', null])('drops the broken width %j and keeps the height', width => {
        expect(geometryFromPersisted({ width, height: 500 })).toEqual({ height: 500 });
    });
    it.each([
        { left: 1 }, { left: NaN, top: 2 }, { left: 1, top: '2' }, null, 5,
    ])('drops the broken position %j and keeps the size', position => {
        expect(geometryFromPersisted({ position, width: 700 })).toEqual({ width: 700 });
    });
});

describe('SearchWindowStore', () => {
    let records: Map<string, string>;
    const failing = (): never => { throw new Error('no storage'); };
    const install = (storage: object): void => { (window as unknown as { localStorage: unknown }).localStorage = storage; };

    beforeEach(() => {
        records = new Map();
        install({
            getItem: (k: string) => records.get(k) ?? null,
            setItem: (k: string, v: string) => { records.set(k, v); },
            removeItem: (k: string) => { records.delete(k); },
        });
    });

    it('is the default when nothing was saved', () => {
        expect(new SearchWindowStore('s').load()).toEqual({});
    });
    it('returns what was saved', () => {
        new SearchWindowStore('s').save({ position: { left: 5, top: 6 }, height: 300 });
        expect(new SearchWindowStore('s').load()).toEqual({ position: { left: 5, top: 6 }, height: 300 });
    });
    it('keeps scopes apart', () => {
        new SearchWindowStore('vaultA').save({ width: 700 });
        expect(new SearchWindowStore('vaultB').load()).toEqual({});
    });
    it('is the default again after a reset', () => {
        const store = new SearchWindowStore('s');
        store.save({ width: 700 });
        store.reset();
        expect(store.load()).toEqual({});
    });
    it('reads corrupt JSON as the default', () => {
        records.set('seeker-search-window:s', '{not json');
        expect(new SearchWindowStore('s').load()).toEqual({});
    });
    it('never throws when storage is unusable', () => {
        install({ getItem: failing, setItem: failing, removeItem: failing });
        const store = new SearchWindowStore('s');
        expect(() => { store.save({ width: 700 }); store.reset(); store.load(); }).not.toThrow();
    });
});
