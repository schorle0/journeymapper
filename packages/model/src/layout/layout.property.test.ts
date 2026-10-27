import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { apply } from '../apply/index.js';
import { cellElementIds, orderedTouchpoints, sortById } from '../snapshot.js';
import {
  arbIntents,
  childJourneyPoolId,
  deepFreeze,
  emptyJourneySnapshot,
  fixedActor,
  fixtureId,
  richJourneySnapshot,
  runIntents,
  smallJourneySnapshot,
  visualJourneySnapshot,
} from '../testing/index.js';
import type { Intent, IntentType } from '../testing/index.js';
import type {
  Element,
  Id,
  Journey,
  JourneySnapshot,
  LaneKind,
  Link,
  StepStatus,
} from '../types.js';
import { layoutDetail } from './detail.js';
import { layoutGrid } from './grid.js';
import {
  detailEntityRect,
  dropIndicator,
  dropTarget,
  gridEntityRect,
  hitTestDetail,
  hitTestGrid,
  hitTestService,
  pointInRect,
  rectContains,
  serviceEntityRect,
} from './hit.js';
import { LEVEL_METRICS } from './metrics.js';
import { routeConnectors } from './route.js';
import { layoutService } from './service.js';
import type {
  CardBox,
  Connector,
  DetailLayout,
  GridLayout,
  GridLayoutOptions,
  Point,
  Rect,
  ServiceLayout,
} from './types.js';

// Property tests for the layout (docs/APP-CONTRACT.md sections 4.3, 4.4, 4.6 and 4.7, and M8's
// additions from docs/VISUAL-CONTRACT.md section 5.2). Each run builds a random valid snapshot
// by folding random intents through `apply` from the empty, small, rich or visual journey, with
// pictures, feelings, statuses and touchpoints among them, then lays it out at levels 1, 2 and 3,
// each with its own random stage filter, expanded element and status filter. Snapshots come
// deep-frozen from `runIntents` and the options are frozen, so a layout function that changed its
// input would throw. Level 4 (docs/DEPTH-CONTRACT.md section 2.2) lays out every element's
// detail of snapshots that also gain and lose detail pages and child journeys.

const RUNS = 200;
/**
 * The fewest times a case must come up over `RUNS` runs for the run to count it as covered: one
 * run in four. The runs are unseeded, so the counts are chance, and the generators lean towards
 * the cases (`arbSnapshot`, `arbViewPick`) to keep this floor far below them. Measured over 105
 * repeats of each property under fresh seeds, as (lowest, mean) against the floor of 50:
 * connectors along a line's gutter (175, 252), the feeling row (88, 116), frames (102, 144),
 * drops past a hidden step (105, 176). Every other count has a lowest above 120, and the details
 * laid out (311, 375) clear their own floor of `RUNS`. Taking the 200 runs of each repeat as
 * independent draws from the per-run counts measured, the chance that any count falls short is
 * under 1e-7. Without the leaning, connectors along a line (42, 77) fell short about one repeat
 * in twenty. After a change to a generator or to the router, measure again: repeat the property
 * 100 times and look at the lowest counts.
 */
const COVERAGE_MIN = RUNS / 4;
const MAX_INTENTS = 40;
/** Extra intents that only add links, so connectors crowd the gutters. */
const MAX_LINK_INTENTS = 12;
/** Link intents get seeds from here, so the ids they make never clash with the others'. */
const LINK_SEED_OFFSET = 10_000;
/** Extra intents that only add stages, so a link can run across several columns. */
const MAX_STAGE_INTENTS = 3;
/** Stage intents get seeds from here, so the ids they make never clash with the others'. */
const STAGE_SEED_OFFSET = 20_000;
const TIMEOUT_MS = 30_000;
const GRID_LEVELS = [1, 2, 3] as const;
type GridLevel = (typeof GRID_LEVELS)[number];
/** An id that is never a stage or an element. */
const UNKNOWN_ID = fixtureId(99_999);
const STATUSES: readonly StepStatus[] = [
  'proposed',
  'planned',
  'built',
  'live',
  'atRisk',
  'retired',
];

/**
 * M8's sizes, written out by level (VISUAL-CONTRACT 5.2): the picture frame,
 * round((columnWidth − 2 × cellPadding) × 7 / 12), the thumbnail, and the two rows' heights.
 */
const VISUAL_SIZES: Record<
  GridLevel,
  { frame: number; thumbnail: number; feelingRow: number; touchpointRow: number }
> = {
  1: { frame: 107, thumbnail: 32, feelingRow: 120, touchpointRow: 32 },
  2: { frame: 219, thumbnail: 48, feelingRow: 176, touchpointRow: 44 },
  3: { frame: 383, thumbnail: 48, feelingRow: 176, touchpointRow: 44 },
};

/** The commands that change what the grid shows, with M8's registry and cast, and edits twice. */
const LAYOUT_TYPES: readonly IntentType[] = [
  'addStage',
  'moveStage',
  'removeStage',
  'addLane',
  'moveLane',
  'removeLane',
  'addElement',
  'updateElement',
  'updateElement',
  'moveElement',
  'removeElement',
  'linkElements',
  'unlinkElements',
  'bindAgent',
  'addTouchpoint',
  'addTouchpoint',
  'updateTouchpoint',
  'removeTouchpoint',
  'addCastMember',
  'removeCastMember',
];

/**
 * What random snapshots draw from: the above with two more edits. An edit is how a step gets a
 * picture, a feeling or a status, which the frames, the thumbnails and the feeling row need.
 */
const SNAPSHOT_TYPES: readonly IntentType[] = [...LAYOUT_TYPES, 'updateElement', 'updateElement'];

function build(start: JourneySnapshot, intents: readonly Intent[]): JourneySnapshot {
  return runIntents(start, intents, fixedActor).at(-1)?.after ?? start;
}

/** The intents with new seeds from `offset` on, so the ids they make clash with no other block's. */
function restamp(intents: readonly Intent[], offset: number): Intent[] {
  return intents.map((intent, index) => ({ ...intent, seed: offset + index }));
}

