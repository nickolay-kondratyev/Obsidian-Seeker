---
replaced_by: [tid_2572_e]
closed_iso: 2026-12-27T05:48:54Z
id: tid_2497_e
title: "Re-index notes changed outside the editor after 5 s of quiet"
status: closed
deps: []
links: []
created_iso: 2026-12-27T05:40:16Z
status_updated_iso: 2026-12-27T05:48:54Z
type: feature
priority: 1
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [indexing]
---

There is no vault `modify` listener (src/main.ts wireIncrementalIndexing), so existing notes changed by agents, git pull or sync are not re-indexed until restart.

## Requirements
- A note changed or created outside the active editor is re-indexed after 5 s of quiet on that note. Writes to other notes do not starve it.
- Notes that become quiet around the same time drain together; bulk writes use the existing bulk path without a storm of flushes or notices.
- The active note keeps its timing (leave + 5 min idle, or background) and is not dragged along by other flushes.
- Delete/rename timing is unchanged.

