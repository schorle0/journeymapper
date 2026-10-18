import type { Element, Id, JourneySnapshot, Lane, LayoutEntity, Stage } from '@journeymapper/model';

// Selection moves for the arrow keys (docs/APP-CONTRACT.md 8.2). Pure: they read the snapshot
// and say where the selection goes next, and the caller decides what to do with the answer.
//
// A move answers `null` when the selection stays where it is, which is also the answer when
// there is nothing at all to select. Anything else is an entity that exists in the snapshot.

/** An arrow key's direction. */
export type Direction = 'up' | 'down' | 'left' | 'right';

// --- Shared grid helpers -----------------------------------------------------------------------
// The model keeps these in a file its public API doesn't export, so the editing modules share
// these small copies.

/** The stages in journey order. */
export function orderedStages(snapshot: JourneySnapshot): Stage[] {
  return snapshot.journey.stageIds.flatMap((id) => {
    const stage = snapshot.stages[id];
    return stage === undefined ? [] : [stage];
  });
}

/** The lanes in journey order. */
export function orderedLanes(snapshot: JourneySnapshot): Lane[] {
  return snapshot.journey.laneIds.flatMap((id) => {
    const lane = snapshot.lanes[id];
    return lane === undefined ? [] : [lane];
  });
}

/** The elements of one cell (one stage by one lane), in slot order. */
export function cellElements(snapshot: JourneySnapshot, stageId: Id, laneId: Id): Element[] {
  return Object.values(snapshot.elements)
    .filter((element) => element.stageId === stageId && element.laneId === laneId)
    .sort((a, b) => a.slot - b.slot);
}

// --- Selection moves (8.2) ---------------------------------------------------------------------

/** Where a selection sits in the grid, by index in journey order. */
type Place =
  | { kind: 'stage'; stage: number }
  | { kind: 'lane'; lane: number }
  // `item` is the place among the cell's items. A non-empty cell has no item of its own, so a
  // selected cell that holds cards sits just before its first item, at -1.
  | { kind: 'item'; stage: number; lane: number; item: number };

/** The grid pieces a move reads, found once per move. */
interface Grid {
  snapshot: JourneySnapshot;
  stages: Stage[];
  lanes: Lane[];
}

function stageHeader(grid: Grid, index: number): LayoutEntity | null {
  const stage = grid.stages[index];
  return stage === undefined ? null : { kind: 'stage', stageId: stage.id };
}

function laneHeader(grid: Grid, index: number): LayoutEntity | null {
  const lane = grid.lanes[index];
  return lane === undefined ? null : { kind: 'lane', laneId: lane.id };
}

/**
 * A cell's items: its elements in slot order, or the cell itself when it is empty. A cell that
 * isn't in the grid has none.
 */
function itemsOf(grid: Grid, stageIndex: number, laneIndex: number): LayoutEntity[] {
  const stage = grid.stages[stageIndex];
  const lane = grid.lanes[laneIndex];
  if (stage === undefined || lane === undefined) {
    return [];
  }
  const elements = cellElements(grid.snapshot, stage.id, lane.id);
  if (elements.length === 0) {
    return [{ kind: 'cell', stageId: stage.id, laneId: lane.id }];
  }
  return elements.map((element) => ({ kind: 'element', elementId: element.id }));
}

/** Finds the selection in the grid, or `null` when it isn't there (not selected, or gone). */
function locate(grid: Grid, selection: LayoutEntity | null): Place | null {
  if (selection === null) {
    return null;
  }
  switch (selection.kind) {
    case 'stage': {
      const stage = grid.stages.findIndex((candidate) => candidate.id === selection.stageId);
      return stage < 0 ? null : { kind: 'stage', stage };
    }
    case 'lane': {
      const lane = grid.lanes.findIndex((candidate) => candidate.id === selection.laneId);
      return lane < 0 ? null : { kind: 'lane', lane };
    }
    case 'cell': {
      const stage = grid.stages.findIndex((candidate) => candidate.id === selection.stageId);
      const lane = grid.lanes.findIndex((candidate) => candidate.id === selection.laneId);
      if (stage < 0 || lane < 0) {
        return null;
      }
      const holdsCards =
        cellElements(grid.snapshot, selection.stageId, selection.laneId).length > 0;
      return { kind: 'item', stage, lane, item: holdsCards ? -1 : 0 };
    }
    case 'element': {
      const element = grid.snapshot.elements[selection.elementId];
      if (element === undefined) {
        return null;
      }
      const stage = grid.stages.findIndex((candidate) => candidate.id === element.stageId);
      const lane = grid.lanes.findIndex((candidate) => candidate.id === element.laneId);
      if (stage < 0 || lane < 0) {
        return null;
      }
      const item = cellElements(grid.snapshot, element.stageId, element.laneId).findIndex(
        (candidate) => candidate.id === element.id,
      );
      return item < 0 ? null : { kind: 'item', stage, lane, item };
    }
    // The service level's journeys and segments aren't in the grid.
    case 'journey':
    case 'segment':
      return null;
  }
}

