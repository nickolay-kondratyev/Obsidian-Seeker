---
closed_iso: 2026-12-27T04:43:57Z
id: tid_2485_e
title: "Frontmatter filter: frontmatter:key:value / fm:key:value, starts-with, with !value to exclude"
status: closed
deps: []
links: []
created_iso: 2026-12-27T04:39:50Z
status_updated_iso: 2026-12-27T04:43:57Z
type: feature
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: []
---

`fm:key:value` is shorthand for `frontmatter:key:value` (src/query-parser.ts).

- The value matches when the property starts with it (case-insensitive); in a list, any item.
- `!value` leaves out notes whose property starts with it. Notes without the property stay.
- Several filters: a note must pass all. `[key:value]` is unchanged.
- Direct search: no model, no note text read. Unfinished forms do not start the model.

