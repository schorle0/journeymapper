import type {
  Id,
  JourneySnapshot,
  LayoutEntity,
  Point,
  Rect,
  WorkspaceState,
} from '@journeymapper/model';

import { anchoredCamera, resolveAnchor } from './anchor';
import { clampScale, rectCentre, sameCamera, screenToWorld, worldRectToScreen } from './camera';
import type { Camera } from './camera';
import { entityExists, entityStageId, sameEntity, sameFocus } from './entities';
import { isHiddenBy, isHiddenElement } from './filter';
import type { StatusFilter } from './filter';
import { focusSnapshot, levelEntityRect, levelHitTest, levelLayout, SCALE_RANGE } from './levels';
import type { Focus, Level, LevelLayout } from './levels';
import type { UrlView } from './url';

// The view state and every way it changes (docs/APP-CONTRACT.md sections 7.1 to 7.4, and level 4
// from docs/DEPTH-CONTRACT.md section 6.1): continuous zoom with level changes and the anchor
// rule, keyboard and breadcrumb zooms, selection, and reconciling after the workspace changes.
// Pure: no React, no DOM, no clock, and nothing passed in is changed. Every function returns the
// same object when nothing changes.

/** Everything the canvas needs to know about where the person is looking. */
export interface ViewState {
  level: Level;
  focus: Focus;
  selection: LayoutEntity | null;
  camera: Camera;
  viewport: { width: number; height: number };
  transition: { id: number; from: { level: Level; focus: Focus; camera: Camera } } | null;
  /**
   * The status filter (VISUAL-CONTRACT 5.3): the steps the grid leaves out at levels 1 to 3.
   * Absent means `everything`, so a view without it is the view the contract describes.
   */
  filter?: StatusFilter;
}

/** The space `goTo` leaves around fitted content, in screen pixels. */
export const FIT_MARGIN = 32;

/**
 * The room the canvas toolbar takes at the foot of the canvas (VISUAL-CONTRACT 5.3), in screen
 * pixels: its 54 px (a 44 px target, 4 px of padding and a hairline above and below) and the 16 px
 * under it. `shell/Toolbar.css` draws it so, and a test keeps the two together.
 */
export const TOOLBAR_ROOM = 70;

/**
 * The space a fit leaves under the content: the toolbar's room and half a margin above it, so the
 * toolbar never sits over the grid's last row right after a fit. Panning and zooming afterwards
 * may still pass content under it.
 */
export const FIT_MARGIN_BOTTOM = TOOLBAR_ROOM + FIT_MARGIN / 2;

const NO_FOCUS: Focus = Object.freeze({
  serviceId: null,
  journeyId: null,
  stageId: null,
  elementId: null,
});

// --- Building blocks ---------------------------------------------------------------------------

/** The focus with the fields deeper than `level` set to `null`. Level 4 uses level 3's fields. */
function focusAt(level: Level, focus: Focus): Focus {
  return {
    serviceId: focus.serviceId,
    journeyId: level >= 1 ? focus.journeyId : null,
    stageId: level >= 2 ? focus.stageId : null,
    elementId: level >= 3 ? focus.elementId : null,
  };
}

/** The transition into a new level or focus: one id on from the current one, or 1. */
function nextTransition(view: ViewState): NonNullable<ViewState['transition']> {
  return {
    id: (view.transition?.id ?? 0) + 1,
    from: { level: view.level, focus: view.focus, camera: view.camera },
  };
}

interface ViewChange {
  level?: Level;
  focus?: Focus;
  selection?: LayoutEntity | null;
  camera?: Camera;
}

/**
 * The view with some parts replaced. Parts equal to the current ones keep their objects, and the
 * view itself comes back when nothing differs. A level change always sets a transition; with
 * `focusTransition`, so does a focus change (`select` at levels 2 and 3).
 */
function change(view: ViewState, next: ViewChange, focusTransition = false): ViewState {
  const level = next.level ?? view.level;
  const focus =
    next.focus === undefined || sameFocus(next.focus, view.focus) ? view.focus : next.focus;
  const selection =
    next.selection === undefined || sameEntity(next.selection, view.selection)
      ? view.selection
      : next.selection;
  const camera =
    next.camera === undefined || sameCamera(next.camera, view.camera) ? view.camera : next.camera;
  const transitions = level !== view.level || (focusTransition && focus !== view.focus);
  if (
    !transitions &&
    focus === view.focus &&
    selection === view.selection &&
    camera === view.camera
  ) {
    return view;
  }
  return {
    ...view,
    level,
    focus,
    selection,
    camera,
    transition: transitions ? nextTransition(view) : view.transition,
  };
}

