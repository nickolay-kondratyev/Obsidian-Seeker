---
closed_iso: 2026-12-27T04:05:35Z
id: tid_2468_e
title: "Direct filter searches: show results right away, last visited first"
status: closed
deps: []
links: []
created_iso: 2026-12-27T04:05:34Z
status_updated_iso: 2026-12-27T04:05:35Z
type: bug
priority: 1
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [search]
---

A query made only of filters (tags, folders, dates, any mix) MUST list its notes at once, last visited first.

- It never starts or waits for the embedding model, nor for an index update that embeds.
- `created-after:` with no date yet is not a search for that text: the window asks for the date.
- Tag queries follow the same order (replaces the newest-modified order of tid_284_e).
- Visits come in bulk from Visit History `getVisitedFilesV1`; no new API is needed.

