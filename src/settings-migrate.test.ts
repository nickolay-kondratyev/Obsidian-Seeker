// Unit tests for the rev-keyed settings migration (types.ts migrateSettings), applied
// to the raw persisted data.json BEFORE it's merged over DEFAULT_SETTINGS in onload.
// The rev-5 ratification (2026-06-19) flips three validated-OFF toggles ON and remaps
// two numeric defaults — critically navTitleBoost 0.8→0.5, since a persisted 0.8 would
// otherwise read as the new "High" segmented stage and silently promote every upgrader.
// A hand-tuned value must survive.

import { describe, it, expect } from 'vitest';
import { migrateSettings, settingsFromPersisted, DEFAULT_SETTINGS, type SeekerSettings } from './types';
import { DEFAULT_LIST_WIDTH_PX } from './result-board/list-board-divider';
import { DEFAULT_CLUSTER_GRAPH_OPTIONS, type ClusterGraphOptions } from './result-cluster-model';
import type { SimilarityMode } from './similar-notes';
import { DEFAULT_ATTENTION_MARKERS } from './attention-markers/attention-marker';
import { DEFAULT_LIST_SHARE } from './similar-notes-split';

describe('migrateSettings — rev 5 defaults ratification', () => {
    it('flips synonym/headings/sidecar ON and remaps old-default numerics for a pre-rev-5 install', () => {
        const raw: Partial<SeekerSettings> = {
            settingsRev: 4,
            navTitleBoost: 0.8,   // the OLD default
            recencyEpsilon: 0.02, // the OLD always-on tiebreaker
            synonymExpansion: false,
            headingsField: false,
            sidecarEnabled: false,
        };
        migrateSettings(raw);
        expect(raw.synonymExpansion).toBe(true);
        expect(raw.headingsField).toBe(true);
        expect(raw.sidecarEnabled).toBe(true);
        expect(raw.navTitleBoost).toBe(0.5); // 0.8 (old default) → 0.5 (new Default stage)
        expect(raw.recencyEpsilon).toBe(0.04); // 0.02 (old tiebreaker) → 0 (rev 5, Off) → 0.04 (rev 12, Default stage)
        expect(raw.settingsRev).toBe(13);
    });

    it('preserves a hand-tuned navTitleBoost / recencyEpsilon (only the exact old default is moved)', () => {
        const raw: Partial<SeekerSettings> = { settingsRev: 4, navTitleBoost: 0.7, recencyEpsilon: 0.05 };
        migrateSettings(raw);
        expect(raw.navTitleBoost).toBe(0.7);
        expect(raw.recencyEpsilon).toBe(0.05);
        expect(raw.sidecarEnabled).toBe(true); // the unconditional boolean flips still apply
        expect(raw.settingsRev).toBe(13);
    });

    it('does not re-touch the rev-5 fields of an install already at rev 5 (advances to the latest rev)', () => {
        const raw: Partial<SeekerSettings> = { settingsRev: 5, navTitleBoost: 0.8, sidecarEnabled: false };
        migrateSettings(raw);
        expect(raw.navTitleBoost).toBe(0.8);    // not remapped — already past rev 5
        expect(raw.sidecarEnabled).toBe(false); // not forced — already past rev 5
        expect(raw.settingsRev).toBe(13);        // later clauses (rev-6 rename, rev-7 props) still advance the rev
    });

    it('gives a fresh/empty data.json (treated as rev 1) the rev-5 baseline', () => {
        const raw: Partial<SeekerSettings> = {};
        migrateSettings(raw);
        expect(raw.synonymExpansion).toBe(true);
        expect(raw.headingsField).toBe(true);
        expect(raw.sidecarEnabled).toBe(true);
        expect(raw.navTitleBoost).toBe(0.5); // undefined → new default
        expect(raw.recencyEpsilon).toBe(0.04); // rev 5 sets Off, rev 12 moves Off → Default
        expect(raw.settingsRev).toBe(13);
    });

    it('still applies the rev-2 denseWeight surgery for a pre-bound install (plus the rev-5 flips)', () => {
        const raw: Partial<SeekerSettings> = { settingsRev: 1, denseWeight: 0.92, navTitleBoost: 0.8 };
        migrateSettings(raw);
        expect(raw.denseWeight).toBeUndefined(); // empirical-max value dropped → rev-2 default takes over
        expect(raw.navTitleBoost).toBe(0.5);     // rev-5 flips also apply (rev 1 < 5)
        expect(raw.synonymExpansion).toBe(true);
        expect(raw.settingsRev).toBe(13);
    });

    it('mutates and returns the same object (onload relies on the mutation)', () => {
        const raw: Partial<SeekerSettings> = { settingsRev: 4 };
        const out = migrateSettings(raw);
        expect(out).toBe(raw);
    });
});

