// Where the desktop search window sits and how big it is: the pure geometry
// (bounds, drag maths, repair of saved values) plus the per-device store. The DOM
// side (drag strip, resize handles) is search-window-frame.ts.
//
// Every saved field is optional and absent means "today's default": moving the
// window alone must not freeze its size (the height still follows the results), and
// resizing one edge must not freeze the other dimension. A saved value is a WISH:
// it is clamped to the current viewport each time it is applied and never rewritten
// because of a temporarily small window.
//
// Coordinates are CSS px inside the modal container, which fills its window.

export interface WindowPosition { left: number; top: number }

export interface WindowGeometry {
    position?: WindowPosition;
    width?: number;
    height?: number;
}

export interface WindowRect { left: number; top: number; width: number; height: number }

export interface WindowBounds {
    viewportWidth: number;
    viewportHeight: number;
    // The smallest height that still shows one full result: measured from the live
    // content (search-window-frame.ts), because pills, banners and tags wrap.
    minHeight: number;
}

// Below this the footer's never-dropped hints no longer fit (checked by the e2e).
export const MIN_WINDOW_WIDTH_PX = 400;
// Kept free above and below, so the top strip and the bottom handle stay grabbable.
export const VIEWPORT_MARGIN_PX = 8;
// How much of the window's width stays on screen when it hangs over a side.
export const MIN_VISIBLE_WIDTH_PX = 200;
// Default place: `margin-top: 11vh` and `max-height: 74vh` of the modal in styles.css.
export const DEFAULT_TOP_SHARE = 0.11;
export const DEFAULT_MAX_HEIGHT_SHARE = 0.74;

// The upper bound wins over the lower one: a viewport smaller than the minimum size
// decides. (NOT the usual clamp order.)
function clamp(value: number, min: number, max: number): number {
    return Math.round(Math.min(Math.max(value, min), max));
}

function availableHeight(b: WindowBounds): number {
    return Math.max(0, b.viewportHeight - 2 * VIEWPORT_MARGIN_PX);
}

export function clampWindowWidth(width: number, b: WindowBounds): number {
    return clamp(width, MIN_WINDOW_WIDTH_PX, b.viewportWidth);
}

export function clampWindowHeight(height: number, b: WindowBounds): number {
    return clamp(height, b.minHeight, availableHeight(b));
}

// `height` is the room the window needs below its top: its fixed height, or
// `minHeight` while the height follows the content.
export function clampWindowPosition(position: WindowPosition, width: number, height: number, b: WindowBounds): WindowPosition {
    const visible = Math.min(MIN_VISIBLE_WIDTH_PX, width, b.viewportWidth);
    const lowestTop = b.viewportHeight - VIEWPORT_MARGIN_PX - height;
    return {
        left: clamp(position.left, visible - width, b.viewportWidth - visible),
        // Here the top margin wins, so the drag strip is on screen whatever the height.
        top: Math.round(Math.max(VIEWPORT_MARGIN_PX, Math.min(position.top, lowestTop))),
    };
}

// Where a sized but never positioned window goes: centred, at the default top.
export function defaultWindowPosition(width: number, b: WindowBounds): WindowPosition {
    return { left: (b.viewportWidth - width) / 2, top: b.viewportHeight * DEFAULT_TOP_SHARE };
}

// The cap on a height that follows the content: today's cap, or less when the
// window sits low, so the footer never runs off the bottom.
export function maxAutoHeight(top: number, viewportHeight: number): number {
    const room = Math.max(0, viewportHeight - VIEWPORT_MARGIN_PX - top);
    return Math.round(Math.min(viewportHeight * DEFAULT_MAX_HEIGHT_SHARE, room));
}

export interface ResizeEdges {
    horizontal?: 'left' | 'right';
    bottom?: boolean;
}

// The rect after dragging `edges` by (dx, dy) from `start`. The opposite edge stays
// put: a limit stops the dragged edge, it never pushes the window.
export function resizeWindowRect(start: WindowRect, edges: ResizeEdges, dx: number, dy: number, b: WindowBounds): WindowRect {
    const rect = { ...start };
    const right = start.left + start.width;
    if (edges.horizontal === 'right') {
        // Not past the viewport (unless it already hangs over), and never so narrow
        // that a window hanging over the left side ends up off screen.
        const maxRight = Math.max(b.viewportWidth, right);
        const minWidth = Math.max(MIN_WINDOW_WIDTH_PX, MIN_VISIBLE_WIDTH_PX - start.left);
        rect.width = clamp(start.width + dx, minWidth, Math.min(maxRight - start.left, b.viewportWidth));
    } else if (edges.horizontal === 'left') {
        const minLeft = Math.min(0, start.left);
        const minWidth = Math.max(MIN_WINDOW_WIDTH_PX, right - (b.viewportWidth - MIN_VISIBLE_WIDTH_PX));
        rect.width = clamp(start.width - dx, minWidth, Math.min(right - minLeft, b.viewportWidth));
        rect.left = right - rect.width;
    }
    if (edges.bottom) {
        rect.height = clamp(start.height + dy, b.minHeight, b.viewportHeight - VIEWPORT_MARGIN_PX - start.top);
    }
    return rect;
}

export function isDefaultGeometry(g: WindowGeometry): boolean {
    return g.position === undefined && g.width === undefined && g.height === undefined;
}

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isSize = (v: unknown): v is number => isFiniteNumber(v) && v > 0;

// A stored record as usable geometry: each broken field falls back to its default on
// its own. No upper bounds here: the monitor it was saved on is unknown, so
// applying it clamps it.
export function geometryFromPersisted(raw: unknown): WindowGeometry {
    if (typeof raw !== 'object' || raw === null) return {};
    const { position, width, height } = raw as Record<string, unknown>;
    const geometry: WindowGeometry = {};
    if (typeof position === 'object' && position !== null) {
        const { left, top } = position as Record<string, unknown>;
        if (isFiniteNumber(left) && isFiniteNumber(top)) geometry.position = { left, top };
    }
    if (isSize(width)) geometry.width = width;
    if (isSize(height)) geometry.height = height;
    return geometry;
}

const KEY_PREFIX = 'seeker-search-window:';

// Per-device localStorage, NOT data.json: data.json syncs, and a place on a large
// monitor means nothing on a laptop. Same scope string and best-effort posture as
// RecentSearches (recents.ts): a storage failure must never break the search window.
export class SearchWindowStore {
    private readonly key: string;

    constructor(scope: string) {
        this.key = KEY_PREFIX + scope;
    }

    load(): WindowGeometry {
        try {
            return geometryFromPersisted(JSON.parse(window.localStorage.getItem(this.key) ?? 'null'));
        } catch {
            return {}; // corrupt record or no storage: the next save overwrites it
        }
    }

    save(geometry: WindowGeometry): void {
        try {
            window.localStorage.setItem(this.key, JSON.stringify(geometry));
        } catch { /* best-effort: the window then opens at its last saved place */ }
    }

    reset(): void {
        try {
            window.localStorage.removeItem(this.key);
        } catch { /* best-effort */ }
    }
}
