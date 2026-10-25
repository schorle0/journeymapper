import {
  detailEntityRect,
  gridEntityRect,
  hitTestDetail,
  hitTestGrid,
  hitTestService,
  serviceEntityRect,
} from '@journeymapper/model';
import type {
  DetailLayout,
  GridLayout,
  Id,
  LayoutEntity,
  Point,
  Rect,
  WorkspaceState,
} from '@journeymapper/model';

import { levelLayout, panBy, screenToWorld, worldRectToScreen } from '../view';
import type { Camera, LevelLayout, ViewState } from '../view';
import {
  centreOf,
  insideViewport,
  intoViewOffset,
  rectInsideViewport,
  revealOffset,
  REVEAL_MARGIN,
} from './input';

// Where things are on screen, for the canvas's input (docs/APP-CONTRACT.md 8.1 and 8.6). Pure.
// Hit testing works in world coordinates through the layout, never through DOM targets.

/**
 * The deepest entity under a screen point of a level, or `null` over nothing. At level 4 that is
 * the focus element anywhere inside the detail (DEPTH-CONTRACT 6.1).
 */
export function hitAt(layout: LevelLayout, camera: Camera, point: Point): LayoutEntity | null {
  const world = screenToWorld(camera, point);
  switch (layout.level) {
    case 0:
      return hitTestService(layout.layout, world);
    case 4:
      return hitTestDetail(layout.layout, world);
    default:
      return hitTestGrid(layout.layout, world);
  }
}

/**
 * An entity's world rect in a level's layout, or `null` when the level doesn't show it. At
 * level 4 only the focus element is shown, as the detail's bounds.
 */
export function entityRect(layout: LevelLayout, entity: LayoutEntity): Rect | null {
  switch (layout.level) {
    case 0:
      return serviceEntityRect(layout.layout, entity);
    case 4:
      return detailEntityRect(layout.layout, entity);
    default:
      return gridEntityRect(layout.layout, entity);
  }
}

/** The selection's rect on screen at the view's level, or `null` when the level doesn't show it. */
export function selectionScreenRect(view: ViewState, state: WorkspaceState): Rect | null {
  const layout = levelLayout(state, view.level, view.focus, view.filter);
  const rect =
    layout === null || view.selection === null ? null : entityRect(layout, view.selection);
  return rect === null ? null : worldRectToScreen(view.camera, rect);
}

/**
 * The view panned the least that brings the selection back inside the viewport, with `margin`
 * to spare (8.1). The same view when the selection is already inside, or isn't shown.
 */
export function revealSelection(
  view: ViewState,
  state: WorkspaceState,
  margin: number = REVEAL_MARGIN,
): ViewState {
  const rect = selectionScreenRect(view, state);
  if (rect === null || view.viewport.width <= 0 || view.viewport.height <= 0) {
    return view;
  }
  const offset = revealOffset(rect, view.viewport, margin);
  return panBy(view, offset.x, offset.y);
}

/**
 * The view panned the least that brings a world rect inside the viewport with `margin` to spare;
 * a rect too big for that is panned the least that makes it cover the viewport. The same view
 * when the rect is already inside, or before the viewport is measured.
 */
export function revealRect(view: ViewState, rect: Rect, margin: number = REVEAL_MARGIN): ViewState {
  if (view.viewport.width <= 0 || view.viewport.height <= 0) {
    return view;
  }
  const offset = revealOffset(worldRectToScreen(view.camera, rect), view.viewport, margin);
  return panBy(view, offset.x, offset.y);
}

/**
 * The world rect of a part of a step's detail at level 4 (DEPTH-CONTRACT 6.2), by the name its
 * `data-detail-box` attribute gives: `header`, `child` for the child journey's heading band with
 * its button, or a page's id for that page's box. `null` for a name the layout has no part for.
 */
export function detailBoxRect(layout: DetailLayout, box: string): Rect | null {
  if (box === 'header') {
    return layout.header;
  }
  if (box === 'child') {
    return layout.child?.heading ?? null;
  }
  return layout.pages.find((page) => page.pageId === box)?.rect ?? null;
}

/**
 * The world box of the first hovered item a grid level draws (MCP contract 8.4): an element's
 * card, else a stage's header, else a lane's header, taking the ids in the set's order within each
 * kind. These are the boxes that carry the hover ring. `null` when the level draws none of them.
 */
export function hoveredBox(layout: GridLayout, hovered: ReadonlySet<Id>): Rect | null {
  for (const id of hovered) {
    const card = gridEntityRect(layout, { kind: 'element', elementId: id });
    if (card !== null) {
      return card;
    }
  }
  for (const id of hovered) {
    const column = layout.stages.find((stage) => stage.stageId === id);
    if (column !== undefined) {
      return column.header;
    }
  }
  for (const id of hovered) {
    const row = layout.lanes.find((lane) => lane.laneId === id);
    if (row !== undefined) {
      return row.header;
    }
  }
  return null;
}

/**
 * The view panned to bring the first hovered item on screen (MCP contract 8.4): when its box isn't
 * wholly inside the viewport, by the least that leaves `margin` around it, or centred where it is
 * too big for that. Only ever a pan: never a level or scale change. The same view at level 0,
 * before the viewport is measured, when the level draws nothing hovered, or when it is already
 * wholly on screen.
 */
export function revealHovered(
  view: ViewState,
  state: WorkspaceState,
  hovered: ReadonlySet<Id>,
  margin: number = REVEAL_MARGIN,
): ViewState {
  if (
    view.level === 0 ||
    hovered.size === 0 ||
    view.viewport.width <= 0 ||
    view.viewport.height <= 0
  ) {
    return view;
  }
  const layout = levelLayout(state, view.level, view.focus, view.filter);
  const box =
    layout === null || layout.level === 0 || layout.level === 4
      ? null
      : hoveredBox(layout.layout, hovered);
  if (box === null) {
    return view;
  }
  const rect = worldRectToScreen(view.camera, box);
  if (rectInsideViewport(rect, view.viewport)) {
    return view;
  }
  const offset = intoViewOffset(rect, view.viewport, margin);
  return panBy(view, offset.x, offset.y);
}

/**
 * Where `+` and `-` zoom around (8.1): the centre of the selection when that centre is on
 * screen, else the centre of the viewport.
 */
export function keyZoomPoint(view: ViewState, state: WorkspaceState): Point {
  const rect = selectionScreenRect(view, state);
  const centre = rect === null ? null : centreOf(rect);
  if (centre !== null && insideViewport(centre, view.viewport)) {
    return centre;
  }
  return { x: view.viewport.width / 2, y: view.viewport.height / 2 };
}
