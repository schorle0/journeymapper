import type { Point, Rect } from '@journeymapper/model';

// The pointer, wheel and pinch maths of the canvas (docs/APP-CONTRACT.md 8.1 and 8.6). Pure: the
// canvas feeds these numbers to the view model, which makes every zoom, anchor and level decision.
// Screen points are pixels relative to the viewport's top left corner.

/** How far, in screen pixels, a press may move before it stops being a click (8.6). */
export const DRAG_THRESHOLD = 4;

/** The room a keyboard move leaves around the selection it brings back on screen, in pixels. */
export const REVEAL_MARGIN = 24;

/** Ctrl or Cmd + wheel zooms by `exp(−deltaY × WHEEL_ZOOM_RATE)` (8.6). */
export const WHEEL_ZOOM_RATE = 0.002;

/** `+` and `=` zoom in by this factor (8.1). */
export const KEY_ZOOM_IN = 1.25;

/** `-` zooms out by this factor (8.1). */
export const KEY_ZOOM_OUT = 0.8;

/** How far past the top of the scale range a double-click asks for, so it just crosses it. */
const PAST_THE_TOP = 1.0001;

/** Pixels per line, for wheels that count in lines (Firefox with a mouse wheel). */
const LINE_PIXELS = 16;

/** The `WheelEvent.deltaMode` values. */
const DOM_DELTA_LINE = 1;
const DOM_DELTA_PAGE = 2;

/**
 * A wheel event's movement in pixels. Most wheels and trackpads report pixels already; a wheel
 * that counts lines or pages is converted, so the zoom and pan speeds are the same everywhere.
 */
export function wheelPixels(
  wheel: { deltaX: number; deltaY: number; deltaMode: number },
  page: { width: number; height: number },
): Point {
  if (wheel.deltaMode === DOM_DELTA_LINE) {
    return { x: wheel.deltaX * LINE_PIXELS, y: wheel.deltaY * LINE_PIXELS };
  }
  if (wheel.deltaMode === DOM_DELTA_PAGE) {
    return { x: wheel.deltaX * page.width, y: wheel.deltaY * page.height };
  }
  return { x: wheel.deltaX, y: wheel.deltaY };
}

/** The zoom factor for a Ctrl or Cmd + wheel movement: above 1 when the wheel moves up. */
export function wheelZoomFactor(deltaY: number): number {
  return Math.exp(-deltaY * WHEEL_ZOOM_RATE);
}

/**
 * The factor a double-click zooms by: just past the top of the level's scale range, so `zoomAt`
 * goes one level deeper at the pointer when what is under it allows that, and clamps otherwise.
 */
export function deeperZoomFactor(maxScale: number, scale: number): number {
  return (maxScale / scale) * PAST_THE_TOP;
}

/** A point on the page as a point in the viewport. */
export function viewportPoint(
  client: { clientX: number; clientY: number },
  viewport: { left: number; top: number },
): Point {
  return { x: client.clientX - viewport.left, y: client.clientY - viewport.top };
}

/** The distance between two points. */
export function distance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** The point halfway between two points. */
export function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** Whether a press has moved far enough from where it started to be a pan or a drag. */
export function movedPastThreshold(start: Point, point: Point): boolean {
  return distance(start, point) >= DRAG_THRESHOLD;
}

/** The centre of a rect. */
export function centreOf(rect: Rect): Point {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

/** Whether a screen point lies inside the viewport, edges included. */
export function insideViewport(point: Point, viewport: { width: number; height: number }): boolean {
  return point.x >= 0 && point.y >= 0 && point.x <= viewport.width && point.y <= viewport.height;
}

/**
 * How far to move along one axis so that the span from `start` (of `size`) lies between `low`
 * and `high`: zero when it already does. A span too big for the room moves the least that makes
 * it cover the room, so as much of it as possible shows.
 */
function axisOffset(start: number, size: number, low: number, high: number): number {
  const end = start + size;
  if (size <= high - low) {
    if (start < low) {
      return low - start;
    }
    return end > high ? high - end : 0;
  }
  if (start > low) {
    return low - start;
  }
  return end < high ? high - end : 0;
}

/**
 * The least pan, in screen pixels, that brings a screen rect inside the viewport with `margin`
 * to spare on every side. `{ x: 0, y: 0 }` when it is already inside.
 */
export function revealOffset(
  rect: Rect,
  viewport: { width: number; height: number },
  margin: number = REVEAL_MARGIN,
): Point {
  return {
    x: axisOffset(rect.x, rect.width, margin, viewport.width - margin),
    y: axisOffset(rect.y, rect.height, margin, viewport.height - margin),
  };
}

/** Whether a screen rect lies wholly inside the viewport, edges included. */
export function rectInsideViewport(
  rect: Rect,
  viewport: { width: number; height: number },
): boolean {
  return (
    rect.x >= 0 &&
    rect.y >= 0 &&
    rect.x + rect.width <= viewport.width &&
    rect.y + rect.height <= viewport.height
  );
}

/**
 * How far to move along one axis so that the span from `start` (of `size`) lies inside a viewport
 * `length` long with `margin` to spare at each end: the least move that does it, or, for a span
 * too big for that room, the move that centres it.
 */
function axisIntoView(start: number, size: number, length: number, margin: number): number {
  if (size > length - 2 * margin) {
    return length / 2 - (start + size / 2);
  }
  const end = start + size;
  if (start < margin) {
    return margin - start;
  }
  return end > length - margin ? length - margin - end : 0;
}

/**
 * The pan, in screen pixels, that brings a screen rect into view for the hovered line of a
 * suggestion (MCP contract 8.4): on each axis the least move that leaves `margin` on both sides,
 * or a centring move where the rect is too big for that.
 */
export function intoViewOffset(
  rect: Rect,
  viewport: { width: number; height: number },
  margin: number = REVEAL_MARGIN,
): Point {
  return {
    x: axisIntoView(rect.x, rect.width, viewport.width, margin),
    y: axisIntoView(rect.y, rect.height, viewport.height, margin),
  };
}
