import { checkInvariants, dropTarget, layoutGrid, LEVEL_METRICS } from '@journeymapper/model';
import type { CellBox, DropTarget, GridLayout, Id, JourneySnapshot } from '@journeymapper/model';
import type { Page } from '@playwright/test';

import {
  boxDistance,
  boxInside,
  cameraFromRoot,
  pointInside,
  rectToScreen,
  screenToWorld,
  urlView,
  worldToScreen,
} from './app.js';
import type { Box, Point, ScreenCamera, UrlView } from './app.js';
import { expect } from './fixtures.js';
import type { TestServer } from './fixtures.js';

// The grid on screen against the layout the model computes from the server's draft (contract
// 4.3, 4.5, B23): the gate "no edit can place an element outside a cell", end to end.

/** The DOM id of a cell (contract 6.3). */
export function cellDomId(cell: { stageId: Id; laneId: Id }): string {
  return `jm-cell-${cell.stageId}-${cell.laneId}`;
}

/** The DOM id of an element's card (contract 6.3). */
export function cardDomId(elementId: Id): string {
  return `jm-element-${elementId}`;
}

/**
 * The grid layout the app shows for a view, made the way the app makes it (contract 7.1): the
 * whole journey at level 1, the focus stage at level 2, and the focus stage with the focus
 * element expanded at level 3.
 */
export function gridLayoutFor(draft: JourneySnapshot, view: UrlView): GridLayout {
  if (view.level === 1) {
    return layoutGrid(draft, { metrics: LEVEL_METRICS[1] });
  }
  if (view.level === 0 || view.stageId === null) {
    throw new Error(`Level ${view.level} without a stage has no grid.`);
  }
  if (view.level === 2) {
    return layoutGrid(draft, { metrics: LEVEL_METRICS[2], stageIds: [view.stageId] });
  }
  if (view.elementId === null) {
    throw new Error('Level 3 without an element has no grid.');
  }
  return layoutGrid(draft, {
    metrics: LEVEL_METRICS[3],
    stageIds: [view.stageId],
    expandedElementId: view.elementId,
  });
}

/** What the current level layer shows, read in one frame. */
interface GridMeasure {
  level: number;
  /** How many fading layers are in the DOM. */
  leaving: number;
  root: Box;
  canvas: Box;
  cells: { id: string; box: Box }[];
  cards: { id: string; cellId: string | null; box: Box }[];
}

async function measureGrid(page: Page): Promise<GridMeasure> {
  return page.evaluate(() => {
    const read = (node: Element) => {
      const rect = node.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    };
    const layer = document.querySelector('.jm-canvas__layer--current');
    const root = layer?.querySelector('.jm-level');
    const canvas = document.querySelector('.jm-canvas');
    if (layer === null || root === null || root === undefined || canvas === null) {
      throw new Error('The canvas shows no level.');
    }
    return {
      level: Number(layer.getAttribute('data-level')),
      leaving: document.querySelectorAll('.jm-canvas__layer--leaving').length,
      root: read(root),
      canvas: read(canvas),
      cells: Array.from(layer.querySelectorAll('[data-entity="cell"]'), (node) => ({
        id: node.id,
        box: read(node),
      })),
      cards: Array.from(layer.querySelectorAll('[data-entity="element"]'), (node) => ({
        id: node.id,
        cellId: node.closest('[data-entity="cell"]')?.id ?? null,
        box: read(node),
      })),
    };
  });
}

/** A grid on screen that matched the server's draft. */
export interface GridCheck {
  seq: number;
  view: UrlView;
  draft: JourneySnapshot;
  layout: GridLayout;
  camera: ScreenCamera;
  canvas: Box;
  /** The largest difference between a DOM box and its layout rect on screen, in pixels. */
  worstError: number;
}

/**
 * Checks the grid on screen against the server, for the level and focus in the URL: the
 * server's draft passes `checkInvariants`; the DOM shows exactly the layout's cells and cards;
 * every cell's and card's DOM box matches its layout rect within 1 px (mapped to the screen
 * with the camera the level's root shows); and every card sits in the DOM cell of its stage and
 * lane, inside that cell's box. Retries until the page has caught up with the server.
 */
