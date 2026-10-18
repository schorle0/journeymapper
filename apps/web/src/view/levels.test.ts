import { applyToWorkspace, LEVEL_METRICS, LOCAL_USER } from '@journeymapper/model';
import type {
  GridLayout,
  Id,
  JourneySnapshot,
  ServiceLayout,
  WorkspaceState,
} from '@journeymapper/model';
import { describe, expect, it } from 'vitest';

import { seedWorkspace } from '../test/seed-state';
import { levelLayout } from './index';
import type { Focus, LevelLayout } from './index';

// levelLayout on the frailty demo (contract 7.1): which layout each level gets, when there is
// none, and the cache.

const state = seedWorkspace();

function must<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) {
    throw new Error(`Expected ${what}.`);
  }
  return value;
}

const service = must(Object.values(state.services)[0], 'a service');
const frailtyId = must(service.journeyIds[0], 'the frailty journey');
const medicinesId = must(service.journeyIds[1], 'the medicines journey');
const frailty = must(state.journeys[frailtyId], 'the frailty journey').draft;
const medicines = must(state.journeys[medicinesId], 'the medicines journey').draft;

function stageNamed(snapshot: JourneySnapshot, name: string): Id {
  return must(
    Object.values(snapshot.stages).find((stage) => stage.name === name),
    `the stage "${name}"`,
  ).id;
}
function elementTitled(snapshot: JourneySnapshot, title: string): Id {
  return must(
    Object.values(snapshot.elements).find((element) => element.title === title),
    `the element "${title}"`,
  ).id;
}

const accessCare = stageNamed(frailty, 'Access care');
const caredFor = stageNamed(frailty, 'Cared for');
const takeFirstCall = elementTitled(frailty, 'Take the first call');

function focus(partial: Partial<Focus>): Focus {
  return {
    serviceId: service.id,
    journeyId: null,
    stageId: null,
    elementId: null,
    ...partial,
  };
}

function serviceLayoutOf(layout: LevelLayout | null): ServiceLayout {
  const value = must(layout, 'a layout');
  if (value.level !== 0) {
    throw new Error('Expected the service layout.');
  }
  return value.layout;
}
function gridOf(layout: LevelLayout | null): GridLayout {
  const value = must(layout, 'a layout');
  if (value.level === 0) {
    throw new Error('Expected a grid layout.');
  }
  return value.layout;
}

