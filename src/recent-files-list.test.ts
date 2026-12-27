// The blank search box and `opened-after:` with and without the Visit History plugin.
// Real SearchOrchestrator, VisitHistory and modal logic; fake vault, plugin registry and
// DOM elements. The order rule itself is in recent-files.test.ts.

import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { App } from 'obsidian';
import { Scenario } from './test-harness/scenario';
import { SeekerSearchModal } from './search-modal';
import SeekerPlugin from './main';
import type { RecentSearches } from './recents';
import type { SeekerLogger } from './logger';
import type { LastOpenedLookup } from './open-history';
import {
    MAX_VISITS_WAIT_MS, NewestLastOpened, VisitHistory, VISIT_HISTORY_API_READY_EVENT, VISIT_HISTORY_PLUGIN_ID,
    type PluginRegistry, type VisitHistoryStatus,
} from './visit-history';
import { DEFAULT_SETTINGS, type ScoredChunk } from './types';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const NOW_MS = Date.now();

// The names say what each file is; edits run opposite to visits, so the two orders differ.
const VISITED_NOW = 'visited-now.md';
const VISITED_BEFORE = 'visited-before.md';
const OPENED_IN_SEEKER = 'opened-in-seeker.md';
const EDITED_NOW = 'edited-now.md';
const EDITED_BEFORE = 'edited-before.md';
const VISITS = [
    { path: VISITED_NOW, lastVisitMs: NOW_MS - HOUR_MS },
    { path: 'deleted.md', lastVisitMs: NOW_MS - 2 * HOUR_MS },
    { path: VISITED_BEFORE, lastVisitMs: NOW_MS - 2 * DAY_MS },
];
const OWN_OPENS: Record<string, number> = { [OPENED_IN_SEEKER]: NOW_MS - DAY_MS };

const WITH_VISITS = [VISITED_NOW, OPENED_IN_SEEKER, VISITED_BEFORE, EDITED_NOW, EDITED_BEFORE];
const WITHOUT_VISITS = [OPENED_IN_SEEKER, EDITED_NOW, EDITED_BEFORE, VISITED_BEFORE, VISITED_NOW];

type ListVisits = () => Promise<typeof VISITS>;
const answers: ListVisits = async () => VISITS;
const rejects: ListVisits = async () => { throw new Error('boom'); };

class FakePlugins implements PluginRegistry {
    manifests: PluginRegistry['manifests'] = {};
    enabledPlugins = new Set<string>();
    private api: { getVisitedFilesV1?: ListVisits } | undefined;
    private isRunning = false;

    installed(version = '1.0.52'): this { this.manifests[VISIT_HISTORY_PLUGIN_ID] = { version }; return this; }
    running(getVisitedFilesV1?: ListVisits): this {
        this.installed().enabledPlugins.add(VISIT_HISTORY_PLUGIN_ID);
        this.isRunning = true;
        this.api = { getVisitedFilesV1 };
        return this;
    }
    starting(): this { this.running(); this.api = undefined; return this; }
    getPlugin(): unknown { return this.isRunning ? { api: this.api } : null; }
}

interface FakeOptions { cls?: string; text?: string; attr?: Record<string, string> }
type Listener = (e: object) => void;

// The Obsidian element helpers that the resting state and the hint use.
class FakeEl {
    children: FakeEl[] = [];
    classes: Set<string>;
    attrs: Record<string, string>;
    dataset: Record<string, string> = {};
    visible = true;
    scrollTop = 0; clientHeight = 0; offsetTop = 0; offsetHeight = 0;
    private listeners: Record<string, Listener[]> = {};
    private parent: FakeEl | null = null;

