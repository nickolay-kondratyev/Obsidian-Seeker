// How long one typed query takes, as the user sees it (pure, Obsidian-free). The search
// modal reports the events; one record goes to the sink per query:
//   - when the search completes, or
//   - when a newer query or the close replaces it after it listed rows (completed=false).
// A query replaced before it listed anything is typing, not a query: no record.
// All times are ms from the keystroke that made the query, so they include the debounce
// and the model load; only searchMs is the search call alone.

// 'instant': listed on the keystroke. 'late': instant matches listed after it, ahead of the search.
// 'search': the search result itself was the first thing listed.
export type FirstRowsSource = 'instant' | 'late' | 'search';

export interface QueryTiming {
    completed: boolean;
    // null = nothing was listed (the search found no note).
    firstRowsMs: number | null;
    firstRowsSource: FirstRowsSource | null;
    // null = not completed.
    searchMs: number | null;
    fullResultsMs: number | null;
    // Rows listed last.
    resultCount: number;
}

interface TimedQuery {
    query: string;
    startedAt: number;
    logged: boolean;
    timing: QueryTiming;
}

export class QueryTimer {
    private current: TimedQuery | null = null;

    constructor(
        private readonly sink: (query: string, timing: QueryTiming) => void,
        private readonly now: () => number = () => performance.now(),
    ) {}

    // The query text changed. The same trimmed text again keeps the running measure.
    start(query: string): void {
        const trimmed = query.trim();
        if (this.current?.query === trimmed) return;
        this.abandon();
        if (!trimmed) return;
        this.current = {
            query: trimmed,
            startedAt: this.now(),
            logged: false,
            timing: { completed: false, firstRowsMs: null, firstRowsSource: null, searchMs: null, fullResultsMs: null, resultCount: 0 },
        };
    }

    rowsListed(query: string, source: FirstRowsSource, rowCount: number): void {
        const timed = this.pending(query);
        if (!timed || rowCount === 0) return;
        timed.timing.resultCount = rowCount;
        if (timed.timing.firstRowsMs !== null) return;
        timed.timing.firstRowsMs = this.since(timed.startedAt);
        timed.timing.firstRowsSource = source;
    }

    // Call right before the search; call the returned function when it has answered.
    timeSearch(query: string): () => void {
        const timed = this.pending(query);
        const startedAt = this.now();
        return () => { if (timed) timed.timing.searchMs = this.since(startedAt); };
    }

    // The search result is listed.
    completed(query: string, rowCount: number): void {
        const timed = this.pending(query);
        if (!timed) return;
        this.rowsListed(query, 'search', rowCount);
        Object.assign(timed.timing, { completed: true, resultCount: rowCount, fullResultsMs: this.since(timed.startedAt) });
        this.log(timed);
    }

    // The query is gone: cleared, replaced or the window closed.
    abandon(): void {
        const timed = this.current;
        this.current = null;
        if (timed && !timed.logged && timed.timing.firstRowsMs !== null) this.log(timed);
    }

    private pending(query: string): TimedQuery | null {
        const timed = this.current;
        return timed && !timed.logged && timed.query === query.trim() ? timed : null;
    }

    private log(timed: TimedQuery): void {
        timed.logged = true;
        this.sink(timed.query, timed.timing);
    }

    private since(startedAt: number): number {
        return parseFloat((this.now() - startedAt).toFixed(2));
    }
}
