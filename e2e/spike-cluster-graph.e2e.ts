import * as fs from "node:fs";
import { chromium, expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { ObsidianHarness, PLUGIN_ID } from "./obsidianHarness";

/**
 * SPIKE (branch spike/cluster-graph only): the "Spike: cluster graph for queries…"
 * command, end to end in real Obsidian — index the corpus, run the command through
 * its modal, then render the written HTML in Chromium and count graph nodes.
 *   bash scripts/run-e2e-obsidian.sh spike-cluster-graph
 */

test.describe.configure({ mode: "serial" });

const SPIKE_COMMAND_ID = `${PLUGIN_ID}:spike-cluster-graph`;
const QUERIES = ["battery drains fast", "how to root my phone"];
const TOP_K = 50; // the command's TOP_K; the 150-note corpus always fills it
const REINDEX_TIMEOUT_MS = 10 * 60_000;
const FILE_TIMEOUT_MS = 120_000;

let harness: ObsidianHarness;
let page: Page;

test.beforeAll(async () => {
	harness = await ObsidianHarness.launch();
	page = harness.page;
});

test.afterAll(async () => {
	await harness?.close();
});

test("spike command writes a viewer that renders every result", async () => {
	test.setTimeout(REINDEX_TIMEOUT_MS);
	const outPath: string = await page.evaluate(async (pluginId) => {
		const app = (window as unknown as { app: any }).app;
		const plugin = app.plugins.plugins[pluginId];
		await plugin.runFullReindex({ skipConfirm: true });
		return app.vault.adapter.getFullPath(`${plugin.manifest.dir}/cluster-spike.html`);
	}, PLUGIN_ID);
	fs.rmSync(outPath, { force: true });

	await harness.runCommand(SPIKE_COMMAND_ID);
	await page.locator(".modal textarea").fill(QUERIES.join("\n"));
	await page.getByRole("button", { name: "Build graph" }).click();
	await expect.poll(() => fs.existsSync(outPath), { timeout: FILE_TIMEOUT_MS }).toBe(true);
	await expect(page.locator(".notice", { hasText: "Cluster spike:" }).last()).toContainText(outPath);

	const browser = await chromium.launch({ executablePath: process.env.BENCH_CHROMIUM || "/usr/bin/chromium" });
	try {
		const viewer = await browser.newPage();
		const errors: string[] = [];
		viewer.on("pageerror", (e) => errors.push(String(e)));
		await viewer.goto(`file://${outPath}`);
		await expect(viewer.locator(".node")).toHaveCount(TOP_K);
		await expect(viewer.locator("#query option")).toHaveCount(QUERIES.length);
		expect(errors).toEqual([]);
	} finally {
		await browser.close();
	}
});