function moveFromStage(grid: Grid, stage: number, direction: Direction): LayoutEntity | null {
  switch (direction) {
    case 'up':
      return null;
    case 'down':
      return itemsOf(grid, stage, 0)[0] ?? null;
    case 'left':
      return stageHeader(grid, stage - 1);
    case 'right':
      return stageHeader(grid, stage + 1);
  }
}

function moveFromLane(grid: Grid, lane: number, direction: Direction): LayoutEntity | null {
  switch (direction) {
    case 'up':
      return laneHeader(grid, lane - 1);
    case 'down':
      return laneHeader(grid, lane + 1);
    case 'left':
      return null;
    case 'right':
      return itemsOf(grid, 0, lane)[0] ?? null;
  }
}

function moveFromItem(
  grid: Grid,
  stage: number,
  lane: number,
  item: number,
  direction: Direction,
): LayoutEntity | null {
  const items = itemsOf(grid, stage, lane);
  // Moving sideways keeps the place in the cell, as far as the neighbour has items.
  const sideways = (neighbour: number): LayoutEntity | null => {
    const target = itemsOf(grid, neighbour, lane);
    return target[Math.min(Math.max(item, 0), target.length - 1)] ?? null;
  };
  switch (direction) {
    case 'up':
      if (item > 0) {
        return items[item - 1] ?? null;
      }
      return lane > 0 ? (itemsOf(grid, stage, lane - 1).at(-1) ?? null) : stageHeader(grid, stage);
    case 'down':
      if (item + 1 < items.length) {
        return items[item + 1] ?? null;
      }
      return itemsOf(grid, stage, lane + 1)[0] ?? null;
    case 'left':
      return stage > 0 ? sideways(stage - 1) : laneHeader(grid, lane);
    case 'right':
      return sideways(stage + 1);
  }
}

/**
 * Where an arrow key moves the selection (8.2), the same at levels 1 to 3. A cell's items are
 * its elements in slot order, or the cell itself when it is empty. Returns `null` when the
 * selection stays where it is, or when the journey has no stages and no lanes to select.
 *
 * With nothing selected, or a selection that is gone (or isn't on the grid at all, like a
 * journey), any arrow selects the first stage header, else the first lane header.
 */
export function moveSelection(
  snapshot: JourneySnapshot,
  selection: LayoutEntity | null,
  direction: Direction,
): LayoutEntity | null {
  const grid: Grid = { snapshot, stages: orderedStages(snapshot), lanes: orderedLanes(snapshot) };
  const place = locate(grid, selection);
  if (place === null) {
    return stageHeader(grid, 0) ?? laneHeader(grid, 0);
  }
  switch (place.kind) {
    case 'stage':
      return moveFromStage(grid, place.stage, direction);
    case 'lane':
      return moveFromLane(grid, place.lane, direction);
    case 'item':
      return moveFromItem(grid, place.stage, place.lane, place.item, direction);
  }
}

/**
 * Where an arrow key moves the selection at level 0, where the items are journey rows: up and
 * down go to the neighbouring row, left and right stay put (`null`). With nothing selected, or
 * a selection that isn't one of the rows, any arrow selects the first journey.
 */
export function moveJourneySelection(
  journeyIds: readonly Id[],
  selection: LayoutEntity | null,
  direction: Direction,
): LayoutEntity | null {
  const current =
    selection?.kind === 'journey' || selection?.kind === 'segment'
      ? journeyIds.indexOf(selection.journeyId)
      : -1;
  if (current < 0) {
    const first = journeyIds[0];
    return first === undefined ? null : { kind: 'journey', journeyId: first };
  }
  if (direction === 'left' || direction === 'right') {
    return null;
  }
  const next = journeyIds[direction === 'up' ? current - 1 : current + 1];
  return next === undefined ? null : { kind: 'journey', journeyId: next };
}
