---
closed_iso: 2026-12-22T16:05:00Z
id: tid_1224_e
title: "Tag-only query lists its notes on the keystroke, even while indexing"
status: closed
deps: []
links: []
created_iso: 2026-12-22T16:04:59Z
status_updated_iso: 2026-12-22T16:05:00Z
type: feature
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [search]
---

A tag-only query MUST list the tagged notes (newest modified first) on the keystroke: no debounce, and no wait for a running index update, which can be embedding.

- Several tags: notes with any of them, same instant list.
- Tag + text: filter by tag, then rank only those notes (unchanged).
- `src/search.ts` `instantResults`, painted by `src/search-modal.ts`.

