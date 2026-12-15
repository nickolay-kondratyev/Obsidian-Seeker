// Relative "time ago" text shown on search result rows (file Modified / Created).
// One test per tier boundary; all inputs are explicit (thenMs, nowMs).

import { describe, it, expect } from 'vitest';
import { formatTimeAgo } from './relative-time';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// GIVEN a fixed "now"
const NOW = Date.UTC(2026, 11, 15, 12, 0, 0);
const ago = (ms: number): string => formatTimeAgo(NOW - ms, NOW);

describe('formatTimeAgo', () => {
    describe('just now tier', () => {
        it('GIVEN the same instant THEN shows just now', () => {
            expect(ago(0)).toBe('just now');
        });

        it('GIVEN 59.999s ago THEN shows just now', () => {
            expect(ago(MINUTE - 1)).toBe('just now');
        });

        it('GIVEN a future time (clock skew) THEN shows just now', () => {
            expect(ago(-5 * DAY)).toBe('just now');
        });
    });

    describe('minutes tier', () => {
        it('GIVEN exactly 1 minute ago THEN shows 1m ago', () => {
            expect(ago(MINUTE)).toBe('1m ago');
        });

        it('GIVEN 33m 59s ago THEN floors to 33m ago', () => {
            expect(ago(33 * MINUTE + 59 * SECOND)).toBe('33m ago');
        });

        it('GIVEN 1ms under 1 hour THEN shows 59m ago', () => {
            expect(ago(HOUR - 1)).toBe('59m ago');
        });
    });

    describe('hours tier', () => {
        it('GIVEN exactly 1 hour ago THEN shows 1:00h ago', () => {
            expect(ago(HOUR)).toBe('1:00h ago');
        });

        it('GIVEN 1h 5m ago THEN zero-pads minutes to 1:05h ago', () => {
            expect(ago(HOUR + 5 * MINUTE)).toBe('1:05h ago');
        });

        it('GIVEN 2h 33m 59s ago THEN floors to 2:33h ago', () => {
            expect(ago(2 * HOUR + 33 * MINUTE + 59 * SECOND)).toBe('2:33h ago');
        });

        it('GIVEN 1ms under 1 day THEN shows 23:59h ago', () => {
            expect(ago(DAY - 1)).toBe('23:59h ago');
        });
    });

    describe('days and hours tier', () => {
        it('GIVEN exactly 1 day ago THEN shows 1 day ago (zero hours dropped)', () => {
            expect(ago(DAY)).toBe('1 day ago');
        });

        it('GIVEN 1 day 22h 59m ago THEN shows 1 day 22h ago (no minutes)', () => {
            expect(ago(DAY + 22 * HOUR + 59 * MINUTE)).toBe('1 day 22h ago');
        });

        it('GIVEN 5 days 3h ago THEN pluralizes to 5 days 3h ago', () => {
            expect(ago(5 * DAY + 3 * HOUR)).toBe('5 days 3h ago');
        });

        it('GIVEN 2 days 59m ago THEN drops the zero hours to 2 days ago', () => {
            expect(ago(2 * DAY + 59 * MINUTE)).toBe('2 days ago');
        });

        it('GIVEN 1ms under 30 days THEN shows 29 days 23h ago', () => {
            expect(ago(30 * DAY - 1)).toBe('29 days 23h ago');
        });
    });

    describe('days only tier', () => {
        it('GIVEN exactly 30 days ago THEN shows 30 days ago', () => {
            expect(ago(30 * DAY)).toBe('30 days ago');
        });

        it('GIVEN 45 days 23h ago THEN shows whole days only: 45 days ago', () => {
            expect(ago(45 * DAY + 23 * HOUR)).toBe('45 days ago');
        });
    });
});
