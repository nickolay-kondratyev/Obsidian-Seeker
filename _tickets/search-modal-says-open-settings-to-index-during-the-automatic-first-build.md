---
id: nid_wzlerxrjyr685gjxxmfzfombt_e
title: "Search modal says \"Open settings to index\" during the automatic first build"
status: open
deps: []
links: []
created_iso: 2026-10-19T17:02:41Z
status_updated_iso: 2026-10-19T17:02:41Z
type: bug
priority: 2
assignee: CC_WITH-nickolaykondratyev
tags: [ui, indexing]
---

On desktop, the startup auto-index (src/main.ts `maybeAutoIndexOnLoad`) builds the index automatically, but until the first note commits (which includes the model download — minutes on a fresh install) `renderNoIndex` in src/search-modal.ts still shows "Your vault isn't indexed yet / Open Seeker settings to index". That instruction is now wrong on desktop.

Fix: pass an "index building" signal into the modal (e.g. alongside the existing `indexNotice` provider wired in `openSearchModal`, src/main.ts) and render a "Building your index — results appear as it fills" state instead. Mobile keeps the current copy.

## Acceptance Criteria

- On desktop during the automatic first build, the empty modal shows a building state, not the settings instruction.
- Mobile copy unchanged.
- Covered by a test (unit or e2e/search.e2e.ts).

