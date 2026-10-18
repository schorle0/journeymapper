import type { Id } from '@journeymapper/model';
import type { Page } from '@playwright/test';

import {
  appPath,
  boxById,
  canvasBox,
  centreOf,
  elementByTitle,
  levelRootBox,
  openApp,
  pointInside,
  stageIdByName,
  unionBox,
  waitForSettled,
} from './app.js';
import type { Box, Level, Point } from './app.js';
import { expect, test } from './fixtures.js';
import { cardDomId } from './grid.js';

// The M1 gate "Zooming from service to element keeps the focused element in place", end to end
// (contract 7.3, 11): Ctrl + wheel from level 0 to level 3, first over a stage segment and then
// over a card, measuring the anchored entity's DOM box just before and just after each level
// change; the pointer must sit at the same relative place inside it within 1 px. Then Enter and
// Esc, which keep the entity's centre still and land at the fitted scale (B24, 18 Oct).

/** One wheel notch up: `factor = exp(100 × 0.002) ≈ 1.22` (contract 8.6). */
const WHEEL_UP = -100;

/** Writes a measurement to the test's output and its annotations. */
function report(text: string): void {
  console.log(text);
  test.info().annotations.push({ type: 'measurement', description: text });
}

/** The current layer's level and transform, which every wheel step changes. */
async function layerState(page: Page): Promise<{ level: string | null; transform: string }> {
  return page.evaluate(() => {
    const layer = document.querySelector<HTMLElement>('.jm-canvas__layer--current');
    return { level: layer?.dataset['level'] ?? null, transform: layer?.style.transform ?? '' };
  });
}

async function currentLevel(page: Page): Promise<Level> {
  const level = Number((await layerState(page)).level);
  if (level !== 0 && level !== 1 && level !== 2 && level !== 3) {
    throw new Error(`The canvas shows no level (${level}).`);
  }
  return level;
}

/** One notch of the wheel at the mouse's position, then waits until the canvas has settled. */
async function wheelOnce(page: Page): Promise<void> {
  const before = await layerState(page);
  await page.mouse.wheel(0, WHEEL_UP);
  await expect
    .poll(() => layerState(page), { message: 'the wheel changes the view' })
    .not.toEqual(before);
  await waitForSettled(page);
}

/** A stage at levels 1 to 3: its header and every cell of its column, as one box. */
async function stageBox(page: Page, stageId: Id): Promise<Box> {
  const boxes = await page.evaluate((id) => {
    const layer = document.querySelector('.jm-canvas__layer--current');
    const nodes = [
      layer?.querySelector(`[id="jm-stage-${id}"]`),
      ...Array.from(layer?.querySelectorAll(`[id^="jm-cell-${id}-"]`) ?? []),
    ];
    return nodes.flatMap((node) => {
      if (node === null || node === undefined) {
        return [];
      }
      const rect = node.getBoundingClientRect();
      return [{ x: rect.x, y: rect.y, width: rect.width, height: rect.height }];
    });
  }, stageId);
  const [first, ...rest] = boxes;
  if (first === undefined || rest.length === 0) {
    throw new Error(`The stage ${stageId} has no header and cells on screen.`);
  }
  return rest.reduce(unionBox, first);
}

/** How far the pointer is from the place `(u, v)` it had inside `before`, now inside `after`. */
function anchorError(pointer: Point, before: Box, after: Box): { x: number; y: number } {
  const u = (pointer.x - before.x) / before.width;
  const v = (pointer.y - before.y) / before.height;
  return {
    x: Math.abs(after.x + u * after.width - pointer.x),
    y: Math.abs(after.y + v * after.height - pointer.y),
  };
}

interface LevelChange {
  steps: number;
  before: Box;
  after: Box;
  error: { x: number; y: number };
  /** The largest drift of the pointer's place inside the entity over the steps within a level. */
  drift: number;
}

/**
 * Holds the wheel at `pointer` until the level becomes `target`, measuring the anchored entity
 * just before every notch (`measureBefore`, at the old level) and once the level has changed
 * (`measureAfter`, at the new one). Within the level, the entity must keep the pointer's place too.
 */
async function wheelUntilLevel(
  page: Page,
  pointer: Point,
  target: Level,
  measureBefore: () => Promise<Box>,
  measureAfter: () => Promise<Box>,
): Promise<LevelChange> {
  const start = await currentLevel(page);
  let drift = 0;
  let before = await measureBefore();
  for (let steps = 1; steps <= 20; steps += 1) {
    await wheelOnce(page);
    const level = await currentLevel(page);
    if (level === target) {
      const after = await measureAfter();
      return { steps, before, after, error: anchorError(pointer, before, after), drift };
    }
    expect(level, 'the wheel zooms within the level until it passes the top').toBe(start);
    const now = await measureBefore();
    const moved = anchorError(pointer, before, now);
    drift = Math.max(drift, moved.x, moved.y);
    before = now;
  }
  throw new Error(`Twenty notches of the wheel didn't reach level ${target}.`);
}

/** A whole-pixel point at `(u, v)` inside a box. */
function pointAt(box: Box, u: number, v: number): Point {
  return { x: Math.round(box.x + box.width * u), y: Math.round(box.y + box.height * v) };
}

function describeChange(name: string, change: LevelChange): string {
  return (
    `${name}: ${change.steps} notches, anchor error x ${change.error.x.toFixed(4)} px, ` +
    `y ${change.error.y.toFixed(4)} px (largest ${Math.max(change.error.x, change.error.y).toFixed(4)} px); ` +
    `drift within the level ${change.drift.toFixed(4)} px`
  );
}

