import type { Page } from '@playwright/test';

import { appPath, openApp, stageIdByName, waitForSettled } from './app.js';
import {
  accountForm,
  ADJUST_BANNER_TEXT,
  BRANCH_FIXTURE,
  branchesButton,
  branchesPanel,
  branchPath,
  expectNoViolations,
  FIXTURE_STAGE,
  journeyLink,
  myStepPreview,
  myStepStagePath,
  NURSE_ACCOUNT,
  openMyStep,
  overlayBannerText,
  PENDING_SEED_KEY,
  PHONE,
  recordThroughMcp,
  versionOf,
} from './branches.js';
import { expect, test } from './fixtures.js';
import type { McpClients, TestServer } from './fixtures.js';

// Accessibility of M3 (docs/BRANCH-CONTRACT.md 6.2 to 6.6, 8): axe with the WCAG 2.0, 2.1 and 2.2
// A and AA rules, none turned off, finds nothing on My step at 375 px wide (the journey list, the
// brief with the account form, and a branch's preview), on the Branches panel's two tabs, on the
// overlay, side by side and in adjust mode. Each view is checked once it has settled. Branches
// that need Claude are recorded through the real MCP server with the MCP package's fixture.

/** Records the fixture through MCP as a new draft about Return home, and returns its id. */
async function recordDraft(server: TestServer, mcp: McpClients): Promise<string> {
  const version = versionOf((await server.state()).state, server.journeyId);
  const recorded = await recordThroughMcp(await mcp.connect(), {
    journeyId: BRANCH_FIXTURE.journeyId,
    authorRole: BRANCH_FIXTURE.authorRole,
    account: { text: NURSE_ACCOUNT, stageId: stageIdByName(version.snapshot, FIXTURE_STAGE) },
    commands: BRANCH_FIXTURE.commands,
  });
  return recorded.branchId;
}

/** Waits until a canvas shows marks: the overlay's or the preview's are drawn. */
async function waitForMarks(page: Page, selector: string): Promise<void> {
  await expect(
    page.locator(`${selector} [data-entity="element"][data-mark]`).first(),
  ).toBeVisible();
}

test.describe('Accessibility of My step on a phone', () => {
  test.use(PHONE);

  test('the journey list', async ({ page, server }) => {
    await openMyStep(page);
    const version = versionOf((await server.state()).state, server.journeyId);
    await expect(journeyLink(page, version.snapshot.journey.name)).toBeVisible();
    await expectNoViolations(page, 'My step, the journey list, at 375 px');
  });

  test('the brief and the account form', async ({ page, server }) => {
    const version = versionOf((await server.state()).state, server.journeyId);
    const stageId = stageIdByName(version.snapshot, FIXTURE_STAGE);
    await openMyStep(page, myStepStagePath(server.journeyId, stageId));
    await expect(page.getByRole('region', { name: 'What happens here' })).toBeVisible();
    await expect(accountForm(page).save).toBeVisible();
    await expectNoViolations(page, 'My step, the brief and the form, at 375 px');
    // With the form's problems showing, too.
    await accountForm(page).save.click();
    await expect(accountForm(page).role).toHaveAttribute('aria-invalid', 'true');
    await expectNoViolations(page, 'My step, the form with its problems, at 375 px');
  });

  test('a branch’s preview, with its marks', async ({ page, server, mcp }) => {
    const branchId = await recordDraft(server, mcp);
    await openMyStep(page, `/my-step?branch=${branchId}`);
    await expect(myStepPreview(page)).toBeVisible();
    await waitForMarks(page, '.jm-mystep-preview');
    await expectNoViolations(page, 'My step, a branch preview, at 375 px');
  });
});

test.describe('Accessibility of branches on the grid', () => {
  test('the Branches panel, both tabs', async ({ page, server }) => {
    await openApp(page, appPath(server, 1), 1);
    await branchesButton(page).click();
    const panel = branchesPanel(page);
    await expect(panel.getByRole('tabpanel', { name: 'Branches' })).toBeVisible();
    await expectNoViolations(page, 'the Branches panel, the Branches tab');
    await panel.getByRole('tab', { name: 'Gaps' }).click();
    await expect(panel.getByRole('tabpanel', { name: 'Gaps' })).toBeVisible();
    await expectNoViolations(page, 'the Branches panel, the Gaps tab');
  });

  test('the overlay, with every kind of mark and a ghost', async ({ page, server }) => {
    const branchId = server.seed.branchIds['nurse'] ?? '';
    await openApp(page, branchPath(server, branchId), 1);
    await expect(
      page.getByText(overlayBannerText('Community nurse'), { exact: true }),
    ).toBeVisible();
    await waitForSettled(page, 1);
    await expect(page.locator('.jm-canvas [data-mark="ghost"]')).toHaveCount(1);
    await expectNoViolations(page, 'the overlay of the Community nurse’s branch');
  });

  test('side by side', async ({ page, server }) => {
    const branchId = server.seed.branchIds['nurse'] ?? '';
    await page.goto(branchPath(server, branchId, '&compare=side'));
    await expect(page.locator('.jm-live--open')).toBeVisible();
    await expect(
      page.getByRole('region', { name: "Blueprint canvas, Community nurse's branch" }),
    ).toBeVisible();
    await waitForMarks(page, '.jm-side-by-side__pane');
    await expect(page.locator('[id^="official-"][data-mark="removed"]').first()).toBeVisible();
    await expect(page.locator('[id^="branch-"][data-mark="added"]').first()).toBeVisible();
    await expectNoViolations(page, 'side by side');
  });

  test('adjust mode', async ({ page, server, mcp }) => {
    const branchId = server.seed.branchIds[PENDING_SEED_KEY] ?? '';
    await recordThroughMcp(await mcp.connect(), {
      branchId,
      commands: BRANCH_FIXTURE.commands,
    });
    await openApp(page, branchPath(server, branchId, '&mode=adjust'), 1);
    await expect(page.getByText(ADJUST_BANNER_TEXT, { exact: true })).toBeVisible();
    await waitForMarks(page, '.jm-canvas');
    await expectNoViolations(page, 'adjust mode');
  });
});
