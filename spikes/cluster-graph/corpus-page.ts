// THROWAWAY spike (result-cluster graph): browser side of dump-corpus.mjs.
// Indexes the frozen retrieval corpus through the REAL stack (same scaffolding as
// e2e/harness/page.ts), runs each query at topK=50 like the modal does, and returns
// every result with its stored (int8 → dequantized) chunk vector — the exact data a
// production cluster view would read via IndexStore.getEmbeddingsByIds.
import { IndexStore } from '../../src/index-store';
import { ACTIVE_MODEL_SPEC } from '../../src/model-registry';
import { SearchOrchestrator } from '../../src/search';
import type { RequestedDevice } from '../../src/types';
import { FakeVault } from '../../src/test-harness/fake-vault';
import { CacheWarmDrainer } from '../../bench/harness/drain-cache-warm';
import type { Forensics } from '../../src/forensics';
import type { App } from 'obsidian';
import {
    type CorpusFile, logger, BeatCapture, harnessSettings, loadModel, deleteDb,
} from '../../bench/harness/page-common';

declare global {
    interface Window { __clusterSpike: { dump: typeof dump }; }
}

// Dequantized int8 is already ~2 significant digits; 4 decimals loses nothing and
// keeps the JSON small.
const VEC_DECIMALS = 4;

async function dump(device: RequestedDevice, files: CorpusFile[], queries: string[], topK: number) {
    const { embedder } = await loadModel(device);
    const vault = new FakeVault();
    for (const f of files) vault.write(f.path, f.content, 1);
    const store = new IndexStore(() => ACTIVE_MODEL_SPEC.dim);
    await store.open(`spike-${Date.now().toString(36)}`, 'seeker-cluster-spike');
    const app = { vault, metadataCache: { isUserIgnored: () => false } } as unknown as App;
    const orch = new SearchOrchestrator(app, store, embedder, logger, harnessSettings(), new BeatCapture() as unknown as Forensics);
    try {
        await orch.reindexAll();
        await new CacheWarmDrainer(orch).drain();
        const out = [];
        for (const query of queries) {
            const t0 = performance.now();
            const { results } = await orch.search(query, topK);
            const searchMs = performance.now() - t0;
            const t1 = performance.now();
            const vecs = await store.getEmbeddingsByIds(results.map((r) => r.chunk_id));
            const vecFetchMs = performance.now() - t1;
            out.push({
                query, searchMs, vecFetchMs,
                results: results.map((r, i) => ({
                    path: r.note_path,
                    title: r.displayTitle ?? r.title,
                    score: r.score,
                    denseRaw: r.ranking_signals.denseRaw,
                    lexicalOnly: r.lexicalOnly === true,
                    vec: vecs[i] ? Array.from(vecs[i]!, (x) => +x.toFixed(VEC_DECIMALS)) : null,
                })),
            });
        }
        return out;
    } finally {
        orch.dispose();
        await embedder.teardown();
        const dbName = store.dbName;
        store.close();
        await deleteDb(dbName);
    }
}

window.__clusterSpike = { dump };
