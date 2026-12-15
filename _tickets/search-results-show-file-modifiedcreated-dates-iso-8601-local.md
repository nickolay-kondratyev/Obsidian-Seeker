---
closed_iso: 2026-12-15T16:39:26Z
id: tid_285_e
title: "Search results show file modified/created dates (ISO 8601 local)"
status: closed
deps: []
links: []
created_iso: 2026-12-15T16:32:50Z
status_updated_iso: 2026-12-15T16:39:26Z
type: feature
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: []
---

Each search-modal result row (src/search-modal.ts) shows the note file's last-modified and created times on the row's right side, ISO 8601 in local time with offset (e.g. 2026-12-15T09:41:03+01:00), from live TFile.stat mtime/ctime.

- Pure, unit-tested formatter (positive/negative/zero/half-hour offsets, DST).
- Labels "Modified" / "Created"; muted small text consistent with styles.css.
- README.md user-facing note; real-Obsidian e2e assertion + screenshot.

