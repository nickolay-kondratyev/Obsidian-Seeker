import * as fs from "node:fs";
import * as path from "node:path";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { CORPUS_DIR, DATE_FILTER_NOTES, DATE_FILTER_TOKEN, FOLDER_NOTE_NOTES, FOLDER_NOTE_TOKEN, ObsidianHarness, PLUGIN_ID } from "./obsidianHarness";

/**
 * Basic search flow in a REAL Obsidian: command opens the modal, empty-index
 * onboarding, full reindex of the corpus, curated queries rank within bound in
 * the rendered modal, Enter opens the top result.
 *
 * Serial by design: ONE Obsidian instance for the whole file; tests build on
 * earlier state (c indexes, d/e search the index).
 */

test.describe.configure({ mode: "serial" });

/**
 * Selectors/texts duplicated from `src/search-modal.ts` / `src/query-field.ts`.
 * WHY duplicated: importing them would pull `obsidian` (types-only under node)
 * into the spec. Skeleton placeholder rows also carry `.seeker-result`, hence
 * the `:not(.seeker-skeleton)`.
 */
const SEEKER_DOM = {
	modal: ".seeker-modal",
	/** `src/main.ts` SEARCH_RIBBON_TOOLTIP / SEARCH_RIBBON_ICON: the left-ribbon search button and its drawn icon. */
	ribbonButton: '.side-dock-ribbon-action[aria-label="Search with Seeker"]',
	ribbonIcon: "svg.lucide-binoculars",
	edit: ".seeker-edit",
	noIndex: ".seeker-noindex",
	noIndexTitle: "Your vault isn’t indexed yet", // curly apostrophe (U+2019), as rendered
	resultRow: ".seeker-result:not(.seeker-skeleton)",
	resultTitle: ".seeker-result-title",
	/** `src/search-modal.ts` applyRowBadge: the "Direct match · <property> = <value>" / "Mentions <id>" badge (hidden on ranked rows). */
	resultDirectBadge: ".seeker-result-direct",
	/** `src/search-modal.ts` applyRowDates: a row's Modified / Created lines (tooltip = ISO 8601), in that order. */
	resultDateLine: ".seeker-result-dates .seeker-result-date",
	/** Inside a date line: the visible time-ago `<time>` value. */
	resultDateValue: ".seeker-result-date-val",
	/** `src/query-field.ts`: a suggestion row's hint text, and a committed after: pill's value. */
	suggItem: ".seeker-sugg-item",
	suggHint: ".seeker-sugg-meta",
	afterPillValue: ".seeker-pill-after .seeker-pill-v",
	/** `src/query-field.ts`: the search icon (opens the filter menu), a menu row's label, the is: pill. */
	searchIcon: ".seeker-mag",
	suggLabel: ".seeker-sugg-label",
	isPill: ".seeker-pill-is",
	loading: ".seeker-modal .is-loading",
	/** `src/result-map-graph.ts`: the graph's `data-map-state` and its node groups. */
	mapReady: '.seeker-map[data-map-state="ready"]',
	mapNode: ".seeker-map-node",
	mapEdge: ".seeker-map-edge",
	/** `src/result-map-tuning.ts`: the header icon and the popover's controls. */
	mapTuneButton: ".seeker-map-tune",
	mapNeighboursSlider: '.seeker-map-tuning input[data-option="neighbours"]',
	mapTuningReset: ".seeker-map-tuning-reset",
	/** `src/result-map-divider.ts`: the list/map drag handle; the panel's drawn SVG. */
	mapDivider: ".seeker-map-divider",
	mapSvg: ".seeker-map-svg",
	/** `src/search-window-frame.ts`: the window's drag strip and resize handles. */
	windowStrip: ".seeker-window-strip",
	windowHandle: ".seeker-window-resize",
	foot: ".seeker-foot",
	suggMenu: ".seeker-sugg",
	simpleChip: ".seeker-simple-chip",
	indexBanner: ".seeker-index-banner",
	/** `src/similar-notes-view.ts`: the sidebar panel, its active-note line and list rows. */
	similarView: ".seeker-similar-view",
	similarSource: ".seeker-similar-view .seeker-similar-source",
	similarRow: ".seeker-similar-view .seeker-similar-row",
	similarMapReady: '.seeker-similar-view .seeker-map[data-map-state="ready"]',
	similarMapNode: ".seeker-similar-view .seeker-map-node",
	similarMapSvg: ".seeker-similar-view .seeker-map-svg",
	/** The panel's tuning icon + its "Show note list" checkbox, and `src/similar-notes-split.ts`'s graph/list handle. */
	similarTuneButton: ".seeker-similar-view .seeker-map-tune",
	similarShowList: '.seeker-similar-view .seeker-map-tuning input[data-option="showList"]',
	similarDivider: ".seeker-similar-view .seeker-similar-divider",
	/** `src/custom-search-commands-modal.ts`: manager modal, rows, inputs and buttons. */
	customModal: ".seeker-custom-modal",
	customRow: ".seeker-custom-row",
	customName: ".seeker-custom-name",
	customQuery: ".seeker-custom-query",
	customAdd: ".seeker-custom-add",
	customRemove: ".seeker-custom-remove",
	customSave: ".seeker-custom-modal .mod-cta",
} as const;

const SEARCH_COMMAND_ID = `${PLUGIN_ID}:search`;
const SIMILAR_NOTES_COMMAND_ID = `${PLUGIN_ID}:open-similar-notes`;
/** `SIMILAR_NOTES_VIEW_TYPE` in `src/similar-notes-view.ts`. */
const SIMILAR_NOTES_VIEW_TYPE = "seeker-similar-notes";
/** Last `onProgress` message of a completed pass (`src/search.ts`). */
const REINDEX_DONE_PATTERN = /^Indexed (\d+) files · (\d+) chunks$/;
/** First run downloads the ~100 MB model before indexing. */
const REINDEX_TEST_TIMEOUT_MS = 10 * 60_000;
/** Search after typing awaits the (cached) model load + debounce. */
const RESULTS_TIMEOUT_MS = 60_000;
const TOP_TITLES_IN_MESSAGE = 5;
/** The query used for the Enter test: a keyword query whose expected note must rank first. */
const ENTER_TEST_QUERY_ID = "kw-zipalign";
/** The result-map test reuses it: any query returning many results works. */
const MAP_TEST_QUERY_ID = ENTER_TEST_QUERY_ID;
/** `MAX_RESULTS` in `src/search-modal.ts`: the modal (and so its map) fetches this many. */
const MODAL_MAX_RESULTS = 50;

// ── Removal-from-index tests (f/g/h) ────────────────────────────────────────
// These run AFTER the corpus is indexed (test c) and the model is loaded, and
// drive Seeker's REAL incremental path: a vault create/delete/modify fires the
// plugin's own vault-event handlers (which enqueue the change), then we drain
// the queue via the production flushDirty() — bypassing only its 5-min debounce,
// which is far too slow for a test. Unique nonsense tokens keep every assertion
// deterministic: a token present in exactly one (new) note is a guaranteed BM25
// hit, and once the note/text is gone the token has zero lexical presence.
const REMOVAL_NOTE_PATH = "e2e-removal-note.md";
const REMOVAL_TOKEN = "Zqxjvblorptunium";
const EDIT_NOTE_PATH = "e2e-edit-note.md";
const EDIT_TOKEN = "Wbrtklmnqxphase";
const OCR_IMAGE_PATH = "e2e-ocr-image.png";
/** Clean, real words rendered into the test image — none appear in the Android
 *  corpus, so a lexical hit can only come from the image's OCR text. Several
 *  lines on purpose: the OCR body must clear the chunker's 50-char minimum
 *  (`minChunkChars`) or the image yields ZERO indexable chunks. */
const OCR_IMAGE_LINES = [
	"photosynthesis quokka zeppelin",
	"marmalade telescope narwhal",
	"avocado harmonica lighthouse",
];
/** A distinctive word from the image, queried to prove the OCR text is indexed. */
const OCR_QUERY = "photosynthesis";
/** How long to wait for a vault event to reach the plugin's incremental queues. */
const EVENT_QUEUE_TIMEOUT_MS = 5_000;
/** Cold OCR streams tesseract core (~4.7 MB) + the eng pack (~11 MB) from a CDN
 *  before the first recognise, so this test needs the reindex-sized budget. */
const OCR_TEST_TIMEOUT_MS = 6 * 60_000;

interface CuratedQuery {
	id: string;
	kind: string;
	text: string;
	expectDocId: string;
	maxRank: number;
	rationale: string;
}

const CURATED_QUERIES: CuratedQuery[] = JSON.parse(
	fs.readFileSync(path.join(CORPUS_DIR, "..", "curated-queries.json"), "utf8"),
);
const CORPUS_FILE_COUNT = fs.readdirSync(CORPUS_DIR).filter((f) => f.endsWith(".md")).length;
/** The vault = corpus + the harness's dated and folder-note fixture notes. */
const VAULT_NOTE_COUNT =
	CORPUS_FILE_COUNT + Object.keys(DATE_FILTER_NOTES).length + Object.keys(FOLDER_NOTE_NOTES).length;
/** `src/query-field.ts` datePresets: the after: row whose hint is this commits today − 7 days. */
const LAST_7_DAYS_HINT = "last 7 days";
const LAST_7_DAYS = 7;

let harness: ObsidianHarness;
let page: Page;

test.beforeAll(async () => {
	harness = await ObsidianHarness.launch();
	page = harness.page;
	// localStorage survives between runs (persistent user data): a failed run must
	// not leave this one with a moved search window.
	await resetSearchWindow();
});

test.afterAll(async () => {
	await harness?.close();
});

async function openModal(): Promise<void> {
	await harness.runCommand(SEARCH_COMMAND_ID);
	await expect(page.locator(SEEKER_DOM.modal)).toBeVisible();
}

/**
 * One Escape closes the modal ONLY while no suggestion menu is open: the query
 * field swallows the first Escape to dismiss its menu (`src/query-field.ts`),
 * which opens when the trailing word prefixes an operator key (`tag`, `path`,
 * …) or starts with `#`. Curated query texts must not end that way.
 */
async function closeModal(): Promise<void> {
	await page.keyboard.press("Escape");
	await expect(page.locator(SEEKER_DOM.modal)).toBeHidden();
}

function resultTitles(): Promise<string[]> {
	return page.locator(`${SEEKER_DOM.resultRow} ${SEEKER_DOM.resultTitle}`).allTextContents();
}

/** Waits until no re-search is in flight AND at least one real row is rendered. */
async function waitForResults(): Promise<string[]> {
	await expect
		.poll(
			async () =>
				(await page.locator(SEEKER_DOM.loading).count()) === 0 && (await resultTitles()).length > 0,
			{ timeout: RESULTS_TIMEOUT_MS },
		)
		.toBe(true);
	return resultTitles();
}

test("a. search command opens the modal with the query field focused", async () => {
	await openModal();
	await expect
		.poll(() => page.evaluate(() => document.activeElement?.classList.contains("seeker-edit") ?? false))
		.toBe(true);
});

test("a2. the left-ribbon button opens the search modal", async () => {
	await closeModal();
	const button = page.locator(SEEKER_DOM.ribbonButton);
	// The pinned Obsidian is our minAppVersion: an icon missing from its set would draw no svg.
	await expect(button.locator(SEEKER_DOM.ribbonIcon)).toBeVisible();
	await button.click();
	await expect(page.locator(SEEKER_DOM.modal)).toBeVisible();
});

