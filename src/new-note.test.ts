// Mod+N in the search window: the typed words name the new note.

import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { App } from 'obsidian';
import { Scenario } from './test-harness/scenario';
import { noteNameFromQuery } from './new-note';
import { SeekerSearchModal } from './search-modal';
import { DEFAULT_SETTINGS } from './types';
import type { SeekerLogger } from './logger';

let s: Scenario;
let openFile: ReturnType<typeof vi.fn>;
let create: ReturnType<typeof vi.fn>;

interface ModalInternals {
    lastQuery: string;
    createNoteFromQuery(): Promise<void>;
    close: ReturnType<typeof vi.fn>;
}

function makeModal(query: string): ModalInternals {
    const app = {
        vault: Object.assign(s.vault, { create }),
        workspace: { getActiveFile: () => null, getLeaf: () => ({ openFile }) },
        metadataCache: {
            // Obsidian resolves a link name anywhere in the vault, ignoring case.
            getFirstLinkpathDest: (linkpath: string) =>
                s.vault.getMarkdownFiles().find(f => f.name.toLowerCase() === linkpath.toLowerCase()) ?? null,
        },
    } as unknown as App;
    const logger = { appendError: vi.fn(async () => {}) } as unknown as SeekerLogger;
    const modal = new SeekerSearchModal(
        app, s.orch, logger, { ready: false, ensureLoaded: async () => {} }, structuredClone(DEFAULT_SETTINGS),
    ) as unknown as ModalInternals;
    Object.assign(modal, { app }); // the Modal stub does not keep it
    modal.lastQuery = query;
    modal.close = vi.fn();
    return modal;
}

const createdPaths = (): unknown[] => create.mock.calls.map(c => c[0]);
const openedPath = (): string => (openFile.mock.calls[0][0] as { path: string }).path;

describe('GIVEN a vault with the note "Ideas/Road Map.md"', () => {
    beforeEach(async () => {
        s = new Scenario();
        await s.boot();
        s.vault.write('Ideas/Road Map.md', 'x', 1);
        openFile = vi.fn(async () => {});
        create = vi.fn(async (path: string, content: string) => {
            s.vault.write(path, content, 2);
            return s.vault.getAbstractFileByPath(path);
        });
    });
    afterEach(async () => { await s.teardown(); });

    it('WHEN creating from typed words THEN a note of that name is created at the top of the vault and opened', async () => {
        const modal = makeModal('garden plan');
        await modal.createNoteFromQuery();
        expect([createdPaths(), openedPath()]).toEqual([['garden plan.md'], 'garden plan.md']);
    });

    it('WHEN the typed words name an existing note THEN it is opened and nothing is created', async () => {
        const modal = makeModal('road map');
        await modal.createNoteFromQuery();
        expect([createdPaths(), openedPath()]).toEqual([[], 'Ideas/Road Map.md']);
    });

    it('WHEN the query is blank and "Untitled" is taken THEN the next free Untitled note is created', async () => {
        s.vault.write('Untitled.md', '', 1);
        await makeModal('').createNoteFromQuery();
        expect(createdPaths()).toEqual(['Untitled 1.md']);
    });

    it('WHEN Obsidian refuses to create the file THEN the search window stays open', async () => {
        create.mockRejectedValue(new Error('disk full'));
        const modal = makeModal('garden plan');
        await modal.createNoteFromQuery();
        expect(modal.close).not.toHaveBeenCalled();
    });
});

describe('GIVEN a query with filters and unsafe characters', () => {
    it('WHEN naming the note THEN filters are dropped', () => {
        expect(noteNameFromQuery('tag:#project path:"Work/*" roadmap ideas')).toBe('roadmap ideas');
    });

    it('WHEN naming the note THEN characters a file name cannot hold become spaces', () => {
        expect(noteNameFromQuery('.why: a/b? [draft]')).toBe('why a b draft');
    });
});
