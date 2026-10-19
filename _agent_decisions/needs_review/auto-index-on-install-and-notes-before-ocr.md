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

## Follow-up worth considering

- The search modal's empty-index screen ("Open Seeker settings to index") is still shown
  on desktop in the seconds before the auto build commits its first note.
