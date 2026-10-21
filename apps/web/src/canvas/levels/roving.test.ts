import { layoutGrid, layoutService, LEVEL_METRICS } from '@journeymapper/model';
import type { GridLayout, LayoutEntity } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { describe, expect, it } from 'vitest';

import { seedWorkspace } from '../../test/seed-state';
import { classNames, focusableMarks, gridTabStop, serviceTabStop, staticMarks } from './roving';

// The pure rules for which item is in the tab order (contract 8.1).

const state = seedWorkspace();
const FRAILTY = seedId('journey.frailty');
const MEDICINES = seedId('journey.medicines');
const draft = state.journeys[FRAILTY]?.draft;
if (draft === undefined) {
  throw new Error('Expected the seed workspace to hold the frailty journey.');
}
const [firstStageId, secondStageId] = draft.journey.stageIds;
const [firstLaneId] = draft.journey.laneIds;
const someElement = Object.values(draft.elements).find((item) => item.stageId === secondStageId);
if (firstStageId === undefined || secondStageId === undefined || firstLaneId === undefined) {
  throw new Error('Expected stages and lanes.');
}
if (someElement === undefined) {
  throw new Error('Expected an element in the second stage.');
}

const full: GridLayout = layoutGrid(draft, { metrics: LEVEL_METRICS[1] });
const oneStage: GridLayout = layoutGrid(draft, {
  metrics: LEVEL_METRICS[2],
  stageIds: [secondStageId],
});
const lanesOnly: GridLayout = layoutGrid(
  { ...draft, journey: { ...draft.journey, stageIds: [] }, stages: {}, elements: {} },
  { metrics: LEVEL_METRICS[1] },
);
const nothing: GridLayout = layoutGrid(
  { ...draft, journey: { ...draft.journey, stageIds: [], laneIds: [] }, stages: {}, lanes: {} },
  { metrics: LEVEL_METRICS[1] },
);
const FIRST_STAGE: LayoutEntity = { kind: 'stage', stageId: firstStageId };

describe('gridTabStop', () => {
  it.each<{ name: string; selection: LayoutEntity }>([
    { name: 'a stage', selection: { kind: 'stage', stageId: secondStageId } },
    { name: 'a lane', selection: { kind: 'lane', laneId: firstLaneId } },
    {
      name: 'a cell',
      selection: { kind: 'cell', stageId: secondStageId, laneId: firstLaneId },
    },
    { name: 'an element', selection: { kind: 'element', elementId: someElement.id } },
  ])('is the selection when it is $name of the layout', ({ selection }) => {
    expect(gridTabStop(full, selection)).toBe(selection);
  });

  it('is the first stage header when nothing is selected', () => {
    expect(gridTabStop(full, null)).toStrictEqual(FIRST_STAGE);
  });

  it.each<{ name: string; selection: LayoutEntity }>([
    { name: 'a stage that is not shown', selection: { kind: 'stage', stageId: firstStageId } },
    { name: 'a lane that is not in the journey', selection: { kind: 'lane', laneId: 'nope' } },
    {
      name: 'a cell of a stage that is not shown',
      selection: { kind: 'cell', stageId: firstStageId, laneId: firstLaneId },
    },
    { name: 'a journey', selection: { kind: 'journey', journeyId: FRAILTY } },
    {
      name: 'a segment',
      selection: { kind: 'segment', journeyId: FRAILTY, stageId: secondStageId },
    },
  ])('is the first visible stage header for $name', ({ selection }) => {
    expect(gridTabStop(oneStage, selection)).toStrictEqual({
      kind: 'stage',
      stageId: secondStageId,
    });
  });

  it('is the first lane header for a grid with no stages', () => {
    expect(gridTabStop(lanesOnly, null)).toStrictEqual({ kind: 'lane', laneId: firstLaneId });
    expect(gridTabStop(lanesOnly, FIRST_STAGE)).toStrictEqual({
      kind: 'lane',
      laneId: firstLaneId,
    });
  });

  it('is nothing for a grid with no stages and no lanes', () => {
    expect(gridTabStop(nothing, null)).toBeNull();
    expect(gridTabStop(nothing, FIRST_STAGE)).toBeNull();
  });
});