/**
 * The camera that fits a level into the viewport (7.4, `goTo`): levels 0 and 1 fit the whole
 * layout; level 3 centres the expanded card at scale 1; levels 2 and 4 show the layout at scale 1
 * from the top, centred across when it fits. The room it fits into is the viewport less
 * FIT_MARGIN at the top, the left and the right, and FIT_MARGIN_BOTTOM at the foot, where the
 * canvas toolbar floats (VISUAL-CONTRACT 5.3).
 */
function fitCamera(layout: LevelLayout, viewport: { width: number; height: number }): Camera {
  const range = SCALE_RANGE[layout.level];
  const bounds = layout.layout.bounds;
  const availableWidth = viewport.width - 2 * FIT_MARGIN;
  const availableHeight = viewport.height - FIT_MARGIN - FIT_MARGIN_BOTTOM;
  // Centred in the room where the content fits on an axis, else FIT_MARGIN from the top or the
  // left.
  const place = (start: number, size: number, scale: number, room: number) =>
    size * scale <= room
      ? FIT_MARGIN + (room - size * scale) / 2 - start * scale
      : FIT_MARGIN - start * scale;

  if (layout.level === 0 || layout.level === 1) {
    const scale = clampScale(
      Math.min(availableWidth / bounds.width, availableHeight / bounds.height),
      range,
    );
    return {
      scale,
      x: place(bounds.x, bounds.width, scale, availableWidth),
      y: place(bounds.y, bounds.height, scale, availableHeight),
    };
  }

  const scale = clampScale(1, range);
  const expanded =
    layout.level === 3 ? layout.layout.cards.find((card) => card.expanded) : undefined;
  if (expanded !== undefined) {
    const centre = rectCentre(expanded.rect);
    // Centred across the viewport, and down the room above the toolbar.
    return {
      scale,
      x: viewport.width / 2 - centre.x * scale,
      y: FIT_MARGIN + availableHeight / 2 - centre.y * scale,
    };
  }
  return {
    scale,
    x: place(bounds.x, bounds.width, scale, availableWidth),
    y: FIT_MARGIN - bounds.y * scale,
  };
}

/** The first service by id, so the choice doesn't depend on key order. */
function firstServiceId(state: WorkspaceState): Id | null {
  const ids = Object.keys(state.services).sort();
  return ids[0] ?? null;
}

/**
 * The deepest level up to `level` whose focus exists in `state`, top down: a missing or unknown
 * service becomes the first service; then the journey must be one of the service's, the stage
 * one of the journey's, and the element one of the stage's; level 4 also needs the element to
 * have detail. No services: level 0, no focus.
 */
function resolveFocus(
  state: WorkspaceState,
  level: Level,
  focus: Focus,
): { level: Level; focus: Focus } {
  const known = focus.serviceId === null ? undefined : state.services[focus.serviceId];
  const serviceId = known === undefined ? firstServiceId(state) : known.id;
  const service = serviceId === null ? undefined : state.services[serviceId];
  if (service === undefined) {
    return { level: 0, focus: NO_FOCUS };
  }
  const atService: Focus = { ...NO_FOCUS, serviceId: service.id };
  const { journeyId, stageId, elementId } = focus;
  const snapshot =
    journeyId !== null && service.journeyIds.includes(journeyId)
      ? state.journeys[journeyId]?.draft
      : undefined;
  if (level === 0 || journeyId === null || snapshot === undefined) {
    return { level: 0, focus: atService };
  }
  const atJourney: Focus = { ...atService, journeyId };
  if (level === 1 || stageId === null || snapshot.stages[stageId] === undefined) {
    return { level: 1, focus: atJourney };
  }
  const atStage: Focus = { ...atJourney, stageId };
  if (level === 2 || elementId === null || snapshot.elements[elementId]?.stageId !== stageId) {
    return { level: 2, focus: atStage };
  }
  const atElement: Focus = { ...atStage, elementId };
  return level === 4 && hasDetail(state, atElement)
    ? { level: 4, focus: atElement }
    : { level: 3, focus: atElement };
}

/** Whether the focus element has detail to show at level 4: pages or a child journey. */
function hasDetail(state: WorkspaceState, focus: Focus): boolean {
  return levelLayout(state, 4, focus) !== null;
}

/**
 * Takes a step fitted as `goTo` fits the new level, instead of anchored: the keyboard's moves
 * between levels 3 and 4 (B75). `null` when the new level has no layout.
 */