    constructor(options: FakeOptions = {}) {
        this.classes = new Set((options.cls ?? '').split(' '));
        this.attrs = { ...options.attr };
        this.ownText = options.text ?? '';
    }
    private ownText: string;
    get text(): string { return [this.ownText, ...this.children.map(c => c.text)].filter(Boolean).join('\n'); }
    createDiv(options?: FakeOptions): FakeEl { return this.add(options); }
    createSpan(options?: FakeOptions): FakeEl { return this.add(options); }
    createEl(_tag: string, options?: FakeOptions): FakeEl { return this.add(options); }
    private add(options?: FakeOptions): FakeEl {
        const child = new FakeEl(options);
        child.parent = this;
        this.children.push(child);
        return child;
    }
    remove(): void { if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this); }
    empty(): void { this.children = []; }
    toggle(visible: boolean): void { this.visible = visible; }
    setAttr(name: string, value: string): void { this.attrs[name] = value; }
    toggleClass(cls: string, on: boolean): void { if (on) this.classes.add(cls); else this.classes.delete(cls); }
    removeClass(cls: string): void { this.classes.delete(cls); }
    hasFocus = false;
    matches(_focusSelector: string): boolean { return this.hasFocus; }
    querySelectorAll(selector: string): FakeEl[] { return this.children.filter(c => c.classes.has(selector.split('.').pop()!)); }
    addEventListener(type: string, listener: Listener): void { (this.listeners[type] ??= []).push(listener); }
    fire(type: string, e: object = {}): void { for (const listener of this.listeners[type] ?? []) listener(e); }
    all(cls: string): FakeEl[] { return this.children.flatMap(c => [...(c.classes.has(cls) ? [c] : []), ...c.all(cls)]); }
}

interface ModalInternals {
    resultsEl: FakeEl;
    currentResults: ScoredChunk[];
    selectedIndex: number;
    selectedRecent: number | null;
    activePathAtOpen: string | null;
    timer: number | null;
    settleTimer: number | null;
    applyRow(): void;
    updateSentinel(): void;
    renderEmpty(): void;
    showVisitHistoryHint(status: VisitHistoryStatus, field: object, slot: FakeEl): void;
    scheduleSearch(query: string): void;
    runSearch(query: string): Promise<void>;
    moveSelection(dir: 1 | -1): void;
    openSelected(newTab: boolean): void;
    insertSelectedLink(): void;
    openResult(r: ScoredChunk, rank: number, newTab: boolean): Promise<void>;
    captureRecent(): void;
    emitClick(r: ScoredChunk, rank: number, titleNav: boolean): void;
}

let s: Scenario;
let plugins: FakePlugins;
let visits: VisitHistory;
let onError: ReturnType<typeof vi.fn>;

beforeEach(async () => {
    s = new Scenario();
    await s.boot({ openedAfterIncludesModified: false, excludeArchiveFolders: true });
    s.vault.write(VISITED_NOW, 'one', NOW_MS - 9 * DAY_MS);
    s.vault.write(VISITED_BEFORE, 'two', NOW_MS - 8 * DAY_MS);
    s.vault.write(OPENED_IN_SEEKER, 'three', NOW_MS - 7 * DAY_MS);
    s.vault.write(EDITED_BEFORE, 'four', NOW_MS - 6 * DAY_MS);
    s.vault.write(EDITED_NOW, 'five', NOW_MS);
    plugins = new FakePlugins();
    onError = vi.fn();
    visits = new VisitHistory({ plugins: () => plugins, onError });
    const own: LastOpenedLookup = { lastOpenedMs: path => OWN_OPENS[path], refresh: async () => {} };
    s.orch.setOpenHistory(new NewestLastOpened([visits, own]));
});
afterEach(async () => { await s.teardown(); });

const pathsOf = (rows: readonly ScoredChunk[]): string[] => rows.map(r => r.note_path);
const blankList = async (limit = 50, active: string | null = null): Promise<string[]> => {
    await s.orch.refreshOpenHistory();
    return pathsOf(s.orch.recentFiles(limit, active));
};

describe('GIVEN a vault that is not indexed WHEN the search box is blank', () => {
    it('AND Visit History is ready THEN the files last opened come first, then those last modified', async () => {
        plugins.running(answers);
        expect(await blankList()).toEqual(WITH_VISITS);
    });

    it.each([
        ['is not installed', () => {}],
        ['is turned off', () => { plugins.installed(); }],
        ['is still starting', () => { plugins.starting(); }],
        ['is too old', () => { plugins.running(undefined); }],
        ['fails', () => { plugins.running(rejects); }],
    ])('AND Visit History %s THEN the opens Seeker recorded come first', async (_state, given) => {
        given();
        expect(await blankList()).toEqual(WITHOUT_VISITS);
    });

    it('THEN the note behind the window is left out', async () => {
        plugins.running(answers);
        expect(await blankList(50, VISITED_NOW)).toEqual(WITH_VISITS.slice(1));
    });

    it('THEN no more files are listed than asked for', async () => {
        plugins.running(answers);
        expect(await blankList(2)).toEqual(WITH_VISITS.slice(0, 2));
    });

    it('THEN a file the search never lists is not listed here either', async () => {
        s.vault.write('_archive/old.md', 'six', NOW_MS + 1);
        expect(await blankList()).not.toContain('_archive/old.md');
    });
});

