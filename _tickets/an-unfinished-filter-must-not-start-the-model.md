---
closed_iso: 2026-12-27T04:29:24Z
id: tid_2478_e
title: "An unfinished filter must not start the model"
status: closed
deps: []
links: []
created_iso: 2026-12-27T04:29:24Z
status_updated_iso: 2026-12-27T04:29:24Z
type: bug
priority: 1
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [search]
---

While the last filter of a query is still being typed (`filter:`, `f:"two wor`, `tag:`, `path:"My Fo`, `[status:dr`), the search window MUST ask to finish it, not search for its text with the embedding model. Follow-up of tid_2468_e, which covered dates only. A finished `filter:word` is a direct filter.

