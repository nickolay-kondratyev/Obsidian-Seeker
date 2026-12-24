---
id: tid_1759_e
title: "Obsidian E2E e0 (Mod+N new note) loses the first typed character"
status: open
deps: []
links: []
created_iso: 2026-12-24T12:40:39Z
status_updated_iso: 2026-12-24T12:40:39Z
type: bug
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [tech-debt]
---

`e2e/search.e2e.ts` test e0 fails on `main` (1.1.51) in the dev container: the note holds "yped after create" instead of "typed after create".

Either the test types before the editor is focused, or a user typing fast after Mod+N loses a character. Find which, and fix that side. This test is part of the release gate, so it blocks `release.sh`.

Repro: `bash scripts/run-e2e-obsidian.sh -g " (a|b|c|e0)\. "`

