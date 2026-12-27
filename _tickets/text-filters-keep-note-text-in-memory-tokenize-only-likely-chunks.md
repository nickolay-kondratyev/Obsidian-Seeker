---
replaced_by: [tid_2572_e]
closed_iso: 2026-12-27T05:24:50Z
id: tid_2492_e
title: "Text filters: keep note text in memory, tokenize only likely chunks"
status: closed
deps: []
links: []
created_iso: 2026-12-27T05:10:28Z
status_updated_iso: 2026-12-27T05:24:50Z
type: task
priority: 1
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [perf, search]
---

`filter:word` / `-term` queries take seconds on a ~20k chunk vault (3.8 s with a date filter, 25 s bare before tid_2480_e).

- Measure read, match, double scan at vault scale in Chromium with real IndexedDB.
- Remove the dominant cost. Results stay identical. Target: well under 1 s, bare `filter:369` included.
- `search` log entry gets the scan timings (candidates, read ms, match ms).


## Notes

**2026-12-27T05:24:49Z**

Measured (18k chunks of the live vault, Chromium IndexedDB): per scan about half reading bodies key by key, half tokenizing; run twice at once by the window. The date filter passes 2206 of 3478 notes (file birth time), so it cut only ~30%. Fix: src/chunk-texts.ts keeps bodies and word forms in memory on desktop, first read in bulk; the substring check before tokenizing uses the whole word (filter:369 tested only '3').