/**
 * A random valid snapshot: a journey to start from, up to `MAX_STAGE_INTENTS` more stages, up to
 * `maxIntents` random intents, and up to `MAX_LINK_INTENTS` more links. The extra stages and links
 * and the extra edits lean the runs towards links across several columns, and towards pictures
 * and feelings, which the coverage checks below (`COVERAGE_MIN`) count on.
 */
function arbSnapshot(maxIntents: number): fc.Arbitrary<JourneySnapshot> {
  return fc
    .tuple(
      fc.constantFrom(
        emptyJourneySnapshot,
        smallJourneySnapshot,
        richJourneySnapshot,
        visualJourneySnapshot,
      ),
      arbIntents({ maxLength: MAX_STAGE_INTENTS, types: ['addStage'] }),
      arbIntents({ maxLength: maxIntents, types: SNAPSHOT_TYPES }),
      arbIntents({ maxLength: MAX_LINK_INTENTS, types: ['linkElements'] }),
    )
    .map(([start, stageIntents, intents, linkIntents]) =>
      build(
        build(build(start, restamp(stageIntents, STAGE_SEED_OFFSET)), intents),
        restamp(linkIntents, LINK_SEED_OFFSET),
      ),
    );
}

// --- Views and points --------------------------------------------------------------------------

interface ViewPick {
  /** `null` shows every stage; otherwise picks of stages, maybe with an unknown id, maybe reversed. */
  filter: { picks: number[]; unknown: boolean; reversed: boolean } | null;
  /** `null` expands nothing; a pick past the last element expands an unknown id. */
  expanded: number | null;
  /** `null` hides nothing; otherwise the statuses to hide, maybe none. */
  hide: StepStatus[] | null;
}

const arbViewPick: fc.Arbitrary<ViewPick> = fc.record({
  filter: fc.option(
    fc.record({
      picks: fc.array(fc.nat({ max: 99 }), { maxLength: 5 }),
      unknown: fc.boolean(),
      reversed: fc.boolean(),
    }),
    // Half of the views show every stage (the default is one in six), so more links run across
    // several columns.
    { freq: 2 },
  ),
  expanded: fc.option(fc.nat({ max: 99 })),
  hide: fc.option(fc.subarray([...STATUSES])),
});
const arbViews = fc.tuple(arbViewPick, arbViewPick, arbViewPick);

function pickOf<T>(items: readonly T[], pick: number): T | undefined {
  return items.length === 0 ? undefined : items[pick % items.length];
}

function optionsFor(
  snapshot: JourneySnapshot,
  level: GridLevel,
  view: ViewPick,
): GridLayoutOptions {
  const { stageIds } = snapshot.journey;
  let filter: Id[] | undefined;
  if (view.filter !== null) {
    filter = view.filter.picks.flatMap((pick) => {
      const stageId = pickOf(stageIds, pick);
      return stageId === undefined ? [] : [stageId];
    });
    if (view.filter.unknown) {
      filter.push(UNKNOWN_ID);
    }
    if (view.filter.reversed) {
      filter.reverse();
    }
  }
  const elementIds = Object.keys(snapshot.elements).sort();
  const expanded =
    view.expanded === null
      ? undefined
      : (elementIds[view.expanded % (elementIds.length + 1)] ?? UNKNOWN_ID);
  return deepFreeze({
    metrics: LEVEL_METRICS[level],
    ...(filter === undefined ? {} : { stageIds: filter }),
    ...(expanded === undefined ? {} : { expandedElementId: expanded }),
    ...(view.hide === null ? {} : { hide: view.hide }),
  });
}

interface LaidOut {
  level: GridLevel;
  options: GridLayoutOptions;
  layout: GridLayout;
}

/** Lays out the snapshot at each grid level with that level's view. */
function layouts(
  snapshot: JourneySnapshot,
  views: readonly [ViewPick, ViewPick, ViewPick],
): LaidOut[] {
  return GRID_LEVELS.map((level, index) => {
    const options = optionsFor(snapshot, level, views[index] ?? views[0]);
    return { level, options, layout: deepFreeze(layoutGrid(snapshot, options)) };
  });
}

/** Whether the options' status filter shows the element. A step without a status is live. */
function isShown(options: GridLayoutOptions, element: Element): boolean {
  return !(options.hide ?? []).includes(element.status ?? 'live');
}

interface PointPick {
  mode: 'free' | 'edge' | 'corner' | 'inside';
  a: number;
  b: number;
  rect: number;
  side: number;
}

const arbPointPick: fc.Arbitrary<PointPick> = fc.record({
  mode: fc.constantFrom<PointPick['mode']>('free', 'free', 'edge', 'corner', 'inside'),
  a: fc.nat({ max: 1000 }),
  b: fc.nat({ max: 1000 }),
  rect: fc.nat({ max: 999 }),
  side: fc.nat({ max: 3 }),
});
const arbPointPicks = fc.array(arbPointPick, { minLength: 1, maxLength: 12 });

/** A point anywhere around `bounds`, or on an edge, a corner or the inside of one of `rects`. */
function pointFor(bounds: Rect, rects: readonly Rect[], pick: PointPick): Point {
  const fx = pick.a / 1000;
  const fy = pick.b / 1000;
  const rect = pickOf(rects, pick.rect);
  if (pick.mode === 'free' || rect === undefined) {
    return {
      x: Math.round(fx * (bounds.width + 40)) - 20,
      y: Math.round(fy * (bounds.height + 40)) - 20,
    };
  }
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;
  const along = (start: number, size: number, f: number): number => start + Math.round(f * size);
  switch (pick.mode) {
    case 'edge':
      return (
        [
          { x: rect.x, y: along(rect.y, rect.height, fy) },
          { x: right, y: along(rect.y, rect.height, fy) },
          { x: along(rect.x, rect.width, fx), y: rect.y },
          { x: along(rect.x, rect.width, fx), y: bottom },
        ][pick.side] ?? { x: rect.x, y: rect.y }
      );
    case 'corner':
      return (
        [
          { x: rect.x, y: rect.y },
          { x: right, y: rect.y },
          { x: rect.x, y: bottom },
          { x: right, y: bottom },
        ][pick.side] ?? { x: rect.x, y: rect.y }
      );
    case 'inside':
      return { x: rect.x + fx * rect.width, y: rect.y + fy * rect.height };
  }
}

