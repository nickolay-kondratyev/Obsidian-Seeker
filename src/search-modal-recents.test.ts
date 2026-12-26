// Resting-state recent-search keyboard navigation in the search modal: with an
// empty query the modal paints recent-search rows (.seeker-recent), and ↑/↓/Enter
// must reach them even though the query field keeps DOM focus. Also guards that
// result rows stay reachable when a search has produced results.
//
// Modal-internals level (no jsdom): a minimal fake element tree stands in for
// the Obsidian DOM helpers renderRecents/renderResting use, so the real modal
// methods run against observable rows and click/keyboard wiring.

import { describe, it, expect, vi } from 'vitest';
import type { App } from 'obsidian';
import { SeekerSearchModal } from './search-modal';
import type { RecentSearches } from './recents';
import type { SearchOrchestrator } from './search';
import type { SeekerLogger } from './logger';
import { DEFAULT_SETTINGS, type ScoredChunk } from './types';

interface FakeEvent {
    stopPropagation(): void;
    stopped: boolean;
}

// Minimal element implementing the Obsidian DOM-helper surface the resting
// modal touches. Click events bubble to the parent so the ✕ row-remove handler
// can be proven not to run the row's search.
class FakeEl {
    classes = new Set<string>();
    attrs: Record<string, string> = {};
    children: FakeEl[] = [];
    parent: FakeEl | null = null;
    listeners: Record<string, Array<(e: FakeEvent) => void>> = {};
    text: string;
    scrollTop = 0;
    clientHeight = 0;
    offsetTop = 0;
    offsetHeight = 0;

    constructor(cls = '', text = '') {
        for (const c of cls.split(/\s+/).filter(Boolean)) this.classes.add(c);
        this.text = text;
    }

    createDiv(opts?: { cls?: string; text?: string; attr?: Record<string, string> }): FakeEl {
        return this.append(new FakeEl(opts?.cls, opts?.text), opts?.attr);
    }

    createSpan(opts?: { cls?: string; text?: string; attr?: Record<string, string> }): FakeEl {
        return this.append(new FakeEl(opts?.cls, opts?.text), opts?.attr);
    }

    private append(child: FakeEl, attr?: Record<string, string>): FakeEl {
        if (attr) for (const [k, v] of Object.entries(attr)) child.attrs[k] = v;
        child.parent = this;
        this.children.push(child);
        return child;
    }

    setAttr(k: string, v: string): void { this.attrs[k] = v; }
    addEventListener(type: string, fn: (e: FakeEvent) => void): void {
        (this.listeners[type] ??= []).push(fn);
    }
    toggleClass(cls: string, on: boolean): void {
        if (on) this.classes.add(cls);
        else this.classes.delete(cls);
    }
    removeClass(cls: string): void { this.classes.delete(cls); }
    hasClass(cls: string): boolean { return this.classes.has(cls); }
    empty(): void { this.children = []; }

    click(): void {
        const event: FakeEvent = {
            stopped: false,
            stopPropagation() { this.stopped = true; },
        };
        let el: FakeEl | null = this;
        while (el) {
            for (const fn of el.listeners.click ?? []) fn(event);
            if (event.stopped) break;
            el = el.parent;
        }
    }

    emit(type: string): void {
        const event: FakeEvent = { stopped: false, stopPropagation() { this.stopped = true; } };
        for (const fn of this.listeners[type] ?? []) fn(event);
    }

    findAll(cls: string): FakeEl[] {
        const out: FakeEl[] = [];
        for (const child of this.children) {
            if (child.hasClass(cls)) out.push(child);
            out.push(...child.findAll(cls));
        }
        return out;
    }
}

interface ModalInternals {
    resultsEl: FakeEl | null;
    field: { focus(): void; setQuery(query: string): void } | null;
    currentResults: ScoredChunk[];
    selectedIndex: number;
    shownCount: number;
    rows: Array<{ el: FakeEl }>;
    recentRows: Array<{ el: FakeEl; query: string }>;
    selectedRecent: number | null;
    lastQuery: string;
    timer: number | null;
    settleTimer: number | null;
    markdownComponent: { unload(): void };
    contentEl: { empty(): void };
    scheduleSearch(query: string, immediate?: boolean): void;
    renderResting(): void;
    moveSelection(dir: 1 | -1): void;
    openSelected(newTab: boolean): void;
    openResult(r: ScoredChunk, rank: number, newTab: boolean): Promise<void>;
    onClose(): void;
}

interface Harness {
    modal: ModalInternals;
    resultsEl: FakeEl;
    setQuery: ReturnType<typeof vi.fn>;
    focus: ReturnType<typeof vi.fn>;
    removeRecent: ReturnType<typeof vi.fn>;
    openResult: ReturnType<typeof vi.fn>;
    rows(): FakeEl[];
    rowQueries(): string[];
}

