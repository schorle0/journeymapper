import type { Element, JourneySnapshot } from '@journeymapper/model';
import type { Page } from '@playwright/test';

import {
  appPath,
  boxById,
  cardName,
  centreOf,
  elementByTitle,
  openApp,
  stageIdByName,
} from './app.js';
import { accessibleName, cardsOnCanvas, expectNoViolations } from './branches.js';
import { auditOnServer, findingsAbout, findingsWords } from './context.js';
import { detailsPanel } from './depth.js';
import { expect, test } from './fixtures.js';
import { cardDomId } from './grid.js';
import {
  canvasToolbar,
  cardPicture,
  expectPictureShown,
  panelPicture,
  panelSection,
  phoneViewport,
  pictureSection,
  sceneForm,
} from './visual.js';

// Accessibility of M8 (docs/VISUAL-CONTRACT.md 5, 7 and 9): axe with the WCAG 2.0, 2.1 and 2.2 A
// and AA rules, none turned off, as the other axe tests run it, finds nothing on:
//
// - the grid at levels 1 to 3 with the demo's pictures shown, its feeling row, touchpoint chips,
//   lines and statuses;
// - a chosen touchpoint: its chips pressed, its steps outlined and its panel;
// - each of the toolbar's three menus, open;
// - the element panel's Picture, Feeling, Status and Touchpoints sections: a person's step with
//   its scene, the picture's menu, the scene form, the feeling with a problem, a planned status,
//   the form that adds a touchpoint, and a step with no picture yet;
// - the journey panel's touchpoint registry and cast, with a look under Advanced;
// - the phone view at 390 and 320 px: the stage, a step's sheet, the menu and a panel's sheet.
//
// And every card's name, as Chromium computes it, is its parts joined by a comma and a space and
// nothing else (M8-20b): on the grid at levels 1 to 3 and on the phone.
//
// Each view is checked once it has settled and its pictures have loaded.

/** A person's step with a scene and a feeling (Worried, -1), in Manage change. */
const HARDER = 'Say when things get harder';

/** A frontstage step at risk, with a touchpoint, in Manage change. */
const SAME_DAY = 'Visit the same day';

/** Waits until every card in the current layer whose step has a picture shows it. */
async function expectCardPictures(page: Page, draft: JourneySnapshot): Promise<number> {
  const ids = await page
    .locator('.jm-canvas__layer--current [data-entity="element"]')
    .evaluateAll((cards) => cards.map((card) => card.id));
  const pictured = Object.values(draft.elements).filter(
    (element) => element.picture !== undefined && ids.includes(cardDomId(element.id)),
  );
  for (const element of pictured) {
    await expectPictureShown(cardPicture(page, element.id));
  }
  return pictured.length;
}

/** Selects a step's card at level 1 with a click, and waits for the side panel to show it. */
async function selectStep(page: Page, element: Element): Promise<void> {
  const centre = centreOf(await boxById(page, cardDomId(element.id)));
  await page.mouse.click(Math.round(centre.x), Math.round(centre.y));
  await expect(
    detailsPanel(page).getByRole('heading', { name: `Element: ${element.title}` }),
  ).toBeVisible();
}

