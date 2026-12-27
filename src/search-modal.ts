// Seek search modal. A plain Modal (not SuggestModal) with a debounced query,
// manual result rendering, and a keyboard model layered on top: arrow keys move
// a selectedIndex, Enter opens it, ⌘/Ctrl+Enter (or ⌘/Ctrl+click) opens in the
// alt-open target — a background new tab by default, or a split/window via the
// altOpenLocation Display setting — and Shift+Enter (or Shift+click) inserts a
// plain wiki link at the active editor cursor. The query field is a
// token/pill input (see
// PillQueryField) that serializes committed operator pills + free text back to
// the inline-filter query string the search pipeline already parses.

import { mayUseModel } from './semantic-search';
import { SemanticSwitch, SEMANTIC_SWITCH_KEY, semanticSwitchModifier } from './semantic-switch';
import { App, Modal, Notice, Platform, TFile, MarkdownView, MarkdownRenderer, Component, Scope, getAllTags, setIcon } from 'obsidian';
import type { ScoredChunk, SearchEntry, ClickEntry, SeekerSettings } from './types';
import type { RecentSearches } from './recents';
import { MATCH_STRENGTH_MIN_NOTES } from './types';
import type { SearchOrchestrator } from './search';
import type { UnfinishedFilter } from './query-parser';
import { compileTagFilter } from './tag-grammar';
import type { SeekerLogger } from './logger';
import { QueryTimer, type FirstRowsSource, type QueryTiming } from './query-timing';
import { ENGLISH_STOPWORDS } from './bm25';
import { buildHighlightRanges } from './highlight';
import { sanitizeSnippet } from './snippet';
import { buildPassageTerms, markPattern } from './passage';
import { matchStrength } from './dense-stats';
import { SuggestEngine } from './suggest';
import { PillQueryField } from './query-field';
import {
    buildNoteLink,
    insertLinkInEditor,
    isInsertableFile,
    resolveInsertLinkSubpath,
} from './insert-link';
import { findOrCreateNote } from './new-note';
import { CanvasResultOpener } from './canvas-open';
import { ImageResultOpener, referrersOf, embedLineFor, type ImageOpenTarget } from './image-open';
import { isIndexableImageExtension, isIndexableImagePath } from './image-file';
import { isMobilePlatform } from './platform';
import { boardTiles, type BoardTile } from './result-board/board-tiles';
import { resultBoardAvailable } from './result-board/board-visibility';
import { ResultBoardPanel } from './result-board/result-board-panel';
import { noteTitle } from './note-title';
import { pointerMoved } from './pointer-moved';
import { SearchWindowFrame } from './search-window-frame';
import type { SearchWindowStore } from './search-window-geometry';
import { formatLocalIsoWithOffset } from './local-iso-time';
import { formatTimeAgo } from './relative-time';
import { directMatchLabel, directMatchTooltip, mentionLabel, mentionTooltip } from './direct-match';
import type { VisitHistoryStatus } from './visit-history';
import { VisitHistoryHint } from './visit-history-hint';
import { FILE_NAME_MATCH_LABEL, FILE_NAME_MATCH_TOOLTIP } from './file-name-match';

// The line below file-name matches while the search runs.
const SEARCHING_REST_STATUS = 'Searching the rest of your vault…';
export const UNFINISHED_FILTER_STATUS: Readonly<Record<UnfinishedFilter, string>> = {
    date: 'Finish the date to search, for example 2026-11-26 or 7d (last 7 days).',
    other: 'Finish the filter to search, or delete it.',
};

// Search debounce. Mobile gets a longer window: the query embed runs on the
// render thread (iframe = same event loop) and on iOS the stage-1 binary scan is
// synchronous too, so every fired search is costly. A wider debounce drops the
// count of wasted in-flight embeds while the user is still typing.
const DEBOUNCE_MS = Platform.isMobile ? 400 : 200;

// How long after the last keystroke (with results showing) we consider the query
// "settled" and signal the plugin to drain catch-up indexing — the safest mobile
// window: modal open, app provably foreground, user reading rather than typing.
// Longer than DEBOUNCE_MS so a settle only fires once the search itself has run.
const CATCHUP_SETTLE_MS = 1500;

// Pagination. The orchestrator does ALL its scoring/fusion work over the full
// candidate union regardless of topK (topK only caps the final dedup + a single
// batched body read), so fetching deep is ~free — we ask for MAX_RESULTS once.
// Rendering, however, is the jank source (one markdown render per snippet row),
// so rows are revealed a PAGE_SIZE window at a time via infinite scroll, never
// all at once. PAGE_SIZE matches the historical 10 so the first paint is
// unchanged; subsequent pages append as the user scrolls (or arrows past the
// window edge).
const PAGE_SIZE = 10;
const MAX_RESULTS = 50;
// Reveal the next page this far (px) before the sentinel scrolls fully into
// view, so the rows are already painted by the time the user reaches them.
const REVEAL_MARGIN_PX = 300;

// Title-nav intent gate (openResult): a click on a result whose TITLE the query
// matches this strongly is a known-item lookup — the user wants the DOCUMENT,
// not the chunk that happened to win fusion — so the open lands at the top of
// the note instead of scrolling to the matched chunk. Coverage semantics come
// from fusion.ts coverage(): any nonzero value already means EVERY query token
// hit the title (full-coverage gate), and the magnitude is precision against
// the title's token count. 0.5 separates "the query is most of this title"
// ("seek chunk" → "Seek Chunk-Size Sweep", 2/4) from "my words appear somewhere
// in a ten-word title" (2/10 task-note matches), and single-token queries only
// clear it on near-exact titles. Extra tokens beyond the title zero coverage
// entirely — "seek chunk verdict" keeps the normal chunk jump — so passage
// intent is protected by construction, not by this threshold.
export const TITLE_NAV_COVERAGE_MIN = 0.5;

// Simple-search activation chip copy (shown under the query field only while the
// current query is a simple search). Leads with what changes for the user: the
// ordering and that the embedding model was not used.
export const SIMPLE_SEARCH_INDICATOR_LABEL = 'Simple search';
export const SIMPLE_SEARCH_INDICATOR_DETAIL = 'Exact matches first, then mentions · embedding model not used';

// Recover the raw [0,1] title coverage from the weighted contribution that
// enters `final`: title_boost is navTitleBoost·coverage (fusion.ts), so divide
// the configured weight back out. The Off stage (weight 0) zeroes the
// contribution and coverage isn't recoverable, so it reads 0 — the score line
// shows 0.00 and the title-nav gate simply never fires. Module-level (with the
// threshold above) so seeker:insert-link in main.ts applies the SAME gate a
// click would — link targets mirror open behavior.
export function titleNavCoverage(r: ScoredChunk, navTitleBoost: number): number {
    return navTitleBoost > 0 ? r.ranking_signals.title_boost / navTitleBoost : 0;
}

// Does opening (or linking) this result target the note itself, not the matched
// chunk? A file-name match always does, even with the title bonus Off.
export function isTitleNav(r: ScoredChunk, navTitleBoost: number): boolean {
    return r.fileNameMatch === true || titleNavCoverage(r, navTitleBoost) >= TITLE_NAV_COVERAGE_MIN;
}

// (sanitizeSnippet lives in ./snippet, and maskNonBodyText / escapeRegExp / the
// word-boundary range builder in ./highlight, so they can be unit-tested without
// Obsidian — see buildMatchHighlight + the snippet render in applyRow.)

