# Auto-index on install (desktop) + notes before OCR

Date: 2026-10-19. Request: "once the plugin is installed … perform the indexing if it's
needed … NOT wait for the user to go into settings … get through the indexing of the
notes prior to going to OCR image indexing so that we can get core search working faster."

## 1. Desktop-only startup auto-index

- **What:** after the startup diff, a desktop with files that were NEVER indexed (no
  FileRecord) builds them right away. Decision: `autoIndexOnLoadDecision` in
  `src/catchup.ts`; wiring: `maybeAutoIndexOnLoad` in `src/main.ts` (waits for
  `workspace.onLayoutReady` so the model load doesn't compete with app-open).
  - Empty index → full reindex, no confirm (start toast: "building your search index in
    the background — notes first, then images").
  - Populated index with never-indexed files → load the model, catch-up drain; one start
    toast and one "finished" toast when that backlog fully drains.
- **Why a full reindex for an empty index (deviation from "load model + runCatchUp"):** the
  catch-up drain cannot cold-build. An empty, never-stamped store reads as the legacy
  model, so `reindexDelta`'s model-drift guard defers every embed (pinned by
  `src/never-indexed.test.ts`). The full pass is the path that stamps identity.
- **Why mobile is excluded:** the jetsam rule — a phone never bulk-embeds at startup
  (single-threaded WASM embed in the shared ~1.5 GB iOS WebContent process). Mobile keeps
  today's behaviour (settings button, or hydrate from a desktop's synced sidecar).
- **Why "never indexed" and not "any dirty":** edits to already-indexed files keep a
  searchable old version, so forcing a ~250 MB model load for them alone would break the
  lazy-load win for sessions that never search. Never-indexed files are invisible to
  search, which is the user's complaint. Empty notes do get a record (the chunker's
  title-only fallback), so the signal doesn't fire forever in steady state.
- **Known ceiling:** a never-indexed file that can never commit (e.g. a permanently
  unreadable cloud placeholder) re-triggers the model load on every desktop startup.
- **Interrupted first build** (Obsidian quit mid-build) lands in the identity gate's
  'drained' path (unstamped, current model); the auto-index still runs there (it only
  skips a version-stale index), and the next 5-min poll stamps identity.

## 2. Notes before OCR/images

- `drainCatchUp`: each sweep bursts notes first, then images. A note that won't commit
  ends the notes phase instead of the drain, so a stuck note can't starve the images.
- `reindexAll`: the 'full' pass embeds notes only; images then go through the delta path
  (OCR pre-pass off the mutex, then embed). `isWriting()` covers the gap between phases,
  "reindexAll resolved ⇒ sidecar flushed" still holds, the returned summary adds the
  image counts (`withImagePhase`), and an image-phase failure is logged, not fatal.
  main.ts kicks the drain after every full reindex for images a live query preempted
  (delta semantics abort, they don't pause).
- **Heap trade-off:** on desktop the warm embedder (~100 MB) now coexists with the OCR heap
  during a full reindex's image phase (the delta path already accepted this). The OCR heap
  still never overlaps the notes' embed high-water mark, and the post-full GPU pool
  recycle runs before the image phase.
- **Smaller trade-offs:** the dense background calibration of a full reindex is computed
  over note vectors only (image vectors carry forward like any delta; display-only, not a
  ranking input). The settings card shows the notes bar, then "OCR n / m images", then an
  images-only bar.

## 3. Desktop auto-reindex of a version-stale index (human decision)

Human: "if the embedding related version changed we MUST re-index otherwise we may be
getting wrong results so when we detect such changes we need to re-index automatically."

- **What:** `enforceIndexIdentity` (main.ts) keeps its embed-free heals first on both
  platforms (1. peer-sidecar rebuild, 1b. in-place stamp). When neither applies (a
  genuinely old index), a DESKTOP now runs a full reindex with no confirm (toast: "the
  search index format changed in this update, so it is rebuilding now — notes first").
  Mobile is unchanged: banner + toast, waits for a desktop's sidecar (jetsam rule). The
  step mapping is the pure `identityGateStep` in `src/identity.ts` (unit-tested).
- **Trade-off accepted:** search is partial while the rebuild runs (recency-first, notes
  before images). That is exactly why the 2026-06-23 decision made it opt-in; the human
  now accepts it because results across mismatched embedding versions are wrong, not
  merely stale.
- **No stacking:** the rebuild is awaited inside the gate with `identityHealInFlight`
  held, so the 5-min poll re-entering reads "handled"; `runFullReindex`'s
  `fullReindexRunning` + `isWriting()` guards are the second line. Plugin load is not
  blocked (the gate runs in the onload IIFE / the poll).
- **Failure:** if the rebuild fails, the gate falls back to today's degraded/syncing
  banner + toast, so the manual Reindex button is still there.
- **Judgement calls:**
  - The desktop rebuilds even when a peer's sidecar is present but not yet current
    ("syncing"). Waiting could avoid a duplicate re-embed, but the human's rule is that
    stale results are wrong; the rebuild starts immediately.
  - Only with the sidecar on (default, hidden setting): sidecar-off keeps the legacy
    warn-only drift check (`warnOnModelIndexDrift`), as before.
  - A model switch on another device (feature currently hidden) now makes other
    desktops rebuild on their own when the new sidecar hasn't arrived; the switch
    confirm copy and src/CLAUDE.md say so.

## Follow-up worth considering

- The search modal's empty-index screen ("Open Seeker settings to index") is still shown
  on desktop in the seconds before the auto build commits its first note.
