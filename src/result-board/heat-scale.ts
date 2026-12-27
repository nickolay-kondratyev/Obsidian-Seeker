import { RgbColor } from './rgb-color';

/** Which color a tile gets for the time since the last touch. It fades from hot to cold between the two times. */
export interface HeatScale {
    /** `#rrggbb` */
    readonly hotColor: string;
    /** A note touched at most this long ago is fully hot. */
    readonly hotUpToMinutes: number;
    /** `#rrggbb` */
    readonly coldColor: string;
    /** A note touched at least this long ago is fully cold. Always more than `hotUpToMinutes`. */
    readonly coldFromMinutes: number;
}

/** The defaults of Ticket Explorer's CTH board: both boards read the same. */
export const DEFAULT_HEAT_SCALE: HeatScale = {
    hotColor: '#22884a',
    hotUpToMinutes: 20,
    coldColor: '#1a3a7a',
    coldFromMinutes: 60,
};

/** Null when the times make a scale, else what to change, in plain words. */
export function heatTimesError(hotUpToMinutes: number, coldFromMinutes: number): string | null {
    if (![hotUpToMinutes, coldFromMinutes].every((minutes) => Number.isFinite(minutes) && minutes >= 0)) {
        return 'Not saved: enter both times as a number of minutes, 0 or more.';
    }
    return coldFromMinutes > hotUpToMinutes ? null : 'Not saved: the cold time must be longer than the hot time.';
}

/** Repairs data.json: a broken color gets its default; broken times get both defaults, as they only make sense together. */
export function heatScaleFromPersisted(raw: unknown): HeatScale {
    const { hotColor, hotUpToMinutes, coldColor, coldFromMinutes } = (raw ?? {}) as Partial<Record<keyof HeatScale, unknown>>;
    const timesOk = typeof hotUpToMinutes === 'number' && typeof coldFromMinutes === 'number'
        && heatTimesError(hotUpToMinutes, coldFromMinutes) === null;
    return {
        hotColor: RgbColor.isHex(hotColor) ? hotColor : DEFAULT_HEAT_SCALE.hotColor,
        coldColor: RgbColor.isHex(coldColor) ? coldColor : DEFAULT_HEAT_SCALE.coldColor,
        hotUpToMinutes: timesOk ? hotUpToMinutes : DEFAULT_HEAT_SCALE.hotUpToMinutes,
        coldFromMinutes: timesOk ? coldFromMinutes : DEFAULT_HEAT_SCALE.coldFromMinutes,
    };
}
