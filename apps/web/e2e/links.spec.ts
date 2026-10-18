import type { Page } from '@playwright/test';

import {
  appPath,
  boxById,
  centreOf,
  elementByTitle,
  openApp,
  urlView,
  waitForSettled,
} from './app.js';
import { expect, test } from './fixtures.js';
import type { TestServer } from './fixtures.js';
import { cardDomId } from './grid.js';

// Links (contract 7.5): the URL holds the level and the focus, so reloading at a level 3 URL, or
// opening one, brings back the same level, journey, stage and element.

/** Expects the app to show level 3 of the element: the URL, the layer, the card and the crumbs. */
async function expectElementLevel(
  page: Page,
  server: TestServer,
  focus: { stageId: string; elementId: string; stageName: string; title: string },
): Promise<void> {
  await waitForSettled(page, 3);
  expect(urlView(page)).toEqual({
    level: 3,
    serviceId: server.serviceId,
    journeyId: server.journeyId,
    stageId: focus.stageId,
    elementId: focus.elementId,
  });
  await expect(page.locator(`[id="${cardDomId(focus.elementId)}"]`)).toHaveClass(
    /jm-card--expanded/,
  );
  const crumbs = page.getByRole('navigation', { name: 'Zoom levels' }).getByRole('listitem');
  await expect(crumbs).toHaveText([
    'Frailty pathway (demo)',
    'Frailty pathway, end to end (demo)',
    focus.stageName,
    focus.title,
  ]);
  await expect(page.locator('[aria-current="page"]')).toHaveText(focus.title);
}

test.describe('Links', () => {
  test('reloading at level 3 brings back the same level and focus', async ({ page, server }) => {
    await openApp(page, appPath(server, 1), 1);
    const draft = await server.draft();
    const element = elementByTitle(draft, 'Visit at home each week');
    const stageName = draft.stages[element.stageId]?.name ?? '';
    const focus = {
      stageId: element.stageId,
      elementId: element.id,
      stageName,
      title: element.title,
    };

    // Into level 3 the way a person would: select the card, then Enter.
    const centre = centreOf(await boxById(page, cardDomId(element.id)));
    await page.mouse.click(Math.round(centre.x), Math.round(centre.y));
    await page.keyboard.press('Enter');
    await expectElementLevel(page, server, focus);
    const url = page.url();

    await page.reload();
    await expect(page.locator('.jm-live--open')).toBeVisible();
    await expectElementLevel(page, server, focus);
    expect(page.url()).toBe(url);
  });

  test('opening a level 3 link shows that element', async ({ page, server }) => {
    const draft = await server.draft();
    const element = elementByTitle(draft, 'Decide if they are ready to go home');
    const stageName = draft.stages[element.stageId]?.name ?? '';
    await openApp(page, appPath(server, 3, { stageId: element.stageId, elementId: element.id }), 3);
    await expectElementLevel(page, server, {
      stageId: element.stageId,
      elementId: element.id,
      stageName,
      title: element.title,
    });
  });
});
