import type { Element, Id, JourneySnapshot } from '@journeymapper/model';
import type { Page } from '@playwright/test';

import { expect } from './fixtures.js';
import type { TestServer } from './fixtures.js';

// Helpers for driving the app and reading where things are on screen. Every box is read with
// `getBoundingClientRect`, in the page's CSS pixels; several boxes read in one `evaluate` come
// from the same frame.

/** A box on screen, or a rect in a layout's world pixels. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

/** The world layer's camera as the DOM shows it: `screen = world × scale + (x, y)`. */
export interface ScreenCamera {
  scale: number;
  x: number;
  y: number;
}

export type Level = 0 | 1 | 2 | 3;

/** The level and focus the app's URL names (contract 7.5). */
export interface UrlView {
  level: Level;
  serviceId: Id | null;
  journeyId: Id | null;
  stageId: Id | null;
  elementId: Id | null;
}

// --- URLs and loading --------------------------------------------------------------------------

/** The app's path for a level and focus, with the keys in the contract's order. */
export function appPath(
  server: TestServer,
  level: Level,
  focus: { journeyId?: Id; stageId?: Id; elementId?: Id } = {},
): string {
  const parts = [`level=${level}`, `service=${server.serviceId}`];
  if (level >= 1) {
    parts.push(`journey=${focus.journeyId ?? server.journeyId}`);
  }
  if (level >= 2 && focus.stageId !== undefined) {
    parts.push(`stage=${focus.stageId}`);
  }
  if (level >= 3 && focus.elementId !== undefined) {
    parts.push(`element=${focus.elementId}`);
  }
  return `/?${parts.join('&')}`;
}

/** Reads the level and focus from the page's URL. */
export function urlView(page: Page): UrlView {
  const params = new URL(page.url()).searchParams;
  const level = Number(params.get('level') ?? '0');
  if (level !== 0 && level !== 1 && level !== 2 && level !== 3) {
    throw new Error(`The URL names no level: ${page.url()}`);
  }
  return {
    level,
    serviceId: params.get('service'),
    journeyId: params.get('journey'),
    stageId: params.get('stage'),
    elementId: params.get('element'),
  };
}

/**
 * Waits until the cross-fade is over (only one level layer in the DOM), and, when given, the
 * current layer is that level.
 */
export async function waitForSettled(page: Page, level?: Level): Promise<void> {
  await expect(page.locator('.jm-canvas__layer--leaving')).toHaveCount(0);
  const current = page.locator('.jm-canvas__layer--current');
  await expect(current).toHaveCount(1);
  if (level !== undefined) {
    await expect(current).toHaveAttribute('data-level', String(level));
  }
}

/** Opens the app at a path and waits until it has loaded, is live and has settled. */
export async function openApp(page: Page, path: string, level?: Level): Promise<void> {
  await page.goto(path);
  await expect(page.locator('.jm-live--open')).toBeVisible();
  await waitForSettled(page, level);
}

/**
 * Waits a fixed time. Only for proving that something did not happen, which no event announces:
 * a drop outside every cell sends nothing.
 */
export function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// --- The seed ----------------------------------------------------------------------------------

/** The element with this title in a draft; throws when there is none or more than one. */
export function elementByTitle(draft: JourneySnapshot, title: string): Element {
  const found = Object.values(draft.elements).filter((element) => element.title === title);
  const [element] = found;
  if (found.length !== 1 || element === undefined) {
    throw new Error(`Expected one element titled "${title}", found ${found.length}.`);
  }
  return element;
}

/** The id of the stage with this name in a draft. */
export function stageIdByName(draft: JourneySnapshot, name: string): Id {
  const stage = Object.values(draft.stages).find((candidate) => candidate.name === name);
  if (stage === undefined) {
    throw new Error(`No stage is called "${name}".`);
  }
  return stage.id;
}

/** The id of the lane with this name in a draft. */
export function laneIdByName(draft: JourneySnapshot, name: string): Id {
  const lane = Object.values(draft.lanes).find((candidate) => candidate.name === name);
  if (lane === undefined) {
    throw new Error(`No lane is called "${name}".`);
  }
  return lane.id;
}

// --- Boxes -------------------------------------------------------------------------------------

/** The boxes of elements by DOM id, all from one frame; `null` for an id that isn't there. */
export async function boxesById(page: Page, ids: readonly string[]): Promise<(Box | null)[]> {
  return page.evaluate((list) => {
    return list.map((id) => {
      const node = document.getElementById(id);
      if (node === null) {
        return null;
      }
      const rect = node.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    });
  }, ids);
}

/** The box of one element by DOM id; throws when it isn't there. */
export async function boxById(page: Page, id: string): Promise<Box> {
  const [box] = await boxesById(page, [id]);
  if (box === null || box === undefined) {
    throw new Error(`Nothing on the page has the id ${id}.`);
  }
  return box;
}

/** The canvas viewport's box. */
export async function canvasBox(page: Page): Promise<Box> {
  const box = await page.locator('.jm-canvas').boundingBox();
  if (box === null) {
    throw new Error('The canvas has no box.');
  }
  return box;
}