describe('serviceTabStop', () => {
  const journeys = [FRAILTY, MEDICINES].flatMap((id) => {
    const journey = state.journeys[id];
    return journey === undefined ? [] : [journey.draft.journey];
  });
  const layout = layoutService(journeys, LEVEL_METRICS[0]);

  it('is the selected journey', () => {
    expect(serviceTabStop(layout, { kind: 'journey', journeyId: MEDICINES })).toStrictEqual({
      kind: 'journey',
      journeyId: MEDICINES,
    });
  });

  it('is the journey of a selected segment', () => {
    expect(
      serviceTabStop(layout, { kind: 'segment', journeyId: MEDICINES, stageId: 'any' }),
    ).toStrictEqual({ kind: 'journey', journeyId: MEDICINES });
  });

  it.each<LayoutEntity | null>([
    null,
    { kind: 'stage', stageId: firstStageId },
    { kind: 'journey', journeyId: 'nope' },
    { kind: 'segment', journeyId: 'nope', stageId: firstStageId },
  ])('is the first journey for %j', (selection) => {
    expect(serviceTabStop(layout, selection)).toStrictEqual({
      kind: 'journey',
      journeyId: FRAILTY,
    });
  });

  it('is nothing for a service with no journeys', () => {
    expect(serviceTabStop(layoutService([], LEVEL_METRICS[0]), null)).toBeNull();
  });
});

describe('focusableMarks', () => {
  const entity: LayoutEntity = { kind: 'stage', stageId: 's1' };

  it('gives the id, the kind and a tab stop that is not the selection', () => {
    expect(focusableMarks(entity, null, null, '')).toStrictEqual({
      attributes: { id: 'jm-stage-s1', 'data-entity': 'stage', tabIndex: -1 },
      selected: false,
    });
  });

  it('puts the tab stop at 0 and marks the selection', () => {
    expect(focusableMarks(entity, entity, entity, '-out')).toStrictEqual({
      attributes: {
        id: 'jm-stage-s1-out',
        'data-entity': 'stage',
        tabIndex: 0,
        'aria-current': 'true',
      },
      selected: true,
    });
  });

  it('can have the tab stop without being selected, and the reverse', () => {
    const other: LayoutEntity = { kind: 'stage', stageId: 's2' };
    expect(focusableMarks(entity, entity, other, '').attributes.tabIndex).toBe(0);
    expect(focusableMarks(entity, entity, other, '').selected).toBe(false);
    expect(focusableMarks(entity, other, entity, '').attributes.tabIndex).toBe(-1);
    expect(focusableMarks(entity, other, entity, '').selected).toBe(true);
  });

  it('puts the canvas’s prefix before the id and the layer’s suffix after it', () => {
    expect(focusableMarks(entity, null, null, '', 'branch-').attributes.id).toBe(
      'branch-jm-stage-s1',
    );
    expect(focusableMarks(entity, null, null, '-out', 'official-').attributes.id).toBe(
      'official-jm-stage-s1-out',
    );
  });
});

describe('classNames', () => {
  it('joins the names and skips the false and empty ones', () => {
    expect(classNames('a', false, 'b', undefined, '', 'c')).toBe('a b c');
    expect(classNames(false)).toBe('');
  });
});

describe('staticMarks', () => {
  it('keeps an item’s id and kind, with no tabindex, and never selects it', () => {
    const entity: LayoutEntity = { kind: 'stage', stageId: firstStageId };

    expect(staticMarks(entity, '-out', 'left-')).toStrictEqual({
      attributes: { id: `left-jm-stage-${firstStageId}-out`, 'data-entity': 'stage' },
      selected: false,
    });
    expect(staticMarks(entity, '').attributes).not.toHaveProperty('tabIndex');
    expect(staticMarks(entity, '').attributes).not.toHaveProperty('aria-current');
  });
});
