import type { ChunkMeta } from './types';
import { ChunkWordForms } from './query-parser';

// The part of IndexStore this reads.
export interface BodyStore {
    getBodiesMap(ids: string[]): Promise<Map<string, string>>;
    listAllBodies(): Promise<Map<string, string>>;
}

// Reading every body at once is ~4x faster per body than reading by id, but cannot be
// split: it is used when many are missing, both in number and as a share of the index.
const BULK_READ_MIN_MISSING = 2000;
const BULK_READ_MIN_SHARE = 1 / 3;

/**
 * Chunk bodies in memory for the note-text filters (`filter:word` / `-term`), plus the word
 * forms made from them. Keyed by the ChunkMeta object: a changed note gets new ones, so an
 * entry is never stale, and it is freed together with the frame row that holds its key.
 */
export class ChunkTexts {
    readonly wordForms = new ChunkWordForms();
    private readonly bodies = new WeakMap<ChunkMeta, string>();
    // The search and the late instant results of one query scan at the same time.
    private bulkRead: Promise<Map<string, string>> | null = null;

    constructor(private readonly store: BodyStore) {}

    // undefined = not loaded, or no longer in the store.
    body(chunk: ChunkMeta): string | undefined {
        return this.bodies.get(chunk);
    }

    // When many bodies of `wanted` are missing, reads those of all `indexed` chunks at once;
    // else reads nothing.
    async loadInBulk(wanted: readonly ChunkMeta[], indexed: readonly ChunkMeta[]): Promise<void> {
        const missingCount = this.missing(wanted).length;
        if (missingCount < BULK_READ_MIN_MISSING || missingCount < indexed.length * BULK_READ_MIN_SHARE) return;
        this.bulkRead ??= this.store.listAllBodies().finally(() => { this.bulkRead = null; });
        this.keep(indexed, await this.bulkRead);
    }

    async load(chunks: readonly ChunkMeta[]): Promise<void> {
        const missing = this.missing(chunks);
        if (missing.length > 0) this.keep(missing, await this.store.getBodiesMap(missing.map(c => c.chunk_id)));
    }

    private missing(chunks: readonly ChunkMeta[]): ChunkMeta[] {
        return chunks.filter(c => !this.bodies.has(c));
    }

    private keep(chunks: readonly ChunkMeta[], bodies: ReadonlyMap<string, string>): void {
        for (const c of chunks) {
            const body = bodies.get(c.chunk_id);
            if (body !== undefined) this.bodies.set(c, body);
        }
    }
}