test("b. unindexed vault shows the onboarding panel without typing", async () => {
	// No typing: a search would first await the model load (slow on a cold cache).
	const noIndex = page.locator(SEEKER_DOM.noIndex);
	await expect(noIndex).toBeVisible();
	await expect(noIndex).toContainText(SEEKER_DOM.noIndexTitle);
	await closeModal();
});

test("c. full reindex indexes the whole corpus", async () => {
	test.setTimeout(REINDEX_TEST_TIMEOUT_MS);
	const outcome = await page.evaluate(async (pluginId) => {
		const plugin = (window as unknown as { app: any }).app.plugins.plugins[pluginId];
		const msgs: string[] = [];
		const ran: boolean = await plugin.runFullReindex({
			skipConfirm: true,
			onProgress: (m: string) => msgs.push(m),
		});
		// `orchestrator` is TS-private on the plugin (compile-time only).
		const chunks: number | null = await plugin.orchestrator.indexedChunkCount();
		return { ran, last: msgs.at(-1) ?? null, chunks };
	}, PLUGIN_ID);
	// `ran` is true whenever a pass RAN (even a failed one); the last progress
	// message is the reliable completion signal.
	expect(outcome.ran).toBe(true);
	const match = outcome.last?.match(REINDEX_DONE_PATTERN) ?? null;
	expect(match, `last progress message: ${outcome.last}`).not.toBeNull();
	expect(Number(match![1])).toBe(VAULT_NOTE_COUNT);
	expect(outcome.chunks).toBeGreaterThan(0);
});

for (const q of CURATED_QUERIES) {
	test(`d. ${q.id}: "${q.text}" ranks ${q.expectDocId} within ${q.maxRank}`, async () => {
		await openModal();
		try {
			await page.keyboard.type(q.text);
			const titles = await waitForResults();
			const rank = titles.indexOf(q.expectDocId);
			const msg =
				`query=[${q.text}] expectDocId=[${q.expectDocId}] ` +
				`top${TOP_TITLES_IN_MESSAGE}=[${titles.slice(0, TOP_TITLES_IN_MESSAGE).join(", ")}]`;
			expect(rank, msg).toBeGreaterThanOrEqual(0);
			expect(rank, msg).toBeLessThan(q.maxRank);
		} finally {
			await closeModal();
		}
	});
}

test("e. Enter opens the top result", async () => {
	const q = CURATED_QUERIES.find((entry) => entry.id === ENTER_TEST_QUERY_ID);
	if (q === undefined) {
		throw new Error(`curated query missing: id=[${ENTER_TEST_QUERY_ID}]`);
	}
	await openModal();
	await page.keyboard.type(q.text);
	await waitForResults();
	await page.keyboard.press("Enter");
	await expect
		.poll(() =>
			page.evaluate(() => (window as unknown as { app: any }).app.workspace.getActiveFile()?.path ?? null),
		)
		.toBe(`${q.expectDocId}.md`);
	await closeModal();
});

/** Local YYYY-MM-DD `days` before now — what the "last N days" preset commits. */
function localDateDaysAgo(days: number): string {
	const d = new Date();
	d.setDate(d.getDate() - days);
	const pad = (n: number): string => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const basenameOf = (notePath: string): string => notePath.replace(/\.md$/, "");
/** A result row's title: the file name without `.md` (`noteTitle` in `src/search-modal.ts`). */
const titleOf = (notePath: string): string => basenameOf(path.basename(notePath));

/** Polls the rendered result titles until `present` is listed and `absent` (if any) is not. */
async function expectResultsToShow(present: string[], absent: string[] = []): Promise<void> {
	await expect
		.poll(
			async () => {
				const titles = await resultTitles();
				return present.every((t) => titles.includes(t)) && !absent.some((t) => titles.includes(t));
			},
			{ timeout: RESULTS_TIMEOUT_MS },
		)
		.toBe(true);
}

test("e1. date filter: the \"last 7 days\" preset keeps the note modified 3 days ago and drops the 60-day-old one", async () => {
	const recentTitle = basenameOf(DATE_FILTER_NOTES.recent.path);
	const oldTitle = basenameOf(DATE_FILTER_NOTES.old.path);
	await openModal();
	try {
		// GIVEN both fixture notes match the token (guards against a vacuous pass)
		await page.keyboard.type(`${DATE_FILTER_TOKEN} `);
		await expectResultsToShow([recentTitle, oldTitle]);
		// WHEN the user opens the after: menu and picks the preset
		await page.keyboard.type("after:");
		const hint = page.locator(SEEKER_DOM.suggHint, { hasText: new RegExp(`^${LAST_7_DAYS_HINT}$`) });
		await page.locator(SEEKER_DOM.suggItem, { has: hint }).click();
		await expect(page.locator(SEEKER_DOM.afterPillValue)).toHaveText(localDateDaysAgo(LAST_7_DAYS));
		// THEN the recent note stays and the old one is filtered out
		await expectResultsToShow([recentTitle], [oldTitle]);
	} finally {
		await closeModal();
	}
});

const OPENED_TODAY_COMMAND_ID = `${PLUGIN_ID}:search-opened-today`;

test("e1b. opened filter: \"Search: opened today\" lists a note just opened and not a never-opened one", async () => {
	const openedPath = DATE_FILTER_NOTES.recent.path;
	// No earlier test opens the old fixture note, so it has no recorded open.
	const neverOpenedTitle = basenameOf(DATE_FILTER_NOTES.old.path);
	// GIVEN the user opens a note (it becomes the active file → recorded as opened)
	await page.evaluate(async (notePath) => {
		const app = (window as unknown as { app: any }).app;
		await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(notePath));
	}, openedPath);
	await expect
		.poll(() =>
			page.evaluate(() => (window as unknown as { app: any }).app.workspace.getActiveFile()?.path ?? null),
		)
		.toBe(openedPath);
	// WHEN the "opened today" command runs
	await harness.runCommand(OPENED_TODAY_COMMAND_ID);
	await expect(page.locator(SEEKER_DOM.modal)).toBeVisible();
	try {
		// THEN the opened note is listed and the never-opened one is not
		await expectResultsToShow([basenameOf(openedPath)], [neverOpenedTitle]);
	} finally {
		await closeModal();
	}
});

/** `filterMenuRows` in `src/query-field.ts`: the row that commits `is:folder-note`. */
const FOLDER_NOTES_ONLY_ROW = "Folder notes only";

test("e1c. filter menu: clicking the search icon and picking \"Folder notes only\" keeps the folder note, drops its sibling, and keeps the typed words", async () => {
	const folderNoteTitle = titleOf(FOLDER_NOTE_NOTES.folderNote);
	const siblingTitle = titleOf(FOLDER_NOTE_NOTES.sibling);
	await openModal();
	try {
		// GIVEN both fixture notes match the typed token (guards against a vacuous pass)
		await page.keyboard.type(`${FOLDER_NOTE_TOKEN} `);
		await expectResultsToShow([folderNoteTitle, siblingTitle]);
		const label = page.locator(SEEKER_DOM.suggLabel, { hasText: new RegExp(`^${FOLDER_NOTES_ONLY_ROW}$`) });
		// AND Escape on the open menu closes the menu, not the modal
		await page.locator(SEEKER_DOM.searchIcon).click();
		await expect(label).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(label).toBeHidden();
		await expect(page.locator(SEEKER_DOM.modal)).toBeVisible();
		// WHEN the user opens the filter menu from the search icon and picks the row
		await page.locator(SEEKER_DOM.searchIcon).click();
		await page.locator(SEEKER_DOM.suggItem, { has: label }).click();
		await expect(page.locator(SEEKER_DOM.isPill)).toBeVisible();
		// THEN only the folder note is listed, and the typed token is still in the query
		await expectResultsToShow([folderNoteTitle], [siblingTitle]);
		await expect(page.locator(SEEKER_DOM.edit)).toHaveText(new RegExp(FOLDER_NOTE_TOKEN));
	} finally {
		await closeModal();
	}
});

const CUSTOM_SEARCHES_COMMAND_ID = `${PLUGIN_ID}:custom-searches`;
const CUSTOM_SEARCH_COMMAND_NAME = "E2e custom";
const CUSTOM_SEARCH_COMMAND_ID = `${PLUGIN_ID}:custom-search-e2e-custom`;
const CUSTOM_SEARCH_QUERY = "is:folder-note";

test("e1e. custom search commands: the manager adds and deletes a palette command whose filter opens as an active pill, ready for typing", async ({}, testInfo) => {
	const folderNoteTitle = titleOf(FOLDER_NOTE_NOTES.folderNote);
	const siblingTitle = titleOf(FOLDER_NOTE_NOTES.sibling);
	// GIVEN the manager is opened from its palette command
	await harness.runCommand(CUSTOM_SEARCHES_COMMAND_ID);
	const modal = page.locator(SEEKER_DOM.customModal);
	await expect(modal).toBeVisible();
	// WHEN the user adds a named command with a query/filter and saves
	await page.locator(SEEKER_DOM.customAdd).click();
	const row = page.locator(SEEKER_DOM.customRow).first();
	await row.locator(SEEKER_DOM.customName).fill(CUSTOM_SEARCH_COMMAND_NAME);
	await row.locator(SEEKER_DOM.customQuery).fill(CUSTOM_SEARCH_QUERY);
	await page.screenshot({ path: testInfo.outputPath("custom-search-manager.png") });
	await page.locator(SEEKER_DOM.customSave).click();
	await expect(modal).toBeHidden();
	// THEN it is registered in the palette and persisted in settings
	await expect
		.poll(() =>
			page.evaluate(
				({ id, expectedName }) => {
					const app = (window as unknown as { app: any }).app;
					return app.commands.commands[id]?.name?.endsWith(expectedName) ?? false;
				},
				{ id: CUSTOM_SEARCH_COMMAND_ID, expectedName: `Search: ${CUSTOM_SEARCH_COMMAND_NAME}` },
			),
		)
		.toBe(true);
	await expect
		.poll(() =>
			page.evaluate((pluginId) => {
				const app = (window as unknown as { app: any }).app;
				return app.plugins.plugins[pluginId]?.settings?.customSearchCommands ?? null;
			}, PLUGIN_ID),
		)
		.toEqual([{ id: "e2e-custom", name: CUSTOM_SEARCH_COMMAND_NAME, query: CUSTOM_SEARCH_QUERY }]);
	// AND running the custom command opens Search with its filter pre-activated
	await harness.runCommand(CUSTOM_SEARCH_COMMAND_ID);
	await expect(page.locator(SEEKER_DOM.modal)).toBeVisible();
	try {
		await expect(page.locator(SEEKER_DOM.isPill)).toBeVisible();
		await expect(page.locator(SEEKER_DOM.edit)).toHaveText("");
		await expectResultsToShow([folderNoteTitle], [siblingTitle]);
		// AND typing straight away (no leading Space) appends words after the pill
		await page.keyboard.type(FOLDER_NOTE_TOKEN);
		await expect(page.locator(SEEKER_DOM.edit)).toHaveText(new RegExp(FOLDER_NOTE_TOKEN));
		await expectResultsToShow([folderNoteTitle], [siblingTitle]);
	} finally {
		// The filter is a committed pill and the seeded text ends in a space, so
		// no suggestion menu is open: one Escape closes the modal.
		await page.keyboard.press("Escape");
		await expect(page.locator(SEEKER_DOM.modal)).toBeHidden();
	}
	// WHEN the user deletes the row and saves
	await harness.runCommand(CUSTOM_SEARCHES_COMMAND_ID);
	await expect(modal).toBeVisible();
	await expect(page.locator(SEEKER_DOM.customName)).toHaveValue(CUSTOM_SEARCH_COMMAND_NAME);
	await page.locator(SEEKER_DOM.customRemove).click();
	await page.locator(SEEKER_DOM.customSave).click();
	await expect(modal).toBeHidden();
	// THEN the palette command is gone and settings are empty
	await expect
		.poll(() =>
			page.evaluate((id) => {
				const app = (window as unknown as { app: any }).app;
				return app.commands.commands[id] ?? null;
			}, CUSTOM_SEARCH_COMMAND_ID),
		)
		.toBeNull();
	await expect
		.poll(() =>
			page.evaluate((pluginId) => {
				const app = (window as unknown as { app: any }).app;
				return app.plugins.plugins[pluginId]?.settings?.customSearchCommands ?? null;
			}, PLUGIN_ID),
		)
		.toEqual([]);
});