describe('migrateSettings — rev 6 debugMode→showScores rename', () => {
    it('carries an explicit debugMode:false from a rev-5 install into showScores:false', () => {
        // The exact regression the rev bump prevents: a user who turned the old
        // per-row score line OFF must not have it silently turned back ON.
        const raw = { settingsRev: 5, debugMode: false } as Partial<SeekerSettings>;
        migrateSettings(raw);
        expect(raw.showScores).toBe(false);
        expect((raw as { debugMode?: boolean }).debugMode).toBeUndefined(); // orphan key dropped
        expect(raw.settingsRev).toBe(13);
    });

    it('carries debugMode:true into showScores:true', () => {
        const raw = { settingsRev: 5, debugMode: true } as Partial<SeekerSettings>;
        migrateSettings(raw);
        expect(raw.showScores).toBe(true);
        expect(raw.settingsRev).toBe(13);
    });

    it('does not clobber an already-persisted showScores with the legacy key', () => {
        const raw = { settingsRev: 5, debugMode: true, showScores: false } as Partial<SeekerSettings>;
        migrateSettings(raw);
        expect(raw.showScores).toBe(false); // explicit showScores wins over the orphan debugMode
        expect((raw as { debugMode?: boolean }).debugMode).toBeUndefined();
    });

    it('leaves showScores undefined (→ default) when neither key was persisted', () => {
        const raw: Partial<SeekerSettings> = { settingsRev: 5 };
        migrateSettings(raw);
        expect(raw.showScores).toBeUndefined(); // falls through to DEFAULT_SETTINGS.showScores in onload
        expect(raw.settingsRev).toBe(13);
    });
});

describe('indexCanvases — default-only field (plan decision Q5, no migration clause)', () => {
    it('ships ON by default', () => {
        expect(DEFAULT_SETTINGS.indexCanvases).toBe(true);
    });

    it('is left untouched by migrateSettings so an old data.json falls through to the ON default in onload', () => {
        const raw: Partial<SeekerSettings> = { settingsRev: 9 };
        migrateSettings(raw);
        expect(raw.indexCanvases).toBeUndefined();
    });
});

describe('indexImages — default-only field (no migration clause)', () => {
    it('ships ON by default', () => {
        expect(DEFAULT_SETTINGS.indexImages).toBe(true);
    });

    it('is left untouched by migrateSettings so an old data.json falls through to the ON default in onload', () => {
        const raw: Partial<SeekerSettings> = { settingsRev: 11 };
        migrateSettings(raw);
        expect(raw.indexImages).toBeUndefined();
    });
});

