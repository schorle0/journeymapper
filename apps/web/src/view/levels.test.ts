import {
  applyToWorkspace,
  layoutDetail,
  layoutGrid,
  LEVEL_METRICS,
  LOCAL_USER,
} from '@journeymapper/model';
import type {
  DetailLayout,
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
import { levelEntityRect, levelHitTest } from './levels';

// levelLayout on the frailty demo (contract 7.1, and level 4 from DEPTH-CONTRACT 6.1): which
// layout each level gets, when there is none, and the cache.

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
// The seed's two steps with detail: one detail page, and the medicines journey as a child.
const openRecord = elementTitled(frailty, 'Open the shared care record');
const reconcileList = elementTitled(frailty, 'Reconcile the medicines list');
const recordPage = must(Object.values(frailty.detailPages)[0], 'the detail page').id;

/** The focus of an element at levels 3 and 4: its journey, its stage and itself. */
function atElement(elementId: Id, workspace: WorkspaceState = state): Focus {
  const element = must(
    workspace.journeys[frailtyId]?.draft.elements[elementId],
    `the element ${elementId}`,
  );
  return focus({ journeyId: frailtyId, stageId: element.stageId, elementId });
}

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
  if (value.level === 0 || value.level === 4) {
    throw new Error('Expected a grid layout.');
  }
  return value.layout;
}
function detailOf(layout: LevelLayout | null): DetailLayout {
  const value = must(layout, 'a layout');
  if (value.level !== 4) {
    throw new Error('Expected a detail layout.');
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

  it("lays out the focus element's detail pages at level 4", () => {
    const layout = levelLayout(state, 4, atElement(openRecord));
    expect(layout).toMatchObject({ level: 4, journeyId: frailtyId, elementId: openRecord });
    expect(detailOf(layout)).toStrictEqual(layoutDetail(frailty, openRecord));
    expect(detailOf(layout).pages.map((page) => page.pageId)).toStrictEqual([recordPage]);
    expect(detailOf(layout).child).toBeUndefined();
  });

  it("lays out the focus element's child journey from that journey's draft at level 4", () => {
    const layout = levelLayout(state, 4, atElement(reconcileList));
    expect(layout).toMatchObject({ level: 4, journeyId: frailtyId, elementId: reconcileList });
    const detail = detailOf(layout);
    expect(detail).toStrictEqual(layoutDetail(frailty, reconcileList, medicines));
    expect(detail.pages).toStrictEqual([]);
    expect(detail.child?.journeyId).toBe(medicinesId);
    expect(detail.child?.grid).toStrictEqual(layoutGrid(medicines, { metrics: LEVEL_METRICS[1] }));
  });

  it('is null at level 4 for an element with no detail, or a child journey that is not there', () => {
    expect(levelLayout(state, 4, atElement(takeFirstCall))).toBeNull();
    // Without the medicines journey in the workspace, the element has nothing to show.
    const without: WorkspaceState = {
      ...state,
      journeys: Object.fromEntries(
        Object.entries(state.journeys).filter(([journeyId]) => journeyId !== medicinesId),
      ),
    };
    expect(levelLayout(without, 4, atElement(reconcileList))).toBeNull();
    // Level 4 needs what level 3 needs: the element in the focus stage.
    const elsewhere = must(
      frailty.journey.stageIds.find((stageId) => stageId !== atElement(openRecord).stageId),
      'another stage',
    );
    expect(levelLayout(state, 4, { ...atElement(openRecord), stageId: elsewhere })).toBeNull();
    expect(levelLayout(state, 4, { ...atElement(openRecord), elementId: null })).toBeNull();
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
      [4, () => atElement(reconcileList)],
      [4, () => atElement(takeFirstCall)],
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

describe('levelLayout at level 4 and its child journey', () => {
  it("gives a new layout when the child journey's draft changes, and never an older one", () => {
    const before = must(levelLayout(state, 4, atElement(reconcileList)), 'a layout');
    const firstMedicinesStage = must(medicines.journey.stageIds[0], 'a medicines stage');
    const result = applyToWorkspace(
      state,
      medicinesId,
      [{ type: 'renameStage', stageId: firstMedicinesStage, name: 'Gather everything' }],
      LOCAL_USER,
    );
    if (!result.ok) {
      throw new Error(result.error.message);
    }
    const next = result.state;
    // The frailty draft is the same object; only its child journey changed.
    expect(next.journeys[frailtyId]?.draft).toBe(frailty);
    const after = must(levelLayout(next, 4, atElement(reconcileList, next)), 'a layout');
    expect(after).not.toBe(before);
    expect(levelLayout(next, 4, atElement(reconcileList, next))).toBe(after);
    expect(levelLayout(state, 4, atElement(reconcileList))).toStrictEqual(before);
  });

  it('follows the element when its detail goes', () => {
    const result = applyToWorkspace(
      state,
      frailtyId,
      [{ type: 'removeDetailPage', pageId: recordPage }],
      LOCAL_USER,
    );
    if (!result.ok) {
      throw new Error(result.error.message);
    }
    expect(levelLayout(state, 4, atElement(openRecord))).not.toBeNull();
    expect(levelLayout(result.state, 4, atElement(openRecord, result.state))).toBeNull();
  });
});

describe('the level 4 helpers the view modules share', () => {
  it('hit the step anywhere inside its frame, and nothing outside', () => {
    const layout = must(levelLayout(state, 4, atElement(reconcileList)), 'a layout');
    const { width, height } = detailOf(layout).bounds;
    const step = { kind: 'element', elementId: reconcileList };
    for (const point of [
      { x: 0, y: 0 },
      { x: width / 2, y: 40 },
      { x: width, y: height },
    ]) {
      expect(levelHitTest(layout, point)).toStrictEqual(step);
    }
    expect(levelHitTest(layout, { x: width + 1, y: 10 })).toBeNull();
    expect(levelHitTest(layout, { x: 10, y: -1 })).toBeNull();
  });

  it('give the step its frame as its rect, and nothing else a rect', () => {
    const layout = must(levelLayout(state, 4, atElement(reconcileList)), 'a layout');
    expect(levelEntityRect(layout, { kind: 'element', elementId: reconcileList })).toStrictEqual(
      detailOf(layout).bounds,
    );
    expect(levelEntityRect(layout, { kind: 'element', elementId: takeFirstCall })).toBeNull();
    expect(levelEntityRect(layout, { kind: 'journey', journeyId: frailtyId })).toBeNull();
    expect(levelEntityRect(layout, { kind: 'stage', stageId: caredFor })).toBeNull();
  });
});