export async function expectGridMatchesServer(page: Page, server: TestServer): Promise<GridCheck> {
  let checked: GridCheck | undefined;
  await expect(async () => {
    const { seq, state } = await server.state();
    const view = urlView(page);
    const draft = view.journeyId === null ? undefined : state.journeys[view.journeyId]?.draft;
    if (draft === undefined) {
      throw new Error(`The URL names no journey on the server: ${page.url()}`);
    }
    expect(checkInvariants(draft), 'the server draft passes checkInvariants').toEqual([]);

    const layout = gridLayoutFor(draft, view);
    const measure = await measureGrid(page);
    expect(measure.leaving, 'one level layer in the DOM').toBe(0);
    expect(measure.level, 'the layer shows the URL level').toBe(view.level);
    const camera = cameraFromRoot(measure.root, layout.bounds);

    expect(measure.cells.map((cell) => cell.id).toSorted()).toEqual(
      layout.cells.map(cellDomId).toSorted(),
    );
    expect(measure.cards.map((card) => card.id).toSorted()).toEqual(
      layout.cards.map((card) => cardDomId(card.elementId)).toSorted(),
    );

    let worstError = 0;
    const cellBoxes = new Map(measure.cells.map((cell) => [cell.id, cell.box]));
    for (const cell of layout.cells) {
      const box = cellBoxes.get(cellDomId(cell));
      if (box === undefined) {
        throw new Error(`The cell ${cellDomId(cell)} isn't on the page.`);
      }
      const error = boxDistance(box, rectToScreen(camera, cell.rect));
      worstError = Math.max(worstError, error);
      expect(error, `${cellDomId(cell)} matches the layout`).toBeLessThanOrEqual(1);
    }
    const cardBoxes = new Map(measure.cards.map((card) => [card.id, card]));
    for (const card of layout.cards) {
      const id = cardDomId(card.elementId);
      const dom = cardBoxes.get(id);
      if (dom === undefined) {
        throw new Error(`The card ${id} isn't on the page.`);
      }
      expect(dom.cellId, `${id} is in its stage and lane's cell`).toBe(cellDomId(card));
      const error = boxDistance(dom.box, rectToScreen(camera, card.rect));
      worstError = Math.max(worstError, error);
      expect(error, `${id} matches the layout`).toBeLessThanOrEqual(1);
      const cellBox = cellBoxes.get(cellDomId(card));
      expect(
        cellBox !== undefined && boxInside(cellBox, dom.box),
        `${id} lies inside its cell's box`,
      ).toBe(true);
    }
    checked = { seq, view, draft, layout, camera, canvas: measure.canvas, worstError };
  }).toPass({ timeout: 5000, intervals: [50, 100, 250] });
  if (checked === undefined) {
    throw new Error('The grid check passed without a result.');
  }
  return checked;
}

// --- Dragging ----------------------------------------------------------------------------------

/** A drag planned in whole screen pixels, and where the model says the card lands. */
export interface PlannedDrop {
  from: Point;
  to: Point;
  /** `dropTarget` at the release point: `null` outside every cell. */
  target: DropTarget | null;
  /** Whether that target moves the card (it is not `null` and not where the card already is). */
  moves: boolean;
}

function sameTarget(a: DropTarget | null, b: DropTarget | null): boolean {
  return (
    a === b ||
    (a !== null &&
      b !== null &&
      a.stageId === b.stageId &&
      a.laneId === b.laneId &&
      a.slot === b.slot)
  );
}

function rounded(point: Point): Point {
  return { x: Math.round(point.x), y: Math.round(point.y) };
}

/**
 * Plans dragging a card to a world point of the checked layout. The press is on the card's centre
 * and the release on the whole pixel nearest the point, both inside the canvas. A release pixel
 * whose neighbours (0.6 px either way) would drop somewhere else is nudged a few pixels up or down
 * until they agree, so float noise in the app can't land the card anywhere but `target`.
 */
