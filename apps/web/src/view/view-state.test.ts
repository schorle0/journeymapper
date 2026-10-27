import {
  applyToWorkspace,
  detailEntityRect,
  gridEntityRect,
  LEVEL_METRICS,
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
import { describe, expect, it } from 'vitest';

import { seedWorkspace } from '../test/seed-state';
import {
  endTransition,
  FIT_MARGIN,
  FIT_MARGIN_BOTTOM,
  goTo,
  initialView,
  levelLayout,
  panBy,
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
import type { Camera, Level, LevelLayout, ViewState } from './index';

// The view state on the frailty demo (contract 7.1 to 7.4, and level 4 from DEPTH-CONTRACT 6.1):
// continuous zoom and its level changes with the anchor rule, keyboard and breadcrumb zooms,
// selection, reconciling, the initial view and transitions.

// --- The seed and its names --------------------------------------------------------------------

const state = seedWorkspace();

function must<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) {
    throw new Error(`Expected ${what}.`);
  }
  return value;
}

const service = must(Object.values(state.services)[0], 'a service');
const frailtyId = must(service.journeyIds[0], 'the frailty journey');
const medicinesId = must(service.journeyIds[1], 'the medicines journey');
const frailty = must(state.journeys[frailtyId], 'the frailty journey').draft;
const medicines = must(state.journeys[medicinesId], 'the medicines journey').draft;

function stageNamed(snapshot: JourneySnapshot, name: string): Id {
  return must(
    Object.values(snapshot.stages).find((stage) => stage.name === name),
    `the stage "${name}"`,
  ).id;
}
function laneNamed(snapshot: JourneySnapshot, name: string): Id {
  return must(
    Object.values(snapshot.lanes).find((lane) => lane.name === name),
    `the lane "${name}"`,
  ).id;
}
function elementTitled(snapshot: JourneySnapshot, title: string): Id {
  return must(
    Object.values(snapshot.elements).find((element) => element.title === title),
    `the element "${title}"`,
  ).id;
}

const S = {
  stayWell: stageNamed(frailty, 'Stay well'),
  accessCare: stageNamed(frailty, 'Access care'),
  caredFor: stageNamed(frailty, 'Cared for'),
  returnHome: stageNamed(frailty, 'Return home'),
};
const L = {
  person: laneNamed(frailty, 'Person'),
  frontstage: laneNamed(frailty, 'Frontstage'),
  backstage: laneNamed(frailty, 'Backstage'),
  support: laneNamed(frailty, 'Support'),
};
const E = {
  askForHelp: elementTitled(frailty, 'Ask for help'),
  takeFirstCall: elementTitled(frailty, 'Take the first call'),
  checkMedicines: elementTitled(frailty, 'Check medicines at home'),
  visitWeekly: elementTitled(frailty, 'Visit at home each week'),
  reconcileList: elementTitled(frailty, 'Reconcile the medicines list'),
  tellTheTeam: elementTitled(frailty, 'Tell the team what matters'),
};

const element = (elementId: Id): LayoutEntity => ({ kind: 'element', elementId });
const cell = (stageId: Id, laneId: Id): LayoutEntity => ({ kind: 'cell', stageId, laneId });
const stage = (stageId: Id): LayoutEntity => ({ kind: 'stage', stageId });
const lane = (laneId: Id): LayoutEntity => ({ kind: 'lane', laneId });
const journey = (journeyId: Id): LayoutEntity => ({ kind: 'journey', journeyId });
const segment = (journeyId: Id, stageId: Id): LayoutEntity => ({
  kind: 'segment',
  journeyId,
  stageId,
});

// --- Views and geometry ------------------------------------------------------------------------

const VIEWPORT = { width: 1280, height: 800 };
/**
 * The room a fit fills (VISUAL-CONTRACT 5.3): FIT_MARGIN at the top, FIT_MARGIN_BOTTOM at the
 * foot, where the canvas toolbar floats; and the middle of that room, down the viewport.
 */
const ROOM_HEIGHT = VIEWPORT.height - FIT_MARGIN - FIT_MARGIN_BOTTOM;
const ROOM_MIDDLE = FIT_MARGIN + ROOM_HEIGHT / 2;

/** A view at a level of the frailty journey (unless another is given), opened as from a URL. */
function viewAt(
  level: Level,
  ids: { journeyId?: Id; stageId?: Id; elementId?: Id } = {},
  overrides: Partial<ViewState> = {},
): ViewState {
  const opened = initialView(
    state,
    { level, serviceId: service.id, journeyId: ids.journeyId ?? frailtyId, ...ids },
    VIEWPORT,
  );
  expect(opened.level).toBe(level);
  return { ...opened, ...overrides };
}

function layoutOf(view: ViewState, workspace: WorkspaceState = state): LevelLayout {
  return must(levelLayout(workspace, view.level, view.focus), 'a layout for the view');
}
function worldRect(layout: LevelLayout, entity: LayoutEntity): Rect {
  let rect: Rect | null;
  if (layout.level === 0) {
    rect = serviceEntityRect(layout.layout, entity);
  } else if (layout.level === 4) {
    rect = detailEntityRect(layout.layout, entity);
  } else {
    rect = gridEntityRect(layout.layout, entity);
  }
  return must(rect, `a rect for ${JSON.stringify(entity)}`);
}
function screenRect(view: ViewState, entity: LayoutEntity, workspace = state): Rect {
  return worldRectToScreen(view.camera, worldRect(layoutOf(view, workspace), entity));
}
/** The screen point at `(u, v)` inside a rect. */
function at(rect: Rect, u: number, v: number): Point {
  return { x: rect.x + u * rect.width, y: rect.y + v * rect.height };
}
function centre(rect: Rect): Point {
  return at(rect, 0.5, 0.5);
}

function expectWithin(actual: number, expected: number, tolerance = 0.5): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tolerance);
}
function expectPointNear(actual: Point, expected: Point): void {
  expectWithin(actual.x, expected.x);
  expectWithin(actual.y, expected.y);
}

/**
 * The anchor rule (7.3): the point sits at the same relative place inside `to`'s new screen
 * rect as inside `from`'s old one, within 0.5 px.
 */
function expectAnchored(
  before: ViewState,
  from: LayoutEntity,
  after: ViewState,
  to: LayoutEntity,
  point: Point,
): void {
  const old = screenRect(before, from);
  const u = (point.x - old.x) / old.width;
  const v = (point.y - old.y) / old.height;
  expectPointNear(at(screenRect(after, to), u, v), point);
}

function apply(workspace: WorkspaceState, journeyId: Id, commands: AnyCommand[]): WorkspaceState {
  const result = applyToWorkspace(workspace, journeyId, commands, LOCAL_USER);
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  return result.state;
}

/** The transition a level change from `view` sets. */
function transitionFrom(view: ViewState): ViewState['transition'] {
  return {
    id: (view.transition?.id ?? 0) + 1,
    from: { level: view.level, focus: view.focus, camera: view.camera },
  };
}

const camera = (scale: number, x = 0, y = 0): Camera => ({ scale, x, y });

// --- Viewport and pan --------------------------------------------------------------------------

describe('setViewport and panBy', () => {
  const view = viewAt(1);

  it('sets the viewport and keeps the camera', () => {
    const next = setViewport(view, { width: 640, height: 480 });
    expect(next.viewport).toStrictEqual({ width: 640, height: 480 });
    expect(next.camera).toBe(view.camera);
    expect(setViewport(view, { ...VIEWPORT })).toBe(view);
  });

  it('pans by screen pixels', () => {
    const next = panBy(view, 15, -25);
    expect(next.camera).toStrictEqual({
      scale: view.camera.scale,
      x: view.camera.x + 15,
      y: view.camera.y - 25,
    });
    expect(next.transition).toBeNull();
    expect(panBy(view, 0, 0)).toBe(view);
    expect(panBy(view, Number.NaN, 4)).toBe(view);
  });
});

// --- Continuous zoom within the range ----------------------------------------------------------

