# Real-Obsidian e2e suite

`npm run test:e2e:obsidian` boots a REAL Obsidian (Electron) under Playwright and
drives Seeker through its rendered search modal. It is the release-time proof that
the shipped `main.js` loads, indexes, and ranks inside the actual app — the
retrieval gate (`docs/e2e-retrieval.md`) covers the same corpus through the stack
but without Obsidian's UI. Not part of `npm test`.

Architecture and the non-negotiable mechanics (CDP attach, tarball download,
headless flags, window-size seeding, runtime plugin enable, …) live in the deep
memory `${MY_DEEP_MEM}/obsidian-how-to-setup-e2e-test.md`; they are not restated
here. Plan of record: ticket `nid_t5n3efu9vt5yk1drwg27q2uog_e`.

## Files

| File | Role |
|---|---|
| `scripts/setup-obsidian-bin.sh` | Linux-only: download + cache a pinned Obsidian tarball, print the binary path. |
| `scripts/run-e2e-obsidian.sh` | Entry point: resolve `OBSIDIAN_PATH`, default headless flags (Linux, no display), `npm run build`, run Playwright. |
| `e2e/obsidianHarness.ts` | Assembles the vault, seeds the sandbox, spawns Obsidian, attaches over CDP, enables the plugin. |
| `e2e/search.e2e.ts` | The search suite (one Obsidian launch, serial). |
| `e2e/uri.e2e.ts` | The `obsidian://seeker` suite (own Obsidian launch, no index needed). |
| `e2e/playwright.config.ts`, `e2e/tsconfig.json` | Runner config; `npm run typecheck` (root) is the type gate. |

## What the suite covers

Plugin DEFAULT settings (no `data.json`). `e2e/search.e2e.ts`, serial, one Obsidian launch:

- **a.** `seeker:search` opens the modal with the query field focused.
- **a2.** Clicking the left-ribbon button (binoculars icon) opens the same modal.
- **b.** Fresh vault, no typing: the "Your vault isn’t indexed yet" onboarding shows.
- **c.** `runFullReindex({ skipConfirm: true })` completes and its last progress
  message reports every vault note indexed — the corpus (150) plus the two dated
  fixture notes (e1) and the two folder-note fixtures (e1c) — with a non-zero chunk count.
- **d.** Every entry of `e2e/datasets/cqadupstack-android/curated-queries.json`
  typed into the modal ranks a row titled `expectDocId` within `maxRank`
  (10 parametrized tests; the failure message prints the top 5 titles).
- **e.** Enter on the top result opens that note (`app.workspace.getActiveFile()`).
- **e1.** Date filter through the real menu: two fixture notes sharing a unique
  token (`DATE_FILTER_NOTES` in `e2e/obsidianHarness.ts`) get on-disk mtimes 3 and
  60 days back via `fs.utimesSync` before Obsidian loads the vault. Typing the token
  lists both; typing `after:` and clicking the "last 7 days" row commits an
  `after:` pill showing today − 7 days, and the results keep the 3-day-old note and
  drop the 60-day-old one. Runs on default settings, where the date field is file
  modified time.
- **e1b.** Last-opened filter: opening the 3-day-old fixture note (it becomes the
  active file) and running `seeker:search-opened-today` lists it; the 60-day-old
  fixture note, which no earlier test opens, is not listed.
- **e1c.** Filter menu (`src/query-field.ts`): two fixture notes sharing a unique
  token (`FOLDER_NOTE_NOTES` in `e2e/obsidianHarness.ts`), one a folder note
  (`E2eFolderNote/E2eFolderNote.md`), one its sibling. Typing the token lists both;
  Escape on the icon-opened menu closes the menu but not the modal; clicking the
  search icon and the "Folder notes only" row commits the
  `is:folder-note` pill, keeps the folder note, drops the sibling, and leaves the
  typed token in the query.
- **e1e.** Custom search commands (`src/custom-search-commands-modal.ts` +
  `src/query-field.ts`): the manager adds a saved `is:folder-note` command, which
  appears in the palette and opens Search with that filter as an active pill and
  an empty text field; typing the fixture token straight away (no Space) appends
  it after the pill and keeps only the folder note. Deleting the row removes the
  palette command and empties the saved list.
- **e2.** The desktop result map (`src/result-map-panel.ts` hosting `src/result-map-graph.ts`) draws one node per
  result that has a stored vector (counted via `orchestrator.resultVectors`), and
  ArrowDown moves the highlighted node from the 1st to the 2nd result. Needs the
  harness window (1280px) to stay above `MIN_WINDOW_WIDTH_FOR_MAP_PX`.
- **e2b.** The map shows from open (placeholder until results), so the query
  field's left edge is the same at open and once the map is drawn — the modal
  never re-widens mid-search.
- **e2c.** Clicking the 2nd result's map node opens that note.
- **e3.** The map's tuning popover (`src/result-map-tuning.ts`): links per note
  0 re-draws with no edges and is saved to `data.json`, reset restores them, and
  closing the popover returns focus to the query field.
- **e4.** The list/map divider (`src/result-map-divider.ts`): dragging it left
  re-lays the map out wider, keeps focus in the query field (ArrowDown still moves
  the highlight), saves the list width, keeps it across a modal reopen, and a
  double-click resets it (leaving the default split for later tests).
- **w1–w9.** The movable, resizable search window (`src/search-window-frame.ts`),
  with real mouse drags; each test resets the window and asserts on measured rects:
  - w1 move, reopen at the same place, double-click resets; w2 resize from the edges
    and corners, the map re-lays out or hides, reopen at the same size;
  - w3 over-drag in every direction stays on screen; w4 the smallest window fully
    shows a worst-case first row with the banner, the simple-search chip and the
    footer; w5 the filter menu is usable at that size;
  - w6 a release over the backdrop, a close mid-drag, a lost pointer capture;
    w7 a place saved on a larger monitor, and the settings reset; w8 the Obsidian
    window shrinks and grows back; w9 it moves in a popout, where the minimum height
    follows a growing footer.
