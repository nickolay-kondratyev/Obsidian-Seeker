---
id: tid_2390_e
title: "Pick up settings changes made in another Obsidian window"
status: open
deps: []
links: []
created_iso: 2026-12-26T21:37:16Z
status_updated_iso: 2026-12-26T21:37:16Z
type: bug
priority: 3
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [settings]
---

Two Obsidian windows (or two vaults that share one plugins folder) use the same `data.json`. Each window holds its own copy of the settings in memory, and the last save wins. So a window with old settings silently undoes a change made in the other one: any setting, for example a shape rule (`attentionMarkers`).

Goal: a change saved in one window is live in the other, and never undone by it. Obsidian calls `Plugin.onExternalSettingsChange()` when `data.json` changes on disk (`src/main.ts` does not implement it).

Watch for:
- Go through `settingsFromPersisted`, mutate the shared settings object in place (the orchestrator holds a reference).
- Notify `AttentionMarkerSettings` listeners, so Ticket Explorer sees the new rules.
- A changed model or index option must not start a silent reindex.

Ticket Explorer has the same gap: ticket it there when working on it.