describe('migrateSettings — rev 7 searchableProperties default ON', () => {
    it('flips a persisted searchableProperties:false ON for a pre-rev-7 install', () => {
        // The exact silent no-op the migration prevents: installs created under the old
        // default persisted `false`, which would win over the new DEFAULT_SETTINGS true.
        const raw: Partial<SeekerSettings> = { settingsRev: 6, searchableProperties: false };
        migrateSettings(raw);
        expect(raw.searchableProperties).toBe(true);
        expect(raw.settingsRev).toBe(13);
    });

    it('turns it ON for an install that never persisted the key', () => {
        const raw: Partial<SeekerSettings> = { settingsRev: 6 };
        migrateSettings(raw);
        expect(raw.searchableProperties).toBe(true);
        expect(raw.settingsRev).toBe(13);
    });

    it('does not re-flip an install already at rev 7 (a deliberate later OFF survives)', () => {
        const raw: Partial<SeekerSettings> = { settingsRev: 7, searchableProperties: false };
        migrateSettings(raw);
        expect(raw.searchableProperties).toBe(false); // past rev 7 — the user's choice is preserved
        expect(raw.settingsRev).toBe(13);
    });
});

describe('migrateSettings — rev 8 denseWeight 0.80→0.85 re-eval', () => {
    it('moves a persisted denseWeight 0.80 (the old default) to 0.85 for a pre-rev-8 install', () => {
        // The silent no-op the migration prevents: every existing install persisted the
        // rev-2 default 0.80, which would win over the new DEFAULT_SETTINGS 0.85.
        const raw: Partial<SeekerSettings> = { settingsRev: 7, denseWeight: 0.80 };
        migrateSettings(raw);
        expect(raw.denseWeight).toBe(0.85);
        expect(raw.settingsRev).toBe(13);
    });

    it('preserves a hand-tuned denseWeight (only the exact old default 0.80 is moved)', () => {
        const raw: Partial<SeekerSettings> = { settingsRev: 7, denseWeight: 0.90 };
        migrateSettings(raw);
        expect(raw.denseWeight).toBe(0.90);
        expect(raw.settingsRev).toBe(13);
    });

    it('leaves an unpersisted denseWeight undefined (→ new DEFAULT_SETTINGS 0.85 in onload)', () => {
        const raw: Partial<SeekerSettings> = { settingsRev: 7 };
        migrateSettings(raw);
        expect(raw.denseWeight).toBeUndefined();
        expect(raw.settingsRev).toBe(13);
    });

    it('does not re-move a deliberate later 0.80 for an install already at rev 8', () => {
        const raw: Partial<SeekerSettings> = { settingsRev: 8, denseWeight: 0.80 };
        migrateSettings(raw);
        expect(raw.denseWeight).toBe(0.80); // past rev 8 — the user's choice is preserved
        expect(raw.settingsRev).toBe(13);
    });

    it('never DOWNGRADES the rev stamp of a data.json written by a newer Seek', () => {
        // Cross-device sync hazard: a rev-14+ data.json loaded by this older build
        // must keep its stamp, or the newer device re-runs its migrations on next
        // load (conditional default moves misfire on second application).
        const raw: Partial<SeekerSettings> = { settingsRev: 14, denseWeight: 0.70, recencyHalfLifeDays: 270 };
        migrateSettings(raw);
        expect(raw.settingsRev).toBe(14);            // not stamped back to 13
        expect(raw.denseWeight).toBe(0.70);          // and no rev<8 migration re-fired
        expect(raw.recencyHalfLifeDays).toBe(270);   // nor the rev-9 half-life move
    });
});

