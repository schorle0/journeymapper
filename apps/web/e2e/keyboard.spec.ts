import type { Id } from '@journeymapper/model';
import type { Page } from '@playwright/test';

import {
  appPath,
  elementByTitle,
  focusInfo,
  openApp,
  stageIdByName,
  tabIntoCanvas,
  urlView,
  waitForSettled,
} from './app.js';
import { expect, test } from './fixtures.js';
import type { TestServer } from './fixtures.js';
import { cardDomId, expectedAltMove, expectGridMatchesServer, placeOf } from './grid.js';

// One keyboard-only run through grid editing (contract 8.1, 11, B25): after the page has loaded,
// no mouse at all. Tab into the canvas, arrows to a card, N to add one, Enter to zoom to level 3,
// Enter to edit in the side panel, save, Esc back out, Alt + arrows to move the card, Delete and
// confirm, Ctrl + Z. The state is checked after every step.

/** Presses a key and waits for the server's log to grow by one entry. */
async function pressAndWrite(page: Page, server: TestServer, key: string): Promise<number> {
  const seq = await server.seq();
  await page.keyboard.press(key);
  await server.waitForSeq(seq + 1);
  return seq + 1;
}

/** Expects focus on an element's card in the canvas. */
async function expectFocusOnCard(page: Page, elementId: Id): Promise<void> {
  await expect.poll(async () => (await focusInfo(page)).id).toBe(cardDomId(elementId));
}

test('a keyboard-only run through grid editing', async ({ page, server }) => {
  test.setTimeout(120_000);
  await openApp(page, appPath(server, 1), 1);
  const seed = await server.draft();
  const first = elementByTitle(seed, 'Keep up daily routines');
  const stayWell = stageIdByName(seed, 'Stay well');
  const accessCare = stageIdByName(seed, 'Access care');
  const panel = page.getByRole('complementary', { name: 'Details' });

  // Tab into the canvas: the tab stop is the first stage header.
  await tabIntoCanvas(page);
  expect((await focusInfo(page)).id).toBe(`jm-stage-${stayWell}`);

  // Arrows: the first selects that header (nothing was selected), the second the card below it.
  await page.keyboard.press('ArrowDown');
  await expect(panel.getByRole('heading', { name: 'Stage: Stay well' })).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expectFocusOnCard(page, first.id);
  await expect(panel.getByRole('heading', { name: `Element: ${first.title}` })).toBeVisible();

  // N, a title and Enter: a new element after the selected one, then selected itself.
  await page.keyboard.press('n');
  expect((await focusInfo(page)).label).toBe('New element title');
  await page.keyboard.type('Added from the keyboard');
  await pressAndWrite(page, server, 'Enter');
  const added = elementByTitle(await server.draft(), 'Added from the keyboard');
  expect(placeOf(await server.draft(), added.id)).toEqual({
    stageId: first.stageId,
    laneId: first.laneId,
    slot: first.slot + 1,
  });
  await expectFocusOnCard(page, added.id);
  await expectGridMatchesServer(page, server);

  // Enter: straight to level 3 of the new element.
  await page.keyboard.press('Enter');
  await waitForSettled(page, 3);
  expect(urlView(page)).toMatchObject({ level: 3, stageId: stayWell, elementId: added.id });
  await expectFocusOnCard(page, added.id);

  // Enter again: edit. Focus lands in the side panel's title field, its text selected.
  await page.keyboard.press('Enter');
  await expect.poll(async () => focusInfo(page)).toMatchObject({ inPanel: true, label: 'Title' });
  await page.keyboard.type('Added and renamed from the keyboard');
  await pressAndWrite(page, server, 'Enter');
  expect((await server.draft()).elements[added.id]?.title).toBe(
    'Added and renamed from the keyboard',
  );
  await expect(panel.getByRole('heading', { name: 'Element: Added and renamed' })).toBeVisible();

  // Back into the canvas with Shift + Tab, then Esc out: to level 2, then level 1.
  for (let presses = 0; !(await focusInfo(page)).inCanvas; presses += 1) {
    expect(presses, 'Shift + Tab reaches the canvas').toBeLessThan(10);
    await page.keyboard.press('Shift+Tab');
  }
  await page.keyboard.press('Escape');
  await waitForSettled(page, 2);
  expect(urlView(page)).toMatchObject({ level: 2, stageId: stayWell, elementId: null });
  await expectFocusOnCard(page, added.id);
  await page.keyboard.press('Escape');
  await waitForSettled(page, 1);
  expect(urlView(page)).toMatchObject({ level: 1, stageId: null });
  await expectFocusOnCard(page, added.id);
  await expectGridMatchesServer(page, server);

  // Alt + arrows: right into the next stage, then down a lane.
  for (const [key, direction] of [
    ['Alt+ArrowRight', 'right'],
    ['Alt+ArrowDown', 'down'],
  ] as const) {
    const before = await server.draft();
    const expected = expectedAltMove(before, added.id, direction);
    expect(expected).not.toBeNull();
    await pressAndWrite(page, server, key);
    expect(placeOf(await server.draft(), added.id)).toEqual(expected);
    await expectFocusOnCard(page, added.id);
    await expectGridMatchesServer(page, server);
  }
  expect((await server.draft()).elements[added.id]?.stageId).toBe(accessCare);

  // Delete: the dialog opens on Cancel; Tab to the delete button and Enter confirms.
  const beforeDelete = await server.draft();
  await page.keyboard.press('Delete');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Delete element' })).toBeFocused();
  await pressAndWrite(page, server, 'Enter');
  await expect(dialog).toBeHidden();
  expect((await server.draft()).elements[added.id]).toBeUndefined();
  // Focus moves back to the canvas once React has settled the reconciled selection.
  await expect.poll(async () => (await focusInfo(page)).inCanvas).toBe(true);
  await expectGridMatchesServer(page, server);

  // Ctrl + Z: the element is back, exactly as it was.
  await pressAndWrite(page, server, 'Control+z');
  expect(await server.draft()).toStrictEqual(beforeDelete);
  await expectGridMatchesServer(page, server);
});
