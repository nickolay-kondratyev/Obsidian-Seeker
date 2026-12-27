/** Channel range of an sRGB color. */
const CHANNEL_MAX = 255;
const HEX_COLOR = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i;
const HEX_RADIX = 16;
/** WCAG 2.x relative luminance: sRGB transfer function and channel weights. */
const LINEAR_THRESHOLD = 0.04045;
const LINEAR_LOW_DIVISOR = 12.92;
const LINEAR_OFFSET = 0.055;
const LINEAR_SCALE = 1.055;
const LINEAR_GAMMA = 2.4;
const RED_WEIGHT = 0.2126;
const GREEN_WEIGHT = 0.7152;
const BLUE_WEIGHT = 0.0722;
/** WCAG contrast-ratio flare term. */
const CONTRAST_FLARE = 0.05;

/** An opaque sRGB color, channels 0-255. Immutable. WHY own code: a d3 dependency for a lerp and a hex format is not worth its weight. */
export class RgbColor {
    private constructor(
        readonly red: number,
        readonly green: number,
        readonly blue: number,
    ) {}

    static isHex(value: unknown): value is string {
        return typeof value === 'string' && HEX_COLOR.test(value);
    }

    /** Parses `#rrggbb`. Throws on anything else: check outside data with {@link isHex} first. */
    static fromHex(hex: string): RgbColor {
        const match = HEX_COLOR.exec(hex);
        if (match === null) {
            throw new Error(`Not a #rrggbb color: ${hex}`);
        }
        return new RgbColor(
            Number.parseInt(match[1] ?? '', HEX_RADIX),
            Number.parseInt(match[2] ?? '', HEX_RADIX),
            Number.parseInt(match[3] ?? '', HEX_RADIX),
        );
    }

    /** The color `fraction` of the way from this color to `other` (linear in RGB), rounded to whole channels. */
    mixTowards(other: RgbColor, fraction: number): RgbColor {
        const lerp = (from: number, to: number): number => Math.round(from + (to - from) * fraction);
        return new RgbColor(lerp(this.red, other.red), lerp(this.green, other.green), lerp(this.blue, other.blue));
    }

    /** Always lower-case `#rrggbb`. */
    toHex(): string {
        return `#${[this.red, this.green, this.blue].map((channel) => channel.toString(HEX_RADIX).padStart(2, '0')).join('')}`;
    }

    /** WCAG 2.x relative luminance, 0 (black) to 1 (white). */
    relativeLuminance(): number {
        const linear = (channel: number): number => {
            const value = channel / CHANNEL_MAX;
            return value <= LINEAR_THRESHOLD
                ? value / LINEAR_LOW_DIVISOR
                : ((value + LINEAR_OFFSET) / LINEAR_SCALE) ** LINEAR_GAMMA;
        };
        return RED_WEIGHT * linear(this.red) + GREEN_WEIGHT * linear(this.green) + BLUE_WEIGHT * linear(this.blue);
    }

    /** WCAG 2.x contrast ratio, 1 (same) to 21 (black on white). */
    contrastWith(other: RgbColor): number {
        const [lighter, darker] = [this.relativeLuminance(), other.relativeLuminance()].sort((a, b) => b - a);
        return ((lighter ?? 0) + CONTRAST_FLARE) / ((darker ?? 0) + CONTRAST_FLARE);
    }
}
