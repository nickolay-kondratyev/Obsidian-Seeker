// The public api on the REAL plugin object: when it appears and when it goes.
// The rules behind it are in attention-markers/attention-marker-settings.test.ts.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SeekerPlugin from './main';
import { SEEKER_API_READY_EVENT, type SeekerApi } from './seeker-api';

interface PluginInternals {
    api: SeekerApi | undefined;
    onunload(): void;
    publishApi(): void;
}

describe('GIVEN the plugin after its settings load', () => {
    let trigger: ReturnType<typeof vi.fn>;
    let plugin: PluginInternals;
    beforeEach(() => {
        trigger = vi.fn();
        plugin = new SeekerPlugin({ workspace: { trigger } } as never, { id: 'seeker' } as never) as unknown as PluginInternals;
        plugin.publishApi();
    });

    it('THEN it announces its api with the api as argument', () => {
        expect(trigger).toHaveBeenCalledWith(SEEKER_API_READY_EVENT, plugin.api);
    });

    it('THEN a listener of a stopping plugin finds the api already gone', () => {
        let apiAtCall: unknown = 'not called';
        plugin.api?.onChangeV1(() => { apiAtCall = plugin.api; });
        plugin.onunload();
        expect(apiAtCall).toBeUndefined();
    });
});

describe('GIVEN a plugin that was unloaded while its settings were loading', () => {
    it('THEN it publishes no api', () => {
        const plugin = new SeekerPlugin({ workspace: { trigger: vi.fn() } } as never, { id: 'seeker' } as never) as unknown as PluginInternals;
        plugin.onunload();
        plugin.publishApi();
        expect(plugin.api).toBeUndefined();
    });
});
