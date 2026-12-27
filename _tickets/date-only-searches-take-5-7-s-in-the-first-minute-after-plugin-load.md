---
id: tid_2495_e
title: "Date-only searches take 5-7 s in the first minute after plugin load"
status: open
deps: []
links: [tid_2575_e, tid_2483_e, tid_2376_e]
created_iso: 2026-12-27T05:28:06Z
status_updated_iso: 2026-12-27T05:28:06Z
type: bug
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [search]
---

A filter-only date search (`created-after:...`) takes 5-7 s just after plugin load, then about 0.2 s. From the `search` entries of the live log, 3.8-6.7 s of it is `idbReadMs` (waiting for the in-memory frame to load, see src/search.ts). About 40 long tasks of ~260 ms appear in the same window, not traced. Direct searches MUST show results right away. Measure first.