describe('zoomAt within the range', () => {
  it.each([
    [0, 1.3],
    [1, 1.4],
    [1, 0.5],
    [2, 1.7],
    [3, 0.6],
  ] as const)(
    'keeps the world point under the pointer at level %i (factor %f)',
    (level, factor) => {
      const ids =
        level >= 2
          ? { stageId: S.caredFor, elementId: level === 3 ? E.visitWeekly : undefined }
          : {};
      const view = viewAt(level, ids, { camera: camera(1, 40, 30) });
      const point = { x: 600, y: 400 };
      const world = screenToWorld(view.camera, point);
      const next = zoomAt(view, state, factor, point);
      expect(next.level).toBe(level);
      expect(next.camera.scale).toBe(factor);
      expectPointNear(worldToScreen(next.camera, world), point);
      expect(next.focus).toBe(view.focus);
      expect(next.selection).toBe(view.selection);
      expect(next.transition).toBeNull();
    },
  );

  it('changes nothing for a factor of 1, or a factor that is not a positive number', () => {
    const view = viewAt(1);
    expect(zoomAt(view, state, 1, { x: 10, y: 10 })).toBe(view);
    expect(zoomAt(view, state, 0, { x: 10, y: 10 })).toBe(view);
    expect(zoomAt(view, state, -2, { x: 10, y: 10 })).toBe(view);
    expect(zoomAt(view, state, Number.NaN, { x: 10, y: 10 })).toBe(view);
  });
});

// --- Clamping ----------------------------------------------------------------------------------

describe('zoomAt clamping', () => {
  /** Zooms past the top at a world point and expects a clamp at the top, around the pointer. */
  function expectClampsAtTop(view: ViewState, world: Point): void {
    const point = worldToScreen(view.camera, world);
    const next = zoomAt(view, state, 1.5, point);
    expect(next.level).toBe(view.level);
    expect(next.camera.scale).toBe(SCALE_RANGE[view.level].max);
    expectPointNear(worldToScreen(next.camera, world), point);
    expect(next.focus).toBe(view.focus);
    expect(next.transition).toBeNull();
  }

  it('clamps at the top of level 3', () => {
    const view = viewAt(
      3,
      { stageId: S.caredFor, elementId: E.visitWeekly },
      {
        camera: camera(1.6, -100, -50),
      },
    );
    expectClampsAtTop(view, centre(worldRect(layoutOf(view), element(E.visitWeekly))));
  });

  it('clamps at the top of level 2 over anything but an element', () => {
    const view = viewAt(2, { stageId: S.caredFor }, { camera: camera(1.6, 10, 10) });
    const layout = layoutOf(view);
    const supportCell = worldRect(layout, cell(S.caredFor, L.support));
    expectClampsAtTop(view, at(supportCell, 0.5, 0.5)); // an empty cell
    const stageHeader = worldRect(layout, stage(S.caredFor));
    expectClampsAtTop(view, { x: stageHeader.x + 10, y: 10 }); // the stage header
    expectClampsAtTop(view, { x: 10, y: worldRect(layout, lane(L.person)).y + 10 }); // a lane
  });

  it('clamps at the top of level 1 over a lane header or empty space', () => {
    const view = viewAt(1, {}, { camera: camera(1.8, 5, 5) });
    const person = worldRect(layoutOf(view), lane(L.person));
    expectClampsAtTop(view, { x: 20, y: person.y + 10 });
    expectClampsAtTop(view, { x: 170, y: 30 }); // the gutter left of the first stage header
  });

  it('clamps at the top of level 0 over empty space', () => {
    const view = viewAt(0, {}, { camera: camera(1.8, 5, 5) });
    expectClampsAtTop(view, { x: 10, y: 10 }); // the padding around the rows
  });

  it('clamps at the bottom of level 0', () => {
    const view = viewAt(0, {}, { camera: camera(0.6, 20, 30) });
    const point = { x: 300, y: 100 };
    const world = screenToWorld(view.camera, point);
    const next = zoomAt(view, state, 0.5, point);
    expect(next.level).toBe(0);
    expect(next.camera.scale).toBe(SCALE_RANGE[0].min);
    expectPointNear(worldToScreen(next.camera, world), point);
  });

  it('changes nothing when the scale is already at the end it clamps to', () => {
    const top = viewAt(
      3,
      { stageId: S.caredFor, elementId: E.visitWeekly },
      {
        camera: camera(2, 0, 0),
      },
    );
    expect(zoomAt(top, state, 1.25, { x: 400, y: 300 })).toBe(top);
    const bottom = viewAt(0, {}, { camera: camera(0.5, 0, 0) });
    expect(zoomAt(bottom, state, 0.8, { x: 400, y: 300 })).toBe(bottom);
  });
});

// --- Level changes by continuous zoom ----------------------------------------------------------

