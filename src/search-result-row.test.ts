// What a result row and an empty result list say: the REAL modal paints over a
// minimal stand-in element (no jsdom). Looks (layout, visibility in the app) belong
// to the Obsidian E2E suite.
import { describe, it, expect, vi } from 'vitest';
import { TFile, type App } from 'obsidian';
import { SeekerSearchModal } from './search-modal';
import type { SearchOrchestrator } from './search';
import type { SeekerLogger } from './logger';
import { formatLocalIsoWithOffset } from './local-iso-time';
import { DEFAULT_SETTINGS, type ScoredChunk } from './types';

interface ElOptions { cls?: string; text?: string; attr?: Record<string, string>; }

class FakeEl {
    children: FakeEl[] = [];
    dataset: Record<string, string> = {};
    attrs: Record<string, string>;
    textContent: string;
    cls: string;
    shown = true;
    constructor(opts: ElOptions = {}) {
        this.textContent = opts.text ?? '';
        this.cls = opts.cls ?? '';
        this.attrs = { ...opts.attr };
    }
    createDiv(opts?: ElOptions): FakeEl { const el = new FakeEl(opts); this.children.push(el); return el; }
    createSpan(opts?: ElOptions): FakeEl { return this.createDiv(opts); }
    createEl(_tag: string, opts?: ElOptions): FakeEl { return this.createDiv(opts); }
    empty(): void { this.children = []; }
    toggle(shown: boolean): void { this.shown = shown; }
    toggleClass(): void {}
    removeClass(): void {}
    setText(text: string): void { this.textContent = text; }
    setAttr(name: string, value: string): void { this.attrs[name] = value; }
    removeAttribute(name: string): void { delete this.attrs[name]; }
    querySelectorAll(): FakeEl[] { return []; }
    get allText(): string[] { return [this.textContent, ...this.children.flatMap(c => c.allText)].filter(Boolean); }
}

interface ModalInternals {
    resultsEl: FakeEl;
    currentResults: ScoredChunk[];
    applyRowBadge(row: object, r: Partial<ScoredChunk>): void;
    applyRowDates(row: object, notePath: string, nowMs: number): void;
    renderResults(results: ScoredChunk[]): void;
    showsOpened: boolean;
    setSearching(): void;
}

function makeModal(vault: object = {}, orchestrator: object = {}): ModalInternals {
    const app = { vault } as unknown as App;
    const modal = new SeekerSearchModal(
        app, orchestrator as SearchOrchestrator, {} as SeekerLogger,
        { ready: true, ensureLoaded: vi.fn(async () => {}) }, structuredClone(DEFAULT_SETTINGS),
    );
    return Object.assign(modal, { app }) as unknown as ModalInternals; // the Modal stub keeps no app
}

describe('GIVEN a result row', () => {
    const DIRECT = { directMatch: { field: 'id', value: 'tid_1_e' } };
    const badgeAfter = (...painted: Array<Partial<ScoredChunk>>): string | null => {
        const row = { el: new FakeEl(), directEl: new FakeEl() };
        const modal = makeModal();
        for (const r of painted) modal.applyRowBadge(row, r);
        return row.directEl.shown ? row.directEl.textContent : null;
    };

    it.each<[string, Partial<ScoredChunk>, string | null]>([
        ['a direct match', DIRECT, 'Direct match · id = tid_1_e'],
        ['a file-name match', { fileNameMatch: true }, 'File name match'],
        ['a mention', { mention: 'tid_1_e' }, 'Mentions tid_1_e'],
        ['a ranked result', {}, null],
    ])('WHEN it shows %s THEN its badge says so', (_name, result, badge) => {
        expect(badgeAfter(result)).toBe(badge);
    });

    it('WHEN a ranked result reuses the row of a direct match THEN the badge is gone', () => {
        expect(badgeAfter(DIRECT, {})).toBeNull();
    });
});

describe('GIVEN a file modified 60 days ago and created 90 days ago', () => {
    const DAY_MS = 86_400_000;
    const NOW_MS = new Date(2026, 9, 30, 12).getTime();
    const MODIFIED_MS = NOW_MS - 60 * DAY_MS;
    const CREATED_MS = NOW_MS - 90 * DAY_MS;

    const paintDates = (ctime: number): FakeEl => {
        const file = Object.assign(new TFile(), { stat: { mtime: MODIFIED_MS, ctime, size: 1 } });
        const row = { datesEl: new FakeEl() };
        makeModal({ getAbstractFileByPath: () => file }).applyRowDates(row, 'old.md', NOW_MS);
        return row.datesEl;
    };

    it('WHEN its row is painted THEN both times are shown as an age', () => {
        expect(paintDates(CREATED_MS).allText).toEqual(['Modified', '60 days ago', 'Created', '90 days ago']);
    });

    it('WHEN its row is painted THEN the tooltips give the exact local times', () => {
        expect(paintDates(CREATED_MS).children.map(line => line.attrs.title)).toEqual([
            `File last modified: ${formatLocalIsoWithOffset(MODIFIED_MS)}`,
            `File created on this device: ${formatLocalIsoWithOffset(CREATED_MS)}`,
        ]);
    });

    it('WHEN the platform gives no creation time THEN only Modified is shown', () => {
        expect(paintDates(0).allText).toEqual(['Modified', '60 days ago']);
    });
});

describe('GIVEN a file opened 30 days ago', () => {
    const DAY_MS = 86_400_000;
    const NOW_MS = new Date(2026, 9, 30, 12).getTime();

    const paintLabels = (showsOpened: boolean, openedMs: number | undefined): string[] => {
        const file = Object.assign(new TFile(), { stat: { mtime: NOW_MS - 60 * DAY_MS, ctime: 0, size: 1 } });
        const row = { datesEl: new FakeEl() };
        const modal = makeModal({ getAbstractFileByPath: () => file }, { lastOpenedMs: () => openedMs });
        modal.showsOpened = showsOpened;
        modal.applyRowDates(row, 'old.md', NOW_MS);
        return row.datesEl.allText;
    };

    it('WHEN its row is in a list ordered by last opened THEN Opened comes first', () => {
        expect(paintLabels(true, NOW_MS - 30 * DAY_MS)).toEqual(['Opened', '30 days ago', 'Modified', '60 days ago']);
    });

    it('WHEN its row is in another list THEN Opened is not shown', () => {
        expect(paintLabels(false, NOW_MS - 30 * DAY_MS)).toEqual(['Modified', '60 days ago']);
    });

    it('WHEN the file was never opened THEN there is no Opened line', () => {
        expect(paintLabels(true, undefined)).toEqual(['Modified', '60 days ago']);
    });
});

it('GIVEN a search that found nothing WHEN it is painted THEN it says so and suggests removing a filter', () => {
    const modal = makeModal();
    modal.resultsEl = new FakeEl();
    modal.renderResults([]);
    expect(modal.resultsEl.allText).toEqual(['No notes match.', 'Try removing a filter.']);
});

it('GIVEN nothing is listed yet WHEN a search starts THEN placeholder rows are painted and none of them is a result', () => {
    const modal = makeModal();
    modal.resultsEl = new FakeEl();
    modal.setSearching();
    const classes = modal.resultsEl.children.map(row => row.cls);
    expect([classes.length > 0, classes.every(cls => cls.includes('seeker-skeleton')), modal.currentResults]).toEqual([true, true, []]);
});
