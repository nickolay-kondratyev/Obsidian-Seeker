import { TagList } from './tag-list';
import type { AttentionMarkerShape, AttentionMarker } from './attention-marker';

/** One mark to draw on a note's color tile. */
export interface AttentionMark {
    readonly shape: AttentionMarkerShape;
    /** `#rrggbb` */
    readonly color: string;
}

/** Excalidraw drawings get no marks, although they can carry tags. */
const DRAWING_SUFFIX = '.excalidraw.md';

/** Which attention markers a note gets, by the rule of the Visit History plugin, where the markers come from. */
export class AttentionMarkerRule {
    /**
     * The markers that share a tag with the note, in the given (stacking) order: outermost first.
     * Tags compare whole and case-insensitively, with or without `#`: `#decision/done` is not `#decision`.
     */
    static marksOf(
        note: { readonly vaultPath: string; readonly tags: readonly string[] },
        markers: readonly AttentionMarker[],
    ): AttentionMark[] {
        if (note.vaultPath.endsWith(DRAWING_SUFFIX)) {
            return [];
        }
        const noteTags = new Set(note.tags.map((tag) => TagList.withoutMark(tag).toLowerCase()));
        return markers
            .filter((marker) => marker.tags.some((tag) => noteTags.has(tag.toLowerCase())))
            .map(({ shape, color }) => ({ shape, color }));
    }
}
