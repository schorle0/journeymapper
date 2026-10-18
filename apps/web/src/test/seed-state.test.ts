import type { JourneyState, WorkspaceState } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { describe, expect, it } from 'vitest';

import { SEED_NOW, seedWorkspace } from './seed-state';

function journeyOf(state: WorkspaceState, key: string): JourneyState {
  const journey = state.journeys[seedId(key)];
  if (journey === undefined) {
    throw new Error(`Expected the seed workspace to hold the journey "${key}".`);
  }
  return journey;
}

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
