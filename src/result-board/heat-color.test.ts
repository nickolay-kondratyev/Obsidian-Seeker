import { describe, expect, it } from 'vitest';
import { COLD_COLOR, COLD_FROM_MS, HeatColorRule, HOT_COLOR, HOT_UP_TO_MS } from './heat-color';
import { RgbColor } from './rgb-color';

const NOW = Date.parse('2026-12-17T12:00:00Z');
const MINUTE_MS = 60_000;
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
        expect(HeatColorRule.backgroundOf(touchedMs, NOW)).toBe(expected);
    });

    it('WHEN it was touched 40 minutes ago THEN it gets the color halfway', () => {
        // Per channel round((a + b) / 2) of #22884a and #1a3a7a.
        expect(HeatColorRule.backgroundOf(touchedMinutesAgo(40), NOW)).toBe('#1e6162');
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
        HeatColorRule.backgroundOf(NOW - HOT_UP_TO_MS - (sample / GRADIENT_SAMPLES) * (COLD_FROM_MS - HOT_UP_TO_MS), NOW));

    it.each(backgrounds)('THEN the text on %s is easy to read (WCAG AA)', (background) => {
        const contrast = RgbColor.fromHex(background).contrastWith(RgbColor.fromHex(HeatColorRule.textFor(background)));
        expect(contrast).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    });
});
