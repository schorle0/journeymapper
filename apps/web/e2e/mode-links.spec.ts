import type { Id } from '@journeymapper/model';
import type { Page } from '@playwright/test';

import { waitForSettled } from './app.js';
import { overlayBannerText } from './branches.js';
import {
  compareBannerText,
  proposalBannerText,
  proposePharmacy,
  seedJourneyId,
} from './decisions.js';
import { expect, test } from './fixtures.js';
import type { TestServer } from './fixtures.js';
import { readMcpFixture, readSuggestCall } from './mcp.js';
import { suggestThroughMcp } from './review.js';

// Bare links to the grid's modes (MCP contract 8.5, BRANCH-CONTRACT 6.7, DECISION-CONTRACT 6.9):
// a link with only a mode's key, as Claude gives one after `suggest_changes` or `propose_change`,
// opens that mode at its journey's level 1 with its banner, and the URL gains the level keys
// before the mode's, rewriting the entry in place. A link opened while rendering could leave the
// grid at level 0 under the banner, a step pushed after it (M4-21), so each test also checks that
// nothing was pushed. Run with --repeat-each to look for the race.

/** Claude's suggestion from the community nurse's account, on the frailty pathway. */
const ACCOUNT = readSuggestCall('account-commands.json');
const ACCOUNT_TEXT = readMcpFixture('account-nurse.md');

/** Records each URL the page pushes as a history entry, from its first script on. */
async function recordPushes(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const pushed: string[] = [];
    Object.assign(window, { jmPushed: pushed });
    const push = history.pushState.bind(history);
    history.pushState = (data: unknown, unused: string, url?: string | URL | null) => {
      pushed.push(String(url));
      push(data, unused, url);
    };
  });
}

/**
 * Opens `link` and expects its mode at level 1 of `journeyId`, with `banner` above the grid, the
 * URL holding the level keys and then `keys`, and no history entry pushed.
 */
async function expectOpensAtJourney(
  page: Page,
  server: TestServer,
  link: string,
  mode: { journeyId: Id; banner: string; keys: string },
): Promise<void> {
  await recordPushes(page);
  await page.goto(link);
  await expect(page.locator('.jm-live--open')).toBeVisible();
  await expect(page.getByText(mode.banner, { exact: true })).toBeVisible();
  // The fade to level 1 outlasts the race, so a grid going back to level 0 never settles at 1.
  await waitForSettled(page, 1);
  expect(new URL(page.url()).search).toBe(
    `?level=1&service=${server.serviceId}&journey=${mode.journeyId}&${mode.keys}`,
  );
  const journeyName = (await server.draft(mode.journeyId)).journey.name;
  await expect(
    page.getByRole('navigation', { name: 'Zoom levels' }).locator('[aria-current="page"]'),
  ).toHaveText(journeyName);
  const pushed = await page.evaluate(() => (window as unknown as { jmPushed: string[] }).jmPushed);
  expect(pushed, 'opening a link rewrites the entry, and pushes none').toStrictEqual([]);
}

test.describe('Bare links to a mode', () => {
  test('a suggestion link from suggest_changes opens its review at its journey', async ({
    page,
    server,
    mcp,
  }) => {
    const filed = await suggestThroughMcp(await mcp.connect(), ACCOUNT, ACCOUNT_TEXT, (id) =>
      server.suggestion(id),
    );
    const link = filed.answer.structured?.reviewUrl;
    expect(link).toBe(`${server.url}/?suggestion=${filed.id}`);

    await expectOpensAtJourney(page, server, String(link), {
      journeyId: server.journeyId,
      banner: "Previewing Claude's suggestion. Nothing changes until you accept it.",
      keys: `suggestion=${filed.id}`,
    });
    await expect(page.getByRole('complementary', { name: 'Review suggestion' })).toBeVisible();
  });

  test('a branch link opens the overlay at its journey', async ({ page, server }) => {
    const branchId = server.seed.branchIds['gp'];
    if (branchId === undefined) throw new Error('The seed has no GP branch.');

    await expectOpensAtJourney(page, server, `/?branch=${branchId}`, {
      journeyId: server.journeyId,
      banner: overlayBannerText('GP'),
      keys: `branch=${branchId}`,
    });
  });

  test('a proposal link from propose_change opens proposal mode at its journey', async ({
    page,
    server,
    mcp,
  }) => {
    const { proposed } = await proposePharmacy(await mcp.connect(), server.journeyId);
    expect(proposed.reviewUrl).toBe(`${server.url}/?proposal=${proposed.proposalId}`);

    await expectOpensAtJourney(page, server, proposed.reviewUrl, {
      journeyId: server.journeyId,
      banner: proposalBannerText(2),
      keys: `proposal=${proposed.proposalId}`,
    });
    await expect(page.getByRole('complementary', { name: 'Proposal', exact: true })).toBeVisible();
  });

  test('a decision link opens a merge’s compare at its journey', async ({ page, server }) => {
    const decisionId = server.seed.flow.decisionId;

    await expectOpensAtJourney(page, server, `/?decision=${decisionId}`, {
      journeyId: seedJourneyId(server, 'medicines'),
      banner: compareBannerText(1, 2),
      keys: `decision=${decisionId}`,
    });
    await expect(page.getByRole('complementary', { name: 'Decision', exact: true })).toBeVisible();
  });
});