/** ISO 8601 with seconds and a numeric UTC offset, e.g. `2026-12-15T09:41:03+01:00` (`src/local-iso-time.ts`). */
const ISO_WITH_OFFSET_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/;
const MS_PER_SECOND = 1000;
/** `src/search-modal.ts` applyRowDates: the Modified line's tooltip lead, before `: <ISO>`. */
const MODIFIED_TOOLTIP_PREFIX = "File last modified: ";

test("e1d. result row: shows the file's Modified time as time-ago text, local ISO 8601 in the tooltip", async ({}, testInfo) => {
	// The old note is back-dated >= 30 days, the whole-days tier (`src/relative-time.ts`),
	// so its text is stable for a day after setup: `60 days ago`.
	const oldNote = DATE_FILTER_NOTES.old;
	await openModal();
	try {
		// GIVEN the back-dated fixture note is listed
		await page.keyboard.type(`${DATE_FILTER_TOKEN} `);
		await expectResultsToShow([basenameOf(oldNote.path)]);
		// WHEN its row's Modified line is read
		const row = page.locator(SEEKER_DOM.resultRow, {
			has: page.locator(SEEKER_DOM.resultTitle, { hasText: new RegExp(`^${basenameOf(oldNote.path)}$`) }),
		});
		const modifiedLine = row.locator(SEEKER_DOM.resultDateLine).first();
		const visibleText = await modifiedLine.locator(SEEKER_DOM.resultDateValue).textContent();
		const tooltip = (await modifiedLine.getAttribute("title")) ?? "";
		const { statMtimeMs, localOffsetMin } = await page.evaluate((p) => {
			const mtime = (window as unknown as { app: any }).app.vault.getAbstractFileByPath(p).stat.mtime as number;
			return { statMtimeMs: mtime, localOffsetMin: -new Date(mtime).getTimezoneOffset() };
		}, oldNote.path);
		await page.locator(SEEKER_DOM.modal).screenshot({ path: testInfo.outputPath("result-dates-relative.png") });
		// THEN the visible text is the file's age in whole days
		expect(visibleText).toBe(`${oldNote.ageDays} days ago`);
		// AND the tooltip names the file's real mtime (to the second) as ISO 8601 with an offset
		expect(tooltip.slice(0, MODIFIED_TOOLTIP_PREFIX.length)).toBe(MODIFIED_TOOLTIP_PREFIX);
		const tooltipIso = tooltip.slice(MODIFIED_TOOLTIP_PREFIX.length);
		expect(tooltipIso).toMatch(ISO_WITH_OFFSET_RE);
		expect(Date.parse(tooltipIso)).toBe(Math.floor(statMtimeMs / MS_PER_SECOND) * MS_PER_SECOND);
		// AND its offset is Obsidian's local zone offset at that instant
		const abs = Math.abs(localOffsetMin);
		const pad = (n: number): string => String(n).padStart(2, "0");
		const expectedOffset = `${localOffsetMin < 0 ? "-" : "+"}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
		expect(tooltipIso.slice(-expectedOffset.length)).toBe(expectedOffset);
	} finally {
		await closeModal();
	}
});

/** How many of `query`'s modal results have a stored vector, i.e. become map nodes. */
async function graphableResultCount(query: string): Promise<number> {
	return page.evaluate(
		async ({ pluginId, query, topK }) => {
			const plugin = (window as unknown as { app: any }).app.plugins.plugins[pluginId];
			const { results } = await plugin.orchestrator.search(query, topK);
			const vectors: Array<Float32Array | null> = await plugin.orchestrator.resultVectors(results);
			return vectors.filter((v) => v !== null).length;
		},
		{ pluginId: PLUGIN_ID, query, topK: MODAL_MAX_RESULTS },
	);
}

function selectedMapNodeIndex(): Promise<string | null> {
	return page.locator(`${SEEKER_DOM.mapNode}.is-selected`).getAttribute("data-result-index");
}

test("e2. result map: one node per graphable result, ArrowDown moves the highlight", async () => {
	const q = CURATED_QUERIES.find((entry) => entry.id === MAP_TEST_QUERY_ID);
	if (q === undefined) {
		throw new Error(`curated query missing: id=[${MAP_TEST_QUERY_ID}]`);
	}
	await openModal();
	try {
		await page.keyboard.type(q.text);
		await waitForResults();
		await expect(page.locator(SEEKER_DOM.mapReady)).toBeVisible({ timeout: RESULTS_TIMEOUT_MS });
		const expectedNodes = await graphableResultCount(q.text);
		expect(expectedNodes).toBeGreaterThan(1);
		await expect(page.locator(SEEKER_DOM.mapNode)).toHaveCount(expectedNodes);
		await expect.poll(selectedMapNodeIndex).toBe("0");
		await page.keyboard.press("ArrowDown");
		await expect.poll(selectedMapNodeIndex).toBe("1");
	} finally {
		await closeModal();
	}
});

test("e2c. result map: clicking a node opens that result", async () => {
	const q = CURATED_QUERIES.find((entry) => entry.id === MAP_TEST_QUERY_ID);
	if (q === undefined) {
		throw new Error(`curated query missing: id=[${MAP_TEST_QUERY_ID}]`);
	}
	await openModal();
	try {
		await page.keyboard.type(q.text);
		await waitForResults();
		await expect(page.locator(SEEKER_DOM.mapReady)).toBeVisible({ timeout: RESULTS_TIMEOUT_MS });
		// Not the pre-selected node 0, so the click also crosses a hover re-selection.
		const node = page.locator(`${SEEKER_DOM.mapNode}[data-result-index="1"]`);
		// The node's tooltip is `#<rank> <note title>` (result-map-graph.ts paintNode).
		const tooltip = await node.locator("title").textContent();
		const expectedTitle = tooltip?.replace(/^#\d+ /, "");
		await node.locator(".seeker-map-dot").click();
		await expect
			.poll(() =>
				page.evaluate(() => (window as unknown as { app: any }).app.workspace.getActiveFile()?.basename ?? null),
			)
			.toBe(expectedTitle);
	} finally {
		await closeModal();
	}
});

/** The query field's left edge on screen. */
async function queryFieldLeft(): Promise<number> {
	const box = await page.locator(SEEKER_DOM.edit).boundingBox();
	if (box === null) throw new Error("query field has no layout box");
	return box.x;
}

test("e2b. result map: the query field holds still from open until the map is drawn", async () => {
	const q = CURATED_QUERIES.find((entry) => entry.id === MAP_TEST_QUERY_ID);
	if (q === undefined) {
		throw new Error(`curated query missing: id=[${MAP_TEST_QUERY_ID}]`);
	}
	await openModal();
	try {
		const leftAtOpen = await queryFieldLeft();
		await page.keyboard.type(q.text);
		await expect(page.locator(SEEKER_DOM.mapReady)).toBeVisible({ timeout: RESULTS_TIMEOUT_MS });
		expect(await queryFieldLeft()).toBe(leftAtOpen);
	} finally {
		await closeModal();
	}
});

/** Below the default k (2): with no links per note the map must draw no edges at all. */
const NO_LINKS = "0";

/** `SeekerSettings.resultMapTuning.neighbours` as saved in the plugin's data.json. */
function persistedNeighbours(): Promise<number | null> {
	return page.evaluate(async (pluginId) => {
		const plugin = (window as unknown as { app: any }).app.plugins.plugins[pluginId];
		const data = await plugin.loadData();
		return data?.resultMapTuning?.neighbours ?? null;
	}, PLUGIN_ID);
}

function isQueryFieldFocused(): Promise<boolean> {
	return page.evaluate(() => document.activeElement?.classList.contains("seeker-edit") ?? false);
}

test("e3. result map tuning: changing links per note re-draws the edges, reset restores them, closing returns focus to the query", async () => {
	const q = CURATED_QUERIES.find((entry) => entry.id === MAP_TEST_QUERY_ID);
	if (q === undefined) {
		throw new Error(`curated query missing: id=[${MAP_TEST_QUERY_ID}]`);
	}
	await openModal();
	try {
		await page.keyboard.type(q.text);
		await waitForResults();
		await expect(page.locator(SEEKER_DOM.mapReady)).toBeVisible({ timeout: RESULTS_TIMEOUT_MS });
		const defaultEdges = await page.locator(SEEKER_DOM.mapEdge).count();
		expect(defaultEdges).toBeGreaterThan(0);

		await page.locator(SEEKER_DOM.mapTuneButton).click();
		await expect(page.locator(SEEKER_DOM.mapNeighboursSlider)).toBeVisible();
		// Opening the popover must not take focus from the query field.
		expect(await isQueryFieldFocused()).toBe(true);

		// fill() on a range input sets the value and fires input + change, like a drag.
		await page.locator(SEEKER_DOM.mapNeighboursSlider).fill(NO_LINKS);
		await expect(page.locator(SEEKER_DOM.mapEdge)).toHaveCount(0);
		// Saved to data.json (what survives a restart), not only held in memory.
		await expect.poll(() => persistedNeighbours()).toBe(Number(NO_LINKS));

		await page.locator(SEEKER_DOM.mapTuningReset).click();
		await expect(page.locator(SEEKER_DOM.mapEdge)).toHaveCount(defaultEdges);

		// Closing the popover hands typing back to the query field.
		await page.locator(SEEKER_DOM.mapTuneButton).click();
		await expect.poll(() => isQueryFieldFocused()).toBe(true);
	} finally {
		await closeModal();
	}
});

/** How far e4 drags the divider left (widening the map). Small enough that the
 *  harness window's default list (640px) stays above the 400px list minimum. */
const DIVIDER_DRAG_PX = 120;
/** `DEFAULT_LIST_WIDTH_PX` in `src/result-map-divider.ts`. */
const DEFAULT_LIST_WIDTH_PX = 640;
/** Sub-pixel modal widths (94vw) can round the split by a pixel either way. */
const WIDTH_TOLERANCE_PX = 2;
/** Intermediate pointermoves, so the drag reads like a real one. */
const DRAG_STEPS = 6;

/** The drawn map's width: the panel lays the graph out for its canvas, so this changes only on a re-layout. */
async function drawnMapWidth(): Promise<number> {
	return Number(await page.locator(SEEKER_DOM.mapSvg).getAttribute("width"));
}

/** `SeekerSettings.resultMapListWidthPx` as saved in the plugin's data.json. */
function persistedListWidth(): Promise<number | null> {
	return page.evaluate(async (pluginId) => {
		const plugin = (window as unknown as { app: any }).app.plugins.plugins[pluginId];
		const data = await plugin.loadData();
		return data?.resultMapListWidthPx ?? null;
	}, PLUGIN_ID);
}

async function searchUntilMapReady(text: string): Promise<void> {
	await page.keyboard.type(text);
	await waitForResults();
	await expect(page.locator(SEEKER_DOM.mapReady)).toBeVisible({ timeout: RESULTS_TIMEOUT_MS });
}

async function dragDividerBy(dx: number): Promise<void> {
	const box = await page.locator(SEEKER_DOM.mapDivider).boundingBox();
	if (box === null) throw new Error("result map divider has no layout box");
	const x = box.x + box.width / 2;
	const y = box.y + box.height / 2;
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + dx, y, { steps: DRAG_STEPS });
	await page.mouse.up();
}