export function planDrop(check: GridCheck, elementId: Id, world: Point): PlannedDrop {
  const card = check.layout.cards.find((box) => box.elementId === elementId);
  const element = check.draft.elements[elementId];
  if (card === undefined || element === undefined) {
    throw new Error(`The element ${elementId} has no card on this level.`);
  }
  const from = rounded(
    worldToScreen(check.camera, {
      x: card.rect.x + card.rect.width / 2,
      y: card.rect.y + card.rect.height / 2,
    }),
  );
  if (!pointInside(check.canvas, from, 2)) {
    throw new Error(`The card ${elementId} is off screen, so it can't be pressed.`);
  }
  const at = (point: Point) =>
    dropTarget(check.layout, screenToWorld(check.camera, point), elementId);
  for (const nudge of [0, 2, -2, 4, -4, 6, -6]) {
    const base = worldToScreen(check.camera, world);
    const to = rounded({ x: base.x, y: base.y + nudge });
    const target = at(to);
    const steady = [
      [0.6, 0],
      [-0.6, 0],
      [0, 0.6],
      [0, -0.6],
    ].every(([dx = 0, dy = 0]) => sameTarget(at({ x: to.x + dx, y: to.y + dy }), target));
    if (!steady) {
      continue;
    }
    if (!pointInside(check.canvas, to, 2)) {
      throw new Error(`The release point (${to.x}, ${to.y}) is outside the canvas.`);
    }
    const moves =
      target !== null &&
      !(
        target.stageId === element.stageId &&
        target.laneId === element.laneId &&
        target.slot === element.slot
      );
    return { from, to, target, moves };
  }
  throw new Error(`No release pixel near (${world.x}, ${world.y}) has one clear outcome.`);
}

/**
 * Drags with the real mouse: press, move past the 4 px drag threshold, move on to the target in
 * small steps, release.
 */
export async function dragWithMouse(page: Page, from: Point, to: Point): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 12, from.y + 9, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
}

// --- World points of a layout ------------------------------------------------------------------

function cellOf(layout: GridLayout, stageId: Id, laneId: Id): CellBox {
  const cell = layout.cells.find((box) => box.stageId === stageId && box.laneId === laneId);
  if (cell === undefined) {
    throw new Error(`The layout has no cell for stage ${stageId} and lane ${laneId}.`);
  }
  return cell;
}

/** Points inside a cell: in its top padding, below its middle, and in its bottom padding. */
export function cellPoint(
  layout: GridLayout,
  stageId: Id,
  laneId: Id,
  where: 'top' | 'middle' | 'bottom',
): Point {
  const { rect } = cellOf(layout, stageId, laneId);
  const pad = layout.metrics.cellPadding / 2;
  const x = rect.x + rect.width * 0.6;
  switch (where) {
    case 'top':
      return { x, y: rect.y + pad };
    case 'middle':
      // A little below the centre, which in a cell of one card is exactly that card's centre.
      return { x, y: rect.y + rect.height / 2 + layout.metrics.cardGap };
    case 'bottom':
      return { x, y: rect.y + rect.height - pad };
  }
}

/** The centre of a stage's header. */
export function stageHeaderPoint(layout: GridLayout, stageId: Id): Point {
  const stage = layout.stages.find((column) => column.stageId === stageId);
  if (stage === undefined) {
    throw new Error(`The layout has no stage ${stageId}.`);
  }
  return {
    x: stage.header.x + stage.header.width / 2,
    y: stage.header.y + stage.header.height / 2,
  };
}

/** The centre of a lane's header. */
export function laneHeaderPoint(layout: GridLayout, laneId: Id): Point {
  const lane = layout.lanes.find((row) => row.laneId === laneId);
  if (lane === undefined) {
    throw new Error(`The layout has no lane ${laneId}.`);
  }
  return { x: lane.header.x + lane.header.width / 2, y: lane.header.y + lane.header.height / 2 };
}

/** The middle of vertical gutter `index`, level with the middle of lane row `laneIndex`. */
export function verticalGutterPoint(layout: GridLayout, index: number, laneIndex: number): Point {
  const gutter = layout.verticalGutters[index];
  const lane = layout.lanes[laneIndex];
  if (gutter === undefined || lane === undefined) {
    throw new Error(`The layout has no vertical gutter ${index} or lane ${laneIndex}.`);
  }
  return { x: gutter.start + gutter.size / 2, y: lane.row.y + lane.row.height / 2 };
}

