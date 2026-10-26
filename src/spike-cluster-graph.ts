// THROWAWAY spike — lives on branch spike/cluster-graph only; never merge to main.
// Question it answers: do a query's top-50 results form clusters worth a graph view
// next to the result list? See spikes/cluster-graph/README.md.
//
// Desktop command: run each typed query through the REAL search (topK = the modal's
// MAX_RESULTS), read each result's stored int8→fp32 vector, embed the dump into a
// copy of spikes/cluster-graph/viewer.html, write it to the plugin folder, and open
// it in the system browser.
import { FileSystemAdapter, Modal, Notice, Platform, Setting } from 'obsidian';
import type { App, Plugin } from 'obsidian';
import type { IndexStore } from './index-store';
import type { SearchOrchestrator } from './search';

// Injected by esbuild.config.mjs (same pattern as __BINARY_WORKER_SRC__); absent
// under vitest, which never runs the command.
declare const __SPIKE_VIEWER_HTML__: string;
const VIEWER_HTML: string = typeof __SPIKE_VIEWER_HTML__ !== 'undefined' ? __SPIKE_VIEWER_HTML__ : '';

// = MAX_RESULTS in search-modal.ts: the graph shows exactly what the list can show.
const TOP_K = 50;
// Dequantized int8 carries ~2 significant digits; 4 decimals loses nothing.
const VEC_DECIMALS = 4;
const OUT_FILE = 'cluster-spike.html';
const DUMP_PLACEHOLDER = '<!--SPIKE_DUMP-->';
const RESULT_NOTICE_MS = 10_000;

export interface SpikeResult {
    path: string;
    title: string;
    score: number;
    denseRaw: number;
    lexicalOnly: boolean;
    vec: number[] | null;
}
export interface SpikeQuery { query: string; searchMs: number; vecFetchMs: number; results: SpikeResult[]; }
export interface SpikeDump { source: string; generatedAt: string; queries: SpikeQuery[]; }

export interface ClusterSpikeDeps { orchestrator: SearchOrchestrator; store: IndexStore; }

// Sequential on purpose: search() is not safe for overlapping callers.
async function buildDump(deps: ClusterSpikeDeps, queries: string[]): Promise<SpikeDump> {
    const out: SpikeQuery[] = [];
    for (const query of queries) {
        const t0 = performance.now();
        const { results } = await deps.orchestrator.search(query, TOP_K);
        const searchMs = performance.now() - t0;
        const t1 = performance.now();
        const vecs = await deps.store.getEmbeddingsByIds(results.map((r) => r.chunk_id));
        const vecFetchMs = performance.now() - t1;
        out.push({
            query, searchMs, vecFetchMs,
            results: results.map((r, i) => {
                const v = vecs[i];
                return {
                    path: r.note_path,
                    title: r.displayTitle ?? r.title,
                    score: r.score,
                    denseRaw: r.ranking_signals.denseRaw,
                    lexicalOnly: r.lexicalOnly === true,
                    vec: v ? Array.from(v, (x) => +x.toFixed(VEC_DECIMALS)) : null,
                };
            }),
        });
    }
    return { source: 'obsidian', generatedAt: new Date().toISOString(), queries: out };
}

export function embedDump(viewerHtml: string, dump: SpikeDump): string {
    if (!viewerHtml.includes(DUMP_PLACEHOLDER)) throw new Error(`viewer HTML has no ${DUMP_PLACEHOLDER} placeholder — rebuild the spike branch`);
    // `<` → < keeps a note title containing "</script>" from closing the tag;
    // still valid JSON-in-JS. Function replacer: a string replacer would expand
    // `$&`/`$'` sequences that can appear in note titles.
    const json = JSON.stringify(dump).replace(/</g, '\\u003c');
    return viewerHtml.replace(DUMP_PLACEHOLDER, () => `<script>window.__SPIKE_DUMP__ = ${json};</script>`);
}

// Returns '' on success, else Electron's error string. Desktop-only (command gated).
async function openInSystemApp(fullPath: string): Promise<string> {
    const { shell } = require('electron') as { shell: { openPath(path: string): Promise<string> } };
    return shell.openPath(fullPath);
}

async function runSpike(plugin: Plugin, deps: ClusterSpikeDeps, queries: string[]): Promise<void> {
    const progress = new Notice(`Cluster spike: running ${queries.length} ${queries.length === 1 ? 'query' : 'queries'}…`, 0);
    try {
        const dump = await buildDump(deps, queries);
        const adapter = plugin.app.vault.adapter;
        if (!(adapter instanceof FileSystemAdapter)) throw new Error('needs the desktop app (no file-system adapter)');
        const path = `${plugin.manifest.dir}/${OUT_FILE}`;
        await adapter.write(path, embedDump(VIEWER_HTML, dump));
        const fullPath = adapter.getFullPath(path);
        const empty = dump.queries.filter((q) => q.results.length === 0).map((q) => `"${q.query}"`);
        const emptyNote = empty.length ? ` No results for ${empty.join(', ')} — is the vault indexed?` : '';
        // Path shown BEFORE opening: shell.openPath can stay pending indefinitely
        // when no opener answers (seen in the headless e2e container).
        progress.hide();
        new Notice(`Cluster spike: saved ${fullPath} — opening it in your browser.${emptyNote}`, RESULT_NOTICE_MS);
        const openError = await openInSystemApp(fullPath);
        if (openError) new Notice(`Cluster spike: couldn't open the file (${openError}). Open ${fullPath} in a browser.`, RESULT_NOTICE_MS);
    } catch (e) {
        progress.hide();
        new Notice(`Cluster spike failed: ${e instanceof Error ? e.message : String(e)}`, RESULT_NOTICE_MS);
        console.error('[seeker] cluster spike failed', e);
    }
}

class SpikeQueriesModal extends Modal {
    constructor(app: App, private readonly initial: string, private readonly onSubmit: (text: string) => void) {
        super(app);
    }

    onOpen(): void {
        this.titleEl.setText('Cluster graph spike');
        this.contentEl.createEl('p', { text: 'One query per line. Broad queries show clusters best. Ctrl/Cmd+Enter to run.' });
        const area = this.contentEl.createEl('textarea', { attr: { rows: '8', placeholder: 'battery drains fast\nhow to root my phone' } });
        area.style.width = '100%';
        area.value = this.initial;
        const submit = () => {
            if (!area.value.trim()) return;
            this.close();
            this.onSubmit(area.value);
        };
        area.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); submit(); }
        });
        new Setting(this.contentEl).addButton((b) => b.setButtonText('Build graph').setCta().onClick(submit));
        area.focus();
    }

    onClose(): void { this.contentEl.empty(); }
}

export function registerClusterSpikeCommand(plugin: Plugin, deps: () => ClusterSpikeDeps): void {
    let lastText = '';
    plugin.addCommand({
        id: 'spike-cluster-graph',
        name: 'Spike: cluster graph for queries…',
        checkCallback: (checking) => {
            if (!Platform.isDesktopApp) return false;
            if (!checking) {
                new SpikeQueriesModal(plugin.app, lastText, (text) => {
                    lastText = text;
                    const queries = text.split('\n').map((q) => q.trim()).filter((q) => q.length > 0);
                    void runSpike(plugin, deps(), queries);
                }).open();
            }
            return true;
        },
    });
}
