---
id: nid_2nsdt6vtkiav1vxefkxjbtylg_e
title: "Small robustness follow-ups from auto-index review"
status: open
deps: []
links: []
created_iso: 2026-10-19T17:02:41Z
status_updated_iso: 2026-10-19T17:02:41Z
type: chore
priority: 3
assignee: CC_WITH-nickolaykondratyev
tags: [indexing]
---

Leftovers from the review of the auto-index / notes-before-OCR / stale auto-reindex work (range 27aa3cc..614129a):

1. Dense background stats (`bgMean`/`bgStd`, display-only, not a ranking input — src/dense-stats.ts) are now computed over NOTE vectors only after a full reindex, because the image phase runs as a delta that carries meta forward (src/search.ts `reindexAll`). Decide: accept (document) or fold image vectors in.
2. src/main.ts `runFullReindex` `finally`: if the plugin unloads mid-rebuild and the pass resolves without throwing, it can still show the summary Notice and re-kick the catch-up drain on a torn-down instance. Gate both on `unloading`.
3. src/catchup.ts (~line 81) contains a literal NUL byte as a join separator, which makes git treat the file as binary (diffs unreadable). Replace with a `'\u0000'` escape (or a printable separator).

## Acceptance Criteria

- Each item fixed or explicitly documented as accepted.
- Typecheck + `npm run test` pass.

