import { gridEntityRect, serviceEntityRect } from '@journeymapper/model';
import type { GridLayout, LayoutEntity, Rect, ServiceLayout } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { describe, expect, it } from 'vitest';

import { seedWorkspace } from '../test/seed-state';
import { initialView, levelLayout, worldRectToScreen } from '../view';
import type { Camera, ViewState } from '../view';
import {
  entityRect,
  hitAt,
  hoveredBox,
  keyZoomPoint,
  revealHovered,
  revealSelection,
  selectionScreenRect,
} from './geometry';
import { centreOf } from './input';

// Where things are on screen (contract 8.1 and 8.6), on the frailty demo.

const state = seedWorkspace();
const SERVICE = Object.keys(state.services)[0] ?? '';
const FRAILTY = seedId('journey.frailty');
const draft = state.journeys[FRAILTY]?.draft;
if (draft === undefined) throw new Error('Expected the seed to hold the frailty journey.');
const VIEWPORT = { width: 1000, height: 800 };

function elementTitled(title: string): LayoutEntity {
  const found = Object.values(draft?.elements ?? {}).find((item) => item.title === title);
  if (found === undefined) throw new Error(`Expected the journey to hold ${title}.`);
  return { kind: 'element', elementId: found.id };
}

function level1(): { view: ViewState; layout: GridLayout } {
  const view = initialView(state, { level: 1, serviceId: SERVICE, journeyId: FRAILTY }, VIEWPORT);
  const layout = levelLayout(state, 1, view.focus);
  if (layout === null || layout.level === 0 || layout.level === 4)
    throw new Error('Expected a grid at level 1.');
  return { view, layout: layout.layout };
}

function level0(): { view: ViewState; layout: ServiceLayout } {
  const view = initialView(state, { level: 0, serviceId: SERVICE }, VIEWPORT);
  const layout = levelLayout(state, 0, view.focus);
  if (layout?.level !== 0) throw new Error('Expected the service at level 0.');
  return { view, layout: layout.layout };
}

function screenCentre(camera: Camera, rect: Rect | null) {
  if (rect === null) throw new Error('Expected a rect.');
  return centreOf(worldRectToScreen(camera, rect));
}

describe('hitAt and entityRect', () => {
  it('hit test a grid level through the camera', () => {
    const { view } = level1();
    const layout = levelLayout(state, 1, view.focus);
    if (layout === null || layout.level === 0 || layout.level === 4)
      throw new Error('Expected a grid.');
    const card = elementTitled('Take the first call');
    const rect = gridEntityRect(layout.layout, card);
    expect(hitAt(layout, view.camera, screenCentre(view.camera, rect))).toStrictEqual(card);
    expect(entityRect(layout, card)).toStrictEqual(rect);
    // The page corner, left of the grid, is over nothing.
    expect(hitAt(layout, view.camera, { x: 1, y: 1 })).toBeNull();
  });

  it('hit test the service level through the camera', () => {
    const { view } = level0();
    const layout = levelLayout(state, 0, view.focus);
    if (layout?.level !== 0) throw new Error('Expected the service.');
    const stage = Object.values(draft.stages).find((item) => item.name === 'Access care');
    if (stage === undefined) throw new Error('Expected the stage Access care.');
    const segment: LayoutEntity = { kind: 'segment', journeyId: FRAILTY, stageId: stage.id };
    const rect = serviceEntityRect(layout.layout, segment);
    expect(hitAt(layout, view.camera, screenCentre(view.camera, rect))).toStrictEqual(segment);
    expect(entityRect(layout, { kind: 'journey', journeyId: FRAILTY })).not.toBeNull();
  });
});

describe('selectionScreenRect', () => {
  it('is the selection on screen, or null without one', () => {
    const { view, layout } = level1();
    const card = elementTitled('Take the first call');
    const rect = gridEntityRect(layout, card);
    if (rect === null) throw new Error('Expected the card.');
    expect(selectionScreenRect({ ...view, selection: card }, state)).toStrictEqual(
      worldRectToScreen(view.camera, rect),
    );
    expect(selectionScreenRect({ ...view, selection: null }, state)).toBeNull();
  });
});