/** The feeling row and the touchpoint row, where there are any. */
function rowRects(layout: GridLayout): Rect[] {
  return [
    ...(layout.feelingRow === undefined ? [] : [layout.feelingRow.rect]),
    ...(layout.touchpointRow === undefined ? [] : [layout.touchpointRow.rect]),
  ];
}

/** Every box a point can land on in the grid. */
function gridRects(layout: GridLayout): Rect[] {
  return [
    ...layout.cards.map((card) => card.rect),
    ...layout.cells.map((cell) => cell.rect),
    ...layout.stages.map((stage) => stage.header),
    ...layout.lanes.map((lane) => lane.header),
    ...rowRects(layout),
    ...(layout.touchpointRow?.cells.map((cell) => cell.rect) ?? []),
  ];
}

// --- Geometry helpers --------------------------------------------------------------------------

/** Whether the open insides of two rects meet. */
function interiorsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** Whether an axis-aligned segment passes through the open inside of a rect. */
function segmentCrossesInside(a: Point, b: Point, rect: Rect): boolean {
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;
  if (a.y === b.y) {
    return (
      a.y > rect.y && a.y < bottom && Math.max(a.x, b.x) > rect.x && Math.min(a.x, b.x) < right
    );
  }
  return a.x > rect.x && a.x < right && Math.max(a.y, b.y) > rect.y && Math.min(a.y, b.y) < bottom;
}

/** Whether the point sits on the card's left or right side, strictly between its corners. */
function onSide(rect: Rect, point: Point): boolean {
  return (
    (point.x === rect.x || point.x === rect.x + rect.width) &&
    point.y > rect.y &&
    point.y < rect.y + rect.height
  );
}

function cardOf(layout: GridLayout, elementId: Id): CardBox | undefined {
  return layout.cards.find((card) => card.elementId === elementId);
}

/** Every number anywhere in a value. */
function numbersIn(value: unknown): number[] {
  if (typeof value === 'number') {
    return [value];
  }
  if (value !== null && typeof value === 'object') {
    return Object.values(value).flatMap(numbersIn);
  }
  return [];
}

// --- Grid geometry -----------------------------------------------------------------------------

function checkGeometry(snapshot: JourneySnapshot, laidOut: LaidOut): void {
  const { level, options, layout } = laidOut;
  const m = options.metrics;
  const sizes = VISUAL_SIZES[level];
  const { stageIds, laneIds } = snapshot.journey;
  const wanted = options.stageIds === undefined ? undefined : new Set(options.stageIds);
  const visible = stageIds.filter((id) => wanted === undefined || wanted.has(id));
  const kindOf = (laneId: Id): LaneKind | undefined => snapshot.lanes[laneId]?.kind;

  expect(layout.journeyId).toBe(snapshot.journey.id);
  expect(layout.bounds.x).toBe(0);
  expect(layout.bounds.y).toBe(0);
  expect(layout.stages.map((stage) => stage.stageId)).toStrictEqual(visible);
  expect(layout.lanes.map((lane) => lane.laneId)).toStrictEqual(laneIds);
  expect(layout.cells).toHaveLength(visible.length * laneIds.length);
  expect(layout.verticalGutters).toHaveLength(visible.length + 1);
  expect(layout.horizontalGutters).toHaveLength(laneIds.length + 1);

  // Whole pixels everywhere: every edge, every gutter, every line and every feeling's x.
  for (const value of numbersIn(layout)) {
    expect(Number.isInteger(value)).toBe(true);
  }

  // Every row is at least the minimum height.
  for (const lane of layout.lanes) {
    expect(lane.row.height).toBeGreaterThanOrEqual(2 * m.cellPadding + m.cardHeight);
    expect(lane.header.height).toBe(lane.row.height);
  }

  // Every cell inside the bounds.
  for (const cell of layout.cells) {
    expect(rectContains(layout.bounds, cell.rect)).toBe(true);
  }

  // Every shown element of a visible stage has exactly one card, the others none.
  const visibleSet = new Set(visible);
  const cardCounts = new Map<Id, number>();
  for (const card of layout.cards) {
    cardCounts.set(card.elementId, (cardCounts.get(card.elementId) ?? 0) + 1);
  }
  for (const element of Object.values(snapshot.elements)) {
    const shown = visibleSet.has(element.stageId) && isShown(options, element);
    expect(cardCounts.get(element.id) ?? 0).toBe(shown ? 1 : 0);
  }
  expect(layout.cards.every((card) => snapshot.elements[card.elementId] !== undefined)).toBe(true);

  for (const card of layout.cards) {
    const element = snapshot.elements[card.elementId];
    expect(card.stageId).toBe(element?.stageId);
    expect(card.laneId).toBe(element?.laneId);
    expect(card.slot).toBe(element?.slot);
    const expanded = card.elementId === options.expandedElementId;
    expect(card.expanded).toBe(expanded);
    expect(card.rect.width).toBe(m.columnWidth - 2 * m.cellPadding);

    // The card's height and its picture box: none when expanded or without a picture, a frame
    // on top in a person lane, a thumbnail at the left anywhere else.
    const pictured = !expanded && element?.picture !== undefined;
    const framed = pictured && kindOf(card.laneId) === 'person';
    expect(card.rect.height).toBe(
      expanded ? m.expandedCardHeight : framed ? m.cardHeight + sizes.frame : m.cardHeight,
    );
    if (!pictured) {
      expect(card).not.toHaveProperty('picture');
    } else if (framed) {
      expect(card.picture).toStrictEqual({
        kind: 'frame',
        rect: { x: card.rect.x, y: card.rect.y, width: card.rect.width, height: sizes.frame },
      });
    } else {
      const size = sizes.thumbnail;
      expect(card.picture).toStrictEqual({
        kind: 'thumb',
        rect: {
          x: card.rect.x + m.cellPadding,
          y: card.rect.y + (m.cardHeight - size) / 2,
          width: size,
          height: size,
        },
      });
    }
    if (card.picture !== undefined) {
      expect(rectContains(card.rect, card.picture.rect)).toBe(true);
    }

    // Every card inside its cell, and clear of every gutter.
    const cell = layout.cells.find(
      (box) => box.stageId === card.stageId && box.laneId === card.laneId,
    );
    expect(cell !== undefined && rectContains(cell.rect, card.rect)).toBe(true);
    for (const gutter of layout.verticalGutters) {
      expect(
        card.rect.x + card.rect.width <= gutter.start || card.rect.x >= gutter.start + gutter.size,
      ).toBe(true);
    }
    for (const gutter of layout.horizontalGutters) {
      expect(
        card.rect.y + card.rect.height <= gutter.start || card.rect.y >= gutter.start + gutter.size,
      ).toBe(true);
    }
  }

  // No two cards overlap.
  layout.cards.forEach((a, i) => {
    for (const b of layout.cards.slice(i + 1)) {
      expect(interiorsOverlap(a.rect, b.rect)).toBe(false);
    }
  });

  checkRows(snapshot, laidOut);
  checkLines(snapshot, laidOut);
}