function makeModal(recents: string[]): Harness {
    const items = [...recents];
    const removeRecent = vi.fn((q: string) => {
        const i = items.findIndex(e => e.toLowerCase() === q.trim().toLowerCase());
        if (i >= 0) items.splice(i, 1);
    });
    const store = {
        list: () => [...items],
        remove: removeRecent,
        push: (q: string) => { items.unshift(q); },
    } as unknown as RecentSearches;
    const app = { vault: {}, metadataCache: {} } as unknown as App;
    const orchestrator = { isSimpleSearchQuery: () => false, instantResults: () => [], recentFiles: () => [] } as unknown as SearchOrchestrator;
    const logger = { append: vi.fn(async () => {}), appendError: vi.fn(async () => {}) } as unknown as SeekerLogger;
    const modal = new SeekerSearchModal(
        app,
        orchestrator,
        logger,
        { ready: true, ensureLoaded: vi.fn(async () => {}) },
        structuredClone(DEFAULT_SETTINGS),
        undefined,
        undefined,
        undefined,
        '',
        store,
    ) as unknown as ModalInternals;
    const resultsEl = new FakeEl('seeker-results');
    modal.resultsEl = resultsEl;
    const focus = vi.fn();
    const setQuery = vi.fn();
    modal.field = { focus, setQuery };
    const openResult = vi.fn(async () => {});
    modal.openResult = openResult;
    // Paint the resting state (recent rows) the way onOpen's renderEmpty does.
    modal.renderResting();
    const rows = (): FakeEl[] => resultsEl.findAll('seeker-recent');
    return {
        modal,
        resultsEl,
        setQuery,
        focus,
        removeRecent,
        openResult,
        rows,
        rowQueries: () => rows().map(r => r.findAll('seeker-recent-text')[0].text),
    };
}

function clearTimers(modal: ModalInternals): void {
    if (modal.timer != null) { window.clearTimeout(modal.timer); modal.timer = null; }
    if (modal.settleTimer != null) { window.clearTimeout(modal.settleTimer); modal.settleTimer = null; }
}

