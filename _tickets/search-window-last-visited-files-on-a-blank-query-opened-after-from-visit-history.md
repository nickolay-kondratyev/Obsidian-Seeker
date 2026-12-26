---
closed_iso: 2026-12-26T15:00:39Z
id: tid_2301_e
title: "Search window: last visited files on a blank query, opened-after: from Visit History"
status: closed
deps: []
links: []
created_iso: 2026-12-26T14:27:15Z
status_updated_iso: 2026-12-26T15:00:39Z
type: feature
priority: 1
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [search]
---

Use the Visit History plugin API (`getVisitedFilesV1`, contract in that plugin's API.md) as the main source of "last opened".

- Blank query: list the last visited files; fill the rest with the files modified last.
- `opened-after:` filters and orders by the newest of Visit History's time and Seeker's own open history (`src/open-history.ts`).
- Filter-only queries without a tag: last opened files first, then last modified; matching unchanged. Tag queries and simple search keep their order.
- Visit History not usable (not installed, disabled, too old, failed): use Seeker's own history alone and show a small icon in the search window. A click explains it and gives the next step.

Acceptance: `npm run typecheck`, `npm test`, `npm run test:e2e:obsidian` pass; README and src/CLAUDE.md describe it.