/**
 * The feeling row and the touchpoint row (VISUAL-CONTRACT 5.2): whether they show, where they
 * go, what they hold, and that every row of the grid, theirs included, has a gutter of its own.
 */
function checkRows(snapshot: JourneySnapshot, { level, options, layout }: LaidOut): void {
  const m = options.metrics;
  const sizes = VISUAL_SIZES[level];
  const lanes = snapshot.journey.laneIds.map((id) => snapshot.lanes[id]);
  const lastIndex = (kind: LaneKind): number => lanes.findLastIndex((lane) => lane?.kind === kind);
  const lastPerson = lastIndex('person');
  const lastFrontstage = lastIndex('frontstage');
  const rowBottom = (j: number): number => {
    const row = layout.lanes[j]?.row;
    return row === undefined ? NaN : row.y + row.height;
  };
  const fullWidth = layout.bounds.width - m.gutter;

  // The feeling row: there when a shown step in a person lane has a feeling.
  const felt = layout.cards.filter(
    (card) =>
      snapshot.lanes[card.laneId]?.kind === 'person' &&
      snapshot.elements[card.elementId]?.feeling !== undefined,
  );
  const { feelingRow, touchpointRow } = layout;
  if (felt.length === 0) {
    expect(layout).not.toHaveProperty('feelingRow');
  } else {
    expect(feelingRow).toStrictEqual({
      rect: {
        x: 0,
        y: rowBottom(lastPerson) + m.gutter,
        width: fullWidth,
        height: sizes.feelingRow,
      },
      laneId: snapshot.journey.laneIds[lastPerson],
      points: felt.map((card) => ({
        elementId: card.elementId,
        x: card.rect.x + card.rect.width / 2,
      })),
    });
  }

  // The touchpoint row: there when a shown step places a touchpoint. Each stage lists what its
  // shown steps place, once each, in registry order.
  const registry = orderedTouchpoints(snapshot).map((touchpoint) => touchpoint.id);
  const placed = layout.stages.map((stage) => {
    const ids = new Set(
      layout.cards
        .filter((card) => card.stageId === stage.stageId)
        .flatMap((card) => snapshot.elements[card.elementId]?.touchpointIds ?? []),
    );
    return registry.filter((id) => ids.has(id));
  });
  if (placed.every((ids) => ids.length === 0)) {
    expect(layout).not.toHaveProperty('touchpointRow');
  } else {
    let top: number;
    if (lastFrontstage >= 0) {
      top = rowBottom(lastFrontstage) + m.gutter;
    } else if (lastPerson >= 0) {
      const above =
        feelingRow === undefined ? rowBottom(lastPerson) : feelingRow.rect.y + sizes.feelingRow;
      top = above + m.gutter;
    } else {
      top = m.stageHeaderHeight + m.gutter;
    }
    expect(touchpointRow).toStrictEqual({
      rect: { x: 0, y: top, width: fullWidth, height: sizes.touchpointRow },
      cells: layout.stages.map((stage, i) => ({
        stageId: stage.stageId,
        rect: { x: stage.header.x, y: top, width: m.columnWidth, height: sizes.touchpointRow },
        touchpointIds: placed[i],
      })),
    });
  }

  // Every row, the lanes' and the two new ones, stacked from the top with one gutter between
  // each and after the last; gutter j just above lane row j, and the last below everything.
  const bands = [...layout.lanes.map((lane) => lane.row), ...rowRects(layout)].sort(
    (a, b) => a.y - b.y,
  );
  let y = m.stageHeaderHeight + m.gutter;
  for (const band of bands) {
    expect(band.y).toBe(y);
    y = band.y + band.height + m.gutter;
  }
  expect(layout.bounds.height).toBe(y);
  layout.horizontalGutters.forEach((gutter, j) => {
    expect(gutter).toStrictEqual({
      index: j,
      start: (layout.lanes[j]?.row.y ?? layout.bounds.height) - m.gutter,
      size: m.gutter,
    });
  });
  // The rows inside the bounds, and the columns running through every row.
  for (const rect of rowRects(layout)) {
    expect(rectContains(layout.bounds, rect)).toBe(true);
  }
  for (const stage of layout.stages) {
    expect(stage.column.y).toBe(m.stageHeaderHeight + m.gutter);
    expect(stage.column.height).toBe(
      bands.length === 0 ? 0 : layout.bounds.height - m.gutter - stage.column.y,
    );
  }
}

/** The four lines: each where the contract puts it, drawn only with lanes on both sides. */
function checkLines(snapshot: JourneySnapshot, { layout }: LaidOut): void {
  const kinds = snapshot.journey.laneIds.map((id) => snapshot.lanes[id]?.kind);
  const labels = {
    interaction: 'Line of interaction',
    visibility: 'Line of visibility',
    internal: 'Line of internal interaction',
    automation: 'Line of automation',
  } as const;
  const expected: GridLayout['lines'] = [];
  for (let k = 1; k < kinds.length; k += 1) {
    const above = kinds.slice(0, k);
    const below = kinds.slice(k);
    const gutter = layout.horizontalGutters[k];
    const y = gutter === undefined ? NaN : gutter.start + gutter.size / 2;
    const add = (kind: keyof typeof labels): void => {
      expected.push({ kind, y, x: 0, width: layout.bounds.width, label: labels[kind] });
    };
    if (above.at(-1) === 'person' && !below.includes('person')) {
      add('interaction');
    }
    if (above.at(-1) === 'frontstage' && !below.includes('frontstage')) {
      add('visibility');
    }
    if (above.at(-1) === 'backstage' && !below.includes('backstage')) {
      add('internal');
    }
    if (!above.includes('agent') && below[0] === 'agent') {
      add('automation');
    }
  }
  expect(layout.lines).toStrictEqual(expected);
  // Every line in a gutter, clear of every row.
  for (const line of layout.lines) {
    for (const rect of [...layout.lanes.map((lane) => lane.row), ...rowRects(layout)]) {
      expect(line.y > rect.y && line.y < rect.y + rect.height).toBe(false);
    }
  }
}

