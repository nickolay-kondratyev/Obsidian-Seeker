---
closed_iso: 2026-12-16T13:35:08Z
id: tid_388_e
title: "Search: direct-match rules pin notes by frontmatter field"
status: closed
deps: []
links: []
created_iso: 2026-12-16T12:38:30Z
status_updated_iso: 2026-12-16T13:35:08Z
type: feature
priority: 2
assignee: nickolaykondratyev
created_from_dir: .
tags: [search]
---

Configurable direct-match rules (query regex + frontmatter field). When the query matches a rule, notes whose frontmatter field equals the matched text rank above hybrid results; regular results follow, deduped. Default rule: regex `^tid_.*_e$`, field `id` (seeded only when the setting is absent). Settings tab: add/edit/remove rules, plain-language error on bad regex; bad regex skipped at search time. Pinned results carry an explicit match-kind marker; dedicated rendering is a follow-up.

