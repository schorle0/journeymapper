import {
  applyToWorkspace,
  emptyRecords,
  gridEntityRect,
  LOCAL_USER,
  serviceEntityRect,
} from '@journeymapper/model';
import type {
  AnyCommand,
  Id,
  JourneySnapshot,
  LayoutEntity,
  Point,
  Rect,
  WorkspaceState,
} from '@journeymapper/model';
import {
  arbIntents,
  emptyJourneySnapshot,
  fixedActor,
  richJourneySnapshot,
  runIntents,
  smallJourneySnapshot,
} from '@journeymapper/model/testing';
import type { Intent, IntentType } from '@journeymapper/model/testing';
import fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';

import { seedWorkspace } from '../test/seed-state';
import {
  endTransition,
  formatUrl,
  goTo,
  initialView,
  levelLayout,
  panBy,
  parseUrl,
  reconcile,
  SCALE_RANGE,
  screenToWorld,
  select,
  setViewport,
  worldRectToScreen,
  worldToScreen,
  zoomAt,
  zoomInto,
  zoomOut,
} from './index';
import type { Camera, Focus, Level, LevelLayout, ViewState } from './index';

// Property tests for the zoom (contract 7.2 to 7.5, and level 4 from DEPTH-CONTRACT 6.1), over
// the frailty demo and random workspaces: random snapshots built by folding random intents
// through `apply`, each wrapped in a one-service workspace with the child journeys its elements
// open. Views get random viewports, cameras anywhere within their level's range and random
// pointers, mostly inside a random entity's screen rect or the focus element's.
//
// The anchor rule is checked against an oracle written from the contract's words, apart from
// the code under test: hit test in the old level, resolve, and compare the pointer's relative
// place inside the resolved entity's old and new screen rects. At level 4 the element's rect is
// the whole detail's bounds, and whether an element has detail is the oracle's own question.
// Keyboard moves between levels 3 and 4 fit instead of anchoring (B75).

const RUNS = 300;
const CASES_PER_RUN = 8;
/** Cases per run that start on a step with detail, so 3 ↔ 4 comes up as often as the rest. */
const DETAIL_CASES_PER_RUN = 3;
const MAX_INTENTS = 40;
const TOLERANCE_PX = 0.5;
const TIMEOUT_MS = 120_000;
/** Each level change must happen at least this often over a property's runs. */
const MIN_CHANGES = 40;

// --- Workspaces --------------------------------------------------------------------------------

const seed = seedWorkspace();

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
  // Detail, for level 4: pages and child journeys come and go.
  'addDetailPage',
  'removeDetailPage',
  'attachChildJourney',
  'detachChildJourney',
];

function build(start: JourneySnapshot, intents: readonly Intent[]): JourneySnapshot {
  return runIntents(start, intents, fixedActor).at(-1)?.after ?? start;
}

/**
 * A snapshot in a workspace of its own, with one service holding just its journey, and every
 * child journey its elements open (rule 12: they exist), each a copy of `child` under that id.
 */
function wrap(snapshot: JourneySnapshot, child: JourneySnapshot): WorkspaceState {
  const { id, serviceId } = snapshot.journey;
  const childIds = new Set(
    Object.values(snapshot.elements).flatMap((element) =>
      element.childJourneyId === undefined || element.childJourneyId === id
        ? []
        : [element.childJourneyId],
    ),
  );
  const journeys: WorkspaceState['journeys'] = {};
  for (const childId of childIds) {
    journeys[childId] = {
      draft: { ...child, journey: { ...child.journey, id: childId } },
      records: emptyRecords(),
    };
  }
  journeys[id] = { draft: snapshot, records: emptyRecords() };
  return {
    services: {
      [serviceId]: { id: serviceId, name: 'A service', audience: 'Everyone', journeyIds: [id] },
    },
    journeys,
    versions: {},
  };
}

const arbSnapshot: fc.Arbitrary<JourneySnapshot> = fc
  .tuple(
    fc.constantFrom(emptyJourneySnapshot, smallJourneySnapshot, richJourneySnapshot),
    arbIntents({ maxLength: MAX_INTENTS, types: LAYOUT_TYPES }),
  )
  .map(([start, intents]) => build(start, intents));

const arbWorkspace: fc.Arbitrary<WorkspaceState> = fc.oneof(
  { arbitrary: fc.constant(seed), weight: 1 },
  {
    arbitrary: fc
      .tuple(arbSnapshot, fc.constantFrom(emptyJourneySnapshot, smallJourneySnapshot))
      .map(([snapshot, child]) => wrap(snapshot, child)),
    weight: 2,
  },
);

const arbViewport = fc.record({
  width: fc.integer({ min: 240, max: 2400 }),
  height: fc.integer({ min: 200, max: 1600 }),
});

// --- Helpers -----------------------------------------------------------------------------------

function must<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) {
    throw new Error(`Expected ${what}.`);
  }
  return value;
}

function onlyService(state: WorkspaceState): { id: Id; journeyIds: Id[] } {
  return must(Object.values(state.services)[0], 'a service');
}

function pickOf<T>(items: readonly T[], pick: number): T | undefined {
  return items.length === 0 ? undefined : items[pick % items.length];
}

function rectIn(layout: LevelLayout, entity: LayoutEntity): Rect | null {
  if (layout.level === 4) {
    // The whole frame stands for the step (DEPTH-CONTRACT 6.1); nothing else is shown.
    return entity.kind === 'element' && entity.elementId === layout.elementId
      ? layout.layout.bounds
      : null;
  }
  return layout.level === 0
    ? serviceEntityRect(layout.layout, entity)
    : gridEntityRect(layout.layout, entity);
}

function hitIn(layout: LevelLayout, world: Point): LayoutEntity | null {
  // Written out here rather than imported, so the oracle doesn't share the code under test.
  const inside = (rect: Rect) =>
    world.x >= rect.x &&
    world.x <= rect.x + rect.width &&
    world.y >= rect.y &&
    world.y <= rect.y + rect.height;
  if (layout.level === 4) {
    return inside(layout.layout.bounds) ? { kind: 'element', elementId: layout.elementId } : null;
  }
  if (layout.level === 0) {
    for (const row of layout.layout.rows) {
      const segment = row.segments.find((box) => inside(box.rect));
      if (segment !== undefined) {
        return { kind: 'segment', journeyId: row.journeyId, stageId: segment.stageId };
      }
    }
    const row = layout.layout.rows.find((box) => inside(box.row));
    return row === undefined ? null : { kind: 'journey', journeyId: row.journeyId };
  }
  const grid = layout.layout;
  const card = grid.cards.find((box) => inside(box.rect));
  if (card !== undefined) {
    return { kind: 'element', elementId: card.elementId };
  }
  const cellBox = grid.cells.find((box) => inside(box.rect));
  if (cellBox !== undefined) {
    return { kind: 'cell', stageId: cellBox.stageId, laneId: cellBox.laneId };
  }
  const column = grid.stages.find((box) => inside(box.header));
  if (column !== undefined) {
    return { kind: 'stage', stageId: column.stageId };
  }
  const row = grid.lanes.find((box) => inside(box.header));
  return row === undefined ? null : { kind: 'lane', laneId: row.laneId };
}