describe('migrateSettings — rev 9 Recency High half-life 270→90', () => {
    it('moves a persisted 270 (the old High stage) to 90 for a pre-rev-9 install', () => {
        // The silent no-op the migration prevents: High is a value map in settings-tab.ts,
        // so a High user's fix lives entirely in their persisted data.json. recencyStageOf()
        // snaps the pill on ε alone, so ε=0.1 keeps rendering "High" while the stale 270
        // keeps ranking — the mode would look correct and stay broken.
        const raw: Partial<SeekerSettings> = { settingsRev: 8, recencyEpsilon: 0.1, recencyHalfLifeDays: 270 };
        migrateSettings(raw);
        expect(raw.recencyHalfLifeDays).toBe(90);
        expect(raw.recencyEpsilon).toBe(0.1); // ε was never the problem — untouched
        expect(raw.settingsRev).toBe(13);
    });

    it('leaves Off/Default installs (180) alone — only the exact old High value moves', () => {
        const raw: Partial<SeekerSettings> = { settingsRev: 8, recencyEpsilon: 0.04, recencyHalfLifeDays: 180 };
        migrateSettings(raw);
        expect(raw.recencyHalfLifeDays).toBe(180);
        expect(raw.settingsRev).toBe(13);
    });

    it('leaves an unpersisted half-life undefined (→ DEFAULT_SETTINGS 180 in onload)', () => {
        // ε 0.1 (High) keeps the rev-12 Off→Default move, which writes the half-life, out of it.
        const raw: Partial<SeekerSettings> = { settingsRev: 8, recencyEpsilon: 0.1 };
        migrateSettings(raw);
        expect(raw.recencyHalfLifeDays).toBeUndefined();
        expect(raw.settingsRev).toBe(13);
    });

    it('does not re-move a deliberate later 270 for an install already at rev 9', () => {
        // ε 0.1 (High) keeps the rev-12 Off→Default move, which writes the half-life, out of it.
        const raw: Partial<SeekerSettings> = { settingsRev: 9, recencyEpsilon: 0.1, recencyHalfLifeDays: 270 };
        migrateSettings(raw);
        expect(raw.recencyHalfLifeDays).toBe(270); // past rev 9 — the user's choice is preserved
        expect(raw.settingsRev).toBe(13);
    });

    it('leaves a pre-rev-5 install that hits the rev-5, rev-9 and rev-12 recency clauses on the coherent Default stage', () => {
        // A raw-knob-era install can carry hl=270 with the OLD 0.02 tiebreaker eps, so a
        // single migrateSettings pass runs rev-5 (eps 0.02 -> 0, Off), rev-9 (hl 270 -> 90)
        // AND rev-12 (Off -> Default). Off with a High-shaped half-life was inert (the
        // half-life only reaches the score through the eps product), but once rev 12 turns
        // eps on, a leftover 90 would rank the "Default" pill with High's decay — so rev 12
        // writes both fields of the Default stage, exactly like the segmented control.
        const raw: Partial<SeekerSettings> = { settingsRev: 4, recencyEpsilon: 0.02, recencyHalfLifeDays: 270 };
        migrateSettings(raw);
        expect({ eps: raw.recencyEpsilon, hl: raw.recencyHalfLifeDays }).toEqual({ eps: 0.04, hl: 180 });
    });
});

describe('migrateSettings — rev 12 Recency ranking ON by default', () => {
    it('moves an unpersisted recencyEpsilon to the Default stage ε', () => {
        const raw: Partial<SeekerSettings> = { settingsRev: 11 };
        migrateSettings(raw);
        expect(raw.recencyEpsilon).toBe(0.04);
    });

    it('moves a persisted ε 0 (the old Off default) to the Default stage ε', () => {
        const raw: Partial<SeekerSettings> = { settingsRev: 11, recencyEpsilon: 0 };
        migrateSettings(raw);
        expect(raw.recencyEpsilon).toBe(0.04);
    });

    it('writes the Default stage half-life with ε, so an Off install carrying 90 does not rank Default with High\'s decay', () => {
        const raw: Partial<SeekerSettings> = { settingsRev: 11, recencyEpsilon: 0, recencyHalfLifeDays: 90 };
        migrateSettings(raw);
        expect(raw.recencyHalfLifeDays).toBe(180);
    });

    it('leaves a High install (ε 0.1, half-life 90) untouched', () => {
        const raw: Partial<SeekerSettings> = { settingsRev: 11, recencyEpsilon: 0.1, recencyHalfLifeDays: 90 };
        migrateSettings(raw);
        expect({ eps: raw.recencyEpsilon, hl: raw.recencyHalfLifeDays }).toEqual({ eps: 0.1, hl: 90 });
    });

    it('does not re-move a deliberate later Off for an install already at rev 12', () => {
        const raw: Partial<SeekerSettings> = { settingsRev: 12, recencyEpsilon: 0 };
        migrateSettings(raw);
        expect(raw.recencyEpsilon).toBe(0);
    });

    it('stamps rev 12', () => {
        const raw: Partial<SeekerSettings> = { settingsRev: 11 };
        migrateSettings(raw);
        expect(raw.settingsRev).toBe(13);
    });

    it('ships the Default stage in DEFAULT_SETTINGS', () => {
        expect({ eps: DEFAULT_SETTINGS.recencyEpsilon, hl: DEFAULT_SETTINGS.recencyHalfLifeDays }).toEqual({ eps: 0.04, hl: 180 });
    });
});

