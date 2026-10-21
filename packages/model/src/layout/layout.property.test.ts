import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { apply } from '../apply/index.js';
import { sortById } from '../snapshot.js';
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
} from '../testing/index.js';
import type { Intent, IntentType } from '../testing/index.js';
import type { Id, Journey, JourneySnapshot, Link } from '../types.js';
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

// Property tests for the layout (docs/APP-CONTRACT.md sections 4.3, 4.4, 4.6 and 4.7). Each run
// builds a random valid snapshot by folding random intents through `apply` from the empty, small
// or rich journey, then lays it out at levels 1, 2 and 3, each with its own random stage filter
// and expanded element. Snapshots come deep-frozen from `runIntents` and the options are frozen,
// so a layout function that changed its input would throw. Level 4 (docs/DEPTH-CONTRACT.md
// section 2.2) lays out every element's detail of snapshots that also gain and lose detail pages
// and child journeys.

const RUNS = 200;
const MAX_INTENTS = 40;
/** Extra intents that only add links, so connectors crowd the gutters. */
const MAX_LINK_INTENTS = 12;
/** Link intents get seeds from here, so the ids they make never clash with the others'. */
const LINK_SEED_OFFSET = 10_000;
const TIMEOUT_MS = 30_000;
const GRID_LEVELS = [1, 2, 3] as const;
/** An id that is never a stage or an element. */
const UNKNOWN_ID = fixtureId(99_999);

/** The commands that change what the grid shows. */
const LAYOUT_TYPES: readonly IntentType[] = [
  'addStage',
  'moveStage',
  'removeStage',
  'addLane',
  'moveLane',
  'removeLane',
  'addElement',
  'updateElement',
  'moveElement',
  'removeElement',
  'linkElements',
  'unlinkElements',
  'bindAgent',
];

function build(start: JourneySnapshot, intents: readonly Intent[]): JourneySnapshot {
  return runIntents(start, intents, fixedActor).at(-1)?.after ?? start;
}

function arbSnapshot(maxIntents: number): fc.Arbitrary<JourneySnapshot> {
  return fc
    .tuple(
      fc.constantFrom(emptyJourneySnapshot, smallJourneySnapshot, richJourneySnapshot),
      arbIntents({ maxLength: maxIntents, types: LAYOUT_TYPES }),
      arbIntents({ maxLength: MAX_LINK_INTENTS, types: ['linkElements'] }),
    )
    .map(([start, intents, linkIntents]) =>
      build(
        build(start, intents),
        linkIntents.map((intent, index) => ({ ...intent, seed: LINK_SEED_OFFSET + index })),
      ),
    );
}

// --- Views and points --------------------------------------------------------------------------

interface ViewPick {
  /** `null` shows every stage; otherwise picks of stages, maybe with an unknown id, maybe reversed. */
  filter: { picks: number[]; unknown: boolean; reversed: boolean } | null;
  /** `null` expands nothing; a pick past the last element expands an unknown id. */
  expanded: number | null;
}

const arbViewPick: fc.Arbitrary<ViewPick> = fc.record({
  filter: fc.option(
    fc.record({
      picks: fc.array(fc.nat({ max: 99 }), { maxLength: 5 }),
      unknown: fc.boolean(),
      reversed: fc.boolean(),
    }),
  ),
  expanded: fc.option(fc.nat({ max: 99 })),
});
const arbViews = fc.tuple(arbViewPick, arbViewPick, arbViewPick);

function pickOf<T>(items: readonly T[], pick: number): T | undefined {
  return items.length === 0 ? undefined : items[pick % items.length];
}

function optionsFor(
  snapshot: JourneySnapshot,
  level: (typeof GRID_LEVELS)[number],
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
  });
}

