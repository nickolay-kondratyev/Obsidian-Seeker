// Custom search commands, from Save in the manager to the command palette: the REAL
// manager modal and plugin wiring, with Obsidian's command registry and settings
// file faked. The pure rules are in custom-search-commands.test.ts.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import SeekerPlugin from './main';
import { CustomSearchCommandsModal } from './custom-search-commands-modal';
import { SeekerSearchModal } from './search-modal';
import type { CustomSearchCommand } from './custom-search-commands';

interface PaletteCommand { id: string; name: string; callback: () => void; }
interface PluginInternals {
    settings: { customSearchCommands: CustomSearchCommand[] };
    logger: unknown;
    openCustomSearchCommandsModal(): void;
}
interface ManagerInternals { draft: CustomSearchCommand[]; save(): Promise<void>; }

const FOLDER_NOTES: CustomSearchCommand = { id: '', name: 'Folder notes', query: 'is:folder-note' };
const SAVED: CustomSearchCommand = { ...FOLDER_NOTES, id: 'folder-notes' };
const PALETTE_ID = 'custom-search-folder-notes';

let palette: Map<string, PaletteCommand>;
let savedToDisk: CustomSearchCommand[] | null;
let saveData: ReturnType<typeof vi.fn>;
let plugin: PluginInternals;

// The user opens the manager, edits its rows, and clicks Save.
async function saveInManager(edit: (rows: CustomSearchCommand[]) => CustomSearchCommand[]): Promise<void> {
    const opened = vi.spyOn(CustomSearchCommandsModal.prototype, 'open');
    plugin.openCustomSearchCommandsModal();
    const manager = opened.mock.contexts.at(-1) as unknown as ManagerInternals;
    manager.draft = edit(manager.draft);
    await manager.save();
}
const paletteNames = (): Array<[string, string]> => [...palette.values()].map(c => [c.id, c.name]);

beforeEach(() => {
    palette = new Map();
    savedToDisk = null;
    saveData = vi.fn(async (settings: PluginInternals['settings']) => { savedToDisk = structuredClone(settings.customSearchCommands); });
    plugin = new SeekerPlugin({} as never, { id: 'seeker' } as never) as unknown as PluginInternals;
    Object.assign(plugin, {
        logger: { appendError: async () => {} },
        addCommand: (c: PaletteCommand) => { palette.set(c.id, c); },
        removeCommand: (id: string) => { palette.delete(id); },
        saveData,
    });
});
afterEach(() => { vi.restoreAllMocks(); });

describe('GIVEN no custom search commands', () => {
    it('WHEN one is added and saved THEN it is in the palette', async () => {
        await saveInManager(rows => [...rows, FOLDER_NOTES]);
        expect(paletteNames()).toEqual([[PALETTE_ID, 'Search: Folder notes']]);
    });

    it('WHEN one is added and saved THEN it is in the settings file', async () => {
        await saveInManager(rows => [...rows, FOLDER_NOTES]);
        expect(savedToDisk).toEqual([SAVED]);
    });

    it('WHEN a row without a query is saved THEN nothing is saved', async () => {
        await saveInManager(rows => [...rows, { ...FOLDER_NOTES, query: ' ' }]);
        expect(savedToDisk).toBeNull();
    });
});

describe('GIVEN a saved custom search command', () => {
    beforeEach(async () => { await saveInManager(() => [FOLDER_NOTES]); });

    it('WHEN it is run THEN Search opens with its query', () => {
        const opened = vi.spyOn(SeekerSearchModal.prototype, 'open');
        palette.get(PALETTE_ID)!.callback();
        expect(opened.mock.contexts).toEqual([expect.objectContaining({ initialQuery: 'is:folder-note' })]);
    });

    it('WHEN it is renamed THEN the palette shows only the new name, under the same id (hotkeys survive)', async () => {
        await saveInManager(([row]) => [{ ...row, name: 'Index notes' }]);
        expect(paletteNames()).toEqual([[PALETTE_ID, 'Search: Index notes']]);
    });

    it('WHEN it is deleted THEN it is gone from the palette and the settings file', async () => {
        await saveInManager(() => []);
        expect([paletteNames(), savedToDisk]).toEqual([[], []]);
    });

    it('WHEN deleting it cannot be saved THEN it stays in the palette and in the settings', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        saveData.mockRejectedValueOnce(new Error('disk full'));
        await saveInManager(() => []);
        expect([paletteNames().length, plugin.settings.customSearchCommands]).toEqual([1, [SAVED]]);
    });
});
