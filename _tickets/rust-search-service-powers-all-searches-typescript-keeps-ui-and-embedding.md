---
id: tid_2571_e
title: "Rust search service powers all searches; TypeScript keeps UI and embedding"
status: open
deps: []
links: []
created_iso: 2026-12-27T13:00:01Z
status_updated_iso: 2026-12-27T13:00:01Z
type: epic
priority: 1
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [search, perf]
---

## Goal
Searches are fast because they use all CPU cores, not because TypeScript keeps the vault in memory. Less state to keep in sync, so less to maintain. Requested by the human, 2026-12-27.

## Architecture (all child tickets follow it)
- **Process**: a Rust binary, one child process per Obsidian window, spawned by the plugin. API = newline-delimited JSON over stdin/stdout; logs on stderr. No port, no socket, no daemon. stdin EOF = exit, so the service dies with Obsidian, also on a crash. Plugin unload stops it, load starts it, a command restarts it.
- **Text searches keep no index**: every query walks the vault on disk and reads, parses and scores notes in parallel. Nothing to invalidate, no file watcher (inotify silently stops on big vaults), results always match the disk. The OS page cache is the only cache.
- **Semantic**: the model stays in TypeScript (WebGPU iframe). TypeScript sends the query vector with the query. Note vectors live in a file that the service owns and scans; TypeScript syncs them by diff (idempotent, so a lost or partial sync heals itself).
- **Query syntax** (pills, aliases, parsing) stays in TypeScript, which sends structured filters.
- One implementation: TypeScript retrieval code is deleted, no fallback search. When the service is down the window says so, with the fix.

## Non-goals
Mobile, macOS, Windows, publishing to the Obsidian store. A Rust embedding runtime.
