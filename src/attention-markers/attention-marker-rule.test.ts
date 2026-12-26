import { describe, expect, it } from 'vitest';
import { AttentionMarkerRule } from './attention-marker-rule';
import type { AttentionMarker } from './attention-marker';

const DECISION: AttentionMarker = { shape: 'circle', tags: ['decision', 'action'], color: '#ff0000' };
const IMPORTANT: AttentionMarker = { shape: 'square', tags: ['Important'], color: '#00ff00' };

function colorsFor(tags: string[], vaultPath = 'cth/n.md'): string[] {
    return AttentionMarkerRule.marksOf({ vaultPath, tags }, [DECISION, IMPORTANT]).map((mark) => mark.color);
}

describe('GIVEN the markers #decision/#action (outermost) and #Important', () => {
    it('THEN a note with both kinds of tag gets both marks in the given order', () => {
        expect(colorsFor(['#important', '#decision'])).toEqual(['#ff0000', '#00ff00']);
    });

    it('THEN a note with two tags of one marker gets it once', () => {
        expect(colorsFor(['#decision', '#action'])).toEqual(['#ff0000']);
    });

    it('THEN case does not matter', () => {
        expect(colorsFor(['#DECISION'])).toEqual(['#ff0000']);
    });

    it('THEN a nested tag does not match its parent', () => {
        expect(colorsFor(['#decision/done'])).toEqual([]);
    });

    it('THEN an Excalidraw drawing gets no mark', () => {
        expect(colorsFor(['#decision'], 'cth/n.excalidraw.md')).toEqual([]);
    });
});
