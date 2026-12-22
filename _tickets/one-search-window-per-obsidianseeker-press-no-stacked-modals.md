---
closed_iso: 2026-12-22T00:02:00Z
id: tid_1082_e
title: "One search window per obsidian://seeker press (no stacked modals)"
status: closed
deps: []
links: []
created_iso: 2026-12-21T23:58:24Z
status_updated_iso: 2026-12-22T00:02:00Z
type: bug
priority: 1
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [e2e, uri]
---

`openSearchModal` in `src/main.ts` always opens a new `SeekerSearchModal`, so a second `obsidian://seeker` (or command) while search is open is expected to stack modals.

Wanted, for commands, ribbon and URI alike:
- Search open + empty query: keep the window and its text, focus the query field.
- Search open + a query: replace the window; exactly one remains.
- A closed window (Esc, result opened, plugin unload) never counts as open.
- Real-Obsidian e2e fires the percent-encoded URLs and covers all of this.

Related: nid_lueflkttrdedaaloim4qvxdgk_e (URI e2e incl. `mode=open`).

