---
id: tid_2575_e
title: "Plugin searches through the Rust service; TypeScript retrieval code is deleted"
status: open
deps: [tid_2572_e, tid_2573_e, tid_2574_e]
links: [tid_2483_e, tid_2495_e, tid_2376_e]
created_iso: 2026-12-27T13:00:03Z
status_updated_iso: 2026-12-27T13:00:03Z
type: task
priority: 1
assignee: CC_WITH-nickolaykondratyev
parent: tid_2571_e
created_from_dir: .
tags: [search, perf]
---

## Goal
Every search of the plugin (window, instant rows, `seeker:search` CLI, similar notes, results board) goes through the service, and the TypeScript retrieval code and its caches are gone.

## Done criteria
- **Lifecycle**: load starts the service, unload stops it, so an Obsidian or plugin reload restarts it; no orphan process after quit, reload or a kill of Obsidian (e2e checks the pid). An unexpected exit restarts it with a limit. Command `Restart search service`. Status and restart button in settings. A missing or incompatible binary gives a plain message with the fix.
- **Semantic ON**: BM25 plus vectors, fused. Text results do not wait for the model. OFF: no vectors, no model.
- **Deleted**: BM25, binary scan, worker, resident frame, fusion and their persistence in TypeScript, including tid_2483_e and tid_2495_e, which stop existing. Report lines removed.
- **Existing vectors are reused**: no user re-embeds the vault. Settings are migrated.
- `npm run test:e2e:retrieval` runs through the service and holds its pinned baseline. MUST NOT lower the baseline or drop behavior tests without human sign-off.
- `scripts/land.sh` runs the service checks, builds the binary and puts it in the root atomically (rename), because Obsidian runs from the root. A test fails when the TypeScript and Rust protocol types drift.
- README.md, CLAUDE.md, src/CLAUDE.md, README_DEVELOPERS.md updated. release.sh refuses with a plain reason, because a published plugin would lack the binary.
- Measured before and after on a real vault: keystroke to rows, and time from plugin load to first result.

## Constraints
- Vault files are read-only for tests and benches on real vaults.
- Lands as one switch: `main` never holds two search engines.
