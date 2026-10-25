import type { Element } from '@journeymapper/model';
import type { Locator, Page } from '@playwright/test';

import { appPath, elementByTitle } from './app.js';
import { expect, test } from './fixtures.js';
import type { TestServer } from './fixtures.js';
import {
  expectPictureShown,
  measure,
  phoneViewport,
  sidewaysScroll,
  smallTargets,
} from './visual.js';

// The blueprint on a phone, end to end (docs/VISUAL-CONTRACT.md 7 and 9, D44, B103), at 320 by
// 640 px, the smallest window the design system supports, and at 390 by 844 px, the mock-up's
// phone. For every stage, a step's sheet, the menu and each panel's sheet:
//
// - nothing scrolls sideways: not the page, and not the stage, its lanes, a sheet or the menu
//   (the stage tabs scroll inside their own strip, which is the one thing meant to);
// - every control a person can press is at least 44 by 44 px;
// - a step's sheet is its panel, read-only, with the line `Edit on a larger screen.`, and its
//   place is level 3 of the step in the URL.
//
// The grid isn't drawn below 768 px: the phone view replaces it (VISUAL-CONTRACT 7).

/** The phone's sizes the contract names (VISUAL-CONTRACT 9). */
const PHONES = [
  { width: 320, height: 640 },
  { width: 390, height: 844 },
] as const;

/** The parts of the phone view that must never be wider than their box. */
const STAGE_PARTS = [
  '.jm-phone',
  '.jm-phone__page',
  '.jm-phone-bar',
  '.jm-phone__main',
  '.jm-phone__stage',
  '.jm-phone-rows',
  '.jm-phone-lane',
  '.jm-phone-card',
];

/** The menu's four panels, as its buttons start their names. */
const PANELS = ['Suggestions', 'Branches', 'Decisions', 'Audit'] as const;

/** Opens the app on a phone and waits until the stage shows. */
async function openPhone(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.locator('.jm-phone')).toBeVisible();
  await expect(page.getByRole('tabpanel')).toBeVisible();
  // The grid isn't drawn at all on a phone.
  await expect(page.locator('.jm-canvas')).toHaveCount(0);
}

/** Expects nothing to scroll sideways and every target to be 44 px, in `within` and the page. */
async function expectFits(page: Page, what: string, parts: readonly string[], within: string) {
  expect(await sidewaysScroll(page, parts), `${what}: nothing scrolls sideways`).toEqual([]);
  expect(await smallTargets(page, within), `${what}: every target is 44 px`).toEqual([]);
}

/** A step's card button on the phone, by its id. */
function stepCard(page: Page, element: Element): Locator {
  return page.locator(`[id="jm-phone-step-${element.id}"]`);
}

/** The phone's tab for a stage, by its name. */
function stageTab(page: Page, name: string): Locator {
  return page.getByRole('tablist', { name: 'Stages' }).getByRole('tab', { name, exact: true });
}

/** Opens a step's sheet from its card and checks it, then closes it with its Close button. */
async function checkStepSheet(
  page: Page,
  server: TestServer,
  step: Element,
  stageName: string,
): Promise<void> {
  await stageTab(page, stageName).click();
  await expect(stageTab(page, stageName)).toHaveAttribute('aria-selected', 'true');
  await stepCard(page, step).click();
  const sheet = page.getByRole('dialog', { name: step.title, exact: true });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('heading', { name: `Element: ${step.title}` })).toBeFocused();
  // Its place is level 3 of the step (B103).
  const search = new URL(page.url()).searchParams;
  expect(search.get('level')).toBe('3');
  expect(search.get('element')).toBe(step.id);
  expect(search.get('journey')).toBe(server.journeyId);

  // Read-only, and it says where to edit.
  await expect(sheet.getByText('Edit on a larger screen.', { exact: true })).toBeVisible();
  await expect(sheet.locator('form')).toHaveCount(0);
  for (const role of ['textbox', 'combobox', 'radio', 'checkbox'] as const) {
    await expect(sheet.getByRole(role), `no ${role} in the sheet`).toHaveCount(0);
  }
  await expect(sheet.getByRole('button')).toHaveText(['Close']);

  await expectFits(
    page,
    `the sheet of "${step.title}"`,
    ['.jm-step-sheet', '.jm-step-sheet__dialog', '.jm-step-sheet__body'],
    '.jm-step-sheet__dialog',
  );
  await sheet.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(stepCard(page, step)).toBeFocused();
  expect(new URL(page.url()).searchParams.get('level')).toBe('2');
}

