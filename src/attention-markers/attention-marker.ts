import { TagList } from './tag-list';

/** Every shape a marker can have, in the order the settings offer them. */
export const ATTENTION_MARKER_SHAPES = ['circle', 'square', 'triangle', 'diamond', 'hexagon', 'star'] as const;
export type AttentionMarkerShape = (typeof ATTENTION_MARKER_SHAPES)[number];

export const ATTENTION_MARKER_SHAPE_LABELS: Record<AttentionMarkerShape, string> = {
    circle: 'Circle',
    square: 'Square',
    triangle: 'Triangle',
    diamond: 'Diamond',
    hexagon: 'Hexagon',
    star: 'Star',
};

/** A shape rule: draws a mark on the tile of a note that has any of `tags`. */
export interface AttentionMarker {
    readonly shape: AttentionMarkerShape;
    /** Without the leading `#`; compared case-insensitively. */
    readonly tags: readonly string[];
    /** `#rrggbb` */
    readonly color: string;
}

/** A marker as "Add shape" creates it; a saved marker with a bad shape or color takes them from here. */
export const NEW_ATTENTION_MARKER: AttentionMarker = { shape: 'circle', tags: [], color: '#e9973f' };

/** Outermost first. */
export const DEFAULT_ATTENTION_MARKERS: readonly AttentionMarker[] = [
    { shape: 'triangle', tags: ['fail', 'failure'], color: '#ed0602' },
    { shape: 'diamond', tags: ['decision'], color: '#e9973f' },
    { shape: 'square', tags: ['wait'], color: '#150ba2' },
    { shape: 'circle', tags: ['important', 'imp'], color: '#010401' },
    { shape: 'square', tags: ['action'], color: '#9ce62d' },
    { shape: 'hexagon', tags: ['stuck'], color: '#ff0000' },
    { shape: 'star', tags: ['pinned'], color: '#fb0ebc' },
];

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** Valid markers from saved data, which the user can edit by hand. Nothing saved = the defaults; an empty list stays empty. */
export function attentionMarkersFromPersisted(raw: unknown): AttentionMarker[] {
    if (!Array.isArray(raw)) return copyOfAttentionMarkers(DEFAULT_ATTENTION_MARKERS);
    return raw.filter((marker): marker is object => typeof marker === 'object' && marker !== null).map(markerFromPersisted);
}

/** A deep copy, so that the caller cannot change the original. */
export function copyOfAttentionMarkers(markers: readonly AttentionMarker[]): AttentionMarker[] {
    return markers.map(({ shape, tags, color }) => ({ shape, tags: [...tags], color }));
}

/** Repairs a bad shape or color instead of dropping the marker: a lost marker can hide a decision. */
function markerFromPersisted(raw: Partial<Record<keyof AttentionMarker, unknown>>): AttentionMarker {
    const { shape, tags, color } = raw;
    return {
        shape: ATTENTION_MARKER_SHAPES.find((valid) => valid === shape) ?? NEW_ATTENTION_MARKER.shape,
        tags: Array.isArray(tags) ? TagList.parse(tags.filter((tag) => typeof tag === 'string').join(',')) : [],
        color: typeof color === 'string' && HEX_COLOR.test(color) ? color : NEW_ATTENTION_MARKER.color,
    };
}
