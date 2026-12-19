---
closed_iso: 2026-12-19T19:52:03Z
id: tid_762_e
title: "Custom search commands: user-defined search presets in the command palette"
status: closed
deps: []
links: []
created_iso: 2026-12-19T19:28:07Z
status_updated_iso: 2026-12-19T19:52:03Z
type: feature
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [search, commands]
---

Add a command-palette manager for user-defined search commands. Each custom command has a name and a pre-filled query/filter, is persisted in SeekerSettings.customSearchCommands (data.json, synced), and is registered in the palette as `Search: <name>` — invoking it opens the Seeker search modal pre-filled with that query (same mechanism as Search: opened today / Search in current folder).

- New pure module src/custom-search-commands.ts: types, persisted sanitize, validation, id generation, command id/name derivation.
- New modal src/custom-search-commands-modal.ts (Obsidian Modal): list rows with Name + Query inputs, Add / Delete, Save/Cancel, per-row validation errors. Opens from the palette command `custom-searches` (name: Custom searches) and a button in Settings -> Seek.
- main.ts: register custom commands on load; on save, remove old registrations via Plugin.removeCommand (public since 1.7.2; minAppVersion is 1.12.7) and add the new set, persist settings.
- types.ts: SeekerSettings.customSearchCommands + DEFAULT_SETTINGS + settingsFromPersisted sanitize.
- Tests for the pure module; README Commands table row; styles for the modal rows.

