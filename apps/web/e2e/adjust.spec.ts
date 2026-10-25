import type { Id } from '@journeymapper/model';
import type { Page } from '@playwright/test';

import {
  boxById,
  cardNamePattern,
  centreOf,
  elementByTitle,
  focusInfo,
  openApp,
  stageIdByName,
} from './app.js';
import {
  accountForm,
  ADJUST_BANNER_TEXT,
  BRANCH_FIXTURE,
  branchPath,
  cardsOnCanvas,
  FIXTURE_STAGE,
  getBranch,
  idsByMark,
  listBranches,
  myStepStagePath,
  NURSE_ACCOUNT,
  openMyStep,
  placeholderId,
  recordThroughMcp,
  SAVED_ACCOUNT_TEXT,
  versionOf,
  waitForStatus,
} from './branches.js';
import { expect, test } from './fixtures.js';
import { cardDomId } from './grid.js';
import { statusArea } from './review.js';

// Adjusting a branch by hand (docs/BRANCH-CONTRACT.md 6.6, 8): an account saved in My step and
// recorded through the real MCP server is a draft its author can change on the grid. A title
// changed in the side panel is appended to the branch's commands, never to the draft; undo takes
// it off again; Save privately makes the branch private. The draft and version 1 never change.

/** Clicks a card's centre, which selects it, and waits for the side panel to show it. */
async function selectCard(page: Page, elementId: Id, title: string): Promise<void> {
  const centre = centreOf(await boxById(page, cardDomId(elementId)));
  await page.mouse.click(Math.round(centre.x), Math.round(centre.y));
  await expect(
    page
      .getByRole('complementary', { name: 'Details' })
      .getByRole('heading', { name: `Element: ${title}` }),
  ).toBeVisible();
}

test('adjusting a draft by hand: a title changed in the side panel goes to the branch, undo takes it off, and Save privately makes it private', async ({
  page,
  server,
  mcp,
}) => {
  test.setTimeout(120_000);
  const start = await server.state();
  const version = versionOf(start.state, server.journeyId);
  const stageId = stageIdByName(version.snapshot, FIXTURE_STAGE);

  // An account saved in My step, waiting for Claude.
  await openMyStep(page, myStepStagePath(server.journeyId, stageId));
  const form = accountForm(page);
  await form.role.fill(BRANCH_FIXTURE.authorRole);
  await form.text.fill(NURSE_ACCOUNT);
  await form.save.click();
  await expect(page.getByText(SAVED_ACCOUNT_TEXT, { exact: true })).toBeVisible();
  const [pending] = (await listBranches(server, 'pending')).filter(
    (branch) => branch.authorRole === BRANCH_FIXTURE.authorRole,
  );
  if (pending === undefined) {
    throw new Error('The account was not saved.');
  }

  // Recorded through MCP: a draft of five changes.
  const recorded = await recordThroughMcp(await mcp.connect(), {
    branchId: pending.id,
    commands: BRANCH_FIXTURE.commands,
  });
  const draft = await waitForStatus(server, pending.id, 'draft');
  expect(draft.commands).toHaveLength(BRANCH_FIXTURE.commands.length);
  const before = await server.state();
  expect(before).toStrictEqual(start);

  // Adjust it on the grid: an editable canvas with the branch's own marks, and its banner.
  await openApp(page, branchPath(server, pending.id, '&mode=adjust'), 1);
  await expect(page.getByText(ADJUST_BANNER_TEXT, { exact: true })).toBeVisible();
  await expect(page.locator('.jm-canvas')).not.toHaveAttribute('data-readonly');
  expect(new URL(page.url()).searchParams.get('mode')).toBe('adjust');
  const lastCheck = placeholderId(recorded, '$last-check');
  const callFamily = elementByTitle(version.snapshot, 'Call the family').id;
  const handOver = elementByTitle(version.snapshot, 'Hand over to home care').id;
  const marked = {
    added: [cardDomId(lastCheck)],
    changed: [cardDomId(callFamily), cardDomId(handOver)].toSorted(),
  };
  await expect.poll(async () => idsByMark(await cardsOnCanvas(page))).toStrictEqual(marked);

  // Change a step's title in the side panel: one more command on the branch, the draft untouched.
  const target = elementByTitle(version.snapshot, 'Start the home care visits');
  const newTitle = 'Start the home care visits on the first evening';
  await selectCard(page, target.id, target.title);
  const panel = page.getByRole('complementary', { name: 'Details' });
  await panel.getByLabel('Title', { exact: true }).fill(newTitle);
  await panel.getByRole('button', { name: 'Save changes' }).click();
  await expect
    .poll(async () => (await getBranch(server, pending.id)).commands.length, {
      message: 'the branch to gain the edit',
    })
    .toBe(draft.commands.length + 1);
  const adjusted = await getBranch(server, pending.id);
  expect(adjusted.status).toBe('draft');
  expect(adjusted.commands.slice(0, draft.commands.length)).toStrictEqual(draft.commands);
  expect(adjusted.commands.at(-1)).toMatchObject({
    type: 'updateElement',
    elementId: target.id,
    patch: { title: newTitle },
  });
  expect(await server.state(), 'the draft and version 1 are unchanged').toStrictEqual(before);
  // Its name, from what the card shows (since M8 the owner too), ends with the mark's words.
  const owner = target.ownerRole ?? '';
  expect(owner).not.toBe('');
  const card = page.locator(`[id="${cardDomId(target.id)}"]`);
  await expect(card).toHaveAttribute('data-mark', 'changed');
  await expect(card).toHaveAccessibleName(
    cardNamePattern([`Action: ${newTitle}`, owner, 'changed in this branch']),
  );

  // Undo, from the canvas: the edit comes off the branch, and the card is as it was.
  if (!(await focusInfo(page)).inCanvas) {
    await page.locator('.jm-canvas').focus();
  }
  await page.keyboard.press('Control+z');
  await expect
    .poll(async () => (await getBranch(server, pending.id)).commands, {
      message: 'undo to take the edit off the branch',
    })
    .toStrictEqual(draft.commands);
  await expect(card).not.toHaveAttribute('data-mark');
  await expect(card).toHaveAccessibleName(cardNamePattern([`Action: ${target.title}`, owner]));
  await expect.poll(async () => idsByMark(await cardsOnCanvas(page))).toStrictEqual(marked);
  expect(await server.state(), 'the draft and version 1 are unchanged').toStrictEqual(before);

  // Save privately, from the banner: the branch is private, and can no longer be saved again.
  const banner = page.getByRole('region', { name: ADJUST_BANNER_TEXT });
  await banner.getByRole('button', { name: 'Save privately', exact: true }).click();
  await expect(
    statusArea(page).getByText('Saved the branch privately.', { exact: true }),
  ).toBeVisible();
  const saved = await waitForStatus(server, pending.id, 'private');
  expect(saved.commands).toStrictEqual(draft.commands);
  await expect(banner.getByRole('button', { name: 'Save privately', exact: true })).toHaveCount(0);
  await expect(banner.getByRole('button', { name: 'Share', exact: true })).toBeVisible();
  expect(await server.state(), 'the draft and version 1 are unchanged').toStrictEqual(before);
});
