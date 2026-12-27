import { DEFAULT_HEAT_SCALE, heatTimesError, type HeatScale } from './heat-scale';

export type HeatEnd = 'hot' | 'cold';

/**
 * The edits of the "Tile colors" settings. Colors save at once. The two times save together, once they are valid:
 * to move both past each other, the user has to pass through a pair that makes no scale.
 */
export class HeatScaleEditor {
    private readonly minutesText: Record<HeatEnd, string>;

    constructor(private readonly scale: { current(): HeatScale; save(scale: HeatScale): void }) {
        const { hotUpToMinutes, coldFromMinutes } = scale.current();
        this.minutesText = { hot: String(hotUpToMinutes), cold: String(coldFromMinutes) };
    }

    colorOf(end: HeatEnd): string {
        const { hotColor, coldColor } = this.scale.current();
        return end === 'hot' ? hotColor : coldColor;
    }

    /** As typed, so it can be invalid. */
    minutesTextOf(end: HeatEnd): string {
        return this.minutesText[end];
    }

    /** Null when the typed times are saved. */
    timesError(): string | null {
        return heatTimesError(minutesOf(this.minutesText.hot), minutesOf(this.minutesText.cold));
    }

    setColor(end: HeatEnd, color: string): void {
        this.scale.save({ ...this.scale.current(), ...(end === 'hot' ? { hotColor: color } : { coldColor: color }) });
    }

    setMinutesText(end: HeatEnd, text: string): void {
        this.minutesText[end] = text;
        if (this.timesError() !== null) return;
        this.scale.save({
            ...this.scale.current(),
            hotUpToMinutes: minutesOf(this.minutesText.hot),
            coldFromMinutes: minutesOf(this.minutesText.cold),
        });
    }

    reset(end: HeatEnd): void {
        const { hotColor, hotUpToMinutes, coldColor, coldFromMinutes } = DEFAULT_HEAT_SCALE;
        this.setColor(end, end === 'hot' ? hotColor : coldColor);
        this.setMinutesText(end, String(end === 'hot' ? hotUpToMinutes : coldFromMinutes));
    }
}

/** NaN for an empty text, which `Number` reads as 0. */
function minutesOf(text: string): number {
    return text.trim() === '' ? Number.NaN : Number(text);
}
