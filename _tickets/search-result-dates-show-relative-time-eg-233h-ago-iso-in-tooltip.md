---
closed_iso: 2026-12-15T17:02:16Z
id: tid_287_e
title: "Search result dates: show relative time (e.g. 2:33h ago), ISO in tooltip"
status: closed
deps: []
links: []
created_iso: 2026-12-15T16:55:27Z
status_updated_iso: 2026-12-15T17:02:16Z
type: feature
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: []
---

Result rows (src/search-modal.ts applyRowDates) show Modified/Created as local ISO 8601. Change visible text to relative-to-now; keep ISO (src/local-iso-time.ts) in tooltip.

Tiers (floor): <1m or future: `just now`; <1h: `33m ago`; <1d: `2:33h ago` (0-padded min); 1-<30d: `1 day 22h ago` / `2 days ago` (drop 0h); >=30d: `45 days ago`.

- Pure fn (thenMs, nowMs), named constants, unit tests per boundary.
- now computed once per list render.
- Shrink dates column; update e2e e1d (visible format + ISO tooltip) + screenshot .out/result-dates-relative.png; README bullet.

