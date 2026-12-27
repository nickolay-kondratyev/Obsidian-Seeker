---
closed_iso: 2026-12-27T13:21:45Z
id: tid_2573_e
title: "Search window: sticky switch for semantic search"
status: closed
deps: [tid_2572_e]
links: []
created_iso: 2026-12-27T13:00:02Z
status_updated_iso: 2026-12-27T13:21:45Z
type: task
priority: 1
assignee: CC_WITH-nickolaykondratyev
parent: tid_2571_e
created_from_dir: .
tags: [search, ui]
---

## Goal
A switch in the search bar turns semantic search ON or OFF. OFF means simple and fast: direct matches, filters and BM25 only.

## Done criteria
- The switch sits in the search bar, shows its state at a glance, works by mouse and keyboard, and the current query re-runs when it changes. The state survives a restart (persisted setting, default ON, existing settings unaffected).
- OFF: the embedding model is never loaded, by anything: search, CLI, warm-up at boot, background embedding, reindex, similar-notes. A test proves it by counting embedder loads and calls.
- OFF ranks with BM25, title and recency; the dense part takes no weight and leaves no score floor.
- Switching ON embeds what was missed while OFF. Changed notes stay findable by text while OFF.
- Panels that need vectors (similar notes) say that semantic search is off, instead of an error or an empty list.
- README.md updated; integration tests in `npm test`; one e2e sanity check with a screenshot looked at. Landed with `scripts/land.sh minor`.

## Context
`SearchOrchestrator.isModelFreeQuery` and `hybridSearch` in src/search.ts gate the model for a query; src/search-modal.ts, src/query-field.ts, src/main.ts, src/settings-tab.ts, `SeekerSettings` in src/types.ts.

## Constraints
- One place decides "may the model be used", and every load path asks it.
- This UI and setting outlive the service ticket: keep them independent of how the ranking is done.
