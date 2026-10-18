import type { Id, JourneySnapshot } from '@journeymapper/model';
import type { Page } from '@playwright/test';

import {
  appPath,
  boxById,
  centreOf,
  elementByTitle,
  focusInfo,
  laneIdByName,
  openApp,
  stageIdByName,
} from './app.js';
import { expect, test } from './fixtures.js';
import type { TestServer } from './fixtures.js';
import { cardDomId, cellPoint, dragWithMouse, expectGridMatchesServer, planDrop } from './grid.js';

// The M1 gate "Undo restores the exact previous state", end to end (contract 11): edits made in
// the UI (a drag, an add with N, a title edited in the side panel, a delete confirmed in the
// dialog), each undone with Ctrl + Z from the canvas, after which the journey's draft from
// /api/state deep-equals the draft from before the edit. Redo then gives the edited draft back.

/** Clicks a card's centre, which selects it and moves focus to it. */
async function clickCard(page: Page, elementId: Id): Promise<void> {
  const centre = centreOf(await boxById(page, cardDomId(elementId)));
  await page.mouse.click(Math.round(centre.x), Math.round(centre.y));
  await expect.poll(async () => (await focusInfo(page)).id).toBe(cardDomId(elementId));
}

/** Makes sure focus is in the canvas, not a text field, so Ctrl + Z is the app's undo. */
async function focusCanvas(page: Page): Promise<void> {
  if (!(await focusInfo(page)).inCanvas) {
    await page.locator('.jm-canvas').focus();
  }
  expect((await focusInfo(page)).inCanvas).toBe(true);
}

/**
 * Undoes with Ctrl + Z and checks the draft is exactly `before`; redoes with Ctrl + Shift + Z and
 * checks it is exactly `edited` again; then undoes once more, so the next edit starts from
 * `before`. Each key press must write one log entry.
 */
async function undoRedoAndCheck(
  page: Page,
  server: TestServer,
  before: JourneySnapshot,
  edited: JourneySnapshot,
  label: string,
): Promise<void> {
  for (const [keys, expected, what] of [
    ['Control+z', before, 'undo restores the draft before the edit'],
    ['Control+Shift+z', edited, 'redo gives the edited draft back'],
    ['Control+z', before, 'undo again'],
  ] as const) {
    const seq = await server.seq();
    await focusCanvas(page);
    await page.keyboard.press(keys);
    await server.waitForSeq(seq + 1);
    expect(await server.draft(), `${label}: ${what}`).toStrictEqual(expected);
    await expectGridMatchesServer(page, server);
  }
}

test.describe('Undo restores the exact previous state', () => {
  test('a drag, an add, a title edit and a delete, each undone and redone', async ({
    page,
    server,
  }) => {
    test.setTimeout(120_000);
    await openApp(page, appPath(server, 1), 1);
    const seed = await server.draft();
    const stay = stageIdByName(seed, 'Stay well');
    const support = laneIdByName(seed, 'Support');

    // A drag to another cell.
    {
      const check = await expectGridMatchesServer(page, server);
      const element = elementByTitle(check.draft, 'Keep up daily routines');
      const plan = planDrop(check, element.id, cellPoint(check.layout, stay, support, 'middle'));
      expect(plan.moves).toBe(true);
      await dragWithMouse(page, plan.from, plan.to);
      await server.waitForSeq(check.seq + 1);
      const edited = await server.draft();
      expect(edited.elements[element.id]?.laneId).toBe(support);
      await undoRedoAndCheck(page, server, check.draft, edited, 'drag');
    }

    // An element added with N after a selected card.
    {
      const before = await server.draft();
      const anchor = elementByTitle(before, 'Make a friendly check-in call');
      await clickCard(page, anchor.id);
      await page.keyboard.press('n');
      const input = page.getByLabel('New element title');
      await expect(input).toBeFocused();
      const seq = await server.seq();
      await input.fill('Added for the undo test');
      await input.press('Enter');
      await server.waitForSeq(seq + 1);
      const edited = await server.draft();
      const added = elementByTitle(edited, 'Added for the undo test');
      expect(added).toMatchObject({ stageId: anchor.stageId, laneId: anchor.laneId, slot: 1 });
      await expect(page.locator(`[id="${cardDomId(added.id)}"]`)).toBeFocused();
      await undoRedoAndCheck(page, server, before, edited, 'add');
    }

    // A title edited in the side panel.
    {
      const before = await server.draft();
      const element = elementByTitle(before, 'Review who is at risk');
      await clickCard(page, element.id);
      const panel = page.getByRole('complementary', { name: 'Details' });
      await expect(panel.getByRole('heading', { name: `Element: ${element.title}` })).toBeVisible();
      const seq = await server.seq();
      await panel.getByLabel('Title', { exact: true }).fill('Review who is most at risk');
      await panel.getByRole('button', { name: 'Save changes' }).click();
      await server.waitForSeq(seq + 1);
      const edited = await server.draft();
      expect(edited.elements[element.id]?.title).toBe('Review who is most at risk');
      await undoRedoAndCheck(page, server, before, edited, 'title edit');
    }

    // A delete confirmed in the dialog.
    {
      const before = await server.draft();
      const element = elementByTitle(before, 'Decide how urgent it is');
      await clickCard(page, element.id);
      await page.keyboard.press('Delete');
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      const seq = await server.seq();
      await dialog.getByRole('button', { name: 'Delete element' }).click();
      await server.waitForSeq(seq + 1);
      await expect(dialog).toBeHidden();
      const edited = await server.draft();
      expect(edited.elements[element.id]).toBeUndefined();
      await undoRedoAndCheck(page, server, before, edited, 'delete');
    }

    // After every undo the draft is the seed's again.
    expect(await server.draft()).toStrictEqual(seed);
  });
});