test.describe('Accessibility of the redesigned grid', () => {
  test('level 1 with the demo’s pictures, feelings, touchpoint chips, lines and statuses', async ({
    page,
    server,
  }) => {
    const draft = await server.draft();
    await openApp(page, appPath(server, 1), 1);
    expect(await expectCardPictures(page, draft)).toBe(8);
    await expect(page.getByRole('toolbar', { name: 'Feeling', exact: true })).toBeVisible();
    await expect(page.getByRole('toolbar', { name: 'Touchpoints', exact: true })).toBeVisible();
    await expect(page.locator('.jm-card--status-atRisk')).toHaveCount(1);
    await expect(page.locator('.jm-card--status-planned')).toHaveCount(1);
    await expectNoViolations(page, 'level 1 with the demo’s pictures');
  });

  test('level 2, a stage with pictures, feelings, a status at risk and touchpoints', async ({
    page,
    server,
  }) => {
    const draft = await server.draft();
    await openApp(page, appPath(server, 2, { stageId: stageIdByName(draft, 'Manage change') }), 2);
    expect(await expectCardPictures(page, draft)).toBe(2);
    await expect(page.locator('.jm-card--status-atRisk')).toHaveCount(1);
    await expectNoViolations(page, 'level 2 with pictures');
  });

  test('level 3, a person’s step expanded with its picture, feeling, status and touchpoints', async ({
    page,
    server,
  }) => {
    const draft = await server.draft();
    const step = elementByTitle(draft, HARDER);
    await openApp(page, appPath(server, 3, { stageId: step.stageId, elementId: step.id }), 3);
    await expect(page.locator(`[id="${cardDomId(step.id)}"]`)).toHaveClass(/jm-card--expanded/);
    await expectCardPictures(page, draft);
    await expectPictureShown(panelPicture(page));
    await expectNoViolations(page, 'level 3 with a person’s step expanded');
  });

  test('a chosen touchpoint: its chips pressed, its steps outlined and its panel', async ({
    page,
    server,
  }) => {
    await openApp(page, appPath(server, 1), 1);
    const row = page.getByRole('toolbar', { name: 'Touchpoints', exact: true });
    const chip = row.getByRole('button', { name: /^Shared care record/ }).first();
    await chip.click();
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await expect(
      detailsPanel(page).getByRole('heading', { name: 'Touchpoint: Shared care record' }),
    ).toBeVisible();
    await expect(page.locator('.jm-canvas__layer--current .jm-card--uses-touchpoint')).toHaveCount(
      4,
    );
    await expectNoViolations(page, 'a chosen touchpoint');
  });

  test('each of the toolbar’s menus, open', async ({ page, server }) => {
    await openApp(page, appPath(server, 1), 1);
    const toolbar = canvasToolbar(page);
    for (const name of [/^Add$/, /^Zoom level: /, /^Show: /]) {
      const button = toolbar.getByRole('button', { name });
      await button.click();
      await expect(button).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByRole('menu')).toBeVisible();
      await expectNoViolations(page, `the toolbar's ${String(name)} menu`);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);
      await expect(button).toBeFocused();
    }
  });
});

test.describe('Card names in Chromium', () => {
  test('every card’s name is its parts joined by commas alone, at levels 1 to 3', async ({
    page,
    server,
  }) => {
    const draft = await server.draft();
    const sameDay = elementByTitle(draft, SAME_DAY);
    const firstCall = elementByTitle(draft, 'Take the first call');
    const views = [
      appPath(server, 1),
      appPath(server, 2, { stageId: sameDay.stageId }),
      appPath(server, 3, { stageId: sameDay.stageId, elementId: sameDay.id }),
    ];
    for (const [index, path] of views.entries()) {
      const level = index + 1;
      await openApp(page, path, level as 1 | 2 | 3);
      const cards = await cardsOnCanvas(page);
      expect(cards.length).toBeGreaterThan(0);
      for (const card of cards) {
        expect(card.name, `${card.id} at level ${level}`).not.toMatch(/ ,|\s{2}|^\s|\s$/);
        expect(card.name, `${card.id} at level ${level}`).toMatch(/^[A-Z][\w ]*: /);
      }
    }

    // Exactly, at level 1: the type and title, the owner, the status and the audit's findings.
    await openApp(page, appPath(server, 1), 1);
    const findings = findingsAbout(await auditOnServer(server), sameDay.id);
    expect(findings).toBeGreaterThan(0);
    const card = (id: string) => page.locator(`.jm-canvas__layer--current [id="jm-element-${id}"]`);
    await expect(card(sameDay.id)).toHaveAccessibleName(
      cardName([
        `Action: ${SAME_DAY}`,
        sameDay.ownerRole ?? '',
        'At risk',
        ...findingsWords(findings),
      ]),
    );
    await expect(card(firstCall.id)).toHaveAccessibleName(
      cardName([`Touchpoint: ${firstCall.title}`, firstCall.ownerRole ?? '']),
    );
  });
});