describe('zoomAt level changes', () => {
  /** Expects the scale of 7.2: the zoomed scale times the old over the new world width. */
  function expectScale(
    before: ViewState,
    after: ViewState,
    factor: number,
    from: LayoutEntity,
    to: LayoutEntity,
  ): void {
    const range = SCALE_RANGE[after.level];
    const expected =
      (before.camera.scale * factor * worldRect(layoutOf(before), from).width) /
      worldRect(layoutOf(after), to).width;
    expect(after.camera.scale).toBeCloseTo(Math.min(range.max, Math.max(range.min, expected)), 12);
  }

  it('goes from level 0 to 1 over a segment, anchored on its stage', () => {
    const view = viewAt(0, {}, { camera: camera(1.9, 20, 40) });
    const target = segment(frailtyId, S.accessCare);
    const point = at(screenRect(view, target), 0.3, 0.6);
    const next = zoomAt(view, state, 1.2, point);
    expect(next.level).toBe(1);
    expect(next.focus).toStrictEqual({
      serviceId: service.id,
      journeyId: frailtyId,
      stageId: null,
      elementId: null,
    });
    expect(next.selection).toStrictEqual(stage(S.accessCare));
    expect(next.transition).toStrictEqual(transitionFrom(view));
    expectAnchored(view, target, next, stage(S.accessCare), point);
    expectScale(view, next, 1.2, target, stage(S.accessCare));
  });

  it("goes from level 0 to 1 over a journey's row, anchored on the journey", () => {
    const view = viewAt(0, {}, { camera: camera(1.9, 20, 40) });
    const layout = layoutOf(view);
    if (layout.level !== 0) {
      throw new Error('Expected the service layout.');
    }
    const row = must(layout.layout.rows[1], 'the medicines row');
    const point = at(worldRectToScreen(view.camera, row.name), 0.5, 0.5);
    const next = zoomAt(view, state, 1.5, point);
    expect(next.level).toBe(1);
    expect(next.focus.journeyId).toBe(medicinesId);
    expect(next.selection).toStrictEqual(journey(medicinesId));
    expectAnchored(view, journey(medicinesId), next, journey(medicinesId), point);
    expectScale(view, next, 1.5, journey(medicinesId), journey(medicinesId));
  });

  it.each([
    ['an element', element(E.askForHelp), S.accessCare],
    ['an empty cell', cell(S.stayWell, L.support), S.stayWell],
    ['a stage header', stage(S.caredFor), S.caredFor],
  ] as const)('goes from level 1 to 2 over %s', (_, target, stageId) => {
    const view = viewAt(1, {}, { camera: camera(1.8, -40, -20) });
    const rect = screenRect(view, target);
    // Over the stage, point at its header: the column below it is cells and cards.
    const point = target.kind === 'stage' ? at(rect, 0.4, 0.02) : at(rect, 0.25, 0.75);
    const next = zoomAt(view, state, 1.5, point);
    expect(next.level).toBe(2);
    expect(next.focus).toStrictEqual({ ...view.focus, stageId, elementId: null });
    expect(next.selection).toStrictEqual(target);
    expect(next.transition).toStrictEqual(transitionFrom(view));
    expectAnchored(view, target, next, target, point);
    expectScale(view, next, 1.5, target, target);
  });

  it('goes from level 2 to 3 over an element', () => {
    const view = viewAt(2, { stageId: S.caredFor }, { camera: camera(1.9, 30, 10) });
    const target = element(E.visitWeekly);
    const point = at(screenRect(view, target), 0.8, 0.1);
    const next = zoomAt(view, state, 1.1, point);
    expect(next.level).toBe(3);
    expect(next.focus).toStrictEqual({ ...view.focus, elementId: E.visitWeekly });
    expect(next.selection).toStrictEqual(target);
    expectAnchored(view, target, next, target, point);
    expectScale(view, next, 1.1, target, target);
  });

  describe('on the way out', () => {
    const level3 = viewAt(
      3,
      { stageId: S.caredFor, elementId: E.visitWeekly },
      {
        camera: camera(0.6, 50, 20),
      },
    );

    it('goes from level 3 to 2 anchored on what is under the pointer', () => {
      const target = cell(S.caredFor, L.backstage);
      const point = at(screenRect(level3, target), 0.995, 0.5); // the cell's right padding
      const next = zoomAt(level3, state, 0.5, point);
      expect(next.level).toBe(2);
      expect(next.focus).toStrictEqual({ ...level3.focus, elementId: null });
      expect(next.selection).toStrictEqual(element(E.visitWeekly));
      expect(next.transition).toStrictEqual(transitionFrom(level3));
      expectAnchored(level3, target, next, target, point);
      expectScale(level3, next, 0.5, target, target);
    });

    it('goes from level 3 to 2 anchored on the focus element over nothing', () => {
      const point = worldToScreen(level3.camera, { x: 216, y: 10 }); // the gutter by the header
      const next = zoomAt(level3, state, 0.7, point);
      expect(next.level).toBe(2);
      expectAnchored(level3, element(E.visitWeekly), next, element(E.visitWeekly), point);
    });

    const level2 = viewAt(
      2,
      { stageId: S.caredFor },
      {
        camera: camera(0.55, -30, 15),
        selection: cell(S.caredFor, L.support),
      },
    );

    it('goes from level 2 to 1 keeping the selection', () => {
      const target = element(E.reconcileList);
      const point = at(screenRect(level2, target), 0.1, 0.9);
      const next = zoomAt(level2, state, 0.8, point);
      expect(next.level).toBe(1);
      expect(next.focus).toStrictEqual({ ...level2.focus, stageId: null });
      expect(next.selection).toStrictEqual(cell(S.caredFor, L.support));
      expectAnchored(level2, target, next, target, point);
      expectScale(level2, next, 0.8, target, target);
    });

    it('goes from level 2 to 1 anchored on the focus stage over nothing', () => {
      const point = worldToScreen(level2.camera, { x: 216, y: 10 });
      const next = zoomAt(level2, state, 0.8, point);
      expect(next.level).toBe(1);
      expectAnchored(level2, stage(S.caredFor), next, stage(S.caredFor), point);
    });

    const level1 = viewAt(1, {}, { camera: camera(0.45, 10, 10), selection: lane(L.person) });

    it("goes from level 1 to 0 over an element, anchored on its stage's segment", () => {
      const point = centre(screenRect(level1, element(E.checkMedicines)));
      const next = zoomAt(level1, state, 0.8, point);
      expect(next.level).toBe(0);
      expect(next.focus).toStrictEqual({ ...level1.focus, journeyId: null });
      expect(next.selection).toStrictEqual(journey(frailtyId));
      expect(next.transition).toStrictEqual(transitionFrom(level1));
      expectAnchored(level1, stage(S.caredFor), next, segment(frailtyId, S.caredFor), point);
      expectScale(level1, next, 0.8, stage(S.caredFor), segment(frailtyId, S.caredFor));
    });

    it('goes from level 1 to 0 over a lane, anchored on the journey', () => {
      const header = screenRect(level1, lane(L.support));
      const point = { x: header.x + 5, y: header.y + 5 };
      const next = zoomAt(level1, state, 0.8, point);
      expect(next.level).toBe(0);
      expectAnchored(level1, journey(frailtyId), next, journey(frailtyId), point);
    });

    it('goes from level 1 to 0 anchored on the focus journey over nothing', () => {
      const point = worldToScreen(level1.camera, { x: 170, y: 30 });
      const next = zoomAt(level1, state, 0.8, point);
      expect(next.level).toBe(0);
      expectAnchored(level1, journey(frailtyId), next, journey(frailtyId), point);
    });
  });
});

// --- Keyboard zooms ----------------------------------------------------------------------------

describe('zoomInto', () => {
  /** Expects the centre of `from`'s old screen rect to be the centre of `to`'s new one. */
  function expectCentreKept(
    before: ViewState,
    from: LayoutEntity,
    after: ViewState,
    to: LayoutEntity,
  ): void {
    expectPointNear(centre(screenRect(after, to)), centre(screenRect(before, from)));
  }

  it('goes from a journey at level 0 to level 1, fitted as the breadcrumb fits it', () => {
    const view = viewAt(0);
    const next = zoomInto(view, state, journey(medicinesId));
    expect(next.level).toBe(1);
    expect(next.focus.journeyId).toBe(medicinesId);
    expect(next.selection).toStrictEqual(journey(medicinesId));
    expect(next.transition).toStrictEqual(transitionFrom(view));
    // The row is far smaller than the grid it opens, so the level is fitted, not anchored.
    expect(next.camera).toStrictEqual(goTo(view, state, 1, { journeyId: medicinesId }).camera);
  });

  it('goes from a segment at level 0 to level 1, selecting its stage', () => {
    const view = viewAt(0);
    const next = zoomInto(view, state, segment(frailtyId, S.returnHome));
    expect(next.level).toBe(1);
    expect(next.focus.journeyId).toBe(frailtyId);
    expect(next.selection).toStrictEqual(stage(S.returnHome));
    expectCentreKept(view, segment(frailtyId, S.returnHome), next, stage(S.returnHome));
  });

  it.each([
    ['a stage', stage(S.caredFor), S.caredFor],
    ['a cell', cell(S.accessCare, L.support), S.accessCare],
  ] as const)('goes from %s at level 1 to level 2', (_, target, stageId) => {
    const view = viewAt(1);
    const next = zoomInto(view, state, target);
    expect(next.level).toBe(2);
    expect(next.focus).toStrictEqual({ ...view.focus, stageId, elementId: null });
    expect(next.selection).toStrictEqual(target);
    expectCentreKept(view, target, next, target);
  });

  it('goes from an element at level 1 straight to level 3', () => {
    const view = viewAt(1);
    const next = zoomInto(view, state, element(E.takeFirstCall));
    expect(next.level).toBe(3);
    expect(next.focus).toStrictEqual({
      ...view.focus,
      stageId: S.accessCare,
      elementId: E.takeFirstCall,
    });
    expect(next.selection).toStrictEqual(element(E.takeFirstCall));
    expect(next.transition).toStrictEqual(transitionFrom(view));
    expectCentreKept(view, element(E.takeFirstCall), next, element(E.takeFirstCall));
    // Keyboard zooms land at the level's fitted scale, so the card opens readable: 1 at level 3.
    expect(next.camera.scale).toBe(1);
  });

  it('goes from an element at level 2 to level 3', () => {
    const view = viewAt(2, { stageId: S.caredFor }, { camera: camera(1.5, 10, -40) });
    const next = zoomInto(view, state, element(E.checkMedicines));
    expect(next.level).toBe(3);
    expect(next.focus.elementId).toBe(E.checkMedicines);
    expect(next.selection).toStrictEqual(element(E.checkMedicines));
    expectCentreKept(view, element(E.checkMedicines), next, element(E.checkMedicines));
  });

  it('zooms into the selection by default', () => {
    const view = viewAt(1, {}, { selection: cell(S.caredFor, L.frontstage) });
    const next = zoomInto(view, state);
    expect(next.level).toBe(2);
    expect(next.focus.stageId).toBe(S.caredFor);
    const nothingSelected = viewAt(1);
    expect(zoomInto(nothingSelected, state)).toBe(nothingSelected);
  });

  it('changes nothing for a lane, the journey at level 1, at level 3, or for what the level does not show', () => {
    const level1 = viewAt(1);
    expect(zoomInto(level1, state, lane(L.person))).toBe(level1);
    expect(zoomInto(level1, state, journey(frailtyId))).toBe(level1);
    expect(zoomInto(level1, state, null)).toBe(level1);
    const level2 = viewAt(2, { stageId: S.caredFor });
    expect(zoomInto(level2, state, lane(L.person))).toBe(level2);
    expect(zoomInto(level2, state, stage(S.caredFor))).toBe(level2);
    expect(zoomInto(level2, state, element(E.takeFirstCall))).toBe(level2); // another stage
    const level3 = viewAt(3, { stageId: S.caredFor, elementId: E.visitWeekly });
    expect(zoomInto(level3, state, element(E.visitWeekly))).toBe(level3);
    expect(zoomInto(level3, state, element(E.checkMedicines))).toBe(level3);
    const level0 = viewAt(0);
    expect(zoomInto(level0, state, element(E.takeFirstCall))).toBe(level0);
  });
});

