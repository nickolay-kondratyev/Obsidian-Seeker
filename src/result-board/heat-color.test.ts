import { describe, expect, it } from 'vitest';
import { HeatColorRule } from './heat-color';
import { DEFAULT_HEAT_SCALE, type HeatScale } from './heat-scale';
import { RgbColor } from './rgb-color';

const NOW = Date.parse('2026-12-17T12:00:00Z');
const MINUTE_MS = 60_000;
const HOT_COLOR = '#22884a';
const COLD_COLOR = '#1a3a7a';
/** WCAG AA for normal-size text. */
const MIN_TEXT_CONTRAST = 4.5;
const GRADIENT_SAMPLES = 20;

const touchedMinutesAgo = (minutes: number): number => NOW - minutes * MINUTE_MS;

describe('GIVEN the heat color of a note', () => {
    it.each([
        ['just now', touchedMinutesAgo(0), HOT_COLOR],
        ['20 minutes ago', touchedMinutesAgo(20), HOT_COLOR],
        ['60 minutes ago', touchedMinutesAgo(60), COLD_COLOR],
        ['last year', touchedMinutesAgo(500_000), COLD_COLOR],
        ['in the future (clock skew between devices)', touchedMinutesAgo(-30), HOT_COLOR],
        ['at an unknown time', undefined, COLD_COLOR],
    ])('WHEN it was touched %s THEN it gets the end color', (_when, touchedMs, expected) => {
        expect(HeatColorRule.backgroundOf(touchedMs, NOW, DEFAULT_HEAT_SCALE)).toBe(expected);
    });

    it('WHEN it was touched 40 minutes ago THEN it gets the color halfway', () => {
        // Per channel round((a + b) / 2) of #22884a and #1a3a7a.
        expect(HeatColorRule.backgroundOf(touchedMinutesAgo(40), NOW, DEFAULT_HEAT_SCALE)).toBe('#1e6162');
    });

    const CUSTOM: HeatScale = { hotColor: '#ff0000', hotUpToMinutes: 0, coldColor: '#0000ff', coldFromMinutes: 100 };
    it.each([
        [0, '#ff0000'],
        [60, '#660099'],
        [100, '#0000ff'],
    ])('WHEN the user has an own scale THEN %i minutes ago gives %s', (minutes, expected) => {
        expect(HeatColorRule.backgroundOf(touchedMinutesAgo(minutes), NOW, CUSTOM)).toBe(expected);
    });
});

describe('GIVEN the text color choice', () => {
    it('THEN a light background gets dark text', () => {
        expect(HeatColorRule.textFor('#d8d8d8')).toBe('#000000');
    });

    it('THEN a dark background gets light text', () => {
        expect(HeatColorRule.textFor('#1a3a7a')).toBe('#ffffff');
    });

    const backgrounds = Array.from({ length: GRADIENT_SAMPLES + 1 }, (_, sample) =>
        HeatColorRule.backgroundOf(touchedMinutesAgo(20 + (sample / GRADIENT_SAMPLES) * 40), NOW, DEFAULT_HEAT_SCALE));

    it.each(backgrounds)('THEN the text on %s is easy to read (WCAG AA)', (background) => {
        const contrast = RgbColor.fromHex(background).contrastWith(RgbColor.fromHex(HeatColorRule.textFor(background)));
        expect(contrast).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    });
});
