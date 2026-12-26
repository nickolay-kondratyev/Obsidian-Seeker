import { copyOfAttentionMarkers } from './attention-markers/attention-marker';
import type { AttentionMarkerSettings } from './attention-markers/attention-marker-settings';

// The API for other Obsidian plugins. How to use it: `API.md`.
// Versioned by method suffix: a breaking change adds a `...V2` method, and `V1` stays.

export const SEEKER_PLUGIN_ID = 'seeker';
/** Workspace event with the SeekerApi as argument, each time Seeker has set `plugin.api`. */
export const SEEKER_API_READY_EVENT = 'seeker:api-ready';

export type AttentionMarkerShapeV1 = 'circle' | 'square' | 'triangle' | 'diamond' | 'hexagon' | 'star';

/** A shape rule: a note that has any of `tags` gets `shape` in `color`. */
export interface AttentionMarkerV1 {
    readonly shape: AttentionMarkerShapeV1;
    /** Without `#`. A note matches when it has any of them: whole tag, case ignored. */
    readonly tags: readonly string[];
    /** `#rrggbb` */
    readonly color: string;
}

/** `app.plugins.getPlugin('seeker')?.api`; undefined while Seeker is not running. */
export interface SeekerApi {
    /** The shape rules, outermost first. A new copy per call. Empty = the user wants no shapes. */
    getAttentionMarkersV1(): AttentionMarkerV1[];
    /**
     * Calls `listener` after each change of the rules, and once when Seeker stops (then `api` is
     * already undefined: look it up again). Returns the unsubscribe function; calling it twice is safe.
     */
    onChangeV1(listener: () => void): () => void;
}

export function createSeekerApi(markers: AttentionMarkerSettings): SeekerApi {
    return {
        getAttentionMarkersV1: () => copyOfAttentionMarkers(markers.current()),
        onChangeV1: (listener) => markers.onChange(listener),
    };
}
