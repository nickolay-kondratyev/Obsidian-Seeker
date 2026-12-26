import { drawAttentionMarks } from '../attention-markers/attention-marks-svg';
import { boardTileLayout, maxMarksSidePx } from './board-tile-layout';
import type { BoardTile } from './board-tiles';
import { HeatColorRule } from './heat-color';

const SELECTED_CLASS = 'is-selected';

/** The element of one tile. It is reused for the next results, so a press that spans a redraw still clicks. */
export class BoardTileView {
    readonly el: HTMLElement;
    private readonly marksEl: HTMLElement;
    private readonly titleEl: HTMLElement;

    constructor(parent: HTMLElement) {
        // Not a tab stop: the result list is the keyboard path.
        this.el = parent.createDiv({ cls: 'seeker-board-tile', attr: { role: 'button', tabindex: '-1' } });
        this.marksEl = this.el.createDiv({ cls: 'seeker-board-tile-marks' });
        this.titleEl = this.el.createDiv({ cls: 'seeker-board-tile-title' });
    }

    paint({ title, label, fill, marks }: BoardTile, sidePx: number): void {
        // Obsidian also shows aria-label as the tooltip.
        this.el.setAttr('aria-label', label);
        this.el.style.setProperty('background-color', fill);
        this.el.style.setProperty('color', HeatColorRule.textFor(fill));
        this.titleEl.setText(title);
        const { marksSidePx, titleLines } = boardTileLayout(sidePx, marks);
        this.titleEl.style.setProperty('-webkit-line-clamp', String(titleLines));
        this.marksEl.empty();
        this.marksEl.toggle(marksSidePx > 0);
        if (marksSidePx > 0) drawAttentionMarks(this.marksEl, marks, sidePx, maxMarksSidePx(sidePx));
    }

    setSelected(selected: boolean): void {
        this.el.toggleClass(SELECTED_CLASS, selected);
    }
}