test.describe('Zooming from service to element keeps the focused element in place', () => {
  test('Ctrl + wheel from level 0 to level 3 over a segment, then a card', async ({
    page,
    server,
  }) => {
    await openApp(page, appPath(server, 0), 0);
    const draft = await server.draft();
    const stageId = stageIdByName(draft, 'Access care');
    const segmentId = `jm-segment-${server.journeyId}-${stageId}`;

    // A place inside the segment that isn't its centre, in whole pixels: Edge rounds a wheel
    // event's coordinates.
    const pointer = pointAt(await boxById(page, segmentId), 0.3, 0.6);
    await page.mouse.move(pointer.x, pointer.y);
    await page.keyboard.down('Control');

    const toJourney = await wheelUntilLevel(
      page,
      pointer,
      1,
      () => boxById(page, segmentId),
      () => stageBox(page, stageId),
    );
    await expect.poll(() => new URL(page.url()).searchParams.get('level')).toBe('1');
    report(describeChange('Level 0 to 1 (segment to its stage column)', toJourney));

    // Now over a card of that stage near the pointer, entirely on screen.
    const canvas = await canvasBox(page);
    const candidates = Object.values(draft.elements).filter(
      (element) => element.stageId === stageId,
    );
    let card: { id: Id; box: Box } | undefined;
    let nearest = Number.POSITIVE_INFINITY;
    for (const element of candidates) {
      const box = await boxById(page, cardDomId(element.id));
      const centre = centreOf(box);
      const distance = Math.hypot(centre.x - pointer.x, centre.y - pointer.y);
      const onScreen =
        pointInside(canvas, { x: box.x, y: box.y }, 2) &&
        pointInside(canvas, { x: box.x + box.width, y: box.y + box.height }, 2);
      if (onScreen && distance < nearest) {
        nearest = distance;
        card = { id: element.id, box };
      }
    }
    if (card === undefined) {
      throw new Error('No card of the stage is on screen after zooming in.');
    }
    const cardId = cardDomId(card.id);
    const overCard = pointAt(card.box, 0.3, 0.7);
    await page.mouse.move(overCard.x, overCard.y);

    const toStage = await wheelUntilLevel(
      page,
      overCard,
      2,
      () => boxById(page, cardId),
      () => boxById(page, cardId),
    );
    report(describeChange('Level 1 to 2 (card)', toStage));

    expect(
      pointInside(await boxById(page, cardId), overCard),
      'the pointer is still on the card',
    ).toBe(true);
    const toElement = await wheelUntilLevel(
      page,
      overCard,
      3,
      () => boxById(page, cardId),
      () => boxById(page, cardId),
    );
    await page.keyboard.up('Control');
    report(describeChange('Level 2 to 3 (card, expanded)', toElement));
    const params = new URL(page.url()).searchParams;
    expect(params.get('level')).toBe('3');
    expect(params.get('element')).toBe(card.id);

    for (const change of [toJourney, toStage, toElement]) {
      expect(change.error.x).toBeLessThanOrEqual(1);
      expect(change.error.y).toBeLessThanOrEqual(1);
      expect(change.drift).toBeLessThanOrEqual(1);
    }
  });

  test('Enter from level 1 and Esc back to 2 and to 1 keep the centre still', async ({
    page,
    server,
  }) => {
    await openApp(page, appPath(server, 1), 1);
    const draft = await server.draft();
    const element = elementByTitle(draft, 'Decide how urgent it is');
    const stageId = element.stageId;
    const cardId = cardDomId(element.id);
    const fitted = await levelRootBox(page);

    // Select the card with a click, then only the keyboard.
    const atLevel1 = await boxById(page, cardId);
    const press = centreOf(atLevel1);
    await page.mouse.click(Math.round(press.x), Math.round(press.y));
    await expect(page.locator(`[id="${cardId}"]`)).toBeFocused();

    const centreError = (a: Box, b: Box) => {
      const ca = centreOf(a);
      const cb = centreOf(b);
      return Math.max(Math.abs(ca.x - cb.x), Math.abs(ca.y - cb.y));
    };

    await page.keyboard.press('Enter');
    await waitForSettled(page, 3);
    const atLevel3 = await boxById(page, cardId);
    const enter = centreError(atLevel1, atLevel3);
    // Level 3 opens at its fitted scale, 1: the expanded card is 656 × 560 (contract 4.5).
    expect(atLevel3.width).toBeCloseTo(656, 3);
    expect(atLevel3.height).toBeCloseTo(560, 3);

    await page.keyboard.press('Escape');
    await waitForSettled(page, 2);
    const atLevel2 = await boxById(page, cardId);
    const stageAt2 = await stageBox(page, stageId);
    const escToStage = centreError(atLevel3, atLevel2);
    expect(atLevel2.width).toBeCloseTo(376, 3);

    await page.keyboard.press('Escape');
    await waitForSettled(page, 1);
    const stageAt1 = await stageBox(page, stageId);
    const escToJourney = centreError(stageAt2, stageAt1);
    // Back at the overview's fitted scale.
    expect((await levelRootBox(page)).width).toBeCloseTo(fitted.width, 3);

    report(`Enter, level 1 to 3 (card centre): error ${enter.toFixed(4)} px`);
    report(`Esc, level 3 to 2 (card centre): error ${escToStage.toFixed(4)} px`);
    report(`Esc, level 2 to 1 (stage centre): error ${escToJourney.toFixed(4)} px`);
    expect(enter).toBeLessThanOrEqual(1);
    expect(escToStage).toBeLessThanOrEqual(1);
    expect(escToJourney).toBeLessThanOrEqual(1);
  });
});
