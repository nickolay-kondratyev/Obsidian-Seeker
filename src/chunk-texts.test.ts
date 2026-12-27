import { describe, it, expect, vi } from 'vitest';
import { ChunkTexts } from './chunk-texts';
import type { ChunkMeta } from './types';

const INDEXED_COUNT = 3000;
const indexed = Array.from({ length: INDEXED_COUNT }, (_, i) => ({ chunk_id: `c${i}`, note_path: `${i}.md` }) as ChunkMeta);
const bodyOf = (id: string): string => `text of ${id}`;

function setup() {
    const store = {
        getBodiesMap: vi.fn(async (ids: string[]) => new Map(ids.map(id => [id, bodyOf(id)]))),
        listAllBodies: vi.fn(async () => new Map(indexed.map(c => [c.chunk_id, bodyOf(c.chunk_id)]))),
    };
    return { store, texts: new ChunkTexts(store) };
}

describe('GIVEN no bodies in memory', () => {
    it('WHEN two scans need most of them at once THEN the store is read once', async () => {
        const { store, texts } = setup();
        await Promise.all([texts.loadInBulk(indexed, indexed), texts.loadInBulk(indexed, indexed)]);
        await texts.load(indexed);
        expect([store.listAllBodies.mock.calls.length, store.getBodiesMap.mock.calls.length, texts.body(indexed[7])])
            .toEqual([1, 0, bodyOf('c7')]);
    });

    it('WHEN few are needed THEN nothing is read in bulk', async () => {
        const { store, texts } = setup();
        await texts.loadInBulk(indexed.slice(0, 10), indexed);
        expect(store.listAllBodies).not.toHaveBeenCalled();
    });

    it('WHEN the bulk read fails THEN the next one reads again', async () => {
        const { store, texts } = setup();
        store.listAllBodies.mockRejectedValueOnce(new Error('disk'));
        await expect(texts.loadInBulk(indexed, indexed)).rejects.toThrow('disk');
        await texts.loadInBulk(indexed, indexed);
        expect(texts.body(indexed[0])).toBe(bodyOf('c0'));
    });
});

it('GIVEN a body that is not in the store WHEN it is loaded THEN it is undefined, not empty', async () => {
    const { store, texts } = setup();
    store.getBodiesMap.mockResolvedValueOnce(new Map());
    await texts.load([indexed[0]]);
    expect(texts.body(indexed[0])).toBeUndefined();
});
