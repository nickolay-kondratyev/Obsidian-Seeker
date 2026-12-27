---
closed_iso: 2026-12-27T06:37:29Z
id: tid_2523_e
title: "Tag filter: prefix match; Enter keeps the typed tag"
status: closed
deps: []
links: []
created_iso: 2026-12-27T06:33:00Z
status_updated_iso: 2026-12-27T06:37:29Z
type: feature
priority: 1
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [search]
---

- `#blocks` / `tag:blocks` match every tag that starts with it (case-insensitive), e.g. `#blocks-some-stuff`. One rule in `src/tag-grammar.ts` for the matcher and the warn pill.
- Enter on a typed tag makes that tag a pill, also when only longer tags exist. Tab, Ctrl+Space, a click, or arrow keys + Enter accept a suggestion (`src/query-field.ts`).
- Shape rules (`src/attention-markers/`) stay whole-tag.