test("e4. result map divider: dragging widens the map and re-lays it out, keeps keyboard focus, and the width survives reopening", async () => {
	const q = CURATED_QUERIES.find((entry) => entry.id === MAP_TEST_QUERY_ID);
	if (q === undefined) {
		throw new Error(`curated query missing: id=[${MAP_TEST_QUERY_ID}]`);
	}
	await openModal();
	let draggedWidth = 0;
	try {
		await searchUntilMapReady(q.text);
		const defaultWidth = await drawnMapWidth();

		await dragDividerBy(-DIVIDER_DRAG_PX);
		// Re-laid out for the wider canvas (the SVG is rebuilt at the new size).
		await expect.poll(drawnMapWidth).toBeGreaterThanOrEqual(defaultWidth + DIVIDER_DRAG_PX - WIDTH_TOLERANCE_PX);
		draggedWidth = await drawnMapWidth();

		// The drag never took focus: the list keyboard still drives the map.
		expect(await isQueryFieldFocused()).toBe(true);
		await page.keyboard.press("ArrowDown");
		await expect.poll(selectedMapNodeIndex).toBe("1");
		// Saved to data.json, not only held in memory.
		await expect.poll(() => persistedListWidth()).toBeLessThan(DEFAULT_LIST_WIDTH_PX);
	} finally {
		await closeModal();
	}

	await openModal();
	try {
		await searchUntilMapReady(q.text);
		expect(await drawnMapWidth()).toBe(draggedWidth);
		// Double-click resets to the default split (also restores it for later tests).
		await page.locator(SEEKER_DOM.mapDivider).dblclick();
		await expect.poll(drawnMapWidth).toBeLessThan(draggedWidth);
	} finally {
		await closeModal();
	}
});

// ── Movable, resizable search window (src/search-window-frame.ts) ───────────

/** `VIEWPORT_MARGIN_PX`, `MIN_VISIBLE_WIDTH_PX`, `MIN_WINDOW_WIDTH_PX` in `src/search-window-geometry.ts`. */
const WINDOW_MARGIN_PX = 8;
const MIN_VISIBLE_WIDTH_PX = 200;
const MIN_SEARCH_WINDOW_WIDTH_PX = 400;
/** Larger than the harness window: a drag this long hits every limit. */
const FAR_PX = 3000;
/** A footer height well above its natural one. */
const GROWN_FOOT_HEIGHT_PX = 100;
/** A menu lower than this shows too few suggestions to be usable. */
const MIN_USABLE_MENU_PX = 120;

interface Rect { left: number; top: number; right: number; bottom: number; width: number; height: number }
type ResizeHandle = "left" | "right" | "bottom" | "bottom-left" | "bottom-right";

async function resetSearchWindow(): Promise<void> {
	await page.evaluate((id) => (window as unknown as { app: any }).app.plugins.plugins[id].resetSearchWindow(), PLUGIN_ID);
}

/** Cleanup in any state, so that it never hides the failure of the test itself. */
async function closeSearchWindow(): Promise<void> {
	// A menu left open by a failed test swallows the first Escape.
	for (let i = 0; i < 3 && (await page.locator(SEEKER_DOM.modal).isVisible()); i++) await page.keyboard.press("Escape");
	await resetSearchWindow();
}

function savedSearchWindow(): Promise<{ position?: { left: number; top: number }; width?: number; height?: number }> {
	return page.evaluate((id) => (window as unknown as { app: any }).app.plugins.plugins[id].searchWindowStore.load(), PLUGIN_ID);
}

function rectOf(selector: string): Promise<Rect> {
	return page.locator(selector).first().evaluate((el) => {
		const { left, top, right, bottom, width, height } = el.getBoundingClientRect();
		return { left, top, right, bottom, width, height };
	});
}

const windowRect = (): Promise<Rect> => rectOf(SEEKER_DOM.modal);
const viewport = (): Promise<{ width: number; height: number }> =>
	page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));

/** Presses the middle of the part of `selector` that is on screen, and drags it by (dx, dy). */
async function pressAndDrag(selector: string, dx: number, dy: number): Promise<void> {
	const [box, view] = [await rectOf(selector), await viewport()];
	const x = (Math.max(0, box.left) + Math.min(view.width, box.right)) / 2;
	const y = (Math.max(0, box.top) + Math.min(view.height, box.bottom)) / 2;
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + dx, y + dy, { steps: DRAG_STEPS });
}

async function moveWindowBy(dx: number, dy: number): Promise<void> {
	await pressAndDrag(SEEKER_DOM.windowStrip, dx, dy);
	await page.mouse.up();
}

async function resizeWindowBy(handle: ResizeHandle, dx: number, dy: number): Promise<void> {
	await pressAndDrag(`${SEEKER_DOM.windowHandle}.is-${handle}`, dx, dy);
	await page.mouse.up();
}

/** Asserts the first result row and the footer are fully visible inside the window. */
async function expectFirstResultFullyVisible(): Promise<void> {
	const [row, list, foot, win, view] = [
		await rectOf(SEEKER_DOM.resultRow), await rectOf(".seeker-results"), await rectOf(SEEKER_DOM.foot),
		await windowRect(), await viewport(),
	];
	expect(row.top).toBeGreaterThanOrEqual(list.top);
	expect(row.bottom).toBeLessThanOrEqual(list.bottom + 1);
	expect(list.bottom).toBeLessThanOrEqual(foot.top + 1);
	expect(foot.bottom).toBeLessThanOrEqual(win.bottom);
	expect(win.bottom).toBeLessThanOrEqual(view.height);
}

/** Asserts the open suggestion menu is inside the window and tall enough to use. */
async function expectMenuUsable(): Promise<void> {
	await expect(page.locator(SEEKER_DOM.suggMenu)).toBeVisible();
	const [menu, win] = [await rectOf(SEEKER_DOM.suggMenu), await windowRect()];
	expect(menu.bottom).toBeLessThanOrEqual(win.bottom);
	expect(menu.height).toBeGreaterThanOrEqual(MIN_USABLE_MENU_PX);
}

test("w1. search window: dragging its top moves it, keeps typing focus and the automatic height, and it reopens there", async ({}, testInfo) => {
	await openModal();
	try {
		const before = await windowRect();
		await page.screenshot({ path: testInfo.outputPath("window-default.png") });
		// WHEN the strip is dragged (released over the backdrop side of the window)
		await moveWindowBy(-20, 60);
		// THEN the window moved by the drag, with the same size, and stayed open
		const moved = await windowRect();
		expect(Math.abs(moved.left - (before.left - 20))).toBeLessThanOrEqual(1);
		expect(Math.abs(moved.top - (before.top + 60))).toBeLessThanOrEqual(1);
		expect(Math.abs(moved.width - before.width)).toBeLessThanOrEqual(1);
		expect(Math.abs(moved.height - before.height)).toBeLessThanOrEqual(1);
		expect(await isQueryFieldFocused()).toBe(true);
		// AND only the place is remembered, so the size still follows the content
		expect(await savedSearchWindow()).toEqual({ position: { left: moved.left, top: moved.top } });
		await closeModal();
		await openModal();
		expect(await windowRect()).toEqual(moved);
		await page.screenshot({ path: testInfo.outputPath("window-moved.png") });
		// AND a double-click on the strip restores the default place
		await page.locator(SEEKER_DOM.windowStrip).dblclick();
		expect(await windowRect()).toEqual(before);
		expect(await savedSearchWindow()).toEqual({});
	} finally {
		await closeSearchWindow();
	}
});

test("w2. search window: each edge resizes it with the opposite edge fixed, the map follows, and it reopens at that size", async ({}, testInfo) => {
	await openModal();
	try {
		await searchUntilMapReady("What does zipalign mean for a ROM?");
		const start = await windowRect();
		const startMap = await drawnMapWidth();
		// GIVEN the full viewport width, beyond the default 94%
		await resizeWindowBy("right", FAR_PX, 0);
		await resizeWindowBy("left", -FAR_PX, 0);
		const view = await viewport();
		const wide = await windowRect();
		expect(wide.left).toBe(0);
		expect(wide.right).toBe(view.width);
		// THEN the map was laid out again for the extra room
		await expect.poll(drawnMapWidth).toBeGreaterThan(startMap + (view.width - start.width) - WIDTH_TOLERANCE_PX * 2);
		// WHEN the bottom is dragged down past the default maximum height
		await resizeWindowBy("bottom", 0, FAR_PX);
		const tall = await windowRect();
		expect(tall.top).toBe(wide.top);
		expect(tall.bottom).toBe(view.height - WINDOW_MARGIN_PX);
		await page.screenshot({ path: testInfo.outputPath("window-large-map.png") });
		// WHEN a bottom corner makes it narrower than the map needs
		await resizeWindowBy("bottom-left", 500, -150);
		const small = await windowRect();
		expect(small.right).toBe(tall.right);
		expect(small.left).toBe(500);
		expect(small.bottom).toBe(tall.bottom - 150);
		// THEN the list takes over from the map
		await expect(page.locator(".seeker-map")).toBeHidden();
		await resizeWindowBy("bottom-right", -100, 20);
		const last = await windowRect();
		expect(last).toMatchObject({ left: small.left, top: small.top, right: small.right - 100, bottom: small.bottom + 20 });
		expect(await isQueryFieldFocused()).toBe(true);
		// AND it reopens exactly there, before any search
		await closeModal();
		await openModal();
		expect(await windowRect()).toEqual(last);
	} finally {
		await closeSearchWindow();
	}
});