/** What a pointer can be over in a layout, with the world rect a pointer inside it hits. */
function targets(layout: LevelLayout): { entity: LayoutEntity; rect: Rect }[] {
  if (layout.level === 4) {
    // The frame, and the boxes inside it: a pointer anywhere in the frame is over the step.
    const entity: LayoutEntity = { kind: 'element', elementId: layout.elementId };
    const { bounds, header, pages, child } = layout.layout;
    return [
      bounds,
      header,
      ...pages.map((page) => page.rect),
      ...(child ? [child.heading] : []),
    ].map((rect) => ({ entity, rect }));
  }
  if (layout.level === 0) {
    return layout.layout.rows.flatMap((row) => [
      { entity: { kind: 'journey', journeyId: row.journeyId } as LayoutEntity, rect: row.name },
      { entity: { kind: 'journey', journeyId: row.journeyId } as LayoutEntity, rect: row.summary },
      ...row.segments.map((box) => ({
        entity: { kind: 'segment', journeyId: row.journeyId, stageId: box.stageId } as const,
        rect: box.rect,
      })),
    ]);
  }
  const grid = layout.layout;
  return [
    ...grid.cards.map((box) => ({
      entity: { kind: 'element', elementId: box.elementId } as const,
      rect: box.rect,
    })),
    ...grid.cells.map((box) => ({
      entity: { kind: 'cell', stageId: box.stageId, laneId: box.laneId } as const,
      rect: box.rect,
    })),
    ...grid.stages.map((box) => ({
      entity: { kind: 'stage', stageId: box.stageId } as const,
      rect: box.header,
    })),
    ...grid.lanes.map((box) => ({
      entity: { kind: 'lane', laneId: box.laneId } as const,
      rect: box.header,
    })),
  ];
}

/**
 * What a level shows that can be selected or zoomed into: the targets, and the journey below
 * level 0. Level 4 shows its element alone.
 */
function shown(layout: LevelLayout): LayoutEntity[] {
  if (layout.level === 4) {
    return [{ kind: 'element', elementId: layout.elementId }];
  }
  const entities = targets(layout).map((target) => target.entity);
  return layout.level === 0
    ? entities
    : [...entities, { kind: 'journey', journeyId: layout.journeyId }];
}

/**
 * Whether an element has detail to show at level 4, from the contract's words: a detail page of
 * its journey, or a child journey that exists in the workspace (DEPTH-CONTRACT 2.2 and 6.1).
 */
function hasDetail(state: WorkspaceState, journeyId: Id | null, elementId: Id | null): boolean {
  const snapshot = journeyId === null ? undefined : state.journeys[journeyId]?.draft;
  const element = elementId === null ? undefined : snapshot?.elements[elementId];
  if (snapshot === undefined || element === undefined) {
    return false;
  }
  const pages = (element.detailIds ?? []).filter((id) => snapshot.detailPages[id] !== undefined);
  const childId = element.childJourneyId;
  return pages.length > 0 || (childId !== undefined && state.journeys[childId] !== undefined);
}

