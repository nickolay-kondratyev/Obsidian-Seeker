---
closed_iso: 2026-12-27T04:00:27Z
id: tid_2465_e
title: "Query timing metrics: log how long queries take (first rows, search, full results)"
status: closed
deps: []
links: []
created_iso: 2026-12-27T03:58:31Z
status_updated_iso: 2026-12-27T04:00:27Z
type: feature
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [observability]
---

Log a `query-timing` entry per modal query (new `src/query-timing.ts`, `src/search-modal.ts`): kind (frontmatter|file-name|tag|filter|semantic), time to first rows and its source, search time, full results time. No query text. Report `.md` gets p50/p95 table per kind (`src/logger.ts`).


## Notes

**2026-12-27T04:00:27Z**

Done: query-timing log entry + report table. Not landed; parent reviews.
