---
closed_iso: 2026-12-15T16:31:12Z
id: tid_284_e
title: "Tag-only query lists tagged notes newest-modified first"
status: closed
deps: []
links: []
created_iso: 2026-12-15T16:27:49Z
status_updated_iso: 2026-12-15T16:31:12Z
type: feature
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [search]
---

A query made only of tag tokens (`#project`, `#a #b`, optionally with other filter operators and no free text) MUST skip dense + BM25 ranking, list notes that carry the tag(s) (existing tag-filter semantics in `src/query-parser.ts` compileMatcher), one row per note, sorted by file modified time (live vault mtime) newest first, independent of the Recency key setting.

- Mixed tag + free-text queries keep hybrid ranking.
- Touch points: `src/search.ts` filter-only fast path, `src/fusion.ts` browse helpers.
- Docs: `README.md` query syntax, dev docs on query handling.