describe('GIVEN an indexed vault WHEN the query is only opened-after:', () => {
    beforeEach(async () => { await s.coldStart(); });
    const opened = async (query: string): Promise<string[]> => pathsOf((await s.orch.search(query)).results);

    it('AND Visit History is ready THEN it filters and orders by the newest open', async () => {
        plugins.running(answers);
        expect(await opened('opened-after:7d')).toEqual([VISITED_NOW, OPENED_IN_SEEKER, VISITED_BEFORE]);
    });

    it('AND a visit is before the date THEN that note is left out', async () => {
        plugins.running(async () => [{ path: VISITED_BEFORE, lastVisitMs: NOW_MS - 30 * DAY_MS }]);
        expect(await opened('opened-after:7d')).toEqual([OPENED_IN_SEEKER]);
    });

    it.each([
        ['is not installed', () => {}],
        ['fails', () => { plugins.running(rejects); }],
    ])('AND Visit History %s THEN the opens Seeker recorded are used', async (_state, given) => {
        given();
        expect(await opened('opened-after:7d')).toEqual([OPENED_IN_SEEKER]);
    });

    it('AND there is a tag too THEN the last visited still comes first', async () => {
        plugins.running(answers);
        s.vault.write(VISITED_NOW, '#t one', NOW_MS - 9 * DAY_MS);
        s.vault.write(VISITED_BEFORE, '#t two', NOW_MS - 8 * DAY_MS);
        await s.coldStart();
        expect(await opened('#t opened-after:7d')).toEqual([VISITED_NOW, VISITED_BEFORE]);
    });
});

describe('GIVEN an indexed vault WHEN the query is only a folder, path or date filter', () => {
    const IN_WORK = ['Work/visited.md', 'Work/edited-now.md', 'Work/edited-before.md'];
    const [WORK_VISITED, WORK_EDITED_NOW, WORK_EDITED_BEFORE] = IN_WORK;
    const VISITED_WORK: ListVisits = async () => [{ path: WORK_VISITED, lastVisitMs: NOW_MS - 30 * DAY_MS }];
    const FILTERS = [['a folder', 'Work/'], ['a path', 'path:"Work/*"'], ['a date', 'path:"Work/*" after:7d'], ['a file type', 'path:"Work/*" .md']];

    beforeEach(async () => {
        s.vault.write(WORK_VISITED, 'six', NOW_MS - 3 * DAY_MS);
        s.vault.write(WORK_EDITED_BEFORE, 'seven', NOW_MS - 2 * DAY_MS);
        s.vault.write(WORK_EDITED_NOW, 'eight', NOW_MS - DAY_MS);
        await s.coldStart();
    });
    const found = async (query: string): Promise<string[]> => pathsOf((await s.orch.search(query)).results);

    it.each(FILTERS)('(%s) AND Visit History is ready THEN visited files come first, then the last modified', async (_name, query) => {
        plugins.running(VISITED_WORK);
        expect(await found(query)).toEqual(IN_WORK);
    });

    it.each(FILTERS)('(%s) AND Visit History is not installed THEN the files opened in Seeker come first', async (_name, query) => {
        OWN_OPENS[WORK_EDITED_BEFORE] = NOW_MS - 20 * DAY_MS;
        try {
            expect(await found(query)).toEqual([WORK_EDITED_BEFORE, WORK_EDITED_NOW, WORK_VISITED]);
        } finally {
            delete OWN_OPENS[WORK_EDITED_BEFORE];
        }
    });

    it('THEN a date filter still judges the date, not the visit', async () => {
        plugins.running(async () => [{ path: EDITED_BEFORE, lastVisitMs: NOW_MS }]);
        expect(await found('after:5d')).toEqual([EDITED_NOW, WORK_EDITED_NOW, WORK_EDITED_BEFORE, WORK_VISITED]);
    });
});

