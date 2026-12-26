import { RgbColor } from './rgb-color';

const MINUTE_MS = 60_000;
/** The scale and colors are the defaults of Ticket Explorer's CTH board: both boards read the same. */
export const HOT_UP_TO_MS = 20 * MINUTE_MS;
export const COLD_FROM_MS = 60 * MINUTE_MS;
export const HOT_COLOR = '#22884a';
export const COLD_COLOR = '#1a3a7a';
const DARK_TEXT = '#000000';
const LIGHT_TEXT = '#ffffff';

const HOT = RgbColor.fromHex(HOT_COLOR);
const COLD = RgbColor.fromHex(COLD_COLOR);
const DARK = RgbColor.fromHex(DARK_TEXT);
const LIGHT = RgbColor.fromHex(LIGHT_TEXT);

/** The one owner of how the time of the last touch maps to a tile color. All colors are `#rrggbb`. */
export class HeatColorRule {
    /** Hot to cold, linear in RGB. A future time counts as hot, an unknown one as cold. */
    static backgroundOf(touchedMs: number | undefined, nowMs: number): string {
        if (touchedMs === undefined) return COLD_COLOR;
        const coldShare = (nowMs - touchedMs - HOT_UP_TO_MS) / (COLD_FROM_MS - HOT_UP_TO_MS);
        return HOT.mixTowards(COLD, Math.min(1, Math.max(0, coldShare))).toHex();
    }

    /** Black or white, whichever has the higher contrast on `background`. */
    static textFor(background: string): string {
        const color = RgbColor.fromHex(background);
        return color.contrastWith(DARK) >= color.contrastWith(LIGHT) ? DARK_TEXT : LIGHT_TEXT;
    }
}