test("w3. search window: it cannot be dragged away, whatever the direction", async ({}, testInfo) => {
	await openModal();
	try {
		await page.keyboard.type("What does zipalign mean for a ROM?");
		await waitForResults();
		const view = await viewport();
		for (const [dx, dy] of [[-FAR_PX, 0], [0, -FAR_PX], [FAR_PX, 0], [0, FAR_PX], [-FAR_PX, FAR_PX], [FAR_PX, -FAR_PX]]) {
			await moveWindowBy(dx, dy);
			const win = await windowRect();
			const at = `drag=[${dx},${dy}]`;
			expect(win.top, at).toBeGreaterThanOrEqual(WINDOW_MARGIN_PX);
			expect(win.bottom, at).toBeLessThanOrEqual(view.height - WINDOW_MARGIN_PX);
			expect(Math.min(win.right, view.width) - Math.max(win.left, 0), at).toBeGreaterThanOrEqual(MIN_VISIBLE_WIDTH_PX);
			await expectFirstResultFullyVisible();
			// The strip is on top where the user would grab it (nothing covers it).
			const strip = await rectOf(SEEKER_DOM.windowStrip);
			const grabX = (Math.max(0, strip.left) + Math.min(view.width, strip.right)) / 2;
			expect(
				await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.className, [grabX, strip.top + 3]),
				at,
			).toContain("seeker-window-strip");
		}
		// The app itself did not scroll to the part that hangs over.
		expect(await page.evaluate(() => [document.body.scrollLeft, document.documentElement.scrollLeft])).toEqual([0, 0]);
		// GIVEN the lowest place, the automatic height is cut to the room there is
		await moveWindowBy(40 - (await windowRect()).left, FAR_PX);
		await page.screenshot({ path: testInfo.outputPath("window-lowest.png") });
		// THEN the filter menu is still usable there
		await page.locator(SEEKER_DOM.searchIcon).click();
		await expectMenuUsable();
		await page.screenshot({ path: testInfo.outputPath("window-lowest-menu.png") });
		await page.keyboard.press("Escape");
	} finally {
		await closeSearchWindow();
	}
});

/** A note whose row has every line a row can have; its long title and tags wrap or clip. */
const TALL_ROW_ID = "tid_e2etallrow_e";
const TALL_ROW_NOTE_PATH = "e2e tall row note with a very long title that does not fit on one line of a narrow search window.md";
const TALL_ROW_CONTENT = `---
id: ${TALL_ROW_ID}
created: 2026-01-02
tags: [e2etallrow/first, e2etallrow/second, e2etallrow/third, e2etallrow/fourth, e2etallrow/fifth]
---
# A heading that ends up in the breadcrumb line
The snippet line of this row is long enough to be clipped at the right edge of the list, whatever its width is.
`;

