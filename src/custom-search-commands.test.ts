// Unit tests for custom search commands (custom-search-commands.ts): persisted
// sanitizing, stable id generation, draft validation and the palette command
// shape main.ts registers.

import { describe, it, expect } from 'vitest';
import {
    customSearchCommandBindings,
    customSearchCommandErrors,
    customSearchCommandError,
    customSearchCommandId,
    customSearchCommandPaletteId,
    customSearchCommandPaletteName,
    customSearchCommandSlug,
    customSearchCommandsFromPersisted,
    finalizeCustomSearchCommands,
    type CustomSearchCommand,
} from './custom-search-commands';
import { settingsFromPersisted, type SeekerSettings } from './types';

describe('customSearchCommandsFromPersisted', () => {
    it('returns no commands when the persisted value is absent or not an array', () => {
        expect(customSearchCommandsFromPersisted(undefined)).toEqual([]);
        expect(customSearchCommandsFromPersisted(null)).toEqual([]);
        expect(customSearchCommandsFromPersisted('nope')).toEqual([]);
        expect(customSearchCommandsFromPersisted({ name: 'x', query: 'y' })).toEqual([]);
    });

    it('keeps valid entries and preserves their ids', () => {
        const raw = [{ id: 'work', name: 'Work', query: 'tag:#work' }];
        expect(customSearchCommandsFromPersisted(raw)).toEqual([
            { id: 'work', name: 'Work', query: 'tag:#work' },
        ]);
    });

    it('drops entries with non-string name or query', () => {
        const raw = [
            { id: 'ok', name: 'Ok', query: 'tag:#ok' },
            { id: 'bad', name: 42, query: 'tag:#x' },
            { id: 'bad2', name: 'Bad', query: null },
            null,
            'string',
        ];
        expect(customSearchCommandsFromPersisted(raw)).toEqual([
            { id: 'ok', name: 'Ok', query: 'tag:#ok' },
        ]);
    });

    it('regenerates missing and duplicate ids from the name, avoiding collisions', () => {
        const raw = [
            { name: 'Project Notes', query: 'tag:#a' },
            { id: 'project-notes', name: 'Other', query: 'tag:#b' },
            { id: 'project-notes', name: 'Project Notes', query: 'tag:#c' },
        ];
        expect(customSearchCommandsFromPersisted(raw).map(c => c.id)).toEqual([
            'project-notes-2',
            'project-notes',
            'project-notes-3',
        ]);
    });

    it('keeps blank entries so the manager can show them for fixing', () => {
        const raw = [{ id: 'blank', name: '', query: '' }];
        expect(customSearchCommandsFromPersisted(raw)).toEqual([{ id: 'blank', name: '', query: '' }]);
    });
});

describe('customSearchCommandSlug / customSearchCommandId', () => {
    it('lowercases and hyphenates names', () => {
        expect(customSearchCommandSlug('Project Notes')).toBe('project-notes');
        expect(customSearchCommandSlug('  Café / Notes!  ')).toBe('caf-notes');
    });

    it('falls back to "command" when nothing alphanumeric remains', () => {
        expect(customSearchCommandSlug('')).toBe('command');
        expect(customSearchCommandSlug('***')).toBe('command');
    });

    it('suffixes collisions against taken ids', () => {
        expect(customSearchCommandId('Project', new Set())).toBe('project');
        expect(customSearchCommandId('Project', new Set(['project']))).toBe('project-2');
        expect(customSearchCommandId('Project', new Set(['project', 'project-2']))).toBe('project-3');
    });
});

describe('palette command shape', () => {
    it('prefixes the id for the palette command', () => {
        expect(customSearchCommandPaletteId({ id: 'project-notes' })).toBe('custom-search-project-notes');
    });

    it('names the palette command Search: <name> with the name trimmed', () => {
        expect(customSearchCommandPaletteName({ name: '  Project notes ' })).toBe('Search: Project notes');
    });
});