describe('revealSelection', () => {
  it('leaves a selection that is inside the margin alone', () => {
    const { view } = level1();
    const selected = { ...view, selection: elementTitled('Take the first call') };
    expect(revealSelection(selected, state)).toBe(selected);
  });

  it('pans the least that brings the selection back with 24px to spare', () => {
    const { view, layout } = level1();
    const card = elementTitled('Settle back at home');
    const rect = gridEntityRect(layout, card);
    if (rect === null) throw new Error('Expected the card.');
    // Put the camera so the card's right edge is 300px past the viewport's right edge.
    const screen = worldRectToScreen(view.camera, rect);
    const shifted: ViewState = {
      ...view,
      selection: card,
      camera: { ...view.camera, x: view.camera.x + (VIEWPORT.width + 300 - screen.x) },
    };
    const revealed = revealSelection(shifted, state);
    const after = worldRectToScreen(revealed.camera, rect);
    expect(after.x + after.width).toBeCloseTo(VIEWPORT.width - 24, 6);
    expect(revealed.camera.y).toBe(shifted.camera.y);
    expect(revealed.camera.scale).toBe(shifted.camera.scale);
  });

  it('leaves a view with no selection, or no viewport yet, alone', () => {
    const { view } = level1();
    const none = { ...view, selection: null };
    expect(revealSelection(none, state)).toBe(none);
    const unmeasured: ViewState = {
      ...view,
      selection: elementTitled('Take the first call'),
      camera: { ...view.camera, x: -5000 },
      viewport: { width: 0, height: 0 },
    };
    expect(revealSelection(unmeasured, state)).toBe(unmeasured);
  });
});

describe('keyZoomPoint', () => {
  it('is the selection centre when that is on screen', () => {
    const { view, layout } = level1();
    const card = elementTitled('Take the first call');
    expect(keyZoomPoint({ ...view, selection: card }, state)).toStrictEqual(
      screenCentre(view.camera, gridEntityRect(layout, card)),
    );
  });

  it('is the viewport centre with no selection, or one off screen', () => {
    const { view } = level1();
    expect(keyZoomPoint({ ...view, selection: null }, state)).toStrictEqual({ x: 500, y: 400 });
    const away: ViewState = {
      ...view,
      selection: elementTitled('Take the first call'),
      camera: { ...view.camera, x: -5000 },
    };
    expect(keyZoomPoint(away, state)).toStrictEqual({ x: 500, y: 400 });
  });
});

describe('hoveredBox', () => {
  const stageNamed = (name: string) => {
    const found = Object.values(draft.stages).find((item) => item.name === name);
    if (found === undefined) throw new Error(`Expected the stage ${name}.`);
    return found;
  };
  const laneNamed = (name: string) => {
    const found = Object.values(draft.lanes).find((item) => item.name === name);
    if (found === undefined) throw new Error(`Expected the lane ${name}.`);
    return found;
  };
  const idOf = (entity: LayoutEntity): string =>
    entity.kind === 'element' ? entity.elementId : '';

  it('takes a card first, then a stage header, then a lane header', () => {
    const { layout } = level1();
    const card = elementTitled('Decide how urgent it is');
    const stage = stageNamed('Return home');
    const lane = laneNamed('Support');
    const stageHeader = layout.stages.find((column) => column.stageId === stage.id)?.header;
    const laneHeader = layout.lanes.find((row) => row.laneId === lane.id)?.header;

    expect(hoveredBox(layout, new Set([lane.id, stage.id, idOf(card)]))).toStrictEqual(
      gridEntityRect(layout, card),
    );
    expect(hoveredBox(layout, new Set([lane.id, stage.id]))).toStrictEqual(stageHeader);
    expect(hoveredBox(layout, new Set([lane.id]))).toStrictEqual(laneHeader);
  });

  it('skips what the level does not draw, and gives null for nothing drawn', () => {
    const view = initialView(
      state,
      { level: 2, serviceId: SERVICE, journeyId: FRAILTY, stageId: stageNamed('Access care').id },
      VIEWPORT,
    );
    const layout = levelLayout(state, 2, view.focus);
    if (layout === null || layout.level === 0 || layout.level === 4)
      throw new Error('Expected a grid at level 2.');
    // Level 2 draws Access care only: a card and a stage elsewhere have no box there.
    const elsewhere = elementTitled('Keep up daily routines');
    const lane = laneNamed('Person');
    expect(
      hoveredBox(layout.layout, new Set([idOf(elsewhere), stageNamed('Stay well').id, lane.id])),
    ).toStrictEqual(layout.layout.lanes.find((row) => row.laneId === lane.id)?.header);
    expect(hoveredBox(layout.layout, new Set([idOf(elsewhere), 'nothing']))).toBeNull();
    expect(hoveredBox(layout.layout, new Set())).toBeNull();
  });
});