describe('zoomOut', () => {
  it('goes from level 3 to 2 with the focus element selected, keeping its centre', () => {
    const view = viewAt(
      3,
      { stageId: S.caredFor, elementId: E.visitWeekly },
      {
        selection: lane(L.person),
      },
    );
    const next = zoomOut(view, state);
    expect(next.level).toBe(2);
    expect(next.focus).toStrictEqual({ ...view.focus, elementId: null });
    expect(next.selection).toStrictEqual(element(E.visitWeekly));
    expect(next.transition).toStrictEqual(transitionFrom(view));
    expectPointNear(
      centre(screenRect(next, element(E.visitWeekly))),
      centre(screenRect(view, element(E.visitWeekly))),
    );
  });

  it('goes from level 2 to 1 keeping the selection and the focus stage centre', () => {
    const view = viewAt(2, { stageId: S.caredFor }, { selection: element(E.checkMedicines) });
    const next = zoomOut(view, state);
    expect(next.level).toBe(1);
    expect(next.focus).toStrictEqual({ ...view.focus, stageId: null });
    expect(next.selection).toStrictEqual(element(E.checkMedicines));
    expectPointNear(
      centre(screenRect(next, stage(S.caredFor))),
      centre(screenRect(view, stage(S.caredFor))),
    );
  });

  it('goes from level 1 to 0 with the journey selected, keeping its centre', () => {
    const view = viewAt(1, { journeyId: medicinesId }, { selection: lane(L.person) });
    const next = zoomOut(view, state);
    expect(next.level).toBe(0);
    expect(next.focus).toStrictEqual({ ...view.focus, journeyId: null });
    expect(next.selection).toStrictEqual(journey(medicinesId));
    expectPointNear(
      centre(screenRect(next, journey(medicinesId))),
      centre(screenRect(view, journey(medicinesId))),
    );
  });

  it('changes nothing at level 0', () => {
    const view = viewAt(0);
    expect(zoomOut(view, state)).toBe(view);
  });
});

// --- Breadcrumb zooms --------------------------------------------------------------------------

describe('goTo', () => {
  const margin = 2 * FIT_MARGIN;

  it('fits level 0 to the viewport, centred where it fits', () => {
    const view = viewAt(2, { stageId: S.caredFor });
    const next = goTo(view, state, 0, {});
    const bounds = layoutOf(next).layout.bounds;
    expect(bounds).toStrictEqual({ x: 0, y: 0, width: 1144, height: 224 });
    const scale = Math.min((1280 - margin) / 1144, ROOM_HEIGHT / 224);
    expect(next.level).toBe(0);
    expect(next.focus).toStrictEqual({ ...view.focus, journeyId: null, stageId: null });
    expect(next.camera.scale).toBeCloseTo(scale, 12);
    expect(next.camera.x).toBeCloseTo(FIT_MARGIN, 9); // the width is what binds
    // Centred down the room above the toolbar.
    expect(next.camera.y).toBeCloseTo(ROOM_MIDDLE - (224 * scale) / 2, 9);
    // The journey just left is selected, and the level change sets a transition.
    expect(next.selection).toStrictEqual(journey(frailtyId));
    expect(next.transition).toStrictEqual(transitionFrom(view));
  });

  it('fits level 1, and keeps FIT_MARGIN from the left when the content does not fit', () => {
    const view = viewAt(0);
    const next = goTo(view, state, 1, { journeyId: frailtyId });
    const bounds = layoutOf(next).layout.bounds;
    expect(bounds).toStrictEqual({ x: 0, y: 0, width: 1304, height: 1035 });
    const scale = Math.min((1280 - margin) / 1304, ROOM_HEIGHT / 1035);
    expect(next.camera.scale).toBeCloseTo(scale, 12);
    // The journey is taller than the room since it has pictures, the feeling row and the touchpoint
    // row, so its height binds here and its width is centred; the width binds below.
    expect(scale).toBe(ROOM_HEIGHT / 1035);
    expect(next.camera.x).toBeCloseTo((1280 - 1304 * scale) / 2, 9);
    expect(next.camera.y).toBeCloseTo(ROOM_MIDDLE - (1035 * scale) / 2, 9);

    // 400 px wide: the fitting scale is below level 1's minimum, so it clamps to 0.4.
    const narrow = goTo(setViewport(view, { width: 400, height: 800 }), state, 1, {
      journeyId: frailtyId,
    });
    expect(narrow.camera).toStrictEqual({
      scale: 0.4,
      x: FIT_MARGIN,
      y: ROOM_MIDDLE - (1035 * 0.4) / 2,
    });
  });

  it.each([
    [1366, 768],
    [1280, 720],
    [1280, 800],
    [600, 1200],
  ])(
    'leaves the canvas toolbar its room under a fitted level 0 or 1, in a %i by %i viewport',
    (width, height) => {
      for (const level of [0, 1] as const) {
        const view = setViewport(viewAt(2, { stageId: S.caredFor }), { width, height });
        const next = goTo(view, state, level, level === 0 ? {} : { journeyId: frailtyId });
        const box = worldRectToScreen(next.camera, layoutOf(next).layout.bounds);
        // Everything fitted sits between FIT_MARGIN at the top and FIT_MARGIN_BOTTOM at the foot:
        // the toolbar's 70 px and half a margin over it.
        expect(box.y).toBeGreaterThanOrEqual(FIT_MARGIN - 1e-9);
        expect(box.y + box.height).toBeLessThanOrEqual(height - FIT_MARGIN_BOTTOM + 1e-9);
        expect(FIT_MARGIN_BOTTOM).toBe(70 + FIT_MARGIN / 2);
        // And it is centred in that room when the height doesn't bind.
        expect(box.y - FIT_MARGIN).toBeCloseTo(
          height - FIT_MARGIN_BOTTOM - (box.y + box.height),
          6,
        );
      }
    },
  );

  it('shows level 2 at scale 1 from the top, centred across when it fits', () => {
    const view = viewAt(1);
    const next = goTo(view, state, 2, { stageId: S.accessCare });
    const bounds = layoutOf(next).layout.bounds;
    expect(bounds.width).toBe(664);
    expect(next.camera).toStrictEqual({ scale: 1, x: (1280 - 664) / 2, y: FIT_MARGIN });
    const narrow = goTo(setViewport(view, { width: 600, height: 800 }), state, 2, {
      stageId: S.accessCare,
    });
    expect(narrow.camera).toStrictEqual({ scale: 1, x: FIT_MARGIN, y: FIT_MARGIN });
  });

  it("puts level 3's expanded card at the centre of the room above the toolbar at scale 1", () => {
    const view = viewAt(1);
    const next = goTo(view, state, 3, { stageId: S.caredFor, elementId: E.visitWeekly });
    expect(next.level).toBe(3);
    expect(next.camera.scale).toBe(1);
    expectPointNear(centre(screenRect(next, element(E.visitWeekly))), { x: 640, y: ROOM_MIDDLE });
    expect(ROOM_MIDDLE).toBe(373);
    expect(next.selection).toStrictEqual(element(E.visitWeekly));
  });

  it('merges the given focus fields into the current focus and keeps a selection it shows', () => {
    const view = viewAt(3, { stageId: S.caredFor, elementId: E.visitWeekly });
    const next = goTo(view, state, 1, {});
    expect(next.level).toBe(1);
    expect(next.focus).toStrictEqual({
      serviceId: service.id,
      journeyId: frailtyId,
      stageId: null,
      elementId: null,
    });
    expect(next.selection).toStrictEqual(element(E.visitWeekly));
    const other = goTo(next, state, 1, { journeyId: medicinesId });
    expect(other.focus.journeyId).toBe(medicinesId);
    expect(other.selection).toBeNull(); // the medicines grid doesn't show it
    expect(other.transition).toBe(next.transition); // the same level: no new transition
  });

  it('falls back level by level for ids that do not exist', () => {
    const view = viewAt(1);
    const missing = '01M3TC5H00ZZZZZZZZZZZZZZZZ';
    expect(goTo(view, state, 3, { stageId: S.caredFor, elementId: missing }).level).toBe(2);
    expect(goTo(view, state, 3, { stageId: S.caredFor, elementId: E.takeFirstCall }).level).toBe(2);
    expect(goTo(view, state, 2, { stageId: missing }).level).toBe(1);
    expect(goTo(view, state, 1, { journeyId: missing }).level).toBe(0);
  });

  it('returns the same view when it is already there', () => {
    const view = goTo(viewAt(1), state, 2, { stageId: S.accessCare });
    expect(goTo(view, state, 2, {})).toBe(view);
  });
});

