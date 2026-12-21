// Makes the desktop search window movable and resizable: the drag strip in the query
// row's top padding, the resize handles on the left, right and bottom edges, and the
// CSS variables that place the window. Bounds, repair and storage are in
// search-window-geometry.ts.
//
// Until the user moves or resizes the window this only adds the strip and handles:
// the modal keeps its stylesheet layout (centred, height follows the content).
//
// Desktop only: mobile has its own keyboard-aware shell and never builds this.
// The DOM class is covered by the real-Obsidian e2e.

import {
    clampWindowHeight, clampWindowPosition, clampWindowWidth, defaultWindowPosition, isDefaultGeometry,
    maxAutoHeight, resizeWindowRect,
    type ResizeEdges, type WindowBounds, type WindowGeometry, type WindowRect,
} from './search-window-geometry';

// Room for the result list: its padding and a row with every usual line (title, badge,
// path, snippet, tags, scores). A taller first row (wrapped tags) gets its measured height
// instead. The floor also keeps the filter menu, which must fit in the same space, usable.
const RESULT_LIST_RESERVE_PX = 152;
// A press that moves less than this is a click, so a double-click never moves the window.
const DRAG_THRESHOLD_PX = 3;

const DRAGGING_CLASS = 'is-dragging';

const RESIZE_HANDLES: ReadonlyArray<{ cls: string; edges: ResizeEdges }> = [
    { cls: 'is-left', edges: { horizontal: 'left' } },
    { cls: 'is-right', edges: { horizontal: 'right' } },
    { cls: 'is-bottom', edges: { bottom: true } },
    { cls: 'is-bottom-left', edges: { horizontal: 'left', bottom: true } },
    { cls: 'is-bottom-right', edges: { horizontal: 'right', bottom: true } },
];

export interface SearchWindowElements {
    // Fills the Obsidian window; the modal is placed inside it.
    containerEl: HTMLElement;
    modalEl: HTMLElement;
    queryRowEl: HTMLElement;
    resultsEl: HTMLElement;
    // The fixed-height parts around the results (query row, banner, chip, footer).
    fixedEls: readonly HTMLElement[];
}

export interface SearchWindowFrameDeps {
    load(): WindowGeometry;
    save(geometry: WindowGeometry): void;
    reset(): void;
    // Height of the first result row; 0 when none is rendered.
    firstRowHeight(): number;
    // The window's chosen width changed (null = default). Fires during a drag: keep it cheap.
    onChosenWidth(width: number | null): void;
    // A drag or reset is over: do the expensive re-layout now.
    onSettled(): void;
}

interface FrameDrag {
    handleEl: HTMLElement;
    pointerId: number;
    startX: number;
    startY: number;
    startRect: WindowRect;
    startGeometry: WindowGeometry;
    // null = moving the window.
    edges: ResizeEdges | null;
    moved: boolean;
}

export class SearchWindowFrame {
    // The modal's own window (it may be a popout).
    private readonly win: Window;
    // What the user chose; applying it clamps it, without changing it.
    private geometry: WindowGeometry;
    private drag: FrameDrag | null = null;
    private readonly handles: HTMLElement[] = [];
    private readonly fixedSizeObserver: ResizeObserver;
    private readonly onWindowResize = (): void => this.refresh();

    constructor(private readonly els: SearchWindowElements, private readonly deps: SearchWindowFrameDeps) {
        this.win = els.modalEl.win;
        this.geometry = deps.load();
        els.modalEl.addClass('is-movable');
        this.addStrip();
        for (const { cls, edges } of RESIZE_HANDLES) {
            const handle = els.modalEl.createDiv({ cls: `seeker-window-resize ${cls}`, attr: { 'aria-hidden': 'true' } });
            this.addDrag(handle, edges);
        }
        this.win.addEventListener('resize', this.onWindowResize);
        // Wrapped pills, a banner or the simple-search chip raise the minimum height.
        // Also reports a width change of the modal. No loop: placing the same geometry
        // again gives the same sizes. The observer is the modal's own window's (popouts).
        const { ResizeObserver: ModalResizeObserver } = this.win as Window & typeof globalThis;
        this.fixedSizeObserver = new ModalResizeObserver(() => this.refresh());
        for (const el of els.fixedEls) this.fixedSizeObserver.observe(el);
        this.refresh();
    }

    destroy(): void {
        // An unfinished drag is dropped, not saved.
        this.drag = null;
        this.win.removeEventListener('resize', this.onWindowResize);
        this.fixedSizeObserver.disconnect();
        for (const handle of this.handles) handle.remove();
    }

    // Re-applies the chosen geometry to the current viewport and content.
    refresh(): void {
        if (!isDefaultGeometry(this.geometry)) this.place();
    }

    private addStrip(): void {
        const strip = this.els.modalEl.createDiv({
            cls: 'seeker-window-strip',
            // Obsidian shows aria-label as the hover tooltip.
            attr: { 'aria-label': 'Drag to move · double-click to reset' },
        });
        this.addDrag(strip, null);
        strip.addEventListener('dblclick', () => this.reset());
    }

