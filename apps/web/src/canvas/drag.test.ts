import { dropIndicator, dropTarget, gridEntityRect } from '@journeymapper/model';
import type { GridLayout, Id, Rect } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { describe, expect, it } from 'vitest';

import { seedWorkspace } from '../test/seed-state';
import { initialView, levelLayout, screenToWorld, worldRectToScreen } from '../view';
import { dragFrame, dropCommand } from './drag';
import { centreOf } from './input';

// Dragging a card (contract 4.7 and 8.6), on the frailty demo at level 1.

const state = seedWorkspace();
const SERVICE = Object.keys(state.services)[0] ?? '';
const FRAILTY = seedId('journey.frailty');
const draft = state.journeys[FRAILTY]?.draft;
if (draft === undefined) throw new Error('Expected the seed to hold the frailty journey.');
const view = initialView(
  state,
  { level: 1, serviceId: SERVICE, journeyId: FRAILTY },
  { width: 1000, height: 800 },
);
const level = levelLayout(state, 1, view.focus);
if (level === null || level.level === 0 || level.level === 4)
  throw new Error('Expected a grid at level 1.');
const layout: GridLayout = level.layout;
const { camera } = view;

function idOf(title: string): Id {
  const found = Object.values(draft?.elements ?? {}).find((item) => item.title === title);
  if (found === undefined) throw new Error(`Expected the journey to hold ${title}.`);
  return found.id;
}
function stageId(name: string): Id {
  const found = Object.values(draft?.stages ?? {}).find((item) => item.name === name);
  if (found === undefined) throw new Error(`Expected the stage ${name}.`);
  return found.id;
}
function laneId(name: string): Id {
  const found = Object.values(draft?.lanes ?? {}).find((item) => item.name === name);
  if (found === undefined) throw new Error(`Expected the lane ${name}.`);
  return found.id;
}
function screenCentreOf(rect: Rect | null) {
  if (rect === null) throw new Error('Expected a rect.');
  return centreOf(worldRectToScreen(camera, rect));
}

const firstCall = idOf('Take the first call');
const emptyCell = {
  kind: 'cell',
  stageId: stageId('Stay well'),
  laneId: laneId('Support'),
} as const;

describe('dragFrame', () => {
  it('gives the cell and slot under the pointer and the line that shows it', () => {
    const point = screenCentreOf(gridEntityRect(layout, emptyCell));
    const frame = dragFrame(layout, camera, firstCall, point);
    const expected = dropTarget(layout, screenToWorld(camera, point), firstCall);
    expect(frame.target).toStrictEqual(expected);
    expect(frame.target).toStrictEqual({
      stageId: emptyCell.stageId,
      laneId: emptyCell.laneId,
      slot: 0,
    });
    expect(frame.indicator).toStrictEqual(
      expected === null ? null : dropIndicator(layout, expected, firstCall),
    );
  });

  it('gives nothing outside every cell', () => {
    // The stage header row is not a cell.
    const header = gridEntityRect(layout, { kind: 'stage', stageId: stageId('Stay well') });
    if (header === null) throw new Error('Expected the stage.');
    const point = centreOf(worldRectToScreen(camera, { ...header, height: 40 }));
    expect(dragFrame(layout, camera, firstCall, point)).toStrictEqual({
      target: null,
      indicator: null,
    });
  });
});

describe('dropCommand', () => {
  it('moves the element to the cell and slot under the pointer', () => {
    const point = screenCentreOf(gridEntityRect(layout, emptyCell));
    expect(dropCommand(draft, layout, camera, firstCall, point)).toStrictEqual({
      type: 'moveElement',
      elementId: firstCall,
      stageId: emptyCell.stageId,
      laneId: emptyCell.laneId,
      slot: 0,
    });
  });

  it('sends nothing for a drop where the element already is, or outside every cell', () => {
    const own = screenCentreOf(gridEntityRect(layout, { kind: 'element', elementId: firstCall }));
    expect(dropCommand(draft, layout, camera, firstCall, own)).toBeNull();
    expect(dropCommand(draft, layout, camera, firstCall, { x: 2, y: 2 })).toBeNull();
  });
});