describe('levelLayout', () => {
  it('lays out the service at level 0', () => {
    const layout = levelLayout(state, 0, focus({}));
    expect(layout).toMatchObject({ level: 0, serviceId: service.id });
    const rows = serviceLayoutOf(layout).rows;
    expect(rows.map((row) => row.journeyId)).toStrictEqual([frailtyId, medicinesId]);
    expect(rows.map((row) => row.segments.length)).toStrictEqual([5, 3]);
    expect(serviceLayoutOf(layout).metrics).toBe(LEVEL_METRICS[0]);
  });

  it('lays out the whole journey at level 1', () => {
    const layout = levelLayout(state, 1, focus({ journeyId: frailtyId }));
    expect(layout).toMatchObject({ level: 1, journeyId: frailtyId });
    const grid = gridOf(layout);
    expect(grid.metrics).toBe(LEVEL_METRICS[1]);
    expect(grid.stages).toHaveLength(5);
    expect(grid.lanes).toHaveLength(6);
    expect(grid.cells).toHaveLength(30);
    expect(grid.cards).toHaveLength(27);
    expect(grid.cards.some((card) => card.expanded)).toBe(false);
  });

  it('lays out only the focus stage at level 2', () => {
    const layout = levelLayout(state, 2, focus({ journeyId: frailtyId, stageId: accessCare }));
    expect(layout).toMatchObject({ level: 2, journeyId: frailtyId });
    const grid = gridOf(layout);
    expect(grid.metrics).toBe(LEVEL_METRICS[2]);
    expect(grid.stages.map((stage) => stage.stageId)).toStrictEqual([accessCare]);
    expect(grid.lanes).toHaveLength(6);
    expect(grid.cards).toHaveLength(6);
    expect(grid.cards.some((card) => card.expanded)).toBe(false);
  });

  it('expands the focus element in its stage at level 3', () => {
    const layout = levelLayout(
      state,
      3,
      focus({ journeyId: frailtyId, stageId: accessCare, elementId: takeFirstCall }),
    );
    expect(layout).toMatchObject({ level: 3, journeyId: frailtyId });
    const grid = gridOf(layout);
    expect(grid.metrics).toBe(LEVEL_METRICS[3]);
    expect(grid.stages.map((stage) => stage.stageId)).toStrictEqual([accessCare]);
    const expanded = grid.cards.filter((card) => card.expanded);
    expect(expanded.map((card) => card.elementId)).toStrictEqual([takeFirstCall]);
    expect(expanded[0]?.rect.height).toBe(LEVEL_METRICS[3].expandedCardHeight);
  });

  it('is null when the focus does not name what the level needs', () => {
    expect(levelLayout(state, 0, focus({ serviceId: null }))).toBeNull();
    expect(levelLayout(state, 0, focus({ serviceId: frailtyId }))).toBeNull();
    expect(levelLayout(state, 1, focus({}))).toBeNull();
    expect(levelLayout(state, 1, focus({ journeyId: accessCare }))).toBeNull();
    expect(levelLayout(state, 2, focus({ journeyId: frailtyId }))).toBeNull();
    // A stage of the other journey is not a stage of this one.
    const gather = stageNamed(medicines, 'Gather');
    expect(levelLayout(state, 2, focus({ journeyId: frailtyId, stageId: gather }))).toBeNull();
    expect(levelLayout(state, 3, focus({ journeyId: frailtyId, stageId: accessCare }))).toBeNull();
    // The element must be in the focus stage.
    expect(
      levelLayout(
        state,
        3,
        focus({ journeyId: frailtyId, stageId: caredFor, elementId: takeFirstCall }),
      ),
    ).toBeNull();
  });

  it('gives the same object for the same snapshot, level and focus', () => {
    const atStage = (): Focus => focus({ journeyId: frailtyId, stageId: accessCare });
    for (const [level, make] of [
      [0, () => focus({})],
      [1, () => focus({ journeyId: frailtyId })],
      [2, atStage],
      [3, () => ({ ...atStage(), elementId: takeFirstCall })],
    ] as const) {
      expect(levelLayout(state, level, make())).toBe(levelLayout(state, level, make()));
    }
    // Different levels and focuses are different layouts.
    expect(levelLayout(state, 2, atStage())).not.toBe(
      levelLayout(state, 2, { ...atStage(), stageId: caredFor }),
    );
  });

  it('gives a new layout for a new snapshot, and never one for an older snapshot', () => {
    const before = must(levelLayout(state, 1, focus({ journeyId: frailtyId })), 'a layout');
    const beforeService = levelLayout(state, 0, focus({}));
    const result = applyToWorkspace(
      state,
      frailtyId,
      [
        {
          type: 'addElement',
          element: {
            id: '01M3TC5H00ZZZZZZZZZZZZZZZZ',
            stageId: accessCare,
            laneId: must(frailty.journey.laneIds[0], 'a lane'),
            slot: 0,
            type: 'action',
            title: 'A new step',
            freshness: { verifiedAt: '2026-10-17T12:00:00.000Z', verifiedBy: LOCAL_USER },
          },
        },
      ],
      LOCAL_USER,
    );
    if (!result.ok) {
      throw new Error(result.error.message);
    }
    const next: WorkspaceState = result.state;
    const after = must(levelLayout(next, 1, focus({ journeyId: frailtyId })), 'a layout');
    expect(after).not.toBe(before);
    expect(gridOf(after).cards).toHaveLength(28);
    expect(levelLayout(next, 1, focus({ journeyId: frailtyId }))).toBe(after);
    // The old state still gets the old snapshot's layout, not the newer one.
    expect(gridOf(levelLayout(state, 1, focus({ journeyId: frailtyId }))).cards).toHaveLength(27);
    // The other journey's snapshot didn't change, so its layout is the same object.
    expect(levelLayout(next, 1, focus({ journeyId: medicinesId }))).toBe(
      levelLayout(state, 1, focus({ journeyId: medicinesId })),
    );
    // The service layout is rebuilt for the new snapshot: its inputs changed.
    expect(levelLayout(next, 0, focus({}))).not.toBe(beforeService);
    expect(levelLayout(next, 0, focus({}))).toStrictEqual(beforeService);
  });
});