    private addDrag(handleEl: HTMLElement, edges: ResizeEdges | null): void {
        this.handles.push(handleEl);
        handleEl.addEventListener('pointerdown', e => this.start(e, handleEl, edges));
        handleEl.addEventListener('pointermove', e => this.move(e));
        handleEl.addEventListener('pointerup', e => this.end(e));
        // Capture lost (pointercancel, window blur): settle on where the drag got to.
        handleEl.addEventListener('lostpointercapture', e => this.end(e));
    }

    private bounds(): WindowBounds {
        const { containerEl, modalEl, resultsEl, fixedEls } = this.els;
        const borders = modalEl.offsetHeight - modalEl.clientHeight;
        const fixed = fixedEls.reduce((sum, el) => sum + el.offsetHeight, 0);
        const style = this.win.getComputedStyle(resultsEl);
        // An empty list has no padding. The padding is inside the reserve, so the minimum
        // does not change when the first result brings the padding back.
        const listPadding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
        return {
            viewportWidth: containerEl.clientWidth,
            viewportHeight: containerEl.clientHeight,
            minHeight: Math.ceil(borders + fixed + Math.max(listPadding + this.deps.firstRowHeight(), RESULT_LIST_RESERVE_PX)),
        };
    }

    private renderedRect(): WindowRect {
        const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = this.els.modalEl;
        return { left: offsetLeft, top: offsetTop, width: offsetWidth, height: offsetHeight };
    }

    // Applies `geometry`, clamped. Width first: it decides how the content wraps, and
    // so the minimum height.
    private place(): void {
        const { containerEl, modalEl, queryRowEl } = this.els;
        const { position, width, height } = this.geometry;
        const setPx = (name: string, px: number): void => modalEl.style.setProperty(`--seeker-window-${name}`, `${px}px`);

        containerEl.addClass('has-placed-window');
        modalEl.addClass('is-placed');
        modalEl.toggleClass('is-width-set', width !== undefined);
        modalEl.toggleClass('is-height-set', height !== undefined);
        if (width !== undefined) setPx('width', clampWindowWidth(width, this.bounds()));
        this.deps.onChosenWidth(width === undefined ? null : modalEl.offsetWidth);

        const bounds = this.bounds();
        const placedHeight = height === undefined ? undefined : clampWindowHeight(height, bounds);
        const renderedWidth = modalEl.offsetWidth;
        const place = clampWindowPosition(
            position ?? defaultWindowPosition(renderedWidth, bounds),
            renderedWidth,
            placedHeight ?? Math.min(bounds.minHeight, bounds.viewportHeight),
            bounds,
        );
        setPx('left', place.left);
        setPx('top', place.top);
        if (placedHeight !== undefined) setPx('height', placedHeight);
        setPx('max-height', maxAutoHeight(place.top, bounds.viewportHeight));
        setPx('query-height', queryRowEl.offsetHeight);
    }

    private reset(): void {
        this.geometry = {};
        this.deps.reset();
        this.els.containerEl.removeClass('has-placed-window');
        this.els.modalEl.removeClasses(['is-placed', 'is-width-set', 'is-height-set']);
        this.deps.onChosenWidth(null);
        this.deps.onSettled();
    }

    private start(e: PointerEvent, handleEl: HTMLElement, edges: ResizeEdges | null): void {
        if (e.button !== 0 || this.drag) return;
        // Keeps focus in the query field, as on the map divider (result-map-divider.ts).
        e.preventDefault();
        handleEl.setPointerCapture(e.pointerId);
        handleEl.addClass(DRAGGING_CLASS);
        this.drag = {
            handleEl, edges, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY,
            startRect: this.renderedRect(), startGeometry: this.geometry, moved: false,
        };
    }

    private move(e: PointerEvent): void {
        const drag = this.drag;
        if (!drag || e.pointerId !== drag.pointerId) return;
        const dx = e.clientX - drag.startX;
        const dy = e.clientY - drag.startY;
        if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
        drag.moved = true;
        this.geometry = this.draggedGeometry(drag, dx, dy);
        this.place();
    }

    // Only the dimension the user drags becomes fixed; the position always does,
    // because the edge opposite the dragged one must stay put.
    private draggedGeometry({ edges, startRect, startGeometry }: FrameDrag, dx: number, dy: number): WindowGeometry {
        if (!edges) {
            return { ...startGeometry, position: { left: startRect.left + dx, top: startRect.top + dy } };
        }
        const rect = resizeWindowRect(startRect, edges, dx, dy, this.bounds());
        return {
            ...startGeometry,
            position: { left: rect.left, top: rect.top },
            ...(edges.horizontal ? { width: rect.width } : {}),
            ...(edges.bottom ? { height: rect.height } : {}),
        };
    }

    private end(e: PointerEvent): void {
        const drag = this.drag;
        if (!drag || e.pointerId !== drag.pointerId) return;
        this.drag = null;
        drag.handleEl.removeClass(DRAGGING_CLASS);
        if (!drag.moved) return;
        // Save where the window really is, not how far past a limit the pointer went.
        const { left, top } = this.renderedRect();
        this.geometry = { ...this.geometry, position: { left, top } };
        this.deps.save(this.geometry);
        this.deps.onSettled();
    }
}
