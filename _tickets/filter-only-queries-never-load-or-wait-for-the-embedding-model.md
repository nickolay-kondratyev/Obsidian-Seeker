---
closed_iso: 2026-12-19T15:36:39Z
id: tid_728_e
title: "Filter-only queries never load or wait for the embedding model"
status: closed
deps: []
links: []
created_iso: 2026-12-19T15:30:02Z
status_updated_iso: 2026-12-19T15:36:39Z
type: bug
priority: 1
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [search, offline]
---

A query whose text is only filters/tags (e.g. `#action`, `opened-after:7d #action`) must run as the filter-only browse WITHOUT loading, waiting for, or depending on the embedding model.

- `SearchOrchestrator.isFilterOnlyQuery(query)` is the shared classifier (parseQuery with FilterContext -> cleanedQuery == "").
- Search modal: do not await the model for filter-only queries; load the model lazily only when a query needs embedding. No eager model load on modal open.
- main.ts CLI (`seeker:search`, `seeker:insert-link`) and `openTopResult`: skip `ensureModelLoaded()` for filter-only queries.
- Tests: no embed() call for filter-only queries; modal/classifier unit tests; tags from frontmatter and inline text both match.

