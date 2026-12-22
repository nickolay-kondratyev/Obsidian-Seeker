// The plugin keeps at most one search window, whoever asks for it (command, ribbon,
// obsidian://seeker). The modal is a fake: what matters here is which window the
// plugin opens, closes or focuses, and what the old one's callbacks leave behind.
// The real window is covered by e2e/uri.e2e.ts.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import SeekerPlugin from './main';

type Report = (active: boolean) => void;

const { FakeSearchModal } = vi.hoisted(() => {
    class FakeSearchModal {
        static opened: FakeSearchModal[] = [];
        isClosed = false;
        focusCount = 0;
        private readonly onSearchActivity: Report;
        private readonly onQueryInFlight: Report;
        readonly initialQuery: string;

        constructor(...args: unknown[]) {
            [this.onSearchActivity, this.onQueryInFlight] = args.slice(5, 7) as [Report, Report];
            this.initialQuery = args[8] as string;
        }
        // Reports what the real modal does with a query running: started on open, ended on close.
        open(): void {
            FakeSearchModal.opened.push(this);
            this.onSearchActivity(true);
            this.onQueryInFlight(true);
        }
        close(): void {
            this.isClosed = true;
            this.onSearchActivity(false);
            this.onQueryInFlight(false);
        }
        focusQuery(): void { this.focusCount++; }
    }
    return { FakeSearchModal };
});
vi.mock('./search-modal', async importOriginal => ({
    ...(await importOriginal<typeof import('./search-modal')>()),
    SeekerSearchModal: FakeSearchModal,
}));

interface PluginInternals {
    embedder: unknown;
    logger: unknown;
    searchActiveTimestamp: number | null;
    queryInFlightCount: number;
    openSearchModal(initialQuery?: string): void;
}

const FILTER_QUERY = 'opened-after:7d ';

function makePlugin(): PluginInternals {
    const plugin = new SeekerPlugin({} as never, { id: 'seeker', name: 'Seeker' } as never) as unknown as PluginInternals;
    plugin.embedder = { loaded: false };
    plugin.logger = { appendError: async () => {} };
    return plugin;
}

const openWindows = () => FakeSearchModal.opened.filter(m => !m.isClosed);

describe('GIVEN an open search window', () => {
    let plugin: PluginInternals;

    beforeEach(() => {
        FakeSearchModal.opened = [];
        plugin = makePlugin();
        plugin.openSearchModal();
    });

    it('WHEN search is asked for without a query THEN the same window is focused', () => {
        plugin.openSearchModal();
        expect(FakeSearchModal.opened.map(m => m.focusCount)).toEqual([1]);
    });

    it('WHEN search is asked for with a query THEN only a window with that query is open', () => {
        plugin.openSearchModal(FILTER_QUERY);
        expect(openWindows().map(m => m.initialQuery)).toEqual([FILTER_QUERY]);
    });

    it('WHEN it is replaced THEN the plugin still sees one active search with one running query', () => {
        plugin.openSearchModal(FILTER_QUERY);
        expect({ active: plugin.searchActiveTimestamp !== null, running: plugin.queryInFlightCount })
            .toEqual({ active: true, running: 1 });
    });

    it('WHEN it was closed and search is asked for THEN a new window opens', () => {
        FakeSearchModal.opened[0].close();
        plugin.openSearchModal();
        expect(openWindows()).toHaveLength(1);
    });
});