test("w4. search window: the smallest size still shows one full result with every extra line, the banner and the footer", async ({}, testInfo) => {
	await createAndIndexNote(TALL_ROW_NOTE_PATH, TALL_ROW_CONTENT);
	// GIVEN every part that takes room is on: the simple-search chip and a banner
	await page.evaluate((id) => {
		const plugin = (window as unknown as { app: any }).app.plugins.plugins[id];
		plugin.settings.directMatchRules = plugin.settings.directMatchRules.map((rule: object) => ({ ...rule, simpleSearch: true }));
		plugin.indexNotice = () => ({ message: "Your index was built by an older version of Seeker. Reindex to get the best results.", tone: "warning", showAction: true });
	}, PLUGIN_ID);
	await openModal();
	try {
		// WHEN the still empty window is made as small as it goes
		await resizeWindowBy("bottom-right", -FAR_PX, -FAR_PX);
		expect((await windowRect()).width).toBe(MIN_SEARCH_WINDOW_WIDTH_PX);
		// THEN the footer's hints fit the smallest width
		expect(await page.locator(SEEKER_DOM.foot).evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
		// AND a result that needs more room than reserved gets it
		await page.keyboard.type(TALL_ROW_ID);
		await expect.poll(async () => (await waitForResults())[0]).toBe(titleOf(TALL_ROW_NOTE_PATH));
		await expect(page.locator(SEEKER_DOM.simpleChip)).toBeVisible();
		await expect(page.locator(SEEKER_DOM.indexBanner)).toBeVisible();
		await expectFirstResultFullyVisible();
		// AND shrinking again changes nothing: this is the minimum
		const smallest = await windowRect();
		await resizeWindowBy("bottom-right", -FAR_PX, -FAR_PX);
		expect(await windowRect()).toEqual(smallest);
		await expectFirstResultFullyVisible();
		await page.screenshot({ path: testInfo.outputPath("window-minimum-worst-case.png") });
		// AND at the bottom of the screen too
		await moveWindowBy(0, FAR_PX);
		await expectFirstResultFullyVisible();
	} finally {
		await page.evaluate((id) => {
			const plugin = (window as unknown as { app: any }).app.plugins.plugins[id];
			plugin.settings.directMatchRules = plugin.settings.directMatchRules.map((rule: object) => ({ ...rule, simpleSearch: false }));
			delete plugin.indexNotice;
		}, PLUGIN_ID);
		await closeSearchWindow();
		await deleteAndIndex(TALL_ROW_NOTE_PATH);
	}
});

test("w5. search window: at the smallest size a plain result and the filter menu are usable", async ({}, testInfo) => {
	await openModal();
	try {
		await page.keyboard.type("What does zipalign mean for a ROM?");
		await waitForResults();
		await resizeWindowBy("bottom-right", -FAR_PX, -FAR_PX);
		await expectFirstResultFullyVisible();
		await page.screenshot({ path: testInfo.outputPath("window-minimum.png") });
		await page.locator(SEEKER_DOM.searchIcon).click();
		await expectMenuUsable();
		await page.screenshot({ path: testInfo.outputPath("window-minimum-menu.png") });
		// The last row can be reached by scrolling the menu.
		await page.locator(SEEKER_DOM.suggItem).last().scrollIntoViewIfNeeded();
		await expect(page.locator(SEEKER_DOM.suggItem).last()).toBeInViewport({ ratio: 1 });
		await page.keyboard.press("Escape");
	} finally {
		await closeSearchWindow();
	}
});

test("w6. search window: releasing outside keeps it open, and closing it mid-drag saves nothing", async () => {
	await openModal();
	try {
		// WHEN the window is made narrower and the pointer is released over the backdrop
		const before = await windowRect();
		await pressAndDrag(`${SEEKER_DOM.windowHandle}.is-right`, -FAR_PX, 200);
		await page.mouse.up();
		// THEN the window is still open
		await expect(page.locator(SEEKER_DOM.modal)).toBeVisible();
		expect((await windowRect()).left).toBe(Math.round(before.left));
		const saved = await savedSearchWindow();
		// WHEN Escape closes it in the middle of another drag
		await pressAndDrag(SEEKER_DOM.windowStrip, 50, 50);
		await closeModal();
		await page.mouse.move(700, 500);
		await page.mouse.up();
		// THEN the last finished drag is what is remembered
		expect(await savedSearchWindow()).toEqual(saved);
		// WHEN the pointer capture is lost mid-drag
		await openModal();
		await page.locator(SEEKER_DOM.windowStrip).evaluate((el) => {
			// The hover moves before the press hold no capture to release.
			el.addEventListener("pointermove", (e) => {
				const { pointerId, buttons } = e as PointerEvent;
				if (buttons !== 0) el.releasePointerCapture(pointerId);
			});
		});
		await pressAndDrag(SEEKER_DOM.windowStrip, 30, 40);
		// THEN the drag is over and its place is saved, although the button is still down
		const settled = await windowRect();
		expect((await savedSearchWindow()).position).toEqual({ left: settled.left, top: settled.top });
		await page.mouse.up();
	} finally {
		await closeSearchWindow();
	}
});

test("w7. search window: a place saved on a larger monitor is pulled on screen, kept as saved, and Reset in the settings restores the default", async ({}, testInfo) => {
	await openModal();
	const defaultRect = await windowRect();
	await closeModal();
	// GIVEN a place and size from a much larger monitor
	const fromLargeMonitor = { position: { left: 3600, top: 1700 }, width: 3000, height: 1800 };
	await page.evaluate(
		({ id, geometry }) => (window as unknown as { app: any }).app.plugins.plugins[id].searchWindowStore.save(geometry),
		{ id: PLUGIN_ID, geometry: fromLargeMonitor },
	);
	try {
		// WHEN the window opens here THEN it fits, and the saved place is untouched
		await openModal();
		const [win, view] = [await windowRect(), await viewport()];
		expect(win.top).toBe(WINDOW_MARGIN_PX);
		expect(win.bottom).toBe(view.height - WINDOW_MARGIN_PX);
		expect(win.left).toBe(view.width - MIN_VISIBLE_WIDTH_PX);
		expect(await savedSearchWindow()).toEqual(fromLargeMonitor);
		await closeModal();
		// WHEN the user clicks Reset in the settings
		await page.evaluate((id) => {
			const app = (window as unknown as { app: any }).app;
			app.setting.open();
			app.setting.openTabById(id);
		}, PLUGIN_ID);
		await expect(page.locator(".seeker-settings .seeker-status-metric").first()).toBeVisible();
		const row = page.locator(".seeker-search-window-setting");
		await expect(() => row.scrollIntoViewIfNeeded({ timeout: 1_000 })).toPass();
		await page.screenshot({ path: testInfo.outputPath("settings-search-window.png") });
		await row.locator("button").click();
		await page.evaluate(() => (window as unknown as { app: any }).app.setting.close());
		// THEN the search window is back at its default place and size
		await openModal();
		expect(await windowRect()).toEqual(defaultRect);
		await closeModal();
	} finally {
		await closeSearchWindow();
	}
});

test("w8. search window: it follows a smaller Obsidian window and returns to its place when that grows back", async () => {
	const full = await viewport();
	await openModal();
	try {
		await resizeWindowBy("bottom-right", -100, 100);
		await moveWindowBy(100, 60);
		const placed = await windowRect();
		const saved = await savedSearchWindow();
		// WHEN the Obsidian window shrinks below the search window's size
		await page.setViewportSize({ width: 800, height: 480 });
		// THEN the search window fits in it, without forgetting its place
		await expect.poll(async () => (await windowRect()).bottom).toBeLessThanOrEqual(480 - WINDOW_MARGIN_PX);
		expect((await windowRect()).width).toBe(800);
		expect(await savedSearchWindow()).toEqual(saved);
		// AND it returns when the Obsidian window grows back
		await page.setViewportSize(full);
		await expect.poll(windowRect).toEqual(placed);
	} finally {
		await page.setViewportSize(full);
		await closeSearchWindow();
	}
});

test("w9. search window: in a popout it moves too, and a fixed part that grows still leaves room for a result", async () => {
	const popoutOpened = page.context().waitForEvent("page");
	await page.evaluate(() => {
		const app = (window as unknown as { app: any }).app;
		app.workspace.setActiveLeaf(app.workspace.openPopoutLeaf({ size: { width: 1100, height: 800 } }), { focus: true });
	});
	const popout = await popoutOpened;
	try {
		// Headless windows get no focus event, which is what makes Obsidian switch its active window.
		await page.evaluate(() => {
			const { win } = (window as unknown as { app: any }).app.workspace.activeLeaf.containerEl;
			Object.assign(window, { activeWindow: win, activeDocument: win.document });
		});
		await harness.runCommand(SEARCH_COMMAND_ID);
		const modal = popout.locator(SEEKER_DOM.modal);
		await expect(modal).toBeVisible();
		const drag = async (selector: string, dx: number, dy: number): Promise<void> => {
			const box = (await popout.locator(selector).boundingBox())!;
			const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
			await popout.mouse.move(x, y);
			await popout.mouse.down();
			await popout.mouse.move(x + dx, y + dy, { steps: DRAG_STEPS });
			await popout.mouse.up();
		};
		// WHEN the window is moved
		const before = (await modal.boundingBox())!;
		await drag(SEEKER_DOM.windowStrip, 30, 40);
		// THEN it follows the pointer
		expect((await modal.boundingBox())!.y).toBeCloseTo(before.y + 40, 0);
		// WHEN it has its smallest height and the footer grows
		await drag(`${SEEKER_DOM.windowHandle}.is-bottom`, 0, -FAR_PX);
		const smallest = (await modal.boundingBox())!.height;
		const added = await popout.locator(SEEKER_DOM.foot).evaluate((el: HTMLElement, grownPx) => {
			const height = el.offsetHeight;
			el.setCssProps({ height: `${grownPx}px` });
			return el.offsetHeight - height;
		}, GROWN_FOOT_HEIGHT_PX);
		// THEN the window grows with it (the popout's own ResizeObserver fires)
		await expect.poll(async () => (await modal.boundingBox())!.height).toBe(smallest + added);
		await popout.keyboard.press("Escape");
	} finally {
		await page.evaluate(() => {
			const w = window as unknown as { app: any };
			Object.assign(window, { activeWindow: window, activeDocument: document });
			w.app.workspace.activeLeaf.detach();
		});
		await resetSearchWindow();
	}
});

// ── Removal helpers ─────────────────────────────────────────────────────────
// All search here goes straight through the orchestrator (headless, no modal) so
// a removal assertion reads the index directly, not the rendered UI. bm25 > 0 is
// the deterministic "this note lexically contains the token" signal: a query
// token with no postings scores 0 on every note, so "gone from the index" is a
// hard fact, not a ranking-noise judgement.
interface SearchHit {
	note_path: string;
	bm25: number;
}

async function searchHits(query: string, topK = 30): Promise<SearchHit[]> {
	return page.evaluate(
		async ({ pluginId, query, topK }) => {
			const plugin = (window as unknown as { app: any }).app.plugins.plugins[pluginId];
			// The model is already loaded by test c; this is a no-op fast path that
			// also guards against running headless before a cold load completes.
			await plugin.ensureModelLoaded();
			const { results } = await plugin.orchestrator.search(query, topK);
			return results.map((r: { note_path: string; ranking_signals?: { bm25?: number } }) => ({
				note_path: r.note_path,
				bm25: r.ranking_signals?.bm25 ?? 0,
			}));
		},
		{ pluginId: PLUGIN_ID, query, topK },
	);
}

/** True when the query is a lexical hit on `notePath` (token present in its index). */
function isLexicalHit(hits: SearchHit[], notePath: string): boolean {
	return hits.some((h) => h.note_path === notePath && h.bm25 > 0);
}

/**
 * Create a note through Obsidian, prove the plugin's OWN `create` handler
 * enqueued it (the removal-event wiring the ticket calls for, in reverse), then
 * drain the queue via the production flush. Returns whether the event fired.
 */
async function createAndIndexNote(notePath: string, content: string): Promise<boolean> {
	return page.evaluate(
		async ({ pluginId, notePath, content, timeoutMs }) => {
			const app = (window as unknown as { app: any }).app;
			const plugin = app.plugins.plugins[pluginId];
			await app.vault.create(notePath, content);
			const deadline = Date.now() + timeoutMs;
			while (!plugin.dirtyQueue.has(notePath) && Date.now() < deadline) {
				await new Promise((r) => setTimeout(r, 50));
			}
			const queuedByCreateEvent = plugin.dirtyQueue.has(notePath);
			await plugin.flushDirty();
			return queuedByCreateEvent;
		},
		{ pluginId: PLUGIN_ID, notePath, content, timeoutMs: EVENT_QUEUE_TIMEOUT_MS },
	);
}

/**
 * Delete a file through Obsidian, prove the plugin's `delete` handler enqueued
 * the removal, then drain. Returns whether the delete event fired — the explicit
 * "we get an event for removal" check the ticket asks for.
 */
async function deleteAndIndex(notePath: string): Promise<boolean> {
	return page.evaluate(
		async ({ pluginId, notePath, timeoutMs }) => {
			const app = (window as unknown as { app: any }).app;
			const plugin = app.plugins.plugins[pluginId];
			const file = app.vault.getAbstractFileByPath(notePath);
			if (!file) throw new Error(`e2e: file to delete not found: ${notePath}`);
			await app.vault.delete(file);
			const deadline = Date.now() + timeoutMs;
			while (!plugin.deletedQueue.has(notePath) && Date.now() < deadline) {
				await new Promise((r) => setTimeout(r, 50));
			}
			const queuedByDeleteEvent = plugin.deletedQueue.has(notePath);
			await plugin.flushDirty();
			return queuedByDeleteEvent;
		},
		{ pluginId: PLUGIN_ID, notePath, timeoutMs: EVENT_QUEUE_TIMEOUT_MS },
	);
}

/**
 * Edit a note's text and re-index it. Seeker indexes edits when you LEAVE a note
 * (active-leaf-change → enqueueIfDirty), not on a raw `modify`, so we mirror that
 * exact path, then drain.
 */
async function modifyAndIndex(notePath: string, content: string): Promise<void> {
	await page.evaluate(
		async ({ pluginId, notePath, content }) => {
			const app = (window as unknown as { app: any }).app;
			const plugin = app.plugins.plugins[pluginId];
			const file = app.vault.getAbstractFileByPath(notePath);
			if (!file) throw new Error(`e2e: file to modify not found: ${notePath}`);
			await app.vault.modify(file, content);
			await plugin.enqueueIfDirty(file);
			await plugin.flushDirty();
		},
		{ pluginId: PLUGIN_ID, notePath, content },
	);
}

// ── Similar-notes panel (e5) ────────────────────────────────────────────────

/** Open a vault note in the main area (the panel follows the active note). */
async function openNoteInMain(notePath: string): Promise<void> {
	await page.evaluate(async (notePath) => {
		const app = (window as unknown as { app: any }).app;
		const file = app.vault.getAbstractFileByPath(notePath);
		if (!file) throw new Error(`e2e: note not found: ${notePath}`);
		await app.workspace.getLeaf(false).openFile(file);
	}, notePath);
}

async function detachSimilarNotesPanel(): Promise<void> {
	await page.evaluate((viewType) => {
		const app = (window as unknown as { app: any }).app;
		for (const leaf of app.workspace.getLeavesOfType(viewType)) leaf.detach();
	}, SIMILAR_NOTES_VIEW_TYPE);
}

test("e5. similar notes panel: the command opens it for the active note, it draws nodes and follows a note switch and going back", async () => {
	const [noteA, noteB] = fs.readdirSync(CORPUS_DIR).filter((f) => f.endsWith(".md")).sort();
	const titleOf = (f: string): string => f.replace(/\.md$/, "");
	await openNoteInMain(noteA);
	await harness.runCommand(SIMILAR_NOTES_COMMAND_ID);
	try {
		await expect(page.locator(SEEKER_DOM.similarView)).toBeVisible();
		await expect(page.locator(SEEKER_DOM.similarSource)).toHaveText(titleOf(noteA));
		await expect(page.locator(SEEKER_DOM.similarMapReady)).toBeVisible({ timeout: RESULTS_TIMEOUT_MS });
		const rowsForA = await page.locator(SEEKER_DOM.similarRow).count();
		expect(rowsForA).toBeGreaterThan(1);
		// One node per listed note, and the note itself is never among them.
		await expect(page.locator(SEEKER_DOM.similarMapNode)).toHaveCount(rowsForA);
		expect(await page.locator(SEEKER_DOM.similarRow).allTextContents()).not.toContain(titleOf(noteA));

		await openNoteInMain(noteB);
		await expect(page.locator(SEEKER_DOM.similarSource)).toHaveText(titleOf(noteB));
		await expect(page.locator(SEEKER_DOM.similarMapReady)).toBeVisible({ timeout: RESULTS_TIMEOUT_MS });
		expect(await page.locator(SEEKER_DOM.similarRow).allTextContents()).not.toContain(titleOf(noteB));

		// Navigate back inside the SAME main tab (the leaf does not change, only its file):
		// the panel must return to A — the way back after opening a similar note.
		await harness.runCommand("app:go-back");
		await expect(page.locator(SEEKER_DOM.similarSource)).toHaveText(titleOf(noteA));
	} finally {
		// Leave the layout as the later tests expect it (no right sidebar panel).
		await detachSimilarNotesPanel();
	}
});

test("e6. similar notes panel: clicking a graph node opens that note", async () => {
	const [noteA] = fs.readdirSync(CORPUS_DIR).filter((f) => f.endsWith(".md")).sort();
	await openNoteInMain(noteA);
	await harness.runCommand(SIMILAR_NOTES_COMMAND_ID);
	try {
		await expect(page.locator(SEEKER_DOM.similarMapReady)).toBeVisible({ timeout: RESULTS_TIMEOUT_MS });
		// Not the pre-selected node 0, so the click also crosses a hover re-selection.
		const index = 1;
		const expectedPath = await page.locator(`${SEEKER_DOM.similarRow}[data-result-index="${index}"]`).getAttribute("title");
		// A real hand moves a pixel or two between press and release; Playwright's click() does not.
		const box = await page.locator(`${SEEKER_DOM.similarMapNode}[data-result-index="${index}"] .seeker-map-dot`).boundingBox();
		if (box === null) throw new Error(`e2e: map node not laid out: index=[${index}]`);
		const x = box.x + box.width / 2;
		const y = box.y + box.height / 2;
		// The user is reading the note: the main tab, not the panel, has focus.
		await page.evaluate(() => {
			const ws = (window as unknown as { app: any }).app.workspace;
			ws.setActiveLeaf(ws.getLeaf(false), { focus: true });
		});
		// Glide in from off the node, as a hand does, so hover fires on the way.
		await page.mouse.move(x - 20, y - 20);
		await page.mouse.move(x, y, { steps: 5 });
		await page.mouse.down();
		// The graph redraws on its own (a resize settling, an index change), so a
		// human-length press can straddle a redraw that replaces the pressed node.
		// That lost the click (Chromium drops it when the pressed element leaves the
		// DOM); force one here instead of hoping for the timing.
		await page.evaluate((viewType) => {
			const app = (window as unknown as { app: any }).app;
			app.workspace.getLeavesOfType(viewType)[0].view.graph.relayout();
		}, SIMILAR_NOTES_VIEW_TYPE);
		await page.mouse.move(x + 1, y + 1);
		await page.mouse.up();
		await expect
			.poll(() =>
				page.evaluate(() => (window as unknown as { app: any }).app.workspace.getActiveFile()?.path ?? null),
			)
			.toBe(expectedPath);
	} finally {
		await detachSimilarNotesPanel();
	}
});

// e6b/e6c replay an event stream recorded in a user's Obsidian (and not produced
// by headless Chromium): every mouse move over a node fired `mouseenter` again,
// and the press's mousedown/mouseup were targeted at the node's PARENT layer
// (pointerdown still hit the node).

/** Opens the panel for the first corpus note and waits for its graph. */
async function openSimilarNotesGraph(): Promise<void> {
	const [noteA] = fs.readdirSync(CORPUS_DIR).filter((f) => f.endsWith(".md")).sort();
	await openNoteInMain(noteA);
	await harness.runCommand(SIMILAR_NOTES_COMMAND_ID);
	await expect(page.locator(SEEKER_DOM.similarMapReady)).toBeVisible({ timeout: RESULTS_TIMEOUT_MS });
}

test("e6b. similar notes panel: re-hovering the selected node leaves the graph's DOM alone", async () => {
	await openSimilarNotesGraph();
	try {
		const childListChanges = await page.evaluate((nodeSelector) => {
			const node = document.querySelector(`${nodeSelector}[data-result-index="1"]`)!;
			node.dispatchEvent(new MouseEvent("mouseenter"));
			const changes: MutationRecord[] = [];
			const observer = new MutationObserver((records) => changes.push(...records));
			observer.observe(document.querySelector(".seeker-similar-view .seeker-map-canvas")!, {
				childList: true,
				subtree: true,
			});
			node.dispatchEvent(new MouseEvent("mouseenter"));
			changes.push(...observer.takeRecords());
			observer.disconnect();
			return changes.length;
		}, SEEKER_DOM.similarMapNode);
		expect(childListChanges).toBe(0);
	} finally {
		await detachSimilarNotesPanel();
	}
});

test("e6c. similar notes panel: a node click opens the note even when the press lands on the node's layer", async () => {
	await openSimilarNotesGraph();
	try {
		const index = 1;
		const expectedPath = await page.locator(`${SEEKER_DOM.similarRow}[data-result-index="${index}"]`).getAttribute("title");
		await page.evaluate(
			({ nodeSelector, index }) => {
				const ws = (window as unknown as { app: any }).app.workspace;
				ws.setActiveLeaf(ws.getLeaf(false), { focus: true });
				const node = document.querySelector(`${nodeSelector}[data-result-index="${index}"]`)!;
				const box = node.querySelector(".seeker-map-dot")!.getBoundingClientRect();
				const at = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2, button: 0, bubbles: true };
				node.dispatchEvent(new MouseEvent("mouseenter"));
				const layer = node.parentElement!;
				layer.dispatchEvent(new MouseEvent("mousedown", at));
				layer.dispatchEvent(new MouseEvent("mouseup", at));
				layer.dispatchEvent(new MouseEvent("click", at));
			},
			{ nodeSelector: SEEKER_DOM.similarMapNode, index },
		);
		await expect
			.poll(() =>
				page.evaluate(() => (window as unknown as { app: any }).app.workspace.getActiveFile()?.path ?? null),
			)
			.toBe(expectedPath);
	} finally {
		await detachSimilarNotesPanel();
	}
});

