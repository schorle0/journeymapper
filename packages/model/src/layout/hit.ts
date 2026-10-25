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

// Hit testing, entity rects and dropping (docs/APP-CONTRACT.md section 4.7, level 4 from
// docs/DEPTH-CONTRACT.md section 6.1, and M8's rows from docs/VISUAL-CONTRACT.md section 5.2).
// Points on an edge count as inside, so a point on a card's border hits the card. The zoom anchor
// rule (section 7.3) relies on these: whatever a point hits, the entity's rect contains that point.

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

/** Whether the point is in the feeling row or the touchpoint row, edges included. */
function inNewRow(layout: GridLayout, point: Point): boolean {
  return (
    (layout.feelingRow !== undefined && pointInRect(layout.feelingRow.rect, point)) ||
    (layout.touchpointRow !== undefined && pointInRect(layout.touchpointRow.rect, point))
  );
}

/**
 * What a point in the grid's world coordinates is over: a card (which wins over its cell), else
 * a cell, else a stage header, else a lane header, else `null` (gutters, corners, outside). The
 * feeling row and the touchpoint row hold no entity, so they are `null` too: their faces and
 * chips stand for a step's feeling and a touchpoint, which aren't layout entities, and the app
 * gives them targets of their own.
 */
export function hitTestGrid(layout: GridLayout, point: Point): LayoutEntity | null {
  if (inNewRow(layout, point)) {
    return null;
  }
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
 * The slot `moveElement` counts a card at once the dragged element leaves its cell: the card's
 * own slot, less one when the dragged card sits above it in the same cell. A card's slot is its
 * element's, which counts the steps a status filter hides, so a drop lands where it shows.
 */
function slotWithout(card: CardBox, dragged: CardBox | undefined): number {
  const above =
    dragged !== undefined &&
    dragged.stageId === card.stageId &&
    dragged.laneId === card.laneId &&
    dragged.slot < card.slot;
  return above ? card.slot - 1 : card.slot;
}

/**
 * Where a dragged element would land if dropped at `point`: the cell containing the point (edges
 * inclusive), after every other card of that cell whose vertical centre is above the point and
 * before the rest. With every step shown, that slot is the number of those cards. When a status
 * filter hides steps in the cell, the slot is right after the last card above (slot 0 when
 * there is none), unless the dragged card's own slot also falls between the cards around the
 * point, which it keeps. The dragged card itself never counts, so the slot is always one
 * `moveElement` accepts. The dragged element is one with a card in the layout, or none (a new
 * step). `null` when the point is in no cell.
 */
export function dropTarget(layout: GridLayout, point: Point, elementId: Id): DropTarget | null {
  const cell = layout.cells.find((box) => pointInRect(box.rect, point));
  if (cell === undefined) {
    return null;
  }
  const dragged = layout.cards.find((card) => card.elementId === elementId);
  const others = cardsWithout(layout, cell, elementId);
  const split = others.filter((card) => card.rect.y + card.rect.height / 2 < point.y).length;
  const last = others[split - 1];
  const next = others[split];
  // Between the card above and the card below, any slot shows the same; steps a filter hides may
  // sit there. The dragged card keeps its own slot when it is one of them, so a drop where it
  // was changes nothing; anything else goes right after the card above.
  const low = last === undefined ? 0 : slotWithout(last, dragged) + 1;
  const high = next === undefined ? Infinity : slotWithout(next, dragged);
  const own =
    dragged !== undefined && dragged.stageId === cell.stageId && dragged.laneId === cell.laneId
      ? dragged.slot
      : undefined;
  const slot = own !== undefined && own >= low && own <= high ? own : low;
  return { stageId: cell.stageId, laneId: cell.laneId, slot };
}

/**
 * The horizontal line that shows where a dragged card would land: across the cell's card column,
 * halfway between the cards above and below the slot, `cellPadding / 2` inside the cell's top
 * edge for the first slot, or `cellPadding / 2` below the last card for the last slot, so the
 * line stays next to the cards in a cell shorter than its row. The dragged card is ignored. The
 * cards above the slot are those `moveElement` would put before it, so with steps hidden the line
 * still shows where the step lands. `null` when the target's cell isn't in the layout or its slot
 * isn't one the cell can take: past the slot right after its last card and past the dragged
 * card's own slot.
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
  const dragged = layout.cards.find((card) => card.elementId === elementId);
  const cards = cardsWithout(layout, cell, elementId);
  const slots = cards.map((card) => slotWithout(card, dragged));
  const lastSlot = slots.at(-1);
  // The dragged card's own slot is always one the cell can take, past hidden steps or not.
  const own =
    dragged !== undefined && dragged.stageId === cell.stageId && dragged.laneId === cell.laneId
      ? dragged.slot
      : 0;
  const maxSlot = Math.max(lastSlot === undefined ? 0 : lastSlot + 1, own);
  if (!Number.isInteger(target.slot) || target.slot < 0 || target.slot > maxSlot) {
    return null;
  }
  const m = layout.metrics;
  const split = slots.filter((slot) => slot < target.slot).length;
  const above = cards[split - 1];
  const below = cards[split];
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
