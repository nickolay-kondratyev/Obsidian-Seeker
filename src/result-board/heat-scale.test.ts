import { describe, expect, it } from 'vitest';
import { settingsFromPersisted } from '../types';
import { DEFAULT_HEAT_SCALE, type HeatScale } from './heat-scale';
import { HeatScaleEditor } from './heat-scale-editor';

const CUSTOM: HeatScale = { hotColor: '#ff0000', hotUpToMinutes: 5, coldColor: '#0000ff', coldFromMinutes: 1440 };

describe('GIVEN the tile colors in data.json', () => {
    const loaded = (raw: unknown) => settingsFromPersisted({ resultBoardHeatScale: raw as HeatScale }).resultBoardHeatScale;

    it('WHEN there are none THEN the defaults apply', () => {
        expect(loaded(undefined)).toEqual(DEFAULT_HEAT_SCALE);
    });
    it('WHEN they are valid THEN they are kept', () => {
        expect(loaded(CUSTOM)).toEqual(CUSTOM);
    });
    it('WHEN a color is broken THEN only that color gets its default', () => {
        expect(loaded({ ...CUSTOM, coldColor: 'blue' })).toEqual({ ...CUSTOM, coldColor: DEFAULT_HEAT_SCALE.coldColor });
    });
    it('WHEN cold does not come after hot THEN both times get their defaults', () => {
        expect(loaded({ ...CUSTOM, coldFromMinutes: 5 })).toEqual({ ...CUSTOM, hotUpToMinutes: 20, coldFromMinutes: 60 });
    });
});

describe('GIVEN the tile color settings with the defaults', () => {
    function makeEditor(start: HeatScale = DEFAULT_HEAT_SCALE) {
        const store = { scale: start };
        const editor = new HeatScaleEditor({ current: () => store.scale, save: (scale) => { store.scale = scale; } });
        return { editor, store };
    }

    it.each(['', '-1', 'abc', '60'])('WHEN the hot time becomes "%s" THEN it is refused with an error', (text) => {
        const { editor, store } = makeEditor();
        editor.setMinutesText('hot', text);
        expect([store.scale, editor.timesError()]).toEqual([DEFAULT_HEAT_SCALE, expect.stringContaining('Not saved')]);
    });
    it('WHEN hot passes the old cold time and cold follows THEN both are saved', () => {
        const { editor, store } = makeEditor();
        editor.setMinutesText('hot', '120');
        editor.setMinutesText('cold', '240');
        expect(store.scale).toEqual({ ...DEFAULT_HEAT_SCALE, hotUpToMinutes: 120, coldFromMinutes: 240 });
    });
    it('WHEN a color changes while a time is invalid THEN only the color is saved', () => {
        const { editor, store } = makeEditor();
        editor.setMinutesText('cold', '');
        editor.setColor('cold', '#0000ff');
        expect(store.scale).toEqual({ ...DEFAULT_HEAT_SCALE, coldColor: '#0000ff' });
    });
    it('WHEN one end is reset THEN the other end keeps its values', () => {
        const { editor, store } = makeEditor(CUSTOM);
        editor.reset('cold');
        expect(store.scale).toEqual({ ...DEFAULT_HEAT_SCALE, hotColor: '#ff0000', hotUpToMinutes: 5 });
    });
});
