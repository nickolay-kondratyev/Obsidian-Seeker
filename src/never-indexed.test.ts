// Cross-module scenario: the "never indexed" signal the startup auto-index keys on
// (main.ts → autoIndexOnLoadDecision). computeDelta must count files with NO
// FileRecord, and an empty note must still get a record once indexed (the chunker's
// title-only fallback) — otherwise it would read never-indexed forever and force a
// model load on every desktop startup.
import { describe, it, expect, afterEach } from 'vitest';
import { Scenario } from './test-harness/scenario';

const BODY = 'the quarterly product roadmap lists the milestones for shipping the search feature';

describe('never-indexed signal (computeDelta.neverIndexed)', () => {
    let active: Scenario | null = null;
    afterEach(async () => { await active?.teardown(); active = null; });

    const boot = async (): Promise<Scenario> => {
        const s = new Scenario();
        await s.boot();
        active = s;
        return s;
    };

    it('counts every file on a fresh (empty) index', async () => {
        // GIVEN two notes and nothing indexed yet
        const s = await boot();
        s.vault.write('a.md', BODY, 1000);
        s.vault.write('b.md', BODY, 1100);
        // WHEN / THEN both are never-indexed
        expect((await s.orch.computeDelta()).neverIndexed).toBe(2);
    });

    it('counts a file added after the build but not an edited one', async () => {
        // GIVEN an indexed vault, then one new note and one edited note
        const s = await boot();
        s.vault.write('a.md', BODY, 1000);
        await s.coldStart();
        s.vault.write('a.md', `${BODY} with an edit`, 2000);
        s.vault.write('new.md', BODY, 2100);
        // WHEN / THEN only the new note is never-indexed
        expect((await s.orch.computeDelta()).neverIndexed).toBe(1);
    });

    it('an empty note indexed by a full build is not dirty on the next sweep', async () => {
        // GIVEN an empty note indexed by a full build
        const s = await boot();
        s.vault.write('a.md', BODY, 1000);
        s.vault.write('empty.md', '', 1100);
        await s.coldStart();
        // WHEN / THEN it has a record, so the next diff does not re-report it
        expect((await s.orch.computeDelta()).dirty).not.toContain('empty.md');
    });

    it('a note emptied by an edit is not dirty after the delta indexes it', async () => {
        // GIVEN an indexed note that is then emptied and reconciled
        const s = await boot();
        s.vault.write('a.md', BODY, 1000);
        s.vault.write('b.md', BODY, 1100);
        await s.coldStart();
        await s.edit('b.md', '', 2000);
        // WHEN / THEN the next diff finds it clean
        expect((await s.orch.computeDelta()).dirty).not.toContain('b.md');
    });

    // Pins WHY the desktop startup auto-index runs a FULL reindex on an empty index
    // (autoIndexOnLoadDecision 'full-reindex') instead of the catch-up drain.
    it('the incremental delta defers embeds on an empty, never-stamped index', async () => {
        // GIVEN a fresh install: notes on disk, nothing indexed, no meta stamp
        const s = await boot();
        s.vault.write('a.md', BODY, 1000);
        // WHEN the delta path tries to embed them
        const { dirty, deleted } = await s.orch.computeDelta();
        const r = await s.orch.reindexDelta(dirty, deleted, { embed: true });
        // THEN the model-drift guard deferred the whole embed phase
        expect(r.deferredEmbed).toBe(1);
    });
});
