import { pointerMoved } from '../pointer-moved';
import { boardGrid } from './board-grid';
import { BoardTileView } from './board-tile-view';
import type { BoardTile } from './board-tiles';
import { resultBoardChrome, resultBoardFits } from './board-visibility';
import { ListBoardDivider } from './list-board-divider';

// Also in styles.css (`.seeker-board-scroller`).
const BOARD_PADDING_PX = 6;
const NO_RESULTS_MESSAGE = 'Search results appear here.';

export interface ResultBoardCallbacks {
    /** The pointer moved onto a tile. */
    onTileHover(resultIndex: number): void;
    onTileClick(resultIndex: number, evt: MouseEvent): void;
    /** The saved list width beside the board (SeekerSettings.resultBoardListWidthPx). */
    listWidth(): number;
    /** Sets the list width in memory; {@link persistSettings} saves it. */
    setListWidth(px: number): void;
    persistSettings(): void;
}

/**
 * The results board: one color tile per search result, beside the result list and in its order, so tile index = result
 * index = list row. The search window owns the selection.
 *
 * It shows from the moment the window opens, with a placeholder until there are results.
 * WHY NOT only with results: the window would change its width, and the query field would jump, on every search.
 *
 * The DOM is covered by the real-Obsidian e2e.
 */
export class ResultBoardPanel {
    private readonly el: HTMLElement;
    private readonly scrollerEl: HTMLElement;
    private readonly gridEl: HTMLElement;
    private readonly placeholderEl: HTMLElement;
    /** The search window's own window: it can be a popout. */
    private readonly win: Window;
    private readonly sizeObserver: ResizeObserver;
    private readonly onWindowResize = (): void => this.applyChrome();

    private readonly views: BoardTileView[] = [];
    /** One per view. */
    private tiles: readonly BoardTile[] = [];
    private tileSidePx = 0;
    /** Can have no tile: the selection arrives before the tiles do. */
    private selectedIndex = 0;
    private isHoverSelecting = false;
    private chosenModalWidth: number | null = null;
    private suppressed = false;

    /** `parent` is the row that holds the list and the board; `modalEl` gets the window's width classes. */
    constructor(parent: HTMLElement, private readonly modalEl: HTMLElement, private readonly callbacks: ResultBoardCallbacks) {
        this.win = parent.win;
        this.el = parent.createDiv({ cls: 'seeker-board', attr: { role: 'group', 'aria-label': 'Results board' } });
        this.scrollerEl = this.el.createDiv({ cls: 'seeker-board-scroller' });
        this.gridEl = this.scrollerEl.createDiv({ cls: 'seeker-board-grid' });
        this.placeholderEl = this.el.createDiv({ cls: 'seeker-board-placeholder', text: NO_RESULTS_MESSAGE });
        // A press must not take the focus from the query field. Clicks still fire.
        this.el.addEventListener('mousedown', (e) => e.preventDefault());
        new ListBoardDivider(this.el, parent, {
            listWidth: () => callbacks.listWidth(),
            commit: (px) => {
                callbacks.setListWidth(px);
                callbacks.persistSettings();
            },
        });
        const { ResizeObserver: ModalResizeObserver } = this.win as Window & typeof globalThis;
        // Covers every reason for a new size: Obsidian window, search window, divider, and the board that shows again.
        this.sizeObserver = new ModalResizeObserver(() => this.layOut());
        this.sizeObserver.observe(this.el);
        this.win.addEventListener('resize', this.onWindowResize);
        this.applyChrome();
        this.show([]);
    }

    /** The tiles of new results. None: the placeholder. */
    show(tiles: readonly BoardTile[]): void {
        this.repaint(tiles);
        this.scrollToSelected();
    }