/** The smallest box holding both. */
export function unionBox(a: Box, b: Box): Box {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

export function centreOf(box: Box): Point {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** The largest difference between two boxes over x, y, width and height. */
export function boxDistance(a: Box, b: Box): number {
  return Math.max(
    Math.abs(a.x - b.x),
    Math.abs(a.y - b.y),
    Math.abs(a.width - b.width),
    Math.abs(a.height - b.height),
  );
}

/** Whether `inner` lies inside `outer`, edges allowed to touch (within float noise). */
export function boxInside(outer: Box, inner: Box, slack = 0.01): boolean {
  return (
    inner.x >= outer.x - slack &&
    inner.y >= outer.y - slack &&
    inner.x + inner.width <= outer.x + outer.width + slack &&
    inner.y + inner.height <= outer.y + outer.height + slack
  );
}

/** Whether a point lies inside a box with `margin` to spare on every side. */
export function pointInside(box: Box, point: Point, margin = 0): boolean {
  return (
    point.x >= box.x + margin &&
    point.y >= box.y + margin &&
    point.x <= box.x + box.width - margin &&
    point.y <= box.y + box.height - margin
  );
}

// --- Cameras -----------------------------------------------------------------------------------

/**
 * The camera the DOM shows a layout with, from the box of the level's root (which is exactly the
 * layout's bounds in world pixels) against the bounds. Throws if the two axes disagree, which
 * would mean the root isn't drawn at its layout size.
 */
export function cameraFromRoot(root: Box, bounds: Box): ScreenCamera {
  const scale = root.width / bounds.width;
  const scaleY = root.height / bounds.height;
  if (Math.abs(scale - scaleY) > 1e-3) {
    throw new Error(`The level is scaled ${scale} wide but ${scaleY} high.`);
  }
  return { scale, x: root.x - bounds.x * scale, y: root.y - bounds.y * scale };
}

export function worldToScreen(camera: ScreenCamera, point: Point): Point {
  return { x: point.x * camera.scale + camera.x, y: point.y * camera.scale + camera.y };
}

export function screenToWorld(camera: ScreenCamera, point: Point): Point {
  return { x: (point.x - camera.x) / camera.scale, y: (point.y - camera.y) / camera.scale };
}

export function rectToScreen(camera: ScreenCamera, rect: Box): Box {
  return {
    x: rect.x * camera.scale + camera.x,
    y: rect.y * camera.scale + camera.y,
    width: rect.width * camera.scale,
    height: rect.height * camera.scale,
  };
}

/** The box of the current level's root, `.jm-level` in the current layer. */
export async function levelRootBox(page: Page): Promise<Box> {
  const box = await page.locator('.jm-canvas__layer--current .jm-level').boundingBox();
  if (box === null) {
    throw new Error('The current level has no box.');
  }
  return box;
}

// --- Names -------------------------------------------------------------------------------------

/** Text written as it is inside a regular expression. */
export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * A name as a person hears it: whitespace collapsed, and no space before a comma. Since M8 a card
 * is named by its content, its parts joined by commas that only a reader hears ("Decision: Decide
 * how urgent it is, Duty nurse, 1 finding"). Chromium puts a space before each of those commas,
 * because the card's parts are flex items ("Decide how urgent it is , Duty nurse"); a screen
 * reader reads the same words either way, so the tests compare names without it.
 */
export function spokenName(name: string): string {
  return name.replace(/\s+/g, ' ').replace(/ ,/g, ',').trim();
}

/**
 * A card's name as a pattern, its parts in order and joined by commas, with or without the space
 * Chromium puts before each comma (see `spokenName`): `["Action: Ask for help", "Duty nurse"]`.
 * It matches the whole name, or with `whole: false` the end of the name only.
 */
export function cardNamePattern(parts: readonly string[], { whole = true } = {}): RegExp {
  const body = parts.map(escapeRegExp).join(' ?, ');
  return new RegExp(`${whole ? '^' : ''}${body}$`);
}

// --- Focus -------------------------------------------------------------------------------------

/**
 * Presses Tab until focus is inside the canvas, as a keyboard user would from the top of the
 * page. Fails after `limit` presses.
 */
export async function tabIntoCanvas(page: Page, limit = 20): Promise<void> {
  for (let presses = 0; presses < limit; presses += 1) {
    await page.keyboard.press('Tab');
    if ((await focusInfo(page)).inCanvas) {
      return;
    }
  }
  throw new Error(`Focus didn't reach the canvas in ${limit} presses of Tab.`);
}

/** The id of the focused element and whether it is inside the canvas or the side panel. */
export async function focusInfo(
  page: Page,
): Promise<{ id: string; inCanvas: boolean; inPanel: boolean; tag: string; label: string }> {
  return page.evaluate(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement)) {
      return { id: '', inCanvas: false, inPanel: false, tag: '', label: '' };
    }
    const labels = active instanceof HTMLInputElement ? active.labels : null;
    return {
      id: active.id,
      inCanvas: active.closest('.jm-canvas') !== null,
      inPanel: active.closest('.jm-panel') !== null,
      tag: active.tagName.toLowerCase(),
      label: (labels?.[0]?.textContent ?? active.getAttribute('aria-label') ?? '').trim(),
    };
  });
}