// --- Connectors --------------------------------------------------------------------------------

/** Whether x lies strictly inside a vertical gutter, or strictly inside a cell's right padding strip and y range. */
function inVerticalChannel(layout: GridLayout, x: number, fromY: number, toY: number): boolean {
  if (layout.verticalGutters.some((gutter) => x > gutter.start && x < gutter.start + gutter.size)) {
    return true;
  }
  const { columnWidth, cellPadding } = layout.metrics;
  return layout.cells.some((cell) => {
    const right = cell.rect.x + columnWidth;
    return (
      x > right - cellPadding &&
      x < right &&
      Math.min(fromY, toY) >= cell.rect.y &&
      Math.max(fromY, toY) <= cell.rect.y + cell.rect.height
    );
  });
}

function inHorizontalGutter(layout: GridLayout, y: number): boolean {
  return layout.horizontalGutters.some(
    (gutter) => y > gutter.start && y < gutter.start + gutter.size,
  );
}

/**
 * The parts of the feeling and touchpoint rows a connector must keep out of: each row's span
 * over every column. Connectors may cross the rows only in a vertical gutter.
 */
function rowBlocks(layout: GridLayout): Rect[] {
  return rowRects(layout).flatMap((row) =>
    layout.stages.map((stage) => ({
      x: stage.header.x,
      y: row.y,
      width: stage.header.width,
      height: row.height,
    })),
  );
}

/** How far a horizontal run keeps from a line, at the least, in pixels. */
const LINE_CLEARANCE = 2;

/**
 * Checks the connectors, and returns how many horizontal runs went along a gutter that holds a
 * line, so the caller can tell the line rule was put to the test.
 */
function checkConnectors(
  layout: GridLayout,
  links: readonly Link[],
  connectors: readonly Connector[],
): number {
  let alongLines = 0;
  // Exactly one connector per link with both ends visible, sorted by link id.
  const visible = sortById(links).filter(
    (link) =>
      link.from !== link.to &&
      cardOf(layout, link.from) !== undefined &&
      cardOf(layout, link.to) !== undefined,
  );
  expect(connectors.map((connector) => connector.linkId)).toStrictEqual(
    visible.map((link) => link.id),
  );
  const blocks = rowBlocks(layout);
  const rows = rowRects(layout);

  for (const connector of connectors) {
    const { points } = connector;
    const source = cardOf(layout, connector.from);
    const target = cardOf(layout, connector.to);
    const first = points[0];
    const last = points.at(-1);
    expect(points.length).toBeGreaterThanOrEqual(2);
    // The first point on the source card's border, the last on the target's.
    expect(source !== undefined && first !== undefined && onSide(source.rect, first)).toBe(true);
    expect(target !== undefined && last !== undefined && onSide(target.rect, last)).toBe(true);

    points.forEach((point, index) => {
      // Every point inside the bounds.
      expect(pointInRect(layout.bounds, point)).toBe(true);
      const next = points[index + 1];
      if (next === undefined) {
        return;
      }
      // Axis-aligned, never zero length.
      expect((point.x === next.x) !== (point.y === next.y)).toBe(true);
      // Never three points on one line.
      const after = points[index + 2];
      if (after !== undefined) {
        expect(
          (point.x === next.x && next.x === after.x) || (point.y === next.y && next.y === after.y),
        ).toBe(false);
      }
      // Never through the inside of any card, nor of the new rows over a column.
      for (const card of layout.cards) {
        expect(segmentCrossesInside(point, next, card.rect)).toBe(false);
      }
      for (const block of blocks) {
        expect(segmentCrossesInside(point, next, block)).toBe(false);
      }
      if (point.y === next.y) {
        // Never along the inside of a new row.
        for (const row of rows) {
          expect(point.y > row.y && point.y < row.y + row.height).toBe(false);
        }
        // Never on a line, and clear of it by a couple of pixels at least.
        for (const line of layout.lines) {
          expect(Math.abs(point.y - line.y)).toBeGreaterThanOrEqual(LINE_CLEARANCE);
        }
        const gutter = layout.horizontalGutters.find(
          (g) => point.y > g.start && point.y < g.start + g.size,
        );
        if (
          gutter !== undefined &&
          layout.lines.some((line) => line.y > gutter.start && line.y < gutter.start + gutter.size)
        ) {
          alongLines += 1;
        }
      }
      // Segments between the two port segments run on a track strictly inside a channel.
      if (index > 0 && index < points.length - 2) {
        if (point.x === next.x) {
          expect(inVerticalChannel(layout, point.x, point.y, next.y)).toBe(true);
        } else {
          expect(inHorizontalGutter(layout, point.y)).toBe(true);
        }
      }
    });
  }
  return alongLines;
}

/**
 * The port rule: on each side of each card, the connectors' ends are spread evenly, and ordered
 * by the y of each connector's other end, then by link id.
 */
