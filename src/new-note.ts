// "New note" from the search window (Mod+N): the typed words become the note's name.

import type { App, TFile } from 'obsidian';
import { parseQuery } from './query-parser';

export const UNTITLED_NOTE_NAME = 'Untitled';

// Characters Obsidian rejects in file names or that break a [[wiki link]].
const UNNAMEABLE_CHARS = /[\\/:*?"<>|#^[\]]+/g;

export interface NewNoteTarget {
    file: TFile;
    // True for a blank query: the caller puts the cursor on the title to name it.
    untitled: boolean;
}

// The query's free text without its filters, made safe for a file name. '' = none.
export function noteNameFromQuery(query: string): string {
    return parseQuery(query).cleanedQuery
        .replace(UNNAMEABLE_CHARS, ' ')
        .replace(/\s+/g, ' ')
        .replace(/^[. ]+/, '') // a leading dot would hide the file
        .trim();
}

// The note named by the query: the existing one if a [[link]] to that name would
// resolve, else a new empty note at the top of the vault. A blank query always
// creates one.
export async function findOrCreateNote(app: App, query: string): Promise<NewNoteTarget> {
    const sourcePath = app.workspace.getActiveFile()?.path ?? '';
    const name = noteNameFromQuery(query);
    if (name) {
        const existing = app.metadataCache.getFirstLinkpathDest(`${name}.md`, sourcePath);
        if (existing) return { file: existing, untitled: false };
    }
    let path = `${name || UNTITLED_NOTE_NAME}.md`;
    for (let n = 1; !name && app.vault.getAbstractFileByPath(path); n++) {
        path = `${UNTITLED_NOTE_NAME} ${n}.md`;
    }
    return { file: await app.vault.create(path, ''), untitled: !name };
}