describe('GIVEN the search modal rests with recent searches', () => {
    it('WHEN the modal opens THEN no recent row is selected and rows are ARIA options', () => {
        const h = makeModal(['alpha', 'beta', 'gamma']);

        expect(h.modal.selectedRecent).toBeNull();
        expect(h.rows()).toHaveLength(3);
        expect(h.resultsEl.findAll('seeker-recents')[0].attrs).toMatchObject({
            role: 'listbox',
            'aria-label': 'Recent searches',
        });
        for (const row of h.rows()) {
            expect(row.hasClass('is-selected')).toBe(false);
            expect(row.attrs['role']).toBe('option');
            expect(row.attrs['aria-selected']).toBe('false');
        }
    });

    it('WHEN ArrowDown is pressed THEN the first recent row is selected and highlighted', () => {
        const h = makeModal(['alpha', 'beta', 'gamma']);

        h.modal.moveSelection(1);

        expect(h.modal.selectedRecent).toBe(0);
        const rows = h.rows();
        expect(rows[0].hasClass('is-selected')).toBe(true);
        expect(rows[0].attrs['aria-selected']).toBe('true');
        expect(rows[1].hasClass('is-selected')).toBe(false);
        expect(rows[1].attrs['aria-selected']).toBe('false');
        // The query field keeps focus — no focus move for keyboard navigation.
        expect(h.focus).not.toHaveBeenCalled();
    });

    it('WHEN ArrowDown and ArrowUp are pressed THEN the highlight steps through the rows', () => {
        const h = makeModal(['alpha', 'beta', 'gamma']);

        h.modal.moveSelection(1);
        h.modal.moveSelection(1);
        expect(h.modal.selectedRecent).toBe(1);
        expect(h.rows()[1].hasClass('is-selected')).toBe(true);
        expect(h.rows()[0].hasClass('is-selected')).toBe(false);

        h.modal.moveSelection(-1);
        expect(h.modal.selectedRecent).toBe(0);
        expect(h.rows()[0].hasClass('is-selected')).toBe(true);
        expect(h.rows()[1].hasClass('is-selected')).toBe(false);
    });

    it('WHEN navigation runs past either edge THEN the selection clamps to the first or last row', () => {
        const h = makeModal(['alpha', 'beta', 'gamma']);

        for (let i = 0; i < 5; i++) h.modal.moveSelection(1);
        expect(h.modal.selectedRecent).toBe(2);
        expect(h.rows()[2].hasClass('is-selected')).toBe(true);

        for (let i = 0; i < 5; i++) h.modal.moveSelection(-1);
        expect(h.modal.selectedRecent).toBe(0);
        expect(h.rows()[0].hasClass('is-selected')).toBe(true);
    });

    it('WHEN ArrowUp is pressed with nothing selected THEN the last recent row is selected', () => {
        const h = makeModal(['alpha', 'beta', 'gamma']);

        h.modal.moveSelection(-1);

        expect(h.modal.selectedRecent).toBe(2);
        expect(h.rows()[2].hasClass('is-selected')).toBe(true);
    });

    it('WHEN Enter is pressed on a selected recent row THEN the field is focused and seeded with that query', () => {
        const h = makeModal(['alpha', 'beta', 'gamma']);
        h.modal.moveSelection(1);
        h.modal.moveSelection(1);

        h.modal.openSelected(false);

        expect(h.focus).toHaveBeenCalledTimes(1);
        expect(h.setQuery).toHaveBeenCalledTimes(1);
        expect(h.setQuery).toHaveBeenCalledWith('beta');
        expect(h.focus.mock.invocationCallOrder[0]).toBeLessThan(h.setQuery.mock.invocationCallOrder[0]);
        expect(h.openResult).not.toHaveBeenCalled();
    });

    it('WHEN Enter is pressed before selecting a recent row THEN nothing runs', () => {
        const h = makeModal(['alpha', 'beta']);

        h.modal.openSelected(false);

        expect(h.focus).not.toHaveBeenCalled();
        expect(h.setQuery).not.toHaveBeenCalled();
        expect(h.openResult).not.toHaveBeenCalled();
    });

    it('WHEN a recent row is clicked THEN it runs the same focus + setQuery path as Enter', () => {
        const h = makeModal(['alpha', 'beta', 'gamma']);

        h.rows()[2].click();

        expect(h.focus).toHaveBeenCalledTimes(1);
        expect(h.setQuery).toHaveBeenCalledWith('gamma');
        expect(h.focus.mock.invocationCallOrder[0]).toBeLessThan(h.setQuery.mock.invocationCallOrder[0]);
    });

    it('WHEN a recent row is hovered THEN that row becomes the Enter target', () => {
        const h = makeModal(['alpha', 'beta', 'gamma']);
        h.modal.moveSelection(1); // keyboard selects "alpha"

        h.rows()[2].emit('mousemove');

        expect(h.modal.selectedRecent).toBe(2);
        expect(h.rows()[2].hasClass('is-selected')).toBe(true);
        expect(h.rows()[0].hasClass('is-selected')).toBe(false);
        h.modal.openSelected(false);
        expect(h.setQuery).toHaveBeenCalledWith('gamma');
    });

    it('WHEN the query becomes non-empty THEN the recent selection resets and stops being navigable', () => {
        const h = makeModal(['alpha', 'beta', 'gamma']);
        h.modal.moveSelection(1);
        h.modal.moveSelection(1);
        expect(h.modal.selectedRecent).toBe(1);

        h.modal.scheduleSearch('rocket');
        clearTimers(h.modal);

        expect(h.modal.selectedRecent).toBeNull();
        for (const row of h.rows()) {
            expect(row.hasClass('is-selected')).toBe(false);
            expect(row.attrs['aria-selected']).toBe('false');
        }
        // Even while the recents DOM is still painted during the debounce, arrows
        // must not re-enter the stale list.
        h.modal.moveSelection(1);
        expect(h.modal.selectedRecent).toBeNull();
    });

    it('WHEN a recent row is removed with its ✕ THEN the list repaints and the selection resets', () => {
        const h = makeModal(['alpha', 'beta', 'gamma']);
        h.modal.moveSelection(1);
        h.modal.moveSelection(1);
        expect(h.modal.selectedRecent).toBe(1);

        const removeEl = h.rows()[0].findAll('seeker-recent-remove')[0];
        removeEl.click();

        expect(h.removeRecent).toHaveBeenCalledWith('alpha');
        expect(h.rowQueries()).toEqual(['beta', 'gamma']);
        expect(h.modal.selectedRecent).toBeNull();
        for (const row of h.rows()) {
            expect(row.hasClass('is-selected')).toBe(false);
            expect(row.attrs['aria-selected']).toBe('false');
        }
        // ✕ must not trigger the row's search.
        expect(h.setQuery).not.toHaveBeenCalled();
        // The ✕ span click is re-focused onto the query field.
        expect(h.focus).toHaveBeenCalledTimes(1);
    });

    it('WHEN the modal closes THEN the recent selection state is cleared', () => {
        const h = makeModal(['alpha', 'beta']);
        h.modal.moveSelection(1);
        expect(h.modal.selectedRecent).toBe(0);
        h.modal.markdownComponent = { unload: vi.fn() };
        h.modal.contentEl = { empty: vi.fn() };

        h.modal.onClose();

        expect(h.modal.selectedRecent).toBeNull();
        expect(h.modal.recentRows).toEqual([]);
    });
});

describe('GIVEN a search has produced result rows', () => {
    it('WHEN ArrowDown and Enter are pressed THEN result navigation and open still work', () => {
        const h = makeModal(['alpha', 'beta']);
        const results = [
            { note_path: 'First.md' },
            { note_path: 'Second.md' },
        ] as unknown as ScoredChunk[];
        const resultRows = [{ el: new FakeEl('seeker-result') }, { el: new FakeEl('seeker-result') }];
        h.modal.currentResults = results;
        h.modal.rows = resultRows;
        h.modal.shownCount = results.length;
        h.modal.lastQuery = 'rocket';

        h.modal.moveSelection(1);
        expect(h.modal.selectedIndex).toBe(1);
        expect(resultRows[1].el.hasClass('is-selected')).toBe(true);
        expect(resultRows[0].el.hasClass('is-selected')).toBe(false);
        expect(h.modal.selectedRecent).toBeNull();

        h.modal.openSelected(false);
        expect(h.openResult).toHaveBeenCalledWith(results[1], 2, false);
    });
});
