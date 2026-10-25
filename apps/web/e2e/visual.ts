import { createHash } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';

import { layoutGrid, LEVEL_METRICS } from '@journeymapper/model';
import type {
  Element,
  GridLayout,
  Id,
  JourneySnapshot,
  SceneRecipe,
  StepStatus,
} from '@journeymapper/model';
import { expressionFor, OUTPUTS, renderKey, validateRecipe } from '@journeymapper/scenes/recipe';
import type {
  CastMember,
  Framing,
  SceneInput,
  SceneRecipe as KitRecipe,
} from '@journeymapper/scenes/recipe';
import type { Locator, Page, Response } from '@playwright/test';

import { urlView } from './app.js';
import { detailsPanel } from './depth.js';
import { expect, test } from './fixtures.js';
import type { TestServer } from './fixtures.js';
import { cardDomId } from './grid.js';

// Helpers for the M8 end-to-end tests (docs/VISUAL-CONTRACT.md 9): pictures as the app shows and
// draws them, read from the DOM and from the browser's own traffic; the render keys the app must
// ask for, worked out here with the kit's `renderKey` exactly as the app and the seed work them
// out; a PNG made in the test, so no binary is committed; the panel's new sections and the
// toolbar's menus by role and name; and the phone view's measurements.

// --- Render keys --------------------------------------------------------------------------------

/** The size of each drawing the kit makes (VISUAL-CONTRACT 3.4): the frame and the thumbnail. */
export const DRAWING_SIZE: Readonly<Record<Framing, { width: number; height: number }>> = {
  frame: { width: OUTPUTS.frame.width, height: OUTPUTS.frame.height },
  thumb: { width: OUTPUTS.thumb.width, height: OUTPUTS.thumb.height },
};

/** A journey's cast as the kit reads it. */
export function castOf(draft: JourneySnapshot): CastMember[] {
  return Object.values(draft.cast ?? {});
}

/** The id of the cast member with this name; throws when there is none. */
export function castIdByName(draft: JourneySnapshot, name: string): Id {
  const member = castOf(draft).find((candidate) => candidate.name === name);
  if (member === undefined) {
    throw new Error(`The cast has nobody called "${name}".`);
  }
  return member.id;
}

/**
 * What the kit draws a step's scene from, made as the app makes it (`PictureFrame`) and as the
 * seed makes it (`seedRenders`): the recipe, the cast members it names in the cast's order, the
 * framing, and the expression the step's feeling gives.
 */
export function sceneInputOf(
  draft: JourneySnapshot,
  element: Element,
  framing: Framing,
): SceneInput {
  if (element.picture?.kind !== 'scene') {
    throw new Error(`"${element.title}" has no scene.`);
  }
  // The model's recipe is the kit's, checked for its shape only (B93).
  const recipe = element.picture.recipe as unknown as KitRecipe;
  const named = new Set(recipe.people.map((person) => person.who));
  return {
    recipe,
    cast: castOf(draft).filter((member) => named.has(member.id)),
    framing,
    ...(element.feeling === undefined ? {} : { expression: expressionFor(element.feeling.score) }),
  };
}

/** The render key the app asks the server for, for a step's scene in a framing. */
export async function renderKeyOf(
  draft: JourneySnapshot,
  elementId: Id,
  framing: Framing,
): Promise<string> {
  const element = draft.elements[elementId];
  if (element === undefined) {
    throw new Error(`The draft has no element ${elementId}.`);
  }
  return renderKey(sceneInputOf(draft, element, framing));
}

/** Expects the kit to draw `recipe` with this cast, as a test's own recipes must. */
export function expectDrawable(recipe: SceneRecipe, cast: readonly CastMember[]): void {
  expect(validateRecipe(recipe, cast), 'the kit can draw the recipe').toEqual([]);
}

// --- What the browser asked for ----------------------------------------------------------------

/** One answer to a request for a drawing or an image, as the browser saw it. */
export interface PictureAnswer {
  method: string;
  kind: 'render' | 'picture';
  /** The render key or the picture id: the last part of the path. */
  key: string;
  status: number;
}