describe('validation', () => {
    it('requires a name and a query', () => {
        expect(customSearchCommandError({ name: '', query: 'tag:#a' })).toBe('Enter a name for this command.');
        expect(customSearchCommandError({ name: 'Work', query: '   ' })).toBe('Enter a search query or filter.');
        expect(customSearchCommandError({ name: ' Work ', query: ' tag:#work ' })).toBeNull();
    });

    it('flags duplicate names case-insensitively on every row', () => {
        const draft = [
            { name: 'Work', query: 'tag:#work' },
            { name: 'work', query: 'tag:#other' },
            { name: 'Home', query: 'tag:#home' },
        ];
        expect(customSearchCommandErrors(draft)).toEqual([
            'Another command already uses this name.',
            'Another command already uses this name.',
            null,
        ]);
    });

    it('reports blank-field errors before duplicate-name errors', () => {
        const draft = [
            { name: '', query: '' },
            { name: '', query: '' },
        ];
        expect(customSearchCommandErrors(draft)).toEqual([
            'Enter a name for this command.',
            'Enter a name for this command.',
        ]);
    });
});

describe('customSearchCommandBindings', () => {
    it('registers only usable commands, with trimmed queries', () => {
        const commands: CustomSearchCommand[] = [
            { id: 'work', name: ' Work ', query: ' tag:#work ' },
            { id: 'blank', name: '', query: 'tag:#x' },
            { id: 'home', name: 'Home', query: 'path:"Home/*"' },
        ];
        expect(customSearchCommandBindings(commands)).toEqual([
            { commandId: 'custom-search-work', name: 'Search: Work', query: 'tag:#work' },
            { commandId: 'custom-search-home', name: 'Search: Home', query: 'path:"Home/*"' },
        ]);
    });

    it('skips commands whose name duplicates another (case-insensitively)', () => {
        const commands: CustomSearchCommand[] = [
            { id: 'work', name: 'Work', query: 'tag:#work' },
            { id: 'work-2', name: 'work', query: 'tag:#other' },
            { id: 'home', name: 'Home', query: 'tag:#home' },
        ];
        expect(customSearchCommandBindings(commands)).toEqual([
            { commandId: 'custom-search-home', name: 'Search: Home', query: 'tag:#home' },
        ]);
    });
});

describe('finalizeCustomSearchCommands', () => {
    it('trims values, keeps existing ids and generates ids for new rows', () => {
        const draft: CustomSearchCommand[] = [
            { id: 'work', name: ' Work ', query: ' tag:#work ' },
            { id: '', name: 'Project Notes', query: 'path:"Projects/*"' },
        ];
        expect(finalizeCustomSearchCommands(draft)).toEqual([
            { id: 'work', name: 'Work', query: 'tag:#work' },
            { id: 'project-notes', name: 'Project Notes', query: 'path:"Projects/*"' },
        ]);
    });

    it('generates a fresh id for a new row that collides with an existing id', () => {
        const draft: CustomSearchCommand[] = [
            { id: 'work', name: 'Work', query: 'tag:#work' },
            { id: '', name: 'Work', query: 'tag:#work-2' },
        ];
        expect(finalizeCustomSearchCommands(draft).map(c => c.id)).toEqual(['work', 'work-2']);
    });

    it('does not mutate the draft rows', () => {
        const draft: CustomSearchCommand[] = [{ id: '', name: ' Work ', query: ' tag:#work ' }];
        finalizeCustomSearchCommands(draft);
        expect(draft[0]).toEqual({ id: '', name: ' Work ', query: ' tag:#work ' });
    });
});

describe('settingsFromPersisted — customSearchCommands', () => {
    it('backfills an empty list when the key is absent', () => {
        expect(settingsFromPersisted({}).customSearchCommands).toEqual([]);
    });

    it('sanitizes a persisted list', () => {
        const settings = settingsFromPersisted({
            customSearchCommands: [{ name: 'Work', query: 'tag:#work' }],
        } as unknown as Partial<SeekerSettings>);
        expect(settings.customSearchCommands).toEqual([{ id: 'work', name: 'Work', query: 'tag:#work' }]);
    });
});
