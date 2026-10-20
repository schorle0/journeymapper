import type { JourneyState, WorkspaceState } from '@journeymapper/model';
import { buildFrailtySeed, createSeedContext, seedId } from '@journeymapper/seed';
import { describe, expect, it } from 'vitest';

import { SEED_NOW, seedWorkspace } from './seed-state';

function journeyOf(state: WorkspaceState, key: string): JourneyState {
  const journey = state.journeys[seedId(key)];
  if (journey === undefined) {
    throw new Error(`Expected the seed workspace to hold the journey "${key}".`);
  }
  return journey;
}

// That `seedWorkspace()` equals the state of a store the server loaded the seed into is tested in
// apps/server/src/seed/load.test.ts: the store needs node:sqlite, which these jsdom tests can't load.
describe('seedWorkspace', () => {
  const state = seedWorkspace();

  it('holds one service and its two journeys', () => {
    expect(Object.keys(state.services)).toHaveLength(1);
    expect(Object.keys(state.journeys)).toHaveLength(2);
    expect(Object.values(state.services)[0]?.journeyIds).toStrictEqual([
      seedId('journey.frailty'),
      seedId('journey.medicines'),
    ]);
  });

  it('builds the frailty journey with 5 stages, 6 lanes and 27 elements', () => {
    const { draft } = journeyOf(state, 'journey.frailty');
    expect(Object.keys(draft.stages)).toHaveLength(5);
    expect(Object.keys(draft.lanes)).toHaveLength(6);
    expect(Object.keys(draft.elements)).toHaveLength(27);
  });

  it('releases version 2 of the medicines journey by the past decision, and nothing else later', () => {
    const { pastRelease } = buildFrailtySeed(createSeedContext(SEED_NOW)).flow;
    const versions = Object.values(state.versions)
      .map((version) => [version.journeyId, version.number])
      .toSorted();

    expect(versions).toStrictEqual(
      [
        [seedId('journey.frailty'), 1],
        [seedId('journey.medicines'), 1],
        [seedId('journey.medicines'), 2],
      ].toSorted(),
    );
    expect(state.versions[pastRelease.versionId]).toMatchObject({
      journeyId: seedId('journey.medicines'),
      number: 2,
      note: pastRelease.decision.note,
      releasedAt: pastRelease.decision.decidedAt,
      decisionId: pastRelease.decision.id,
    });
    expect(state.versions[pastRelease.versionId]?.snapshot).toStrictEqual(
      journeyOf(state, 'journey.medicines').draft,
    );
    expect(Object.keys(journeyOf(state, 'journey.medicines').draft.elements)).toHaveLength(9);
  });

  it('gives the same workspace for the same now', () => {
    expect(seedWorkspace(SEED_NOW)).toStrictEqual(state);
    expect(seedWorkspace('2026-11-01T08:00:00.000Z')).toStrictEqual(
      seedWorkspace('2026-11-01T08:00:00.000Z'),
    );
  });

  it('dates the records from now', () => {
    expect(seedWorkspace('2026-11-01T08:00:00.000Z')).not.toStrictEqual(state);
  });

  it('rejects a now that is not a date', () => {
    expect(() => seedWorkspace('not a date')).toThrow('not a date');
  });
});
