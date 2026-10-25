import type { Element, Id } from '@journeymapper/model';
import type { Page } from '@playwright/test';

import {
  appPath,
  boxById,
  boxDistance,
  boxInside,
  cameraFromRoot,
  canvasBox,
  centreOf,
  elementByTitle,
  focusInfo,
  openApp,
  pause,
  rectToScreen,
  tabIntoCanvas,
  waitForSettled,
} from './app.js';
import type { Box } from './app.js';
import { duplicateIds, tabUntil } from './branches.js';
import { seedJourneyId } from './decisions.js';
import {
  announcer,
  childCardDomId,
  crumbTexts,
  currentLayer,
  depthUrl,
  detailLayoutOf,
  detailMarkers,
  detailPage,
  detailsPanel,
  idsWithDetail,
  layerState,
  openAt,
  RECONCILE,
  rootBox,
  SHARED_RECORD,
  STEPS_WITH_DETAIL,
  stepPath,
  stepQuery,
  tabbableInside,
  TECHNICAL_PAGE,
  waitForLevel,
} from './depth.js';
import { expect, test } from './fixtures.js';
import type { TestServer } from './fixtures.js';
import { cardDomId, expectGridMatchesServer } from './grid.js';

// Level 4 and the way to it, end to end (docs/DEPTH-CONTRACT.md 6.1 to 6.3, 8, B72, B75), on the
// seed's two steps with detail: "Open the shared care record", with its technical page, and
// "Reconcile the medicines list", whose child journey is the medicines journey.
//
// - Open detail with the keyboard opens level 4 fitted, the frame's top at the fit margin (B75),
//   with the child journey drawn read-only at its layout; Open this journey goes to its level 1.
// - Esc at level 4 goes back to level 3 fitted, the step selected and its card focused and on
//   screen, however far the frame was panned. A reload keeps level 4; a level 4 URL for a step
//   without detail opens level 3.
// - Nothing at level 4 edits: the keys that change the grid elsewhere send nothing and move
//   nothing.
// - At levels 1 to 3 exactly the steps with detail are marked as having it and their names end
//   ", has detail"; the drawn tag is on the expanded card alone (a collapsed card draws only its
//   findings since M8), and every box is still where the model's layout puts it.

/** The fit margin `goTo` leaves around fitted content (view-state.ts `FIT_MARGIN`). */
const FIT_MARGIN = 32;

/**
 * The room a fit leaves at the foot of the canvas for the floating toolbar since M8 (APP-CONTRACT
 * 7.4, `FIT_MARGIN_BOTTOM`): its 54 px, its 16 px gap, and 16 px more.
 */
const FIT_MARGIN_BOTTOM = 86;

/** The medicines journey's name, the child journey of "Reconcile the medicines list". */
const MEDICINES_NAME = 'Medication reconciliation (demo)';

/** A step of the frailty pathway's draft, by title. */
async function step(server: TestServer, title: string): Promise<Element> {
  return elementByTitle(await server.draft(), title);
}

/** Expects the current level's root to be drawn at scale 1 as `goTo` fits level 4 (B75). */
async function expectFittedLevel4(page: Page, bounds: Box): Promise<void> {
  const canvas = await canvasBox(page);
  const root = await rootBox(page);
  const camera = cameraFromRoot(root, bounds);
  expect(camera.scale, 'level 4 opens at scale 1').toBeCloseTo(1, 6);
  expect(root.y - canvas.y, "the frame's top is at the fit margin").toBeCloseTo(FIT_MARGIN, 2);
  const room = canvas.width - 2 * FIT_MARGIN;
  const left = bounds.width <= room ? (canvas.width - bounds.width) / 2 : FIT_MARGIN;
  expect(root.x - canvas.x, 'the frame is centred across, or at the margin').toBeCloseTo(left, 2);
}

/**
 * Expects level 3 fitted as `goTo` fits it: the expanded card at scale 1, centred across the
 * canvas and down the room between the fit margin at the top and the toolbar's room at the foot
 * (APP-CONTRACT 7.4), so all of it is on screen and none of it under the toolbar.
 */