// --- Selection ---------------------------------------------------------------------------------

describe('select', () => {
  it('selects a journey at level 0, for a journey or one of its segments', () => {
    const view = viewAt(0);
    const agree = stageNamed(medicines, 'Agree');
    expect(select(view, state, segment(medicinesId, agree)).selection).toStrictEqual(
      journey(medicinesId),
    );
    expect(select(view, state, journey(frailtyId)).selection).toStrictEqual(journey(frailtyId));
    expect(select(view, state, element(E.askForHelp))).toBe(view);
  });

  it('selects at level 1 without changing anything else', () => {
    const view = viewAt(1);
    const next = select(view, state, element(E.askForHelp));
    expect(next.selection).toStrictEqual(element(E.askForHelp));
    expect(next.camera).toBe(view.camera);
    expect(next.focus).toBe(view.focus);
    expect(next.transition).toBeNull();
    expect(select(next, state, element(E.askForHelp))).toBe(next); // the same entity
    expect(select(next, state, null).selection).toBeNull();
  });

  it('makes the stage of an entity in another stage the focus at level 2', () => {
    const view = viewAt(2, { stageId: S.caredFor });
    const next = select(view, state, element(E.askForHelp));
    expect(next.level).toBe(2);
    expect(next.focus.stageId).toBe(S.accessCare);
    expect(next.selection).toStrictEqual(element(E.askForHelp));
    expect(next.camera).toBe(view.camera);
    expect(next.transition).toStrictEqual(transitionFrom(view));
    // In the focus stage, or with no stage, it just selects.
    const same = select(view, state, cell(S.caredFor, L.person));
    expect(same.focus).toBe(view.focus);
    expect(same.transition).toBeNull();
    expect(select(view, state, lane(L.support)).transition).toBeNull();
  });

  it('expands another element of the focus stage at level 3, and just selects anything else', () => {
    const view = viewAt(3, { stageId: S.caredFor, elementId: E.visitWeekly });
    const next = select(view, state, element(E.reconcileList));
    expect(next.level).toBe(3);
    expect(next.focus).toStrictEqual({ ...view.focus, elementId: E.reconcileList });
    expect(next.selection).toStrictEqual(element(E.reconcileList));
    expect(next.camera).toBe(view.camera);
    expect(next.transition).toStrictEqual(transitionFrom(view));
    const justSelects = select(view, state, cell(S.caredFor, L.support));
    expect(justSelects.focus).toBe(view.focus);
    expect(justSelects.selection).toStrictEqual(cell(S.caredFor, L.support));
    expect(justSelects.transition).toBeNull();
  });

  it('follows an element into another stage at level 3, and goes to level 2 for a cell there', () => {
    const view = viewAt(3, { stageId: S.caredFor, elementId: E.visitWeekly });
    const next = select(view, state, element(E.askForHelp));
    expect(next.level).toBe(3);
    expect(next.focus).toStrictEqual({
      ...view.focus,
      stageId: S.accessCare,
      elementId: E.askForHelp,
    });
    const toCell = select(view, state, cell(S.stayWell, L.support));
    expect(toCell.level).toBe(2);
    expect(toCell.focus).toStrictEqual({ ...view.focus, stageId: S.stayWell, elementId: null });
    expect(toCell.selection).toStrictEqual(cell(S.stayWell, L.support));
    expect(toCell.camera).toBe(view.camera);
    expect(toCell.transition).toStrictEqual(transitionFrom(view));
  });

  it('changes nothing for entities that do not exist', () => {
    const view = viewAt(2, { stageId: S.caredFor });
    expect(select(view, state, element('01M3TC5H00ZZZZZZZZZZZZZZZZ'))).toBe(view);
    expect(select(view, state, journey(medicinesId))).toBe(view);
  });
});

// --- Reconciling -------------------------------------------------------------------------------

