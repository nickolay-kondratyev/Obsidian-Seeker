import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { MAX_VISITS_WAIT_MS, NewestLastOpened, VisitHistory, VISIT_HISTORY_PLUGIN_ID, type PluginRegistry } from './visit-history';
import type { LastOpenedLookup } from './open-history';

const CURRENT = '1.0.52';
const NOTE = 'note.md';
type Visits = Array<{ path: string; lastVisitMs: number }>;

// Obsidian's plugin registry with Visit History in the state a test needs.
class FakePlugins implements PluginRegistry {
    manifests: PluginRegistry['manifests'] = {};
    enabledPlugins = new Set<string>();
    private plugin: { api?: unknown } | null = null;

    install(version = CURRENT): this { this.manifests[VISIT_HISTORY_PLUGIN_ID] = { version }; return this; }
    enable(): this { this.enabledPlugins.add(VISIT_HISTORY_PLUGIN_ID); return this; }
    disable(): void { this.enabledPlugins.clear(); this.plugin = null; }
    run(api?: unknown): this { this.enable(); this.plugin = { api }; return this; }
    getPlugin(id: string): unknown { return id === VISIT_HISTORY_PLUGIN_ID ? this.plugin : null; }
}

const listing = (visits: Visits) => ({ getVisitedFilesV1: vi.fn(async () => visits) });

function visitHistory(plugins: FakePlugins | undefined) {
    const onError = vi.fn();
    return { history: new VisitHistory({ plugins: () => plugins, onError }), onError };
}

describe('VisitHistory state', () => {
    it.each([
        ['the plugin is not installed', new FakePlugins(), 'not-installed'],
        ['it is installed and turned off', new FakePlugins().install(), 'disabled'],
        ['it is enabled and not loaded yet', new FakePlugins().install().enable(), 'starting'],
        ['it is loaded and its api is not set yet', new FakePlugins().install().run(), 'starting'],
        ['it is from before the api existed', new FakePlugins().install('1.0.9').run(), 'outdated'],
        ['its api cannot list visited files', new FakePlugins().install('1.0.40').run({}), 'outdated'],
        ['its api can list visited files and was not asked yet', new FakePlugins().install().run(listing([])), 'starting'],
    ])('WHEN %s THEN the state is right', (_name, plugins, expected) => {
        expect(visitHistory(plugins).history.state()).toBe(expected);
    });

    it('WHEN its api answered THEN it is ready', async () => {
        const { history } = visitHistory(new FakePlugins().install().run(listing([])));
        await history.refresh();
        expect(history.state()).toBe('ready');
    });

    it('WHEN Obsidian has no plugin registry THEN it counts as not installed', () => {
        expect(visitHistory(undefined).history.state()).toBe('not-installed');
    });
});

describe('VisitHistory refresh', () => {
    it('WHEN the api answers THEN the visit times can be read', async () => {
        const { history } = visitHistory(new FakePlugins().install().run(listing([{ path: NOTE, lastVisitMs: 5 }])));
        await history.refresh();
        expect(history.lastOpenedMs(NOTE)).toBe(5);
    });

    it.each([
        ['rejects', async () => { throw new Error('boom'); }],
        ['throws at once', () => { throw new Error('boom'); }],
        ['answers with something that is not a list', async () => ({ files: [] })],
    ])('WHEN the call %s THEN the state is failed and the error is reported', async (_name, getVisitedFilesV1) => {
        const { history, onError } = visitHistory(new FakePlugins().install().run({ getVisitedFilesV1 }));
        await history.refresh();
        expect([history.state(), onError.mock.calls.length]).toEqual(['failed', 1]);
    });

    it('WHEN a call fails after a good one THEN the old visits are gone, and the next good call recovers', async () => {
        const api = listing([{ path: NOTE, lastVisitMs: 5 }]);
        const { history } = visitHistory(new FakePlugins().install().run(api));
        await history.refresh();
        api.getVisitedFilesV1.mockRejectedValueOnce(new Error('boom'));
        await history.refresh();
        const afterFailure = history.lastOpenedMs(NOTE);
        await history.refresh();
        expect([afterFailure, history.lastOpenedMs(NOTE), history.state()]).toEqual([undefined, 5, 'ready']);
    });

    it('WHEN the plugin was turned off THEN its visits no longer count', async () => {
        const plugins = new FakePlugins().install().run(listing([{ path: NOTE, lastVisitMs: 5 }]));
        const { history } = visitHistory(plugins);
        await history.refresh();
        plugins.disable();
        await history.refresh();
        expect(history.lastOpenedMs(NOTE)).toBeUndefined();
    });

    it('WHEN two refreshes overlap THEN the vault is read once', async () => {
        const api = listing([]);
        const { history } = visitHistory(new FakePlugins().install().run(api));
        await Promise.all([history.refresh(), history.refresh()]);
        expect(api.getVisitedFilesV1).toHaveBeenCalledTimes(1);
    });

    it('WHEN the plugin is reloaded during a call THEN the new one is asked', async () => {
        const plugins = new FakePlugins().install();
        const reloaded = listing([{ path: NOTE, lastVisitMs: 9 }]);
        plugins.run({ getVisitedFilesV1: async () => { plugins.run(reloaded); return [{ path: NOTE, lastVisitMs: 5 }]; } });
        const { history } = visitHistory(plugins);
        await history.refresh();
        expect(history.lastOpenedMs(NOTE)).toBe(9);
    });

    it('WHEN a refresh ends THEN the listeners run, until they unsubscribe', async () => {
        const { history } = visitHistory(new FakePlugins());
        const listener = vi.fn();
        const unsubscribe = history.onRefreshed(listener);
        await history.refresh();
        unsubscribe();
        await history.refresh();
        expect(listener).toHaveBeenCalledTimes(1);
    });
});