function fitStep(view: ViewState, state: WorkspaceState, step: Step): ViewState | null {
  const layout = levelLayout(state, step.level, step.focus, view.filter);
  return layout === null ? null : moveTo(view, layout, step.level, step.focus, step.selection);
}

/** Moves to a level and focus, fitted as `goTo` fits, with the given selection. */
function moveTo(
  view: ViewState,
  layout: LevelLayout | null,
  level: Level,
  focus: Focus,
  selection: LayoutEntity | null,
): ViewState {
  const camera = layout === null ? view.camera : fitCamera(layout, view.viewport);
  return change(view, { level, focus, selection, camera });
}

/** The focus of the level a level change goes to, the anchor to resolve and the new selection. */
interface Step {
  level: Level;
  focus: Focus;
  anchor: LayoutEntity;
  selection: LayoutEntity | null;
}

/**
 * The step into the level below for an entity of the current level (7.2, 7.4): a journey or
 * segment at level 0 → level 1; a stage, cell or (with the pointer) element at level 1 →
 * level 2; an element at level 1 with `direct` (the keyboard), or at level 2 → level 3; the
 * expanded element at level 3 → level 4 when it has detail (DEPTH-CONTRACT 6.1). The selection
 * becomes the entity, a segment becoming its stage. `null` when the entity allows no step.
 */
function stepInto(
  view: ViewState,
  state: WorkspaceState,
  entity: LayoutEntity,
  direct: boolean,
): Step | null {
  const { focus } = view;
  if (view.level === 0) {
    if (entity.kind !== 'segment' && entity.kind !== 'journey') {
      return null;
    }
    const selection: LayoutEntity =
      entity.kind === 'segment' ? { kind: 'stage', stageId: entity.stageId } : entity;
    return {
      level: 1,
      focus: focusAt(1, { ...focus, journeyId: entity.journeyId }),
      anchor: entity,
      selection,
    };
  }
  if (view.level === 3) {
    // Only the expanded card opens its detail; the other cards just select (7.4).
    return entity.kind === 'element' &&
      entity.elementId === focus.elementId &&
      hasDetail(state, focus)
      ? { level: 4, focus, anchor: entity, selection: entity }
      : null;
  }
  const snapshot = focusSnapshot(state, focus);
  if (snapshot === undefined || view.level === 4) {
    return null;
  }
  const stageId = entityStageId(snapshot, entity);
  if (stageId === null) {
    return null;
  }
  if (entity.kind === 'element' && (view.level === 2 || direct)) {
    return {
      level: 3,
      focus: { ...focus, stageId, elementId: entity.elementId },
      anchor: entity,
      selection: entity,
    };
  }
  if (view.level === 1 && entity.kind !== 'segment') {
    return {
      level: 2,
      focus: focusAt(2, { ...focus, stageId }),
      anchor: entity,
      selection: entity,
    };
  }
  return null;
}

/**
 * The step out to the level above (7.2, 7.4), anchored on `hit` or, over nothing, on the focus:
 * the focus element at levels 3 and 4, the focus stage at level 2, the focus journey at level 1.
 * The selection becomes the focus element (4 → 3 and 3 → 2), stays (2 → 1), or becomes the
 * journey (1 → 0).
 */
function stepOut(view: ViewState, hit: LayoutEntity | null): Step | null {
  const { focus } = view;
  switch (view.level) {
    case 0:
      return null;
    case 1: {
      if (focus.journeyId === null) {
        return null;
      }
      const journey: LayoutEntity = { kind: 'journey', journeyId: focus.journeyId };
      return { level: 0, focus: focusAt(0, focus), anchor: hit ?? journey, selection: journey };
    }
    case 2: {
      if (focus.stageId === null) {
        return null;
      }
      return {
        level: 1,
        focus: focusAt(1, focus),
        anchor: hit ?? { kind: 'stage', stageId: focus.stageId },
        selection: view.selection,
      };
    }
    case 3: {
      if (focus.elementId === null) {
        return null;
      }
      const element: LayoutEntity = { kind: 'element', elementId: focus.elementId };
      return { level: 2, focus: focusAt(2, focus), anchor: hit ?? element, selection: element };
    }
    case 4: {
      if (focus.elementId === null) {
        return null;
      }
      const element: LayoutEntity = { kind: 'element', elementId: focus.elementId };
      return { level: 3, focus, anchor: hit ?? element, selection: element };
    }
  }
}