describe('reconcile', () => {
  it('returns the same view when what it shows still exists', () => {
    const view = viewAt(3, { stageId: S.caredFor, elementId: E.visitWeekly });
    expect(reconcile(view, state, state)).toBe(view);
    const next = apply(state, frailtyId, [{ type: 'removeElement', elementId: E.askForHelp }]);
    expect(reconcile(view, next, state)).toBe(view);
  });

  it('goes to level 0 when the focus journey is gone', () => {
    const view = viewAt(2, { stageId: S.caredFor }, { selection: element(E.checkMedicines) });
    const journeys = Object.fromEntries(
      Object.entries(state.journeys).filter(([id]) => id !== frailtyId),
    );
    const next: WorkspaceState = {
      services: { [service.id]: { ...service, journeyIds: [medicinesId] } },
      journeys,
      versions: {},
    };
    const result = reconcile(view, next, state);
    expect(result.level).toBe(0);
    expect(result.focus).toStrictEqual({ ...view.focus, journeyId: null, stageId: null });
    expect(result.selection).toBeNull();
    expect(result.transition).toStrictEqual(transitionFrom(view));
    expect(result.camera).toStrictEqual(goTo(view, next, 0, {}).camera); // fitted
  });

  it('goes to level 1, fitted, when the focus stage is gone', () => {
    const view = viewAt(3, { stageId: S.caredFor, elementId: E.visitWeekly });
    const next = apply(state, frailtyId, [
      { type: 'removeStage', stageId: S.caredFor, cascade: true },
    ]);
    const result = reconcile(view, next, state);
    expect(result.level).toBe(1);
    expect(result.focus).toStrictEqual({ ...view.focus, stageId: null, elementId: null });
    expect(result.selection).toBeNull(); // its cell and stage went too
    expect(result.camera).toStrictEqual(goTo(viewAt(1), next, 1, {}).camera);
  });

  it('goes to level 2 with its old cell selected when the focus element is gone', () => {
    const view = viewAt(3, { stageId: S.caredFor, elementId: E.visitWeekly });
    const next = apply(state, frailtyId, [{ type: 'removeElement', elementId: E.visitWeekly }]);
    const result = reconcile(view, next, state);
    expect(result.level).toBe(2);
    expect(result.focus).toStrictEqual({ ...view.focus, elementId: null });
    expect(result.selection).toStrictEqual(cell(S.caredFor, L.frontstage));
    expect(result.transition).toStrictEqual(transitionFrom(view));
    // Without the previous state its cell is unknown, so the focus stage is selected.
    expect(reconcile(view, next, null).selection).toStrictEqual(stage(S.caredFor));
  });

  it('follows a focus element that moved to another stage', () => {
    const view = viewAt(3, { stageId: S.caredFor, elementId: E.visitWeekly });
    const next = apply(state, frailtyId, [
      {
        type: 'moveElement',
        elementId: E.visitWeekly,
        stageId: S.returnHome,
        laneId: L.frontstage,
        slot: 0,
      },
    ]);
    const result = reconcile(view, next, state);
    expect(result.level).toBe(3);
    expect(result.focus).toStrictEqual({ ...view.focus, stageId: S.returnHome });
    expect(result.selection).toStrictEqual(element(E.visitWeekly));
    expect(result.camera).toBe(view.camera);
  });

  it('turns a selection that is gone into its old cell, else its stage, else nothing', () => {
    const view = viewAt(1, {}, { selection: element(E.checkMedicines) });
    const removed = apply(state, frailtyId, [
      { type: 'removeElement', elementId: E.checkMedicines },
    ]);
    expect(reconcile(view, removed, state).selection).toStrictEqual(cell(S.caredFor, L.frontstage));
    // The lane went with it: the old cell is gone too, so its stage.
    const noLane = apply(state, frailtyId, [
      { type: 'removeLane', laneId: L.frontstage, cascade: true },
    ]);
    expect(reconcile(view, noLane, state).selection).toStrictEqual(stage(S.caredFor));
    const cellView = viewAt(1, {}, { selection: cell(S.caredFor, L.frontstage) });
    expect(reconcile(cellView, noLane, state).selection).toStrictEqual(stage(S.caredFor));
    // The stage went with it: nothing.
    const noStage = apply(state, frailtyId, [
      { type: 'removeStage', stageId: S.caredFor, cascade: true },
    ]);
    expect(reconcile(view, noStage, state).selection).toBeNull();
    expect(
      reconcile(viewAt(1, {}, { selection: lane(L.support) }), noLane, state).selection,
    ).toStrictEqual(lane(L.support));
    // A selection change alone moves nothing else.
    const result = reconcile(view, removed, state);
    expect(result.camera).toBe(view.camera);
    expect(result.transition).toBeNull();
  });

  it('goes to level 0 with no focus when the services are gone', () => {
    const view = viewAt(1);
    const result = reconcile(view, { services: {}, journeys: {}, versions: {} }, state);
    expect(result.level).toBe(0);
    expect(result.focus).toStrictEqual({
      serviceId: null,
      journeyId: null,
      stageId: null,
      elementId: null,
    });
    expect(result.selection).toBeNull();
  });
});

// --- The initial view --------------------------------------------------------------------------

describe('initialView', () => {
  const missing = '01M3TC5H00ZZZZZZZZZZZZZZZZ';

  it('opens the level and focus the URL names, fitted', () => {
    for (const level of [0, 1, 2, 3] as const) {
      const view = initialView(
        state,
        {
          level,
          serviceId: service.id,
          journeyId: frailtyId,
          stageId: S.caredFor,
          elementId: E.visitWeekly,
        },
        VIEWPORT,
      );
      expect(view.level).toBe(level);
      expect(view.transition).toBeNull();
      expect(view.viewport).toStrictEqual(VIEWPORT);
      expect(view.camera).toStrictEqual(goTo(view, state, level, {}).camera);
      expect(view.selection).toStrictEqual(level === 3 ? element(E.visitWeekly) : null);
    }
  });

  it('falls back level by level for ids that do not exist', () => {
    const url = {
      serviceId: service.id,
      journeyId: frailtyId,
      stageId: S.caredFor,
      elementId: E.visitWeekly,
    };
    const open = (overrides: object) =>
      initialView(state, { level: 3, ...url, ...overrides }, VIEWPORT);
    expect(open({ elementId: missing }).level).toBe(2);
    expect(open({ elementId: E.takeFirstCall }).level).toBe(2); // not in the stage
    expect(open({ stageId: missing }).level).toBe(1);
    expect(open({ journeyId: missing }).level).toBe(0);
    expect(open({ journeyId: missing }).focus.serviceId).toBe(service.id);
    const unknownService = open({ serviceId: missing, journeyId: undefined });
    expect(unknownService.level).toBe(0);
    expect(unknownService.focus.serviceId).toBe(service.id); // the first service
    expect(initialView(state, { level: 0 }, VIEWPORT).focus.serviceId).toBe(service.id);
  });

  it('opens level 0 with no focus for an empty workspace or no state', () => {
    const empty = initialView({ services: {}, journeys: {}, versions: {} }, { level: 2 }, VIEWPORT);
    const none = initialView(null, { level: 3, serviceId: service.id }, VIEWPORT);
    for (const view of [empty, none]) {
      expect(view).toStrictEqual({
        level: 0,
        focus: { serviceId: null, journeyId: null, stageId: null, elementId: null },
        selection: null,
        camera: { scale: 1, x: 0, y: 0 },
        viewport: VIEWPORT,
        transition: null,
      });
    }
  });
});

// --- Transitions -------------------------------------------------------------------------------

describe('transitions', () => {
  it('records the state before each level change, with increasing ids', () => {
    const start = viewAt(0);
    const first = zoomInto(start, state, journey(frailtyId));
    expect(first.transition).toStrictEqual({
      id: 1,
      from: { level: 0, focus: start.focus, camera: start.camera },
    });
    const second = zoomInto(first, state, stage(S.caredFor));
    expect(second.transition).toStrictEqual({
      id: 2,
      from: { level: 1, focus: first.focus, camera: first.camera },
    });
    const third = zoomOut(second, state);
    expect(third.transition?.id).toBe(3);
    expect(third.transition?.from.level).toBe(2);
  });

  it('ends only the current transition, and starts again from 1', () => {
    const first = zoomInto(viewAt(0), state, journey(frailtyId));
    const second = zoomInto(first, state, stage(S.caredFor));
    expect(endTransition(second, 1)).toBe(second); // a stale id
    const ended = endTransition(second, 2);
    expect(ended.transition).toBeNull();
    expect(endTransition(ended, 2)).toBe(ended);
    expect(zoomOut(ended, state).transition?.id).toBe(1);
  });

  it('is not set by anything but a level change or a focus change through select', () => {
    const view = viewAt(1);
    expect(panBy(view, 10, 10).transition).toBeNull();
    expect(zoomAt(view, state, 1.2, { x: 100, y: 100 }).transition).toBeNull();
    expect(select(view, state, element(E.tellTheTeam)).transition).toBeNull();
    expect(setViewport(view, { width: 300, height: 300 }).transition).toBeNull();
    expect(goTo(view, state, 1, { journeyId: medicinesId }).transition).toBeNull();
  });
});

// --- Level 4 (DEPTH-CONTRACT 6.1) --------------------------------------------------------------