- **e5.** The similar-notes panel (`src/similar-notes-view.ts`): with a corpus note
  open, `seeker:open-similar-notes` opens the panel showing that note's title, the
  map reaches `ready` with one node per listed note (the note itself never
  listed); opening another note switches the title and redraws; going back in the same
  tab (`app:go-back`) returns it to the first note. The panel is
  detached at the end so f/g/h see the layout they expect.
- **e6.** Clicking a similar-notes graph node (real mouse press/release with a
  1px move in between) opens that node's note in the main area — even when the
  graph redraws between press and release (forced mid-press; a redraw used to
  drop the click).
- **e6b / e6c.** Replay an event stream recorded in a user's Obsidian (headless
  Chromium does not produce it): re-hovering the selected node must not move any
  graph DOM (it used to loop a remove/re-append on every mouse move), and a press
  whose mousedown/mouseup land on the node's parent layer still opens the note.
- **e6d.** The similar-notes list hides two ways (`src/similar-notes-split.ts`):
  unchecking the popover's "Show note list" hides the rows, re-lays the graph out
  taller and saves `similarNotesListCollapsed`; dragging the graph/list divider to
  the panel's bottom hides it too (the checkbox follows), dragging it back up shows
  it, and a double-click resets the default split.
- **e7.** Direct match (`src/direct-match.ts`): with the default rule
  (`^tid_.*_e$` → `id`), typing a note's frontmatter `id` lists that note first,
  above a note that repeats the id in its title and body; only that row shows the
  "Direct match · id = …" badge (`modal-direct-match.png`). Then the settings tab
  shows the default rule row (after the stats-driven re-render) and saves
  `settings-direct-matches.png` for a visual check.
- **e8.** File-name match (`src/file-name-match.ts`): with search blocked, typing a
  note's exact name lists it with the "File name match" badge and the
  "Searching the rest…" line; it stays first once search is released, and Enter opens it.
- **e8b.** The same with a filter: an `opened-after:7d` pill keeps the note listed while
  search is blocked and first after; a `.canvas` filter shows no row, before or after.

Removal-from-index tests (drive Seeker's REAL incremental path — a vault
create/delete/modify fires the plugin's own vault-event handlers, which enqueue
the change; the test then drains via the production `flushDirty()`, bypassing
only its 5-min debounce; search runs headless through `orchestrator.search`, and
`ranking_signals.bm25 > 0` is the deterministic "the token is indexed for this
note" signal):

- **f.** A new note with a unique token is searchable, then GONE from results
  after `app.vault.delete` (the delete event is asserted to fire).
- **g.** After editing that token OUT of a note, the token has zero lexical
  presence anywhere — the stale chunk is dropped (no stale data left behind).
- **h.** Enables `indexImages` (ON by default; set explicitly here), renders known text into a PNG
  in-page (no committed binary fixture / licence question), OCRs + indexes it
  through the real `create → ocrPrepass → embed` path, proves the OCR word is
  searchable, then GONE after the image is deleted. The rendered text must be
  long enough to clear the chunker's 50-char `minChunkChars` or the image yields
  zero indexable chunks. Cold-run only: streams tesseract core + the eng pack
  from a CDN before the first recognise (cached in `userdata/` thereafter).

`e2e/uri.e2e.ts` fires raw percent-encoded URLs with `ObsidianHarness.openUri`: a second
launch of the binary on the same user-data dir hands the URL to the running Obsidian.
It covers: the plain URL (empty, focused field), the 7-day URL (filter pill), a repeat
while search is open (plain: same window and text, focused; with a query: replaced; always
one window), a new window after Escape, and plugin disable closing the window.
`&mode=open` is not covered (ticket `nid_lueflkttrdedaaloim4qvxdgk_e`). Nor is the desktop's own
`obsidian://` scheme registration (`xdg-open`, Flatpak).

## Vault and caches under `.tmp/e2e/`

- `vault/` — assembled FRESH every run: the corpus notes + the dated e1 fixture notes at the root, the e1c folder-note fixtures under `E2eFolderNote/`, minimal
  `.obsidian/` config, and the built `main.js`/`manifest.json`/`styles.css`.
- `userdata/` — Obsidian's `--user-data-dir`, PERSISTENT across runs on purpose:
  its Chromium HTTP cache holds the ~100 MB embedding model + transformers.js
  fetched from the CDN, so only the first run downloads. On every launch the
  harness re-writes `obsidian.json` + the window-state file and wipes ONLY
  `userdata/IndexedDB/`: the plugin's index is keyed by the `app://obsidian.md`
  origin, not the vault, so without that wipe run N boots already indexed and
  test b fails (observed 2026-09-03).
- Obsidian binaries: `${OBSIDIAN_CACHE_DIR:-~/.cache/obsidian-e2e}/obsidian-<version>/`.

Delete `.tmp/e2e/userdata` to force a cold run.

## Measured wall-clock (dev container, x86_64, wasm backend, 2026-09-03)

| Run | Whole `npm run test:e2e:obsidian` | Test c (reindex) |
|---|---|---|
| Cold (`userdata` absent, model downloaded) | 44 s | 37.9 s |
| Warm (model in `userdata/Cache`) | 39 s | 32.0 s |

The cold/warm gap is small because the container's CDN download is fast; the
persistent cache mainly matters on slow links. Both runs are well inside the
3-minute budget.