/**
 * Takes a step with the anchor rule: resolves the anchor, then sets the new level's camera so
 * the point (from `pointFor`, given the resolved entity's old screen rect) keeps its relative
 * place inside the entity, at `scale × oldRect.width / newRect.width`. `null` when the new level
 * has no layout or the anchor doesn't resolve.
 */
function takeStep(
  view: ViewState,
  state: WorkspaceState,
  from: LevelLayout,
  step: Step,
  scale: number | 'fit',
  pointFor: (oldScreenRect: Rect) => Point,
): ViewState | null {
  const to = levelLayout(state, step.level, step.focus, view.filter);
  const anchor = to === null ? null : resolveAnchor(state, from, to, step.anchor);
  if (to === null || anchor === null) {
    return null;
  }
  const point = pointFor(worldRectToScreen(view.camera, anchor.fromRect));
  // Keyboard zooms land at the scale `goTo` would fit the new level at, so Enter always opens
  // something readable and Esc always gives the overview back (7.4).
  const camera =
    scale === 'fit'
      ? anchoredCamera(
          view.camera,
          anchor,
          point,
          fitCamera(to, view.viewport).scale,
          SCALE_RANGE[step.level],
          true,
        )
      : anchoredCamera(view.camera, anchor, point, scale, SCALE_RANGE[step.level]);
  return change(view, {
    level: step.level,
    focus: step.focus,
    selection: step.selection,
    camera,
  });
}

/** Zooms the camera to `scale` around a screen point, so the world point under it stays put. */
function zoomCamera(view: ViewState, scale: number, point: Point): ViewState {
  if (scale === view.camera.scale) {
    return view;
  }
  const world = screenToWorld(view.camera, point);
  return change(view, {
    camera: { scale, x: point.x - world.x * scale, y: point.y - world.y * scale },
  });
}

// --- Viewport and camera -----------------------------------------------------------------------

/**
 * The view for an app opening on a URL (7.4): the URL's level and focus as far as they exist in
 * the state (an element without detail falls back to level 3, a missing element to level 2, a
 * missing stage to level 1, and so on), fitted as `goTo` fits, with the focus element selected at
 * levels 3 and 4 and nothing selected otherwise. No state or no services: level 0 with no focus.
 */
export function initialView(
  state: WorkspaceState | null,
  url: UrlView,
  viewport: { width: number; height: number },
): ViewState {
  const base: ViewState = {
    level: 0,
    focus: NO_FOCUS,
    selection: null,
    camera: { scale: 1, x: 0, y: 0 },
    viewport: { width: viewport.width, height: viewport.height },
    transition: null,
  };
  if (state === null) {
    return base;
  }
  const target = resolveFocus(state, url.level, {
    serviceId: url.serviceId ?? null,
    journeyId: url.journeyId ?? null,
    stageId: url.stageId ?? null,
    elementId: url.elementId ?? null,
  });
  const layout = levelLayout(state, target.level, target.focus);
  return {
    ...base,
    level: target.level,
    focus: target.focus,
    selection:
      target.level >= 3 && target.focus.elementId !== null
        ? { kind: 'element', elementId: target.focus.elementId }
        : null,
    camera: layout === null ? base.camera : fitCamera(layout, base.viewport),
  };
}

/** The view with a new viewport size. The camera stays where it is. */
export function setViewport(view: ViewState, size: { width: number; height: number }): ViewState {
  if (size.width === view.viewport.width && size.height === view.viewport.height) {
    return view;
  }
  return { ...view, viewport: { width: size.width, height: size.height } };
}

/** Moves the camera by screen pixels. */
export function panBy(view: ViewState, dx: number, dy: number): ViewState {
  if ((dx === 0 && dy === 0) || !Number.isFinite(dx) || !Number.isFinite(dy)) {
    return view;
  }
  const { camera } = view;
  return { ...view, camera: { scale: camera.scale, x: camera.x + dx, y: camera.y + dy } };
}

// --- Zooming -----------------------------------------------------------------------------------

/**
 * Continuous zoom by `factor` around a screen point (7.2). Within the level's scale range the
 * world point under the pointer stays under it. Past the top it goes one level deeper when what
 * is under the pointer allows it (a segment or journey row at level 0; an element, cell or stage
 * at level 1; an element at level 2; the expanded card at level 3 when its element has detail),
 * else clamps at the top, as it always does at level 4. Past the bottom it goes one level out,
 * and clamps at level 0. Level changes follow the anchor rule (7.3).
 */
