// ISO 8601 timestamps with an explicit UTC offset (`2026-12-15T09:41:03+01:00`),
// seconds precision. Pure and Obsidian-free. Used by the search modal's result
// rows for the TOOLTIP (and <time datetime>) of a file's Modified / Created
// times; the visible text is relative-time.ts.
//
// Why not Date.toISOString(): it always projects to UTC (`…Z`), which hides the
// user's wall-clock time. Why not Intl: no built-in format emits ISO 8601 with
// an offset, and offset-name support varies across Obsidian's mobile webviews.

const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60 * MS_PER_SECOND;
const MINUTES_PER_HOUR = 60;

function pad2(n: number): string {
    return String(n).padStart(2, '0');
}

// `offsetMinutesEastOfUtc` is the zone's offset AT this instant (+60 for CET,
// -480 for PST, +330 for IST). Sub-second precision is truncated, never rounded,
// so the shown second never runs ahead of the real time.
export function formatIsoWithOffset(epochMs: number, offsetMinutesEastOfUtc: number): string {
    // Historic local-mean-time zones have fractional-minute offsets (Amsterdam
    // pre-1937: +00:19:32); ISO offsets are whole minutes, so round.
    offsetMinutesEastOfUtc = Math.round(offsetMinutesEastOfUtc);
    const wholeSecondMs = Math.floor(epochMs / MS_PER_SECOND) * MS_PER_SECOND;
    // Shift by the offset, then read UTC fields: they are the local wall time.
    const wall = new Date(wholeSecondMs + offsetMinutesEastOfUtc * MS_PER_MINUTE);
    const date = `${wall.getUTCFullYear()}-${pad2(wall.getUTCMonth() + 1)}-${pad2(wall.getUTCDate())}`;
    const time = `${pad2(wall.getUTCHours())}:${pad2(wall.getUTCMinutes())}:${pad2(wall.getUTCSeconds())}`;
    const sign = offsetMinutesEastOfUtc < 0 ? '-' : '+';
    const abs = Math.abs(offsetMinutesEastOfUtc);
    const offset = `${sign}${pad2(Math.floor(abs / MINUTES_PER_HOUR))}:${pad2(abs % MINUTES_PER_HOUR)}`;
    return `${date}T${time}${offset}`;
}

// Same, in the runtime's local zone. The offset is taken for THIS instant (not
// "now"), so a summer timestamp shows the summer (DST) offset in winter.
export function formatLocalIsoWithOffset(epochMs: number): string {
    // getTimezoneOffset is minutes WEST of UTC (CET → -60); negate to east.
    return formatIsoWithOffset(epochMs, -new Date(epochMs).getTimezoneOffset());
}
