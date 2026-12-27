---
closed_iso: 2026-12-27T13:02:56Z
replaces: [tid_2492_e, tid_2497_e]
id: tid_2572_e
title: "Undo note text in memory and the modify-event monitoring"
status: closed
deps: []
links: []
created_iso: 2026-12-27T13:00:01Z
status_updated_iso: 2026-12-27T13:02:56Z
type: task
priority: 1
assignee: CC_WITH-nickolaykondratyev
parent: tid_2571_e
created_from_dir: .
tags: [search, indexing]
---

## Goal
Remove the two optimizations of 2026-12-26 that add state to keep in sync: note text kept in memory (commit dfe2bf4, tid_2492_e, src/chunk-texts.ts) and re-indexing on vault `modify` events with quiet timers (commit 8eb05f2, tid_2497_e, src/quiet-notes.ts).

## Done criteria
- Both are undone in code, tests, README.md and src/CLAUDE.md. `rg 'chunk-texts|ChunkTexts|quiet-notes|QuietNotes'` finds only change log and tickets.
- Unrelated behavior from later commits stays (tag prefix filters, 1.10.0). Search results are unchanged.
- `npm run typecheck` and `npm test` pass; landed with `scripts/land.sh`.

## Constraints
- Prefer `git revert`; keep version bumps out of it (land.sh bumps). Keep genuine bug fixes inside 8eb05f2 (structural flushes leave the edited note queued; deletes re-arm the short timer) if they hold without quiet-notes.
- Keep 8047027 (scan only candidate notes, stop superseded scans): it holds no state.

## Non-goals
The frame, binary and BM25 caches: the service ticket deletes them.
