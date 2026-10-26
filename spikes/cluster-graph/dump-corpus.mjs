#!/usr/bin/env node
// THROWAWAY spike: dump search results + vectors for a few queries over the frozen
// retrieval corpus (e2e/datasets/cqadupstack-android) to corpus-dump.json, for
// viewer.html. Reuses the retrieval gate's Chromium + .bench-cache profile, so it
// cannot run concurrently with the bench / e2e retrieval gate.
//   node spikes/cluster-graph/dump-corpus.mjs
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBenchBundle } from '../../bench/harness/esbuild.mjs';
import { chromiumArgs, resolveChromiumPath } from '../../bench/harness/run.mjs';
import { withBrowserPage, DEFAULT_PORT, DEFAULT_CACHE_DIR } from '../../bench/harness/browser.mjs';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const CORPUS_DIR = join(REPO_ROOT, 'e2e', 'datasets', 'cqadupstack-android', 'corpus');
const OUT_PATH = fileURLToPath(new URL('./corpus-dump.json', import.meta.url));
const DEVICE = 'wasm';
// Same as the modal's MAX_RESULTS (src/search-modal.ts).
const TOP_K = 50;
// Broad queries on purpose: on a 150-doc single-topic corpus, narrow queries give
// one blob; broad ones are where sub-topic clusters could show up.
const QUERIES = [
    'battery drains fast',
    'how to root my phone',
    'wifi keeps disconnecting',
    'backup contacts and sms',
    'not enough storage, move apps to sd card',
    'Is there a way to customize vibrate patterns?',
    'keyboard and voice input',
];

const log = (msg) => process.stderr.write(`spike: ${msg}\n`);

const files = readdirSync(CORPUS_DIR).filter((f) => f.endsWith('.md')).sort()
    .map((name) => ({ path: name, content: readFileSync(join(CORPUS_DIR, name), 'utf8') }));
log(`bundling (${files.length} docs, ${QUERIES.length} queries)`);
const bundle = await buildBenchBundle('spikes/cluster-graph/corpus-page.ts');
const executablePath = resolveChromiumPath();
const args = chromiumArgs(DEVICE);
await withBrowserPage({
    bundle,
    port: DEFAULT_PORT,
    cacheDir: resolve(REPO_ROOT, DEFAULT_CACHE_DIR),
    executablePath, args, readyGlobal: '__clusterSpike', log,
}, async (page) => {
    const queries = await page.evaluate(
        ({ d, files, queries, topK }) => window.__clusterSpike.dump(d, files, queries, topK),
        { d: DEVICE, files, queries: QUERIES, topK: TOP_K },
    );
    writeFileSync(OUT_PATH, JSON.stringify({ source: 'corpus', generatedAt: new Date().toISOString(), queries }));
    log(`wrote path=[${OUT_PATH}]`);
});
