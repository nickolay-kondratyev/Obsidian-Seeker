// Short "time ago" text (`2:33h ago`, `5 days 3h ago`). Pure and Obsidian-free.
// Used by the search modal's result rows for a file's Modified / Created times;
// the precise value lives in the row's ISO 8601 tooltip (local-iso-time.ts).
//
// Every unit is floored, never rounded, so the text never claims MORE time
// passed than really did. Precision coarsens with age: minutes stop at one
// day, hours stop at RECENT_DAYS_LIMIT (hours on an old note are noise).

const MS_PER_MINUTE = 60 * 1000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;
const MS_PER_DAY = 24 * MS_PER_HOUR;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
// From this many days on, the text shows whole days only (`45 days ago`).
const RECENT_DAYS_LIMIT = 30;

function daysText(days: number): string {
    return days === 1 ? '1 day' : `${days} days`;
}

// `thenMs` / `nowMs` are epoch milliseconds. A future `thenMs` (clock skew
// between synced devices) reads `just now`, never a negative age.
export function formatTimeAgo(thenMs: number, nowMs: number): string {
    const ageMs = nowMs - thenMs;
    if (ageMs < MS_PER_MINUTE) return 'just now';
    if (ageMs < MS_PER_HOUR) return `${Math.floor(ageMs / MS_PER_MINUTE)}m ago`;
    if (ageMs < MS_PER_DAY) {
        const hours = Math.floor(ageMs / MS_PER_HOUR);
        const minutes = Math.floor(ageMs / MS_PER_MINUTE) % MINUTES_PER_HOUR;
        return `${hours}:${String(minutes).padStart(2, '0')}h ago`;
    }
    const days = Math.floor(ageMs / MS_PER_DAY);
    if (days >= RECENT_DAYS_LIMIT) return `${daysText(days)} ago`;
    const hours = Math.floor(ageMs / MS_PER_HOUR) % HOURS_PER_DAY;
    return hours === 0 ? `${daysText(days)} ago` : `${daysText(days)} ${hours}h ago`;
}
