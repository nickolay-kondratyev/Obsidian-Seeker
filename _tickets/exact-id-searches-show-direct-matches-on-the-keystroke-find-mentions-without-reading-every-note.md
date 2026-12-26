---
closed_iso: 2026-12-26T19:42:57Z
id: tid_2375_e
title: "Exact id searches: show direct matches on the keystroke, find mentions without reading every note"
status: closed
deps: []
links: []
created_iso: 2026-12-26T19:39:56Z
status_updated_iso: 2026-12-26T19:42:57Z
type: bug
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [search, performance]
---

Simple search reads every note body from IndexedDB per query, and direct matches wait for the whole search (with simple search off: also the model). Paint direct matches from the resident frame on the keystroke; use the resident BM25 index to pick which bodies to read.

