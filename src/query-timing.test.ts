import { describe, it, expect, beforeEach } from 'vitest';
import { QueryTimer, type QueryTiming } from './query-timing';

let clock: number;
let logged: Array<[string, QueryTiming]>;
let timer: QueryTimer;

beforeEach(() => {
    clock = 0;
    logged = [];
    timer = new QueryTimer((query, timing) => { logged.push([query, { ...timing }]); }, () => clock);
});

describe('GIVEN a typed query', () => {
    beforeEach(() => timer.start('note'));

    it('WHEN instant rows and then the search answer THEN one record has each time', () => {
        clock = 3;
        timer.rowsListed('note', 'instant', 1);
        clock = 100;
        const stop = timer.timeSearch('note');
        clock = 150;
        stop();
        clock = 160;
        timer.completed('note', 5);
        expect(logged).toEqual([['note', {
            completed: true, firstRowsMs: 3, firstRowsSource: 'instant', searchMs: 50, fullResultsMs: 160, resultCount: 5,
        }]]);
    });

    it('WHEN the search is the first to list rows THEN the source is the search', () => {
        clock = 40;
        timer.completed('note', 2);
        expect([logged[0][1].firstRowsMs, logged[0][1].firstRowsSource]).toEqual([40, 'search']);
    });

    it('WHEN the search finds nothing THEN there is no first-rows time', () => {
        timer.completed('note', 0);
        expect([logged[0][1].firstRowsMs, logged[0][1].completed]).toEqual([null, true]);
    });

    it('WHEN a newer query replaces it after rows were listed THEN it is logged as not completed', () => {
        timer.rowsListed('note', 'late', 1);
        timer.start('note two');
        expect(logged.map(([q, t]) => [q, t.completed])).toEqual([['note', false]]);
    });

    it('WHEN it is replaced before rows were listed THEN nothing is logged', () => {
        timer.start('notes');
        expect(logged).toEqual([]);
    });

    it('WHEN only spaces are added THEN the measure goes on from the first keystroke', () => {
        clock = 10;
        timer.start('note ');
        timer.completed('note', 1);
        expect(logged[0][1].fullResultsMs).toBe(10);
    });

    it('WHEN it completed THEN a repeat search and the close log nothing more', () => {
        timer.completed('note', 1);
        timer.completed('note', 1);
        timer.abandon();
        expect(logged).toHaveLength(1);
    });
});