describe('revealHovered', () => {
  const card = elementTitled('Settle back at home');
  const hovered = new Set([card.kind === 'element' ? card.elementId : '']);

  it('leaves a hovered card that is wholly on screen alone', () => {
    const { view } = level1();
    expect(revealHovered(view, state, hovered)).toBe(view);
  });

  it('pans the least that brings an off-screen card in with 24px to spare, and only pans', () => {
    const { view, layout } = level1();
    const rect = gridEntityRect(layout, card);
    if (rect === null) throw new Error('Expected the card.');
    const screen = worldRectToScreen(view.camera, rect);
    // The card's right edge 300px past the viewport's right edge.
    const shifted: ViewState = {
      ...view,
      camera: { ...view.camera, x: view.camera.x + (VIEWPORT.width + 300 - screen.x) },
    };
    const revealed = revealHovered(shifted, state, hovered);
    const after = worldRectToScreen(revealed.camera, rect);
    expect(after.x + after.width).toBeCloseTo(VIEWPORT.width - 24, 6);
    expect(revealed.camera.y).toBe(shifted.camera.y);
    expect(revealed.camera.scale).toBe(shifted.camera.scale);
    expect(revealed.level).toBe(shifted.level);
    expect(revealed.focus).toBe(shifted.focus);
    expect(revealed.selection).toBe(shifted.selection);
    expect(revealed.transition).toBe(shifted.transition);
  });

  it('pans for a card only partly off screen', () => {
    const { view, layout } = level1();
    const rect = gridEntityRect(layout, card);
    if (rect === null) throw new Error('Expected the card.');
    const screen = worldRectToScreen(view.camera, rect);
    // 10px of the card past the left edge.
    const shifted: ViewState = {
      ...view,
      camera: { ...view.camera, x: view.camera.x - screen.x - 10 },
    };
    const revealed = revealHovered(shifted, state, hovered);
    expect(worldRectToScreen(revealed.camera, rect).x).toBeCloseTo(24, 6);
  });

  it('does nothing at level 0, with nothing hovered, or before the viewport is measured', () => {
    const { view: service } = level0();
    const away: ViewState = { ...service, camera: { ...service.camera, x: -5000 } };
    expect(revealHovered(away, state, new Set([FRAILTY]))).toBe(away);

    const { view } = level1();
    const off: ViewState = { ...view, camera: { ...view.camera, x: -5000 } };
    expect(revealHovered(off, state, new Set())).toBe(off);
    expect(revealHovered(off, state, new Set(['nothing']))).toBe(off);
    const unmeasured: ViewState = { ...off, viewport: { width: 0, height: 0 } };
    expect(revealHovered(unmeasured, state, hovered)).toBe(unmeasured);
  });
});