function checkPorts(layout: GridLayout, connectors: readonly Connector[]): void {
  interface End {
    y: number;
    otherY: number;
    linkId: Id;
  }
  const sides = new Map<string, { card: CardBox; ends: End[] }>();
  const add = (elementId: Id, point: Point, other: Point, linkId: Id): void => {
    const card = cardOf(layout, elementId);
    if (card === undefined) {
      return;
    }
    const key = `${elementId}|${point.x === card.rect.x ? 'left' : 'right'}`;
    const side = sides.get(key) ?? { card, ends: [] };
    side.ends.push({ y: point.y, otherY: other.y, linkId });
    sides.set(key, side);
  };
  for (const connector of connectors) {
    const first = connector.points[0];
    const last = connector.points.at(-1);
    if (first !== undefined && last !== undefined) {
      add(connector.from, first, last, connector.linkId);
      add(connector.to, last, first, connector.linkId);
    }
  }
  for (const { card, ends } of sides.values()) {
    const byY = [...ends].sort((a, b) => a.y - b.y);
    byY.forEach((end, k) => {
      const spread = card.rect.y + (card.rect.height * (k + 1)) / (ends.length + 1);
      expect(Math.abs(end.y - spread)).toBeLessThan(1e-9);
    });
    const byOther = [...ends].sort(
      (a, b) => a.otherY - b.otherY || (a.linkId < b.linkId ? -1 : a.linkId > b.linkId ? 1 : 0),
    );
    expect(byOther.map((end) => end.linkId)).toStrictEqual(byY.map((end) => end.linkId));
  }
}

// --- The properties ----------------------------------------------------------------------------

describe('the layout, as a property over random snapshots at levels 1 to 3', () => {
  it(
    'puts every card in its cell, every cell in the bounds, never overlaps cards, and places the rows and lines',
    { timeout: TIMEOUT_MS },
    () => {
      const seen = { frame: 0, thumb: 0, feelingRow: 0, touchpointRow: 0, lines: 0, hidden: 0 };
      fc.assert(
        fc.property(arbSnapshot(MAX_INTENTS), arbViews, (snapshot, views) => {
          for (const laidOut of layouts(snapshot, views)) {
            checkGeometry(snapshot, laidOut);
            expect(layoutGrid(snapshot, laidOut.options)).toStrictEqual(laidOut.layout);
            const { layout, options } = laidOut;
            seen.frame += layout.cards.filter((card) => card.picture?.kind === 'frame').length;
            seen.thumb += layout.cards.filter((card) => card.picture?.kind === 'thumb').length;
            seen.feelingRow += layout.feelingRow === undefined ? 0 : 1;
            seen.touchpointRow += layout.touchpointRow === undefined ? 0 : 1;
            seen.lines += layout.lines.length;
            seen.hidden += Object.values(snapshot.elements).filter(
              (element) => !isShown(options, element),
            ).length;
          }
        }),
        { numRuns: RUNS },
      );
      // The runs reach every new box often enough to mean something.
      for (const [box, count] of Object.entries(seen)) {
        expect(count, `${box} came up ${count} times`).toBeGreaterThanOrEqual(COVERAGE_MIN);
      }
    },
  );

  it(
    'routes every visible link once, orthogonally, around every card and row, off every line and inside the bounds',
    { timeout: TIMEOUT_MS },
    () => {
      let alongLines = 0;
      fc.assert(
        fc.property(arbSnapshot(MAX_INTENTS), arbViews, (snapshot, views) => {
          const links = deepFreeze(Object.values(snapshot.links));
          for (const { options, layout } of layouts(snapshot, views)) {
            const connectors = routeConnectors(layout, links);
            alongLines += checkConnectors(layout, links, connectors);
            checkPorts(layout, connectors);
            // No connector touches a hidden step.
            for (const connector of connectors) {
              for (const id of [connector.from, connector.to]) {
                const element = snapshot.elements[id];
                expect(element !== undefined && isShown(options, element)).toBe(true);
              }
            }
            // The same input gives the same output, whatever order the links come in.
            expect(routeConnectors(layout, links)).toStrictEqual(connectors);
            expect(routeConnectors(layout, [...links].reverse())).toStrictEqual(connectors);
          }
        }),
        { numRuns: RUNS },
      );
      // Runs along gutters that hold a line come up often enough to put the rule to the test.
      expect(alongLines, `runs along a line came up ${alongLines} times`).toBeGreaterThanOrEqual(
        COVERAGE_MIN,
      );
    },
  );

  it(
    'drops only into a cell, at a slot moveElement accepts, right after the card above',
    { timeout: TIMEOUT_MS },
    () => {
      /** Drops into a cell that holds a step the status filter hides. */
      let pastHidden = 0;
      fc.assert(
        fc.property(
          arbSnapshot(MAX_INTENTS),
          arbViews,
          arbPointPicks,
          fc.nat({ max: 999 }),
          (snapshot, views, picks, dragPick) => {
            for (const { options, layout } of layouts(snapshot, views)) {
              // Only a step on screen can be dragged; an unknown id stands for a new step.
              const draggable = [
                ...Object.values(snapshot.elements)
                  .filter((element) => isShown(options, element))
                  .map((element) => element.id)
                  .sort(),
                UNKNOWN_ID,
              ];
              const rects = gridRects(layout);
              picks.forEach((pick, index) => {
                const point = pointFor(layout.bounds, rects, pick);
                const elementId = pickOf(draggable, dragPick + index) ?? UNKNOWN_ID;
                const target = dropTarget(layout, point, elementId);
                const cell = layout.cells.find((box) => pointInRect(box.rect, point));
                if (target === null) {
                  expect(cell).toBeUndefined();
                  return;
                }
                expect(cell).toBeDefined();
                expect([target.stageId, target.laneId]).toStrictEqual([
                  cell?.stageId,
                  cell?.laneId,
                ]);
                // Within what moveElement takes: up to the cell's count without the dragged step,
                // hidden steps included.
                const inCell = cellElementIds(snapshot.elements, target.stageId, target.laneId);
                const others = inCell.filter((id) => id !== elementId);
                expect(target.slot).toBeGreaterThanOrEqual(0);
                expect(target.slot).toBeLessThanOrEqual(others.length);
                const shownInCell = layout.cards.filter(
                  (card) => card.stageId === target.stageId && card.laneId === target.laneId,
                );
                if (shownInCell.length < inCell.length) {
                  pastHidden += 1;
                }

                const line = dropIndicator(layout, target, elementId);
                expect(line).not.toBeNull();
                if (line !== null && cell !== undefined) {
                  expect(line.y).toBeGreaterThan(cell.rect.y);
                  expect(line.y).toBeLessThan(cell.rect.y + cell.rect.height);
                }

                const element = snapshot.elements[elementId];
                if (element === undefined) {
                  // A new step lands right after the last card above the point.
                  const above = layout.cards.filter(
                    (card) =>
                      card.stageId === target.stageId &&
                      card.laneId === target.laneId &&
                      card.rect.y + card.rect.height / 2 < point.y,
                  );
                  const last = above.at(-1);
                  expect(target.slot).toBe(
                    last === undefined ? 0 : others.indexOf(last.elementId) + 1,
                  );
                  return;
                }
                const result = apply(
                  snapshot,
                  { type: 'moveElement', elementId, ...target },
                  fixedActor,
                );
                if (!result.ok) {
                  // The one rejection a drop may meet: an agent task outside an agent lane.
                  expect(result.error.code).toBe('AGENT_LANE_REQUIRED');
                  expect(element.type).toBe('agentTask');
                  expect(snapshot.lanes[target.laneId]?.kind).not.toBe('agent');
                  return;
                }
                // The step lands after every other card above the point and before the rest,
                // hidden steps notwithstanding.
                const after = cellElementIds(
                  result.snapshot.elements,
                  target.stageId,
                  target.laneId,
                );
                const shownOthers = shownInCell.filter((card) => card.elementId !== elementId);
                const isAbove = (card: CardBox): boolean =>
                  card.rect.y + card.rect.height / 2 < point.y;
                const at = after.indexOf(elementId);
                for (const card of shownOthers) {
                  expect(after.indexOf(card.elementId) < at).toBe(isAbove(card));
                }
                // Dropped where it shows already, it doesn't move at all.
                const own = cardOf(layout, elementId);
                if (
                  own !== undefined &&
                  own.stageId === target.stageId &&
                  own.laneId === target.laneId &&
                  shownOthers.every((card) => isAbove(card) === card.slot < own.slot)
                ) {
                  expect(target.slot).toBe(own.slot);
                  expect(result.events).toStrictEqual([]);
                }
              });
            }
          },
        ),
        { numRuns: RUNS },
      );
      expect(
        pastHidden,
        `drops past a hidden step came up ${pastHidden} times`,
      ).toBeGreaterThanOrEqual(COVERAGE_MIN);
    },
  );

  it(
    'hits the card under any point on it, nothing in the new rows, and every hit’s rect holds the point',
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(
          arbSnapshot(MAX_INTENTS),
          arbViews,
          arbPointPicks,
          fc.nat({ max: 1000 }),
          fc.nat({ max: 1000 }),
          (snapshot, views, picks, a, b) => {
            for (const { layout } of layouts(snapshot, views)) {
              // A point on or inside every card hits that card.
              for (const card of layout.cards) {
                const { x, y, width, height } = card.rect;
                for (const point of [
                  { x: x + (a / 1000) * width, y: y + (b / 1000) * height },
                  { x, y },
                  { x: x + width, y: y + height },
                ]) {
                  expect(hitTestGrid(layout, point)).toStrictEqual({
                    kind: 'element',
                    elementId: card.elementId,
                  });
                }
              }
              // A point on or inside the feeling row or the touchpoint row hits nothing.
              for (const row of rowRects(layout)) {
                for (const point of [
                  { x: row.x + (a / 1000) * row.width, y: row.y + (b / 1000) * row.height },
                  { x: row.x, y: row.y },
                  { x: row.x + row.width, y: row.y + row.height },
                ]) {
                  expect(hitTestGrid(layout, point)).toBeNull();
                }
              }
              // Whatever a point hits, the hit's rect contains the point.
              const rects = gridRects(layout);
              for (const pick of picks) {
                const point = pointFor(layout.bounds, rects, pick);
                const hit = hitTestGrid(layout, point);
                if (hit !== null) {
                  const rect = gridEntityRect(layout, hit);
                  expect(rect !== null && pointInRect(rect, point)).toBe(true);
                  expect(rowRects(layout).some((row) => pointInRect(row, point))).toBe(false);
                }
              }
            }
          },
        ),
        { numRuns: RUNS },
      );
    },
  );
});

