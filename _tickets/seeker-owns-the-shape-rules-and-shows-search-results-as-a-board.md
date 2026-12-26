---
closed_iso: 2026-12-26T22:17:12Z
id: tid_2389_e
title: "Seeker owns the shape rules and shows search results as a board"
status: closed
deps: []
links: []
created_iso: 2026-12-26T21:37:15Z
status_updated_iso: 2026-12-26T22:17:12Z
type: feature
priority: 1
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [search-ui, settings, api]
---

Reviewed design: `.out/seeker-board/design.md` in the wrapper repo `my-obsidian-plugins` (this ticket is its Seeker part; Ticket Explorer follows).

- Shape rules (tags -> shape + color) are stored and edited in Seeker, with a read-only API on `plugin.api` for Ticket Explorer.
- The map beside the search results becomes a board: equal squares in list order, heat color, shape on top, title below.
- The Similar notes panel keeps its map.
- Stored settings rev 13: `showResultMap` -> `showResultBoard`, `resultMapListWidthPx` -> `resultBoardListWidthPx`, `resultMapTuning` dropped.

Done when: unit tests and `npm run test:e2e:obsidian` are green, the screenshots look good in light and dark, README has "Results board" and "Shapes".

