import { dropIndicator, dropTarget } from '@journeymapper/model';
import type {
  Command,
  DropTarget,
  GridLayout,
  Id,
  JourneySnapshot,
  Point,
} from '@journeymapper/model';

import { moveElementTo } from '../editing/commands';
import { screenToWorld } from '../view';
import type { Camera } from '../view';

// Dragging a card at levels 1 and 2 (docs/APP-CONTRACT.md 4.7 and 8.6). Pure. Every answer comes
// from `dropTarget`, which only ever names a cell and a slot that cell can take, so no drop can
// place an element outside a cell.

/** Where a dragged card would land if dropped now, and the line that shows it. */
export interface DragFrame {
  target: DropTarget | null;
  indicator: { x: number; y: number; width: number } | null;
}

const NOWHERE: DragFrame = Object.freeze({ target: null, indicator: null });

/** The drop target and indicator for a dragged element with the pointer at a screen point. */
export function dragFrame(
  layout: GridLayout,
  camera: Camera,
  elementId: Id,
  point: Point,
): DragFrame {
  const target = dropTarget(layout, screenToWorld(camera, point), elementId);
  if (target === null) {
    return NOWHERE;
  }
  return { target, indicator: dropIndicator(layout, target, elementId) };
}

/**
 * The command a drop at a screen point sends: the move to the cell and slot under the pointer.
 * `null` outside every cell, and for a drop where the element already is, so nothing is sent.
 */
export function dropCommand(
  snapshot: JourneySnapshot,
  layout: GridLayout,
  camera: Camera,
  elementId: Id,
  point: Point,
): Command | null {
  const { target } = dragFrame(layout, camera, elementId, point);
  return target === null ? null : moveElementTo(snapshot, elementId, target);
}