describe('migrateSettings — rev stamp invariant', () => {
    it('stamps exactly DEFAULT_SETTINGS.settingsRev on a fresh install', () => {
        // Couples the Math.max() target in migrateSettings to DEFAULT_SETTINGS.settingsRev.
        // Without this, bumping one and not the other leaves every other test green while
        // the two silently disagree — and the whole rev scheme rests on them matching.
        const raw: Partial<SeekerSettings> = {};
        migrateSettings(raw);
        expect(raw.settingsRev).toBe(DEFAULT_SETTINGS.settingsRev);
    });
});

describe('migrateSettings — rev 10 performanceMode key dropped', () => {
    type Legacy = Partial<SeekerSettings> & { performanceMode?: boolean };

    it('deletes a persisted performanceMode for a pre-rev-10 install', () => {
        const raw: Legacy = { settingsRev: 9, performanceMode: true };
        migrateSettings(raw);
        expect(raw.performanceMode).toBeUndefined();
        expect(raw.settingsRev).toBe(13);
    });

    it('is a no-op for an install that never persisted the key', () => {
        const raw: Legacy = { settingsRev: 9 };
        migrateSettings(raw);
        expect('performanceMode' in raw).toBe(false);
        expect(raw.settingsRev).toBe(13);
    });
});

describe('migrateSettings — rev 11 debug model override keys dropped', () => {
    type Legacy = Partial<SeekerSettings> & { modelRepoOverride?: string; modelRevisionOverride?: string };

    it('deletes persisted modelRepoOverride / modelRevisionOverride for a pre-rev-11 install', () => {
        const raw: Legacy = { settingsRev: 10, modelRepoOverride: 'acme/embed', modelRevisionOverride: 'deadbeef' };
        migrateSettings(raw);
        expect('modelRepoOverride' in raw).toBe(false);
        expect('modelRevisionOverride' in raw).toBe(false);
        expect(raw.settingsRev).toBe(13);
    });

    it('does not synthesize a modelOverride (the old keys lacked dim/pooling) and leaves a real one alone', () => {
        const raw: Legacy = { settingsRev: 10, modelRepoOverride: 'acme/embed' };
        migrateSettings(raw);
        expect(raw.modelOverride).toBeUndefined();
        const override = { repo: 'acme/embed', revision: 'abc', dim: 768, pooling: 'mean' as const, dtype: 'q8' as const, queryPrefix: '', docPrefix: '' };
        const current: Legacy = { settingsRev: 11, modelOverride: override };
        migrateSettings(current);
        expect(current.modelOverride).toEqual(override);
        expect(current.settingsRev).toBe(13);
    });
});

