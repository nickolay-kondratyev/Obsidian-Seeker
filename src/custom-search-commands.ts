// Custom search commands: user-defined palette commands that open Search with a
// pre-filled query or filter (SeekerSettings.customSearchCommands).
//
// A custom command is { id, name, query }. It is persisted in data.json (so it
// syncs across devices). main.ts registers each usable one as its own command
// (`custom-search-<id>`, displayed as `Search: <name>`) whose callback opens the
// search modal with `query` — the same prefill the built-in "Search: opened
// today" and "Search in current folder" commands use. The modal turns the
// query's filter tokens into active pills (queryDraftFromString in
// query-field.ts), so the user can type words straight away.
//
// Ids are generated once from the name and kept across renames: Obsidian keys
// hotkeys by `<pluginId>:<commandId>`, so a stable id keeps a user's hotkey
// binding when the command is renamed.
//
// Pure and Obsidian-free: persisted sanitizing, validation, id generation and
// the palette-command shape live here so types.ts, the manager modal and main.ts
// agree on one source of truth.

export interface CustomSearchCommand {
    // Stable key, generated once at creation and kept across renames.
    id: string;
    // Display label: the palette command is `Search: <name>`.
    name: string;
    // Search box text pre-filled when the command runs (filters + words).
    query: string;
}

// Prefix for the palette command id. Obsidian adds the plugin id on top.
export const CUSTOM_SEARCH_COMMAND_PREFIX = 'custom-search-';

// The persisted value → live commands. A non-array (absent key, hand-broken
// value) yields no commands. Entries without string name/query are dropped;
// missing or duplicate ids are regenerated from the name so every entry has a
// unique stable key. Invalid (blank or duplicate-named) entries are kept so
// the manager modal can show them for fixing; customSearchCommandBindings
// skips them at registration.
export function customSearchCommandsFromPersisted(raw: unknown): CustomSearchCommand[] {
    if (!Array.isArray(raw)) return [];
    const entries: { id: string; name: string; query: string }[] = [];
    for (const item of raw) {
        const r = item as Partial<CustomSearchCommand> | null;
        if (!r || typeof r.name !== 'string' || typeof r.query !== 'string') continue;
        entries.push({ id: typeof r.id === 'string' ? r.id.trim() : '', name: r.name, query: r.query });
    }
    const ids = assignUniqueIds(entries);
    return entries.map((entry, index) => ({ id: ids[index], name: entry.name, query: entry.query }));
}

// One unique id per entry: reserve every explicit (non-blank) id first so a
// generated id never steals one the user already has, then regenerate missing
// or duplicate ids from the name. Shared by persisted-load and finalize so both
// paths agree on the id-uniqueness rule.
function assignUniqueIds(entries: readonly { id: string; name: string }[]): string[] {
    const taken = new Set<string>();
    for (const entry of entries) {
        if (entry.id !== '') taken.add(entry.id);
    }
    const seen = new Set<string>();
    return entries.map(entry => {
        let id = entry.id;
        if (id === '' || seen.has(id)) {
            id = customSearchCommandId(entry.name, taken);
            taken.add(id);
        }
        seen.add(id);
        return id;
    });
}

// Lowercase ASCII slug for a command id; non-ASCII and punctuation collapse to
// hyphens. Empty / all-symbol names fall back to `command`.
export function customSearchCommandSlug(name: string): string {
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return slug === '' ? 'command' : slug;
}

// Unique id derived from `name`, suffixed `-2`, `-3`, … on collision with `taken`.
export function customSearchCommandId(name: string, taken: ReadonlySet<string>): string {
    const base = customSearchCommandSlug(name);
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
    return id;
}

export function customSearchCommandPaletteId(cmd: Pick<CustomSearchCommand, 'id'>): string {
    return `${CUSTOM_SEARCH_COMMAND_PREFIX}${cmd.id}`;
}

export function customSearchCommandPaletteName(cmd: Pick<CustomSearchCommand, 'name'>): string {
    return `Search: ${cmd.name.trim()}`;
}

// Plain-language problem with one command row, or null when it is usable.
export function customSearchCommandError(row: Pick<CustomSearchCommand, 'name' | 'query'>): string | null {
    if (row.name.trim() === '') return 'Enter a name for this command.';
    if (row.query.trim() === '') return 'Enter a search query or filter.';
    return null;
}

// Whole-draft validation: one error per row, indexes aligned with `draft`.
// Duplicate names (case-insensitive) are flagged on every row that shares one.
export function customSearchCommandErrors(draft: readonly Pick<CustomSearchCommand, 'name' | 'query'>[]): (string | null)[] {
    const nameCounts = new Map<string, number>();
    for (const row of draft) {
        const key = row.name.trim().toLowerCase();
        if (key !== '') nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
    }
    return draft.map(row => {
        const rowError = customSearchCommandError(row);
        if (rowError !== null) return rowError;
        const key = row.name.trim().toLowerCase();
        return (nameCounts.get(key) ?? 0) > 1 ? 'Another command already uses this name.' : null;
    });
}

// What main.ts registers: usable commands only, in a shape that carries the
// palette id, palette name and trimmed query.
export interface CustomSearchCommandBinding {
    commandId: string;
    name: string;
    query: string;
}

export function customSearchCommandBindings(commands: readonly CustomSearchCommand[]): CustomSearchCommandBinding[] {
    // Whole-list validation: a row sharing a duplicate name is not usable either.
    const errors = customSearchCommandErrors(commands);
    return commands
        .filter((_, index) => errors[index] === null)
        .map(cmd => ({
            commandId: customSearchCommandPaletteId(cmd),
            name: customSearchCommandPaletteName(cmd),
            query: cmd.query.trim(),
        }));
}

// Turn a validated draft into the persisted shape: trim name/query and give
// every new row (blank id) a fresh id derived from its name. Existing ids are
// kept (stable hotkey key) and new ids never collide with any id in the draft.
export function finalizeCustomSearchCommands(draft: readonly CustomSearchCommand[]): CustomSearchCommand[] {
    const trimmed = draft.map(row => ({ id: row.id.trim(), name: row.name.trim(), query: row.query.trim() }));
    const ids = assignUniqueIds(trimmed);
    return trimmed.map((row, index) => ({ id: ids[index], name: row.name, query: row.query }));
}