    /** The same results with fresh colors or shapes: the board does not scroll. */
    repaint(tiles: readonly BoardTile[]): void {
        // Simple search shows the list only. Nothing is kept, so its end shows the placeholder until the next search.
        this.tiles = this.suppressed ? [] : tiles;
        while (this.views.length > this.tiles.length) this.views.pop()?.el.remove();
        while (this.views.length < this.tiles.length) this.views.push(this.newView(this.views.length));
        this.placeholderEl.toggle(this.tiles.length === 0);
        this.sizeGrid();
        this.paintTiles();
        this.paintSelection();
    }

    clear(): void {
        this.show([]);
    }

    /** An index without a tile (yet) is kept for the next {@link show}. */
    setSelected(resultIndex: number): void {
        this.selectedIndex = resultIndex;
        this.paintSelection();
        // Scrolling under the pointer would put another tile there.
        if (!this.isHoverSelecting) this.scrollToSelected();
    }

    /** Hides the board for simple search. The search window keeps its width (see {@link resultBoardChrome}). */
    setSuppressed(suppressed: boolean): void {
        if (this.suppressed === suppressed) return;
        this.suppressed = suppressed;
        this.applyChrome();
        this.clear();
    }

    /** The width the user gave the search window; null = default. Called per pointer move. */
    setChosenModalWidth(width: number | null): void {
        this.chosenModalWidth = width;
        this.applyChrome();
    }

    destroy(): void {
        this.win.removeEventListener('resize', this.onWindowResize);
        this.sizeObserver.disconnect();
        this.modalEl.removeClasses(['seeker-has-board', 'seeker-board-suppressed']);
        this.el.remove();
    }

    private applyChrome(): void {
        const chrome = resultBoardChrome(resultBoardFits(this.win.innerWidth, this.chosenModalWidth), this.suppressed);
        this.modalEl.toggleClass('seeker-has-board', chrome.modalWide);
        this.modalEl.toggleClass('seeker-board-suppressed', chrome.boardSuppressed);
        this.el.toggle(chrome.boardVisible);
    }

    private newView(index: number): BoardTileView {
        const view = new BoardTileView(this.gridEl);
        // WHY NOT mouseenter: see pointerMoved.
        view.el.addEventListener('mousemove', (e) => {
            if (index === this.selectedIndex || !pointerMoved(e)) return;
            this.isHoverSelecting = true;
            this.callbacks.onTileHover(index);
            this.isHoverSelecting = false;
        });
        view.el.addEventListener('click', (e) => this.callbacks.onTileClick(index, e));
        return view;
    }

    private layOut(): void {
        const previousSidePx = this.tileSidePx;
        this.sizeGrid();
        if (this.tileSidePx !== previousSidePx) this.paintTiles();
    }

    private sizeGrid(): void {
        // clientWidth is without the scroll bar, whose room is always reserved: the size does not depend on the tiles.
        const { clientWidth, clientHeight } = this.scrollerEl;
        const grid = boardGrid(this.tiles.length, clientWidth - 2 * BOARD_PADDING_PX, clientHeight - 2 * BOARD_PADDING_PX);
        this.tileSidePx = grid.tileSidePx;
        this.gridEl.style.setProperty('--seeker-board-columns', String(grid.columns));
        this.gridEl.style.setProperty('--seeker-board-tile-side', `${grid.tileSidePx}px`);
    }

    private paintTiles(): void {
        this.views.forEach((view, i) => view.paint(this.tiles[i], this.tileSidePx));
    }

    private paintSelection(): void {
        this.views.forEach((view, i) => view.setSelected(i === this.selectedIndex));
    }

    // WHY NOT scrollIntoView: it also scrolls the search window.
    private scrollToSelected(): void {
        const tileEl = this.views[this.selectedIndex]?.el;
        if (!tileEl) return;
        const top = tileEl.offsetTop - BOARD_PADDING_PX;
        const bottom = tileEl.offsetTop + tileEl.offsetHeight + BOARD_PADDING_PX;
        const { scrollTop, clientHeight } = this.scrollerEl;
        if (top < scrollTop) this.scrollerEl.scrollTop = top;
        else if (bottom > scrollTop + clientHeight) this.scrollerEl.scrollTop = bottom - clientHeight;
    }
}