/** Lays out the snapshot at each grid level with that level's view. */
function layouts(
  snapshot: JourneySnapshot,
  views: readonly [ViewPick, ViewPick, ViewPick],
): { options: GridLayoutOptions; layout: GridLayout }[] {
  return GRID_LEVELS.map((level, index) => {
    const options = optionsFor(snapshot, level, views[index] ?? views[0]);
    return { options, layout: deepFreeze(layoutGrid(snapshot, options)) };
  });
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

/** Every box a point can land on in the grid. */
function gridRects(layout: GridLayout): Rect[] {
  return [
    ...layout.cards.map((card) => card.rect),
    ...layout.cells.map((cell) => cell.rect),
    ...layout.stages.map((stage) => stage.header),
    ...layout.lanes.map((lane) => lane.header),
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

// --- Grid geometry -----------------------------------------------------------------------------

function checkGeometry(
  snapshot: JourneySnapshot,
  options: GridLayoutOptions,
  layout: GridLayout,
): void {
  const m = options.metrics;
  const { stageIds, laneIds } = snapshot.journey;
  const wanted = options.stageIds === undefined ? undefined : new Set(options.stageIds);
  const visible = stageIds.filter((id) => wanted === undefined || wanted.has(id));

  expect(layout.journeyId).toBe(snapshot.journey.id);
  expect(layout.bounds.x).toBe(0);
  expect(layout.bounds.y).toBe(0);
  expect(layout.stages.map((stage) => stage.stageId)).toStrictEqual(visible);
  expect(layout.lanes.map((lane) => lane.laneId)).toStrictEqual(laneIds);
  expect(layout.cells).toHaveLength(visible.length * laneIds.length);
  expect(layout.verticalGutters).toHaveLength(visible.length + 1);
  expect(layout.horizontalGutters).toHaveLength(laneIds.length + 1);

  // Every row is at least the minimum height.
  for (const lane of layout.lanes) {
    expect(lane.row.height).toBeGreaterThanOrEqual(2 * m.cellPadding + m.cardHeight);
    expect(lane.header.height).toBe(lane.row.height);
  }

  // Every cell inside the bounds.
  for (const cell of layout.cells) {
    expect(rectContains(layout.bounds, cell.rect)).toBe(true);
  }

  // Every element of a visible stage has exactly one card, the others none.
  const visibleSet = new Set(visible);
  const cardCounts = new Map<Id, number>();
  for (const card of layout.cards) {
    cardCounts.set(card.elementId, (cardCounts.get(card.elementId) ?? 0) + 1);
  }
  for (const element of Object.values(snapshot.elements)) {
    expect(cardCounts.get(element.id) ?? 0).toBe(visibleSet.has(element.stageId) ? 1 : 0);
  }
  expect(layout.cards.every((card) => snapshot.elements[card.elementId] !== undefined)).toBe(true);

  for (const card of layout.cards) {
    const element = snapshot.elements[card.elementId];
    expect(card.stageId).toBe(element?.stageId);
    expect(card.laneId).toBe(element?.laneId);
    expect(card.slot).toBe(element?.slot);
    const expanded = card.elementId === options.expandedElementId;
    expect(card.expanded).toBe(expanded);
    expect(card.rect.height).toBe(expanded ? m.expandedCardHeight : m.cardHeight);
    expect(card.rect.width).toBe(m.columnWidth - 2 * m.cellPadding);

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

function checkConnectors(
  layout: GridLayout,
  links: readonly Link[],
  connectors: readonly Connector[],
): void {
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
      // Never through the inside of any card.
      for (const card of layout.cards) {
        expect(segmentCrossesInside(point, next, card.rect)).toBe(false);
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
    'puts every card in its cell, every cell in the bounds, and never overlaps cards',
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(arbSnapshot(MAX_INTENTS), arbViews, (snapshot, views) => {
          for (const { options, layout } of layouts(snapshot, views)) {
            checkGeometry(snapshot, options, layout);
            expect(layoutGrid(snapshot, options)).toStrictEqual(layout);
          }
        }),
        { numRuns: RUNS },
      );
    },
  );

  it(
    'routes every visible link once, orthogonally, around every card and inside the bounds',
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(arbSnapshot(MAX_INTENTS), arbViews, (snapshot, views) => {
          const links = deepFreeze(Object.values(snapshot.links));
          for (const { layout } of layouts(snapshot, views)) {
            const connectors = routeConnectors(layout, links);
            checkConnectors(layout, links, connectors);
            checkPorts(layout, connectors);
            // The same input gives the same output, whatever order the links come in.
            expect(routeConnectors(layout, links)).toStrictEqual(connectors);
            expect(routeConnectors(layout, [...links].reverse())).toStrictEqual(connectors);
          }
        }),
        { numRuns: RUNS },
      );
    },
  );

  it('drops only into a cell, at a slot moveElement accepts', { timeout: TIMEOUT_MS }, () => {
    fc.assert(
      fc.property(
        arbSnapshot(MAX_INTENTS),
        arbViews,
        arbPointPicks,
        fc.nat({ max: 999 }),
        (snapshot, views, picks, dragPick) => {
          const elementIds = Object.keys(snapshot.elements).sort();
          for (const { layout } of layouts(snapshot, views)) {
            const rects = gridRects(layout);
            picks.forEach((pick, index) => {
              const point = pointFor(layout.bounds, rects, pick);
              const elementId = pickOf(elementIds, dragPick + index) ?? UNKNOWN_ID;
              const target = dropTarget(layout, point, elementId);
              const cell = layout.cells.find((box) => pointInRect(box.rect, point));
              if (target === null) {
                expect(cell).toBeUndefined();
                return;
              }
              expect(cell).toBeDefined();
              expect([target.stageId, target.laneId]).toStrictEqual([cell?.stageId, cell?.laneId]);
              const others = layout.cards.filter(
                (card) =>
                  card.stageId === target.stageId &&
                  card.laneId === target.laneId &&
                  card.elementId !== elementId,
              );
              expect(target.slot).toBeGreaterThanOrEqual(0);
              expect(target.slot).toBeLessThanOrEqual(others.length);

              const line = dropIndicator(layout, target, elementId);
              expect(line).not.toBeNull();
              if (line !== null && cell !== undefined) {
                expect(line.y).toBeGreaterThan(cell.rect.y);
                expect(line.y).toBeLessThan(cell.rect.y + cell.rect.height);
              }

              const element = snapshot.elements[elementId];
              if (element === undefined) {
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
              }
            });
          }
        },
      ),
      { numRuns: RUNS },
    );
  });

  it(
    'hits the card under any point on it, and every hit’s rect holds the point',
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
              // Whatever a point hits, the hit's rect contains the point.
              const rects = gridRects(layout);
              for (const pick of picks) {
                const point = pointFor(layout.bounds, rects, pick);
                const hit = hitTestGrid(layout, point);
                if (hit !== null) {
                  const rect = gridEntityRect(layout, hit);
                  expect(rect !== null && pointInRect(rect, point)).toBe(true);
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
      expect(laidOut).toBeGreaterThanOrEqual(RUNS);
      expect(withChild).toBeGreaterThanOrEqual(RUNS / 4);
    },
  );
});
