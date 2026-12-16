---
closed_iso: 2026-12-16T13:43:13Z
id: tid_399_e
title: "Search UI: show direct-match results distinctly"
status: closed
deps: []
links: []
created_iso: 2026-12-16T13:37:06Z
status_updated_iso: 2026-12-16T13:43:13Z
type: feature
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [search-ui]
---

Phase 2 of tid_388_e. Rows pinned by a direct-match rule (ScoredChunk.directMatch, src/types.ts) must look different from ranked rows in the search modal (src/search-modal.ts, styles.css): a "Direct match · <property> = <value>" badge plus a subtle accent. Direct-match rows MUST NOT show hybrid score numbers (pinned-only rows showed 0 scores). The seeker:search CLI (src/main.ts) MUST mark pinned rows in text and JSON output.

Done: unit test for the label, e2e e7 asserts the label on the pinned row only, screenshot checked.