const PICTURE_PATH = /^\/api\/(renders|pictures)(?:\/([^/?#]+))?$/;

/**
 * Watches one page's traffic for drawings and images, and the workers it starts: every answer to
 * `/api/renders/…` and `/api/pictures…`, and every Web Worker. The drawing worker starts only when
 * a picture needs drawing (`DrawQueue`), so a page that starts none drew nothing. `reset` starts
 * the record again, as before a reload.
 */
export class PictureWatch {
  readonly answers: PictureAnswer[] = [];
  readonly workers: string[] = [];

  constructor(page: Page) {
    page.on('response', (response) => {
      this.#record(response);
    });
    page.on('worker', (worker) => {
      this.workers.push(worker.url());
    });
  }

  #record(response: Response): void {
    const url = new URL(response.url());
    const match = PICTURE_PATH.exec(url.pathname);
    if (match === null) {
      return;
    }
    this.answers.push({
      method: response.request().method(),
      kind: match[1] === 'renders' ? 'render' : 'picture',
      key: match[2] ?? '',
      status: response.status(),
    });
  }

  /** The answers to requests for drawings, optionally for one key and one method. */
  renders(filter: { key?: string; method?: string } = {}): PictureAnswer[] {
    return this.answers.filter(
      (answer) =>
        answer.kind === 'render' &&
        (filter.key === undefined || answer.key === filter.key) &&
        (filter.method === undefined || answer.method === filter.method),
    );
  }

  /** Every drawing the page stored with `PUT /api/renders/:key`. */
  stored(): PictureAnswer[] {
    return this.renders({ method: 'PUT' });
  }

  /** Forgets what it saw so far. */
  reset(): void {
    this.answers.splice(0);
    this.workers.splice(0);
  }
}

/**
 * Expects the page to have drawn nothing since the watch began or was reset: no worker started,
 * no drawing stored, and no drawing asked for that the server didn't have.
 */
export function expectNothingDrawn(watch: PictureWatch, what: string): void {
  expect(watch.workers, `${what}: no drawing worker started`).toEqual([]);
  expect(watch.stored(), `${what}: no drawing stored`).toEqual([]);
  expect(
    watch.renders({ method: 'GET' }).filter((answer) => answer.status !== 200),
    `${what}: every drawing asked for came from the server`,
  ).toEqual([]);
}

/** Writes a measurement to the test's output and its annotations. */
export function measure(text: string): void {
  console.log(text);
  test.info().annotations.push({ type: 'measurement', description: text });
}

// --- Pictures on screen --------------------------------------------------------------------------

/** The picture box on an element's card in the current level layer: its frame or thumbnail. */
export function cardPicture(page: Page, elementId: Id): Locator {
  return page.locator(`.jm-canvas__layer--current [id="${cardDomId(elementId)}"] .jm-picture`);
}

/** The element panel's Picture section. */
export function pictureSection(page: Page): Locator {
  return detailsPanel(page).getByRole('region', { name: 'Picture', exact: true });
}

/** The picture box in the element panel's Picture section. */
export function panelPicture(page: Page): Locator {
  return pictureSection(page).locator('.jm-picture-panel__frame .jm-picture');
}

/** How long a drawing may take in SwiftShader, Chromium's software WebGL. */
export const DRAWING_LIMIT_MS = 90_000;

/** Waits until a picture box shows its picture: `data-state="ready"`, with a loaded image. */
export async function expectPictureShown(box: Locator, timeout = 5000): Promise<void> {
  await expect(box).toHaveAttribute('data-state', 'ready', { timeout });
  const image = box.locator('img');
  await expect(image).toHaveCount(1);
  await expect
    .poll(() => image.evaluate((node) => (node as HTMLImageElement).complete), {
      message: 'the image to load',
    })
    .toBe(true);
}

/** The natural size of the image a picture box shows. */
export async function shownSize(box: Locator): Promise<{ width: number; height: number }> {
  return box.locator('img').evaluate((node) => {
    const image = node as HTMLImageElement;
    return { width: image.naturalWidth, height: image.naturalHeight };
  });
}

// --- The server's pictures, from the test process ------------------------------------------------

/** `GET /api/renders/:key` or `GET /api/pictures/:id` from the test process. */
export async function fetchStored(
  server: TestServer,
  kind: 'renders' | 'pictures',
  key: string,
): Promise<{ status: number; type: string | null; bytes: Buffer }> {
  const response = await fetch(`${server.url}/api/${kind}/${key}`);
  return {
    status: response.status,
    type: response.headers.get('content-type'),
    bytes: Buffer.from(await response.arrayBuffer()),
  };
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** A PNG's width and height from its header; throws when the bytes aren't a PNG. */
export function pngSize(bytes: Buffer): { width: number; height: number } {
  if (
    bytes.length < 24 ||
    !bytes.subarray(0, 8).equals(PNG_SIGNATURE) ||
    bytes.toString('latin1', 12, 16) !== 'IHDR'
  ) {
    throw new Error('The bytes are not a PNG.');
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function pngChunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/**
 * A small PNG made here rather than kept as a file: `width` by `height` pixels, a left half and a
 * right half in two colours, 8-bit RGB without interlacing.
 */
export function makePng(
  width: number,
  height: number,
  left: readonly [number, number, number],
  right: readonly [number, number, number],
): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.writeUInt8(8, 8); // bit depth
  header.writeUInt8(2, 9); // colour type: RGB
  const rows: number[] = [];
  for (let y = 0; y < height; y += 1) {
    rows.push(0); // filter: none
    for (let x = 0; x < width; x += 1) {
      rows.push(...(x < width / 2 ? left : right));
    }
  }
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(Buffer.from(rows))),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** The SHA-256 of bytes in lower-case hex: an image's id (VISUAL-CONTRACT 2.1). */
export function sha256Hex(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

// --- The panel's new sections ------------------------------------------------------------------

/** One of the element panel's sections, by its heading. */
export function panelSection(
  page: Page,
  name: 'Picture' | 'Feeling' | 'Status' | 'Touchpoints',
): Locator {
  return detailsPanel(page).getByRole('region', { name, exact: true });
}

/** The scene form, opened with `Describe a scene` or `Edit the scene`. */
export function sceneForm(page: Page, name: 'Describe a scene' | 'Edit the scene') {
  const form = pictureSection(page).getByRole('form', { name, exact: true });
  return {
    form,
    recipe: form.getByRole('textbox', { name: 'Recipe (JSON)', exact: true }),
    description: form.getByRole('textbox', { name: 'Picture description', exact: true }),
    canDraw: form.getByText('The kit can draw this scene.', { exact: true }),
    save: form.getByRole('button', { name: 'Save the scene', exact: true }),
  };
}

/**
 * Writes a scene for the selected step in its Picture section, `Describe a scene`, as a person
 * does: the recipe as JSON (the kit must say it can draw it) and the description, then Save.
 */
export async function describeScene(
  page: Page,
  recipe: SceneRecipe,
  description: string,
): Promise<void> {
  await pictureSection(page).getByRole('button', { name: 'Describe a scene', exact: true }).click();
  const form = sceneForm(page, 'Describe a scene');
  await expect(form.recipe).toBeFocused();
  await form.recipe.fill(JSON.stringify(recipe, null, 2));
  await expect(form.canDraw).toBeVisible();
  await form.description.fill(description);
  await form.save.click();
  await expect(form.form).toHaveCount(0);
}

/**
 * A scene for a frontstage step of the demo, in the kit's vocabulary: Grace and the community
 * nurse at her kitchen table, the nurse writing. `frame` seeds the kit's small variations.
 */
export function kitchenScene(draft: JourneySnapshot, frame: string): SceneRecipe {
  const grace = castIdByName(draft, 'Grace');
  const nurse = castIdByName(draft, 'The community nurse');
  const recipe: SceneRecipe = {
    v: 1,
    frame,
    setting: { kind: 'kitchen', light: 'afternoon' },
    subject: grace,
    people: [
      { who: grace, at: 'table.chair-left', toward: nurse },
      { who: nurse, at: 'table.chair-right', action: 'write', toward: grace },
    ],
    props: [
      { kind: 'pill-organiser', on: 'table.top' },
      { kind: 'mug', on: 'counter.top' },
    ],
  };
  expectDrawable(recipe, castOf(draft));
  return recipe;
}

// --- The grid with the status filter ------------------------------------------------------------

/** The statuses each of the toolbar's filters hides (VISUAL-CONTRACT 5.3), written out by hand. */
export const FILTER_HIDES: Readonly<Record<string, readonly StepStatus[]>> = {
  Everything: [],
  'Today and planned': ['retired'],
  Today: ['proposed', 'planned', 'retired'],
};

/** The layout the app shows at the URL's level and focus with these statuses hidden. */
export function filteredLayout(
  page: Page,
  draft: JourneySnapshot,
  hide: readonly StepStatus[],
): GridLayout {
  const view = urlView(page);
  const options = hide.length === 0 ? {} : { hide: [...hide] };
  if (view.level === 1) {
    return layoutGrid(draft, { metrics: LEVEL_METRICS[1], ...options });
  }
  if (view.level === 2 && view.stageId !== null) {
    return layoutGrid(draft, { metrics: LEVEL_METRICS[2], stageIds: [view.stageId], ...options });
  }
  throw new Error(`The filter is checked at levels 1 and 2, not ${view.level}.`);
}

/** The ids of the element cards in the current level layer, sorted. */
export async function cardIds(page: Page): Promise<string[]> {
  const ids = await page
    .locator('.jm-canvas__layer--current [data-entity="element"]')
    .evaluateAll((cards) => cards.map((card) => card.id));
  return ids.toSorted();
}

/** The toolbar on the canvas. */
export function canvasToolbar(page: Page): Locator {
  return page.getByRole('toolbar', { name: 'Canvas tools', exact: true });
}

/** The status filter's menu button: its name says what it shows, "Show: Everything". */
export function filterButton(page: Page): Locator {
  return canvasToolbar(page).getByRole('button', { name: /^Show: / });
}

/** Chooses a status filter from the toolbar's menu. */
export async function chooseFilter(page: Page, label: string): Promise<void> {
  await filterButton(page).click();
  await page.getByRole('menuitemradio', { name: label, exact: true }).click();
  await expect(filterButton(page)).toHaveAccessibleName(`Show: ${label}`);
}

// --- The phone view ----------------------------------------------------------------------------

/** A phone held upright, as the contract measures it (VISUAL-CONTRACT 7, 9). */
export function phoneViewport(width: number, height: number) {
  return { viewport: { width, height }, isMobile: true, hasTouch: true };
}

/** What scrolls sideways: the page, and any of the given parts that is wider than its box. */
export async function sidewaysScroll(page: Page, selectors: readonly string[]): Promise<string[]> {
  return page.evaluate((list) => {
    const found: string[] = [];
    const root = document.documentElement;
    if (root.scrollWidth > window.innerWidth) {
      found.push(`the page (${root.scrollWidth} px in ${window.innerWidth} px)`);
    }
    for (const selector of list) {
      for (const node of document.querySelectorAll<HTMLElement>(selector)) {
        if (node.scrollWidth > node.clientWidth + 1) {
          found.push(`${selector} (${node.scrollWidth} px in ${node.clientWidth} px)`);
        }
        const rect = node.getBoundingClientRect();
        if (rect.left < -0.5 || rect.right > window.innerWidth + 0.5) {
          found.push(`${selector} runs off the screen (${rect.left} to ${rect.right})`);
        }
      }
    }
    return found;
  }, selectors);
}

/** A control the phone shows that is smaller than 44 px either way. */
export interface SmallTarget {
  what: string;
  width: number;
  height: number;
}

/**
 * Every control inside `within` that a person can see and press, and that is smaller than 44 by
 * 44 px: buttons, links, tabs, fields and anything else that takes focus. A control hidden from
 * sight (visually hidden, or with no box) isn't a target. A link inside running text is left out,
 * as WCAG's target size leaves it out (2.5.8, inline).
 */
export async function smallTargets(page: Page, within: string): Promise<SmallTarget[]> {
  return page.evaluate((selector) => {
    const roots = Array.from(document.querySelectorAll(selector));
    const controls = roots.flatMap((root) =>
      Array.from(
        root.querySelectorAll<HTMLElement>(
          'button, a[href], input, select, textarea, summary, [role="tab"], [tabindex="0"]',
        ),
      ),
    );
    const small: { what: string; width: number; height: number }[] = [];
    for (const control of new Set(controls)) {
      if (control.closest('.jm-visually-hidden') !== null) continue;
      if (control.matches('input') && control.classList.contains('jm-visually-hidden')) continue;
      const rect = control.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const style = getComputedStyle(control);
      if (style.visibility === 'hidden' || style.display === 'none') continue;
      const inline = control.matches('a[href]') && control.closest('p, li') !== null;
      if (inline && style.display === 'inline') continue;
      if (rect.width < 44 - 0.01 || rect.height < 44 - 0.01) {
        const name = control.getAttribute('aria-label') ?? control.textContent.trim().slice(0, 40);
        small.push({
          what: `${control.tagName.toLowerCase()} "${name}"`,
          width: Math.round(rect.width * 10) / 10,
          height: Math.round(rect.height * 10) / 10,
        });
      }
    }
    return small;
  }, within);
}
