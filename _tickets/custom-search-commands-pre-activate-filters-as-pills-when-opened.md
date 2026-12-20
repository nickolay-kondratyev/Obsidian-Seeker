---
closed_iso: 2026-12-20T01:25:32Z
id: tid_811_e
title: "Custom search commands: pre-activate filters as pills when opened"
status: closed
deps: []
links: []
created_iso: 2026-12-20T01:14:26Z
status_updated_iso: 2026-12-20T01:25:32Z
type: feature
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [search, commands]
---

A custom command whose query is a filter (e.g. `opened-after:1d`) should open Search with the filter already committed as an active pill and the editable left for free text, so typing words starts immediately without pressing Space first.

Implement query-string → draft hydration in `PillQueryField.setQuery` (pure helper in `src/query-field.ts`) so seeded queries (custom commands, built-ins, deep links, recents) split recognized filter tokens into committed pills and leave remaining words in the editable with a trailing space. Invalid tokens stay free text. Unit tests cover round-trip parser equivalence; update real-Obsidian e2e e1e and docs.