export function zoomAt(
  view: ViewState,
  state: WorkspaceState,
  factor: number,
  point: Point,
): ViewState {
  if (!Number.isFinite(factor) || factor <= 0) {
    return view;
  }
  const range = SCALE_RANGE[view.level];
  const scale = view.camera.scale * factor;
  if (scale >= range.min && scale <= range.max) {
    return zoomCamera(view, scale, point);
  }
  const from = levelLayout(state, view.level, view.focus, view.filter);
  if (from !== null) {
    const hit = levelHitTest(from, screenToWorld(view.camera, point));
    let step: Step | null;
    if (scale > range.max) {
      step = hit === null ? null : stepInto(view, state, hit, false);
    } else {
      step = stepOut(view, hit);
    }
    const next = step === null ? null : takeStep(view, state, from, step, scale, () => point);
    if (next !== null) {
      return next;
    }
  }
  return zoomCamera(view, clampScale(scale, range), point);
}

/**
 * Zooms into an entity, by default the selection (7.4): a journey or segment at level 0 →
 * level 1; a stage or cell at level 1 → level 2; an element at level 1 or 2 → level 3 directly;
 * the expanded element at level 3 → level 4 when it has detail (the open-detail button). The
 * entity's screen centre stays put (7.3), and it becomes the selection (a segment becomes its
 * stage). Two moves fit the new level as `goTo` does instead: a journey row opens level 1 fitted,
 * and a step's detail opens at level 4 fitted, so a frame taller than the window opens at its
 * header (B75). Nothing changes at level 4, for anything else at level 3, for a lane or the
 * journey below level 0, or for an entity the level doesn't show.
 */
export function zoomInto(
  view: ViewState,
  state: WorkspaceState,
  entity?: LayoutEntity | null,
): ViewState {
  const target = entity === undefined ? view.selection : entity;
  const from = levelLayout(state, view.level, view.focus, view.filter);
  if (target === null || from === null || levelEntityRect(from, target) === null) {
    return view;
  }
  // A row opens the whole grid, far bigger than the row, so keeping the row's centre still would
  // push half the grid off screen. There is no smaller place to keep: fit the level instead.
  if (view.level === 0 && target.kind === 'journey') {
    const opened = goTo(view, state, 1, { journeyId: target.journeyId });
    return opened.level === 1 ? { ...opened, selection: target } : view;
  }
  const step = stepInto(view, state, target, true);
  if (step === null) {
    return view;
  }
  // The frame is far taller than the card when it holds pages or a child journey, so keeping
  // the card's centre would put its header off screen: fit level 4 instead (B75).
  const next =
    step.level === 4
      ? fitStep(view, state, step)
      : takeStep(view, state, from, step, 'fit', rectCentre);
  return next ?? view;
}

/**
 * Zooms out one level (7.4), keeping the focus's screen centre still: 3 → 2 with the focus
 * element selected, 2 → 1 keeping the selection, 1 → 0 with the journey selected. 4 → 3 fits
 * level 3 as `goTo` does instead, with the focus element selected, so Esc always brings the
 * expanded card back on screen however far the frame was panned (B75). Nothing at level 0. A
 * focus that doesn't resolve fits the level above instead.
 */
export function zoomOut(view: ViewState, state: WorkspaceState): ViewState {
  if (view.level === 0) {
    return view;
  }
  const from = levelLayout(state, view.level, view.focus, view.filter);
  const step = from === null ? null : stepOut(view, null);
  let next: ViewState | null = null;
  if (from !== null && step !== null) {
    next =
      step.level === 3 && view.level === 4
        ? fitStep(view, state, step)
        : takeStep(view, state, from, step, 'fit', rectCentre);
  }
  return next ?? goTo(view, state, (view.level - 1) as Level, {});
}

/**
 * Goes to a level and focus (the breadcrumb, the URL), fitting instead of anchoring (7.4). The
 * given focus fields replace the current ones; the result is the deepest level up to `level`
 * whose focus exists (level 4 needs an element with detail). Levels 0 and 1 fit the whole
 * layout, levels 2 and 4 show the layout at scale 1 from the top, and level 3 centres the
 * expanded card at scale 1. The selection stays when the new level shows it; otherwise it
 * becomes the journey just left at level 0, the focus element at levels 3 and 4, and nothing at
 * levels 1 and 2.
 */