for (const { width, height } of PHONES) {
  test.describe(`The blueprint on a phone at ${width} × ${height}`, () => {
    test.use(phoneViewport(width, height));

    test('every stage, a step sheet, the menu and each panel sheet fit without sideways scroll, with 44 px targets', async ({
      page,
      server,
    }) => {
      test.setTimeout(120_000);
      const draft = await server.draft();
      await openPhone(page, appPath(server, 1));

      // Every stage, one at a time from its tab.
      const stages = draft.journey.stageIds.map((id) => draft.stages[id]?.name ?? '');
      await expect(page.getByRole('tablist', { name: 'Stages' }).getByRole('tab')).toHaveText(
        stages,
      );
      for (const name of stages) {
        await stageTab(page, name).click();
        await expect(page.getByRole('tabpanel').getByRole('heading', { level: 2 })).toHaveText(
          name,
        );
        await expectFits(page, `the stage ${name}`, STAGE_PARTS, '.jm-phone');
      }

      // A person's step, with its picture and feeling, and a frontstage step at risk with a
      // touchpoint: each sheet is the step's panel, read-only.
      const person = elementByTitle(draft, 'Ask for help');
      await checkStepSheet(page, server, person, 'Access care');
      const atRisk = elementByTitle(draft, 'Visit the same day');
      await checkStepSheet(page, server, atRisk, 'Manage change');

      // The menu holds the panels, Export, My step and Board.
      const menuButton = page.getByRole('button', { name: 'Menu', exact: true });
      for (const panel of PANELS) {
        await menuButton.click();
        await expect(menuButton).toHaveAttribute('aria-expanded', 'true');
        const menu = page.getByRole('group', { name: 'Panels, export and pages' });
        await expect(menu).toBeVisible();
        await expectFits(page, 'the menu', ['.jm-phone-menu__panel'], '.jm-phone-menu__panel');
        await menu.getByRole('button', { name: new RegExp(`^${panel}`) }).click();
        const sheet = page.getByRole('dialog', { name: panel, exact: true });
        await expect(sheet).toBeVisible();
        await expect
          .poll(() => sheet.evaluate((node) => node.contains(document.activeElement)), {
            message: `focus moves into the ${panel} sheet`,
          })
          .toBe(true);
        await expectFits(
          page,
          `the ${panel} sheet`,
          ['.jm-panel-sheet', '.jm-panel-sheet__body'],
          '.jm-panel-sheet',
        );
        await sheet.getByRole('button', { name: 'Close', exact: true }).click();
        await expect(sheet).toHaveCount(0);
        await expect(menuButton).toBeFocused();
      }
      measure(`The phone at ${width} × ${height}: ${stages.length} stages, 2 sheets, 4 panels`);
    });

    test("a step's sheet shows its picture from the server's drawing; a reload keeps it open, and Back closes it", async ({
      page,
      server,
    }) => {
      const draft = await server.draft();
      const step = elementByTitle(draft, 'Ask for help');
      await openPhone(page, appPath(server, 2, { stageId: step.stageId }));
      await stepCard(page, step).click();
      const sheet = page.getByRole('dialog', { name: step.title, exact: true });
      await expect(sheet).toBeVisible();
      await expectPictureShown(sheet.locator('.jm-picture'));
      await expect(sheet.getByRole('region', { name: 'Feeling', exact: true })).toContainText(
        step.feeling?.word ?? 'a feeling',
      );

      // The URL keeps the sheet (B103): a reload opens it again, with its picture.
      await page.reload();
      await expect(sheet).toBeVisible();
      await expectPictureShown(sheet.locator('.jm-picture'));
      // Back closes it, to the step's stage.
      await page.goBack();
      await expect(sheet).toHaveCount(0);
      await expect(stepCard(page, step)).toBeVisible();
      expect(new URL(page.url()).searchParams.get('level')).toBe('2');
      expect(await sidewaysScroll(page, STAGE_PARTS)).toEqual([]);
    });
  });
}
