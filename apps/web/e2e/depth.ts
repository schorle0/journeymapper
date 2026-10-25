import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { exportVersion } from '@journeymapper/exports';
import type { ExportFile } from '@journeymapper/exports';
import { layoutDetail, layoutGrid, LEVEL_METRICS } from '@journeymapper/model';
import type {
  DetailLayout,
  Element,
  GridLayout,
  Id,
  JourneySnapshot,
  WorkspaceState,
} from '@journeymapper/model';
import type { Locator, Page } from '@playwright/test';

import { screenToWorld, worldToScreen } from './app.js';
import type { Box, Point, ScreenCamera } from './app.js';
import { expect } from './fixtures.js';
import type { TestServer } from './fixtures.js';

// Helpers for the M5 end-to-end tests (docs/DEPTH-CONTRACT.md 6, 8): level 4 in the URL and on
// the canvas, the seed's two steps with detail and the layouts the model gives them, the detail
// marker on cards, the breadcrumb and the announcer, the Ctrl + wheel held until the level
// changes, and the exports a release writes to files and the server serves.

// --- Levels and URLs, with level 4 ---------------------------------------------------------------

/** Every zoom level, level 4 (a step's detail) included. */
export type DepthLevel = 0 | 1 | 2 | 3 | 4;

/** The level and focus the app's URL names (contract 7.5, DEPTH-CONTRACT 6.1). */
export interface DepthUrl {
  level: DepthLevel;
  serviceId: Id | null;
  journeyId: Id | null;
  stageId: Id | null;
  elementId: Id | null;
}