export function goTo(
  view: ViewState,
  state: WorkspaceState,
  level: Level,
  focus: Partial<Focus>,
): ViewState {
  const merged: Focus = {
    serviceId: focus.serviceId === undefined ? view.focus.serviceId : focus.serviceId,
    journeyId: focus.journeyId === undefined ? view.focus.journeyId : focus.journeyId,
    stageId: focus.stageId === undefined ? view.focus.stageId : focus.stageId,
    elementId: focus.elementId === undefined ? view.focus.elementId : focus.elementId,
  };
  const target = resolveFocus(state, level, merged);
  // A step the filter hides can't be the focus: going to one shows everything again.
  const shown = revealing(
    view,
    state,
    target.focus,
    target.level >= 3 ? target.focus.elementId : null,
  );
  const layout = levelLayout(state, target.level, target.focus, shown.filter);
  return moveTo(shown, layout, target.level, target.focus, carrySelection(shown, target, layout));
}

/**
 * The view with no filter when `elementId` names a step of the focus's journey that the view's
 * filter hides: going to it, or selecting it, shows everything again rather than a step that has
 * no card. The same view otherwise.
 */
function revealing(
  view: ViewState,
  state: WorkspaceState,
  focus: Focus,
  elementId: Id | null,
): ViewState {
  const snapshot = focusSnapshot(state, focus);
  if (
    view.filter === undefined ||
    elementId === null ||
    snapshot === undefined ||
    !isHiddenElement(snapshot, elementId, view.filter)
  ) {
    return view;
  }
  return withFilter(view, 'everything');
}

/** The view with this filter; `everything` is no filter at all, so the key goes. */
function withFilter(view: ViewState, filter: StatusFilter): ViewState {
  if (filter === 'everything') {
    const next = { ...view };
    delete next.filter;
    return next;
  }
  return { ...view, filter };
}

/** The selection after `goTo` (see there). */
function carrySelection(
  view: ViewState,
  target: { level: Level; focus: Focus },
  layout: LevelLayout | null,
): LayoutEntity | null {
  if (layout === null) {
    return null;
  }
  const { selection } = view;
  const shown = (entity: LayoutEntity | null): boolean =>
    entity !== null && levelEntityRect(layout, entity) !== null;
  if (target.level === 0) {
    const candidates = [
      selection?.kind === 'journey' || selection?.kind === 'segment' ? selection.journeyId : null,
      view.focus.journeyId,
    ];
    for (const journeyId of candidates) {
      const journey: LayoutEntity | null =
        journeyId === null ? null : { kind: 'journey', journeyId };
      if (shown(journey)) {
        return journey;
      }
    }
    return null;
  }
  if (target.level >= 3 && target.focus.elementId !== null) {
    // At level 3 the selected element is the expanded one, as `select` keeps it; level 4 shows
    // nothing else.
    return selection !== null && selection.kind !== 'element' && shown(selection)
      ? selection
      : { kind: 'element', elementId: target.focus.elementId };
  }
  return shown(selection) ? selection : null;
}

// --- Selection ---------------------------------------------------------------------------------

/**
 * Selects an entity (7.4), or nothing with `null`. At level 0 a journey or segment selects the
 * journey. At level 2 an entity in another stage makes that stage the focus. At level 3 another
 * element becomes the expanded one (its stage the focus stage), and anything else in the focus
 * stage just selects; a cell or stage of another stage goes to level 2 of that stage. At level 4
 * only the focus element can be selected. The camera never moves, and a focus or level change
 * sets a transition. Entities that don't exist in the focus journey (or, at level 0, journeys
 * not in the service) change nothing.
 */
export function select(
  view: ViewState,
  state: WorkspaceState,
  entity: LayoutEntity | null,
): ViewState {
  if (entity === null) {
    return change(view, { selection: null });
  }
  const { focus } = view;

  if (view.level === 0) {
    if (entity.kind !== 'journey' && entity.kind !== 'segment') {
      return view;
    }
    const service = focus.serviceId === null ? undefined : state.services[focus.serviceId];
    if (
      service === undefined ||
      !service.journeyIds.includes(entity.journeyId) ||
      state.journeys[entity.journeyId] === undefined
    ) {
      return view;
    }
    return change(view, { selection: { kind: 'journey', journeyId: entity.journeyId } });
  }
  if (view.level === 4) {
    return entity.kind === 'element' && entity.elementId === focus.elementId
      ? change(view, { selection: entity })
      : view;
  }

  const snapshot = focusSnapshot(state, focus);
  if (snapshot === undefined || !entityExists(snapshot, entity)) {
    return view;
  }
  if (entity.kind === 'element' && view.filter !== undefined) {
    // A step the filter hides has no card to select: selecting it shows everything again.
    const shown = revealing(view, state, focus, entity.elementId);
    if (shown !== view) {
      return select(shown, state, entity);
    }
  }
  // Below level 0 a segment is its stage.
  const target: LayoutEntity =
    entity.kind === 'segment' ? { kind: 'stage', stageId: entity.stageId } : entity;
  const stageId = entityStageId(snapshot, target);
  if (view.level === 1 || stageId === null) {
    return change(view, { selection: target });
  }
  if (view.level === 2) {
    return change(view, { focus: { ...focus, stageId }, selection: target }, true);
  }
  if (target.kind === 'element') {
    return change(
      view,
      { focus: { ...focus, stageId, elementId: target.elementId }, selection: target },
      true,
    );
  }
  if (stageId === focus.stageId) {
    return change(view, { selection: target });
  }
  return change(view, { level: 2, focus: focusAt(2, { ...focus, stageId }), selection: target });
}