describe('settingsFromPersisted — results board toggle backfill', () => {
    // GIVEN a data.json saved by a build that predates the results board and the map before it
    const persistedBeforeResultBoard = (): Partial<SeekerSettings> => ({ settingsRev: 11, showHotkeyHints: false });

    it('fills showResultBoard with its default (ON) for an install that never persisted it', () => {
        expect(settingsFromPersisted(persistedBeforeResultBoard()).showResultBoard).toBe(true);
    });

    it('keeps an explicitly persisted showResultBoard OFF', () => {
        expect(settingsFromPersisted({ ...persistedBeforeResultBoard(), showResultBoard: false }).showResultBoard).toBe(false);
    });

    it('keeps the other persisted values of the older settings object', () => {
        expect(settingsFromPersisted(persistedBeforeResultBoard()).showHotkeyHints).toBe(false);
    });
});

describe('settingsFromPersisted — results board list width backfill', () => {
    // GIVEN a data.json without a dragged width
    const persistedBeforeDivider = (): Partial<SeekerSettings> => ({ settingsRev: 13, showResultBoard: true });

    it('fills resultBoardListWidthPx with the default for an install that never persisted it', () => {
        expect(settingsFromPersisted(persistedBeforeDivider()).resultBoardListWidthPx).toBe(DEFAULT_LIST_WIDTH_PX);
    });

    it('keeps a persisted list width', () => {
        expect(settingsFromPersisted({ ...persistedBeforeDivider(), resultBoardListWidthPx: 720 }).resultBoardListWidthPx).toBe(720);
    });

    it('repairs a corrupt persisted list width to the default', () => {
        const corrupt = { ...persistedBeforeDivider(), resultBoardListWidthPx: 'wide' as unknown as number };
        expect(settingsFromPersisted(corrupt).resultBoardListWidthPx).toBe(DEFAULT_LIST_WIDTH_PX);
    });
});

describe('migrateSettings — rev 13 the results board replaces the search result map', () => {
    type Legacy = Partial<SeekerSettings> & { showResultMap?: boolean; resultMapListWidthPx?: number; resultMapTuning?: ClusterGraphOptions };
    const TUNED: ClusterGraphOptions = { cutPercentile: 90, neighbours: 4, radiusMode: 'score', radialStrength: 0.3, linkStrength: 0.9 };
    // GIVEN a data.json of the last build with the map, with nothing at its default
    const persistedWithMap = (): Legacy => ({
        settingsRev: 12, showResultMap: false, resultMapListWidthPx: 720, resultMapTuning: { ...TUNED }, similarNotesGraphTuning: { ...TUNED },
    });

    it('a map that was OFF gives a board that is OFF', () => {
        expect(settingsFromPersisted(persistedWithMap()).showResultBoard).toBe(false);
    });

    it('a dragged list width is kept', () => {
        expect(settingsFromPersisted(persistedWithMap()).resultBoardListWidthPx).toBe(720);
    });

    it('the old keys are gone', () => {
        const live = settingsFromPersisted(persistedWithMap());
        expect(Object.keys(live).filter(key => key.startsWith('resultMap') || key === 'showResultMap')).toEqual([]);
    });

    it('the tuning of the Similar notes graph is untouched', () => {
        expect(settingsFromPersisted(persistedWithMap()).similarNotesGraphTuning).toEqual(TUNED);
    });

    it('a new value wins over an old one', () => {
        expect(settingsFromPersisted({ ...persistedWithMap(), showResultBoard: true }).showResultBoard).toBe(true);
    });
});