describe('GIVEN an indexed vault and a Visit History call that hangs', () => {
    beforeEach(async () => {
        await s.coldStart();
        // Only the timers of the limit: fake-indexeddb needs the others.
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        plugins.running(() => new Promise(() => {}));
    });
    afterEach(() => { vi.useRealTimers(); });
    const searchPastTheLimit = async (query: string) => {
        const searching = s.orch.search(query);
        await vi.advanceTimersByTimeAsync(MAX_VISITS_WAIT_MS);
        return searching;
    };

    it.each([
        ['.md', WITHOUT_VISITS],
        ['opened-after:7d', [OPENED_IN_SEEKER]],
    ])('WHEN the query is %s THEN it answers from the opens Seeker recorded, and says so', async (query, expected) => {
        const { results, visitsPending } = await searchPastTheLimit(query);
        expect([pathsOf(results), visitsPending]).toEqual([expected, true]);
    });

    it('WHEN the call fails instead THEN the search says so too', async () => {
        plugins.running(rejects);
        expect((await s.orch.search('opened-after:7d')).visitsPending).toBe(true);
    });

    it('WHEN the query does not use the visits THEN nothing is said', async () => {
        void visits.refresh();
        expect((await s.orch.search('one')).visitsPending).toBe(false);
    });
});

const MOVED = { movementX: 1, movementY: 0 };
const RESTING_POINTER = { movementX: 0, movementY: 0 };

// The search window just after it opened with a blank query.
function openWindow(recentSearches: string[] = []) {
    const append = vi.fn(async () => {});
    const push = vi.fn();
    const recents = { list: () => recentSearches, push, remove: () => {} } as unknown as RecentSearches;
    const keymap = { pushScope: vi.fn(), popScope: vi.fn() };
    const app = { vault: s.vault, metadataCache: {}, workspace: { getLeaf: () => ({ openFile: async () => {}, view: null }) }, keymap } as unknown as App;
    const logger = { append, appendError: async () => {} } as unknown as SeekerLogger;
    const modal = new SeekerSearchModal(
        app, s.orch, logger, { ready: true, ensureLoaded: async () => {} }, structuredClone(DEFAULT_SETTINGS),
        undefined, undefined, undefined, '', recents, undefined, null, visits,
    ) as unknown as ModalInternals;
    const [queryRow, slot] = [new FakeEl(), new FakeEl()];
    const openResult = vi.fn(async () => {});
    const field = { rootEl: queryRow, focus: vi.fn(), setQuery: vi.fn() };
    Object.assign(modal, { app, field, resultsEl: new FakeEl(), applyRow: () => {}, updateSentinel: () => {} });
    const realOpenResult = modal.openResult.bind(modal);
    modal.openResult = openResult;
    modal.renderEmpty();
    modal.showVisitHistoryHint(visits, field, slot);
    return {
        modal, append, push, openResult, realOpenResult, field, keymap, slot,
        icon: queryRow.children[0],
        rows: () => modal.resultsEl.all('seeker-result'),
        listed: () => pathsOf(modal.currentResults),
        type: (query: string): void => {
            modal.scheduleSearch(query);
            window.clearTimeout(modal.timer!);
            window.clearTimeout(modal.settleTimer!);
        },
        opened: () => (openResult.mock.calls as unknown as Array<[ScoredChunk]>).map(([r]) => r.note_path),
        selectedRows: () => modal.resultsEl.all('is-selected').length,
    };
}

describe('GIVEN the search window with a blank query', () => {
    beforeEach(async () => {
        plugins.running(answers);
        await visits.refresh();
    });

    it('WHEN Enter is pressed at once THEN the last visited file opens', () => {
        const w = openWindow(['old search']);
        w.modal.openSelected(false);
        expect(w.opened()).toEqual([VISITED_NOW]);
    });

    it('WHEN ↑ is pressed THEN the recent search above the files is selected, and ↓ goes back to the files', () => {
        const w = openWindow(['newest', 'oldest']);
        w.modal.moveSelection(-1);
        const above = [w.modal.selectedRecent, w.selectedRows()];
        w.modal.moveSelection(1);
        expect([above, w.modal.selectedRecent, w.modal.selectedIndex, w.selectedRows()]).toEqual([[1, 1], null, 0, 1]);
    });

    it('WHEN ↓ is pressed THEN the next file is selected', () => {
        const w = openWindow(['old search']);
        w.modal.moveSelection(1);
        w.modal.openSelected(false);
        expect(w.opened()).toEqual([OPENED_IN_SEEKER]);
    });

    it('WHEN a recent search is selected THEN Shift+Enter inserts no link to a file', () => {
        const w = openWindow(['old search']);
        w.modal.moveSelection(-1);
        const insertResultLink = vi.fn();
        Object.assign(w.modal, { insertResultLink });
        w.modal.insertSelectedLink();
        expect(insertResultLink).not.toHaveBeenCalled();
    });

    it('WHEN the user types THEN Enter has no file of the blank list to open', () => {
        const w = openWindow();
        w.type('zzz');
        expect(w.listed()).toEqual([]);
    });

    it('WHEN the query is cleared during a search THEN the files return and the search does not replace them', async () => {
        const w = openWindow();
        w.type('one');
        const searching = w.modal.runSearch('one');
        w.type('');
        await searching;
        expect(w.listed()).toEqual(WITH_VISITS);
    });

    it('WHEN only a space is typed THEN the selected file stays', () => {
        const w = openWindow();
        w.modal.moveSelection(1);
        w.type(' ');
        expect(w.modal.selectedIndex).toBe(1);
    });

    it('WHEN a listed file opens THEN no click and no recent search is recorded', async () => {
        const w = openWindow();
        await w.realOpenResult(w.modal.currentResults[0], 1, false);
        expect([w.append.mock.calls.length, w.push.mock.calls.length]).toEqual([0, 0]);
    });

    it('WHEN the window opened under a resting pointer THEN the first file stays selected', () => {
        const w = openWindow();
        w.rows()[2].fire('mousemove', RESTING_POINTER);
        expect(w.modal.selectedIndex).toBe(0);
    });
});