/** Clears the transition with this id; a stale id changes nothing. */
export function endTransition(view: ViewState, id: number): ViewState {
  if (view.transition === null || view.transition.id !== id) {
    return view;
  }
  return { ...view, transition: null };
}

// --- Reconciling -------------------------------------------------------------------------------

/**
 * What a selection becomes once the workspace has changed (7.4): itself while it exists in the
 * focus journey (at level 0, in the service); else, for an element, its old cell from
 * `previous`, else its old stage; for a cell, its stage; else nothing.
 */
function reconcileSelection(
  view: ViewState,
  state: WorkspaceState,
  previous: WorkspaceState | null,
): LayoutEntity | null {
  const { selection, focus } = view;
  if (selection === null) {
    return null;
  }
  if (view.level === 0) {
    const service = focus.serviceId === null ? undefined : state.services[focus.serviceId];
    return selection.kind === 'journey' &&
      service?.journeyIds.includes(selection.journeyId) === true &&
      state.journeys[selection.journeyId] !== undefined
      ? selection
      : null;
  }
  const snapshot = focusSnapshot(state, focus);
  if (snapshot === undefined) {
    return null;
  }
  const hidden =
    selection.kind === 'element' && isHiddenElement(snapshot, selection.elementId, view.filter);
  if (selection.kind !== 'segment' && entityExists(snapshot, selection) && !hidden) {
    return selection;
  }
  let cell: { stageId: Id; laneId: Id } | null = null;
  if (selection.kind === 'element') {
    // A step the filter hides is still in the journey: its cell is where it is now.
    const old =
      snapshot.elements[selection.elementId] ??
      (previous === null || focus.journeyId === null
        ? undefined
        : previous.journeys[focus.journeyId]?.draft.elements[selection.elementId]);
    cell = old === undefined ? null : { stageId: old.stageId, laneId: old.laneId };
  } else if (selection.kind === 'cell') {
    cell = selection;
  }
  return cellOrStage(snapshot, cell);
}

/** A cell while it exists, else its stage while that exists, else nothing. */
function cellOrStage(
  snapshot: JourneySnapshot,
  cell: { stageId: Id; laneId: Id } | null,
): LayoutEntity | null {
  if (cell === null || snapshot.stages[cell.stageId] === undefined) {
    return null;
  }
  return snapshot.lanes[cell.laneId] === undefined
    ? { kind: 'stage', stageId: cell.stageId }
    : { kind: 'cell', stageId: cell.stageId, laneId: cell.laneId };
}

/**
 * Settles the selection at the current level after a change: reconciled as above, and kept
 * inside the focus stage at levels 2 and 3. At level 2 a selection now in another stage (an
 * element that moved) takes the focus with it, as `select` would. At level 3 one in another
 * stage, or an element other than the expanded one, gives way to the focus element.
 */
function settleSelection(
  view: ViewState,
  state: WorkspaceState,
  previous: WorkspaceState | null,
): ViewState {
  const selection = reconcileSelection(view, state, previous);
  const snapshot = focusSnapshot(state, view.focus);
  const stageId =
    selection === null || snapshot === undefined ? null : entityStageId(snapshot, selection);
  const elsewhere = stageId !== null && stageId !== view.focus.stageId;
  if (view.level === 2 && elsewhere) {
    return select(change(view, { selection }), state, selection);
  }
  const { elementId } = view.focus;
  if (
    view.level === 3 &&
    elementId !== null &&
    (elsewhere || (selection?.kind === 'element' && selection.elementId !== elementId))
  ) {
    return change(view, { selection: { kind: 'element', elementId } });
  }
  return change(view, { selection });
}

