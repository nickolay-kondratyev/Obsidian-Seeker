---
id: nid_cdndfm0pnikdcb349urjovugk_e
title: "Never-indexable file re-triggers model load + toast on every desktop boot"
status: open
deps: []
links: []
created_iso: 2026-10-19T17:02:41Z
status_updated_iso: 2026-10-19T17:02:41Z
type: bug
priority: 2
assignee: CC_WITH-nickolaykondratyev
tags: [indexing]
---

Since desktop startup auto-index (commit 50b60b8, `autoIndexOnLoadDecision` in src/catchup.ts, `maybeAutoIndexOnLoad` in src/main.ts) triggers on "never-indexed files exist" (`computeDelta().neverIndexed` in src/search.ts), a file that can never be indexed re-triggers a ~250 MB model load and the "indexing N files" Notice on EVERY desktop launch.

Why: chunk-error files (chunk-error branch of `embedAndCommitFiles` in src/search.ts) never get a FileRecord, and never-indexed unreadable files are quarantined only in memory (`unreadableQuarantine`). `embedFailPluginVersion` does not cover them (only embed + OCR transient failures write it). For a chunk-error file the "done" Notice also never fires (drain stays pending).

Candidate fix: on a chunk error for a never-indexed file, commit a `chunk_ids: []` FileRecord with `embedFailPluginVersion = PLUGIN_VERSION`, mirroring the OCR transient-failure path (docs/research/image-ocr.md §5 failure taxonomy), so `classifyFileDelta` retries once per release. Decide separately whether unreadable never-indexed files (e.g. iCloud placeholders) should get the same, given an mtime change would re-dirty them anyway.

## Acceptance Criteria

- A permanently un-chunkable never-indexed file does not cause a model load on the next desktop boot.
- It is retried on the next plugin release.
- Unit test reproduces the boot-loop before the fix.

