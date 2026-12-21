---
closed_iso: 2026-12-21T23:11:16Z
id: tid_1074_e
title: "File-name match works with inline filters"
status: closed
deps: []
links: []
created_iso: 2026-12-21T23:11:15Z
status_updated_iso: 2026-12-21T23:11:16Z
type: feature
priority: 1
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [search, ui]
---

Typing a file's exact name next to inline filters (e.g. `opened-after:7d tmp`) must list the file at once and still apply the filters: an excluded file never appears.

- Metadata filters are judged on the keystroke from the resident index frame (`SearchOrchestrator.fileNameMatches`), with the same matcher as the ranked results; the cap of five applies after filtering.
- Not judgeable then (index not in memory or being updated, `-term`): listed as soon as `judgedFileNameMatches` answers, before the model load.
- `search()` pins the same files first.
- An unindexed file is not listed when the query has a filter.