describe('level 4', () => {
  // The seed's two steps with detail: "Reconcile the medicines list" opens the medicines journey
  // as its child, and "Open the shared care record" has one detail page. "Visit at home each
  // week", in the same stage as the first, has neither.
  const openRecord = elementTitled(frailty, 'Open the shared care record');
  const recordStage = must(frailty.elements[openRecord], 'the shared record step').stageId;
  const recordPage = must(Object.values(frailty.detailPages)[0], 'the detail page').id;
  const reconcile3 = (overrides: Partial<ViewState> = {}): ViewState =>
    viewAt(3, { stageId: S.caredFor, elementId: E.reconcileList }, overrides);
  const reconcile4 = (overrides: Partial<ViewState> = {}): ViewState =>
    viewAt(4, { stageId: S.caredFor, elementId: E.reconcileList }, overrides);
  const target = element(E.reconcileList);

  /** The width of the frame at level 4: the medicines grid, wider than a page, plus padding. */
  function frameOf(view: ViewState): Rect {
    const layout = must(
      levelLayout(state, 4, { ...view.focus, elementId: E.reconcileList, stageId: S.caredFor }),
      'the level 4 layout',
    );
    return worldRect(layout, target);
  }

  describe('zoomAt', () => {
    it('goes from level 3 to 4 over the expanded card when its element has detail, anchored on the frame', () => {
      const view = reconcile3({ camera: camera(1.9, 40, -60) });
      const point = at(screenRect(view, target), 0.3, 0.6);
      const next = zoomAt(view, state, 1.2, point);
      expect(next.level).toBe(4);
      expect(next.focus).toBe(view.focus); // level 4 uses level 3's focus
      expect(next.selection).toStrictEqual(target);
      expect(next.transition).toStrictEqual(transitionFrom(view));
      expectAnchored(view, target, next, target, point);
      // The expanded card is 680 − 2 × 12 wide; the frame is as wide as level 4 lays it out.
      const card = worldRect(layoutOf(view), target);
      expect(card.width).toBe(656);
      expect(next.camera.scale).toBeCloseTo((1.9 * 1.2 * 656) / frameOf(view).width, 12);
    });

    it('clamps at the top of level 3 over the expanded card without detail, or another card', () => {
      const plain = viewAt(
        3,
        { stageId: S.caredFor, elementId: E.visitWeekly },
        { camera: camera(1.9, 40, -60) },
      );
      const point = centre(screenRect(plain, element(E.visitWeekly)));
      const clamped = zoomAt(plain, state, 1.5, point);
      expect(clamped.level).toBe(3);
      expect(clamped.camera.scale).toBe(SCALE_RANGE[3].max);
      // At level 3 of a step with detail, another card of the stage doesn't open it.
      const view = reconcile3({ camera: camera(1.9, 40, -60) });
      const other = centre(screenRect(view, element(E.visitWeekly)));
      const next = zoomAt(view, state, 1.5, other);
      expect(next.level).toBe(3);
      expect(next.camera.scale).toBe(SCALE_RANGE[3].max);
      expect(next.focus).toBe(view.focus);
    });

    it('clamps at the top of level 4: there is nothing deeper', () => {
      const view = reconcile4({ camera: camera(1.8, 10, 10) });
      const world = { x: 100, y: 100 };
      const point = worldToScreen(view.camera, world);
      const next = zoomAt(view, state, 1.5, point);
      expect(next.level).toBe(4);
      expect(next.camera.scale).toBe(SCALE_RANGE[4].max);
      expectPointNear(worldToScreen(next.camera, world), point);
      expect(next.transition).toBe(view.transition);
    });

    it('zooms around the pointer within the range at level 4', () => {
      const view = reconcile4();
      const point = { x: 300, y: 200 };
      const world = screenToWorld(view.camera, point);
      const next = zoomAt(view, state, 0.8, point);
      expect(next.level).toBe(4);
      expect(next.camera.scale).toBeCloseTo(0.8, 12);
      expectPointNear(worldToScreen(next.camera, world), point);
    });

    it('goes from level 4 to 3 anchored on the frame under the pointer, with the element selected', () => {
      const view = reconcile4({ camera: camera(0.6, 50, 20), selection: null });
      const point = at(screenRect(view, target), 0.7, 0.2);
      const next = zoomAt(view, state, 0.5, point);
      expect(next.level).toBe(3);
      expect(next.focus).toBe(view.focus);
      expect(next.selection).toStrictEqual(target);
      expect(next.transition).toStrictEqual(transitionFrom(view));
      expectAnchored(view, target, next, target, point);
      expect(next.camera.scale).toBeCloseTo(
        Math.max(SCALE_RANGE[3].min, (0.6 * 0.5 * frameOf(view).width) / 656),
        12,
      );
    });

    it('goes from level 4 to 3 anchored on the focus element over nothing', () => {
      const view = reconcile4({ camera: camera(0.6, 50, 20) });
      const frame = screenRect(view, target);
      const point = { x: frame.x + frame.width + 40, y: frame.y + 10 }; // right of the frame
      const next = zoomAt(view, state, 0.7, point);
      expect(next.level).toBe(3);
      expectAnchored(view, target, next, target, point);
    });
  });

  describe('zoomInto and zoomOut', () => {
    it("opens the expanded element's detail fitted as goTo(4) fits it (the open-detail button, B75)", () => {
      const view = reconcile3({ camera: camera(0.7, 25, -80) });
      const next = zoomInto(view, state, target);
      expect(next.level).toBe(4);
      expect(next.focus).toBe(view.focus);
      expect(next.selection).toStrictEqual(target);
      expect(next.transition).toStrictEqual(transitionFrom(view));
      expect(next.camera).toStrictEqual(goTo(view, state, 4, {}).camera);
      expect(next.camera).toStrictEqual({
        scale: 1,
        x: (VIEWPORT.width - frameOf(view).width) / 2,
        y: FIT_MARGIN,
      });
      // The selection is the expanded element at level 3, so Enter's default does the same.
      expect(zoomInto(view, state)).toStrictEqual(next);
    });

    it('changes nothing at level 3 for an element without detail or another element, nor at level 4', () => {
      const plain = viewAt(3, { stageId: S.caredFor, elementId: E.visitWeekly });
      expect(zoomInto(plain, state, element(E.visitWeekly))).toBe(plain);
      const view = reconcile3();
      expect(zoomInto(view, state, element(E.visitWeekly))).toBe(view);
      expect(zoomInto(view, state, cell(S.caredFor, L.backstage))).toBe(view);
      expect(zoomInto(view, state, stage(S.caredFor))).toBe(view);
      const level4 = reconcile4();
      expect(zoomInto(level4, state, target)).toBe(level4);
      expect(zoomInto(level4, state)).toBe(level4);
      expect(zoomInto(level4, state, element(E.visitWeekly))).toBe(level4);
    });

    it('goes from level 4 to 3 with the element selected, fitted as goTo(3) fits it (B75)', () => {
      const view = reconcile4({ camera: camera(1.3, -40, -300), selection: null });
      const next = zoomOut(view, state);
      expect(next.level).toBe(3);
      expect(next.focus).toBe(view.focus);
      expect(next.selection).toStrictEqual(target);
      expect(next.transition).toStrictEqual(transitionFrom(view));
      expect(next.camera).toStrictEqual(goTo(view, state, 3, {}).camera);
      // The expanded card is back at the middle of the room above the toolbar, at scale 1.
      expect(next.camera.scale).toBe(1);
      expectPointNear(centre(screenRect(next, target)), {
        x: VIEWPORT.width / 2,
        y: ROOM_MIDDLE,
      });
    });

    describe('with a frame taller than the window (B75)', () => {
      // A second page on "Open the shared care record" makes its frame 1,248 px tall, taller
      // than the 800 px window: 32 + 96 + 2 × (24 + 520) + 32.
      const page = must(frailty.detailPages[recordPage], 'the detail page');
      const twoPages = apply(state, frailtyId, [
        {
          type: 'addDetailPage',
          page: { ...page, id: '01M3TC5H00YYYYYYYYYYYYYYYY', title: 'Who can see what' },
        },
      ]);
      const ids = {
        level: 3 as const,
        serviceId: service.id,
        journeyId: frailtyId,
        stageId: recordStage,
        elementId: openRecord,
      };
      const step = element(openRecord);

      function detailIn(view: ViewState) {
        const layout = must(levelLayout(twoPages, 4, view.focus), 'the level 4 layout');
        if (layout.level !== 4) {
          throw new Error('Expected the detail layout.');
        }
        return layout.layout;
      }

      it("opens at its header: the frame's top FIT_MARGIN from the window's, the header just inside", () => {
        const view = { ...initialView(twoPages, ids, VIEWPORT), camera: camera(0.7, 25, -80) };
        const next = zoomInto(view, twoPages, step);
        expect(next.level).toBe(4);
        const detail = detailIn(next);
        expect(detail.bounds.height).toBe(1248);
        expect(detail.bounds.height).toBeGreaterThan(VIEWPORT.height);
        // The frame's top edge at FIT_MARGIN, as goTo(4) fits it; the header one padding below.
        expect(worldRectToScreen(next.camera, detail.bounds).y).toBe(FIT_MARGIN);
        const header = worldRectToScreen(next.camera, detail.header);
        expect(header.y).toBe(FIT_MARGIN + LEVEL_METRICS[4].padding);
        expect(header.y + header.height).toBeLessThan(VIEWPORT.height);
        expect(header.x).toBeGreaterThanOrEqual(0);
        expect(header.x + header.width).toBeLessThanOrEqual(VIEWPORT.width);
      });

      it('brings the expanded card fully back on screen after panning far down the frame', () => {
        const opened = initialView(twoPages, { ...ids, level: 4 }, VIEWPORT);
        expect(opened.level).toBe(4);
        // Down past the second page: the frame's top is now 2,000 px above the window.
        const panned = panBy(opened, 0, -2000);
        const next = zoomOut(panned, twoPages);
        expect(next.level).toBe(3);
        expect(next.selection).toStrictEqual(step);
        const card = screenRect(next, step, twoPages);
        expect(card.x).toBeGreaterThanOrEqual(0);
        expect(card.y).toBeGreaterThanOrEqual(0);
        expect(card.x + card.width).toBeLessThanOrEqual(VIEWPORT.width);
        expect(card.y + card.height).toBeLessThanOrEqual(VIEWPORT.height);
      });
    });

    it('opens, closes and opens again with increasing transition ids', () => {
      const opened = zoomInto(reconcile3(), state, target);
      const closed = zoomOut(opened, state);
      const again = zoomInto(closed, state);
      expect([opened, closed, again].map((view) => view.transition?.id)).toStrictEqual([1, 2, 3]);
      expect(closed.transition?.from.level).toBe(4);
      expect(again.level).toBe(4);
    });
  });

  describe('goTo, initialView and select', () => {
    it('fits level 4 like level 2: scale 1, centred across when it fits, FIT_MARGIN from the top', () => {
      const next = goTo(viewAt(1), state, 4, { stageId: S.caredFor, elementId: E.reconcileList });
      expect(next.level).toBe(4);
      expect(next.focus).toStrictEqual({
        serviceId: service.id,
        journeyId: frailtyId,
        stageId: S.caredFor,
        elementId: E.reconcileList,
      });
      expect(next.selection).toStrictEqual(target);
      const frame = frameOf(next);
      expect(next.camera).toStrictEqual({
        scale: 1,
        x: (VIEWPORT.width - frame.width) / 2,
        y: FIT_MARGIN,
      });
      // Too narrow to fit: FIT_MARGIN from the left.
      const narrow = goTo(setViewport(next, { width: 600, height: 800 }), state, 4, {});
      expect(narrow.camera).toStrictEqual({ scale: 1, x: FIT_MARGIN, y: FIT_MARGIN });
      expect(goTo(next, state, 4, {})).toBe(next);
    });

    it('falls back to level 3 for an element without detail', () => {
      const next = goTo(viewAt(1), state, 4, { stageId: S.caredFor, elementId: E.visitWeekly });
      expect(next.level).toBe(3);
      expect(next.focus.elementId).toBe(E.visitWeekly);
      expect(next.camera).toStrictEqual(goTo(next, state, 3, {}).camera);
    });

    it('opens level 4 from a URL, fitted with the element selected, or level 3 without detail', () => {
      for (const [elementId, stageId] of [
        [E.reconcileList, S.caredFor],
        [openRecord, recordStage],
      ] as const) {
        const view = initialView(
          state,
          { level: 4, serviceId: service.id, journeyId: frailtyId, stageId, elementId },
          VIEWPORT,
        );
        expect(view.level).toBe(4);
        expect(view.selection).toStrictEqual(element(elementId));
        expect(view.camera).toStrictEqual(goTo(view, state, 4, {}).camera);
        expect(view.transition).toBeNull();
      }
      const plain = initialView(
        state,
        {
          level: 4,
          serviceId: service.id,
          journeyId: frailtyId,
          stageId: S.caredFor,
          elementId: E.visitWeekly,
        },
        VIEWPORT,
      );
      expect(plain.level).toBe(3);
      expect(plain.selection).toStrictEqual(element(E.visitWeekly));
    });

    it('selects only the focus element at level 4', () => {
      const view = reconcile4();
      expect(view.selection).toStrictEqual(target);
      const cleared = select(view, state, null);
      expect(cleared.selection).toBeNull();
      expect(cleared.camera).toBe(view.camera);
      expect(select(cleared, state, target).selection).toStrictEqual(target);
      expect(select(view, state, target)).toBe(view);
      for (const entity of [
        element(E.visitWeekly),
        cell(S.caredFor, L.backstage),
        stage(S.caredFor),
        lane(L.person),
        journey(frailtyId),
      ]) {
        expect(select(view, state, entity)).toBe(view);
        expect(select(cleared, state, entity)).toBe(cleared);
      }
    });
  });

  describe('reconcile', () => {
    it('returns the same view while the element and its detail are there', () => {
      const view = reconcile4();
      expect(reconcile(view, state, state)).toBe(view);
      const unrelated = apply(state, frailtyId, [
        { type: 'removeElement', elementId: E.askForHelp },
      ]);
      expect(reconcile(view, unrelated, state)).toBe(view);
    });

    it('goes back to level 3, fitted, with the element selected when its detail is gone', () => {
      const view = reconcile4({ selection: null });
      const next = apply(state, frailtyId, [
        { type: 'detachChildJourney', elementId: E.reconcileList },
      ]);
      const result = reconcile(view, next, state);
      expect(result.level).toBe(3);
      expect(result.focus).toBe(view.focus);
      expect(result.selection).toStrictEqual(target);
      expect(result.transition).toStrictEqual(transitionFrom(view));
      expect(result.camera).toStrictEqual(goTo(result, next, 3, {}).camera);
      // The same for the last detail page of the shared record step.
      const record = viewAt(4, { stageId: recordStage, elementId: openRecord });
      const noPage = apply(state, frailtyId, [{ type: 'removeDetailPage', pageId: recordPage }]);
      expect(reconcile(record, noPage, state).level).toBe(3);
    });

    it('goes to level 2 with its old cell selected when the element is gone, as at level 3', () => {
      const view = reconcile4();
      const next = apply(state, frailtyId, [{ type: 'removeElement', elementId: E.reconcileList }]);
      const result = reconcile(view, next, state);
      expect(result.level).toBe(2);
      expect(result.focus).toStrictEqual({ ...view.focus, elementId: null });
      const old = must(frailty.elements[E.reconcileList], 'the old element');
      expect(result.selection).toStrictEqual(cell(old.stageId, old.laneId));
      expect(result.transition).toStrictEqual(transitionFrom(view));
    });

    it('keeps level 4 for an element that moved stage, its focus stage following it', () => {
      const view = reconcile4();
      const next = apply(state, frailtyId, [
        {
          type: 'moveElement',
          elementId: E.reconcileList,
          stageId: S.returnHome,
          laneId: L.backstage,
          slot: 0,
        },
      ]);
      const result = reconcile(view, next, state);
      expect(result.level).toBe(4);
      expect(result.focus).toStrictEqual({ ...view.focus, stageId: S.returnHome });
      expect(result.selection).toBe(view.selection);
      expect(result.camera).toBe(view.camera);
      // The frame is the same, so there is nothing to cross-fade.
      expect(result.transition).toBe(view.transition);
      expect(reconcile(result, next, next)).toBe(result);
    });

    it('goes to level 1 when the focus stage is gone, as at level 3', () => {
      const view = reconcile4();
      const next = apply(state, frailtyId, [
        { type: 'removeStage', stageId: S.caredFor, cascade: true },
      ]);
      expect(reconcile(view, next, state).level).toBe(1);
    });
  });
});
