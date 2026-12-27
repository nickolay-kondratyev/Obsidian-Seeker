---
closed_iso: 2026-12-27T02:54:58Z
id: tid_2445_e
title: "Search aliases: Ctrl+Space expands a configured word into its filter"
status: closed
deps: []
links: []
created_iso: 2026-12-27T02:51:31Z
status_updated_iso: 2026-12-27T02:54:58Z
type: feature
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [search, settings, filters]
---

Settings -> Search aliases maps a word to any search text (`cth` -> `comm-to-human/`). In the search box, Ctrl+Space replaces the word before the cursor with that text; filters in it become pills.

Pure logic: `src/search-alias.ts`; key handling: `src/query-field.ts`; settings rows: `src/settings-tab.ts`.