/**
 * Keeps the view valid after every state change (7.4): a service that's gone → level 0 of the
 * first service; a focus journey that's gone → level 0; a focus stage that's gone → level 1; a
 * focus element that's gone → level 2 with its old cell selected (from `previous`), or its stage;
 * at level 4, a focus element without detail any more → level 3 with it selected
 * (DEPTH-CONTRACT 6.1). These level changes are fitted as `goTo` fits. A focus element that moved
 * to another stage takes the focus stage with it, through `select` at level 3, and quietly at
 * level 4, whose frame doesn't change. A selection that's gone becomes its old cell, else its
 * stage, else nothing. A step the status filter hides counts as gone, but its cell is where it is
 * now: at levels 3 and 4 a hidden focus element gives level 2 with its cell selected.
 */
export function reconcile(
  view: ViewState,
  state: WorkspaceState,
  previous: WorkspaceState | null,
): ViewState {
  const { focus } = view;
  const service = focus.serviceId === null ? undefined : state.services[focus.serviceId];
  if (service === undefined) {
    const target = resolveFocus(state, 0, NO_FOCUS);
    return moveTo(view, levelLayout(state, 0, target.focus), 0, target.focus, null);
  }
  if (view.level === 0) {
    return settleSelection(view, state, previous);
  }

  const atService = focusAt(0, focus);
  const snapshot =
    focus.journeyId !== null && service.journeyIds.includes(focus.journeyId)
      ? focusSnapshot(state, focus)
      : undefined;
  if (snapshot === undefined) {
    return moveTo(view, levelLayout(state, 0, atService), 0, atService, null);
  }
  if (view.level === 1) {
    return settleSelection(view, state, previous);
  }

  const atJourney = focusAt(1, focus);
  if (focus.stageId === null || snapshot.stages[focus.stageId] === undefined) {
    const selection = reconcileSelection({ ...view, level: 1, focus: atJourney }, state, previous);
    return moveTo(view, levelLayout(state, 1, atJourney, view.filter), 1, atJourney, selection);
  }
  if (view.level === 2) {
    return settleSelection(view, state, previous);
  }

  const atStage = focusAt(2, focus);
  const element = focus.elementId === null ? undefined : snapshot.elements[focus.elementId];
  if (element === undefined) {
    const old =
      previous === null || focus.journeyId === null || focus.elementId === null
        ? undefined
        : previous.journeys[focus.journeyId]?.draft.elements[focus.elementId];
    // Its old cell, from before the change; without one, the focus stage it was in.
    const selection =
      old?.stageId === focus.stageId
        ? cellOrStage(snapshot, { stageId: old.stageId, laneId: old.laneId })
        : { kind: 'stage' as const, stageId: focus.stageId };
    return moveTo(view, levelLayout(state, 2, atStage, view.filter), 2, atStage, selection);
  }
  if (isHiddenBy(view.filter, element)) {
    // The filter now hides the focus element (its status changed, or the filter did): there is
    // no card to expand, so its stage shows with its cell selected, as for one that's gone.
    const atItsStage: Focus = { ...atStage, stageId: element.stageId };
    const selection = cellOrStage(snapshot, { stageId: element.stageId, laneId: element.laneId });
    return moveTo(view, levelLayout(state, 2, atItsStage, view.filter), 2, atItsStage, selection);
  }
  if (view.level === 4) {
    const atElement: Focus = { ...focus, stageId: element.stageId };
    const selected: LayoutEntity = { kind: 'element', elementId: element.id };
    if (!hasDetail(state, atElement)) {
      return moveTo(view, levelLayout(state, 3, atElement, view.filter), 3, atElement, selected);
    }
    // Nothing but the focus element is selectable here.
    return change(view, { focus: atElement, selection: view.selection === null ? null : selected });
  }
  if (element.stageId !== focus.stageId) {
    return settleSelection(
      select(view, state, { kind: 'element', elementId: element.id }),
      state,
      previous,
    );
  }
  return settleSelection(view, state, previous);
}

// --- The status filter (VISUAL-CONTRACT 5.3) ----------------------------------------------------

/**
 * The view with a new status filter. The camera stays; whatever the filter now hides gives way as
 * after a change of state (`reconcile`): a selected step to its cell, and a focus step at levels 3
 * and 4 to level 2 with its cell selected. The same view when the filter is already this one.
 */
export function setStatusFilter(
  view: ViewState,
  state: WorkspaceState,
  filter: StatusFilter,
): ViewState {
  if ((view.filter ?? 'everything') === filter) {
    return view;
  }
  return reconcile(withFilter(view, filter), state, state);
}