/** Similar-notes list state as saved in the plugin's data.json. */
function persistedSimilarList(): Promise<{ collapsed: boolean | null; share: number | null }> {
	return page.evaluate(async (pluginId) => {
		const plugin = (window as unknown as { app: any }).app.plugins.plugins[pluginId];
		const data = await plugin.loadData();
		return { collapsed: data?.similarNotesListCollapsed ?? null, share: data?.similarNotesListShare ?? null };
	}, PLUGIN_ID);
}

/** The panel's drawn graph height: changes only on a re-layout. */
async function drawnSimilarGraphHeight(): Promise<number> {
	return Number(await page.locator(SEEKER_DOM.similarMapSvg).getAttribute("height"));
}

/** Drags the panel's graph/list divider to page y `toY`. */
async function dragSimilarDividerTo(toY: number): Promise<void> {
	const box = await page.locator(SEEKER_DOM.similarDivider).boundingBox();
	if (box === null) throw new Error("similar-notes divider has no layout box");
	const x = box.x + box.width / 2;
	await page.mouse.move(x, box.y + box.height / 2);
	await page.mouse.down();
	await page.mouse.move(x, toY, { steps: DRAG_STEPS });
	await page.mouse.up();
}

/** How far e6d drags the divider up from the bottom: well past MIN_LIST_HEIGHT_PX (64). */
const SIMILAR_LIST_DRAG_UP_PX = 200;
/** `DEFAULT_LIST_SHARE` in `src/similar-notes-split.ts`. */
const DEFAULT_SIMILAR_LIST_SHARE = 0.5;

test("e6d. similar notes panel: the note list hides from the popover or by dragging the divider down, the graph takes its room, and it shows again", async () => {
	await openSimilarNotesGraph();
	try {
		const firstRow = page.locator(SEEKER_DOM.similarRow).first();
		const showList = page.locator(SEEKER_DOM.similarShowList);
		await expect(firstRow).toBeVisible();
		const splitGraphHeight = await drawnSimilarGraphHeight();

		// 1) The popover checkbox.
		await page.locator(SEEKER_DOM.similarTuneButton).click();
		await showList.uncheck();
		await expect(firstRow).toBeHidden();
		// Re-laid out into the freed height, and saved to data.json.
		await expect.poll(drawnSimilarGraphHeight).toBeGreaterThan(splitGraphHeight);
		await expect.poll(async () => (await persistedSimilarList()).collapsed).toBe(true);
		await showList.check();
		await expect(firstRow).toBeVisible();
		await expect.poll(async () => (await persistedSimilarList()).collapsed).toBe(false);
		await page.locator(SEEKER_DOM.similarTuneButton).click();

		// 2) The divider: dragged to the panel's bottom edge, the list hides…
		const view = await page.locator(SEEKER_DOM.similarView).boundingBox();
		if (view === null) throw new Error("similar-notes view has no layout box");
		await dragSimilarDividerTo(view.y + view.height - 1);
		await expect(firstRow).toBeHidden();
		await expect.poll(async () => (await persistedSimilarList()).collapsed).toBe(true);
		// …and the checkbox follows the divider.
		await expect(showList).not.toBeChecked();
		// …and the divider's hover hint no longer offers hiding a hidden list.
		await expect(page.locator(SEEKER_DOM.similarDivider)).toHaveAttribute("aria-label", /show the list/);

		// Dragged back up from the bottom, it shows again with a new share.
		const bottom = await page.locator(SEEKER_DOM.similarDivider).boundingBox();
		if (bottom === null) throw new Error("similar-notes divider has no layout box");
		await dragSimilarDividerTo(bottom.y - SIMILAR_LIST_DRAG_UP_PX);
		await expect(firstRow).toBeVisible();
		await expect.poll(persistedSimilarList).toEqual({ collapsed: false, share: expect.any(Number) });

		// Double-click resets the default split (also leaves it for later runs).
		await page.locator(SEEKER_DOM.similarDivider).dblclick();
		await expect.poll(persistedSimilarList).toEqual({ collapsed: false, share: DEFAULT_SIMILAR_LIST_SHARE });
	} finally {
		await detachSimilarNotesPanel();
	}
});

// Direct-match rules (`src/direct-match.ts`): the plugin's DEFAULT rule
// (`^tid_.*_e$` → `id`, seeded because the e2e vault has no data.json) pins the
// note whose frontmatter `id` equals the typed word above every ranked result,
// even above a note that repeats the id in its title and body.
const DIRECT_MATCH_ID = "tid_e2edirectmatch_e";
const DIRECT_MATCH_NOTE_PATH = "e2e-direct-match-target.md";
const DIRECT_MATCH_LOUD_NOTE_PATH = "e2e-direct-match-mentions.md";

test("e7. direct match: typing a note's frontmatter id lists that note first, labeled; the settings tab shows the default rule", async ({}, testInfo) => {
	// GIVEN a note with the id in frontmatter only, and a note that repeats it in its text
	await createAndIndexNote(DIRECT_MATCH_NOTE_PATH, `---\nid: ${DIRECT_MATCH_ID}\n---\nQuarterly planning notes for the garden project.\n`);
	await createAndIndexNote(
		DIRECT_MATCH_LOUD_NOTE_PATH,
		`# ${DIRECT_MATCH_ID}\n\n${DIRECT_MATCH_ID} ${DIRECT_MATCH_ID} is mentioned here many times: ${DIRECT_MATCH_ID}.\n`,
	);
	// WHEN the id is typed into the modal
	await openModal();
	try {
		await page.keyboard.type(DIRECT_MATCH_ID);
		// THEN the note whose id equals it is the first row
		await expect.poll(async () => (await waitForResults())[0], { timeout: RESULTS_TIMEOUT_MS }).toBe(titleOf(DIRECT_MATCH_NOTE_PATH));
		// AND only that row carries the direct-match label (the ranked note that repeats the id does not)
		const rowOf = (notePath: string) =>
			page.locator(SEEKER_DOM.resultRow, {
				has: page.locator(SEEKER_DOM.resultTitle, { hasText: new RegExp(`^${titleOf(notePath)}$`) }),
			});
		await expect(rowOf(DIRECT_MATCH_NOTE_PATH).locator(SEEKER_DOM.resultDirectBadge)).toHaveText(`Direct match · id = ${DIRECT_MATCH_ID}`);
		await expect(rowOf(DIRECT_MATCH_LOUD_NOTE_PATH)).toBeVisible(); // a hidden badge on a missing row proves nothing
		await expect(rowOf(DIRECT_MATCH_LOUD_NOTE_PATH).locator(SEEKER_DOM.resultDirectBadge)).toBeHidden();
		await page.locator(SEEKER_DOM.modal).screenshot({ path: testInfo.outputPath("modal-direct-match.png") });
	} finally {
		await closeModal();
	}

	// AND the settings tab lists the default rule (screenshot kept for a visual check)
	await page.evaluate((pluginId) => {
		const app = (window as unknown as { app: any }).app;
		app.setting.open();
		app.setting.openTabById(pluginId);
	}, PLUGIN_ID);
	try {
		// The tab re-renders once (detaching every row) when its async index stats land;
		// wait for the stats metrics so the rows below are the final ones.
		await expect(page.locator(".seeker-settings .seeker-status-metric").first()).toBeVisible();
		const ruleRow = page.locator(".seeker-direct-rule").first();
		await expect(ruleRow.locator("input").first()).toHaveValue("^tid_.*_e$");
		// A late re-render of the tab was seen to detach the row mid-scroll: retry on the fresh row.
		await expect(() => ruleRow.scrollIntoViewIfNeeded({ timeout: 1_000 })).toPass();
		await page.screenshot({ path: testInfo.outputPath("settings-direct-matches.png") });
	} finally {
		await page.evaluate(() => (window as unknown as { app: any }).app.setting.close());
	}
});

const FILE_NAME_NOTE_PATH = "tmp.md";

/** Hold every search until the returned function runs, so a test sees the pending state. */
async function blockSearch(): Promise<() => Promise<void>> {
	await page.evaluate((pluginId) => {
		const w = window as unknown as { app: any; releaseSearch: () => void };
		const orchestrator = w.app.plugins.plugins[pluginId].orchestrator;
		const gate = new Promise<void>((resolve) => { w.releaseSearch = resolve; });
		orchestrator.search = async function (...args: unknown[]) {
			await gate;
			return Object.getPrototypeOf(this).search.apply(this, args);
		};
	}, PLUGIN_ID);
	return () => page.evaluate((pluginId) => {
		const w = window as unknown as { app: any; releaseSearch: () => void };
		w.releaseSearch();
		delete w.app.plugins.plugins[pluginId].orchestrator.search;
	}, PLUGIN_ID);
}

