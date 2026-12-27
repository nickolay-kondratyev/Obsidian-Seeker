---
id: tid_2483_e
title: "hybridSearch can score a packed binary buffer shorter than the row count"
status: open
deps: []
links: [tid_2575_e, tid_2495_e, tid_2376_e]
created_iso: 2026-12-27T04:38:10Z
status_updated_iso: 2026-12-27T04:38:10Z
type: bug
priority: 3
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [search, tech-debt]
---

src/search.ts hybridSearch reads `frame.activePacked` before its awaits, but reads `orderedChunks.length` after them. A delta that appends rows in between leaves the buffer shorter than the row count, so binary candidate scoring reads past it. Found by code review, not reproduced. Fix: capture buffer and row count together, or snapshot the frame.

