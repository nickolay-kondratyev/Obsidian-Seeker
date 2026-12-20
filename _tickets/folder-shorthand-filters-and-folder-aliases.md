---
closed_iso: 2026-12-20T15:43:22Z
id: tid_912_e
title: "Folder shorthand filters and folder aliases"
status: closed
deps: []
links: []
created_iso: 2026-12-20T15:28:41Z
status_updated_iso: 2026-12-20T15:43:22Z
type: feature
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [search, filters, settings]
---

A word ending in `/` in a search query is a hard folder filter: `parsing/` keeps only notes under a folder named `parsing` (any depth, case-insensitive) and its subfolders. `projects/parsing/` matches that nested folder path.

Folder aliases are configurable in Settings -> Seeker -> Folder aliases as alias/folder pairs (e.g. `cth/` -> `comm-to-human/`). Searching `cth/` then matches notes under both `cth/` and `comm-to-human/` (alias expands to itself + target, transitively, cycle-safe).

Implementation: new pure module `src/folder-filter.ts` (types, persisted sanitize, validation, alias expansion, note-path match); `src/query-parser.ts` parses the folder shorthand into `QueryFilters.includeFolders` (alias-expanded via `FilterContext.folderAliases`) and `compileMatcher` enforces it; `src/types.ts` adds `SeekerSettings.folderAliases`; `src/search.ts` wires `buildFilterContext` + `hasScopingFilters`; `src/settings-tab.ts` adds the folder-aliases section; README documents search syntax and settings; src/CLAUDE.md updated. Unit tests cover parser, matcher, alias expansion and filter-only browse.

