---
closed_iso: 2026-12-19T18:03:23Z
id: tid_739_e
title: "Search modal: ArrowDown reaches the recently searched rows shown in the search view"
status: closed
deps: [tid_738_e]
links: []
created_iso: 2026-12-19T17:38:38Z
status_updated_iso: 2026-12-19T18:03:23Z
type: bug
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [search, ui]
---

User: "allow arrow down in search to go to last searched results, we can see them right now but we are not able to go to them."

On modal open with an empty query, renderRecents paints the recent-search rows (.seeker-recent inside .seeker-recents) into the results area. They are visible and clickable, but keyboard navigation (ArrowDown/ArrowUp/Enter) only operates on currentResults (moveSelection), which is empty in the resting state, so the shown rows cannot be reached by keyboard.

Investigate the actual gap (recent-search rows in the resting state; also check whether results shown after a search are reachable if the report means those). Make ArrowDown/ArrowUp move a visible selection through the recent-search rows and Enter run the selected recent search (query field keeps focus; ✕ remove stays clickable; selection resets when the query becomes non-empty or rows change). Add modal tests (same internals approach as src/filter-only-model-gate.test.ts) and update README.md / src/CLAUDE.md if user-facing behavior or architecture notes mention keyboard navigation.

Files: src/query-field.ts (onNavigate wiring if needed), src/search-modal.ts, styles.css, tests, docs.

Done criteria: ArrowDown selects the first recent row, further ArrowDown/ArrowUp step and highlight rows, Enter re-runs the selected query; test coverage; typecheck + full npm test pass. Do this after tid_738_e.

