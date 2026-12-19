---
closed_iso: 2026-12-19T16:16:21Z
id: tid_733_e
title: "Ticket-id search: simple mention search and special mention ranking"
status: closed
deps: []
links: []
created_iso: 2026-12-19T15:51:28Z
status_updated_iso: 2026-12-19T16:16:21Z
type: feature
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [search, decide]
---

## Goal

Searching a ticket id such as `tid_724_e` should recall that ticket's context instead of running semantic search: find every note that mentions the ticket and rank ticket-id mentions specially. This is a "simple search" — the model-free structured search path from `tid_728_e` — controlled by settings on top of the existing direct-match rule patterns.

## Done criteria

- Settings exposes a persisted toggle/config in the Direct matches section (one per rule, or equivalent) to enable simple search for queries matching that rule's pattern. Existing saved rules load unchanged (the new field has a default); toggling it off restores today's hybrid search.
- With simple search enabled for the rule `^tid_.*_e$` → `id`, queries such as `tid_724_e`, `tid_724_e #action`, and `tid_724_e path:"Work/*"` run simple search: no query embed runs, and the modal/CLI do not load or wait for the model (works with a cold model, offline, or after a failed model load).
- When the query's free text is only the matching id/regex plus filters and no other text, it takes the model-free simple-search path, never semantic search.
- Results include all notes that mention the queried ticket id in indexed text (title/body and frontmatter/property values), not only notes whose `id` property equals it.
- Ranking: exact frontmatter direct-match note(s) stay first with the existing `directMatch` marker; notes whose indexed text contains the queried ticket id (ticket-id mention shape, e.g. `tid_[a-b0-9]*_e` / configured rule pattern) rank above notes that do not mention it; mention rows are distinguishable in the UI/CLI if practical. Filters (`path:`, tags, `opened-after:`, date, `-term`) still apply. Among mentions the order must be deterministic.
- A query that matches no enabled rule (or whose rule toggle is off) stays hybrid and embeds as today.
- Integration tests through the tier-2 scenario harness (`src/test-harness/scenario.ts`) and the modal/main model-gate tests (see `src/filter-only-no-model.test.ts`, `src/filter-only-model-gate.test.ts`) cover: body mention found, pinned note first, mention before non-mention, filters respected, zero `embed()` calls, model `ensureLoaded` not called, settings persist/round-trip.
- `README.md` and `src/CLAUDE.md` updated for the new setting and search behavior.

## Context

- Direct-match rules already exist (`tid_388_e`, `tid_399_e`): `src/direct-match.ts` defines `DirectMatchRule { pattern, field }`, default `^tid_.*_e$` → `id`, `directMatchKeys`, `selectDirectMatchRows`, label/tooltip copy. Persisted as `SeekerSettings.directMatchRules` (`src/types.ts`, loader `directMatchRulesFromPersisted`), edited in `src/settings-tab.ts` `renderDirectMatches`. `SearchOrchestrator.search` pins notes whose property equals a matching query word above hybrid results (`src/search.ts` `directMatchResults`); the modal and `cli-search-output.ts` mark them.
- Ticket ids look like `tid_724_e` (also `tid_728_e`, `tid_388_e`). The user described the mention pattern as `tid_[a-b0-9]*_e`; that is likely `[a-z0-9]`/existing rule `^tid_.*_e$`. Reuse/derive from the configured rule pattern where possible instead of hardcoding a divergent second regex; reuse a shared matcher/helper.
- Model-free path (`tid_728_e`, `tid_284_e`): `SearchOrchestrator.isFilterOnlyQuery` classifies filter-only queries (parseQuery with FilterContext → `cleanedQuery === ''`, blank excluded); `browseFilterOnly` picks order; `search-modal.ts` and `src/main.ts` (`ensureModelLoadedForQuery`) skip the model load for them. `src/filter-only-no-model.test.ts`, `src/filter-only-model-gate.test.ts`, `src/tag-browse.test.ts` are the integration-test templates.
- Search pipeline: `parseQuery` (`src/query-parser.ts`) strips filters; `querySelectionMask` builds the chunk mask; body text is not resident by default (`store.getBodiesMap` is the existing on-demand body read used by `excludedNotePaths` in `src/query-parser.ts`). `src/direct-match-search.test.ts` has a `LOUD.md` note repeating the id: today it is found only by hybrid/BM25 and the frontmatter-id note is pinned.
- Related closed tickets: `tid_388_e`, `tid_399_e`, `tid_728_e`, `tid_284_e`. No open overlapping ticket.

## Constraints

- Prefer no persisted index-shape change: mention detection can scan existing stored chunk text/bodies. If an index change is unavoidable, bump the owning version constant and follow the identity invariant in root `CLAUDE.md`.
- Reuse the existing filter mask/matcher so simple-search mentions obey every filter and `-term` exclusion.
- All search entry points (modal, `seeker:search`, `seeker:insert-link`, `openTopResult`) must skip the model for simple search, same as filter-only queries.
- Decide (tag `decide`):
  - Toggle shape/default: recommend a per-rule boolean (e.g. `simpleSearch`) default OFF for existing/new rules; the user enables it for the ticket rule. Confirm whether the id-only + filters + no-extra-text case should still run simple search when the toggle is off (recommendation: keep it tied to the toggle so toggling off truly restores hybrid).
  - Mention ranking: recommend frontmatter exact pin > text mentions of the queried id > other results; mention marker/badge optional. Confirm the mention shape with the user if `tid_[a-b0-9]*_e` was literal or meant `tid_[a-z0-9]*_e`.

## Non-goals

- No change to hybrid ranking for ordinary free-text queries.
- No new regex-authoring UI beyond the simple-search toggle.
- No embedding/model use inside simple search.
- No automatic context reset/summarization outside search results.
