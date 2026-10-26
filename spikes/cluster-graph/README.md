# Result-cluster graph spike (branch `spike/cluster-graph` only — never merge)

Question: do a query's top-50 results form clusters worth showing in a graph to the
right of the search list (desktop only)?

## Run it in your vault
1. Build this branch (`npm run build`) and copy `main.js` into
   `<vault>/.obsidian/plugins/seeker/`, then reload Seeker (toggle it off/on).
2. Command palette → **Seeker: Spike: cluster graph for queries…** → one query per
   line → **Build graph** (Ctrl/Cmd+Enter).
3. It saves `<vault>/.obsidian/plugins/seeker/cluster-spike.html` (dump embedded) and
   opens it in your browser (needs network for d3 from the CDN).
4. Put the release `main.js` back when done.

Command: `src/spike-cluster-graph.ts`. E2E: `bash scripts/run-e2e-obsidian.sh 'spike-cluster-graph\.e2e'`.
Frozen-corpus dump without Obsidian: `node spikes/cluster-graph/dump-corpus.mjs` →
open `viewer.html` standalone and pick `corpus-dump.json`.

## Reading the viewer
Hover nodes or rows, or use ↑/↓ in the list, to see the linked selection.
- Cluster cut: percentile of this query's pairwise cosines (a fixed cosine cut fails —
  values sit in a narrow ~0.62–0.94 band).
- Edges per note: each result's k most similar other results.
- Radius by: rank (mirrors list order) or score (shows gaps, but one standout result
  pushes the rest to the outer ring).

## Measured (frozen corpus, dev container, wasm, n=50)
cosine matrix (1,225 pairs × 384 dims) ≈ 0.25 ms · clustering ≈ 0.2 ms ·
force layout (300 ticks) ≈ 17–21 ms · vector fetch from IndexedDB ≈ 1.5 ms warm (19 ms cold) ·
the search itself ≈ 50–60 ms.
