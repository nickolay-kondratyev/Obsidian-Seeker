// ISO 8601 timestamps with a UTC offset, as shown on search result rows
// (file Modified / Created). Pure formatter tested with explicit offsets;
// the local-zone wrapper tested by round-trip (valid in any test TZ).

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { formatIsoWithOffset, formatLocalIsoWithOffset } from './local-iso-time';

// GIVEN a fixed instant: 2026-12-15T08:41:03.789Z
const WINTER_MS = Date.UTC(2026, 11, 15, 8, 41, 3, 789);
// GIVEN a summer instant: 2026-07-01T22:30:00Z
const SUMMER_MS = Date.UTC(2026, 6, 1, 22, 30, 0);

describe('formatIsoWithOffset', () => {
    it('GIVEN a positive offset THEN shows local wall time with +HH:MM', () => {
        expect(formatIsoWithOffset(WINTER_MS, 60)).toBe('2026-12-15T09:41:03+01:00');
    });

    it('GIVEN a negative offset THEN shows local wall time with -HH:MM', () => {
        expect(formatIsoWithOffset(WINTER_MS, -8 * 60)).toBe('2026-12-15T00:41:03-08:00');
    });

    it('GIVEN a zero offset THEN shows +00:00 (not Z)', () => {
        expect(formatIsoWithOffset(WINTER_MS, 0)).toBe('2026-12-15T08:41:03+00:00');
    });

    it('GIVEN a half-hour positive offset (India) THEN minutes carry into the offset', () => {
        expect(formatIsoWithOffset(WINTER_MS, 5 * 60 + 30)).toBe('2026-12-15T14:11:03+05:30');
    });

    it('GIVEN a half-hour negative offset (Newfoundland) THEN shows -03:30', () => {
        expect(formatIsoWithOffset(WINTER_MS, -(3 * 60 + 30))).toBe('2026-12-15T05:11:03-03:30');
    });

    it('GIVEN an offset that crosses midnight forward THEN the local date rolls to the next day', () => {
        expect(formatIsoWithOffset(SUMMER_MS, 2 * 60)).toBe('2026-07-02T00:30:00+02:00');
    });

    it('GIVEN an offset that crosses midnight backward THEN the local date rolls to the previous day', () => {
        expect(formatIsoWithOffset(Date.UTC(2026, 0, 1, 2, 0, 0), -5 * 60)).toBe('2025-12-31T21:00:00-05:00');
    });

    it('GIVEN a fractional-minute offset (historic local mean time) THEN rounds to whole minutes', () => {
        expect(formatIsoWithOffset(WINTER_MS, 19 + 32 / 60)).toBe('2026-12-15T09:01:03+00:20');
    });

    it('GIVEN sub-second precision THEN truncates to whole seconds (never rounds up)', () => {
        expect(formatIsoWithOffset(Date.UTC(2026, 0, 1, 0, 0, 59, 999), 0)).toBe('2026-01-01T00:00:59+00:00');
    });
});

describe('formatLocalIsoWithOffset', () => {
    // Pin a DST zone so "offset of THIS instant, not now" is actually tested
    // (under UTC every offset is +00:00). vitest's forks pool runs a file's
    // tests in one process sequentially; restored after.
    let savedTz: string | undefined;
    beforeAll(() => { savedTz = process.env.TZ; process.env.TZ = 'America/New_York'; });
    afterAll(() => {
        if (savedTz === undefined) delete process.env.TZ; else process.env.TZ = savedTz;
    });

    it('GIVEN a winter instant in New York THEN shows EST (-05:00)', () => {
        expect(formatLocalIsoWithOffset(WINTER_MS)).toBe('2026-12-15T03:41:03-05:00');
    });

    it('GIVEN a summer instant in New York THEN shows EDT (-04:00)', () => {
        expect(formatLocalIsoWithOffset(SUMMER_MS)).toBe('2026-07-01T18:30:00-04:00');
    });

    it('GIVEN a winter instant THEN the output parses back to the same second', () => {
        const out = formatLocalIsoWithOffset(WINTER_MS);
        expect(Date.parse(out)).toBe(WINTER_MS - 789);
    });

    // In a DST zone the summer offset differs from the winter one; a formatter
    // that used "now"'s offset would fail this round-trip for one of the two.
    it('GIVEN a summer (DST) instant THEN the output parses back to the same instant', () => {
        const out = formatLocalIsoWithOffset(SUMMER_MS);
        expect(Date.parse(out)).toBe(SUMMER_MS);
    });

    it('GIVEN any instant THEN uses the local zone offset of that instant', () => {
        const expectedOffsetMin = -new Date(SUMMER_MS).getTimezoneOffset();
        expect(formatLocalIsoWithOffset(SUMMER_MS)).toBe(formatIsoWithOffset(SUMMER_MS, expectedOffsetMin));
    });
});