test.describe('Card names in Chromium, on a phone', () => {
  test.use(phoneViewport(390, 844));

  test('every card’s name on the phone is its parts joined by commas alone', async ({
    page,
    server,
  }) => {
    const draft = await server.draft();
    const sameDay = elementByTitle(draft, SAME_DAY);
    const ask = elementByTitle(draft, 'Ask for help');
    for (const stageId of draft.journey.stageIds) {
      await page.goto(appPath(server, 2, { stageId }));
      const buttons = page.locator('.jm-phone-card__open');
      await expect(buttons.first()).toBeVisible();
      const count = await buttons.count();
      for (let index = 0; index < count; index += 1) {
        expect(await accessibleName(buttons.nth(index))).not.toMatch(/ ,|\s{2}|^\s|\s$/);
      }
    }
    const findings = findingsAbout(await auditOnServer(server), sameDay.id);
    await page.goto(appPath(server, 2, { stageId: sameDay.stageId }));
    await expect(page.locator(`[id="jm-phone-step-${sameDay.id}"]`)).toHaveAccessibleName(
      cardName([
        `Action: ${SAME_DAY}`,
        sameDay.ownerRole ?? '',
        'At risk',
        ...findingsWords(findings),
      ]),
    );
    await page.goto(appPath(server, 2, { stageId: ask.stageId }));
    await expect(page.locator(`[id="jm-phone-step-${ask.id}"]`)).toHaveAccessibleName(
      cardName([`Action: ${ask.title}`, ask.feeling?.word ?? '']),
    );
  });
});

