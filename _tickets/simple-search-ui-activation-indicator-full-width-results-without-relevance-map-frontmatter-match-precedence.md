---
closed_iso: 2026-12-19T17:52:46Z
id: tid_738_e
title: "Simple search UI: activation indicator, full-width results without relevance map, frontmatter match precedence"
status: closed
deps: []
links: []
created_iso: 2026-12-19T17:38:30Z
status_updated_iso: 2026-12-19T17:52:46Z
type: feature
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [search, ui]
---

Follow-up to tid_733_e (simple search shipped in 1.1.33). User requirements:

- Direct frontmatter match precedence in simple search: a note whose configured direct-match field (the rule field key, e.g. `id`) equals the queried id ranks above regular mention matches. Verify the existing pinned-before-mentions ordering (src/search.ts simpleSearch + selectDirectMatchRows) and cover it with an explicit test; fix any gap.
- When simple search is active for the current query, show it clearly in the search modal (search view): a visible activation indicator (e.g. a chip/banner near the query field or results) that appears only for simple-search queries and clears for other/blank queries.
- Do not let the relevance/result map on the right block simple-search results: while simple-search results are shown, suppress the result map panel and divider so the results list uses the full body width; result rows must paint immediately and never wait on map/vector loading; restore the map for non-simple queries.

Files: src/search-modal.ts, src/result-map-panel.ts, styles.css, tests (src/filter-only-model-gate.test.ts or a new modal test, src/result-map-panel.test.ts), README.md and src/CLAUDE.md if behavior is documented.

Done criteria: modal tests cover the indicator on/off, map suppression during simple search and restore after, results render independently of map; frontmatter direct match precedes mention rows in simple search with a test; typecheck + full npm test pass; real-Obsidian smoke of the modal confirms the indicator and full-width results with map hidden.