/** The middle of horizontal gutter `index`, level with the middle of stage column `stageIndex`. */
export function horizontalGutterPoint(
  layout: GridLayout,
  index: number,
  stageIndex: number,
): Point {
  const gutter = layout.horizontalGutters[index];
  const stage = layout.stages[stageIndex];
  if (gutter === undefined || stage === undefined) {
    throw new Error(`The layout has no horizontal gutter ${index} or stage ${stageIndex}.`);
  }
  return { x: stage.column.x + stage.column.width / 2, y: gutter.start + gutter.size / 2 };
}

/** The top left corner, above the lane headers and left of the stage headers. */
export function cornerPoint(layout: GridLayout): Point {
  return { x: layout.metrics.laneHeaderWidth / 2, y: layout.metrics.stageHeaderHeight / 2 };
}

/** A point `distance` world pixels outside the grid's bounds on one side, level with its middle. */
export function outsidePoint(
  layout: GridLayout,
  side: 'left' | 'right' | 'above' | 'below',
  distance: number,
): Point {
  const { width, height } = layout.bounds;
  switch (side) {
    case 'left':
      return { x: -distance, y: height / 2 };
    case 'right':
      return { x: width + distance, y: height / 2 };
    case 'above':
      return { x: width / 2, y: -distance };
    case 'below':
      return { x: width / 2, y: height + distance };
  }
}

/** The centre of an element's own card. */
export function cardPoint(layout: GridLayout, elementId: Id): Point {
  const card = layout.cards.find((box) => box.elementId === elementId);
  if (card === undefined) {
    throw new Error(`The layout has no card for ${elementId}.`);
  }
  return { x: card.rect.x + card.rect.width / 2, y: card.rect.y + card.rect.height / 2 };
}

// --- Alt + arrow moves -------------------------------------------------------------------------

export type Direction = 'up' | 'down' | 'left' | 'right';

/** Where an element sits: its cell and slot. */
export interface Place {
  stageId: Id;
  laneId: Id;
  slot: number;
}

function countIn(draft: JourneySnapshot, stageId: Id, laneId: Id): number {
  return Object.values(draft.elements).filter(
    (element) => element.stageId === stageId && element.laneId === laneId,
  ).length;
}

/**
 * Where Alt + an arrow should take an element (contract 8.3), worked out from the draft: up and
 * down move a slot, and from the first or last slot to the end of the cell above or the start of
 * the cell below; left and right move to the neighbouring stage at `min(slot, count)`. `null` at
 * the grid's edge, where nothing may be sent.
 */
export function expectedAltMove(
  draft: JourneySnapshot,
  elementId: Id,
  direction: Direction,
): Place | null {
  const element = draft.elements[elementId];
  if (element === undefined) {
    throw new Error(`The draft has no element ${elementId}.`);
  }
  const { stageIds, laneIds } = draft.journey;
  const stageIndex = stageIds.indexOf(element.stageId);
  const laneIndex = laneIds.indexOf(element.laneId);
  const count = countIn(draft, element.stageId, element.laneId);
  switch (direction) {
    case 'up': {
      if (element.slot > 0) {
        return { stageId: element.stageId, laneId: element.laneId, slot: element.slot - 1 };
      }
      const laneId = laneIds[laneIndex - 1];
      return laneId === undefined
        ? null
        : { stageId: element.stageId, laneId, slot: countIn(draft, element.stageId, laneId) };
    }
    case 'down': {
      if (element.slot < count - 1) {
        return { stageId: element.stageId, laneId: element.laneId, slot: element.slot + 1 };
      }
      const laneId = laneIds[laneIndex + 1];
      return laneId === undefined ? null : { stageId: element.stageId, laneId, slot: 0 };
    }
    case 'left':
    case 'right': {
      const stageId = stageIds[stageIndex + (direction === 'left' ? -1 : 1)];
      return stageId === undefined
        ? null
        : {
            stageId,
            laneId: element.laneId,
            slot: Math.min(element.slot, countIn(draft, stageId, element.laneId)),
          };
    }
  }
}

/** An element's place in a draft. */
export function placeOf(draft: JourneySnapshot, elementId: Id): Place {
  const element = draft.elements[elementId];
  if (element === undefined) {
    throw new Error(`The draft has no element ${elementId}.`);
  }
  return { stageId: element.stageId, laneId: element.laneId, slot: element.slot };
}