/** Reads the level and focus from the page's URL, level 4 included. */
export function depthUrl(page: Page): DepthUrl {
  const params = new URL(page.url()).searchParams;
  const level = Number(params.get('level') ?? '0');
  if (level !== 0 && level !== 1 && level !== 2 && level !== 3 && level !== 4) {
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
 * The query string level 3 or 4 has for a step of the frailty pathway, keys in the contract's
 * order.
 */
export function stepQuery(server: TestServer, level: 3 | 4, step: Element): string {
  return (
    `?level=${level}&service=${server.serviceId}&journey=${server.journeyId}` +
    `&stage=${step.stageId}&element=${step.id}`
  );
}

/** The app's path at level 3 or 4 for a step of the frailty pathway. */
export function stepPath(server: TestServer, level: 3 | 4, step: Element): string {
  return `/${stepQuery(server, level, step)}`;
}

/**
 * Waits until the cross-fade is over (one level layer in the DOM) and the current layer is
 * `level`, as `waitForSettled` does for levels 0 to 3.
 */
export async function waitForLevel(page: Page, level: DepthLevel): Promise<void> {
  await expect(page.locator('.jm-canvas__layer--leaving')).toHaveCount(0);
  const current = page.locator('.jm-canvas__layer--current');
  await expect(current).toHaveCount(1);
  await expect(current).toHaveAttribute('data-level', String(level));
}

/** Opens the app at a path and waits until it is live and settled at `level`. */
export async function openAt(page: Page, path: string, level: DepthLevel): Promise<void> {
  await page.goto(path);
  await expect(page.locator('.jm-live--open')).toBeVisible();
  await waitForLevel(page, level);
}

// --- The seed's steps with detail ----------------------------------------------------------------

/** The step with the technical page "How the shared care record connects" (Access care). */
export const SHARED_RECORD = 'Open the shared care record';

/** The step whose child journey is the medicines journey (Cared for). */
export const RECONCILE = 'Reconcile the medicines list';

/** The seed's technical page, on the shared care record step, as the seed writes it. */
export const TECHNICAL_PAGE = {
  title: 'How the shared care record connects',
  kind: 'Technical',
  audience: 'For: Digital lead and Integration engineer',
  references: [
    'Shared care record · Shared care record (demo)',
    'Frailty register export · Frailty register (demo)',
  ],
  intro:
    'The shared care record gives whoever answers the call one view of notes from the surgery, ' +
    'the community nurses and the hospital.',
  list: [
    'Call handlers can read the record but not change it.',
    'Each service sends its updates every night.',
    'Every time someone opens a record, it is logged against their name.',
  ],
} as const;

/** The two steps of the frailty pathway that have detail, by title: written by hand from the seed. */
export const STEPS_WITH_DETAIL = [SHARED_RECORD, RECONCILE] as const;

/**
 * The ids of a draft's elements that have something to show at level 4, worked out from the
 * stored data rather than the app: a detail page of the snapshot, or a child journey that exists.
 */
export function idsWithDetail(state: WorkspaceState, draft: JourneySnapshot): Id[] {
  return Object.values(draft.elements)
    .filter(
      (element) =>
        (element.detailIds ?? []).some((pageId) => Object.hasOwn(draft.detailPages, pageId)) ||
        (element.childJourneyId !== undefined &&
          state.journeys[element.childJourneyId] !== undefined),
    )
    .map((element) => element.id)
    .toSorted();
}

// --- Layouts -------------------------------------------------------------------------------------

/** Level 3's layout for a step: its stage, with its card expanded (contract 7.1). */
export function level3Layout(draft: JourneySnapshot, step: Element): GridLayout {
  return layoutGrid(draft, {
    metrics: LEVEL_METRICS[3],
    stageIds: [step.stageId],
    expandedElementId: step.id,
  });
}

/** The expanded card's rect in level 3's layout. */
export function expandedCardRect(layout: GridLayout, elementId: Id): Box {
  const card = layout.cards.find((box) => box.elementId === elementId);
  if (card === undefined || !card.expanded) {
    throw new Error(`Level 3's layout has no expanded card for ${elementId}.`);
  }
  return card.rect;
}

/**
 * Level 4's layout for a step of a journey, with its child journey's draft when it has one
 * (DEPTH-CONTRACT 2.2, 6.1).
 */
export function detailLayoutOf(state: WorkspaceState, journeyId: Id, step: Element): DetailLayout {
  const draft = state.journeys[journeyId]?.draft;
  if (draft === undefined) {
    throw new Error(`The state has no journey ${journeyId}.`);
  }
  const child =
    step.childJourneyId === undefined ? undefined : state.journeys[step.childJourneyId]?.draft;
  const layout = layoutDetail(draft, step.id, child);
  if (layout === null) {
    throw new Error(`The step "${step.title}" has no detail to lay out.`);
  }
  return layout;
}

// --- Where things are on screen ------------------------------------------------------------------

/**
 * The box of the current level's root: the layer's own `.jm-level`, never the child journey's
 * grid inside level 4, which has one too.
 */
export async function rootBox(page: Page): Promise<Box> {
  const box = await page.locator('.jm-canvas__layer--current > .jm-level').boundingBox();
  if (box === null) {
    throw new Error('The current level has no box.');
  }
  return box;
}

/**
 * How far the screen point `pointer` lands from itself when the anchor rule maps it from `from`
 * (a world rect under `before`) to `to` (a world rect under `after`): the pointer's relative place
 * `(u, v)` inside the first must be the same inside the second (APP-CONTRACT 7.3, B72).
 */
export function anchorError(
  pointer: Point,
  before: ScreenCamera,
  from: Box,
  after: ScreenCamera,
  to: Box,
): { x: number; y: number } {
  const world = screenToWorld(before, pointer);
  const u = (world.x - from.x) / from.width;
  const v = (world.y - from.y) / from.height;
  const landed = worldToScreen(after, { x: to.x + u * to.width, y: to.y + v * to.height });
  return { x: Math.abs(landed.x - pointer.x), y: Math.abs(landed.y - pointer.y) };
}

/** The current layer's level and transform, which every wheel notch changes. */
export async function layerState(page: Page): Promise<{ level: string | null; transform: string }> {
  return page.evaluate(() => {
    const layer = document.querySelector<HTMLElement>('.jm-canvas__layer--current');
    return { level: layer?.dataset['level'] ?? null, transform: layer?.style.transform ?? '' };
  });
}

/** The level the current layer shows. */
export async function currentLevel(page: Page): Promise<DepthLevel> {
  const level = Number((await layerState(page)).level);
  if (level !== 0 && level !== 1 && level !== 2 && level !== 3 && level !== 4) {
    throw new Error(`The canvas shows no level (${level}).`);
  }
  return level;
}

/** One notch of Ctrl + wheel is ±100 px: `factor = exp(∓100 × 0.002) ≈ 1.22` (contract 8.6). */
export const WHEEL_IN = -100;
export const WHEEL_OUT = 100;

/** A level change made with the wheel, and the cameras on either side of it. */
export interface WheelChange {
  steps: number;
  /** The root's box at the old level, measured just before the notch that changed the level. */
  before: Box;
  /** The root's box at the new level, once it has settled. */
  after: Box;
}

/**
 * Holds Ctrl and turns the wheel at the mouse's position, one notch at a time, until the canvas
 * shows `target`. The old level's root is measured before every notch, so `before` is the camera
 * the level change started from. Each notch must change the view; within the level, the level
 * mustn't change to anything but `target`.
 */
export async function wheelUntilLevel(
  page: Page,
  deltaY: number,
  target: DepthLevel,
): Promise<WheelChange> {
  const start = await currentLevel(page);
  await page.keyboard.down('Control');
  try {
    for (let steps = 1; steps <= 20; steps += 1) {
      const before = await rootBox(page);
      const state = await layerState(page);
      await page.mouse.wheel(0, deltaY);
      await expect
        .poll(() => layerState(page), { message: 'the wheel changes the view' })
        .not.toEqual(state);
      const level = await currentLevel(page);
      if (level === target) {
        await waitForLevel(page, target);
        return { steps, before, after: await rootBox(page) };
      }
      expect(level, 'the wheel zooms within the level until it passes the end').toBe(start);
      await waitForLevel(page, start);
    }
  } finally {
    await page.keyboard.up('Control');
  }
  throw new Error(`Twenty notches of the wheel didn't reach level ${target}.`);
}

/** A whole-pixel point at `(u, v)` inside a box: Edge rounds a wheel event's coordinates. */
export function pointAt(box: Box, u: number, v: number): Point {
  return { x: Math.round(box.x + box.width * u), y: Math.round(box.y + box.height * v) };
}

// --- The shell's words ---------------------------------------------------------------------------

/** The breadcrumb's steps, the current one last. */
export async function crumbTexts(page: Page): Promise<string[]> {
  return page
    .getByRole('navigation', { name: 'Zoom levels' })
    .getByRole('listitem')
    .allTextContents();
}

/** The polite live region that reads out where the view has gone (APP-CONTRACT 9.1). */
export function announcer(page: Page): Locator {
  return page.locator('div.jm-visually-hidden[aria-live="polite"][aria-atomic="true"]');
}

/** The side panel showing the selection. */
export function detailsPanel(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Details' });
}

// --- Level 4 on the canvas ----------------------------------------------------------------------

/** The current layer of the canvas. */
export function currentLayer(page: Page): Locator {
  return page.locator('.jm-canvas__layer--current');
}

/** A detail page's article at level 4, by the page's id (DEPTH-CONTRACT 6.2). */
export function detailPage(page: Page, pageId: Id): Locator {
  return currentLayer(page).locator(`article[id="jm-detail-page-${pageId}"]`);
}

/** The DOM id of a card in level 4's child journey grid. */
export function childCardDomId(elementId: Id): string {
  return `jm-child-jm-element-${elementId}`;
}

/**
 * Everything inside a part of the page that a keyboard can reach: buttons, links, fields and
 * anything with a tab index of 0 or more. By DOM id or selector, described for the report.
 */
export async function tabbableInside(page: Page, selector: string): Promise<string[]> {
  return page.evaluate((within) => {
    const roots = Array.from(document.querySelectorAll(within));
    return roots.flatMap((root) =>
      Array.from(root.querySelectorAll<HTMLElement>('*'))
        .filter((node) => node.tabIndex >= 0 && !node.hasAttribute('disabled'))
        .map((node) => `${node.tagName.toLowerCase()}#${node.id}`),
    );
  }, selector);
}

/**
 * What a card in the current layer shows of the detail marker. Since M8 a collapsed card carries
 * one marker, its findings (VISUAL-CONTRACT 5.2): the card is marked as having detail at every
 * level, and the drawn tag, the page icon and "Detail", is on the expanded card only. The name
 * says it at every level (checked apart).
 */
export interface DetailMarker {
  /** The card's DOM id. */
  id: string;
  /** The card is marked as having detail (`jm-card--has-detail`). */
  hasDetail: boolean;
  /** The card is the expanded one, at level 3. */
  expanded: boolean;
  /** The marker is drawn. */
  tag: boolean;
  /** The marker is the icon alone (the compact card at level 1). */
  iconOnly: boolean;
  /** The word the stylesheet draws beside the icon; `null` when there is none. */
  word: string | null;
  /** Whether the marker is hidden from assistive technology. */
  hidden: boolean;
  /** Whether the marker's box lies inside the card's. */
  inside: boolean;
}

/** The detail marker of every element card in the current layer whose id starts with `prefix`. */
export async function detailMarkers(page: Page, prefix = ''): Promise<DetailMarker[]> {
  return page.evaluate((idPrefix) => {
    const cards = document.querySelectorAll<HTMLElement>(
      `.jm-canvas__layer--current [data-entity="element"][id^="${idPrefix}jm-element-"]`,
    );
    return Array.from(cards, (card) => {
      const hasDetail = card.classList.contains('jm-card--has-detail');
      const expanded = card.classList.contains('jm-card--expanded');
      const tag = card.querySelector('.jm-detail-tag');
      if (tag === null) {
        return {
          id: card.id,
          hasDetail,
          expanded,
          tag: false,
          iconOnly: false,
          word: null,
          hidden: true,
          inside: true,
        };
      }
      const word = tag.querySelector('.jm-detail-tag__word');
      const content = word === null ? null : getComputedStyle(word, '::after').content;
      const outer = card.getBoundingClientRect();
      const inner = tag.getBoundingClientRect();
      return {
        id: card.id,
        hasDetail,
        expanded,
        tag: true,
        iconOnly: tag.classList.contains('jm-detail-tag--icon-only'),
        // `content` comes back quoted: "\"Detail\"".
        word: content === null || content === 'none' ? null : content.replace(/^"|"$/g, ''),
        hidden: tag.closest('[aria-hidden="true"]') !== null,
        inside:
          inner.left >= outer.left - 0.01 &&
          inner.top >= outer.top - 0.01 &&
          inner.right <= outer.right + 0.01 &&
          inner.bottom <= outer.bottom + 0.01,
      };
    });
  }, prefix);
}

// --- Exports ------------------------------------------------------------------------------------

/** `GET /api/versions/:id/exports` (DEPTH-CONTRACT 4.2). */
export interface ExportsResponse {
  versionId: Id;
  journeyId: Id;
  number: number;
  journeySlug: string;
  files: ExportFile[];
}

/** `GET /api/versions/:id/exports` from the test process; must answer 200. */
export async function getExports(server: TestServer, versionId: Id): Promise<ExportsResponse> {
  const response = await fetch(`${server.url}/api/versions/${versionId}/exports`);
  if (!response.ok) {
    throw new Error(`GET exports of ${versionId} answered ${response.status}.`);
  }
  return (await response.json()) as ExportsResponse;
}

/** `exportVersion`'s files for a version of the state, which must exist. */
export function expectedExports(state: WorkspaceState, versionId: Id): ExportFile[] {
  const built = exportVersion(state, versionId);
  if (!built.ok) {
    throw new Error(built.error.message);
  }
  return built.files;
}

/** The files `exportVersion` gives, as the writer lays them out: path to text. */
export function filesByPath(files: readonly ExportFile[]): Record<string, string> {
  return Object.fromEntries(files.map((file) => [file.path, file.text]));
}

/**
 * Every file under a folder, by its path relative to it with `/` between parts, read as UTF-8.
 * An empty object when the folder isn't there.
 */
export function readTree(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (folder: string, prefix: string): void => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(join(folder, entry.name), path);
      } else {
        files[path] = readFileSync(join(folder, entry.name), 'utf8');
      }
    }
  };
  try {
    walk(dir, '');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return {};
    }
    throw error;
  }
  return files;
}

/** The folders two levels down an exports folder: `<journey slug>/version-<n>`, sorted. */
export function versionFolders(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((journey) =>
      readdirSync(join(dir, journey.name), { withFileTypes: true }).map(
        (version) => `${journey.name}/${version.name}`,
      ),
    )
    .toSorted();
}