describe('the service layout, as a property over random journeys', () => {
  /** A few random journeys with distinct ids, as one service would hold them. */
  const arbJourneys: fc.Arbitrary<Journey[]> = fc
    .array(arbSnapshot(MAX_INTENTS / 2), { maxLength: 4 })
    .map((snapshots) =>
      snapshots.map((snapshot, index) =>
        deepFreeze({ ...snapshot.journey, id: fixtureId(5000 + index) }),
      ),
    );

  function serviceRects(layout: ServiceLayout): Rect[] {
    return layout.rows.flatMap((row) => [
      row.row,
      row.name,
      row.summary,
      ...row.segments.map((s) => s.rect),
    ]);
  }

  it(
    'hits the segment under a point inside it, and every hit’s rect holds the point',
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(
          arbJourneys,
          arbPointPicks,
          fc.integer({ min: 1, max: 999 }),
          fc.integer({ min: 1, max: 999 }),
          (journeys, picks, a, b) => {
            const layout = layoutService(journeys, LEVEL_METRICS[0]);
            expect(layoutService(journeys, LEVEL_METRICS[0])).toStrictEqual(layout);

            expect(layout.rows.map((row) => row.journeyId)).toStrictEqual(
              journeys.map((journey) => journey.id),
            );
            for (const row of layout.rows) {
              expect(rectContains(layout.bounds, row.row)).toBe(true);
              expect(row.segments.map((s) => s.stageId)).toStrictEqual(
                journeys[row.index]?.stageIds,
              );
              for (const segment of row.segments) {
                expect(rectContains(row.strip, segment.rect)).toBe(true);
                // A point strictly inside a segment hits that segment.
                const { x, y, width, height } = segment.rect;
                expect(
                  hitTestService(layout, {
                    x: x + (a / 1000) * width,
                    y: y + (b / 1000) * height,
                  }),
                ).toStrictEqual({
                  kind: 'segment',
                  journeyId: row.journeyId,
                  stageId: segment.stageId,
                });
              }
            }

            const rects = serviceRects(layout);
            for (const pick of picks) {
              const point = pointFor(layout.bounds, rects, pick);
              const hit = hitTestService(layout, point);
              if (hit !== null) {
                const rect = serviceEntityRect(layout, hit);
                expect(rect !== null && pointInRect(rect, point)).toBe(true);
              } else {
                expect(layout.rows.some((row) => pointInRect(row.row, point))).toBe(false);
              }
            }
          },
        ),
        { numRuns: RUNS },
      );
    },
  );
});

