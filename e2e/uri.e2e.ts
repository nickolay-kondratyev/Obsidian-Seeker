import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { ObsidianHarness } from "./obsidianHarness";

/**
 * `obsidian://seeker` as an external key press fires it: a second Obsidian
 * process hands the raw, percent-encoded URL to the running one. No index is
 * needed: every assertion is about the search window and its query field.
 */

test.describe.configure({ mode: "default" });

/** Duplicated from `src/` on purpose: importing it pulls in `obsidian` (types-only under node). */
const SEEKER_DOM = {
	modal: ".seeker-modal",
	edit: ".seeker-edit",
	openedAfterPill: ".seeker-pill-opened-after",
} as const;

/** The URLs external tools use; keep them byte-for-byte. */
const PLAIN_SEARCH_URI = "obsidian://seeker";
const LAST_7_DAYS_URI = "obsidian://seeker?query=opened-after%3A7d%20";
const TYPED_TEXT = "zipalign";

let harness: ObsidianHarness;
let page: Page;

test.beforeAll(async () => {
	harness = await ObsidianHarness.launch();
	page = harness.page;
});

test.afterAll(async () => {
	await harness?.close();
});

test.afterEach(async () => {
	// Also clears stacked windows, so one failure does not fail the next test.
	while ((await page.locator(SEEKER_DOM.modal).count()) > 0) await page.keyboard.press("Escape");
});

function isQueryFieldFocused(): Promise<boolean> {
	return page.evaluate(
		(edit) => document.activeElement?.matches(edit) ?? false,
		SEEKER_DOM.edit,
	);
}

async function openPlainSearch(): Promise<void> {
	await harness.openUri(PLAIN_SEARCH_URI);
	await expect(page.locator(SEEKER_DOM.modal)).toHaveCount(1);
}

test("the plain URI opens search with an empty, focused query field", async () => {
	await openPlainSearch();
	await expect(page.locator(SEEKER_DOM.edit)).toHaveText("");
	await expect.poll(isQueryFieldFocused).toBe(true);
});

test("the 7-day URI opens search with its filter as a pill", async () => {
	await harness.openUri(LAST_7_DAYS_URI);
	await expect(page.locator(SEEKER_DOM.openedAfterPill)).toHaveCount(1);
});

test("a second plain URI keeps the open search and its typed text, and focuses it", async () => {
	await openPlainSearch();
	await page.keyboard.type(TYPED_TEXT);
	await page.evaluate(() => (document.activeElement as HTMLElement).blur());
	await harness.openUri(PLAIN_SEARCH_URI);
	await expect.poll(isQueryFieldFocused).toBe(true);
	await expect(page.locator(SEEKER_DOM.modal)).toHaveCount(1);
	await expect(page.locator(SEEKER_DOM.edit)).toHaveText(TYPED_TEXT);
});

test("a URI with a query replaces the open search: one window, focused, with only the new filter", async () => {
	await openPlainSearch();
	await page.keyboard.type(TYPED_TEXT);
	await harness.openUri(LAST_7_DAYS_URI);
	await expect(page.locator(SEEKER_DOM.openedAfterPill)).toHaveCount(1);
	await expect(page.locator(SEEKER_DOM.modal)).toHaveCount(1);
	await expect(page.locator(SEEKER_DOM.edit)).not.toContainText(TYPED_TEXT);
	await expect.poll(isQueryFieldFocused).toBe(true);
});

test("the plain URI opens a new, empty search after Escape closed the last one", async () => {
	await openPlainSearch();
	await page.keyboard.type(TYPED_TEXT);
	await page.keyboard.press("Escape");
	await expect(page.locator(SEEKER_DOM.modal)).toHaveCount(0);
	await openPlainSearch();
	await expect(page.locator(SEEKER_DOM.edit)).toHaveText("");
});

test("disabling the plugin closes the open search", async () => {
	await openPlainSearch();
	await harness.disablePlugin();
	await expect(page.locator(SEEKER_DOM.modal)).toHaveCount(0);
});
