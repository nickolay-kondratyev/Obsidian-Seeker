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
| `e2e/search.e2e.ts` | The suite (one Obsidian launch, serial). |
| `e2e/playwright.config.ts`, `e2e/tsconfig.json` | Runner config; `npm run typecheck` (root) is the type gate. |

## What the suite covers

Only what needs the real app: rendering, layout, focus, pointer input, Obsidian's own
events and commands. The logic behind each test is covered without the app, in `npm run test`
(see [Logic covered elsewhere](#logic-covered-elsewhere)). Put new filter, ranking or index
cases there, not here.

One serial spec, one Obsidian launch, plugin DEFAULT settings (no `data.json`):

- **a.** `seeker:search` opens the modal with the query field focused.
- **a2.** Clicking the left-ribbon button (binoculars icon) opens the same modal.
- **b.** Fresh vault, no typing: the "Your vault isn’t indexed yet" onboarding shows.
- **b2.** A mouse drag selects the query text, whether it starts on the text or in the empty
  space after it (also while a grey completion shows); a plain click there still types at the end.
- **c.** `runFullReindex({ skipConfirm: true })` completes and its last progress
  message reports every vault note indexed — the corpus (150) plus the two dated
  fixture notes (e1b) and the two folder-note fixtures (e1c) — with a non-zero chunk count.
- **d.** One semantic query from `e2e/datasets/cqadupstack-android/curated-queries.json`,
  typed into the modal, lists its note within `maxRank`: the real model answers a query
  inside Obsidian. The retrieval gate checks all ten.
- **e.** Enter on the top result opens that note (`app.workspace.getActiveFile()`).
- **e1.** Typing `after:` and clicking the "last 7 days" suggestion commits an `after:` pill.
- **e1b.** Last-opened filter, on Obsidian's real `file-open` event: two notes
  (`DATE_FILTER_NOTES` in `e2e/obsidianHarness.ts`) get on-disk mtimes 3 and 60 days back
  via `fs.utimesSync` before Obsidian loads the vault. Opening the 3-day-old one and running
  `seeker:search-opened-today` lists it; the 60-day-old one, which no earlier test opens,
  is not listed.
- **e1c.** Filter menu (`src/query-field.ts`): two fixture notes sharing a unique
  token (`FOLDER_NOTE_NOTES` in `e2e/obsidianHarness.ts`), one a folder note
  (`E2eFolderNote/E2eFolderNote.md`), one its sibling. Typing the token lists both;
  Escape on the icon-opened menu closes the menu but not the modal; clicking the
  search icon and the "Folder notes only" row commits the
  `is:folder-note` pill, keeps the folder note, drops the sibling, and leaves the
  typed token in the query.
- **e1d.** A result row shows the file's age ("60 days ago" on the back-dated e1b note).
- **e1e.** Custom search commands (`src/custom-search-commands-modal.ts` +
  `src/query-field.ts`): a command added in the manager appears in Obsidian's palette and
  opens Search with its filter as an active pill and an empty text field; typing straight
  away (no Space) adds words after the pill. Deleting the row removes the palette command.
- **e2.** The results board (`src/result-board/`) shows one tile per result in list order,
  and ArrowDown moves the ring from the 1st to the 2nd tile. Needs the harness window
  (1280px) to stay above `MIN_WINDOW_WIDTH_FOR_BOARD_PX`.
- **e2b.** The query field's left edge is the same at open and once the tiles show: the
  modal never re-widens mid-search.
- **e2c.** Clicking the 2nd tile opens that note.
- **e3.** Hovering a tile selects its list row; a mouse that rests over the board does not
  change the selection of the next search.
- **e4.** The list/board divider (`src/result-board/list-board-divider.ts`): dragging it left
  widens the board and its tiles use the room, keeps focus in the query field (ArrowDown
  still moves the ring), saves the list width, keeps it across a modal reopen, and a
  double-click resets it (leaving the default split for later tests).
- **e4e.** Settings → Tile colors: a new hot color and time show on the next search; times that
  make no scale show an error.
- **e4b–e4d.** Notes with the tags of the shape rules: a tile shows its shapes, a rule edited in
  the settings shows on the next search, and screenshots in both themes for a visual check.
- **w1–w9.** The movable, resizable search window (`src/search-window-frame.ts`),
  with real mouse drags; each test resets the window and asserts on measured rects:
  - w1 move, reopen at the same place, double-click resets; w2 resize from the edges
    and corners, the board follows or hides, reopen at the same size;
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
  detached at the end so later tests see the layout they expect.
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
- **e7.** The settings tab shows the default direct-match rule row (after the stats-driven
  re-render) and saves `settings-direct-matches.png` for a visual check.
- **e7b.** Search aliases: an alias added in the settings, typed mid-text, turns into a folder pill
  on Ctrl+Space (and on Tab) and the caret stays where the alias was.
- **e1f.** Word filter: `f:` turns into a pill that holds the caret; Space leaves it, ← from the
  text start or a click edits it in place, Escape ends the edit only, Backspace removes it when empty.
- **e1g.** A click on another word-filter pill moves the edit there; a click on the edited pill's label keeps it.
- **e1h.** A Space that arrives only as an input event (Android keyboards) leaves the pill too.
- **e1i.** A long phrase in the pill wraps; the search window does not scroll sideways.
- **e1j.** Tag filter: Enter keeps the typed `#prefix` as the pill, also with a pointer resting on
  the menu, and lists the notes with longer tags; Tab and Ctrl+Space accept the suggestion.
  No row is highlighted until ↓ enters the menu; then Enter accepts it, and Ctrl+Space takes it over an alias.
- **e9.** Blank search box, against a stand-in Visit History plugin: a file is selected at
  open even under a resting pointer; the icon opens its explanation by keyboard and click,
  Escape closes only that, the footer stays visible; when the plugin starts, its files lead,
  the icon goes, and Enter opens the last visited one.
- **e8.** File-name match while the search is blocked: typing `opened-after:7d tmp` shows one
  filter pill, the note with its "File name match" badge, the "Searching the rest…" line,
  and no recent searches.

Vault-event tests (drive Seeker's REAL incremental path — a vault
create/delete fires the plugin's own vault-event handlers, which enqueue
the change; the test then drains via the production `flushDirty()`, bypassing
only its 5-min debounce; search runs headless through `orchestrator.search`, and
`ranking_signals.bm25 > 0` is the deterministic "the token is indexed for this
note" signal):

- **f.** A new note with a unique token is searchable, then GONE from results
  after `app.vault.delete` (the delete event is asserted to fire).
- **h.** Enables `indexImages` (ON by default; set explicitly here), renders known text into a PNG
  in-page (no committed binary fixture / licence question), OCRs + indexes it
  through the real `create → ocrPrepass → embed` path, and proves the OCR word is
  searchable. The rendered text must be
  long enough to clear the chunker's 50-char `minChunkChars` or the image yields
  zero indexable chunks. Cold-run only: streams tesseract core + the eng pack
  from a CDN before the first recognise (cached in `userdata/` thereafter).

## Logic covered elsewhere

| Behavior | Test |
|---|---|
| Ranking of all curated queries | `e2e/retrieval.e2e.test.ts` (`npm run test:e2e:retrieval`) |
| Date presets and `after:` / `before:` results | `src/query-field.test.ts`, `src/date-filter.test.ts` |
| `opened-after:` results | `src/opened-filter.test.ts` |
| Blank search box, `opened-after:` with and without Visit History | `src/recent-files-list.test.ts` |
| Folder notes, properties, file type, folder words and aliases, `-term`, `filter:word` | `src/inline-filters-search.test.ts` |
| Saving, renaming and deleting custom commands | `src/custom-search-commands-wiring.test.ts` |
| Badge, date and "no match" text; loading placeholders | `src/search-result-row.test.ts` |
| Semantic search on/off | `src/semantic-search.test.ts` |
| Direct matches | `src/direct-match-search.test.ts` |
| File-name matches, with and without filters | `src/file-name-match-search.test.ts` |
| Create, edit, rename, delete, image and open events → results | `src/live-vault-events.test.ts` |

## Vault and caches under `.tmp/e2e/`

- `vault/` — assembled FRESH every run: the corpus notes + the dated e1b fixture notes at the root, the e1c folder-note fixtures under `E2eFolderNote/`, minimal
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