// "2026-05-19" from a created date. ISO is rendered deliberately rather than a
// localized string: it matches the frontmatter shape and is unambiguous in every
// locale (no Jun/giugno/6月 drift, no DD/MM vs MM/DD ambiguity). The word
// "created" is added by the caller so the date can't be mistaken for a modified
// date. Returns '' for a missing/unparseable value so the meta line drops the
// segment.
//
// The VALUE is still parsed in the user's LOCAL zone: extractDate() normalizes
// most created values to a date-only string, which we build into a local-midnight
// Date — a bare `new Date('2026-06-19')` would be UTC midnight and roll back a day
// west of UTC (PDT → "2026-06-18"); a full timestamp falls through to native
// parsing and resolves to its local calendar day. We emit the LOCAL Y-M-D and
// never Date.toISOString(), which re-projects to UTC and would roll the day back
// for ahead-of-UTC users (JST → prior day).
function fmtCreated(iso: string | null): string {
    if (!iso) return '';
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
    const d = m
        ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
        : new Date(iso);
    if (isNaN(d.getTime())) return '';
    const y = d.getFullYear();
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${mo}-${day}`;
}

// Wrap every query-term hit in the RENDERED snippet in a <mark>. Runs on the
// wrapper AFTER MarkdownRenderer resolves — matching over text nodes keeps the
// decoration orthogonal to markdown structure (a hit inside a rendered link or
// inline code still marks cleanly; injecting `==…==` into the snippet STRING
// before rendering would corrupt whichever construct it landed inside).
// `re` matches over LOWERCASED text (markPattern contract); offsets transfer
// back because toLowerCase is length-preserving for vault scripts (same bet as
// highlight.ts). Nodes are collected before mutation — replaceChild during a
// live TreeWalker walk would skip siblings. ownerDocument, not the global
// `document`, so rendering inside a popout window decorates in that window's
// DOM (the repo-wide popout-safety discipline).
function decorateSnippetMarks(root: HTMLElement, re: RegExp): void {
    const doc = root.ownerDocument;
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const textNodes: Text[] = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) textNodes.push(n as Text);
    for (const node of textNodes) {
        const s = node.nodeValue ?? '';
        const lower = s.toLowerCase();
        re.lastIndex = 0;
        let m: RegExpExecArray | null;
        let last = 0;
        let frag: DocumentFragment | null = null;
        while ((m = re.exec(lower)) !== null) {
            frag ??= doc.createDocumentFragment();
            if (m.index > last) frag.appendChild(doc.createTextNode(s.slice(last, m.index)));
            const mark = doc.createElement('mark');
            mark.className = 'seeker-snippet-mark';
            mark.textContent = s.slice(m.index, m.index + m[0].length);
            frag.appendChild(mark);
            last = m.index + m[0].length;
        }
        if (frag) {
            if (last < s.length) frag.appendChild(doc.createTextNode(s.slice(last)));
            node.parentNode?.replaceChild(frag, node);
        }
    }
}

// Status of the embedder model at the time the modal opens. `ready=true` is
// the warm path (model already in memory from a prior open) and we skip all
// "loading…" UI. `ready=false` means the model is not loaded yet; the modal
// starts it through `ensureLoaded()` ONLY when a query actually needs the
// embedder (model-free queries — filter-only browse and simple search — never
// call it).
export interface ModelStatus {
    ready: boolean;
    /** Start (or join) the model load. Called only for queries that need the embedder. */
    ensureLoaded: () => Promise<void>;
}

// A reused result row. We hold the leaf elements so reconciliation can update
// text without recreating the node, the live `data`/`rank` the row's single
// click handler reads (so the closure never goes stale), and `lastSnippet` —
// the markdown source last rendered into `snippetEl`, so an unchanged snippet
// skips the (async, comparatively expensive) markdown re-render entirely.
interface SeekerResultRow {
    el: HTMLElement;
    titleEl: HTMLElement;
    breadcrumbEl: HTMLElement;
    // "in: <Note>" line for an image result with exactly one referrer (empty +
    // hidden otherwise). Reconciled via `lastReferrer` like the snippet/crumb.
    referrerEl: HTMLElement;
    snippetEl: HTMLElement;
    metaEl: HTMLElement;
    scoreEl: HTMLElement;
    // "Direct match · id = …" / "Mentions …" badge under the title, shown only on
    // a pinned (ScoredChunk.directMatch) or mention (ScoredChunk.mention) row;
    // empty + hidden otherwise.
    directEl: HTMLElement;
    // Right-hand column: the file's Modified / Created times (live TFile.stat)
    // as "time ago" text, local ISO 8601 with offset in the tooltip. Repainted
    // only when `dataset.sig` (stats + shown text) changes.
    datesEl: HTMLElement;
    // Always in the title line's layout; CSS hides it on unselected rows
    // (visibility, not display) so a long title's ellipsis never shifts.
    keycapEl: HTMLElement;
    data: ScoredChunk;
    rank: number;
    lastSnippet: string;
    // The breadcrumb markdown source last rendered into `breadcrumbEl` — so an
    // unchanged heading path skips the (async) markdown re-render, mirroring
    // `lastSnippet`.
    lastCrumb: string;
    // The "in: <Note>" text last painted into `referrerEl` ('' = hidden), so an
    // unchanged referrer skips the repaint. Mirrors `lastCrumb`.
    lastReferrer: string;
}

function sameFiles(a: readonly ScoredChunk[], b: readonly ScoredChunk[]): boolean {
    return a.length === b.length && a.every((r, i) => r.note_path === b[i].note_path);
}

// A painted recent-search row in the resting state: the row element (for the
// keyboard highlight) and the query click/Enter re-runs.
interface RecentSearchRow {
    el: HTMLElement;
    query: string;
}

// The index-state banner the modal renders between the query field and the results.
// The plugin supplies the copy + tone (index-notice.ts policy); the modal owns the
// "Open settings" action (where the reindex affordance lives), shown only when the spec
// asks for it (showAction) — the syncing/info state needs no button. A twin of
// IndexBannerSpec (index-notice.ts), kept separate so the UI module owns no policy.
export interface IndexBanner {
    message: string;
    tone: 'info' | 'warn';
    showAction: boolean;
}

export class SeekerSearchModal extends Modal {
    private orchestrator: SearchOrchestrator;
    private logger: SeekerLogger;
    // `.canvas` open branch (openResult) — see canvas-open.ts.
    private readonly canvasOpener: CanvasResultOpener;
    // Image open branch (openResult) — one referrer → note, else image. See image-open.ts.
    private readonly imageOpener: ImageResultOpener;
    // The token/pill query field (Component 1). Owns the contenteditable, the
    // committed operator pills, ghost autocomplete, and the suggestion dropdown;
    // emits the serialized query string back to us on every change.
    private field: PillQueryField | null = null;
    // Pushed while the field has a menu / selected pill for Escape to dismiss.
    // Obsidian's keymap runs the modal scope's Escape → close() in the window
    // CAPTURE phase, before the field's own keydown sees the key, so without this
    // Escape on an open menu closed the whole modal. A child scope on top of the
    // modal's is how Obsidian's own suggest popovers claim Escape; it is pushed
    // only while claimed because it lacks the modal scope's Tab-focus trap.
    private fieldEscapeScope: Scope | null = null;
    // Holds the vault's distinct-value dictionaries (built once on open) that
    // back the field's value suggestions.
    private suggester: SuggestEngine | null = null;
    private resultsEl: HTMLElement | null = null;
    // Desktop results board beside the list. Null when this modal never shows one
    // (mobile, or the Show results board setting is off).
    private resultBoard: ResultBoardPanel | null = null;
    // Fixed-position container for the version-stale banner, between the field and the
    // results. Rendered into (empty + refill) so re-renders keep their place; collapses
    // to nothing via `.seeker-banner-slot:empty { display: none }` when there's no banner.
    private bannerSlot: HTMLElement | null = null;
    private footerEl: HTMLElement | null = null;
    // Desktop: move, resize and remember the window. Null on mobile and once closed.
    private windowFrame: SearchWindowFrame | null = null;
    // Simple-search activation chip, between the banner slot and the results. Shown
    // only while the current query is a simple search. `simpleSearchActive` is the
    // view state (also asserted by the modal tests without DOM); the chip mirrors it.
    private simpleSearchChip: HTMLElement | null = null;
    private simpleSearchActive = false;
    // Reusable result rows, reconciled in place across searches so only the
    // text that actually changed repaints — no full teardown means no flicker
    // and no scroll-reset. Indexed positionally: rows[0] is always rank 1.
    private rows: SeekerResultRow[] = [];
    // Owns the lifecycle of anything MarkdownRenderer spawns while rendering
    // snippets (embeds, child renderers). Loaded in onOpen, unloaded in onClose.
    private markdownComponent: Component = new Component();
    // Snapshot of the vault's tag set (lowercased, no `#`), taken once on open
    // so a `tag:` pill can be flagged when it binds to no real vault tag.
    private vaultTagSet: Set<string> = new Set();
    private timer: number | null = null;
    private currentSearch = 0;
    // Stops the scans of the search that runs now, once its query is superseded.
    private searchAbort = new AbortController();
    // The currently displayed, ordered results — the array the keyboard model
    // indexes into via `selectedIndex`.
    private currentResults: ScoredChunk[] = [];
    // The query of which only the instant results (file-name matches, or a filter-only
    // query's notes) are listed, its search still unanswered; else null. They answer
    // THAT query only, so scheduleSearch drops them when a new query has none.
    private partialResultsQuery: string | null = null;
    // The query whose COMPLETE results are listed; null for a partial or empty list.
    private completeResultsQuery: string | null = null;
    // What the current search waits for, or why it failed: the line below its
    // instant results while they are the only rows.
    private searchStatus = SEARCHING_REST_STATUS;
    // The highlighted row the keyboard model acts on. Driven by ↑/↓ (from the
    // field) and by mouse hover; clamped to the result count on every render.
    private selectedIndex = 0;
    // Resting-state recent-search rows painted by renderRecents, and the row
    // the keyboard model has stepped onto (null = nothing selected). Only
    // navigable while the query is empty (canNavigateRecents); cleared whenever
    // the rows are torn down or the query becomes non-empty.
    private recentRows: RecentSearchRow[] = [];
    private selectedRecent: number | null = null;
    // The listed rows are the resting state's recent files, not the answer to a query.
    private listsRecentFiles = false;
    // The painted rows are ordered by last opened, so each one says when that was.
    private showsOpened = false;
    // The user pointed at, scrolled or arrowed through the resting rows: they must not
    // change any more, or Enter or a click could open another file than the one meant.
    private restingRowsInUse = false;
    // The note behind the window: the one file the user is not looking for.
    private activePathAtOpen: string | null = null;
    private visitHistoryHint: VisitHistoryHint | null = null;
    private stopVisitHistoryUpdates: (() => void) | null = null;
    // The listed rows were made without visits that Visit History gave too late. The hint
    // says so as long as they are listed.
    private rowsMissVisits = false;
    // Infinite-scroll window: `currentResults` holds up to MAX_RESULTS fetched
    // rows, but only the first `shownCount` are materialized as DOM rows. A
    // sentinel at the list's tail, watched by `revealObserver`, grows the window
    // a page at a time as it scrolls into view. selectedIndex never exceeds
    // shownCount-1 (moveSelection reveals before crossing the edge).
    private shownCount = 0;
    private sentinelEl: HTMLElement | null = null;
    private revealObserver: IntersectionObserver | null = null;
    // Set true at the top of onClose, before any teardown. A fresh modal
    // instance is constructed on every open, so this never needs resetting —
    // it just gives in-flight async work (a query embed, checkIndexState, the
    // model-load promise) a way to recognize "the modal I'd paint into is
    // already gone" and no-op instead of writing into detached DOM, rendering
    // into the now-unloaded markdownComponent, or (via renderResults →
    // updateSentinel) constructing a fresh IntersectionObserver that nothing
    // will ever disconnect.
    private closed = false;
    // The latest SearchEntry returned by the orchestrator. Click events
    // reference its searchId so offline analysis can correlate the click back
    // to the originating query and the alternatives the user passed over.
    private latestSearchEntry: SearchEntry | null = null;
    private latestResultsShown: ScoredChunk[] = [];
    private latestSearchCompletedAt = 0;

    // Snippet-mark matcher for the CURRENT query, cached on the cleanedQuery
    // string (applyRow runs once per row per search — rebuilding the regex per
    // row would be pure waste). Decoration-only, so the IDF resolver is a
    // constant: term WEIGHTS pick the window (search.ts), but every window term
    // gets the same <mark>.
    private snippetMarkCache: { query: string; re: RegExp | null } | null = null;

    // Cold-start onboarding flag: set true once checkIndexState() (run on open)
    // confirms zero indexed chunks. Drives renderNoIndex() in place of the generic
    // "Type to search…" / "No notes match." copy, so a brand-new user is told to
    // build the index rather than facing a silent dead end. Stays false on an
    // unreadable store, so a still-warming index is never mislabeled "not indexed".
    private indexEmpty = false;

    // Model-load decoupling. When `modelReady` is false, a query that needs the
    // embedder triggers `ensureModelLoaded()` through `loadModel()` and awaits
    // it; a model-free query (filter-only browse, simple search) bypasses the
    // gate entirely and never touches the model. The `currentSearch` counter
    // doubles as a "pending query" collapsing mechanism.
    private modelReady: boolean;
    private ensureModelLoaded: () => Promise<void>;
    private modelLoadPromise: Promise<void> | null = null;
    private modelLoadError: Error | null = null;
    private semanticSwitch: SemanticSwitch | null = null;

    // Teardown for the mobile visualViewport listeners (keyboard-aware sizing).
    // Null on desktop / when visualViewport is unavailable.
    private detachViewport: (() => void) | null = null;

    // Fires (active) on open + each keystroke and (inactive) on query-settle +
    // close. The plugin uses it to pause/trigger the catch-up drain so foreground
    // indexing never competes with the live query. Optional (absent in tests).
    private onSearchActivity?: (active: boolean) => void;

    // Reports the hard "a query embed is actually running" edge to the plugin —
    // distinct from onSearchActivity, which is keystroke-timed. Lets indexing wait
    // for the query to COMPLETE, not merely for typing to pause. Optional (absent
    // in tests). Ref-counted via `inFlight` so overlapping cold-path searches emit
    // one clean true/false pair rather than flapping.
    private onQueryInFlight?: (inFlight: boolean) => void;
    private inFlight = 0;

    // Debounce for the post-query "settled" signal (separate from the 200 ms search
    // debounce). Reset on every keystroke; fires onSearchActivity(false) on idle.
    private settleTimer: number | null = null;
    private readonly queryTimer = new QueryTimer((query, timing) => void this.logQueryTiming(query, timing));

    constructor(
        app: App,
        orchestrator: SearchOrchestrator,
        logger: SeekerLogger,
        modelStatus: ModelStatus,
        private settings: SeekerSettings,
        onSearchActivity?: (active: boolean) => void,
        onQueryInFlight?: (inFlight: boolean) => void,
        // Live thunk for the version-stale banner — null when the index is current.
        // Re-evaluated on open and after the Reindex action, so a heal that landed
        // between opens clears the banner. Optional (absent in tests / headless).
        private getIndexNotice?: () => IndexBanner | null,
        // Optional seed from a deep link (obsidian://seeker?query=…). Empty for the
        // palette command. Applied in onOpen once the field exists.
        private initialQuery = '',
        // Recent-searches store (per-device localStorage; see recents.ts).
        // Optional (absent in tests / headless) — null disables both capture
        // and the resting-state rows.
        private recents: RecentSearches | null = null,
        // Persists the (live, shared) settings object — used by the
        // divider between the list and the board. Optional (absent in tests /
        // headless): the dragged width then lasts only for this session.
        private saveSettings: (() => Promise<void>) | null = null,
        // Where the user left the desktop window (per-device localStorage). Optional
        // (absent in tests / headless): the window then has no drag handles.
        private windowStore: SearchWindowStore | null = null,
        // Whether the Visit History plugin can be used. Optional (absent in tests /
        // headless): the window then shows no hint about it.
        private visitHistory: VisitHistoryStatus | null = null,
        // Turns semantic search ON or OFF for good. MUST change `settings` before it first
        // awaits. Optional (absent in tests / headless): the window then has no switch.
        private setSemanticSearch: ((on: boolean) => Promise<void>) | null = null,
    ) {
        super(app);
        this.orchestrator = orchestrator;
        this.logger = logger;
        this.canvasOpener = new CanvasResultOpener({
            reportFailure: (context, e) => void this.logger.appendError(context, e).catch(() => {}),
            nextFrame: cb => activeWindow.requestAnimationFrame(cb),
        });
        this.imageOpener = new ImageResultOpener({
            reportFailure: (context, e) => void this.logger.appendError(context, e).catch(() => {}),
        });
        this.modelReady = modelStatus.ready;
        this.ensureModelLoaded = modelStatus.ensureLoaded;
        this.onSearchActivity = onSearchActivity;
        this.onQueryInFlight = onQueryInFlight;
    }

    // Arm/reset the "query settled" debounce: CATCHUP_SETTLE_MS after the last
    // keystroke (modal still open, foreground) we tell the plugin the session is
    // idle so it can drain catch-up in the safest window.
    private armSettle(): void {
        if (this.settleTimer != null) window.clearTimeout(this.settleTimer);
        this.settleTimer = window.setTimeout(() => {
            this.settleTimer = null;
            this.onSearchActivity?.(false);
        }, CATCHUP_SETTLE_MS);
    }

    onOpen(): void {
        this.activePathAtOpen = this.app.workspace.getActiveFile()?.path ?? null;
        this.modalEl.addClass('seeker-modal');
        // Pin the modal high + narrow (quick-switcher feel) via the container.
        this.containerEl.addClass('seeker-modal-container');
        // Mobile gets a distinct shell (full-width, keyboard-aware height) and the
        // touch gesture to dismiss the soft keyboard — see setupMobile() and the
        // `.seeker-mobile` rules in styles.css. Gated so desktop is untouched.
        if (Platform.isMobile) this.modalEl.addClass('seeker-mobile');
        // Tablets (iPad / Android tablet) are Platform.isMobile too, so they pick
        // up the full-bleed `.seeker-mobile` shell — but edge-to-edge result rows run
        // the snippets uncomfortably wide on a big screen. `.seeker-tablet` caps the
        // width back to a centred reading column (see styles.css). Same surface
        // distinction capabilityDefault() uses for the WebGPU allowlist.
        if (Platform.isTablet) this.modalEl.addClass('seeker-tablet');
        // Activate the component now so MarkdownRenderer can register snippet
        // child-renderers against a loaded parent.
        this.markdownComponent.load();
        const { contentEl } = this;
        contentEl.empty();

        // Build the suggestion dictionaries once (one in-memory cache pass) and
        // the tag set used to flag non-binding `tag:` pills. The scoped-tag
        // provider narrows tag suggestions to notes matching the query's other
        // filters (e.g. `#` after `opened-after:7d`); it fails soft to null when
        // the resident frame is not loaded.
        this.suggester = new SuggestEngine().build(this.app, this.settings, q => this.orchestrator.scopedTagCounts(q));
        this.vaultTagSet = this.collectVaultTags();

        // Component 1 — the token/pill query field. Numeric-key validation (the red
        // error pill) routes through the shared suggester (SuggestEngine.isNumericKey),
        // so no extra callback is needed.
        // Name of the date field after:/before: compare — the user's Recency
        // date-picker selection (their chosen frontmatter property, or file-modified time),
        // mirroring the Settings → Recency picker. Drives the suggestion hint so
        // it labels the real field instead of a hardcoded `created`.
        const dateFieldLabel = this.settings.recencyKey === 'modified' ? 'modified' : this.settings.createdProp;
        const escapeScope = new Scope(this.scope);
        escapeScope.register([], 'Escape', () => {
            // Close when there was nothing to dismiss, so a claim that somehow
            // went stale can never make Escape a dead key on the open modal.
            if (!this.field?.dismissEscapable()) this.close();
            return false; // handled: Obsidian preventDefaults + stops propagation
        });
        this.fieldEscapeScope = escapeScope;
        // On the modal's scope, so it shadows Obsidian's own Mod+N only while open.
        this.scope.register(['Mod'], 'n', () => {
            void this.createNoteFromQuery();
            return false;
        });
        this.field = new PillQueryField(contentEl, this.suggester, {
            onQueryChange: q => this.scheduleSearch(q),
            onNavigate: dir => this.moveSelection(dir),
            onSubmit: newTab => this.openSelected(newTab),
            onInsertLink: () => this.insertSelectedLink(),
            onDismiss: () => this.close(),
            onClaimsEscapeChange: claimed => {
                // Never push once onClose has dropped the scope: a late repaint
                // (e.g. the editable's blur on detach) would otherwise strand it
                // on Obsidian's keymap and swallow Escape app-wide.
                if (claimed && this.fieldEscapeScope === escapeScope) this.app.keymap.pushScope(escapeScope);
                else this.app.keymap.popScope(escapeScope);
            },
            validateTag: tag => this.tagBinds(tag),
            searchAliases: () => this.settings.searchAliases,
        }, dateFieldLabel);
        if (this.setSemanticSearch) {
            this.semanticSwitch = new SemanticSwitch(this.field.rootEl, mayUseModel(this.settings), () => this.toggleSemanticSearch());
            this.scope.register(['Mod'], SEMANTIC_SWITCH_KEY, () => {
                this.toggleSemanticSearch();
                return false;
            });
        }
        this.field.focus();

        // Seed from a custom command / built-in prefill / deep link
        // (obsidian://seeker?query=…). setQuery re-activates recognized filters
        // as pills and emits onQueryChange, which routes through scheduleSearch —
        // the exact path a keystroke takes, so cold-start gating and inline
        // filters behave identically to typing it by hand.
        if (this.initialQuery.trim()) this.field.setQuery(this.initialQuery);

        const visitHistorySlot = contentEl.createDiv({ cls: 'seeker-visits-slot' });
        if (this.visitHistory) this.showVisitHistoryHint(this.visitHistory, this.field, visitHistorySlot);

        // Version-stale banner slot, fixed between the field and the results. Empty (and
        // CSS-collapsed) unless the index was built under an older Seek version.
        this.bannerSlot = contentEl.createDiv({ cls: 'seeker-banner-slot' });
        this.renderIndexBanner();

        // Simple-search activation chip, shown only for simple-search queries.
        this.simpleSearchChip = contentEl.createDiv({
            cls: 'seeker-simple-chip',
            attr: { role: 'status', 'aria-live': 'polite' },
        });
        this.simpleSearchChip.createSpan({ cls: 'seeker-simple-chip-label', text: SIMPLE_SEARCH_INDICATOR_LABEL });
        this.simpleSearchChip.createSpan({ cls: 'seeker-simple-chip-detail', text: SIMPLE_SEARCH_INDICATOR_DETAIL });
        this.simpleSearchChip.toggle(this.simpleSearchActive);

        // With the results board, the list and the board share a row (.seeker-body);
        // without it the list stays a direct child of the content, exactly as before.
        const boardAvailable = resultBoardAvailable({ isMobile: isMobilePlatform(), showResultBoard: this.settings.showResultBoard });
        const listParent = boardAvailable ? contentEl.createDiv({ cls: 'seeker-body' }) : contentEl;
        this.resultsEl = listParent.createDiv({ cls: 'seeker-results' });
        if (boardAvailable) {
            this.resultBoard = new ResultBoardPanel(listParent, this.modalEl, {
                onTileHover: i => this.selectFromBoard(i),
                onTileClick: (i, e) => {
                    const r = this.currentResults[i];
                    if (r) this.activateResult(r, i + 1, e);
                },
                listWidth: () => this.settings.resultBoardListWidthPx,
                setListWidth: px => { this.settings.resultBoardListWidthPx = px; },
                persistSettings: () => void this.saveSettings?.().catch(e => this.logger.appendError('result-board:save', e).catch(() => {})),
            });
            // A deep-linked simple-search query was classified before the board existed.
            this.resultBoard.setSuppressed(this.simpleSearchActive);
        }
        // A seeded query is being searched: its results come next, not the resting state.
        if (this.lastQuery.trim()) this.renderSkeleton();
        else this.renderEmpty();
        for (const use of ['pointerdown', 'wheel']) {
            this.resultsEl.addEventListener(use, () => { this.restingRowsInUse = true; }, { passive: true });
        }

        // Mobile-only wiring: keyboard-aware modal height + touch-to-dismiss.
        if (Platform.isMobile) this.setupMobile();

        // Component 3 — the footer hotkey bar. Gated on showHotkeyHints: OFF
        // gives a minimal "full results only" modal (just field + results).
        if (this.settings.showHotkeyHints) this.buildFooter(contentEl);
        // Needs every part above it built, to measure them.
        if (this.windowStore && !isMobilePlatform()) this.windowFrame = this.buildWindowFrame(this.windowStore, visitHistorySlot);

        // Ambient model-state affordance (replaces the old "model loaded"
        // toast): the search glyph rests dimmed and brightens once the embedder
        // is ready. Warm opens set it on now (synchronous → no animation); cold
        // opens fade it in when a model-needing query loads the model on demand.
        this.showModelReady();

        // Warm the search frame + BM25 the moment the modal opens, so the cold
        // IDB/frame/BM25 build overlaps the user's first keystrokes instead of
        // blocking the first query (the cold selectFetchMs / binary-scan /
        // BM25-fit cost). See warmIndex().
        this.warmIndex();
        // The early file-name matches judge `opened-after:` without waiting, and the recent
        // files were painted from what was in memory.
        void this.orchestrator.refreshOpenHistory().then(() => this.onOpenTimesChanged());

        // Cold-start onboarding: probe the store off the critical path. If nothing is
        // indexed, swap the resting copy for "your vault isn't indexed yet" guidance.
        void this.checkIndexState();

        // A live query session is now fully set up — pause any in-flight catch-up
        // drain so the foreground embed never competes with what the user is about
        // to type. Placed at the END of onOpen so a throw mid-setup can't leave the
        // flag stuck true (which would silently block all later catch-up).
        this.onSearchActivity?.(true);
    }

    // Prime the index caches off the critical path. warmCaches reads the store
    // (no model), so a model-free query (filter-only or simple search) gets a hot
    // frame/BM25 on desktop even
    // when the model is never loaded; on mobile warmCaches self-guards until the
    // embedder is loaded (memory-spike guard while the ~250 MB model loads) and
    // is called again when loadModel() succeeds. A no-op once the frame matches
    // the live generation, so a redundant open never costs anything.
    private warmIndex(): void {
        void this.orchestrator.warmCaches('modal-open');
    }

    // Start the model load on demand (only a query that needs the embedder calls
    // this; model-free queries never touch the model). Memoized per modal so
    // concurrent searches await the same load. A failure is kept in
    // modelLoadError and surfaced by runSearch until the modal is reopened.
    private loadModel(): Promise<void> {
        if (this.modelReady) return Promise.resolve();
        if (!this.modelLoadPromise) {
            const load: Promise<void> = this.ensureModelLoaded().then(() => {
                // Semantic search was switched while it loaded.
                if (this.modelLoadPromise !== load) return;
                this.modelReady = true;
                this.modelLoadError = null;
                if (this.closed) return;
                this.showModelReady();
                this.warmIndex();
            }).catch(err => {
                if (this.modelLoadPromise === load) {
                    this.modelLoadPromise = null;
                    this.modelLoadError = err instanceof Error ? err : new Error(String(err));
                }
                throw err;
            });
            this.modelLoadPromise = load;
        }
        return this.modelLoadPromise;
    }

    // With semantic search OFF there is no model to wait for.
    private showModelReady(): void {
        this.field?.setModelReady(this.modelReady || !mayUseModel(this.settings));
    }

    private toggleSemanticSearch(): void {
        if (!this.setSemanticSearch) return;
        const on = !mayUseModel(this.settings);
        void this.setSemanticSearch(on).catch(e => {
            void this.logger.appendError('semantic-switch:save', e).catch(() => {});
            new Notice('Seeker: could not save the semantic search setting. It applies until Obsidian restarts.');
        });
        this.semanticSwitch?.show(on);
        // OFF released the model; ON loads it.
        this.modelReady = false;
        this.modelLoadPromise = null;
        this.modelLoadError = null;
        this.showModelReady();
        // A failure is shown by the next search that needs the model.
        if (on) void this.loadModel().catch(() => {});
        // The listed results were ranked the other way.
        this.completeResultsQuery = null;
        this.scheduleSearch(this.lastQuery, true);
    }

    onClose(): void {
        // Flip first, before any other teardown: everything below (and every
        // guard this flag feeds) assumes "closed" is already visible to any
        // async completion that races this call.
        this.closed = true;
        this.searchAbort.abort();
        this.queryTimer.abandon();
        // Closing while results are showing is the second commitment signal
        // (the search was answered by a snippet alone — no result opened).
        // openResult's plain-open path also lands here after its own capture;
        // the MRU dedup makes that double-capture a no-op. An escaped query
        // whose results never rendered (or was cleared) is NOT captured:
        // currentResults is emptied on clear, so abandonment stays silent.
        if (this.currentResults.length > 0) this.captureRecent();
        if (this.timer != null) window.clearTimeout(this.timer);
        if (this.settleTimer != null) { window.clearTimeout(this.settleTimer); this.settleTimer = null; }
        // Session ended — trigger the catch-up drain (the backup window to the
        // settle timer). The plugin no-ops if the app is hidden / nothing pending.
        this.onSearchActivity?.(false);
        // A modal closed mid-query (tap a result before it paints) would otherwise
        // leave the plugin's in-flight count latched > 0 and block indexing forever.
        // Force the false edge; runSearch's finally is guarded against a double end.
        if (this.inFlight !== 0) { this.inFlight = 0; this.onQueryInFlight?.(false); }
        this.detachViewport?.();
        this.detachViewport = null;
        // popScope is a no-op for a scope that is not on the stack.
        if (this.fieldEscapeScope) this.app.keymap.popScope(this.fieldEscapeScope);
        this.fieldEscapeScope = null;
        this.stopVisitHistoryUpdates?.();
        this.stopVisitHistoryUpdates = null;
        // Also releases Escape.
        this.visitHistoryHint?.close();
        this.visitHistoryHint = null;
        this.markdownComponent.unload();
        this.windowFrame?.destroy();
        this.windowFrame = null;
        this.footerEl = null;
        this.resultBoard?.destroy();
        this.resultBoard = null;
        this.revealObserver?.disconnect();
        this.revealObserver = null;
        this.sentinelEl = null;
        this.shownCount = 0;
        this.rows = [];
        this.recentRows = [];
        this.selectedRecent = null;
        // Drop the banner slot ref before empty() detaches it — defensive hygiene so any
        // stray renderIndexBanner call can never touch an orphaned node. (The banner is a
        // pure signpost now; it's only painted in onOpen, so this is belt-and-suspenders.)
        this.bannerSlot = null;
        this.simpleSearchChip = null;
        this.simpleSearchActive = false;
        this.contentEl.empty();
    }

    // Mobile-only behaviour, wired once on open. Two problems desktop never has:
    //
    //  1. The soft keyboard occludes the lower half of a `vh`-sized modal (vh is
    //     measured against the FULL screen, ignoring the keyboard), hiding the
    //     scrollable results and the footer behind it. We bind the modal's height
    //     to window.visualViewport — the area NOT covered by the keyboard — via a
    //     --seeker-vvh custom property the `.seeker-mobile` CSS consumes, so the
    //     footer sits just above the keyboard and the result list scrolls in the
    //     gap. The listener updates it as the keyboard shows/hides/resizes.
    //
    //  2. There's no way to dismiss the keyboard. The canonical gesture is "drag
    //     the result list to scroll → keyboard drops" (iOS UIScrollView's
    //     .onDrag). The hard part is WHEN to blur, because blurring resizes the
    //     visual viewport and the resulting reflow (via #1's listener) is a
    //     gesture-killer mid-touch: iOS cancels an in-flight overflow scroll the
    //     instant its container's geometry changes underneath it, and suppresses
    //     a click whose target moved. So blurring on `touchstart` ate the first
    //     TAP, and blurring on `touchmove` ate the first DRAG (it only dismissed;
    //     scrolling needed a second drag once geometry settled). The fix is to
    //     never blur DURING the gesture: the list is already sized to the
    //     above-keyboard gap (--seeker-vvh), so it scrolls fine with the keyboard
    //     up; we just record that a drag happened (`touchmove`) and blur on
    //     `touchend`. The post-gesture reflow then grows the modal with nothing
    //     in flight to cancel. A stationary tap never sets `dragged`, so it opens
    //     a result first-try. Passive throughout — we never block the scroll.
    private setupMobile(): void {
        let dragged = false;
        this.resultsEl?.addEventListener('touchmove', () => { dragged = true; }, { passive: true });
        this.resultsEl?.addEventListener('touchend', () => {
            if (dragged) this.field?.blur();
            dragged = false;
        }, { passive: true });

        const vv = window.visualViewport;
        if (!vv) return;
        const apply = () => this.modalEl.style.setProperty('--seeker-vvh', `${Math.round(vv.height)}px`);
        apply();
        vv.addEventListener('resize', apply);
        vv.addEventListener('scroll', apply);
        this.detachViewport = () => {
            vv.removeEventListener('resize', apply);
            vv.removeEventListener('scroll', apply);
        };
    }

    // The icon that shows while Visit History cannot be used, and its explanation.
    private showVisitHistoryHint(status: VisitHistoryStatus, field: PillQueryField, panelSlot: HTMLElement): void {
        // Like the field's scope: Escape closes the explanation first, then the window.
        const escapeScope = new Scope(this.scope);
        escapeScope.register([], 'Escape', () => {
            hint.close();
            return false;
        });
        const hint = new VisitHistoryHint(field.rootEl, panelSlot, {
            openUrl: url => { activeWindow.open(url); },
            onToggled: open => {
                if (open) this.app.keymap.pushScope(escapeScope);
                else this.app.keymap.popScope(escapeScope);
            },
            returnFocus: () => { if (!this.closed) field.focus(); },
        });
        this.visitHistoryHint = hint;
        this.updateVisitHistoryHint();
        this.stopVisitHistoryUpdates = status.onRefreshed(() => {
            this.onOpenTimesChanged();
            this.updateVisitHistoryHint();
        });
    }

    private setRowsMissVisits(missVisits: boolean): void {
        this.rowsMissVisits = missVisits;
        this.updateVisitHistoryHint();
    }

    private updateVisitHistoryHint(): void {
        if (!this.visitHistory) return;
        const state = this.visitHistory.state();
        // Rows can also be out of date without Visit History (Seeker's own record came
        // late): a reason why it cannot be used is then the true one, not "too slow".
        const isUsable = state === 'ready' || state === 'starting';
        this.visitHistoryHint?.show(this.rowsMissVisits && isUsable ? 'slow' : state);
    }

    // Desktop: the drag strip and resize handles, and the window's remembered place.
    private buildWindowFrame(store: SearchWindowStore, visitHistorySlot: HTMLElement): SearchWindowFrame | null {
        const { field, bannerSlot, simpleSearchChip, resultsEl, footerEl } = this;
        if (!field || !bannerSlot || !simpleSearchChip || !resultsEl) return null;
        return new SearchWindowFrame({
            containerEl: this.containerEl,
            modalEl: this.modalEl,
            queryRowEl: field.rootEl,
            resultsEl,
            fixedEls: [field.rootEl, visitHistorySlot, bannerSlot, simpleSearchChip, ...(footerEl ? [footerEl] : [])],
        }, {
            load: () => store.load(),
            save: geometry => store.save(geometry),
            reset: () => store.reset(),
            firstRowHeight: () => this.rows[0]?.el.offsetHeight ?? 0,
            onChosenWidth: width => this.resultBoard?.setChosenModalWidth(width),
        });
    }

    // The footer legend: keyboard hints on the left, esc on the right. Each
    // glyph is a <kbd> cap styled from theme variables. The optional class on
    // grp() marks a hint the container query in styles.css may shed when the
    // modal is too narrow for the full bar (priority tiers — see .seeker-foot).
    private buildFooter(parent: HTMLElement): void {
        const foot = parent.createDiv({ cls: 'seeker-foot' });
        this.footerEl = foot;
        const grp = (build: (g: HTMLElement) => void, cls?: string): void => {
            const g = foot.createSpan({ cls: cls ? `seeker-foot-grp ${cls}` : 'seeker-foot-grp' });
            build(g);
        };
        const kbd = (g: HTMLElement, key: string) => g.createEl('kbd', { text: key });
        grp(g => { kbd(g, '↑'); kbd(g, '↓'); g.createSpan({ text: ' navigate' }); });
        grp(g => { kbd(g, '↵'); g.createSpan({ text: ' open' }); });
        // The alt-open hint tracks the configured destination (Display setting),
        // so the legend never promises "new tab" while ⌘↵ actually splits.
        const altLabel: Record<'tab' | 'split' | 'window', string> = {
            tab: ' new tab', split: ' new split', window: ' new window',
        };
        grp(g => { kbd(g, '⌘'); kbd(g, '↵'); g.createSpan({ text: altLabel[this.altOpenTarget()] }); }, 'seeker-foot-grp-alt');
        grp(g => { kbd(g, 'tab'); g.createSpan({ text: ' fill autosuggest' }); }, 'seeker-foot-grp-autosuggest');
        if (Platform.isMacOS) {
            grp(g => { kbd(g, '⇧'); kbd(g, '↵'); g.createSpan({ text: ' insert link' }); }, 'seeker-foot-grp-insertlink');
        } else {
            grp(g => { kbd(g, 'Shift'); kbd(g, '↵'); g.createSpan({ text: ' insert link' }); }, 'seeker-foot-grp-insertlink');
        }
        grp(g => { kbd(g, Platform.isMacOS ? '⌘' : 'Ctrl'); kbd(g, 'N'); g.createSpan({ text: ' new note' }); }, 'seeker-foot-grp-newnote');
        if (this.semanticSwitch) {
            grp(g => { kbd(g, semanticSwitchModifier()); kbd(g, SEMANTIC_SWITCH_KEY.toUpperCase()); g.createSpan({ text: ' semantic on/off' }); }, 'seeker-foot-grp-semantic');
        }
        // Copy a shareable obsidian://seeker deep-link for the CURRENT query. The
        // builder percent-encodes (so a `#tag`/`[k:v]` filter survives the URL
        // fragment delimiter) — the whole reason this exists, since a hand-typed
        // link truncates at `#`. A real action, not a hint: the click also serves
        // as the user gesture the clipboard write needs on mobile WKWebView.
        grp(g => {
            const link = g.createEl('a', { cls: 'seeker-foot-link', text: '⧉ copy link' });
            link.setAttr('role', 'button');
            link.addEventListener('click', () => void this.copySearchLink());
        });
        foot.createSpan({ cls: 'seeker-foot-spacer' });
        grp(g => { kbd(g, 'esc'); g.createSpan({ text: ' close' }); });
    }

    // Build + copy an obsidian://seeker deep-link for the current query. `vault` is
    // included so the link reopens THIS vault; the query is percent-encoded so a
    // `#tag`/`[k:v]` filter survives the URL fragment delimiter (the handler in
    // main.ts receives it decoded). No query yet → nudge instead of a dead link.
    private async copySearchLink(): Promise<void> {
        const query = this.lastQuery.trim();
        if (!query) { new Notice('Seeker: type a search first'); return; }
        const url = `obsidian://seeker?vault=${encodeURIComponent(this.app.vault.getName())}&query=${encodeURIComponent(query)}`;
        try {
            await navigator.clipboard.writeText(url);
            new Notice('Seeker: search link copied');
        } catch {
            // Clipboard can reject (no user gesture / locked clipboard). Surface
            // the URL so the action never silently no-ops — copy it by hand.
            new Notice(url, 8000);
        }
    }

    private creatingNote = false;

    // The last query string emitted by the field — used by the cold-start
    // handler to tell whether a search is already pending.
    private lastQuery = '';

    private scheduleSearch(query: string, immediate = false): void {
        // A CHANGED query invalidates the keyboard selection: hover/arrows set
        // selectedIndex against the old result set, and carrying a mid-list
        // index into the new set would make Enter open whatever happens to sit
        // at the old rank (and skew click-log rank telemetry). Same-query
        // re-renders keep the selection (the clamp in renderResults handles a
        // shrunken result count).
        // Typing only spaces changes nothing: the resting rows and the selection stay.
        const staysBlank = !query.trim() && !this.lastQuery.trim();
        if (query !== this.lastQuery && !staysBlank) {
            this.selectedIndex = 0;
            this.clearRecentSelection();
        }
        // Now, not after the debounce: the old scan would slow down the typing.
        if (query.trim() !== this.lastQuery.trim()) this.searchAbort.abort();
        this.lastQuery = query;
        this.queryTimer.start(query);
        // Indicator + board suppression follow the query as soon as it is typed, not
        // only after the debounce; blank queries clear them.
        const wasSimpleSearch = this.simpleSearchActive;
        this.syncSimpleSearchView(query);
        // The user is typing → still an active session; (re)arm the settle debounce
        // so catch-up only drains once they pause. Covers both real and cleared
        // queries (clear-then-walk-away should still eventually settle + drain).
        this.onSearchActivity?.(true);
        this.armSettle();
        if (this.timer != null) window.clearTimeout(this.timer);
        if (!query.trim()) {
            // Invalidate any in-flight search, not just the debounce timer:
            // runSearch's stale check is `id !== currentSearch`, so without the
            // bump a search dispatched 200 ms ago would paint results over the
            // empty state the user just cleared to. Drop the search context too
            // so a click/capture can't reference results that aren't shown.
            this.currentSearch++;
            this.latestSearchEntry = null;
            if (!staysBlank) this.renderEmpty();
            return;
        }
        // No debounce for these: the user can open a note before the search starts.
        if (this.showEarlyResults(query, 'instant')) {
            // An older search still in flight must not paint over them.
            this.currentSearch++;
        } else if (this.partialResultsQuery !== null || this.listsRecentFiles) {
            // Typing on past a file name ("project" → "project plan"), or into the blank
            // box: Enter must not open a file that was listed for something else, nor may
            // the shorter text's search still land.
            this.currentSearch++;
            this.renderSkeleton();
        }
        const run = () => { void this.runSearch(query.trim()); };
        // A just completed id (`tid_724_e`) searches at once: it needs no model. Typing on
        // after it is debounced as usual.
        const idCompleted = this.simpleSearchActive && !wasSimpleSearch;
        if (immediate || idCompleted) run();
        else this.timer = window.setTimeout(run, DEBOUNCE_MS);
    }

    // The instant results (file-name or direct matches, or a filter-only query's notes) ahead of the
    // search. Not over the complete results of the same query (a trailing space re-emits
    // it): that would shrink the list to these rows and lose the row the user selected.
    private showEarlyResults(query: string, source: FirstRowsSource): boolean {
        if (this.completeResultsQuery === query.trim()) return false;
        return this.showInstantResults(query, SEARCHING_REST_STATUS, source);
    }

    // Paint what can be listed without waiting (SearchOrchestrator.instantResults), with
    // `status` on a line below it. False (nothing painted) when there is nothing to list,
    // or it cannot be judged yet.
    private showInstantResults(query: string, status: string, source: FirstRowsSource): boolean {
        // Rows already listed for this query stay while its filters cannot be judged
        // (`-term`, index changing): they passed when they were painted.
        const listed = this.partialResultsQuery === query.trim() ? this.currentResults : [];
        return this.paintPartialResults(query, this.orchestrator.instantResults(query, MAX_RESULTS) ?? listed, status, source);
    }

    private paintPartialResults(query: string, matches: ScoredChunk[], status: string, source: FirstRowsSource): boolean {
        if (matches.length === 0) return false;
        // The previous query's entry must not label a click on these rows.
        this.latestSearchEntry = null;
        this.renderResults(matches, status, this.orchestrator.ordersByLastOpened(query));
        this.partialResultsQuery = query.trim();
        this.queryTimer.rowsListed(query, source, matches.length);
        return true;
    }

    // Instant results that could not be judged on the keystroke: list them as
    // soon as they are, ahead of the model load and the search, which take longer.
    private async showLateInstantResults(query: string, signal: AbortSignal): Promise<void> {
        if (this.orchestrator.instantResults(query, MAX_RESULTS) !== null) return;
        let matches: ScoredChunk[];
        try {
            matches = await this.orchestrator.lateInstantResults(query, MAX_RESULTS, signal);
        } catch (e) {
            if (signal.aborted) return;
            // Logged here: no search follows when the model fails to load.
            void this.logger.appendError('instant-results:late', e).catch(() => {});
            return;
        }
        // The typed query, not the search id: that changes only after the debounce.
        if (this.closed || this.lastQuery.trim() !== query) return;
        // Not over the complete results, new or re-emitted (see showEarlyResults).
        if (this.completeResultsQuery === query.trim()) return;
        if (this.paintPartialResults(query, matches, this.searchStatus, 'late')) return;
        // Rows kept while they could not be judged (showInstantResults) no longer pass.
        if (this.partialResultsQuery === query) this.renderStatus(this.searchStatus);
    }

    // A search state message. It never removes the instant results: they stay
    // openable while the model loads, and when it or the search fails.
    private showSearchStatus(query: string, status: string): void {
        this.searchStatus = status;
        if (!this.showInstantResults(query, status, 'late')) this.renderStatus(status);
    }

    // Reflect the query kind in the view: the "Simple search" chip and the results
    // board suppression. Called from scheduleSearch (immediate keystroke feedback)
    // and runSearch (direct callers such as tests/deep links).
    private syncSimpleSearchView(query: string): void {
        this.setSimpleSearchActive(this.orchestrator.isSimpleSearchQuery(query));
    }

    // The simple-search view state machine. Turning ON shows the chip and
    // suppresses the board so results take the full body width. Turning OFF
    // restores the board's placeholder and the chip disappears.
    private setSimpleSearchActive(active: boolean): void {
        if (this.simpleSearchActive === active) return;
        this.simpleSearchActive = active;
        this.simpleSearchChip?.toggle(active);
        this.resultBoard?.setSuppressed(active);
    }

    private async runSearch(query: string): Promise<void> {
        const id = ++this.currentSearch;
        this.searchAbort.abort();
        this.searchAbort = new AbortController();
        const { signal } = this.searchAbort;

        // Simple-search view: the indicator and board suppression do not wait for
        // the search.
        this.syncSimpleSearchView(query);

        // Half a filter is not a search for its text: the model would start for nothing.
        const unfinishedFilter = this.orchestrator.unfinishedFilterAtEnd(query);
        if (unfinishedFilter) {
            this.renderStatus(UNFINISHED_FILTER_STATUS[unfinishedFilter]);
            return;
        }

        // Model-free queries (filter-only browse, or a simple search for a
        // configured id) never wait for the model or fail because its load failed.
        const modelFree = this.orchestrator.isModelFreeQuery(query);

        this.searchStatus = SEARCHING_REST_STATUS;
        void this.showLateInstantResults(query, signal);

        // Cold-start gate. On the warm path `modelReady` is true and we skip
        // straight to "Searching…". On the cold path we show a distinct status
        // so the user knows their query is held, not lost, then await the load.
        // Whichever holds the latest `id` wins; the others bail on the stale
        // check below.
        if (!modelFree && !this.modelReady) {
            if (this.modelLoadError) {
                this.showSearchStatus(query, `Model load failed: ${this.modelLoadError.message}`);
                return;
            }
            this.showSearchStatus(query, 'Loading model… your query will run as soon as it’s ready.');
            try {
                await this.loadModel();
            } catch (e) {
                if (id !== this.currentSearch || this.closed) return;
                this.showSearchStatus(query, `Model load failed: ${e instanceof Error ? e.message : String(e)}`);
                return;
            }
            // Bail if a newer query superseded us during load OR the modal was
            // closed while we waited — either way there's nothing left to paint.
            if (id !== this.currentSearch || this.closed) return;
        }

        this.beginInFlight();
        try {
            this.searchStatus = SEARCHING_REST_STATUS;
            // A model-free search answers at once: keep the rows the keystroke painted
            // rather than paint them a second time just before the full results.
            const listed = modelFree ? this.partialResultsQuery === query : this.showEarlyResults(query, 'late');
            if (!listed) this.setSearching();
            const searchAnswered = this.queryTimer.timeSearch(query);
            const { results, entry, visitsPending } = await this.orchestrator.search(query, MAX_RESULTS, undefined, signal);
            // Stale (a newer query landed) or the modal closed mid-search — in
            // the closed case `renderResults` would otherwise paint into
            // detached DOM and (via updateSentinel) spin up a fresh
            // IntersectionObserver that onClose already ran and will never
            // disconnect.
            if (id !== this.currentSearch || this.closed) return;
            searchAnswered();
            this.latestSearchEntry = entry;
            this.latestResultsShown = results;
            this.latestSearchCompletedAt = performance.now();
            this.renderResults(results, undefined, this.orchestrator.ordersByLastOpened(query));
            this.setRowsMissVisits(visitsPending);
            this.completeResultsQuery = query.trim();
            this.queryTimer.completed(query, results.length);
        } catch (e) {
            // During the debounce of the next query `id` is still the current one.
            if (signal.aborted) return;
            if (id !== this.currentSearch || this.closed) return;
            this.showSearchStatus(query, `Error: ${e instanceof Error ? e.message : String(e)}`);
        } finally {
            this.endInFlight();
        }
    }

    private async logQueryTiming(query: string, timing: QueryTiming): Promise<void> {
        try {
            await this.logger.append({
                type: 'query-timing',
                timestamp: new Date().toISOString(),
                kind: this.orchestrator.queryKind(query),
                modelFree: this.orchestrator.isModelFreeQuery(query),
                ...timing,
            });
        } catch (e) {
            // Metrics only: never break the search over them.
            await this.logger.appendError('query-timing', e).catch(() => {});
        }
    }

    // Ref-counted "a query embed is in flight" reporting. begin before the embed/
    // search await, end in its finally; the 0↔1 edges drive onQueryInFlight so the
    // plugin holds indexing until the query genuinely completes. Counted (not a
    // bool) so a cold-path search overlapping a newer one emits one clean pair.
    private beginInFlight(): void {
        if (this.inFlight++ === 0) this.onQueryInFlight?.(true);
    }
    private endInFlight(): void {
        if (this.inFlight > 0 && --this.inFlight === 0) this.onQueryInFlight?.(false);
    }

    private renderEmpty(): void {
        if (this.indexEmpty) { this.renderNoIndex(); return; }
        this.renderResting();
    }

    // The resting state (blank query): the recent searches, then the recent files. On
    // mobile the list is as tall as the room above the keyboard and scrolls inside it,
    // like results do (see setupMobile), so a full body does not push the layout around.
    // With neither, the body collapses to nothing: the field's placeholder already says
    // what to do.
    private renderResting(): void {
        if (!this.resultsEl) return;
        this.clearRows();
        this.currentResults = [];
        this.resultsEl.removeClass('is-loading');
        this.renderRecents();
        this.listRecentFiles(this.recentFiles());
    }

    private recentFiles(): ScoredChunk[] {
        return this.orchestrator.recentFiles(MAX_RESULTS, this.activePathAtOpen);
    }

    // The files opened last, then those modified last, as ordinary result rows. Not a
    // search: no log entry, no recent search, nothing on the board. The first file is
    // selected, so Enter goes straight back to it.
    private listRecentFiles(files: ScoredChunk[]): void {
        if (files.length === 0) return;
        this.currentResults = files;
        this.listsRecentFiles = true;
        this.showsOpened = true;
        this.selectedIndex = 0;
        this.paintFirstRows(files);
    }

    // The last-opened times are up to date now (or the api came late): correct the list,
    // unless the user is already on it; the hint then says that visits are missing.
    private repaintRecentFiles(): void {
        if (this.closed || this.lastQuery.trim() || this.indexEmpty) return;
        const files = this.recentFiles();
        if (sameFiles(files, this.currentResults)) return;
        if (this.restingRowsInUse) {
            this.setRowsMissVisits(true);
            return;
        }
        if (files.length === 0) this.renderResting();
        else this.listRecentFiles(files);
    }

    // Recent searches, painted only into the resting state (an active query's
    // clearRows/renderSkeleton wipes them, so they never sit under results).
    // Each row re-runs its query through field.setQuery — the deep-link seeding
    // path — so a serialized `#tag`/`[k:v]` query re-pills and fires exactly as
    // if typed. The ✕ removes just that row; with only RECENTS_CAP stored there
    // is nothing to backfill, the list simply gets shorter.
    private renderRecents(): void {
        // State resets live in clearRows (renderResting's first step), so the
        // repaint starts from a clean mirror and can't point at a row that
        // changed or vanished.
        const items = this.recents?.list() ?? [];
        if (!this.resultsEl || items.length === 0) return;
        const box = this.resultsEl.createDiv({
            cls: 'seeker-recents',
            attr: { role: 'listbox', 'aria-label': 'Recent searches' },
        });
        for (const q of items) {
            const idx = this.recentRows.length;
            const row = box.createDiv({
                cls: 'seeker-recent',
                attr: { role: 'option', 'aria-selected': 'false' },
            });
            setIcon(row.createSpan({ cls: 'seeker-recent-icon' }), 'history');
            row.createSpan({ cls: 'seeker-recent-text', text: q });
            const remove = row.createSpan({ cls: 'seeker-recent-remove' });
            setIcon(remove, 'x');
            remove.setAttr('aria-label', 'Remove from recent searches');
            remove.addEventListener('click', e => {
                e.stopPropagation(); // don't run the row's search
                this.recents?.remove(q);
                this.renderResting();
                this.field?.focus(); // the span click blurred the editable
            });
            row.addEventListener('click', () => this.runRecentSearch(q));
            // Hover moves the selection, matching result rows: the row under the
            // pointer is the Enter target, never a stale keyboard highlight.
            row.addEventListener('mousemove', e => {
                if (!pointerMoved(e)) return;
                this.restingRowsInUse = true;
                if (!this.canNavigateRecents() || this.selectedRecent === idx) return;
                this.selectRecent(idx, false);
            });
            this.recentRows.push({ el: row, query: q });
        }
    }

    // Run a recent-search row's query: focus the field and seed it through
    // setQuery (the deep-link path), so a serialized `#tag`/`[k:v]` query
    // re-pills and fires exactly as if typed. Shared by row click and Enter.
    private runRecentSearch(query: string): void {
        this.field?.focus();
        this.field?.setQuery(query);
    }

    // Full-replace the results area with a single status line. Resets the row
    // pool + count and clears any lingering loading dim.
    private renderStatus(msg: string): void {
        if (!this.resultsEl) return;
        this.clearRows();
        this.currentResults = [];
        this.resultsEl.removeClass('is-loading');
        this.resultsEl.createDiv({ cls: 'seeker-empty', text: msg });
    }

    // Off-critical-path probe of "is anything indexed". Run once on open and re-run
    // whenever we'd otherwise show the empty-index onboarding screen, so a background
    // build that populates a freshly opened (still-empty) index self-clears the screen
    // without a reopen. Re-runnable + idempotent. A null count (store unreadable
    // mid-init) leaves the flag untouched. Only the RESTING copy is repainted — a live
    // query is left to the next keystroke's search, never stomped here.
    private async checkIndexState(): Promise<void> {
        const chunks = await this.orchestrator.indexedChunkCount();
        // The modal can close while this off-critical-path probe is still in
        // flight (it's kicked off fire-and-forget from onOpen) — don't repaint
        // a resting copy into a modal that's gone.
        if (chunks == null || this.closed) return;
        const wasEmpty = this.indexEmpty;
        this.indexEmpty = chunks === 0;
        if (this.indexEmpty === wasEmpty) return;            // verdict unchanged → nothing to repaint
        if (!this.lastQuery.trim()) this.renderEmpty();      // flip (usually empty→populated) → refresh resting copy
    }

    // Cold-start onboarding state: the index is empty (fresh install, or an evicted /
    // never-synced index), so no query can return anything. Point the user at the
    // settings reindex instead of a bare "Type to search…" / "No notes match.".
    private renderNoIndex(): void {
        if (!this.resultsEl) return;
        this.clearRows();
        this.currentResults = [];
        this.resultsEl.removeClass('is-loading');
        this.appendNoIndexNotice(this.resultsEl);
    }

    private appendNoIndexNotice(container: HTMLElement): void {
        const box = container.createDiv({ cls: 'seeker-empty seeker-noindex' });
        box.createDiv({ cls: 'seeker-noindex-title', text: 'Your vault isn’t indexed yet' });
        box.createDiv({ cls: 'seeker-empty-sub', text: 'Seeker needs to build a search index before it can find anything.' });
        box.createEl('button', { cls: 'seeker-noindex-btn mod-cta', text: 'Open Seeker settings to index' })
            .addEventListener('click', () => this.openSeekerSettings());
    }

    // Open Obsidian's settings straight to the Seek tab. `app.setting` isn't in the
    // public typings but is a stable runtime API (same access pattern as the
    // metadataCache.getTags() call in collectVaultTags). Close the modal first so the
    // two overlays don't stack.
    private openSeekerSettings(): void {
        this.close();
        const setting = (this.app as unknown as {
            setting?: { open(): void; openTabById(id: string): void };
        }).setting;
        setting?.open();
        setting?.openTabById('seeker');
    }

    // Paint (or clear) the version-stale banner from the live thunk. Empties the slot
    // first so it's idempotent: re-evaluated on each open, it shows while the index is
    // version-stale and is gone once a reindex (from Settings) heals it. CSS hides an
    // empty slot, so the common (current-index) case adds no visible chrome. The button
    // opens Seek settings (which closes this modal) — the reindex itself lives there.
    private renderIndexBanner(): void {
        if (!this.bannerSlot) return;
        this.bannerSlot.empty();
        const notice = this.getIndexNotice?.();
        if (!notice) return;
        const banner = this.bannerSlot.createDiv({ cls: 'seeker-index-banner' });
        // Calm (info) variant for the "syncing from another device" state; the default
        // warning style for the stale/action-needed state.
        banner.toggleClass('is-info', notice.tone === 'info');
        banner.createSpan({ cls: 'seeker-index-banner-msg', text: notice.message });
        // Only the action-needed banner carries the reindex affordance; the syncing
        // banner has nothing for the user to do, so it shows no button.
        if (notice.showAction) {
            banner.createEl('button', { cls: 'seeker-index-banner-btn mod-cta', text: 'Open settings' })
                .addEventListener('click', () => this.openSeekerSettings());
        }
    }

    // Loading feedback that does NOT destroy what's on screen: dim the existing
    // results in place while the next set is fetched, so a fast warm search
    // shows no flash. Only a cold search with nothing to preserve falls back to
    // a text status.
    private setSearching(): void {
        if (!this.resultsEl) return;
        if (this.rows.length > 0) this.resultsEl.addClass('is-loading');
        else this.renderSkeleton();
    }

    // Cold-search loading state: placeholder rows with a CSS shimmer, shown when
    // there are no existing results to dim. The shimmer sweep animates `transform`
    // (styles.css), so it runs on the compositor thread and keeps moving even while
    // the JS main thread is blocked by a cold index build — the freeze a static
    // "Searching…" line couldn't hide. Same treatment on every platform. Rows carry
    // `.seeker-result` for layout parity (so results swap in with no height jump);
    // pointer-events are killed in CSS so the placeholders aren't hoverable.
    private renderSkeleton(): void {
        if (!this.resultsEl) return;
        this.clearRows();
        this.currentResults = [];
        this.resultsEl.removeClass('is-loading');
        const PLACEHOLDER_ROWS = 5;
        for (let i = 0; i < PLACEHOLDER_ROWS; i++) {
            const row = this.resultsEl.createDiv({ cls: 'seeker-result seeker-skeleton' });
            row.createDiv({ cls: 'seeker-skeleton-line seeker-skeleton-title' });
            row.createDiv({ cls: 'seeker-skeleton-line seeker-skeleton-path' });
        }
    }

    // Every non-result state (resting, status, onboarding, skeleton, no matches)
    // clears the rows through here, so this is also where the results board clears.
    private clearRows(): void {
        this.resultBoard?.clear();
        this.partialResultsQuery = null;
        this.completeResultsQuery = null;
        this.rows = [];
        // The recents DOM is emptied below; drop the keyboard model's mirror too.
        this.recentRows = [];
        this.selectedRecent = null;
        this.listsRecentFiles = false;
        this.restingRowsInUse = false;
        this.setRowsMissVisits(false);
        this.shownCount = 0;
        // empty() will drop the sentinel node too; unobserve + forget it first so
        // the observer isn't left holding a detached element.
        if (this.sentinelEl) this.revealObserver?.unobserve(this.sentinelEl);
        this.sentinelEl = null;
        this.resultsEl?.empty();
    }

    // Snapshot all vault tags (lowercased, leading `#` stripped). metadataCache
    // .getTags() isn't in the public typings but is a stable runtime API.
    private collectVaultTags(): Set<string> {
        const cache = this.app.metadataCache as unknown as { getTags?: () => Record<string, number> };
        const raw = cache.getTags?.() ?? {};
        return new Set(Object.keys(raw).map(t => t.replace(/^#/, '').toLowerCase()));
    }

    // Does a `tag:` filter match any real vault tag? Same rule as the search itself.
    private tagBinds(filterTag: string): boolean {
        return [...this.vaultTagSet].some(compileTagFilter(filterTag));
    }

    // Reconcile the row pool against the new result set in place. Each slot is
    // reused: only changed text repaints, and only changed snippet markdown
    // re-renders. The orchestrator already deduped to one-per-note upstream.
    // `pendingStatus` marks a partial set (file-name matches while the search runs):
    // it shows below the rows.
    private renderResults(results: ScoredChunk[], pendingStatus?: string, showsOpened = false): void {
        const container = this.resultsEl;
        if (!container) return;
        container.removeClass('is-loading');
        // Drop any cold-start skeleton placeholders before reusing/creating real
        // rows — ensureRow appends to the container, so leftover skeletons would
        // sit above the results. (The empty-results path's clearRows() wipes them
        // too; this covers the non-empty reuse path.)
        container.querySelectorAll(':scope > .seeker-skeleton').forEach(el => el.remove());
        this.currentResults = results;
        // The caller sets the one that applies once the rows are listed.
        this.partialResultsQuery = null;
        this.completeResultsQuery = null;

        if (results.length === 0) {
            this.clearRows();
            // An empty index can't match anything — show the onboarding state, not the
            // misleading "Try removing a filter." that assumes a populated index. Re-probe
            // off the critical path so a since-populated index drops the flag (and the
            // screen, on the next render) instead of latching "not indexed" all session.
            if (this.indexEmpty) { this.renderNoIndex(); void this.checkIndexState(); return; }
            const empty = container.createDiv({ cls: 'seeker-empty' });
            empty.createDiv({ text: 'No notes match.' });
            empty.createDiv({ cls: 'seeker-empty-sub', text: mayUseModel(this.settings)
                ? 'Try removing a filter.'
                : 'Semantic search is off, so only notes with your words are listed. Turn it on, or try removing a filter.' });
            return;
        }
        // An indexed result is definitive proof the index is populated — clear any
        // stale cold-start flag so the onboarding screen can't reappear this session.
        // (A bare file-name match has no chunk_id: it proves nothing about the index.)
        if (results.some(r => r.chunk_id !== '')) this.indexEmpty = false;

        // Drop a status/empty placeholder (coming from a cold search) without
        // disturbing real rows we may be about to reuse.
        container.querySelectorAll(':scope > .seeker-empty').forEach(el => el.remove());
        // File-name matches paint straight over the resting state, with no skeleton
        // step to clear the recent searches first.
        container.querySelectorAll(':scope > .seeker-recents').forEach(el => el.remove());
        this.recentRows = [];
        this.selectedRecent = null;
        this.listsRecentFiles = false;
        this.showsOpened = showsOpened;

        this.paintFirstRows(results);
        // After the rows: they set the selection.
        this.resultBoard?.show(this.boardTilesOf(results));
        if (pendingStatus !== undefined) {
            container.createDiv({ cls: 'seeker-empty', text: pendingStatus });
            return;
        }
        // Only file-name matches came back from an empty index: say why the rest of
        // the vault is missing. Re-probe, as in the no-results branch above.
        if (this.indexEmpty) {
            this.appendNoIndexNotice(container);
            void this.checkIndexState();
        }
    }

    // One tile per fetched result, not just for the revealed rows.
    private boardTilesOf(results: readonly ScoredChunk[]): BoardTile[] {
        return boardTiles(results.map(r => r.note_path), {
            tagsOf: path => {
                const cache = this.app.metadataCache.getCache(path);
                return cache ? getAllTags(cache) ?? [] : [];
            },
            lastTouchedMs: path => this.orchestrator.lastTouchedMs(path),
            markers: this.settings.attentionMarkers,
            heatScale: this.settings.resultBoardHeatScale,
            nowMs: Date.now(),
        });
    }

    private onOpenTimesChanged(): void {
        this.repaintRecentFiles();
        // Rows that kept their place can still have a newer open time.
        const nowMs = Date.now();
        this.rows.forEach((row, i) => this.applyRowDates(row, this.currentResults[i].note_path, nowMs));
        // The recent files are rows, but no search results: they are not on the board.
        if (!this.listsRecentFiles) this.resultBoard?.repaint(this.boardTilesOf(this.currentResults));
    }

    // Only the first page is painted now; the rest reveal on scroll. Rows are
    // reused in place by index, so re-running a query that still has ≥PAGE_SIZE
    // hits repaints those slots rather than flashing.
    private paintFirstRows(results: readonly ScoredChunk[]): void {
        this.shownCount = Math.min(PAGE_SIZE, results.length);
        // One clock read per render: every row's "time ago" shares one `now`.
        const nowMs = Date.now();
        for (let i = 0; i < this.shownCount; i++) {
            this.applyRow(this.ensureRow(i), results[i], i + 1, nowMs);
        }
        while (this.rows.length > this.shownCount) {
            this.rows.pop()?.el.remove();
        }

        // A taller first row raises the window's minimum height. Before the selection
        // scrolls into view, which would otherwise scroll in the old, too low list.
        this.windowFrame?.refresh();
        // Keep the selection in range (clamp toward the top), then paint it.
        this.selectedIndex = Math.min(Math.max(0, this.selectedIndex), this.shownCount - 1);
        this.applySelection();
        this.updateSentinel();
    }

    // Grow the rendered window. Each call appends at least one PAGE_SIZE batch
    // (more if `target` demands it, e.g. a keyboard jump), capped at the fetched
    // result count. New rows append after the sentinel; updateSentinel then moves
    // the sentinel back to the tail — all synchronous, so no intermediate paint.
    private revealMore(target = 0): void {
        if (this.shownCount >= this.currentResults.length) return;
        const next = Math.min(
            Math.max(target, this.shownCount + PAGE_SIZE),
            this.currentResults.length,
        );
        const nowMs = Date.now();
        for (let i = this.shownCount; i < next; i++) {
            this.applyRow(this.ensureRow(i), this.currentResults[i], i + 1, nowMs);
        }
        this.shownCount = next;
        this.updateSentinel();
    }

    // Maintain the tail sentinel that drives infinite scroll. When more rows
    // remain, ensure a sentinel exists, sits last, and is observed; when the
    // window has reached the full result set, retire it so the observer goes
    // quiet.
    private updateSentinel(): void {
        const container = this.resultsEl;
        if (!container) return;
        if (this.shownCount >= this.currentResults.length) {
            if (this.sentinelEl) {
                this.revealObserver?.unobserve(this.sentinelEl);
                this.sentinelEl.remove();
                this.sentinelEl = null;
            }
            return;
        }
        if (!this.sentinelEl) {
            this.sentinelEl = container.createDiv({ cls: 'seeker-load-sentinel' });
        } else {
            container.appendChild(this.sentinelEl); // keep last, after freshly appended rows
        }
        this.ensureRevealObserver();
        // Observed afresh, which always reports once: a sentinel still in view after its
        // page was added reports no change, and a tall window would stop short of full.
        this.revealObserver?.unobserve(this.sentinelEl);
        this.revealObserver?.observe(this.sentinelEl);
    }

    private ensureRevealObserver(): void {
        if (this.revealObserver || !this.resultsEl) return;
        // root = the scrolling results list; the bottom margin pre-loads the next
        // page before the sentinel is actually on screen. Callbacks fire async
        // (next frame), so a cascade of reveals is naturally paced one page/frame
        // until the sentinel is pushed out of the margin band — never a sync loop.
        this.revealObserver = new IntersectionObserver(
            entries => { if (entries.some(e => e.isIntersecting)) this.revealMore(); },
            { root: this.resultsEl, rootMargin: `0px 0px ${REVEAL_MARGIN_PX}px 0px` },
        );
    }

    // Return the row at slot `i`, creating its DOM scaffold on first use. The
    // click handler is bound once and reads the row's live `data`/`rank`. Hover
    // moves the selection. Clicks on a rendered link inside the snippet fall
    // through to Obsidian's own link handler.
    private ensureRow(i: number): SeekerResultRow {
        const existing = this.rows[i];
        if (existing) return existing;

        const el = this.resultsEl!.createDiv({ cls: 'seeker-result' });
        const top = el.createDiv({ cls: 'seeker-result-top' });
        const row: SeekerResultRow = {
            el,
            titleEl: top.createDiv({ cls: 'seeker-result-title' }),
            // Own line under the title (parented to `el`, created before the
            // breadcrumb): in the title line it squeezed the title in a narrow list.
            directEl: el.createDiv({ cls: 'seeker-result-direct' }),
            // Breadcrumb is parented to `el` (not `top`) so it drops onto its own
            // line below the title instead of competing for the title's horizontal
            // space and forcing a truncating ellipsis. Created after `top` (and the
            // direct-match badge) → sits under the title, above the snippet.
            breadcrumbEl: el.createDiv({ cls: 'seeker-result-path' }),
            // Sits under the breadcrumb, above the snippet — "in: <Note>" for an
            // image result. Plain text (a note NAME, not markdown), so no renderer.
            referrerEl: el.createDiv({ cls: 'seeker-result-in' }),
            snippetEl: el.createDiv({ cls: 'seeker-result-snippet' }),
            metaEl: el.createDiv({ cls: 'seeker-result-meta' }),
            scoreEl: el.createDiv({ cls: 'seeker-result-score' }),
            datesEl: el.createDiv({ cls: 'seeker-result-dates' }),
            // In the title line (after the title) rather than absolutely placed
            // at the row's top-right corner, which the dates column now owns.
            keycapEl: top.createEl('kbd', { cls: 'seeker-result-kbd', text: '↵' }),
            data: null as unknown as ScoredChunk,
            rank: i + 1,
            lastSnippet: '\0', // sentinel ≠ any real snippet so first apply renders
            lastCrumb: '\0',   // same sentinel for the breadcrumb
            lastReferrer: '\0', // same sentinel for the "in: <Note>" line
        };
        el.addEventListener('click', e => {
            if ((e.target as HTMLElement).closest('a')) return;
            this.activateResult(row.data, this.rows.indexOf(row) + 1, e);
        });
        el.addEventListener('mousemove', e => {
            if (this.listsRecentFiles) {
                // The window opened under a resting pointer: Enter must still open the
                // first file, not the one that happens to be there.
                if (!pointerMoved(e)) return;
                this.restingRowsInUse = true;
            }
            const idx = this.rows.indexOf(row);
            // Hover paints the selection but must NOT scroll: applySelection's
            // scroll-into-view would shift content under the stationary cursor,
            // firing a synthetic mousemove on the next row → scroll → repeat,
            // an edge-parked feedback loop that looks like the list creeping on
            // its own. Keyboard nav still scrolls (it can target off-screen).
            if (idx !== this.selectedIndex || this.selectedRecent !== null) this.selectRow(idx, false);
        });
        this.rows[i] = row;
        return row;
    }

    // Update one row's contents to a result, repainting only what changed.
    private applyRow(row: SeekerResultRow, r: ScoredChunk, rank: number, nowMs: number): void {
        row.data = r;
        row.rank = rank;

        const title = noteTitle(r.note_path);
        if (row.titleEl.textContent !== title) row.titleEl.setText(title);

        // Heading-path breadcrumb: `› Agenda › Intern pgm` (empty for a
        // whole-note / pre-heading chunk). Rendered as MARKDOWN, not plain text,
        // so a heading that is itself a link — an external `[Review…](https://…)`
        // or a `[[wikilink]]` — shows as a real Obsidian link with the box glyph +
        // underline the user's appearance settings define, exactly as on the page
        // (a bare setText left the `[text](url)` source showing). The per-segment
        // `› ` prefix doubles as a guard against a heading that starts with block
        // markdown (`1.`, `#`) being parsed as a list/heading. Skipped when the
        // path is unchanged (async render is comparatively costly).
        const crumb = (r.heading_path ?? []).map(s => `› ${s}`).join(' ');
        if (crumb !== row.lastCrumb) {
            row.lastCrumb = crumb;
            row.breadcrumbEl.empty();
            if (crumb) {
                // Fresh wrapper (as the snippet does) so a late async append from a
                // superseded row lands on a detached node, never another row's line.
                const wrap = row.breadcrumbEl.createDiv();
                MarkdownRenderer.render(this.app, crumb, wrap, r.note_path, this.markdownComponent)
                    .catch(() => wrap.setText(crumb));
            }
        }
        row.breadcrumbEl.toggle(crumb.length > 0);

        // "in: <Note>" line for an image result referenced by exactly one note
        // (§12 D5) — resolved at render time from resolvedLinks, nothing stored in
        // the index. Empty (and hidden) for a note/base/canvas result or an image
        // with zero/several referrers. Reconciled like the breadcrumb.
        const referrer = this.imageReferrerLine(r.note_path);
        if (referrer !== row.lastReferrer) {
            row.lastReferrer = referrer;
            row.referrerEl.setText(referrer);
            row.referrerEl.toggle(referrer.length > 0);
        }

        // Meta line: `created <date> · #tag #tag`. Rebuilt only when it changes.
        const created = fmtCreated(r.metadata?.created ?? null);
        const tags = r.metadata?.tags ?? [];
        const metaSig = created + '|' + tags.join(',');
        if (row.metaEl.dataset.sig !== metaSig) {
            row.metaEl.dataset.sig = metaSig;
            row.metaEl.empty();
            if (created) {
                const c = row.metaEl.createSpan({ cls: 'seeker-meta-created' });
                c.createSpan({ cls: 'seeker-meta-lbl', text: 'created ' });
                c.appendText(created);
            }
            if (created && tags.length) row.metaEl.createSpan({ cls: 'seeker-meta-dot', text: '·' });
            for (const t of tags) row.metaEl.createSpan({ cls: 'seeker-meta-tag', text: `#${t}` });
            row.metaEl.toggle(created.length > 0 || tags.length > 0);
        }

        this.applyRowDates(row, r.note_path, nowMs);
        this.applyRowBadge(row, r);

        // Score line, gated on the Display scores setting. Shows the calibrated
        // "Matching %" (the headline relevance read) plus the two ranking bonuses
        // it EXCLUDES — recency and title boost — so a rank-vs-strength divergence
        // stays legible at a glance.
        const conf = r.ranking_signals.confidence;
        const strength = matchStrength(
            conf, r.ranking_signals.bm25, this.settings.denseWeight, r.lexicalOnly);
        // A filter-only / browse query (no free text) has nothing to "match"
        // against — suppress the score entirely rather than score a non-match.
        const hasTextQuery = (this.latestSearchEntry?.cleanedQuery ?? '').trim().length > 0;
        // Below MATCH_STRENGTH_MIN_NOTES notes the dense background is too sparse to
        // calibrate (the settings toggle is disabled there too). strength == null
        // means the corpus isn't calibrated yet → hide the line, no rank fallback.
        const scoresMeaningful = this.app.vault.getMarkdownFiles().length >= MATCH_STRENGTH_MIN_NOTES;
        // A direct-match, file-name or mention row is ranked by its match, not a
        // score (a pinned/mention-only row has none): its badge replaces the line.
        if (!r.directMatch && !r.mention && !r.fileNameMatch && this.settings.showScores && scoresMeaningful && hasTextQuery && strength != null) {
            // Title shown as a normalized [0,1] match strength (1 = full known-item
            // title match), mirroring how recency renders its raw signal rather than
            // the weighted contribution that enters `final`.
            //
            // Both must read 0.00 when their bonus is Off, but they get there by
            // OPPOSITE routes, because ranking_signals is not uniform: title_boost is
            // stored WEIGHTED (navTitleBoost · coverage) while recency is stored RAW
            // (computeRecencyScore is date-only and never sees recencyEpsilon). So:
            //   · title   — titleNavCoverage divides the weight back out, and GUARDS
            //               navTitleBoost > 0 first. Off already stores title_boost 0,
            //               so the guard is what stops 0/0 → the row rendering the
            //               string "title NaN". It is load-bearing, not a formality.
            //   · recency — no weight to divide out and no natural zero, so gate the
            //               display on epsilon explicitly. Without this the row shows a
            //               live-looking half-life score for a term multiplied by zero.
            // Raw is the right thing to STORE: the NDJSON trace and click log consume
            // these signals for offline epsilon A/Bs, which need the unweighted value.
            // The display is the only layer that owes the user a "why this rank".
            const titleStrength = this.titleCoverage(r);
            const recencyStrength = this.settings.recencyEpsilon > 0 ? r.ranking_signals.recency : 0;
            const label = `Matching ${Math.round(strength * 100)}%`
                + ` · recency ${recencyStrength.toFixed(2)}`
                + ` · title ${titleStrength.toFixed(2)}`;
            if (row.scoreEl.textContent !== label) row.scoreEl.setText(label);
            row.scoreEl.show();
        } else {
            row.scoreEl.hide();
        }

        const snippet = sanitizeSnippet(r.snippet ?? '');
        if (snippet === row.lastSnippet) return; // unchanged — skip the markdown re-render
        row.lastSnippet = snippet;
        row.snippetEl.empty();
        row.snippetEl.toggle(snippet.length > 0);
        if (!snippet) return;

        // Render into a fresh wrapper rather than snippetEl directly: if a later
        // search supersedes this row and empty()s snippetEl, this (now detached)
        // wrapper absorbs any late async append, so results never interleave.
        // Term marks are applied to the RENDERED DOM afterwards (text-node walk)
        // — injecting mark syntax into the snippet STRING would corrupt any
        // markdown construct it lands inside.
        const wrapper = row.snippetEl.createDiv();
        MarkdownRenderer.render(this.app, snippet, wrapper, r.note_path, this.markdownComponent)
            .then(() => {
                const re = this.snippetMarkRe();
                if (re) decorateSnippetMarks(wrapper, re);
            })
            .catch(() => wrapper.setText(snippet));
    }

    // Mark a pinned row (accent bar + "Direct match · …" or "File name match"
    // badge) or a simple-search mention (quieter bar + "Mentions …" badge); cleared
    // on a regular row, since rows are reused across searches.
    private applyRowBadge(row: SeekerResultRow, r: ScoredChunk): void {
        const badge = r.directMatch ? { label: directMatchLabel(r.directMatch), tooltip: directMatchTooltip(r.directMatch) }
            : r.fileNameMatch ? { label: FILE_NAME_MATCH_LABEL, tooltip: FILE_NAME_MATCH_TOOLTIP }
            : r.mention !== undefined ? { label: mentionLabel(r.mention), tooltip: mentionTooltip(r.mention) }
            : null;
        const pinned = r.directMatch !== undefined || r.fileNameMatch === true;
        row.el.toggleClass('is-direct-match', pinned);
        row.el.toggleClass('is-mention', !pinned && badge !== null);
        row.directEl.toggle(badge !== null);
        const label = badge?.label ?? '';
        if (row.directEl.textContent !== label) row.directEl.setText(label);
        if (badge) row.directEl.setAttr('title', badge.tooltip);
        else row.directEl.removeAttribute('title');
    }

    // Paint the row's Opened / Modified / Created column. Modified and Created are LIVE file stats (not
    // the index: the stored chunk has no ctime, and mtime there can lag an
    // unindexed edit); Opened is there only when it orders the rows (showsOpened). Hidden when the path no longer resolves to a file.
    // Visible text is relative to `nowMs` (one per render, no live ticking);
    // the tooltip carries the precise local ISO 8601 value.
    private applyRowDates(row: SeekerResultRow, notePath: string, nowMs: number): void {
        const file = this.app.vault.getAbstractFileByPath(notePath);
        const stat = file instanceof TFile ? file.stat : null;
        // ctime 0 = the platform reported no creation time; omit, never 1970.
        const hasCreated = stat !== null && stat.ctime > 0;
        const modifiedAgo = stat ? formatTimeAgo(stat.mtime, nowMs) : '';
        const createdAgo = hasCreated ? formatTimeAgo(stat.ctime, nowMs) : '';
        const openedMs = stat && this.showsOpened ? this.orchestrator.lastOpenedMs(notePath) : undefined;
        const openedAgo = openedMs === undefined ? '' : formatTimeAgo(openedMs, nowMs);
        const sig = stat ? `${openedMs}|${openedAgo}|${stat.mtime}|${stat.ctime}|${modifiedAgo}|${createdAgo}` : '';
        if (row.datesEl.dataset.sig === sig) return;
        row.datesEl.dataset.sig = sig;
        row.datesEl.empty();
        row.datesEl.toggle(stat !== null);
        if (!stat) return;
        const line = (label: string, tooltipLead: string, epochMs: number, ago: string) => {
            const iso = formatLocalIsoWithOffset(epochMs);
            const el = row.datesEl.createDiv({ cls: 'seeker-result-date', attr: { title: `${tooltipLead}: ${iso}` } });
            el.createSpan({ cls: 'seeker-result-date-lbl', text: label });
            el.createEl('time', { cls: 'seeker-result-date-val', text: ago, attr: { datetime: iso } });
        };
        // Tooltips say these are FILE times: the meta line's `created` is the
        // note's frontmatter property, which can differ (e.g. a copied note).
        // First: it is what the rows are ordered by.
        if (openedMs !== undefined) line('Opened', 'File last opened', openedMs, openedAgo);
        line('Modified', 'File last modified', stat.mtime, modifiedAgo);
        if (hasCreated) line('Created', 'File created on this device', stat.ctime, createdAgo);
    }

    // The mark matcher for the current query (see snippetMarkCache). Same term
    // prep as the window chooser in search.ts — seekerTokenize + processQueryTerm
    // with raw+processed alternates — so what gets marked is exactly the
    // vocabulary that chose the window.
    private snippetMarkRe(): RegExp | null {
        const query = this.latestSearchEntry?.cleanedQuery ?? '';
        if (this.snippetMarkCache?.query !== query) {
            this.snippetMarkCache = {
                query,
                re: query.trim() ? markPattern(buildPassageTerms(query, () => 0)) : null,
            };
        }
        return this.snippetMarkCache.re;
    }

    // A pointer click on a result — its row or its tile on the results board. Shift+click
    // inserts a wiki link to it (the pointer twin of Shift+Enter); ⌘/Ctrl+click
    // alt-opens. ⌘/Ctrl wins if both are held — fan-out is the more deliberate gesture.
    private activateResult(r: ScoredChunk, rank: number, e: MouseEvent): void {
        if (e.shiftKey && !e.metaKey && !e.ctrlKey) {
            this.insertResultLink(r);
            return;
        }
        void this.openResult(r, rank, e.metaKey || e.ctrlKey);
    }

    // ---- keyboard selection model ----

    // Hovering a tile of the results board selects its row, revealing it first when
    // it sits past the infinite-scroll window, and scrolls it into view. Scrolling is safe
    // here (unlike row hover): the pointer is over the board, not the moving list.
    private selectFromBoard(index: number): void {
        if (index === this.selectedIndex || index >= this.currentResults.length) return;
        if (index >= this.shownCount) this.revealMore(index + 1);
        this.selectedIndex = index;
        this.applySelection();
    }

    private moveSelection(dir: 1 | -1): void {
        this.restingRowsInUse = true;
        // Resting state: the recent searches and the files below them are one list.
        if (this.canNavigateRecents() && this.moveThroughRecents(dir)) return;
        if (this.currentResults.length === 0) return;
        const next = Math.min(Math.max(0, this.selectedIndex + dir), this.currentResults.length - 1);
        if (next === this.selectedIndex) return;
        // Arrowing into the not-yet-rendered window pulls the next page in first,
        // so keyboard users reach all MAX_RESULTS rows without touching the mouse.
        if (next >= this.shownCount) this.revealMore(next + 1);
        this.selectedIndex = next;
        this.applySelection();
    }

    // ↑/↓ on the recent-search rows, clamped at the top. Returns false when the step is
    // between two files. ↓ from the last one goes to the first file, ↑ from the first file
    // to the last one. With no files listed nothing is selected at first: ↓ then enters at
    // the first row and ↑ at the last.
    private moveThroughRecents(dir: 1 | -1): boolean {
        const last = this.recentRows.length - 1;
        const hasFiles = this.currentResults.length > 0;
        const from = this.selectedRecent;
        if (from === null) {
            if (hasFiles && (dir === 1 || this.selectedIndex > 0)) return false;
            this.selectRecent(dir === 1 ? 0 : last);
        } else if (hasFiles && from + dir > last) {
            this.selectRow(0);
        } else {
            this.selectRecent(Math.min(Math.max(0, from + dir), last));
        }
        return true;
    }

    private selectRecent(index: number, scroll = true): void {
        this.selectedRecent = index;
        this.applySelection(false);
        this.applyRecentSelection();
        if (scroll) this.scrollToRow(this.recentRows[index].el);
    }

    private selectRow(index: number, scroll = true): void {
        this.selectedIndex = index;
        this.clearRecentSelection();
        this.applySelection(scroll);
    }

    // Recent rows are keyboard-navigable only in the resting state: blank query, no
    // search results, and rows painted. Guards against arrowing into stale rows
    // during the debounce right after typing.
    private canNavigateRecents(): boolean {
        return this.lastQuery.trim() === ''
            && (this.currentResults.length === 0 || this.listsRecentFiles)
            && this.recentRows.length > 0;
    }

    // Drop the recent keyboard highlight (the query became non-empty). The DOM
    // rows stay until the debounced search repaints, but they are no longer a
    // keyboard target.
    private clearRecentSelection(): void {
        if (this.selectedRecent == null) return;
        this.selectedRecent = null;
        this.applyRecentSelection();
    }

    // Paint the recent-row selection (visible class + ARIA state). The query
    // field keeps DOM focus; rows are not focusable, the same logical-selection
    // pattern as keyboard-selected pills.
    private applyRecentSelection(): void {
        this.recentRows.forEach((row, i) => {
            const sel = i === this.selectedRecent;
            row.el.toggleClass('is-selected', sel);
            row.el.setAttr('aria-selected', String(sel));
        });
    }

    // Paint the selected row (class; CSS shows its ↵ keycap) and, when `scroll`, keep it in
    // view. Manual scroll math against the list's scrollTop/clientHeight, NOT
    // scrollIntoView (which would also scroll the whole modal/page). Hover passes
    // scroll=false to avoid a mousemove↔scroll feedback loop (see the row's
    // mousemove handler); keyboard nav leaves it on to chase off-screen rows.
    private applySelection(scroll = true): void {
        this.rows.forEach((row, i) => {
            const sel = i === this.selectedIndex && this.selectedRecent === null;
            row.el.toggleClass('is-selected', sel);
        });
        this.resultBoard?.setSelected(this.selectedIndex);
        const row = this.rows[this.selectedIndex];
        if (scroll && row) this.scrollToRow(row.el);
    }

    private scrollToRow(el: HTMLElement): void {
        const list = this.resultsEl;
        if (!list) return;
        const rt = el.offsetTop;
        const rb = rt + el.offsetHeight;
        if (rt < list.scrollTop) list.scrollTop = rt - 6;
        else if (rb > list.scrollTop + list.clientHeight) list.scrollTop = rb - list.clientHeight + 6;
    }

    private openSelected(newTab: boolean): void {
        // Resting state: Enter re-runs the keyboard-selected recent search (same
        // effect as clicking its row), not a file.
        if (this.canNavigateRecents() && this.selectedRecent != null) {
            const recent = this.recentRows[this.selectedRecent];
            if (recent) { this.runRecentSearch(recent.query); return; }
        }
        const r = this.currentResults[this.selectedIndex];
        if (r) void this.openResult(r, this.selectedIndex + 1, newTab);
    }

    // The alt-open destination (⌘/Ctrl+Enter / ⌘/Ctrl+click): the user's
    // Display choice, coerced to 'tab' on mobile — phones have no splits or
    // popout windows, and no modifier keys to reach the alt path anyway; the
    // guard covers a desktop 'split'/'window' choice arriving via synced
    // data.json (e.g. an iPad hardware keyboard sending ⌘↵).
    private altOpenTarget(): 'tab' | 'split' | 'window' {
        return Platform.isMobile ? 'tab' : this.settings.altOpenLocation;
    }

    // Shift+Enter: insert a wiki link to the keyboard-selected result at the
    // active editor cursor instead of opening it. Deliberately no alias — see
    // insert-link.ts. Desktop-only (the query field never routes the hotkey
    // on mobile).
    private insertSelectedLink(): void {
        // A recent search is selected: it has no file to link to.
        if (this.selectedRecent !== null) return;
        const r = this.currentResults[this.selectedIndex];
        if (r) this.insertResultLink(r);
    }

    // Shared by Shift+Enter (selected row) and Shift+click (clicked row — which
    // may differ from the keyboard selection, so the row's own data is passed).
    private insertResultLink(r: ScoredChunk): void {
        const file = this.app.vault.getAbstractFileByPath(r.note_path);
        if (!(file instanceof TFile) || !isInsertableFile(file)) {
            new Notice('Seeker: cannot insert a link to this result');
            return;
        }

        // The link target mirrors what a plain click on this row would do
        // (openResult): a title-nav result opens at the top of the doc → bare
        // [[Note]]; anything else jumps to the matched section → [[Note#Section]].
        // A canvas result never carries a subpath (resolveInsertLinkSubpath).
        const titleNav = isTitleNav(r, this.settings.navTitleBoost);
        const link = buildNoteLink(this.app, file, {
            subpath: resolveInsertLinkSubpath(file, r.heading_path, titleNav),
        });

        const result = insertLinkInEditor(this.app, link);
        if (!result.ok) {
            new Notice('Seeker: no active editor');
            return;
        }
        this.close();
    }

    // Mod+N: a note named after the typed words (new-note.ts). The window closes only
    // once the note exists, so a failure keeps the query.
    private async createNoteFromQuery(): Promise<void> {
        // A key repeat must not create a second "Untitled" note.
        if (this.creatingNote) return;
        this.creatingNote = true;
        try {
            const { file, untitled } = await findOrCreateNote(this.app, this.lastQuery);
            this.close();
            // rename:'all' selects the title, as Obsidian's own new note does.
            await this.app.workspace.getLeaf(false).openFile(file, {
                state: { mode: 'source' },
                eState: untitled ? { rename: 'all' } : { focus: true },
            });
        } catch (e) {
            new Notice(`Seeker: could not create the note. ${e instanceof Error ? e.message : String(e)}`);
            void this.logger.appendError('new-note', e).catch(() => {});
        } finally {
            this.creatingNote = false;
        }
    }

    // Record the current query into recent searches. Called on the two
    // commitment signals — opening a result, and closing the modal with
    // results showing — never on debounced keystroke prefixes. lastQuery is
    // the field's serialized string, so committed pills round-trip.
    private captureRecent(): void {
        const q = this.lastQuery.trim();
        if (q) this.recents?.push(q);
    }

    private titleCoverage(r: ScoredChunk): number {
        return titleNavCoverage(r, this.settings.navTitleBoost);
    }

    private async openResult(r: ScoredChunk, rank: number, newTab: boolean): Promise<void> {
        // Known-item lookup? See TITLE_NAV_COVERAGE_MIN. Decided up front so the
        // click log records which open behavior the user actually got.
        const titleNav = isTitleNav(r, this.settings.navTitleBoost);

        // Emit click event BEFORE opening the file — the file-open switches
        // workspace state and might cancel pending work. We don't await the
        // logger write so click latency stays imperceptible.
        this.emitClick(r, rank, titleNav);
        this.captureRecent();

        const file = this.app.vault.getAbstractFileByPath(r.note_path);
        if (!(file instanceof TFile)) return;

        // A .base is a saved query/view, not editable text. Skip the markdown
        // highlight + scroll path (buildMatchHighlight/scrollLeafToChunk assume a
        // text editor) and drive the Bases view directly: the matched view name
        // rides in heading_path (chunkBase puts it there), so we land on that exact
        // view. A base-level chunk (empty heading_path) has no viewName, so the
        // Bases view opens its default/last-used view. Mirrors the markdown path's
        // modal semantics: a background alt-open leaf keeps the modal open +
        // focused; a plain open takes the active tab and dismisses.
        if (file.extension === 'base') {
            // A file-name match targets the file, not the view its chunk came from.
            const viewName = r.fileNameMatch ? undefined : r.heading_path?.[r.heading_path.length - 1];
            const state: Record<string, unknown> = viewName ? { file: file.path, viewName } : { file: file.path };
            if (newTab) {
                const leaf = this.app.workspace.getLeaf(this.altOpenTarget());
                await leaf.setViewState({ type: 'bases', active: false, state });
                this.field?.focus();
                return;
            }
            const leaf = this.app.workspace.getLeaf(false);
            await leaf.setViewState({ type: 'bases', active: true, state });
            this.close();
            return;
        }

        // A .canvas is JSON, not editable text — same skip of the markdown
        // highlight/scroll path as .base. The canvas ALWAYS opens (public
        // openFile); a long-card chunk additionally zooms to its node on a
        // best-effort basis (canvas-open.ts). Modal semantics mirror the
        // markdown path: background alt-open keeps the modal open + focused,
        // plain open dismisses.
        if (file.extension === 'canvas') {
            const leaf = newTab
                ? this.app.workspace.getLeaf(this.altOpenTarget())
                : this.app.workspace.getLeaf(false);
            // A file-name match targets the whole canvas, not the matched card.
            const nodeId = r.fileNameMatch ? undefined : r.canvas_node_id;
            await this.canvasOpener.open(leaf, file, nodeId, !newTab);
            if (newTab) this.field?.focus();
            else this.close();
            return;
        }

        // An image result matched on its OCR text — no editable text of its own,
        // so skip the markdown highlight/scroll path like .base/.canvas. Where it
        // lands is resolved at open time from resolvedLinks (image-open.ts §2a/§9
        // Q2): exactly one referring note → that note, best-effort scrolled to the
        // embed; zero or several → the image itself. Modal semantics mirror the
        // markdown path: background alt-open keeps the modal open + focused, plain
        // open dismisses.
        if (isIndexableImageExtension(file.extension)) {
            const target = await this.resolveImageTarget(file);
            const leaf = newTab
                ? this.app.workspace.getLeaf(this.altOpenTarget())
                : this.app.workspace.getLeaf(false);
            await this.imageOpener.open(leaf, file, target, !newTab);
            if (newTab) this.field?.focus();
            else this.close();
            return;
        }

        // Native search-style highlight of the matched terms (same transient
        // flash core Search uses), passed via ephemeral state on the open call.
        // A title-nav open skips it entirely: the match eState makes the view
        // scroll to its first range (chunk-windowed, i.e. mid-doc), which would
        // race the top-of-doc landing — and a known-item open wants the plain
        // wikilink/Quick-Switcher feel anyway, not a passage flash.
        const eState = titleNav ? undefined : await this.buildMatchHighlight(file, r);

        if (newTab) {
            // ⌘/Ctrl+Enter or ⌘/Ctrl+click → open in a BACKGROUND leaf (a new
            // tab by default; a split or popout window via the altOpenLocation
            // Display setting) and KEEP the modal open + focused, so the user
            // can fan out several results in one session without the modal
            // dismissing on them. `active: false` is what stops the new leaf
            // from stealing focus away from the search field (a popout window
            // may still take OS focus — that's the window manager, not us).
            const leaf = this.app.workspace.getLeaf(this.altOpenTarget());
            await leaf.openFile(file, { active: false, eState });
            if (titleNav) this.scrollLeafToTop(leaf);
            else this.scrollLeafToChunk(leaf, r);
            this.field?.focus();
            return;
        }

        // Plain open (Enter / click): replace the active tab and dismiss.
        const leaf = this.app.workspace.getLeaf(false);
        await leaf.openFile(file, { eState });
        if (titleNav) this.scrollLeafToTop(leaf);
        else this.scrollLeafToChunk(leaf, r);
        this.close();
    }

    // The vault's reverse-link map (source note → { target → count }). Read fresh
    // on each use so a link added/removed since the modal opened is reflected —
    // the index stores nothing about referrers (§2a). Untyped in the slice we read
    // (resolvedLinks is public, but the cast keeps the tests' minimal app happy).
    private resolvedLinks(): Record<string, Record<string, number>> {
        return (this.app.metadataCache as unknown as {
            resolvedLinks?: Record<string, Record<string, number>>;
        }).resolvedLinks ?? {};
    }

    // The single note that references `imagePath`, or null when zero or several
    // do. Used both to decide where an image result opens and to render the
    // "in: <Note>" line — one reverse scan of resolvedLinks either way.
    private soleReferrer(imagePath: string): string | null {
        const referrers = referrersOf(imagePath, this.resolvedLinks());
        return referrers.length === 1 ? referrers[0] : null;
    }

    // "in: <Note>" for an image result referenced by exactly one note; '' for a
    // non-image result or an image with zero/several referrers (the render caller
    // uses '' to hide the line).
    private imageReferrerLine(notePath: string): string {
        if (!isIndexableImagePath(notePath)) return '';
        const referrer = this.soleReferrer(notePath);
        return referrer ? `in: ${noteTitle(referrer)}` : '';
    }

    // Resolve an image click into an open target (image-open.ts): the sole
    // referring note scrolled to its embed line, or the image itself. Reading the
    // note text (to locate the embed) is the one async step; a read failure just
    // drops the scroll (note still opens).
    private async resolveImageTarget(image: TFile): Promise<ImageOpenTarget> {
        const referrer = this.soleReferrer(image.path);
        if (!referrer) return { kind: 'image' };
        const noteFile = this.app.vault.getAbstractFileByPath(referrer);
        if (!(noteFile instanceof TFile)) return { kind: 'image' };
        let line: number | null = null;
        try {
            line = embedLineFor(await this.app.vault.cachedRead(noteFile), image.path);
        } catch { /* unreadable note: open it anyway, no scroll */ }
        return { kind: 'note', note: noteFile, line };
    }

    // Build the ephemeral-state `match` payload Obsidian's view layer uses to
    // paint the transient search highlight. `match.matches` are [from,to] char
    // offsets into `match.content` (the full note text) — the same contract
    // core Search and heading-link navigation rely on (untyped in the public
    // API, hence the `Record<string,unknown>` return). Returns undefined when
    // there's nothing to highlight so the open call falls back to plain nav.
    //
    // Chunks store only start_line (no char offset), so we resolve the chunk's
    // first-line offset here and flash EVERY query-token occurrence in the
    // chunk window (buildHighlightRanges). All-occurrences is what keeps the
    // flash consistent with the snippet now that the snippet window is chosen
    // by passage scoring (passage.ts): the passage shown may contain a LATER
    // occurrence than the chunk's first.
    private async buildMatchHighlight(file: TFile, r: ScoredChunk): Promise<Record<string, unknown> | undefined> {
        if (r.start_line <= 0) return undefined;
        const tokens = (this.latestSearchEntry?.cleanedQuery ?? '')
            .toLowerCase().split(/\s+/).filter(Boolean);
        if (tokens.length === 0) return undefined;

        const content = await this.app.vault.cachedRead(file);

        // Walk to the char offset of the chunk's first line (start_line is 1-based).
        let lineStart = 0;
        for (let i = 0; i < r.start_line - 1; i++) {
            const nl = content.indexOf('\n', lineStart);
            if (nl === -1) { lineStart = content.length; break; }
            lineStart = nl + 1;
        }
        // Bound the search to the chunk body (+slack for snippet trailing context)
        // so we never highlight a same-token hit elsewhere in the note.
        const windowEnd = Math.min(content.length, lineStart + r.content.length + 200);

        // Find + order the highlight ranges over a markup-masked view of the note
        // (word-boundary match per query token, stopwords/single-chars skipped via
        // the SAME ENGLISH_STOPWORDS set BM25 uses; see ./highlight). buildHighlight-
        // Ranges returns them sorted ascending & disjoint — required because eState's
        // CodeMirror RangeSet mis-paints out-of-order ranges, which is exactly what
        // happens when a later query token matches EARLIER in the note than an
        // earlier token (a term that also appears in the title or an intro line).
        const matches = buildHighlightRanges(content, tokens, lineStart, windowEnd, ENGLISH_STOPWORDS);
        if (matches.length === 0) return undefined;
        return { match: { content, matches } };
    }

    // Move the leaf's editor cursor to the matched chunk's start line and scroll
    // it into view. Works on a background (active: false) leaf too, so a fanned-
    // out new tab still lands on the right chunk.
    private scrollLeafToChunk(leaf: { view: unknown }, r: ScoredChunk): void {
        const view = leaf.view;
        if (view instanceof MarkdownView && r.start_line > 0) {
            const editor = view.editor;
            editor.setCursor({ line: Math.max(0, r.start_line - 1), ch: 0 });
            editor.scrollIntoView({
                from: { line: r.start_line - 1, ch: 0 },
                to: { line: r.end_line, ch: 0 },
            }, true);
        }
    }

    // Title-nav open: land at the very top of the note. Obsidian restores each
    // file's last scroll position on open, so merely NOT scrolling to the chunk
    // would leave a previously-read note wherever the user left it — the top
    // landing has to be pinned explicitly, same mechanism as scrollLeafToChunk.
    private scrollLeafToTop(leaf: { view: unknown }): void {
        const view = leaf.view;
        if (view instanceof MarkdownView) {
            const editor = view.editor;
            editor.setCursor({ line: 0, ch: 0 });
            editor.scrollIntoView({ from: { line: 0, ch: 0 }, to: { line: 0, ch: 0 } }, true);
        }
    }

    private emitClick(r: ScoredChunk, rank: number, titleNavOpen: boolean): void {
        const entry = this.latestSearchEntry;
        if (!entry) return; // stale render or no search context — drop
        const dwellMs = this.latestSearchCompletedAt > 0
            ? performance.now() - this.latestSearchCompletedAt
            : 0;
        const click: ClickEntry = {
            type: 'click',
            timestamp: new Date().toISOString(),
            searchId: entry.searchId,
            query: entry.query,
            chunk_id: r.chunk_id,
            note_path: r.note_path,
            rank,
            score: r.score,
            dense: r.ranking_signals.dense,
            bm25: r.ranking_signals.bm25,
            recency: r.ranking_signals.recency,
            title_boost: r.ranking_signals.title_boost,
            titleNavOpen,
            dwellMs: parseFloat(dwellMs.toFixed(0)),
            shownTop10: this.latestResultsShown.slice(0, 10).map(c => c.chunk_id),
        };
        // Fire-and-forget; click latency matters more than a guaranteed write.
        this.logger.append(click).catch(e => console.error('[seeker] click log failed:', e));
    }
}
