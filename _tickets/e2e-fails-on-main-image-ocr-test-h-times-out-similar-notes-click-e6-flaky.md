---
id: tid_2470_e
title: "e2e fails on main: image OCR test (h) times out; similar-notes click (e6) flaky"
status: open
deps: []
links: []
created_iso: 2026-12-27T04:15:35Z
status_updated_iso: 2026-12-27T04:15:35Z
type: bug
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [tech-debt, e2e]
---

`npm run test:e2e:obsidian` in the dev container, seen at main f145477:

- `e2e/search.e2e.ts` test `h. text in a new image is searchable (real OCR)` times out after 60s every time, also on plain main.
- Test `e6. similar notes panel: clicking a graph node opens that note` failed once with "map node not laid out", passed on rerun.

Root cause not investigated. This also blocks the release.sh Obsidian gate.