async function expectFittedCard(page: Page, elementId: Id): Promise<void> {
  const canvas = await canvasBox(page);
  const card = await boxById(page, cardDomId(elementId));
  expect(card.width, 'the expanded card at scale 1').toBeCloseTo(656, 2);
  expect(card.height).toBeCloseTo(560, 2);
  const centre = centreOf(card);
  const middle = {
    x: canvas.x + canvas.width / 2,
    y: canvas.y + FIT_MARGIN + (canvas.height - FIT_MARGIN - FIT_MARGIN_BOTTOM) / 2,
  };
  expect(Math.abs(centre.x - middle.x), 'the card is centred across').toBeLessThanOrEqual(0.5);
  expect(Math.abs(centre.y - middle.y), 'the card is centred down').toBeLessThanOrEqual(0.5);
  expect(boxInside(canvas, card), 'the whole card is on screen').toBe(true);
  expect(card.y + card.height, "the card ends above the toolbar's room").toBeLessThanOrEqual(
    canvas.y + canvas.height - FIT_MARGIN_BOTTOM + 0.5,
  );
}

test.describe('Open detail with the keyboard', () => {
  test('opens the child journey fitted and read-only, and Open this journey goes to it', async ({
    page,
    server,
  }) => {
    const reconcile = await step(server, RECONCILE);
    const medicinesId = seedJourneyId(server, 'medicines');
    await openApp(page, appPath(server, 1), 1);

    // Select the card, then only the keyboard: Enter to level 3.
    const press = centreOf(await boxById(page, cardDomId(reconcile.id)));
    await page.mouse.click(Math.round(press.x), Math.round(press.y));
    await expect(page.locator(`[id="${cardDomId(reconcile.id)}"]`)).toBeFocused();
    await page.keyboard.press('Enter');
    await waitForSettled(page, 3);
    expect(new URL(page.url()).search).toBe(stepQuery(server, 3, reconcile));

    // Tab to the expanded card's Open detail button, and press Enter.
    const open = currentLayer(page).getByRole('button', {
      name: 'Open detail: a child journey',
      exact: true,
    });
    await tabUntil(page, open);
    await page.keyboard.press('Enter');
    await waitForLevel(page, 4);
    await expect.poll(() => new URL(page.url()).search).toBe(stepQuery(server, 4, reconcile));
    expect((await crumbTexts(page)).slice(-2)).toStrictEqual([RECONCILE, 'Detail']);
    await expect(announcer(page)).toHaveText('Detail');

    // Fitted (B75), with the frame's header focused: it stands for the step.
    const { state } = await server.state();
    const layout = detailLayoutOf(state, server.journeyId, reconcile);
    await expectFittedLevel4(page, layout.bounds);
    const header = currentLayer(page).locator(`[id="${cardDomId(reconcile.id)}"]`);
    await expect(header).toHaveClass(/jm-detail-header/);
    await expect(header).toBeFocused();
    await expect(header).toHaveAccessibleName(`Action: ${RECONCILE}`);
    await expect(header).toContainText(`Detail of "${RECONCILE}" in Cared for.`);
    await expect(page.locator('.jm-canvas')).toHaveAccessibleDescription(/read-only/);

    // The child journey: its heading and the way to it, and its grid at the layout's place.
    const child = layout.child;
    if (child === undefined) {
      throw new Error('The layout has no child journey.');
    }
    expect(child.journeyId).toBe(medicinesId);
    await expect(
      currentLayer(page).getByRole('heading', { name: `Blueprinted in detail: ${MEDICINES_NAME}` }),
    ).toBeVisible();
    const medicines = state.journeys[medicinesId]?.draft;
    if (medicines === undefined) {
      throw new Error('The server has no medicines journey.');
    }
    const camera = cameraFromRoot(await rootBox(page), layout.bounds);
    const cards = currentLayer(page).locator(
      '.jm-detail-child__grid [data-entity="element"][id^="jm-child-jm-element-"]',
    );
    await expect(cards).toHaveCount(Object.keys(medicines.elements).length);
    expect(child.grid.cards).toHaveLength(Object.keys(medicines.elements).length);
    let worst = 0;
    for (const card of child.grid.cards) {
      const world = {
        x: child.origin.x + card.rect.x,
        y: child.origin.y + card.rect.y,
        width: card.rect.width,
        height: card.rect.height,
      };
      const error = boxDistance(
        await boxById(page, childCardDomId(card.elementId)),
        rectToScreen(camera, world),
      );
      worst = Math.max(worst, error);
      expect(error, `${card.elementId} is at its layout rect`).toBeLessThanOrEqual(1);
    }
    test.info().annotations.push({
      type: 'measurement',
      description: `child grid: ${child.grid.cards.length} cards, worst box error ${worst.toFixed(4)} px`,
    });
    // Read-only: nothing in the child journey's grid takes focus, and no id is on the page twice.
    expect(
      await tabbableInside(page, '.jm-canvas__layer--current .jm-detail-child__grid'),
    ).toStrictEqual([]);
    expect(await duplicateIds(page)).toStrictEqual([]);
    // The child's ids all carry its prefix: the one element id left in the layer is the header's.
    await expect(currentLayer(page).locator('[id^="jm-element-"]')).toHaveCount(1);

    // Open this journey, with the keyboard: the medicines journey's level 1.
    const openJourney = currentLayer(page).getByRole('button', {
      name: 'Open this journey',
      exact: true,
    });
    await tabUntil(page, openJourney);
    await page.keyboard.press('Enter');
    await waitForSettled(page, 1);
    await expect
      .poll(() => new URL(page.url()).search)
      .toBe(`?level=1&service=${server.serviceId}&journey=${medicinesId}`);
    expect((await crumbTexts(page)).at(-1)).toBe(MEDICINES_NAME);
    await expect(announcer(page)).toHaveText(`Journey: ${MEDICINES_NAME}`);
    await expectGridMatchesServer(page, server);
  });
});

