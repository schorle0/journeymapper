import type { Id } from '../types.js';
import type {
  CardBox,
  CellBox,
  DetailLayout,
  DropTarget,
  GridLayout,
  LayoutEntity,
  Point,
  Rect,
  ServiceLayout,
} from './types.js';

// Hit testing, entity rects and dropping (docs/APP-CONTRACT.md section 4.7, and level 4 from
// docs/DEPTH-CONTRACT.md section 6.1). Points on an edge count as inside, so a point on a card's
// border hits the card. The zoom anchor rule (section 7.3) relies on these: whatever a point
// hits, the entity's rect contains that point.

// --- Rects -------------------------------------------------------------------------------------

/** Whether `inner` lies inside `outer`. Edges may touch. */
export function rectContains(outer: Rect, inner: Rect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

/** The smallest rect that holds both rects. */
export function unionRect(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  const right = Math.max(a.x + a.width, b.x + b.width);
  const bottom = Math.max(a.y + a.height, b.y + b.height);
  return { x, y, width: right - x, height: bottom - y };
}

/** Whether the point is inside the rect or on its edge. */
export function pointInRect(rect: Rect, point: Point): boolean {
  return (
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height
  );
}

function copyRect(rect: Rect): Rect {
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
}

// --- Grid --------------------------------------------------------------------------------------

/**
 * What a point in the grid's world coordinates is over: a card (which wins over its cell), else
 * a cell, else a stage header, else a lane header, else `null` (gutters, corners, outside).
 */
export function hitTestGrid(layout: GridLayout, point: Point): LayoutEntity | null {
  const card = layout.cards.find((box) => pointInRect(box.rect, point));
  if (card !== undefined) {
    return { kind: 'element', elementId: card.elementId };
  }
  const cell = layout.cells.find((box) => pointInRect(box.rect, point));
  if (cell !== undefined) {
    return { kind: 'cell', stageId: cell.stageId, laneId: cell.laneId };
  }
  const stage = layout.stages.find((column) => pointInRect(column.header, point));
  if (stage !== undefined) {
    return { kind: 'stage', stageId: stage.stageId };
  }
  const lane = layout.lanes.find((row) => pointInRect(row.header, point));
  if (lane !== undefined) {
    return { kind: 'lane', laneId: lane.laneId };
  }
  return null;
}

/**
 * The rect of an entity in the grid: an element's card, a cell, a stage's header and column, a
 * lane's header and row, or the bounds for the layout's own journey. `null` for anything not in
 * the layout, and for segments, which only the service layout has.
 */
export function gridEntityRect(layout: GridLayout, entity: LayoutEntity): Rect | null {
  switch (entity.kind) {
    case 'element': {
      const card = layout.cards.find((box) => box.elementId === entity.elementId);
      return card === undefined ? null : copyRect(card.rect);
    }
    case 'cell': {
      const cell = findCell(layout, entity.stageId, entity.laneId);
      return cell === undefined ? null : copyRect(cell.rect);
    }
    case 'stage': {
      const stage = layout.stages.find((column) => column.stageId === entity.stageId);
      return stage === undefined ? null : unionRect(stage.header, stage.column);
    }
    case 'lane': {
      const lane = layout.lanes.find((row) => row.laneId === entity.laneId);
      return lane === undefined ? null : unionRect(lane.header, lane.row);
    }
    case 'journey':
      return entity.journeyId === layout.journeyId ? copyRect(layout.bounds) : null;
    case 'segment':
      return null;
  }
}

// --- Service -----------------------------------------------------------------------------------

/** What a point in the service layout is over: a segment, else a journey's row, else `null`. */
export function hitTestService(layout: ServiceLayout, point: Point): LayoutEntity | null {
  for (const row of layout.rows) {
    const segment = row.segments.find((box) => pointInRect(box.rect, point));
    if (segment !== undefined) {
      return { kind: 'segment', journeyId: row.journeyId, stageId: segment.stageId };
    }
  }
  const row = layout.rows.find((box) => pointInRect(box.row, point));
  return row === undefined ? null : { kind: 'journey', journeyId: row.journeyId };
}

/** The rect of a journey's row or of a segment in the service layout; `null` for anything else. */
export function serviceEntityRect(layout: ServiceLayout, entity: LayoutEntity): Rect | null {
  switch (entity.kind) {
    case 'journey': {
      const row = layout.rows.find((box) => box.journeyId === entity.journeyId);
      return row === undefined ? null : copyRect(row.row);
    }
    case 'segment': {
      const row = layout.rows.find((box) => box.journeyId === entity.journeyId);
      const segment = row?.segments.find((box) => box.stageId === entity.stageId);
      return segment === undefined ? null : copyRect(segment.rect);
    }
    default:
      return null;
  }
}

// --- Detail (level 4) --------------------------------------------------------------------------

/**
 * What a point in a step's detail is over: the step's element anywhere inside the bounds, since
 * the whole frame stands for the step and nothing else there can be selected; else `null`.
 */
export function hitTestDetail(layout: DetailLayout, point: Point): LayoutEntity | null {
  return pointInRect(layout.bounds, point)
    ? { kind: 'element', elementId: layout.elementId }
    : null;
}

/** The rect of the detail's own element, its bounds; `null` for anything else. */
export function detailEntityRect(layout: DetailLayout, entity: LayoutEntity): Rect | null {
  return entity.kind === 'element' && entity.elementId === layout.elementId
    ? copyRect(layout.bounds)
    : null;
}

// --- Dropping ----------------------------------------------------------------------------------

function findCell(layout: GridLayout, stageId: Id, laneId: Id): CellBox | undefined {
  return layout.cells.find((cell) => cell.stageId === stageId && cell.laneId === laneId);
}

/** The cell's cards in slot order, leaving out the one being dragged. */
function cardsWithout(layout: GridLayout, cell: CellBox, elementId: Id): CardBox[] {
  return layout.cards.filter(
    (card) =>
      card.stageId === cell.stageId && card.laneId === cell.laneId && card.elementId !== elementId,
  );
}

/**
 * Where a dragged element would land if dropped at `point`: the cell containing the point (edges
 * inclusive), at the slot after every other card of that cell whose vertical centre is above
 * the point. The dragged card itself never counts, so the slot is always one `moveElement`
 * accepts. `null` when the point is in no cell.
 */
export function dropTarget(layout: GridLayout, point: Point, elementId: Id): DropTarget | null {
  const cell = layout.cells.find((box) => pointInRect(box.rect, point));
  if (cell === undefined) {
    return null;
  }
  const slot = cardsWithout(layout, cell, elementId).filter(
    (card) => card.rect.y + card.rect.height / 2 < point.y,
  ).length;
  return { stageId: cell.stageId, laneId: cell.laneId, slot };
}

/**
 * The horizontal line that shows where a dragged card would land: across the cell's card column,
 * halfway between the cards above and below the slot, `cellPadding / 2` inside the cell's top
 * edge for the first slot, or `cellPadding / 2` below the last card for the last slot, so the
 * line stays next to the cards in a cell shorter than its row. The dragged card is ignored. `null` when
 * the target's cell isn't in the layout or its slot isn't one the cell can take.
 */
export function dropIndicator(
  layout: GridLayout,
  target: DropTarget,
  elementId: Id,
): { x: number; y: number; width: number } | null {
  const cell = findCell(layout, target.stageId, target.laneId);
  if (cell === undefined) {
    return null;
  }
  const cards = cardsWithout(layout, cell, elementId);
  if (!Number.isInteger(target.slot) || target.slot < 0 || target.slot > cards.length) {
    return null;
  }
  const m = layout.metrics;
  const above = cards[target.slot - 1];
  const below = cards[target.slot];
  let y: number;
  if (above === undefined) {
    y = cell.rect.y + m.cellPadding / 2;
  } else if (below === undefined) {
    y = above.rect.y + above.rect.height + m.cellPadding / 2;
  } else {
    y = (above.rect.y + above.rect.height + below.rect.y) / 2;
  }
  return { x: cell.rect.x + m.cellPadding, y, width: m.columnWidth - 2 * m.cellPadding };
}
