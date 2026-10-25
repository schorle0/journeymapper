import type { Element, JourneyState, WorkspaceState } from '@journeymapper/model';
import { buildFrailtySeed, createSeedContext, seedId } from '@journeymapper/seed';
import { describe, expect, it } from 'vitest';

import { bareSeedWorkspace, SEED_NOW, seedWorkspace } from './seed-state';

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

  it('builds the frailty journey with 5 stages, 6 lanes and 28 elements', () => {
    const { draft } = journeyOf(state, 'journey.frailty');
    expect(Object.keys(draft.stages)).toHaveLength(5);
    expect(Object.keys(draft.lanes)).toHaveLength(6);
    expect(Object.keys(draft.elements)).toHaveLength(28);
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

// The seed workspace without M8-23's content (B104), for the tests that add their own.
describe('bareSeedWorkspace', () => {
  const frailtyId = seedId('journey.frailty');
  const PLANNED_STEP = seedId('element.one-number-to-ring-day-and-night');
  const seed = seedWorkspace();
  const bare = bareSeedWorkspace();
  const seedDraft = journeyOf(seed, 'journey.frailty').draft;
  const bareDraft = journeyOf(bare, 'journey.frailty').draft;

  it('is not the seed: the seed has all of M8-23’s content', () => {
    const elements = Object.values(seedDraft.elements);
    expect(Object.keys(seedDraft.cast ?? {})).toHaveLength(5);
    expect(Object.keys(seedDraft.touchpoints ?? {})).toHaveLength(8);
    expect(elements.filter((element) => element.picture !== undefined)).toHaveLength(8);
    expect(elements.filter((element) => element.feeling !== undefined)).toHaveLength(5);
    expect(elements.filter((element) => element.status !== undefined)).toHaveLength(2);
    expect(seedDraft.elements[PLANNED_STEP]).toBeDefined();
  });

  it('has no cast, touchpoints, pictures, feelings, statuses or placements, and not the planned step', () => {
    const elements = Object.values(bareDraft.elements);
    expect(bareDraft).not.toHaveProperty('cast');
    expect(bareDraft).not.toHaveProperty('touchpoints');
    expect(Object.keys(bareDraft.elements)).toHaveLength(27);
    expect(bareDraft.elements[PLANNED_STEP]).toBeUndefined();
    for (const element of elements) {
      expect(element, element.title).not.toHaveProperty('picture');
      expect(element, element.title).not.toHaveProperty('feeling');
      expect(element, element.title).not.toHaveProperty('status');
      expect(element, element.title).not.toHaveProperty('plannedFor');
      expect(element, element.title).not.toHaveProperty('touchpointIds');
    }
  });

  it('is the seed in every other way: the same steps, links and records, the other journey, the versions and the branches', () => {
    const without = (element: Element): Element => {
      const copy = { ...element };
      delete copy.picture;
      delete copy.feeling;
      delete copy.status;
      delete copy.plannedFor;
      delete copy.touchpointIds;
      return copy;
    };
    const expected: typeof seedDraft = {
      ...seedDraft,
      elements: Object.fromEntries(
        Object.values(seedDraft.elements)
          .filter((element) => element.id !== PLANNED_STEP)
          .map((element) => [element.id, without(element)]),
      ),
    };
    delete expected.cast;
    delete expected.touchpoints;
    expect(bareDraft).toStrictEqual(expected);

    const rest = (state: WorkspaceState): unknown => ({
      ...state,
      journeys: {
        ...state.journeys,
        [frailtyId]: { ...journeyOf(state, 'journey.frailty'), draft: null },
      },
    });
    expect(rest(bare)).toStrictEqual(rest(seed));
    // Version 1 of the frailty journey keeps what the seed gave it.
    expect(Object.keys(bare.versions)).toStrictEqual(Object.keys(seed.versions));
    const version1 = Object.values(bare.versions).find(
      (version) => version.journeyId === frailtyId && version.number === 1,
    );
    expect(Object.keys(version1?.snapshot.cast ?? {})).toHaveLength(5);
  });

  it('gives the same workspace for the same now', () => {
    expect(bareSeedWorkspace(SEED_NOW)).toStrictEqual(bare);
  });
});
