import { describe, expect, it } from 'vitest';
import { RgbColor } from './rgb-color';

describe('GIVEN an RGB color', () => {
    it('THEN it round-trips through hex in lower case', () => {
        expect(RgbColor.fromHex('#1DB954').toHex()).toBe('#1db954');
    });

    it('THEN a malformed hex is rejected', () => {
        expect(() => RgbColor.fromHex('red')).toThrow('Not a #rrggbb color: red');
    });

    it('THEN mixing half way gives the rounded per-channel midpoint', () => {
        expect(RgbColor.fromHex('#000000').mixTowards(RgbColor.fromHex('#ffffff'), 0.5).toHex()).toBe('#808080');
    });

    it('THEN black on white has the maximum contrast ratio of 21', () => {
        expect(RgbColor.fromHex('#000000').contrastWith(RgbColor.fromHex('#ffffff'))).toBeCloseTo(21);
    });

    it('THEN a color has contrast ratio 1 with itself', () => {
        expect(RgbColor.fromHex('#1a3a7a').contrastWith(RgbColor.fromHex('#1a3a7a'))).toBe(1);
    });
});