describe('settingsFromPersisted — similar-notes panel settings backfill', () => {
    // GIVEN a data.json saved by a build that predates the similar-notes panel
    const persistedBeforePanel = (): Partial<SeekerSettings> => ({ settingsRev: 11, showHotkeyHints: true });

    it('fills similarNotesMode with best-chunk for an install that never persisted it', () => {
        expect(settingsFromPersisted(persistedBeforePanel()).similarNotesMode).toBe('best-chunk');
    });

    it('keeps a persisted average mode', () => {
        expect(settingsFromPersisted({ ...persistedBeforePanel(), similarNotesMode: 'average' }).similarNotesMode).toBe('average');
    });

    it('repairs an unknown persisted mode to best-chunk', () => {
        const corrupt = { ...persistedBeforePanel(), similarNotesMode: 'fuzzy' as unknown as SimilarityMode };
        expect(settingsFromPersisted(corrupt).similarNotesMode).toBe('best-chunk');
    });

    it('fills similarNotesGraphTuning with the model defaults for an install that never persisted it', () => {
        expect(settingsFromPersisted(persistedBeforePanel()).similarNotesGraphTuning).toEqual(DEFAULT_CLUSTER_GRAPH_OPTIONS);
    });

    it('completes a partial persisted panel tuning field by field', () => {
        const partial = { ...persistedBeforePanel(), similarNotesGraphTuning: { neighbours: 4 } as unknown as ClusterGraphOptions };
        expect(settingsFromPersisted(partial).similarNotesGraphTuning).toEqual({ ...DEFAULT_CLUSTER_GRAPH_OPTIONS, neighbours: 4 });
    });

    it('does not take over the tuning of the removed search result map', () => {
        const tunedMap = { ...persistedBeforePanel(), resultMapTuning: { ...DEFAULT_CLUSTER_GRAPH_OPTIONS, cutPercentile: 60 } };
        expect(settingsFromPersisted(tunedMap).similarNotesGraphTuning).toEqual(DEFAULT_CLUSTER_GRAPH_OPTIONS);
    });

    it('keeps a fully persisted panel tuning as-is', () => {
        const tuned: ClusterGraphOptions = { cutPercentile: 90, neighbours: 4, radiusMode: 'score', radialStrength: 0.3, linkStrength: 0.9 };
        expect(settingsFromPersisted({ ...persistedBeforePanel(), similarNotesGraphTuning: tuned }).similarNotesGraphTuning).toEqual(tuned);
    });

    it('never hands out the DEFAULT_SETTINGS panel tuning object itself (it is shared)', () => {
        expect(settingsFromPersisted(persistedBeforePanel()).similarNotesGraphTuning).not.toBe(DEFAULT_SETTINGS.similarNotesGraphTuning);
    });

    it('shows the note list (not collapsed) for an install that never persisted it', () => {
        expect(settingsFromPersisted(persistedBeforePanel()).similarNotesListCollapsed).toBe(false);
    });

    it('keeps a persisted collapsed note list', () => {
        expect(settingsFromPersisted({ ...persistedBeforePanel(), similarNotesListCollapsed: true }).similarNotesListCollapsed).toBe(true);
    });

    it('repairs a non-boolean persisted collapsed flag to not collapsed', () => {
        const corrupt = { ...persistedBeforePanel(), similarNotesListCollapsed: 'yes' as unknown as boolean };
        expect(settingsFromPersisted(corrupt).similarNotesListCollapsed).toBe(false);
    });

    it('fills similarNotesListShare with the default for an install that never persisted it', () => {
        expect(settingsFromPersisted(persistedBeforePanel()).similarNotesListShare).toBe(DEFAULT_LIST_SHARE);
    });

    it('keeps a persisted note list share', () => {
        expect(settingsFromPersisted({ ...persistedBeforePanel(), similarNotesListShare: 0.3 }).similarNotesListShare).toBe(0.3);
    });

    it('repairs an out-of-range persisted note list share to the default', () => {
        expect(settingsFromPersisted({ ...persistedBeforePanel(), similarNotesListShare: 1.5 }).similarNotesListShare).toBe(DEFAULT_LIST_SHARE);
    });
});