test("e8. file-name match: typing a note's exact name lists it while the search still runs, and it stays first", async ({}, testInfo) => {
	// GIVEN a note named "tmp", and a search that cannot finish until released
	await createAndIndexNote(FILE_NAME_NOTE_PATH, "Scratch space for garden ideas and shopping lists, cleared every week.\n");
	const releaseSearch = await blockSearch();
	try {
		await openModal();
		// WHEN its name is typed
		await page.keyboard.type("tmp");
		// THEN it is listed, labeled, while the search is pending
		const firstRow = page.locator(SEEKER_DOM.resultRow).first();
		await expect(firstRow.locator(SEEKER_DOM.resultTitle)).toHaveText("tmp");
		await expect(firstRow.locator(SEEKER_DOM.resultDirectBadge)).toHaveText("File name match");
		await expect(page.locator(".seeker-empty")).toContainText("Searching the rest");
		// AND the recent searches of the resting state are gone
		await expect(page.locator(".seeker-recents")).toHaveCount(0);
		await page.locator(SEEKER_DOM.modal).screenshot({ path: testInfo.outputPath("modal-file-name-pending.png") });
		// AND it is still first when the full results land
		await releaseSearch();
		await expect.poll(async () => (await resultTitles()).length, { timeout: RESULTS_TIMEOUT_MS }).toBeGreaterThan(1);
		expect((await resultTitles())[0]).toBe("tmp");
		await page.locator(SEEKER_DOM.modal).screenshot({ path: testInfo.outputPath("modal-file-name-done.png") });
		// AND Enter opens it
		await page.keyboard.press("Enter");
		await expect
			.poll(() => page.evaluate(() => (window as unknown as { app: any }).app.workspace.getActiveFile()?.path))
			.toBe(FILE_NAME_NOTE_PATH);
	} finally {
		await releaseSearch();
	}
});

test("e8a. file-name match: pasting a note's absolute path lists it while the search still runs", async () => {
	// GIVEN the note "tmp" of e8, and a search that cannot finish until released
	const absolutePath = await page.evaluate(
		(notePath) => (window as unknown as { app: any }).app.vault.adapter.getFullPath(notePath) as string,
		FILE_NAME_NOTE_PATH,
	);
	const releaseSearch = await blockSearch();
	try {
		await openModal();
		// WHEN its absolute path is pasted
		await page.keyboard.insertText(absolutePath);
		// THEN it is listed and labeled while the search is pending
		const firstRow = page.locator(SEEKER_DOM.resultRow).first();
		await expect(firstRow.locator(SEEKER_DOM.resultTitle)).toHaveText("tmp");
		await expect(firstRow.locator(SEEKER_DOM.resultDirectBadge)).toHaveText("File name match");
		await releaseSearch();
		await closeModal();
	} finally {
		await releaseSearch();
	}
});

test("e8b. file-name match with a filter: a filter the note passes lists it while the search still runs, one it fails never does", async ({}, testInfo) => {
	// GIVEN the note "tmp" of e8, opened there just now, and a search that cannot finish until released
	const releaseSearch = await blockSearch();
	const pendingBadge = page.locator(SEEKER_DOM.resultDirectBadge, { hasText: "File name match" });
	try {
		await openModal();
		// WHEN a filter pill the note passes and its exact name are typed
		await page.keyboard.type("opened-after:7d tmp");
		// THEN it is listed, labeled, while the search is pending
		await expect(page.locator(SEEKER_DOM.modal).locator(".seeker-pill")).toHaveCount(1);
		await expect(page.locator(SEEKER_DOM.resultRow)).toHaveCount(1);
		await expect(pendingBadge).toBeVisible();
		await expect(page.locator(".seeker-empty")).toContainText("Searching the rest");
		await page.locator(SEEKER_DOM.modal).screenshot({ path: testInfo.outputPath("modal-file-name-filter-pending.png") });
		// AND it is still first when the full results land
		await releaseSearch();
		await expect(page.locator(".seeker-empty")).toHaveCount(0, { timeout: RESULTS_TIMEOUT_MS });
		expect((await waitForResults())[0]).toBe("tmp");
		await expect(pendingBadge).toBeVisible();
		await closeModal();

		// WHEN the filter excludes the note THEN no such row shows, neither while the search runs nor after
		const releaseExcluding = await blockSearch();
		try {
			await openModal();
			await page.keyboard.type(".canvas tmp");
			await expect(page.locator(".seeker-skeleton").first()).toBeVisible();
			await expect(page.locator(SEEKER_DOM.resultRow)).toHaveCount(0);
		} finally {
			await releaseExcluding();
		}
		await expect(page.locator(".seeker-empty")).toContainText("No notes match", { timeout: RESULTS_TIMEOUT_MS });
		await expect(page.locator(SEEKER_DOM.resultRow)).toHaveCount(0);
		await closeModal();
	} finally {
		await releaseSearch();
	}
});

test("f. deleting a note removes it from the index", async () => {
	const queuedOnCreate = await createAndIndexNote(
		REMOVAL_NOTE_PATH,
		`# ${REMOVAL_TOKEN} research log\n\n` +
			`${REMOVAL_TOKEN} is a fictional element documented here for the Seeker ` +
			`end-to-end removal test. It stays searchable by its unique name until the note is deleted.\n`,
	);
	expect(queuedOnCreate, "the plugin's create handler should enqueue the new note").toBe(true);

	// Precondition: the unique token is searchable (a real lexical hit on the note).
	await expect
		.poll(async () => isLexicalHit(await searchHits(REMOVAL_TOKEN), REMOVAL_NOTE_PATH), {
			timeout: RESULTS_TIMEOUT_MS,
			message: `expected ${REMOVAL_NOTE_PATH} to be searchable by "${REMOVAL_TOKEN}" after indexing`,
		})
		.toBe(true);

	const queuedOnDelete = await deleteAndIndex(REMOVAL_NOTE_PATH);
	expect(queuedOnDelete, "the plugin's delete handler should enqueue the removal").toBe(true);

	// The note (and its chunk) must be gone entirely — no stale hit of any kind.
	await expect
		.poll(async () => (await searchHits(REMOVAL_TOKEN)).some((h) => h.note_path === REMOVAL_NOTE_PATH), {
			timeout: RESULTS_TIMEOUT_MS,
			message: `expected ${REMOVAL_NOTE_PATH} to be absent from results after deletion`,
		})
		.toBe(false);
});

test("g. removing text from a note clears it from the index (no stale data)", async () => {
	await createAndIndexNote(
		EDIT_NOTE_PATH,
		`# Seeker edit removal note\n\n` +
			`This note mentions ${EDIT_TOKEN}, a unique marker token used to prove that ` +
			`stale chunks are cleared when the text is removed.\n`,
	);

	await expect
		.poll(async () => isLexicalHit(await searchHits(EDIT_TOKEN), EDIT_NOTE_PATH), {
			timeout: RESULTS_TIMEOUT_MS,
			message: `expected ${EDIT_NOTE_PATH} to be searchable by "${EDIT_TOKEN}" after indexing`,
		})
		.toBe(true);

	// Remove ONLY the marker; the note itself lives on. Re-index must drop the
	// stale chunk so the token has zero lexical presence anywhere in the vault.
	await modifyAndIndex(
		EDIT_NOTE_PATH,
		`# Seeker edit removal note\n\n` +
			`The unique marker has been removed; this note now holds only generic filler ` +
			`text about nothing in particular.\n`,
	);

	await expect
		.poll(async () => (await searchHits(EDIT_TOKEN)).every((h) => h.bm25 === 0), {
			timeout: RESULTS_TIMEOUT_MS,
			message: `expected no lexical hits for "${EDIT_TOKEN}" after the marker was edited out`,
		})
		.toBe(true);

	await deleteAndIndex(EDIT_NOTE_PATH); // cleanup
});

test("h. deleting an OCR'd image removes it from the index", async () => {
	test.setTimeout(OCR_TEST_TIMEOUT_MS);

	// Enable image OCR (default-off) and wire the desktop engine. The harness
	// boots on DEFAULT settings, so this is the one test that opts in.
	await page.evaluate((pluginId) => {
		const plugin = (window as unknown as { app: any }).app.plugins.plugins[pluginId];
		plugin.settings.indexImages = true;
		plugin.refreshOcrEngine();
	}, PLUGIN_ID);

	// Render known text into a PNG in-page (no committed binary fixture, no
	// licensing question) and index it through the real create → OCR → embed path.
	const queuedOnCreate = await page.evaluate(
		async ({ pluginId, imagePath, lines, timeoutMs }) => {
			const app = (window as unknown as { app: any }).app;
			const plugin = app.plugins.plugins[pluginId];
			// Size the canvas to the measured text so nothing clips off the edge
			// (a clipped word OCRs into a truncated token that misses the query).
			const FONT = "56px sans-serif";
			const PAD = 60;
			const LINE_H = 84;
			const measure = document.createElement("canvas").getContext("2d")!;
			measure.font = FONT;
			const textWidth = Math.max(...lines.map((l) => measure.measureText(l).width));
			const canvas = document.createElement("canvas");
			canvas.width = Math.ceil(textWidth) + PAD * 2;
			canvas.height = LINE_H * lines.length + PAD * 2;
			const ctx = canvas.getContext("2d")!; // sizing above reset any prior state
			ctx.fillStyle = "#ffffff";
			ctx.fillRect(0, 0, canvas.width, canvas.height);
			ctx.fillStyle = "#000000";
			ctx.font = FONT;
			ctx.textBaseline = "top";
			lines.forEach((l, i) => ctx.fillText(l, PAD, PAD + i * LINE_H));
			const blob: Blob = await new Promise((res) => canvas.toBlob((b) => res(b!), "image/png"));
			const bytes = await blob.arrayBuffer();
			await app.vault.createBinary(imagePath, bytes);
			const deadline = Date.now() + timeoutMs;
			while (!plugin.dirtyQueue.has(imagePath) && Date.now() < deadline) {
				await new Promise((r) => setTimeout(r, 50));
			}
			const queued = plugin.dirtyQueue.has(imagePath);
			// Drains through reindexDelta → ocrPrepass (streams tesseract on first
			// use) → embed; awaited, so OCR + indexing are complete on return.
			await plugin.flushDirty();
			return queued;
		},
		{ pluginId: PLUGIN_ID, imagePath: OCR_IMAGE_PATH, lines: OCR_IMAGE_LINES, timeoutMs: EVENT_QUEUE_TIMEOUT_MS },
	);
	expect(queuedOnCreate, "the plugin's create handler should enqueue the new image").toBe(true);

	// Precondition: the OCR'd word is a lexical hit on the image document.
	await expect
		.poll(async () => isLexicalHit(await searchHits(OCR_QUERY), OCR_IMAGE_PATH), {
			timeout: RESULTS_TIMEOUT_MS,
			message: `expected ${OCR_IMAGE_PATH} to be searchable by its OCR text "${OCR_QUERY}" after indexing`,
		})
		.toBe(true);

	const queuedOnDelete = await deleteAndIndex(OCR_IMAGE_PATH);
	expect(queuedOnDelete, "the plugin's delete handler should enqueue the image removal").toBe(true);

	// The image document must be gone — no stale OCR hit.
	await expect
		.poll(async () => (await searchHits(OCR_QUERY)).some((h) => h.note_path === OCR_IMAGE_PATH), {
			timeout: RESULTS_TIMEOUT_MS,
			message: `expected ${OCR_IMAGE_PATH} to be absent from results after deletion`,
		})
		.toBe(false);
});
