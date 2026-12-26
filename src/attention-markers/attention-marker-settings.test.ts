import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createSeekerApi } from '../seeker-api';
import type { AttentionMarker } from './attention-marker';
import { AttentionMarkerSettings } from './attention-marker-settings';

const WAIT: AttentionMarker = { shape: 'square', tags: ['wait'], color: '#0000ff' };
const DECISION: AttentionMarker = { shape: 'diamond', tags: ['decision'], color: '#e9973f' };

describe('GIVEN the shape rules of the plugin settings', () => {
    let settings: { attentionMarkers: AttentionMarker[] };
    let save: ReturnType<typeof vi.fn<() => Promise<void>>>;
    let markers: AttentionMarkerSettings;
    let logError: ReturnType<typeof vi.fn<(error: unknown) => void>>;
    let listener: ReturnType<typeof vi.fn<() => void>>;
    beforeEach(() => {
        settings = { attentionMarkers: [WAIT] };
        save = vi.fn(async () => undefined);
        logError = vi.fn();
        markers = new AttentionMarkerSettings(settings, save, logError);
        listener = vi.fn();
    });

    describe('WHEN they change', () => {
        it('THEN they are in the settings when these are saved', async () => {
            save.mockImplementation(async () => expect(settings.attentionMarkers).toEqual([DECISION]));
            await markers.change([DECISION]);
            expect(save).toHaveBeenCalledOnce();
        });

        it('THEN a listener that asks gets the new rules', async () => {
            let seen: readonly AttentionMarker[] = [];
            markers.onChange(() => { seen = markers.current(); });
            await markers.change([DECISION]);
            expect(seen).toEqual([DECISION]);
        });

        it('THEN an unsubscribed listener is not called, and unsubscribing twice is safe', async () => {
            const other = vi.fn();
            const unsubscribe = markers.onChange(listener);
            markers.onChange(other);
            unsubscribe();
            unsubscribe();
            await markers.change([DECISION]);
            expect([listener.mock.calls.length, other.mock.calls.length]).toEqual([0, 1]);
        });

        describe('AND a listener throws', () => {
            const bug = new Error('consumer bug');
            beforeEach(async () => {
                markers.onChange(() => { throw bug; });
                markers.onChange(listener);
                await markers.change([DECISION]);
            });

            it('THEN the next listener is still called', () => {
                expect(listener).toHaveBeenCalledOnce();
            });

            it('THEN the error is logged', () => {
                expect(logError).toHaveBeenCalledWith(bug);
            });
        });
    });

    it('THEN a reset of the settings object notifies', () => {
        markers.onChange(listener);
        settings.attentionMarkers = [DECISION];
        markers.notifyReset();
        expect(listener).toHaveBeenCalledOnce();
    });

    it('THEN dispose notifies once, and nothing after it', async () => {
        markers.onChange(listener);
        markers.dispose();
        await markers.change([DECISION]);
        expect(listener).toHaveBeenCalledOnce();
    });

    describe('WHEN another plugin reads them through the api', () => {
        it('THEN it gets the current rules', async () => {
            const api = createSeekerApi(markers);
            await markers.change([DECISION, WAIT]);
            expect(api.getAttentionMarkersV1()).toEqual([DECISION, WAIT]);
        });

        it('THEN changing what it got changes nothing in Seeker', () => {
            const got = createSeekerApi(markers).getAttentionMarkersV1();
            (got[0].tags as string[]).push('hacked');
            got.pop();
            expect(settings.attentionMarkers).toEqual([WAIT]);
        });

        it('THEN it hears about a change until it unsubscribes', async () => {
            const unsubscribe = createSeekerApi(markers).onChangeV1(listener);
            await markers.change([DECISION]);
            unsubscribe();
            await markers.change([]);
            expect(listener).toHaveBeenCalledOnce();
        });
    });
});