function centre(rect: Rect): Point {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

function clamp(scale: number, level: Level): number {
  const range = SCALE_RANGE[level];
  return Math.min(range.max, Math.max(range.min, scale));
}

/**
 * The scale `goTo` fits a level at, from 7.4's words: levels 0 and 1 fit the bounds inside the
 * viewport less a 32 px margin at the top and each side, and 86 px at the foot, where the canvas
 * toolbar floats (its 70 px and half a margin, VISUAL-CONTRACT 5.3); levels 2, 3 and 4 use 1.
 * Keyboard zooms land at it.
 */
function fittedScale(layout: LevelLayout, viewport: { width: number; height: number }): number {
  if (layout.level === 0 || layout.level === 1) {
    const { width, height } = layout.layout.bounds;
    return clamp(
      Math.min((viewport.width - 64) / width, (viewport.height - 32 - 86) / height),
      layout.level,
    );
  }
  return clamp(1, layout.level);
}

/**
 * The camera `goTo` fits levels 3 and 4 at, from 7.4's words: scale 1; at level 3 the expanded
 * card's centre at the middle of the room above the toolbar (across the viewport's centre, down
 * between the 32 px margin at the top and the 86 px at the foot); at level 4 the frame centred across where it fits
 * inside the 32 px margins, else 32 px from the left, and 32 px from the top. Keyboard moves
 * between levels 3 and 4 land on it (B75).
 */
function fittedCamera(layout: LevelLayout, viewport: { width: number; height: number }): Camera {
  const margin = 32;
  if (layout.level === 3) {
    const card = must(
      layout.layout.cards.find((box) => box.expanded),
      'the expanded card',
    ).rect;
    return {
      scale: 1,
      x: viewport.width / 2 - (card.x + card.width / 2),
      y: (32 + viewport.height - 86) / 2 - (card.y + card.height / 2),
    };
  }
  if (layout.level !== 4) {
    throw new Error('Only levels 3 and 4 are fitted here.');
  }
  const { bounds } = layout.layout;
  const fits = bounds.width <= viewport.width - 2 * margin;
  return {
    scale: 1,
    x: (fits ? (viewport.width - bounds.width) / 2 : margin) - bounds.x,
    y: margin - bounds.y,
  };
}

function expectFitted(actual: Camera, expected: Camera, what: string): void {
  expect(actual.scale).toBe(expected.scale);
  expectNear({ x: actual.x, y: actual.y }, { x: expected.x, y: expected.y }, what);
}

function near(a: number, b: number, tolerance = TOLERANCE_PX): boolean {
  return Math.abs(a - b) <= tolerance;
}

function expectNear(actual: Point, expected: Point, what: string): void {
  if (!near(actual.x, expected.x) || !near(actual.y, expected.y)) {
    throw new Error(
      `${what}: expected (${expected.x}, ${expected.y}), got (${actual.x}, ${actual.y}).`,
    );
  }
}

function sameEntity(a: LayoutEntity | null, b: LayoutEntity | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

// --- Random views ------------------------------------------------------------------------------

interface ViewPicks {
  level: Level;
  journey: number;
  stage: number;
  element: number;
  /** At level 3, pick among the elements with detail when there are any. */
  detail: boolean;
  scale: number;
  x: number;
  y: number;
  selection: number | null;
  transition: number | null;
}

const arbViewPicks: fc.Arbitrary<ViewPicks> = fc.record({
  level: fc.constantFrom<Level>(0, 1, 2, 3, 4),
  journey: fc.nat(99),
  stage: fc.nat(99),
  element: fc.nat(999),
  detail: fc.boolean(),
  scale: fc.double({ min: 0, max: 1, noNaN: true }),
  x: fc.double({ min: -4000, max: 2000, noNaN: true }),
  y: fc.double({ min: -4000, max: 2000, noNaN: true }),
  selection: fc.option(fc.nat(999)),
  transition: fc.option(fc.integer({ min: 1, max: 9 })),
});

/**
 * The deepest level up to `picks.level` the workspace allows, with a focus picked in it. Level 4
 * picks among the elements with detail, and falls back to level 3 when there are none.
 */
function focusFor(state: WorkspaceState, picks: ViewPicks): { level: Level; focus: Focus } {
  const service = onlyService(state);
  const atService: Focus = {
    serviceId: service.id,
    journeyId: null,
    stageId: null,
    elementId: null,
  };
  const journeyId = pickOf(service.journeyIds, picks.journey);
  const snapshot = journeyId === undefined ? undefined : state.journeys[journeyId]?.draft;
  if (picks.level === 0 || journeyId === undefined || snapshot === undefined) {
    return { level: 0, focus: atService };
  }
  const atJourney = { ...atService, journeyId };
  if (picks.level >= 3) {
    const elements = Object.values(snapshot.elements).sort((a, b) => a.id.localeCompare(b.id));
    const detailed = elements.filter((element) => hasDetail(state, journeyId, element.id));
    const preferDetail = (picks.level === 4 || picks.detail) && detailed.length > 0;
    const element = pickOf(preferDetail ? detailed : elements, picks.element);
    if (element !== undefined) {
      return {
        level: picks.level === 4 && preferDetail ? 4 : 3,
        focus: { ...atJourney, stageId: element.stageId, elementId: element.id },
      };
    }
  }
  const stageId = pickOf(snapshot.journey.stageIds, picks.stage);
  if (picks.level >= 2 && stageId !== undefined) {
    return { level: 2, focus: { ...atJourney, stageId } };
  }
  return { level: 1, focus: atJourney };
}

/**
 * Picks for a view on a step with detail, at level 3 or 4 (by the stage pick, which these
 * levels don't use otherwise). A workspace with no such step gives level 3, or less.
 */
function detailPicks(picks: ViewPicks): ViewPicks {
  return { ...picks, level: picks.stage % 2 === 0 ? 3 : 4, detail: true };
}

function buildView(
  state: WorkspaceState,
  picks: ViewPicks,
  viewport: { width: number; height: number },
): ViewState {
  const { level, focus } = focusFor(state, picks);
  const layout = must(levelLayout(state, level, focus), 'a layout for the picked focus');
  const range = SCALE_RANGE[level];
  const camera: Camera = {
    scale: range.min + picks.scale * (range.max - range.min),
    x: picks.x,
    y: picks.y,
  };
  const selection =
    picks.selection === null ? null : (pickOf(shown(layout), picks.selection) ?? null);
  // A level-0 selection is a journey; at levels 3 and 4 a selected element is the focus one.
  let normalised = selection;
  if (selection?.kind === 'segment') {
    normalised = { kind: 'journey', journeyId: selection.journeyId };
  } else if (selection?.kind === 'element' && level >= 3) {
    normalised = { kind: 'element', elementId: must(focus.elementId, 'a focus element') };
  }
  return {
    level,
    focus,
    selection: normalised,
    camera,
    viewport,
    transition:
      picks.transition === null ? null : { id: picks.transition, from: { level, focus, camera } },
  };
}

/**
 * A pointer inside a random target's screen rect, inside a random card's (so the level changes
 * that need a card come up often), inside the focus element's (the expanded card at level 3, the
 * frame at level 4; elsewhere a random card's), or anywhere in the viewport.
 */
type PointerPick =
  | { kind: 'target' | 'card' | 'focus'; pick: number; u: number; v: number }
  | { kind: 'free'; fx: number; fy: number };

const unit = fc.double({ min: 0, max: 1, noNaN: true });
const arbPointer: fc.Arbitrary<PointerPick> = fc.oneof(
  {
    arbitrary: fc.record({
      kind: fc.constantFrom('target' as const, 'card' as const, 'focus' as const),
      pick: fc.nat(999),
      u: unit,
      v: unit,
    }),
    weight: 5,
  },
  { arbitrary: fc.record({ kind: fc.constant('free' as const), fx: unit, fy: unit }), weight: 1 },
);

function pointerFor(view: ViewState, layout: LevelLayout, pick: PointerPick): Point {
  if (pick.kind === 'free') {
    return { x: pick.fx * view.viewport.width, y: pick.fy * view.viewport.height };
  }
  const all = targets(layout);
  const cards = all.filter((target) => target.entity.kind === 'element');
  const { elementId } = view.focus;
  const focusRect =
    pick.kind === 'focus' && view.level >= 3 && elementId !== null
      ? rectIn(layout, { kind: 'element', elementId })
      : null;
  const target =
    focusRect === null
      ? pickOf(pick.kind !== 'target' && cards.length > 0 ? cards : all, pick.pick)
      : { rect: focusRect };
  if (target === undefined) {
    return { x: view.viewport.width / 2, y: view.viewport.height / 2 };
  }
  const rect = worldRectToScreen(view.camera, target.rect);
  return { x: rect.x + pick.u * rect.width, y: rect.y + pick.v * rect.height };
}

/** Which way a zoom goes: within the range, or past its top or bottom by a random amount. */
type Direction =
  { kind: 'within'; t: number } | { kind: 'up'; over: number } | { kind: 'down'; under: number };

const arbDirection: fc.Arbitrary<Direction> = fc.oneof(
  fc.record({ kind: fc.constant('within' as const), t: unit }),
  fc.record({
    kind: fc.constant('up' as const),
    over: fc.double({ min: 0.001, max: 1.5, noNaN: true }),
  }),
  fc.record({
    kind: fc.constant('down' as const),
    under: fc.double({ min: 0.001, max: 0.9, noNaN: true }),
  }),
);

function factorFor(view: ViewState, direction: Direction): number {
  const range = SCALE_RANGE[view.level];
  const scale = view.camera.scale;
  switch (direction.kind) {
    case 'within':
      return (range.min + direction.t * (range.max - range.min)) / scale;
    case 'up':
      return (range.max / scale) * (1 + direction.over);
    case 'down':
      return (range.min / scale) * (1 - direction.under);
  }
}

// --- The oracle --------------------------------------------------------------------------------

/**
 * The anchor's resolved rects (7.3 step 2), from the contract's words: going from level 0, a
 * segment becomes its stage and a row the journey; going to level 0, an element, cell or stage
 * becomes its stage's segment and a lane the journey; between grids, an element stays an
 * element while the new layout has its card, else its cell, else its stage, else the journey.
 */
function resolveOracle(
  state: WorkspaceState,
  from: LevelLayout,
  to: LevelLayout,
  anchor: LayoutEntity,
): { oldRect: Rect; newRect: Rect } {
  const pair = (a: LayoutEntity, b: LayoutEntity) => ({
    oldRect: must(rectIn(from, a), `the old rect of ${JSON.stringify(a)}`),
    newRect: must(rectIn(to, b), `the new rect of ${JSON.stringify(b)}`),
  });
  if (from.level === 0) {
    if (to.level === 0) {
      throw new Error('No level change stays at level 0.');
    }
    if (anchor.kind === 'segment') {
      return pair(anchor, { kind: 'stage', stageId: anchor.stageId });
    }
    return pair(anchor, anchor);
  }
  const journeyId = from.journeyId;
  const snapshot = must(state.journeys[journeyId], 'the journey').draft;
  const journey: LayoutEntity = { kind: 'journey', journeyId };
  if (to.level === 0) {
    let stageId: Id | null = null;
    if (anchor.kind === 'element') {
      stageId = must(snapshot.elements[anchor.elementId], 'the element').stageId;
    } else if (anchor.kind === 'cell' || anchor.kind === 'stage') {
      stageId = anchor.stageId;
    }
    return stageId === null
      ? pair(journey, journey)
      : pair({ kind: 'stage', stageId }, { kind: 'segment', journeyId, stageId });
  }
  const chain: LayoutEntity[] = [anchor];
  if (anchor.kind === 'element') {
    const element = must(snapshot.elements[anchor.elementId], 'the element');
    chain.push({ kind: 'cell', stageId: element.stageId, laneId: element.laneId });
    chain.push({ kind: 'stage', stageId: element.stageId });
  } else if (anchor.kind === 'cell') {
    chain.push({ kind: 'stage', stageId: anchor.stageId });
  }
  chain.push(journey);
  const found = must(
    chain.find((entity) => rectIn(from, entity) !== null && rectIn(to, entity) !== null),
    'an entity both levels show',
  );
  return pair(found, found);
}

/**
 * The focus as an entity: the anchor on the way out when nothing is under the pointer, the
 * focus element at levels 3 and 4.
 */
function focusEntity(view: ViewState): LayoutEntity {
  const { focus } = view;
  switch (view.level) {
    case 3:
    case 4:
      return { kind: 'element', elementId: must(focus.elementId, 'a focus element') };
    case 2:
      return { kind: 'stage', stageId: must(focus.stageId, 'a focus stage') };
    default:
      return { kind: 'journey', journeyId: must(focus.journeyId, 'a focus journey') };
  }
}

function expectTransition(before: ViewState, after: ViewState): void {
  expect(after.transition).toStrictEqual({
    id: (before.transition?.id ?? 0) + 1,
    from: { level: before.level, focus: before.focus, camera: before.camera },
  });
}

// --- Invariants --------------------------------------------------------------------------------

/**
 * What every view must satisfy: a camera inside its level's range, a focus with exactly the
 * fields its level uses, all of which exist (at level 4, an element with detail), a selection
 * the level shows (so it exists), and a URL that gives back the level and focus.
 */
function expectValid(state: WorkspaceState, view: ViewState): void {
  const range = SCALE_RANGE[view.level];
  const { camera, focus } = view;
  expect(Number.isFinite(camera.x) && Number.isFinite(camera.y)).toBe(true);
  expect(camera.scale).toBeGreaterThanOrEqual(range.min);
  expect(camera.scale).toBeLessThanOrEqual(range.max);
  expect(focus.journeyId === null).toBe(view.level < 1);
  expect(focus.stageId === null).toBe(view.level < 2);
  expect(focus.elementId === null).toBe(view.level < 3);
  const service = onlyService(state);
  expect(focus.serviceId).toBe(service.id);
  if (focus.journeyId !== null) {
    expect(service.journeyIds).toContain(focus.journeyId);
  }
  const layout = must(levelLayout(state, view.level, focus), 'a layout for the focus');
  if (view.level === 4) {
    expect(hasDetail(state, focus.journeyId, focus.elementId)).toBe(true);
    expect(layout.level === 4 && layout.elementId).toBe(focus.elementId);
  }
  if (view.selection !== null) {
    expect(rectIn(layout, view.selection)).not.toBeNull();
    if (view.level === 0) {
      expect(view.selection.kind).toBe('journey');
    }
    if (view.level >= 3 && view.selection.kind === 'element') {
      expect(view.selection.elementId).toBe(focus.elementId);
    }
  }
  const url = parseUrl(formatUrl(view));
  expect(url.level).toBe(view.level);
  expect({
    serviceId: url.serviceId ?? null,
    journeyId: url.journeyId ?? null,
    stageId: url.stageId ?? null,
    elementId: url.elementId ?? null,
  }).toStrictEqual(focus);
}

// --- The checks --------------------------------------------------------------------------------

type Counts = Record<string, number>;

function count(counts: Counts, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1;
}

/**
 * zoomAt against the contract (7.2, 7.3): the level it should go to; within the range or on a
 * clamp, the world point under the pointer stays; on a level change, the new focus, selection
 * and transition, the scale, and the pointer's relative place inside the resolved entity.
 */
function checkZoomAt(
  state: WorkspaceState,
  view: ViewState,
  factor: number,
  point: Point,
  counts: Counts,
): ViewState {
  const after = zoomAt(view, state, factor, point);
  expectValid(state, after);
  const range = SCALE_RANGE[view.level];
  const scale = view.camera.scale * factor;
  const from = must(levelLayout(state, view.level, view.focus), 'the old layout');
  const world = screenToWorld(view.camera, point);
  const hit = hitIn(from, world);

  let level: Level = view.level;
  if (scale > range.max) {
    if (
      (view.level === 0 && (hit?.kind === 'segment' || hit?.kind === 'journey')) ||
      (view.level === 1 &&
        (hit?.kind === 'element' || hit?.kind === 'cell' || hit?.kind === 'stage')) ||
      (view.level === 2 && hit?.kind === 'element') ||
      (view.level === 3 &&
        hit?.kind === 'element' &&
        hit.elementId === view.focus.elementId &&
        hasDetail(state, view.focus.journeyId, hit.elementId))
    ) {
      level = (view.level + 1) as Level;
    }
  } else if (scale < range.min && view.level > 0) {
    level = (view.level - 1) as Level;
  }
  expect(after.level).toBe(level);

  if (level === view.level) {
    count(counts, scale > range.max ? 'clamp top' : scale < range.min ? 'clamp bottom' : 'within');
    expect(after.camera.scale).toBe(clamp(scale, view.level));
    expectNear(worldToScreen(after.camera, world), point, 'the world point under the pointer');
    expect(after.focus).toBe(view.focus);
    expect(after.selection).toBe(view.selection);
    expect(after.transition).toBe(view.transition);
    return after;
  }

  count(counts, `${view.level}→${level}`);
  expectTransition(view, after);
  const to = must(levelLayout(state, after.level, after.focus), 'the new layout');
  const anchor = hit ?? focusEntity(view);
  const { oldRect, newRect } = resolveOracle(state, from, to, anchor);
  const old = worldRectToScreen(view.camera, oldRect);
  const next = worldRectToScreen(after.camera, newRect);
  const u = (point.x - old.x) / old.width;
  const v = (point.y - old.y) / old.height;
  expectNear(
    { x: next.x + u * next.width, y: next.y + v * next.height },
    point,
    `the anchor rule for ${view.level}→${level} over ${JSON.stringify(anchor)}`,
  );
  expect(after.camera.scale).toBeCloseTo(
    clamp((scale * oldRect.width) / newRect.width, after.level),
    9,
  );

  // The new focus and selection (7.2, 7.4).
  const { focus } = view;
  const snapshot = focus.journeyId === null ? undefined : state.journeys[focus.journeyId]?.draft;
  switch (`${view.level}→${level}`) {
    case '0→1': {
      if (hit?.kind !== 'segment' && hit?.kind !== 'journey') {
        throw new Error('Expected a segment or a journey under the pointer.');
      }
      expect(after.focus).toStrictEqual({ ...focus, journeyId: hit.journeyId });
      expect(after.selection).toStrictEqual(
        hit.kind === 'segment' ? { kind: 'stage', stageId: hit.stageId } : hit,
      );
      break;
    }
    case '1→2': {
      const stageId =
        hit?.kind === 'element'
          ? must(snapshot?.elements[hit.elementId], 'the element').stageId
          : hit?.kind === 'cell' || hit?.kind === 'stage'
            ? hit.stageId
            : null;
      expect(after.focus).toStrictEqual({ ...focus, stageId });
      expect(after.selection).toStrictEqual(hit);
      break;
    }
    case '2→3': {
      expect(after.focus).toStrictEqual({
        ...focus,
        elementId: hit?.kind === 'element' ? hit.elementId : null,
      });
      expect(after.selection).toStrictEqual(hit);
      break;
    }
    case '3→4':
    case '4→3':
      // Level 4 has level 3's focus, and the element is selected either side.
      expect(after.focus).toStrictEqual(focus);
      expect(after.selection).toStrictEqual({ kind: 'element', elementId: focus.elementId });
      break;
    case '3→2':
      expect(after.focus).toStrictEqual({ ...focus, elementId: null });
      expect(after.selection).toStrictEqual({ kind: 'element', elementId: focus.elementId });
      break;
    case '2→1':
      expect(after.focus).toStrictEqual({ ...focus, stageId: null });
      expect(after.selection).toStrictEqual(view.selection);
      break;
    case '1→0':
      expect(after.focus).toStrictEqual({ ...focus, journeyId: null });
      expect(after.selection).toStrictEqual({ kind: 'journey', journeyId: focus.journeyId });
      break;
  }
  return after;
}

/** zoomInto against 7.4 and 7.3: where it goes, and the resolved entity's centre staying put. */
function checkZoomInto(
  state: WorkspaceState,
  view: ViewState,
  entity: LayoutEntity | undefined,
  counts: Counts,
): ViewState {
  const after = zoomInto(view, state, entity);
  expectValid(state, after);
  const target = entity ?? view.selection;
  const from = must(levelLayout(state, view.level, view.focus), 'the old layout');
  let level: Level = view.level;
  if (target !== null && rectIn(from, target) !== null) {
    if (view.level === 0 && (target.kind === 'journey' || target.kind === 'segment')) {
      level = 1;
    } else if (view.level === 1 && (target.kind === 'stage' || target.kind === 'cell')) {
      level = 2;
    } else if ((view.level === 1 || view.level === 2) && target.kind === 'element') {
      level = 3;
    } else if (
      view.level === 3 &&
      target.kind === 'element' &&
      target.elementId === view.focus.elementId &&
      hasDetail(state, view.focus.journeyId, target.elementId)
    ) {
      level = 4;
    }
  }
  if (level === view.level || target === null) {
    expect(after).toBe(view);
    return after;
  }
  count(counts, `into ${view.level}→${level}`);
  expect(after.level).toBe(level);
  expectTransition(view, after);
  expect(after.selection).toStrictEqual(
    target.kind === 'segment' ? { kind: 'stage', stageId: target.stageId } : target,
  );
  const to = must(levelLayout(state, after.level, after.focus), 'the new layout');
  if (target.kind === 'journey') {
    // A row opens the whole grid: fitted as the breadcrumb fits it, not anchored (7.4).
    expect(after.camera).toStrictEqual(
      goTo(view, state, 1, { journeyId: target.journeyId }).camera,
    );
    return after;
  }
  if (level === 4) {
    // A step's detail opens fitted, at its header, not anchored (B75).
    expect(after.focus).toStrictEqual(view.focus);
    expectFitted(after.camera, fittedCamera(to, after.viewport), 'the camera going 3→4');
    return after;
  }
  const { oldRect, newRect } = resolveOracle(state, from, to, target);
  expectNear(
    centre(worldRectToScreen(after.camera, newRect)),
    centre(worldRectToScreen(view.camera, oldRect)),
    `the centre of ${JSON.stringify(target)} going ${view.level}→${level}`,
  );
  expect(after.camera.scale).toBeCloseTo(fittedScale(to, after.viewport), 9);
  return after;
}

/** zoomOut against 7.4 and 7.3: one level out, anchored on the focus, its centre staying put. */
function checkZoomOut(state: WorkspaceState, view: ViewState, counts: Counts): ViewState {
  const after = zoomOut(view, state);
  expectValid(state, after);
  if (view.level === 0) {
    expect(after).toBe(view);
    return after;
  }
  const level = (view.level - 1) as Level;
  count(counts, `out ${view.level}→${level}`);
  expect(after.level).toBe(level);
  expectTransition(view, after);
  const from = must(levelLayout(state, view.level, view.focus), 'the old layout');
  const to = must(levelLayout(state, after.level, after.focus), 'the new layout');
  if (view.level === 4) {
    // Esc fits the step's level 3, so its card is back on screen however far it was (B75).
    expect(after.focus).toStrictEqual(view.focus);
    expectFitted(after.camera, fittedCamera(to, after.viewport), 'the camera going 4→3');
  } else {
    const { oldRect, newRect } = resolveOracle(state, from, to, focusEntity(view));
    expectNear(
      centre(worldRectToScreen(after.camera, newRect)),
      centre(worldRectToScreen(view.camera, oldRect)),
      `the centre of the focus going ${view.level}→${level}`,
    );
    expect(after.camera.scale).toBeCloseTo(fittedScale(to, after.viewport), 9);
  }
  const expected =
    view.level >= 3
      ? { kind: 'element', elementId: view.focus.elementId }
      : view.level === 2
        ? view.selection
        : { kind: 'journey', journeyId: view.focus.journeyId };
  expect(after.selection).toStrictEqual(expected);
  return after;
}

/** The functions that must give back the very same view when nothing changes. */
function expectUnchanged(state: WorkspaceState, view: ViewState): void {
  expect(reconcile(view, state, state)).toBe(view);
  expect(select(view, state, view.selection)).toBe(view);
  expect(zoomAt(view, state, 1, { x: 10, y: 10 })).toBe(view);
  expect(panBy(view, 0, 0)).toBe(view);
  expect(setViewport(view, { ...view.viewport })).toBe(view);
  const fitted = goTo(view, state, view.level, {});
  expect(goTo(fitted, state, fitted.level, {})).toBe(fitted);
  if (view.transition !== null) {
    expect(endTransition(view, view.transition.id + 1)).toBe(view);
  }
}

function report(name: string, counts: Counts, keys: readonly string[]): void {
  const line = keys.map((key) => `${key}: ${counts[key] ?? 0}`).join(', ');
  console.info(`[view properties] ${name}: ${line}`);
  for (const key of keys) {
    expect(counts[key] ?? 0, `${name}: ${key}`).toBeGreaterThanOrEqual(MIN_CHANGES);
  }
}

// --- The properties ----------------------------------------------------------------------------

const ZOOM_AT_KEYS = ['0→1', '1→2', '2→3', '3→4', '4→3', '3→2', '2→1', '1→0'] as const;
const KEYBOARD_KEYS = [
  'into 0→1',
  'into 1→2',
  'into 1→3',
  'into 2→3',
  'into 3→4',
  'out 4→3',
  'out 3→2',
  'out 2→1',
  'out 1→0',
] as const;

describe('zoom properties', () => {
  const sequenceCounts: Counts = {};

  afterAll(() => {
    console.info(
      `[view properties] sequences: ${Object.entries(sequenceCounts)
        .map(([key, value]) => `${key}: ${value}`)
        .join(', ')}`,
    );
  });

  it(
    'zoomAt keeps the pointer in place across every level change, and clamps where it must',
    () => {
      const zoomCounts: Counts = {};
      fc.assert(
        fc.property(
          arbWorkspace,
          arbViewport,
          fc.array(fc.tuple(arbViewPicks, arbPointer, arbDirection), {
            minLength: CASES_PER_RUN,
            maxLength: CASES_PER_RUN,
          }),
          fc.array(fc.tuple(arbViewPicks, arbPointer, arbDirection), {
            minLength: DETAIL_CASES_PER_RUN,
            maxLength: DETAIL_CASES_PER_RUN,
          }),
          (state, viewport, cases, detailCases) => {
            // The detail cases point at the focus element (the expanded card, or the frame),
            // or anywhere in the viewport.
            const onDetail = detailCases.map(
              ([picks, pointer, direction]) =>
                [
                  detailPicks(picks),
                  pointer.kind === 'free' ? pointer : { ...pointer, kind: 'focus' as const },
                  direction,
                ] as const,
            );
            for (const [picks, pointer, direction] of [...cases, ...onDetail]) {
              const view = buildView(state, picks, viewport);
              expectValid(state, view);
              const layout = must(levelLayout(state, view.level, view.focus), 'a layout');
              const point = pointerFor(view, layout, pointer);
              checkZoomAt(state, view, factorFor(view, direction), point, zoomCounts);
            }
          },
        ),
        { numRuns: RUNS },
      );
      report('zoomAt', zoomCounts, [...ZOOM_AT_KEYS, 'clamp top', 'clamp bottom', 'within']);
    },
    TIMEOUT_MS,
  );

  it(
    "zoomInto and zoomOut keep the resolved entity's screen centre in place, or fit where they must",
    () => {
      const keyboardCounts: Counts = {};
      fc.assert(
        fc.property(
          arbWorkspace,
          arbViewport,
          fc.array(fc.tuple(arbViewPicks, fc.option(fc.nat(999))), {
            minLength: CASES_PER_RUN,
            maxLength: CASES_PER_RUN,
          }),
          fc.array(fc.tuple(arbViewPicks, fc.option(fc.nat(999))), {
            minLength: DETAIL_CASES_PER_RUN,
            maxLength: DETAIL_CASES_PER_RUN,
          }),
          (state, viewport, cases, detailCases) => {
            for (const [picks, entityPick] of cases) {
              const view = buildView(state, picks, viewport);
              const layout = must(levelLayout(state, view.level, view.focus), 'a layout');
              const entity = entityPick === null ? undefined : pickOf(shown(layout), entityPick);
              checkZoomInto(state, view, entity, keyboardCounts);
              checkZoomOut(state, view, keyboardCounts);
            }
            // On a step with detail: the open-detail button zooms into the focus element, and
            // Enter's default zooms into the selection.
            for (const [picks, entityPick] of detailCases) {
              const view = buildView(state, detailPicks(picks), viewport);
              const { elementId } = view.focus;
              const entity: LayoutEntity | undefined =
                entityPick === null || elementId === null
                  ? undefined
                  : { kind: 'element', elementId };
              checkZoomInto(state, view, entity, keyboardCounts);
              checkZoomOut(state, view, keyboardCounts);
            }
          },
        ),
        { numRuns: RUNS },
      );
      report('keyboard', keyboardCounts, KEYBOARD_KEYS);
    },
    TIMEOUT_MS,
  );

  // --- Sequences ---------------------------------------------------------------------------------

  type Op =
    | { op: 'zoomAt'; deltaY: number; pointer: PointerPick }
    | { op: 'zoomInto'; pick: number | null }
    | { op: 'zoomOut' }
    | { op: 'select'; pick: number | null }
    | { op: 'goTo'; picks: ViewPicks }
    | { op: 'pan'; dx: number; dy: number }
    | { op: 'viewport'; width: number; height: number }
    | { op: 'end'; stale: boolean };

  const arbOp: fc.Arbitrary<Op> = fc.oneof(
    {
      arbitrary: fc.record({
        op: fc.constant('zoomAt' as const),
        // A wheel step (factor exp(−deltaY × 0.002)), from a small nudge to a big jump.
        deltaY: fc.integer({ min: -900, max: 900 }),
        pointer: arbPointer,
      }),
      weight: 5,
    },
    {
      arbitrary: fc.record({ op: fc.constant('zoomInto' as const), pick: fc.option(fc.nat(999)) }),
      weight: 2,
    },
    { arbitrary: fc.record({ op: fc.constant('zoomOut' as const) }), weight: 1 },
    {
      arbitrary: fc.record({ op: fc.constant('select' as const), pick: fc.option(fc.nat(999)) }),
      weight: 3,
    },
    { arbitrary: fc.record({ op: fc.constant('goTo' as const), picks: arbViewPicks }), weight: 1 },
    {
      arbitrary: fc.record({
        op: fc.constant('pan' as const),
        dx: fc.integer({ min: -500, max: 500 }),
        dy: fc.integer({ min: -500, max: 500 }),
      }),
      weight: 1,
    },
    {
      arbitrary: fc.record({
        op: fc.constant('viewport' as const),
        width: fc.integer({ min: 240, max: 2400 }),
        height: fc.integer({ min: 200, max: 1600 }),
      }),
      weight: 1,
    },
    { arbitrary: fc.record({ op: fc.constant('end' as const), stale: fc.boolean() }), weight: 1 },
  );

  /** Everything `select` can be asked for: all the journey holds, not just the focus stage. */
  function selectable(state: WorkspaceState, view: ViewState): LayoutEntity[] {
    const service = onlyService(state);
    if (view.level === 0) {
      return service.journeyIds.flatMap((journeyId): LayoutEntity[] => {
        const snapshot = state.journeys[journeyId]?.draft;
        return snapshot === undefined
          ? []
          : [
              { kind: 'journey', journeyId },
              ...snapshot.journey.stageIds.map((stageId): LayoutEntity => ({
                kind: 'segment',
                journeyId,
                stageId,
              })),
            ];
      });
    }
    const snapshot = must(
      view.focus.journeyId === null ? undefined : state.journeys[view.focus.journeyId],
      'the focus journey',
    ).draft;
    const { stageIds, laneIds } = snapshot.journey;
    return [
      ...Object.keys(snapshot.elements)
        .sort()
        .map((elementId): LayoutEntity => ({ kind: 'element', elementId })),
      ...stageIds.flatMap((stageId) =>
        laneIds.map((laneId): LayoutEntity => ({ kind: 'cell', stageId, laneId })),
      ),
      ...stageIds.map((stageId): LayoutEntity => ({ kind: 'stage', stageId })),
      ...laneIds.map((laneId): LayoutEntity => ({ kind: 'lane', laneId })),
      { kind: 'journey', journeyId: snapshot.journey.id },
    ];
  }

  function step(state: WorkspaceState, view: ViewState, op: Op): ViewState {
    const layout = must(levelLayout(state, view.level, view.focus), 'a layout');
    switch (op.op) {
      case 'zoomAt':
        return checkZoomAt(
          state,
          view,
          Math.exp(-op.deltaY * 0.002),
          pointerFor(view, layout, op.pointer),
          sequenceCounts,
        );
      case 'zoomInto':
        return checkZoomInto(
          state,
          view,
          op.pick === null ? undefined : pickOf(shown(layout), op.pick),
          sequenceCounts,
        );
      case 'zoomOut':
        return checkZoomOut(state, view, sequenceCounts);
      case 'select': {
        const entity = op.pick === null ? null : (pickOf(selectable(state, view), op.pick) ?? null);
        const after = select(view, state, entity);
        expectValid(state, after);
        expect(after.camera).toBe(view.camera);
        if (after.level !== view.level || after.focus !== view.focus) {
          count(sequenceCounts, after.level !== view.level ? 'select level' : 'select focus');
          expectTransition(view, after);
        } else {
          expect(after.transition).toBe(view.transition);
        }
        return after;
      }
      case 'goTo': {
        const target = focusFor(state, op.picks);
        const after = goTo(view, state, target.level, target.focus);
        expectValid(state, after);
        expect(after.level).toBe(target.level);
        expect(after.focus).toStrictEqual(target.focus);
        return after;
      }
      case 'pan': {
        const after = panBy(view, op.dx, op.dy);
        expectValid(state, after);
        return after;
      }
      case 'viewport':
        return setViewport(view, { width: op.width, height: op.height });
      case 'end': {
        const id = view.transition === null ? 1 : view.transition.id + (op.stale ? -1 : 0);
        const after = endTransition(view, id);
        if (view.transition !== null && !op.stale) {
          expect(after.transition).toBeNull();
        } else {
          expect(after).toBe(view);
        }
        return after;
      }
    }
  }

  /** A change to the workspace: more intents on one journey, or the journey or service gone. */
  type Change =
    { kind: 'intents'; intents: Intent[] } | { kind: 'drop journey' } | { kind: 'drop all' };

  const arbChange: fc.Arbitrary<Change> = fc.oneof(
    {
      arbitrary: fc.record({
        kind: fc.constant('intents' as const),
        intents: arbIntents({
          minLength: 1,
          maxLength: 8,
          types: [
            'removeElement',
            'removeStage',
            'removeLane',
            'moveElement',
            'moveStage',
            'addElement',
            'removeDetailPage',
            'detachChildJourney',
          ],
        }).map((intents) => intents.map((intent, index) => ({ ...intent, seed: 50_000 + index }))),
      }),
      weight: 8,
    },
    { arbitrary: fc.constant({ kind: 'drop journey' as const }), weight: 1 },
    { arbitrary: fc.constant({ kind: 'drop all' as const }), weight: 1 },
  );

  function changed(state: WorkspaceState, view: ViewState, change: Change): WorkspaceState {
    const service = onlyService(state);
    const journeyId = view.focus.journeyId ?? service.journeyIds[0];
    const current = journeyId === undefined ? undefined : state.journeys[journeyId];
    if (change.kind === 'drop all') {
      return { services: {}, journeys: {}, versions: {} };
    }
    if (journeyId === undefined || current === undefined) {
      return state;
    }
    if (change.kind === 'drop journey') {
      return {
        services: {
          [service.id]: {
            ...must(state.services[service.id], 'the service'),
            journeyIds: service.journeyIds.filter((id) => id !== journeyId),
          },
        },
        journeys: Object.fromEntries(
          Object.entries(state.journeys).filter(([id]) => id !== journeyId),
        ),
        versions: state.versions,
      };
    }
    const draft = build(current.draft, change.intents);
    return draft === current.draft
      ? state
      : { ...state, journeys: { ...state.journeys, [journeyId]: { ...current, draft } } };
  }

  /** reconcile against 7.4: where the view goes when what it shows is gone. */
  function checkReconcile(previous: WorkspaceState, next: WorkspaceState, view: ViewState): void {
    const after = reconcile(view, next, previous);
    const services = Object.values(next.services);
    if (services.length === 0) {
      expect(after.level).toBe(0);
      expect(after.focus).toStrictEqual({
        serviceId: null,
        journeyId: null,
        stageId: null,
        elementId: null,
      });
      expect(after.selection).toBeNull();
      count(sequenceCounts, 'reconcile empty');
      return;
    }
    expectValid(next, after);
    const { focus } = view;
    const snapshot =
      focus.journeyId !== null && onlyService(next).journeyIds.includes(focus.journeyId)
        ? next.journeys[focus.journeyId]?.draft
        : undefined;
    let expected: Level = view.level;
    if (view.level >= 1 && snapshot === undefined) {
      expected = 0;
    } else if (
      view.level >= 2 &&
      (focus.stageId === null || snapshot?.stages[focus.stageId] === undefined)
    ) {
      expected = 1;
    } else if (
      view.level >= 3 &&
      (focus.elementId === null || snapshot?.elements[focus.elementId] === undefined)
    ) {
      expected = 2;
      const old = must(
        previous.journeys[must(focus.journeyId, 'a journey')]?.draft.elements[
          must(focus.elementId, 'an element')
        ],
        'the old element',
      );
      const cellExists = snapshot?.lanes[old.laneId] !== undefined;
      expect(after.selection).toStrictEqual(
        cellExists
          ? { kind: 'cell', stageId: old.stageId, laneId: old.laneId }
          : { kind: 'stage', stageId: old.stageId },
      );
    } else if (view.level === 4 && !hasDetail(next, focus.journeyId, focus.elementId)) {
      // Its detail is gone: back to the step at level 3, selected (DEPTH-CONTRACT 6.1).
      expected = 3;
      expect(after.focus.elementId).toBe(focus.elementId);
      expect(after.selection).toStrictEqual({ kind: 'element', elementId: focus.elementId });
    }
    expect(after.level).toBe(expected);
    if (expected !== view.level) {
      count(sequenceCounts, `reconcile ${view.level}→${expected}`);
      expectTransition(view, after);
    } else if (view.selection !== null && !sameEntity(after.selection, view.selection)) {
      count(sequenceCounts, 'reconcile selection');
    }
    expectUnchanged(next, after);
  }

  it(
    'random sequences of view changes keep every view valid, and reconcile keeps it valid after any change',
    () => {
      fc.assert(
        fc.property(
          arbWorkspace,
          arbViewport,
          fc.record({ picks: arbViewPicks, url: fc.boolean() }),
          fc.array(arbOp, { minLength: 1, maxLength: 24 }),
          arbChange,
          (state, viewport, start, ops, change) => {
            const target = focusFor(state, start.picks);
            let view = initialView(
              state,
              start.url
                ? parseUrl(
                    formatUrl({
                      ...initialView(state, { level: 0 }, viewport),
                      level: target.level,
                      focus: target.focus,
                    }),
                  )
                : { level: target.level },
              viewport,
            );
            expectValid(state, view);
            expectUnchanged(state, view);
            for (const op of ops) {
              view = step(state, view, op);
              expectValid(state, view);
              expectUnchanged(state, view);
            }
            checkReconcile(state, changed(state, view, change), view);
          },
        ),
        { numRuns: RUNS },
      );
    },
    TIMEOUT_MS,
  );

  // --- Reconciling after removals ----------------------------------------------------------------

  /** A change aimed at exactly what a view depends on. */
  type Removal =
    | 'focus element'
    | 'focus element lane'
    | 'focus element detail'
    | 'focus stage'
    | 'selected element'
    | 'move focus element'
    | 'move selected element'
    | 'journey';

  const REMOVALS: readonly Removal[] = [
    'focus element',
    'focus element lane',
    'focus element detail',
    'focus stage',
    'selected element',
    'move focus element',
    'move selected element',
    'journey',
  ];

  /** The level each change needs at least; moving the selected element is a level-2 change. */
  const LEVEL_FOR: Record<Removal, Level> = {
    'focus element': 3,
    'focus element lane': 3,
    'focus element detail': 4,
    'focus stage': 2,
    'selected element': 1,
    'move focus element': 3,
    'move selected element': 2,
    journey: 1,
  };

  /**
   * The commands for a change, `'drop'` to drop the focus journey, or `null` when it can't
   * apply. Taking a step's detail away removes each of its pages and detaches its child journey.
   */
  function commandsFor(
    state: WorkspaceState,
    view: ViewState,
    removal: Removal,
    pick: number,
  ): AnyCommand[] | 'drop' | null {
    if (removal === 'journey') {
      return view.level < LEVEL_FOR[removal] ? null : 'drop';
    }
    const { focus } = view;
    const snapshot = focus.journeyId === null ? undefined : state.journeys[focus.journeyId]?.draft;
    const focusElement = focus.elementId === null ? undefined : snapshot?.elements[focus.elementId];
    if (removal === 'focus element detail') {
      if (view.level < 4 || focusElement === undefined) {
        return null;
      }
      return [
        ...(focusElement.detailIds ?? []).map((pageId): AnyCommand => ({
          type: 'removeDetailPage',
          pageId,
        })),
        ...(focusElement.childJourneyId === undefined
          ? []
          : [{ type: 'detachChildJourney', elementId: focusElement.id } satisfies AnyCommand]),
      ];
    }
    const command = commandFor(state, view, removal, pick);
    return command === null ? null : [command];
  }

  /** The one command for a change other than taking detail away or dropping the journey. */
  function commandFor(
    state: WorkspaceState,
    view: ViewState,
    removal: Exclude<Removal, 'focus element detail' | 'journey'>,
    pick: number,
  ): AnyCommand | null {
    const { focus } = view;
    const snapshot = focus.journeyId === null ? undefined : state.journeys[focus.journeyId]?.draft;
    if (snapshot === undefined || view.level < LEVEL_FOR[removal]) {
      return null;
    }
    const focusElement = focus.elementId === null ? undefined : snapshot.elements[focus.elementId];
    const selected =
      view.selection?.kind === 'element' ? snapshot.elements[view.selection.elementId] : undefined;
    const otherStage = pickOf(
      snapshot.journey.stageIds.filter((stageId) => stageId !== focus.stageId),
      pick,
    );
    switch (removal) {
      case 'focus element':
        return focusElement === undefined
          ? null
          : { type: 'removeElement', elementId: focusElement.id };
      case 'focus element lane':
        return focusElement === undefined
          ? null
          : { type: 'removeLane', laneId: focusElement.laneId, cascade: true };
      case 'focus stage':
        return focus.stageId === null
          ? null
          : { type: 'removeStage', stageId: focus.stageId, cascade: true };
      case 'selected element':
        return selected === undefined ? null : { type: 'removeElement', elementId: selected.id };
      case 'move focus element':
      case 'move selected element': {
        const moving = removal === 'move focus element' ? focusElement : selected;
        if (moving === undefined || otherStage === undefined) {
          return null;
        }
        return {
          type: 'moveElement',
          elementId: moving.id,
          stageId: otherStage,
          laneId: moving.laneId,
          slot: 0,
        };
      }
    }
  }

  /** What `reconcile` must do for each change (7.4, and DEPTH-CONTRACT 6.1 at level 4). */
  function expectReconciled(
    view: ViewState,
    after: ViewState,
    next: WorkspaceState,
    old: JourneySnapshot,
    removal: Removal,
    commands: AnyCommand[] | 'drop',
  ): void {
    const { focus } = view;
    const oldFocusElement = focus.elementId === null ? undefined : old.elements[focus.elementId];
    switch (removal) {
      case 'focus element': {
        const element = must(oldFocusElement, 'the old focus element');
        expect(after.level).toBe(2);
        expect(after.focus).toStrictEqual({ ...focus, elementId: null });
        expect(after.selection).toStrictEqual({
          kind: 'cell',
          stageId: element.stageId,
          laneId: element.laneId,
        });
        expectTransition(view, after);
        return;
      }
      case 'focus element lane':
        expect(after.level).toBe(2);
        expect(after.selection).toStrictEqual({ kind: 'stage', stageId: focus.stageId });
        return;
      case 'focus element detail':
        // Back to the step, fitted as the breadcrumb would fit it.
        expect(after.level).toBe(3);
        expect(after.focus).toStrictEqual(focus);
        expect(after.selection).toStrictEqual({ kind: 'element', elementId: focus.elementId });
        expect(after.camera).toStrictEqual(goTo(after, next, 3, {}).camera);
        expectTransition(view, after);
        return;
      case 'focus stage': {
        expect(after.level).toBe(1);
        expect(after.focus).toStrictEqual({ ...focus, stageId: null, elementId: null });
        const kept = view.selection?.kind === 'lane' || view.selection?.kind === 'journey';
        expect(after.selection).toStrictEqual(kept ? view.selection : null);
        expect(after.camera).toStrictEqual(goTo(after, next, 1, {}).camera);
        return;
      }
      case 'selected element': {
        const selected = must(
          view.selection?.kind === 'element' ? old.elements[view.selection.elementId] : undefined,
          'the selected element',
        );
        expect(after.level).toBe(view.level >= 3 ? 2 : view.level);
        expect(after.selection).toStrictEqual({
          kind: 'cell',
          stageId: selected.stageId,
          laneId: selected.laneId,
        });
        return;
      }
      case 'move focus element':
      case 'move selected element': {
        const command = commands === 'drop' ? undefined : commands[0];
        if (command?.type !== 'moveElement') {
          throw new Error('Expected a move.');
        }
        expect(after.level).toBe(view.level);
        expect(after.focus.stageId).toBe(command.stageId);
        expect(after.camera).toBe(view.camera);
        if (view.level === 4) {
          // The frame doesn't change with the stage: the focus follows quietly.
          expect(after.selection).toBe(view.selection);
          expect(after.transition).toBe(view.transition);
          return;
        }
        expect(after.selection).toStrictEqual({ kind: 'element', elementId: command.elementId });
        expectTransition(view, after);
        return;
      }
      case 'journey':
        expect(after.level).toBe(0);
        expect(after.selection).toBeNull();
        expectTransition(view, after);
        return;
    }
  }

  it(
    'reconcile follows the contract when what the view shows is removed or moved',
    () => {
      const counts: Counts = {};
      fc.assert(
        fc.property(
          arbWorkspace,
          arbViewport,
          fc.array(fc.tuple(arbViewPicks, fc.constantFrom(...REMOVALS), fc.nat(99)), {
            minLength: CASES_PER_RUN,
            maxLength: CASES_PER_RUN,
          }),
          (state, viewport, cases) => {
            for (const [picks, removal, pick] of cases) {
              const level =
                removal === 'move selected element'
                  ? 2
                  : (Math.max(picks.level, LEVEL_FOR[removal]) as Level);
              let view = buildView(state, { ...picks, level }, viewport);
              if (removal === 'selected element' || removal === 'move selected element') {
                // Select an element: the focus one at levels 3 and 4, any card otherwise.
                const layout = must(levelLayout(state, view.level, view.focus), 'a layout');
                const cards = targets(layout).filter((target) => target.entity.kind === 'element');
                const card: LayoutEntity | undefined =
                  view.level >= 3 && view.focus.elementId !== null
                    ? { kind: 'element', elementId: view.focus.elementId }
                    : pickOf(cards, pick)?.entity;
                view = { ...view, selection: card ?? null };
              }
              expectValid(state, view);
              const commands = commandsFor(state, view, removal, pick);
              const journeyId = view.focus.journeyId;
              if (commands === null || journeyId === null) {
                count(counts, 'not applicable');
                continue;
              }
              let next: WorkspaceState;
              if (commands === 'drop') {
                next = changed(state, view, { kind: 'drop journey' });
              } else {
                const result = applyToWorkspace(state, journeyId, commands, LOCAL_USER);
                if (!result.ok) {
                  count(counts, 'rejected');
                  continue;
                }
                next = result.state;
              }
              count(counts, removal);
              const after = reconcile(view, next, state);
              expectValid(next, after);
              expectUnchanged(next, after);
              const old = must(state.journeys[journeyId], 'the journey').draft;
              expectReconciled(view, after, next, old, removal, commands);
            }
          },
        ),
        { numRuns: RUNS },
      );
      report('reconcile', counts, REMOVALS);
    },
    TIMEOUT_MS,
  );
});