test.describe('Accessibility of the panel’s new sections', () => {
  test('a person’s step: its scene, the picture’s menu, the scene form, a feeling with a problem, a planned status and the touchpoint form', async ({
    page,
    server,
  }) => {
    test.setTimeout(90_000);
    const draft = await server.draft();
    const step = elementByTitle(draft, HARDER);
    await openApp(page, appPath(server, 1), 1);
    await selectStep(page, step);
    await expectPictureShown(panelPicture(page));
    for (const name of ['Picture', 'Feeling', 'Status', 'Touchpoints'] as const) {
      await expect(panelSection(page, name)).toBeVisible();
    }
    await expectNoViolations(page, 'the element panel of a person’s step');

    // The picture's `···` menu.
    const more = pictureSection(page).getByRole('button', { name: 'More for the picture' });
    await more.click();
    await expect(page.getByRole('menuitem', { name: 'Edit the description' })).toBeFocused();
    await expect(page.getByRole('menuitem', { name: 'Remove the picture' })).toBeVisible();
    await expectNoViolations(page, 'the picture’s menu');
    await page.keyboard.press('Escape');
    await expect(more).toBeFocused();

    // The scene form, checked by the kit as it is written.
    await pictureSection(page).getByRole('button', { name: 'Edit the scene', exact: true }).click();
    const scene = sceneForm(page, 'Edit the scene');
    await expect(scene.canDraw).toBeVisible();
    await expectNoViolations(page, 'the scene form');
    await scene.form.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(scene.form).toHaveCount(0);

    // The feeling without its word: the problem in words, nothing sent.
    const feeling = panelSection(page, 'Feeling');
    await feeling.getByRole('textbox', { name: 'Word', exact: true }).fill('');
    await feeling.getByRole('button', { name: 'Save feeling', exact: true }).click();
    await expect(feeling.getByRole('textbox', { name: 'Word', exact: true })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await expectNoViolations(page, 'the feeling with a problem');

    // A planned status, with its date field.
    const status = panelSection(page, 'Status');
    await status.getByRole('combobox', { name: 'Status', exact: true }).selectOption({
      label: 'Planned',
    });
    await expect(status.getByRole('textbox', { name: 'Planned for', exact: true })).toBeVisible();
    await expectNoViolations(page, 'a planned status');

    // The form that adds a touchpoint, for a new one.
    const touchpoints = panelSection(page, 'Touchpoints');
    await touchpoints.getByRole('button', { name: 'Add a touchpoint', exact: true }).click();
    const add = touchpoints.getByRole('form', { name: 'Add a touchpoint', exact: true });
    await add.getByRole('combobox', { name: 'Touchpoint', exact: true }).selectOption({
      label: 'A new touchpoint',
    });
    await expect(add.getByRole('textbox', { name: 'Name', exact: true })).toBeVisible();
    await expectNoViolations(page, 'the form that adds a touchpoint');
  });

  test('a step at risk without a picture, and the journey panel’s registry and cast', async ({
    page,
    server,
  }) => {
    const draft = await server.draft();
    await openApp(page, appPath(server, 1), 1);

    // A frontstage step at risk with a touchpoint, and no picture yet.
    await selectStep(page, elementByTitle(draft, SAME_DAY));
    await expect(pictureSection(page).getByText('No picture', { exact: true })).toBeVisible();
    await expect(
      pictureSection(page).getByRole('button', { name: 'Describe a scene', exact: true }),
    ).toBeVisible();
    await expect(panelSection(page, 'Feeling')).toHaveCount(0);
    await expectNoViolations(page, 'a step at risk without a picture');

    // The journey panel, with nothing selected: its touchpoints and its cast, a look open.
    await openApp(page, appPath(server, 1), 1);
    const journey = detailsPanel(page);
    await expect(journey.getByRole('list', { name: "The journey's touchpoints" })).toBeVisible();
    const cast = journey.getByRole('list', { name: "The journey's cast" });
    await expect(cast.getByRole('listitem')).toHaveCount(5);
    await cast.getByText('Advanced', { exact: true }).first().click();
    await expectNoViolations(page, 'the journey panel’s registry and cast');
  });
});

for (const { width, height } of [
  { width: 390, height: 844 },
  { width: 320, height: 640 },
]) {
  test.describe(`Accessibility of the phone view at ${width} px`, () => {
    test.use(phoneViewport(width, height));

    test('the stage, a step’s sheet, the menu and a panel’s sheet', async ({ page, server }) => {
      const draft = await server.draft();
      const step = elementByTitle(draft, HARDER);
      await page.goto(appPath(server, 2, { stageId: step.stageId }));
      const stage = page.getByRole('tabpanel');
      await expect(stage.getByRole('heading', { level: 2 })).toHaveText('Manage change');
      for (const element of Object.values(draft.elements).filter(
        (candidate) => candidate.stageId === step.stageId && candidate.picture !== undefined,
      )) {
        const card = page
          .locator('.jm-phone-card')
          .filter({ has: page.locator(`[id="jm-phone-step-${element.id}"]`) });
        await expectPictureShown(card.locator('.jm-picture'));
      }
      await expectNoViolations(page, `the phone's stage at ${width} px`);

      await page.locator(`[id="jm-phone-step-${step.id}"]`).click();
      const sheet = page.getByRole('dialog', { name: step.title, exact: true });
      await expect(sheet.getByText('Edit on a larger screen.', { exact: true })).toBeVisible();
      await expectPictureShown(sheet.locator('.jm-picture'));
      await expectNoViolations(page, `a step's sheet at ${width} px`);
      await sheet.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(sheet).toHaveCount(0);

      const menuButton = page.getByRole('button', { name: 'Menu', exact: true });
      await menuButton.click();
      const menu = page.getByRole('group', { name: 'Panels, export and pages' });
      await expect(menu).toBeVisible();
      await expectNoViolations(page, `the phone's menu at ${width} px`);

      await menu.getByRole('button', { name: /^Audit/ }).click();
      const audit = page.getByRole('dialog', { name: 'Audit', exact: true });
      await expect(audit).toBeVisible();
      await expectNoViolations(page, `the Audit panel's sheet at ${width} px`);
    });
  });
}
