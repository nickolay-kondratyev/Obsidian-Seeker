---
id: tid_1085_e
title: "Run Obsidian's eslint-plugin-obsidianmd rules locally before a release"
status: open
deps: []
links: []
created_iso: 2026-12-22T00:13:08Z
status_updated_iso: 2026-12-22T00:13:08Z
type: chore
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: []
---

Obsidian scans each published release with `eslint-plugin-obsidianmd`. The repo has no ESLint setup, so a violation shows up only after the release is public (1.1.43 failed on `obsidianmd/no-static-styles-assignment` in `e2e/search.e2e.ts`).

Requirements:
- `npm run lint` MUST run the plugin rules that the Obsidian scan reports as errors, over `src`, `e2e` and `bench`.
- `release.sh` MUST run it in `verify_basics`, before the slow E2E gates.
- Existing violations of the chosen rules MUST be fixed or the rule left out with a stated reason. No blanket disables.

Facts: `eslint@9`, `typescript-eslint` parser and `eslint-plugin-obsidianmd` run without type information. The single rule above passes with 0 violations.