describe('the detail layout, as a property over random snapshots at level 4', () => {
  /** The layout intents, and those that give elements detail pages and child journeys. */
  const DETAIL_TYPES: readonly IntentType[] = [
    ...LAYOUT_TYPES,
    'addDetailPage',
    'addDetailPage',
    'updateDetailPage',
    'removeDetailPage',
    'attachChildJourney',
    'detachChildJourney',
  ];

  const arbDetailed: fc.Arbitrary<JourneySnapshot> = fc
    .tuple(
      fc.constantFrom(emptyJourneySnapshot, smallJourneySnapshot, richJourneySnapshot),
      arbIntents({ maxLength: MAX_INTENTS, types: DETAIL_TYPES }),
    )
    .map(([start, intents]) => build(start, intents));

  /** A random journey under the given id, as an element's child journey would be. */
  function asJourney(snapshot: JourneySnapshot, id: Id): JourneySnapshot {
    return deepFreeze({ ...snapshot, journey: { ...snapshot.journey, id } });
  }

  /** Every number anywhere in a value. */
  function numbersIn(value: unknown): number[] {
    if (typeof value === 'number') {
      return [value];
    }
    if (value !== null && typeof value === 'object') {
      return Object.values(value).flatMap(numbersIn);
    }
    return [];
  }

  /** The boxes of a detail layout that must never overlap: the header, pages, band and grid. */
  function detailBoxes(layout: DetailLayout): Rect[] {
    const boxes = [layout.header, ...layout.pages.map((page) => page.rect)];
    if (layout.child !== undefined) {
      const { heading, origin, grid } = layout.child;
      boxes.push(heading, { ...grid.bounds, x: origin.x, y: origin.y });
    }
    return boxes;
  }

  it(
    'stacks the header, the pages and the child journey inside the bounds, in integers',
    { timeout: TIMEOUT_MS },
    () => {
      const m = LEVEL_METRICS[4];
      let laidOut = 0;
      let withChild = 0;
      fc.assert(
        fc.property(
          arbDetailed,
          arbSnapshot(MAX_INTENTS / 2),
          fc.boolean(),
          arbPointPicks,
          (snapshot, childBase, giveChild, picks) => {
            for (const element of sortById(Object.values(snapshot.elements))) {
              // The element's own child journey, or (now and then) a journey that isn't it.
              const childId =
                element.childJourneyId ?? (giveChild ? childJourneyPoolId(0) : undefined);
              const child = childId === undefined ? undefined : asJourney(childBase, childId);
              const own = child !== undefined && element.childJourneyId === child.journey.id;
              const pageIds = element.detailIds ?? [];
              const layout = layoutDetail(snapshot, element.id, child);
              expect(layoutDetail(snapshot, element.id, child)).toStrictEqual(layout);
              if (pageIds.length === 0 && !own) {
                expect(layout).toBeNull();
                continue;
              }
              if (layout === null) {
                throw new Error(`Expected the detail of ${element.id}.`);
              }
              laidOut += 1;

              expect(layout.elementId).toBe(element.id);
              expect(layout.header).toStrictEqual({
                x: m.padding,
                y: m.padding,
                width: m.width,
                height: m.headerHeight,
              });
              expect(layout.pages.map((page) => page.pageId)).toStrictEqual(pageIds);
              let bottom = layout.header.y + layout.header.height;
              for (const page of layout.pages) {
                expect(page.rect).toStrictEqual({
                  x: m.padding,
                  y: bottom + m.pageGap,
                  width: m.width,
                  height: m.pageHeight,
                });
                bottom = page.rect.y + page.rect.height;
              }

              let contentWidth = m.width;
              if (own) {
                withChild += 1;
                const placed = layout.child;
                if (placed === undefined) {
                  throw new Error('Expected the child journey.');
                }
                expect(placed.journeyId).toBe(child.journey.id);
                expect(placed.grid).toStrictEqual(layoutGrid(child, { metrics: LEVEL_METRICS[1] }));
                contentWidth = Math.max(m.width, placed.grid.bounds.width);
                expect(placed.heading).toStrictEqual({
                  x: m.padding,
                  y: bottom + m.pageGap,
                  width: contentWidth,
                  height: m.childHeadingHeight,
                });
                expect(placed.origin).toStrictEqual({
                  x: m.padding,
                  y: placed.heading.y + placed.heading.height,
                });
                bottom = placed.origin.y + placed.grid.bounds.height;
              } else {
                expect('child' in layout).toBe(false);
              }
              expect(layout.bounds).toStrictEqual({
                x: 0,
                y: 0,
                width: 2 * m.padding + contentWidth,
                height: bottom + m.padding,
              });

              const boxes = detailBoxes(layout);
              for (const [i, box] of boxes.entries()) {
                expect(rectContains(layout.bounds, box)).toBe(true);
                for (const other of boxes.slice(i + 1)) {
                  expect(interiorsOverlap(box, other)).toBe(false);
                }
              }
              for (const value of numbersIn(layout)) {
                expect(Number.isInteger(value)).toBe(true);
              }

              // Anywhere inside the bounds is the element, whose rect is the bounds.
              for (const pick of picks) {
                const point = pointFor(layout.bounds, boxes, pick);
                const hit = hitTestDetail(layout, point);
                expect(hit !== null).toBe(pointInRect(layout.bounds, point));
                if (hit !== null) {
                  expect(hit).toStrictEqual({ kind: 'element', elementId: element.id });
                  const rect = detailEntityRect(layout, hit);
                  expect(rect).toStrictEqual(layout.bounds);
                }
              }
            }
          },
        ),
        { numRuns: RUNS },
      );
      // Enough of them lay out, and enough of those with a child journey, to mean something.
      expect(laidOut, `${laidOut} details laid out`).toBeGreaterThanOrEqual(RUNS);
      expect(withChild, `${withChild} with a child journey`).toBeGreaterThanOrEqual(COVERAGE_MIN);
    },
  );
});
