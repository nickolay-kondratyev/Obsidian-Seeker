---
closed_iso: 2026-12-20T23:22:49Z
id: tid_936_e
title: "Folder shorthand filters show as removable pills in the search field"
status: closed
deps: []
links: []
created_iso: 2026-12-20T23:11:25Z
status_updated_iso: 2026-12-20T23:22:49Z
type: feature
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [search, filters, ui]
---

## Goal

When a folder shorthand word (`parsing/`, `projects/parsing/`) is active in a search, show it in the search field as a removable pill instead of plain text. It should look and behave like the other active filter pills (`tag:`, `path:`, dates, properties), so the user can see folder filtering is active and remove it without editing raw text.

## Done criteria

- Typing `parsing/` then Space or Enter commits one folder pill; removing the pill removes the folder filter from the query.
- Typing a nested path `projects/parsing/` commits one pill, not two.
- Seeded queries (custom search commands, recents, deep links) containing folder shorthand open with it already as a pill via `queryDraftFromString`.
- Invalid tokens (`a/b`, `https://example.com/`, `-parsing/`, `a//b/`) do not become folder pills; they stay plain text.
- A folder pill serializes back to `parsing/` / `projects/parsing/`, so parsing and results are unchanged.
- Unit tests cover `pendingCommit`, `pillValueFor`, `serializePill` and `queryDraftFromString`; a real-Obsidian check shows the pill in the search modal.

## Context

- `src/folder-filter.ts`: folder shorthand normalization, alias validation, alias expansion and matcher.
- `src/query-parser.ts`: `INLINE_FILTER_RE` folder shorthand alternative and `parseQuery` (`QueryFilters.includeFolders`); note it runs before the `#tag` alternative, so `#cth/` is a folder filter.
- `src/query-field.ts`: `PillOp`, `pendingCommit`, `pillValueFor`, `serializePill`, `queryDraftFromString`, `renderPills`; existing filters commit on Space/Enter and seeded queries pre-activate as pills.
- `src/settings-tab.ts` / `folderAliasError` must stay consistent with the folder shorthand grammar (e.g. `#cth/` is typeable, `-cth/` is not).
- `README.md` folder shortcuts section.

## Constraints

- Keep canonical query syntax unchanged: `parsing/`; the pill is only the UI view. `serializePill` must round-trip through `parseQuery`.
- Pill recognition must not diverge from the parser's folder shorthand grammar; share one helper rather than duplicating the regex.
- Use the existing pill styling and keyboard/remove behavior; no new typed operator such as `folder:parsing`.

## Non-goals

- Auto-committing a folder pill while the user is still typing a nested path (`projects/parsing/` must stay typeable).
- Folder names with spaces (already need an alias or `path:`).
- Changing folder matching semantics or alias expansion.
- Adding a folder row to the search-icon filter menu.

