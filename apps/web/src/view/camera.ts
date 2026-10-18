import type { Point, Rect } from '@journeymapper/model';

// The camera of a level (docs/APP-CONTRACT.md section 7.1): one scale and one offset, so
// `screen = world × scale + (x, y)`. Screen points are pixels relative to the viewport's top left.

/** Where a level's world sits on screen: `screen = world × scale + (x, y)`. */
export interface Camera {
  scale: number;
  x: number;
  y: number;
}

/** The world point under a screen point. */
export function screenToWorld(camera: Camera, point: Point): Point {
  return { x: (point.x - camera.x) / camera.scale, y: (point.y - camera.y) / camera.scale };
}

/** The screen point a world point is drawn at. */
export function worldToScreen(camera: Camera, point: Point): Point {
  return { x: point.x * camera.scale + camera.x, y: point.y * camera.scale + camera.y };
}

/** The screen rect a world rect is drawn in. */
export function worldRectToScreen(camera: Camera, rect: Rect): Rect {
  return {
    x: rect.x * camera.scale + camera.x,
    y: rect.y * camera.scale + camera.y,
    width: rect.width * camera.scale,
    height: rect.height * camera.scale,
  };
}

// --- Internal helpers for the view modules ----------------------------------------------------

/** The scale held inside `range`, ends included. */
export function clampScale(scale: number, range: { min: number; max: number }): number {
  return Math.min(range.max, Math.max(range.min, scale));
}

/** Whether two cameras put the world in exactly the same place. */
export function sameCamera(a: Camera, b: Camera): boolean {
  return a.scale === b.scale && a.x === b.x && a.y === b.y;
}

/** The centre of a rect. */
export function rectCentre(rect: Rect): Point {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}
