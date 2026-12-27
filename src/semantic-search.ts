// "Semantic search" ON/OFF: the user's switch (search window, settings), and the ONE rule
// that decides whether the embedding model may be used. Everything that loads or calls the
// model asks here; LocalEmbedder refuses on its own as the last line of defence.
import type { SeekerSettings } from './types';

export function mayUseModel(settings: Pick<SeekerSettings, 'semanticSearch'>): boolean {
    return settings.semanticSearch;
}

// What a refused model call throws. `code` is the one a torn-down embedder rejects with, so
// indexing unwinds on it (no recycle, no embed-failure quarantine of healthy notes).
export class SemanticSearchOffError extends Error {
    readonly code = 'DISPOSED';
    constructor() {
        super('Semantic search is off: the embedding model may not be used.');
        this.name = 'SemanticSearchOffError';
    }
}