test.describe('Leaving level 4 and coming back to it', () => {
  for (const title of STEPS_WITH_DETAIL) {
    test(`Esc after panning far down "${title}"'s detail brings its card back, fitted and focused`, async ({
      page,
      server,
    }) => {
      const target = await step(server, title);
      await openAt(page, stepPath(server, 4, target), 4);
      // The tab stop at level 4 is the frame's header, which stands for the step.
      await tabIntoCanvas(page);
      expect((await focusInfo(page)).id).toBe(cardDomId(target.id));

      // Pan far down with the wheel, over the left edge of the canvas, until the header is well
      // above the top of the canvas.
      const canvas = await canvasBox(page);
      await page.mouse.move(Math.round(canvas.x + 8), Math.round(canvas.y + canvas.height / 2));
      for (let notch = 0; notch < 4; notch += 1) {
        const before = await layerState(page);
        await page.mouse.wheel(0, 400);
        await expect.poll(() => layerState(page)).not.toEqual(before);
      }
      const header = await boxById(page, cardDomId(target.id));
      expect(header.y + header.height, 'the header is off screen').toBeLessThan(canvas.y - 400);
      expect((await focusInfo(page)).id, 'focus stays on the header').toBe(cardDomId(target.id));

      await page.keyboard.press('Escape');
      await waitForLevel(page, 3);
      await expect.poll(() => new URL(page.url()).search).toBe(stepQuery(server, 3, target));
      const card = page.locator(`[id="${cardDomId(target.id)}"]`);
      await expect(card).toHaveClass(/jm-card--expanded/);
      await expect(card).toBeFocused();
      await expect(
        detailsPanel(page).getByRole('heading', { name: `Element: ${title}` }),
      ).toBeVisible();
      await expect(announcer(page)).toHaveText(`Element: ${title}`);
      await expectFittedCard(page, target.id);
      await expectGridMatchesServer(page, server);
    });
  }

  test('a reload at level 4 opens level 4 on that step', async ({ page, server }) => {
    const target = await step(server, SHARED_RECORD);
    await openAt(page, stepPath(server, 4, target), 4);
    await page.reload();
    await expect(page.locator('.jm-live--open')).toBeVisible();
    await waitForLevel(page, 4);
    expect(new URL(page.url()).search).toBe(stepQuery(server, 4, target));
    expect((await crumbTexts(page)).slice(-2)).toStrictEqual([SHARED_RECORD, 'Detail']);
    await expect(currentLayer(page).locator(`[id="${cardDomId(target.id)}"]`)).toHaveClass(
      /jm-detail-header/,
    );
    const { state } = await server.state();
    const layout = detailLayoutOf(state, server.journeyId, target);
    const pageId = layout.pages[0]?.pageId;
    if (pageId === undefined) {
      throw new Error('The shared care record has no page.');
    }
    await expect(detailPage(page, pageId)).toHaveAccessibleName(TECHNICAL_PAGE.title);
    await expectFittedLevel4(page, layout.bounds);
    await expect(
      detailsPanel(page).getByRole('heading', { name: `Element: ${SHARED_RECORD}` }),
    ).toBeVisible();
  });

  test('a level 4 URL for a step without detail opens level 3', async ({ page, server }) => {
    const plain = await step(server, 'Decide how urgent it is');
    const { state } = await server.state();
    const draft = state.journeys[server.journeyId]?.draft;
    if (draft === undefined) {
      throw new Error('The server has no frailty draft.');
    }
    expect(idsWithDetail(state, draft), 'the step has no detail').not.toContain(plain.id);
    await openAt(page, stepPath(server, 4, plain), 3);
    await expect.poll(() => new URL(page.url()).search).toBe(stepQuery(server, 3, plain));
    expect(depthUrl(page).level).toBe(3);
    await expect(page.locator(`[id="${cardDomId(plain.id)}"]`)).toHaveClass(/jm-card--expanded/);
    expect((await crumbTexts(page)).at(-1)).toBe(plain.title);
    await expect(currentLayer(page).getByRole('button', { name: /^Open detail/ })).toHaveCount(0);
    await expectGridMatchesServer(page, server);
  });
});

