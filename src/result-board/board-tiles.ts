import type { AttentionMarker } from '../attention-markers/attention-marker';
import { AttentionMarkerRule, type AttentionMark } from '../attention-markers/attention-marker-rule';
import { noteTitle } from '../note-title';
import { formatTimeAgo } from '../relative-time';
import { HeatColorRule } from './heat-color';
import type { HeatScale } from './heat-scale';

/** What one result shows on the board. */
export interface BoardTile {
    readonly title: string;
    /** All the tile says, in words: "Title, touched 5m ago, #decision". Tooltip and accessible name. */
    readonly label: string;
    /** `#rrggbb` */
    readonly fill: string;
    /** Outermost first. */
    readonly marks: readonly AttentionMark[];
}

export interface BoardTileSources {
    /** With or without `#`; empty for files that can not have tags. */
    tagsOf(path: string): readonly string[];
    /** Last opened or modified; undefined when neither is known. */
    lastTouchedMs(path: string): number | undefined;
    readonly markers: readonly AttentionMarker[];
    readonly heatScale: HeatScale;
    readonly nowMs: number;
}

/** One tile per path, in the same order. */
export function boardTiles(paths: readonly string[], sources: BoardTileSources): BoardTile[] {
    return paths.map((path) => boardTile(path, sources));
}

function boardTile(vaultPath: string, { tagsOf, lastTouchedMs, markers, heatScale, nowMs }: BoardTileSources): BoardTile {
    const title = noteTitle(vaultPath);
    const tags = tagsOf(vaultPath);
    const touchedMs = lastTouchedMs(vaultPath);
    const shapeTags = [...new Set(tags)].filter((tag) => AttentionMarkerRule.marksOf({ vaultPath, tags: [tag] }, markers).length > 0);
    return {
        title,
        label: [title, ...(touchedMs === undefined ? [] : [`touched ${formatTimeAgo(touchedMs, nowMs)}`]), ...shapeTags].join(', '),
        fill: HeatColorRule.backgroundOf(touchedMs, nowMs, heatScale),
        marks: AttentionMarkerRule.marksOf({ vaultPath, tags }, markers),
    };
}
