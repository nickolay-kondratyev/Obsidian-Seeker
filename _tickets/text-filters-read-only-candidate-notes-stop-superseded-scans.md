---
closed_iso: 2026-12-27T04:34:36Z
id: tid_2480_e
title: "Text filters: read only candidate notes, stop superseded scans"
status: closed
deps: []
links: []
created_iso: 2026-12-27T04:32:31Z
status_updated_iso: 2026-12-27T04:34:36Z
type: bug
priority: 1
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [search, performance]
---

Queries with `filter:word` / `-term` take up to 25 s on a 20k-chunk vault: `querySelectionMask` (src/search.ts) reads every chunk body even when other filters narrowed the set, and scans of superseded keystrokes run to completion.

- Read and judge only the notes that pass the other filters and are live. Results stay identical: a note is judged by all its chunks.
- A newer keystroke or closing the modal stops the scan between read batches (`search` and `lateInstantResults`). CLI and API callers are unchanged. A superseded search is not logged as an error.

Out of scope: BM25 prefilter of candidates.

