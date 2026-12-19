---
closed_iso: 2026-12-19T18:22:47Z
id: tid_746_e
title: "Scope tag suggestions to the active query filters"
status: closed
deps: []
links: []
created_iso: 2026-12-19T18:16:28Z
status_updated_iso: 2026-12-19T18:22:47Z
type: feature
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: []
---

When the search modal query has metadata filters (e.g. an `opened-after:7d` pill), typing `#` (or `tag:`) should suggest only tags present on notes that pass those filters, with note counts scoped to the matching notes, when the resident index frame is available. Falls back to the vault-wide tag dictionary when there is no filter to scope by or the frame is not ready. Must stay synchronous and cheap per keystroke (cache by filter scope + frame generation); exclude `-term` body negation from scoping.

