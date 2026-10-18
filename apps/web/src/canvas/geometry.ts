import {
  gridEntityRect,
  hitTestGrid,
  hitTestService,
  serviceEntityRect,
} from '@journeymapper/model';
import type { LayoutEntity, Point, Rect, WorkspaceState } from '@journeymapper/model';

import { levelLayout, panBy, screenToWorld, worldRectToScreen } from '../view';
import type { Camera, LevelLayout, ViewState } from '../view';
import { centreOf, insideViewport, revealOffset, REVEAL_MARGIN } from './input';

// Where things are on screen, for the canvas's input (docs/APP-CONTRACT.md 8.1 and 8.6). Pure.
// Hit testing works in world coordinates through the layout, never through DOM targets.

/** The deepest entity under a screen point of a level, or `null` over nothing. */
export function hitAt(layout: LevelLayout, camera: Camera, point: Point): LayoutEntity | null {
  const world = screenToWorld(camera, point);
  return layout.level === 0
    ? hitTestService(layout.layout, world)
    : hitTestGrid(layout.layout, world);
}

/** An entity's world rect in a level's layout, or `null` when the level doesn't show it. */
export function entityRect(layout: LevelLayout, entity: LayoutEntity): Rect | null {
  return layout.level === 0
    ? serviceEntityRect(layout.layout, entity)
    : gridEntityRect(layout.layout, entity);
}

/** The selection's rect on screen at the view's level, or `null` when the level doesn't show it. */
export function selectionScreenRect(view: ViewState, state: WorkspaceState): Rect | null {
  const layout = levelLayout(state, view.level, view.focus);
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