describe('settingsFromPersisted — directMatchRules', () => {
    it('GIVEN a data.json without the key THEN seeds the default rule (simple search off)', () => {
        expect(settingsFromPersisted({}).directMatchRules).toEqual([{ pattern: '^tid_.*_e$', field: 'id', simpleSearch: false }]);
    });

    it('GIVEN the user saved an empty list THEN the default stays removed after reload', () => {
        expect(settingsFromPersisted({ directMatchRules: [] }).directMatchRules).toEqual([]);
    });

    it('GIVEN user rules THEN keeps them as saved', () => {
        const rules = [{ pattern: '^JIRA-\\d+$', field: 'ticket', simpleSearch: true }];
        expect(settingsFromPersisted({ directMatchRules: rules }).directMatchRules).toEqual(rules);
    });

    it('GIVEN a rule saved before simpleSearch existed THEN round-trips with simple search off', () => {
        const old = [{ pattern: '^tid_.*_e$', field: 'id' }] as unknown as SeekerSettings['directMatchRules'];
        const loaded = settingsFromPersisted({ directMatchRules: old }).directMatchRules;
        expect(loaded).toEqual([{ pattern: '^tid_.*_e$', field: 'id', simpleSearch: false }]);
        expect(settingsFromPersisted({ directMatchRules: loaded }).directMatchRules).toEqual(loaded);
    });

    it('GIVEN a rule with simple search on THEN round-trips on', () => {
        const rules = [{ pattern: '^tid_.*_e$', field: 'id', simpleSearch: true }];
        expect(settingsFromPersisted({ directMatchRules: rules }).directMatchRules).toEqual(rules);
    });
});

describe('settingsFromPersisted — folderAliases', () => {
    it('GIVEN a data.json without the key THEN defaults to an empty list', () => {
        expect(settingsFromPersisted({}).folderAliases).toEqual([]);
    });

    it('GIVEN user aliases THEN keeps them as saved', () => {
        const aliases = [{ alias: 'cth/', folder: 'comm-to-human/' }];
        expect(settingsFromPersisted({ folderAliases: aliases }).folderAliases).toEqual(aliases);
    });

    it('GIVEN malformed rows THEN keeps string pairs (including in-progress blanks)', () => {
        const raw = [
            { alias: 'cth/', folder: 'comm-to-human/' },
            { alias: '', folder: '' },
            { alias: 1, folder: 'x/' },
            { alias: 'x/', folder: null },
        ] as unknown as SeekerSettings['folderAliases'];
        expect(settingsFromPersisted({ folderAliases: raw }).folderAliases).toEqual([
            { alias: 'cth/', folder: 'comm-to-human/' },
            { alias: '', folder: '' },
        ]);
    });

    it('GIVEN a non-array value THEN falls back to an empty list', () => {
        const corrupt = { alias: 'cth/', folder: 'comm-to-human/' } as unknown as SeekerSettings['folderAliases'];
        expect(settingsFromPersisted({ folderAliases: corrupt }).folderAliases).toEqual([]);
    });
});

describe('settingsFromPersisted — searchAliases', () => {
    it('GIVEN a data.json without the key THEN defaults to an empty list', () => {
        expect(settingsFromPersisted({}).searchAliases).toEqual([]);
    });

    it('GIVEN malformed rows THEN keeps only string pairs, in-progress blanks included', () => {
        const raw = [{ alias: 'cth', expansion: 'comm-to-human/' }, { alias: '', expansion: '' }, { alias: 1, expansion: 'x' }, null];
        expect(settingsFromPersisted({ searchAliases: raw as unknown as SeekerSettings['searchAliases'] }).searchAliases)
            .toEqual([{ alias: 'cth', expansion: 'comm-to-human/' }, { alias: '', expansion: '' }]);
    });
});

describe('attentionMarkers — the shape rules (new key, no migration clause)', () => {
    it('gives an install that never saved shapes the default rules', () => {
        expect(settingsFromPersisted({ settingsRev: 12 }).attentionMarkers).toEqual(DEFAULT_ATTENTION_MARKERS);
    });

    it('keeps an emptied list empty', () => {
        expect(settingsFromPersisted({ settingsRev: 12, attentionMarkers: [] }).attentionMarkers).toEqual([]);
    });
});