test.describe('Level 4 is read-only', () => {
  test('Delete, Backspace, Alt + arrows, letters and Enter change nothing', async ({
    page,
    server,
    guards,
  }) => {
    const target = await step(server, SHARED_RECORD);
    await openAt(page, stepPath(server, 4, target), 4);
    const { state } = await server.state();
    const layout = detailLayoutOf(state, server.journeyId, target);
    const pageId = layout.pages[0]?.pageId;
    if (pageId === undefined) {
      throw new Error('The shared care record has no page.');
    }
    const textRegion = detailPage(page, pageId).getByRole('region', {
      name: `Text of ${TECHNICAL_PAGE.title}`,
    });
    const keys = [
      'Delete',
      'Backspace',
      'Alt+ArrowUp',
      'Alt+ArrowDown',
      'Alt+ArrowLeft',
      'Alt+ArrowRight',
      'n',
      'e',
      'x',
      'Enter',
    ];

    // With focus on the header, then on the page's text: each holds the focus in the canvas.
    await tabIntoCanvas(page);
    for (const focused of ['the header', "the page's text"]) {
      if (focused !== 'the header') {
        await tabUntil(page, textRegion);
      }
      const seq = await server.seq();
      const draft = await server.draft();
      const url = page.url();
      const view = await layerState(page);
      const focus = await focusInfo(page);
      const requests = guards.requests.length;
      for (const key of keys) {
        await page.keyboard.press(key);
      }
      // Nothing announces that nothing happened: give a write time to leave, as a dropped card
      // outside every cell does in grid-edits.spec.ts.
      await pause(300);
      expect(await server.seq(), `${focused}: nothing is written`).toBe(seq);
      expect(await server.draft()).toStrictEqual(draft);
      const posts = guards.requests.slice(requests).filter((request) => request.method !== 'GET');
      expect(posts, `${focused}: the app sends nothing`).toStrictEqual([]);
      expect(page.url(), `${focused}: the URL stays`).toBe(url);
      expect(await layerState(page), `${focused}: the view stays`).toStrictEqual(view);
      expect(await focusInfo(page), `${focused}: focus stays`).toStrictEqual(focus);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page.getByRole('textbox', { name: 'New element title' })).toHaveCount(0);
      await expect(page.locator('.jm-canvas__layer--leaving')).toHaveCount(0);
      await expect(currentLayer(page)).toHaveAttribute('data-level', '4');
    }
  });
});

