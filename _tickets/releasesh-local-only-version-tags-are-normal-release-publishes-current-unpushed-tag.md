---
closed_iso: 2026-12-15T18:07:30Z
id: tid_294_e
title: "release.sh: local-only version tags are normal; release publishes current unpushed tag"
status: closed
deps: []
links: []
created_iso: 2026-12-15T18:02:32Z
status_updated_iso: 2026-12-15T18:07:30Z
type: feature
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: []
---

Every change merged into `main` gets `./rev-tag.sh` (root `CLAUDE.md` Workflow), so the current version tag is normally local-only between releases. `release.sh` preflight `refuse_unpushed_current_tag` refuses that state, blocking both `./rev-tag.sh` and `./release.sh`.

- `--tag-only` (`rev-tag.sh`) MUST NOT refuse on an unpushed current tag; other preflight checks stay.
- Full `./release.sh`: when the current version tag is unpushed and points at HEAD, publish that version (gates, no bump, push branch + that tag). Otherwise bump, tag, push as before. `--no-push` stops before the push in both cases. Older local-only tags stay local.
- Update headers of `release.sh`/`rev-tag.sh`, root `CLAUDE.md` Commands, `README_DEVELOPERS.md`.
- Verify with a scratch clone + bare origin: rev-tag on unpushed tag; release publishes unpushed current tag w/o bump; release bumps when current tag pushed.