describe('GIVEN the window opened before Visit History was ready', () => {
    // The plugin finishes loading, and announces it (main.ts refreshes on that event).
    const visitHistoryStarts = async (): Promise<void> => { plugins.running(answers); await visits.refresh(); };

    it('WHEN it is ready THEN the visited files move to the top', async () => {
        const w = openWindow();
        const before = w.listed();
        await visitHistoryStarts();
        expect([before, w.listed(), w.rows().length]).toEqual([WITHOUT_VISITS, WITH_VISITS, WITH_VISITS.length]);
    });

    it.each<[string, (w: ReturnType<typeof openWindow>) => void]>([
        ['moved the selection with the keyboard', w => w.modal.moveSelection(1)],
        ['pointed at a file', w => w.rows()[0].fire('mousemove', MOVED)],
        ['pointed at a recent search', w => w.modal.resultsEl.all('seeker-recent')[0].fire('mousemove', MOVED)],
    ])('AND the user %s WHEN it is ready THEN the files stay where they are', async (_name, act) => {
        const w = openWindow(['old search']);
        act(w);
        await visitHistoryStarts();
        expect(w.listed()).toEqual(WITHOUT_VISITS);
    });

    it('AND the user typed WHEN it is ready THEN the blank list does not come back', async () => {
        const w = openWindow();
        w.type('zzz');
        await visitHistoryStarts();
        expect(w.listed()).toEqual([]);
    });
});

describe('GIVEN Visit History answers after the time limit', () => {
    let answer: () => void;
    beforeEach(async () => {
        await s.coldStart();
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        plugins.running(() => new Promise(resolve => { answer = () => { resolve(VISITS); }; }));
        const refreshed = visits.refresh();
        await vi.advanceTimersByTimeAsync(MAX_VISITS_WAIT_MS);
        await refreshed;
    });
    afterEach(() => { vi.useRealTimers(); });
    const answerArrives = async (): Promise<void> => { answer(); await vi.advanceTimersByTimeAsync(0); };

    it('WHEN the window opens THEN the icon explains that visits can be missing', () => {
        const w = openWindow();
        w.icon.fire('click');
        expect([w.icon.visible, w.slot.text]).toEqual([true, expect.stringContaining('did not answer in time')]);
    });

    it('AND the blank list is not in use WHEN the answer arrives THEN the list is corrected and the icon goes', async () => {
        const w = openWindow();
        await answerArrives();
        expect([w.listed(), w.icon.visible]).toEqual([WITH_VISITS, false]);
    });

    it('AND the user is on the blank list WHEN the answer arrives THEN the files stay and so does the icon', async () => {
        const w = openWindow();
        w.modal.moveSelection(1);
        await answerArrives();
        expect([w.listed(), w.icon.visible]).toEqual([WITHOUT_VISITS, true]);
    });

    it('AND a filter-only search ran without the visits WHEN the answer arrives THEN the icon stays until the next search', async () => {
        const w = openWindow();
        w.type('.md');
        await w.modal.runSearch('.md');
        await answerArrives();
        const afterAnswer = [w.listed(), w.icon.visible];
        plugins.running(answers);
        w.type('opened-after:7d');
        await w.modal.runSearch('opened-after:7d');
        expect([afterAnswer, w.icon.visible]).toEqual([[WITHOUT_VISITS, true], false]);
    });
});

