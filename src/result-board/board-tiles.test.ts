import { describe, expect, it } from 'vitest';
import type { AttentionMarker } from '../attention-markers/attention-marker';
import { boardTiles, type BoardTileSources } from './board-tiles';
import { DEFAULT_HEAT_SCALE } from './heat-scale';

const NOW = Date.parse('2026-12-17T12:00:00Z');
const MINUTE_MS = 60_000;
const MARKERS: AttentionMarker[] = [
    { shape: 'circle', color: '#ff0000', tags: ['decision'] },
    { shape: 'square', color: '#00ff00', tags: ['wait', 'blocked'] },
];

function tilesOf(paths: readonly string[], sources: Partial<BoardTileSources> = {}) {
    return boardTiles(paths, { tagsOf: () => [], lastTouchedMs: () => undefined, markers: MARKERS, heatScale: DEFAULT_HEAT_SCALE, nowMs: NOW, ...sources });
}
const tagged = (...tags: string[]) => ({ tagsOf: () => tags });

describe('GIVEN the results of a search', () => {
    it('THEN the tiles have the order of the results', () => {
        expect(tilesOf(['b/Beta.md', 'Alpha.md', 'pic.png']).map((tile) => tile.title)).toEqual(['Beta', 'Alpha', 'pic.png']);
    });

    it('THEN each tile is colored by its own last touch', () => {
        const touched: Record<string, number> = { 'new.md': NOW - 20 * MINUTE_MS, 'old.md': NOW - 60 * MINUTE_MS };
        const fills = tilesOf(['new.md', 'middle.md', 'old.md'], { lastTouchedMs: (path) => touched[path] }).map((tile) => tile.fill);
        const { hotColor, coldColor } = DEFAULT_HEAT_SCALE;
        expect(fills).toEqual([hotColor, coldColor, coldColor]);
    });
});

describe('GIVEN a note with tags of two shape rules', () => {
    it('THEN its tile has both shapes, in the order of the rules', () => {
        expect(tilesOf(['a.md'], tagged('#wait', '#decision'))[0].marks).toEqual([
            { shape: 'circle', color: '#ff0000' },
            { shape: 'square', color: '#00ff00' },
        ]);
    });

    it('THEN its label names the tags that gave the shapes, each once', () => {
        expect(tilesOf(['a.md'], tagged('#home', '#wait', '#decision', '#wait'))[0].label).toBe('a, #wait, #decision');
    });
});

it('GIVEN a file without tags (canvas) THEN its tile has no shapes', () => {
    expect(tilesOf(['plan.canvas'])[0].marks).toEqual([]);
});

it('GIVEN a known last touch THEN the label states its age', () => {
    expect(tilesOf(['a.md'], { lastTouchedMs: () => NOW - 5 * MINUTE_MS })[0].label).toBe('a, touched 5m ago');
});
