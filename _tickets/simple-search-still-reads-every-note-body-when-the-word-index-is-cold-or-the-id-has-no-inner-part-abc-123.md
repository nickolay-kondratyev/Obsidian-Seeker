---
id: tid_2376_e
title: "Simple search still reads every note body when the word index is cold or the id has no inner part (ABC-123)"
status: open
deps: []
links: [tid_2575_e, tid_2483_e, tid_2495_e]
created_iso: 2026-12-26T19:42:37Z
status_updated_iso: 2026-12-26T19:42:37Z
type: task
priority: 3
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [search, performance, tech-debt]
---

src/search.ts simpleSearch falls back to reading every chunk body when bodyMentionFilter cannot judge: BM25 not resident (cold mobile, first moments after start) or the id has fewer than 3 fragments (`ABC-123`, see src/mention-prefilter.ts).

Measured in desktop Chromium: 1.3 s at 5k chunks, 17 s at 20k (IndexStore.getBodiesMap, one cursor jump per id, 256 random hash ids per batch, so each batch crosses the whole store).

Requirement: the fallback is several times faster with the same results and bounded memory. Idea to measure first: sort the ids once, then getAll() over contiguous key ranges.