describe('GIVEN an api that answers late', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    // Answers at once with `first` when given; every later call waits for answer() or fail().
    function lateApi(first?: Visits) {
        let settle: { resolve: (visits: Visits) => void; reject: (e: Error) => void } | null = null;
        const getVisitedFilesV1 = vi.fn(() => new Promise<Visits>((resolve, reject) => { settle = { resolve, reject }; }));
        if (first) getVisitedFilesV1.mockResolvedValueOnce(first);
        const { history } = visitHistory(new FakePlugins().install().run({ getVisitedFilesV1 }));
        return {
            history, getVisitedFilesV1,
            answer: async (visits: Visits) => { settle!.resolve(visits); await vi.advanceTimersByTimeAsync(0); },
            fail: async () => { settle!.reject(new Error('boom')); await vi.advanceTimersByTimeAsync(0); },
        };
    }
    const refreshPastTheLimit = async (history: VisitHistory): Promise<void> => {
        const refreshed = history.refresh();
        await vi.advanceTimersByTimeAsync(MAX_VISITS_WAIT_MS);
        await refreshed;
    };

    it('WHEN the time limit passes THEN refresh ends, not ready, with the visits of the last answer', async () => {
        const { history } = lateApi([{ path: NOTE, lastVisitMs: 5 }]);
        await history.refresh();
        await refreshPastTheLimit(history);
        expect([history.state(), history.isBehind(), history.lastOpenedMs(NOTE)]).toEqual(['slow', true, 5]);
    });

    it('WHEN it is refreshed again THEN it neither waits nor calls a second time', async () => {
        const { history, getVisitedFilesV1 } = lateApi();
        await refreshPastTheLimit(history);
        await history.refresh();
        expect(getVisitedFilesV1).toHaveBeenCalledTimes(1);
    });

    it('WHEN the answer arrives after the limit THEN it counts and the listeners run', async () => {
        const { history, answer } = lateApi();
        await refreshPastTheLimit(history);
        const listener = vi.fn();
        history.onRefreshed(listener);
        await answer([{ path: NOTE, lastVisitMs: 9 }]);
        expect([history.state(), history.isBehind(), history.lastOpenedMs(NOTE), listener.mock.calls.length]).toEqual(['ready', false, 9, 1]);
    });

    it('WHEN the call fails after the limit THEN the state is failed', async () => {
        const { history, fail } = lateApi();
        await refreshPastTheLimit(history);
        await fail();
        expect([history.state(), history.isBehind()]).toEqual(['failed', true]);
    });
});

describe('NewestLastOpened', () => {
    const source = (times: Record<string, number>): LastOpenedLookup => ({ lastOpenedMs: path => times[path], refresh: async () => {} });

    it('answers the newest time of its sources, and nothing for a file none of them knows', () => {
        const lookup = new NewestLastOpened([source({ a: 1, b: 9 }), source({ a: 2, b: 3, c: 4 })]);
        expect(['a', 'b', 'c', 'd'].map(path => lookup.lastOpenedMs(path))).toEqual([2, 9, 4, undefined]);
    });
});
