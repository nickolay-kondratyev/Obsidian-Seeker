import type { HeatScale } from './heat-scale';
import { RgbColor } from './rgb-color';

const MINUTE_MS = 60_000;
const DARK_TEXT = '#000000';
const LIGHT_TEXT = '#ffffff';

const DARK = RgbColor.fromHex(DARK_TEXT);
const LIGHT = RgbColor.fromHex(LIGHT_TEXT);

/** The one owner of how the time of the last touch maps to a tile color. All colors are `#rrggbb`. */
export class HeatColorRule {
    /** Hot to cold, linear in RGB. A future time counts as hot, an unknown one as cold. */
    static backgroundOf(touchedMs: number | undefined, nowMs: number, scale: HeatScale): string {
        if (touchedMs === undefined) return scale.coldColor;
        const ageMinutes = (nowMs - touchedMs) / MINUTE_MS;
        const coldShare = (ageMinutes - scale.hotUpToMinutes) / (scale.coldFromMinutes - scale.hotUpToMinutes);
        return RgbColor.fromHex(scale.hotColor).mixTowards(RgbColor.fromHex(scale.coldColor), Math.min(1, Math.max(0, coldShare))).toHex();
    }

    /** Black or white, whichever has the higher contrast on `background`. */
    static textFor(background: string): string {
        const color = RgbColor.fromHex(background);
        return color.contrastWith(DARK) >= color.contrastWith(LIGHT) ? DARK_TEXT : LIGHT_TEXT;
    }
}
