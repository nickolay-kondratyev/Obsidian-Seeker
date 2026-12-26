---
closed_iso: 2026-12-26T21:44:10Z
id: tid_2307_e
title: "Obsidian e2e test e0 loses the first typed keys in about 1 of 4 runs"
status: closed
deps: []
links: []
created_iso: 2026-12-26T14:51:25Z
status_updated_iso: 2026-12-26T21:44:10Z
type: bug
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [tech-debt]
---

Test e0 (Mod+N) in e2e/search.e2e.ts waits until the new note is the active file, then types. Obsidian focuses the editor a moment later, so the first keys can be lost. Seen in 11 of 40 runs on 53eb023 (before the Visit History work). The suite is serial, so 33 tests do not run after it, and release.sh uses this suite as a gate.

Fix: wait until the focus is inside the note's editor before typing. Acceptance: 40 repeats of e0 pass.

