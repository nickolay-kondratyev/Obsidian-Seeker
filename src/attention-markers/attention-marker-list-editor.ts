import { NEW_ATTENTION_MARKER, type AttentionMarker } from './attention-marker';
import type { AttentionMarkerSettings } from './attention-marker-settings';

/** The edits of the "Shapes" settings list. A rule is named by its place in the list. */
export class AttentionMarkerListEditor {
    private lastRemoved: { readonly marker: AttentionMarker; readonly index: number } | null = null;

    constructor(private readonly settings: Pick<AttentionMarkerSettings, 'current' | 'change'>) {}

    get markers(): readonly AttentionMarker[] {
        return this.settings.current();
    }

    edit(index: number, change: Partial<AttentionMarker>): void {
        this.save(this.markers.map((marker, at) => (at === index ? { ...marker, ...change } : marker)));
    }

    add(): void {
        this.save([...this.markers, NEW_ATTENTION_MARKER]);
    }

    /** Does nothing when there is no such place. */
    move(from: number, to: number): void {
        const marker = this.markers[from];
        if (marker === undefined || !this.hasPlace(to)) return;
        this.save(withInserted(this.without(from), to, marker));
    }

    hasPlace(index: number): boolean {
        return index >= 0 && index < this.markers.length;
    }

    remove(index: number): void {
        const marker = this.markers[index];
        if (marker === undefined) return;
        this.lastRemoved = { marker, index };
        this.save(this.without(index));
    }

    canUndoRemove(): boolean {
        return this.lastRemoved !== null;
    }

    undoRemove(): void {
        if (this.lastRemoved === null) return;
        const { marker, index } = this.lastRemoved;
        this.lastRemoved = null;
        this.save(withInserted(this.markers, index, marker));
    }

    private without(index: number): AttentionMarker[] {
        return this.markers.filter((_marker, at) => at !== index);
    }

    private save(markers: readonly AttentionMarker[]): void {
        void this.settings.change(markers);
    }
}

function withInserted(markers: readonly AttentionMarker[], index: number, marker: AttentionMarker): AttentionMarker[] {
    return [...markers.slice(0, index), marker, ...markers.slice(index)];
}