test.describe('Detail markers at levels 1 to 3', () => {
  /**
   * Expects exactly `withDetail` among the current layer's cards to be marked as having detail,
   * and the drawn tag on the expanded card alone, when it has detail: a collapsed card draws one
   * marker, its findings (VISUAL-CONTRACT 5.2).
   */
  async function expectMarkers(
    page: Page,
    shown: readonly Element[],
    withDetail: ReadonlySet<Id>,
    level: 1 | 2 | 3,
  ): Promise<void> {
    const markers = await detailMarkers(page);
    expect(markers.map((marker) => marker.id).toSorted()).toStrictEqual(
      shown.map((element) => cardDomId(element.id)).toSorted(),
    );
    const marked = markers.filter((marker) => marker.hasDetail).map((marker) => marker.id);
    expect(marked.toSorted(), `level ${level}: exactly the steps with detail are marked`).toEqual(
      shown
        .filter((element) => withDetail.has(element.id))
        .map((element) => cardDomId(element.id))
        .toSorted(),
    );
    const tagged = markers.filter((marker) => marker.tag).map((marker) => marker.id);
    expect(tagged, `level ${level}: only an expanded card with detail draws the tag`).toEqual(
      markers.filter((marker) => marker.expanded && marker.hasDetail).map((marker) => marker.id),
    );
    for (const marker of markers.filter((candidate) => candidate.tag)) {
      expect(marker, `${marker.id}'s marker at level ${level}`).toMatchObject({
        iconOnly: false,
        word: 'Detail',
        hidden: true,
        inside: true,
      });
    }
    for (const element of shown) {
      const card = currentLayer(page).locator(`[id="${cardDomId(element.id)}"]`);
      if (withDetail.has(element.id)) {
        await expect(card, element.title).toHaveAccessibleName(/, has detail$/);
        await expect(card, element.title).toHaveClass(/jm-card--has-detail/);
      } else {
        await expect(card, element.title).not.toHaveAccessibleName(/has detail/);
      }
    }
  }

  test('only the steps with detail carry the marker, and no box moves', async ({
    page,
    server,
  }) => {
    test.setTimeout(120_000);
    const { state } = await server.state();
    const draft = state.journeys[server.journeyId]?.draft;
    if (draft === undefined) {
      throw new Error('The server has no frailty draft.');
    }
    // The steps with detail, worked out from the stored data, are the two written by hand.
    const withDetail = new Set(idsWithDetail(state, draft));
    expect([...withDetail].toSorted()).toStrictEqual(
      STEPS_WITH_DETAIL.map((title) => elementByTitle(draft, title).id).toSorted(),
    );
    const elements = Object.values(draft.elements);

    // Level 1: every card of the journey.
    await openApp(page, appPath(server, 1), 1);
    await expectMarkers(page, elements, withDetail, 1);
    await expectGridMatchesServer(page, server);

    // Level 2: each stage.
    for (const stageId of draft.journey.stageIds) {
      await openApp(page, appPath(server, 2, { stageId }), 2);
      const inStage = elements.filter((element) => element.stageId === stageId);
      await expectMarkers(page, inStage, withDetail, 2);
      await expectGridMatchesServer(page, server);
    }

    // Level 3: each step with detail expanded, with Open detail saying what is there, and a step
    // without detail, which has neither the marker nor the button, beside one that has.
    expect(elementByTitle(draft, 'Check medicines at home').stageId).toBe(
      elementByTitle(draft, RECONCILE).stageId,
    );
    const expectations = [
      { title: SHARED_RECORD, button: 'Open detail: 1 page' },
      { title: RECONCILE, button: 'Open detail: a child journey' },
      { title: 'Check medicines at home', button: null },
    ];
    for (const { title, button } of expectations) {
      const target = elementByTitle(draft, title);
      await openApp(page, appPath(server, 3, { stageId: target.stageId, elementId: target.id }), 3);
      const inStage = elements.filter((element) => element.stageId === target.stageId);
      await expectMarkers(page, inStage, withDetail, 3);
      const expanded = (await detailMarkers(page)).find(
        (marker) => marker.id === cardDomId(target.id),
      );
      expect(expanded, `${title} is the expanded card`).toMatchObject({
        expanded: true,
        tag: button !== null,
      });
      const opens = currentLayer(page).getByRole('button', { name: /^Open detail/ });
      if (button === null) {
        await expect(opens).toHaveCount(0);
      } else {
        await expect(opens).toHaveAccessibleName(button);
      }
      await expectGridMatchesServer(page, server);
    }

    // The medicines journey has no step with detail: no marker at all.
    const medicinesId = seedJourneyId(server, 'medicines');
    const medicines = state.journeys[medicinesId]?.draft;
    if (medicines === undefined) {
      throw new Error('The server has no medicines journey.');
    }
    expect(idsWithDetail(state, medicines)).toStrictEqual([]);
    await openApp(page, appPath(server, 1, { journeyId: medicinesId }), 1);
    await expectMarkers(page, Object.values(medicines.elements), new Set(), 1);
    await expectGridMatchesServer(page, server);
  });
});