describe('GIVEN Visit History cannot be used WHEN the window opens', () => {
    it.each([
        ['not installed', () => {}, 'install and enable it'],
        ['turned off', () => { plugins.installed(); }, 'turn it on'],
        ['too old', () => { plugins.running(undefined); }, 'Update it'],
        ['failing', () => { plugins.running(rejects); }, 'Generate logging report'],
    ])('AND it is %s THEN an icon shows, and a click explains what to do', async (_state, given, step) => {
        given();
        await visits.refresh();
        const w = openWindow();
        const shownBeforeClick = w.slot.text;
        w.icon.fire('click');
        expect([w.icon.visible, shownBeforeClick]).toEqual([true, '']);
        expect(w.slot.text).toContain(step);
    });

    it('WHEN the explanation is open THEN it takes Escape, and gives it back when closed', () => {
        const w = openWindow();
        w.icon.fire('click');
        w.slot.all('seeker-visits-panel-buttons')[0].children[1].fire('click');
        expect([w.slot.text, w.keymap.pushScope.mock.calls.length, w.keymap.popScope.mock.calls.length]).toEqual(['', 1, 1]);
        expect(w.field.setQuery).not.toHaveBeenCalled();
    });

    it('WHEN it becomes usable THEN the icon and the open explanation go away', async () => {
        const w = openWindow();
        w.icon.fire('click');
        plugins.running(answers);
        await visits.refresh();
        expect([w.icon.visible, w.slot.text]).toEqual([false, '']);
    });

    it.each([
        ['is typing in the field', false, 0],
        ['has the focus on the explanation', true, 1],
    ])('AND the explanation is open and the user %s WHEN it becomes usable THEN the field is focused only if the focus would be lost', async (_name, panelHasFocus, focusCalls) => {
        const w = openWindow();
        w.icon.fire('click');
        w.slot.hasFocus = panelHasFocus;
        plugins.running(answers);
        await visits.refresh();
        expect(w.field.focus).toHaveBeenCalledTimes(focusCalls);
    });

    it('AND the list changes while the user is on it THEN the icon still says it is not installed', async () => {
        const w = openWindow();
        w.modal.moveSelection(1);
        s.vault.write('new.md', 'new', NOW_MS + 1);
        await visits.refresh();
        w.icon.fire('click');
        expect(w.slot.text).toContain('is not installed');
    });

    it('WHEN it is still starting THEN there is no icon', () => {
        plugins.starting();
        expect(openWindow().icon.visible).toBe(false);
    });
});

it('GIVEN the running plugin WHEN Visit History announces its api THEN its visits are read', async () => {
    const handlers: Record<string, () => void> = {};
    const workspace = { on: (name: string, cb: () => void) => { handlers[name] = cb; return {}; }, onLayoutReady: (cb: () => void) => cb() };
    const plugin = new SeekerPlugin({ workspace, plugins } as never, { id: 'seeker' } as never);
    const started = (plugin as unknown as { startVisitHistory(): VisitHistory }).startVisitHistory();
    plugins.running(answers);
    handlers[VISIT_HISTORY_API_READY_EVENT]();
    await vi.waitFor(() => { expect(started.lastOpenedMs(VISITED_NOW)).toBe(VISITS[0].lastVisitMs); });
});

describe('GIVEN the search window WHEN it lists files', () => {
    const showsOpened = (w: ReturnType<typeof openWindow>): boolean => (w.modal as unknown as { showsOpened: boolean }).showsOpened;
    const showsOpenedAfter = async (query: string): Promise<boolean> => {
        await s.coldStart();
        const w = openWindow();
        w.type(query);
        await w.modal.runSearch(query);
        return showsOpened(w);
    };

    it('AND the query is blank THEN its rows say when each file was opened', () => {
        expect(showsOpened(openWindow())).toBe(true);
    });

    it.each(['.md', 'opened-after:7d'])('AND the query is only filters (%s) THEN its rows say so too', async (query) => {
        plugins.running(answers);
        expect(await showsOpenedAfter(query)).toBe(true);
    });

    it('AND the results are ranked by a text THEN the rows do not', async () => {
        expect(await showsOpenedAfter('one')).toBe(false);
    });
});
