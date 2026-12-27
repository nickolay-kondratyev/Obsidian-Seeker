---
id: tid_2574_e
title: "Rust package: multi-threaded search service with BM25, filters and vector search"
status: open
deps: []
links: []
created_iso: 2026-12-27T13:00:02Z
status_updated_iso: 2026-12-27T13:00:02Z
type: task
priority: 1
assignee: CC_WITH-nickolaykondratyev
parent: tid_2571_e
created_from_dir: .
tags: [search, perf]
---

## Goal
A self-contained Rust package in `service/` that answers every search Seeker has, over the API of the epic. It is built and tested without Obsidian.

## Done criteria
- **Operations**: `hello` (protocol version, build), `configure` (vault root, exclusions, property settings, direct-match rules, ranking settings), `search`, `browse` (filters only), `similar`, `vectors` manifest / upsert / delete, `texts` upsert / delete (OCR text, which only TypeScript can make), `cancel`, `shutdown`. `service/PROTOCOL.md` states inputs, outputs, errors, units and null cases.
- **Coverage**: every filter and direct-match behavior of src/query-parser.ts `compileMatcher`, src/direct-match.ts, src/file-name-match.ts and simple search, for .md, .canvas and .base. A behavior dropped to simplify is listed in the final report.
- **Speed**, release build, on /home/nickolaykondratyev/dendron_ws/personal (about 7,500 notes, READ-ONLY): warm p95 at or below 150 ms for a BM25 query, a bare `filter:word` and a date filter. The bench command is committed; vault content is never committed or quoted.
- **Quality**: BM25-only nDCG@10 and Recall@10 on e2e/datasets/cqadupstack-android at or above the current TypeScript BM25-only channel. Report both numbers.
- **Robust**: exits on stdin EOF (test kills the parent); a newer query cancels the older one; a malformed line, unreadable or non-UTF-8 file, symlink loop or huge file never kills the process; the vector file survives a kill mid-write; a different model identity or dimension is refused, never mixed.
- **Guardrails** per the `new-package-guardrails` skill: one `check` command (rustfmt, clippy with warnings denied and cognitive complexity 15, unit tests, 90% line coverage proven to bite), integration tests on the real binary, `service/AGENTS.md`.

## Constraints
- Static `x86_64-unknown-linux-musl` binary: it is built in the dev container and runs on the host. Check allocator speed under musl with many threads.
- No in-memory note index, no file watcher. If the speed target cannot be met without one, stop and report the numbers.
- Never write inside the vault. The vector file goes to a data directory given by `configure`.
- Pin the toolchain (`rust-toolchain.toml`) and commit `Cargo.lock`. Few, well-known crates.

## Non-goals
Changes to src/. Embedding in Rust.
