---
closed_iso: 2026-12-15T16:26:31Z
id: tid_283_e
title: "Docs: rule to work in worktrees, then merge + build in root"
status: closed
deps: []
links: []
created_iso: 2026-12-15T16:26:15Z
status_updated_iso: 2026-12-15T16:26:31Z
type: chore
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: []
---

Add a rule to root `CLAUDE.md`: the repo root is the live plugin folder of a dev Obsidian vault (`npm run build` writes git-ignored `main.js` there). All changes MUST be made in a git worktree on a new branch under `.worktree/`; when done, merge into `main` from the root checkout, run `npm run build` in root, then `./rev-tag.sh`. Integrate with the existing rev-tag line (DRY).

