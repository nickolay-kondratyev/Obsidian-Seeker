---
id: tid_2466_e
title: "Redacted report leaks query text through SearchEntry.searchId"
status: open
deps: []
links: []
created_iso: 2026-12-27T03:59:57Z
status_updated_iso: 2026-12-27T03:59:57Z
type: bug
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [tech-debt]
---

Bug: `makeSearchId` (`src/search.ts`) embeds the first characters of the query in `searchId`. `src/redact.ts` `QUERY_KEYS` redacts only `query`/`cleanedQuery`, so a redacted `seeker-report.json` still shows query text. Fix: redact `searchId` (keep click↔search linkage) or drop the query from the id.

