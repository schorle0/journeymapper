import { LOCAL_USER } from '@journeymapper/model';

import { focusInfo, stageIdByName } from './app.js';
import {
  accountForm,
  ADJUST_BANNER_TEXT,
  BRANCH_FIXTURE,
  branchesButton,
  branchesPanel,
  FIXTURE_STAGE,
  journeyLink,
  listBranches,
  myStepPreview,
  openMyStep,
  PENDING_SEED_KEY,
  PHONE,
  recordThroughMcp,
  SAVED_ACCOUNT_TEXT,
  seedBranch,
  tabUntil,
  versionOf,
  waitForStatus,
} from './branches.js';
import { expect, test } from './fixtures.js';
import { statusArea } from './review.js';

// Keyboard-only runs for M3 (docs/BRANCH-CONTRACT.md 6.2, 6.3, 6.6, 8): once a page has loaded, no
// mouse at all.
//
// - My step, on a phone: Tab and Enter pick the journey and the stage, the account is typed into
//   the form, and Enter on Save my account saves it.
// - The grid: the seed's waiting account, recorded through the real MCP server, is saved
//   privately in its preview with the keyboard, then followed by keyboard through My step's
//   "Adjust on the grid" link. There the Branches panel is opened with the keyboard and lists the
//   branch as the person's own and private, and the branch is shared through the confirmation
//   dialog. (Choosing a branch in the panel shows it as an overlay, which has no Share
//   (BRANCH-CONTRACT 6.6), so the branch is shared from adjust mode, where the banner offers it.)

/** A short account, typed key by key. */
const TYPED_ACCOUNT =
  'The plan says the agency hears the same day. In practice I hear from the family two days later, so the first visit slips.';

test.describe('Keyboard only', () => {
  test.describe('on a phone', () => {
    test.use(PHONE);

    test('My step: pick a stage, write an account and save it', async ({ page, server }) => {
      const version = versionOf((await server.state()).state, server.journeyId);
      const stageId = stageIdByName(version.snapshot, FIXTURE_STAGE);
      const role = 'Home care coordinator';
      await openMyStep(page);

      // Tab to the journey, Enter: focus moves on to choosing the step.
      await tabUntil(page, journeyLink(page, version.snapshot.journey.name));
      await page.keyboard.press('Enter');
      await expect(page.getByRole('heading', { level: 2, name: 'Your step' })).toBeFocused();

      // Tab to the stage, Enter: the brief, with focus at its start.
      const stage = page
        .getByRole('list', { name: 'Stages' })
        .getByRole('link', { name: FIXTURE_STAGE, exact: true });
      await tabUntil(page, stage);
      await page.keyboard.press('Enter');
      await expect(page.getByText(`Stage: ${FIXTURE_STAGE}`, { exact: true })).toBeVisible();
      expect((await focusInfo(page)).tag).toBe('h2');

      // Tab to the role, type it; Tab to the account, type it; Tab to Save, Enter.
      const form = accountForm(page);
      await tabUntil(page, form.role);
      await page.keyboard.type(role);
      await page.keyboard.press('Tab');
      await expect(form.text).toBeFocused();
      await page.keyboard.type(TYPED_ACCOUNT);
      await tabUntil(page, form.save);
      await page.keyboard.press('Enter');

      // Saved: focus lands on the note that says so, and the server has the account.
      const note = page.getByText(SAVED_ACCOUNT_TEXT, { exact: true });
      await expect(note).toBeVisible();
      await expect
        .poll(() => page.evaluate(() => document.activeElement?.textContent ?? ''))
        .toContain(SAVED_ACCOUNT_TEXT);
      const saved = (await listBranches(server, 'pending')).filter(
        (branch) => branch.authorRole === role,
      );
      expect(saved).toHaveLength(1);
      expect(saved[0]).toMatchObject({
        journeyId: server.journeyId,
        author: LOCAL_USER,
        account: { text: TYPED_ACCOUNT, stageId },
        status: 'pending',
      });
    });
  });

  test('the grid: open the Branches panel and share a private branch through the dialog', async ({
    page,
    server,
    mcp,
  }) => {
    test.setTimeout(90_000);
    const branchId = server.seed.branchIds[PENDING_SEED_KEY] ?? '';
    const role = seedBranch(PENDING_SEED_KEY).branch.authorRole;
    await recordThroughMcp(await mcp.connect(), { branchId, commands: BRANCH_FIXTURE.commands });
    const recorded = await waitForStatus(server, branchId, 'draft');
    const before = await server.state();

    // My step's preview of the draft, from Claude's review link: Save privately.
    await page.goto(`/my-step?branch=${branchId}`);
    const preview = myStepPreview(page);
    await expect(
      preview.getByRole('heading', { name: 'Your branch over version 1' }),
    ).toBeFocused();
    await tabUntil(page, preview.getByRole('button', { name: 'Save privately', exact: true }));
    await page.keyboard.press('Enter');
    await expect(
      preview.getByText('Saved privately. Only you can see it.', { exact: true }),
    ).toBeVisible();
    await waitForStatus(server, branchId, 'private');

    // Follow "Adjust on the grid" with Enter: the grid, adjusting the branch.
    await tabUntil(page, preview.getByRole('link', { name: 'Adjust on the grid' }), {
      backward: true,
    });
    await page.keyboard.press('Enter');
    await expect(page.getByText(ADJUST_BANNER_TEXT, { exact: true })).toBeFocused();
    await expect(page.locator('.jm-live--open')).toBeVisible();

    // Open the Branches panel: it lists the branch as the person's own, private, and shown.
    const button = branchesButton(page);
    await tabUntil(page, button, { backward: true });
    await expect(button).toHaveAccessibleName('Branches, 3 shared');
    await page.keyboard.press('Enter');
    const panel = branchesPanel(page);
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('heading', { level: 2, name: 'Branches' })).toBeFocused();
    const item = panel
      .getByRole('tabpanel', { name: 'Branches' })
      .getByRole('button', { name: new RegExp(`^${role} `) });
    await expect(item).toContainText('Private');
    await expect(item).toHaveAttribute('aria-current', 'true');

    // Share, from the banner: the dialog asks first, with focus on Cancel; Tab to Share branch.
    const banner = page.getByRole('region', { name: ADJUST_BANNER_TEXT });
    await tabUntil(page, banner.getByRole('button', { name: 'Share', exact: true }), {
      backward: true,
    });
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Share this branch?' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('It will show your role, not your name.');
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: 'Share branch' })).toBeFocused();
    await page.keyboard.press('Enter');

    // Shared: the status says so, adjusting ends, and the panel and the button count it.
    await expect(
      statusArea(page).getByText('Shared the branch. It shows your role, not your name.', {
        exact: true,
      }),
    ).toBeVisible();
    await expect(dialog).toHaveCount(0);
    const shared = await waitForStatus(server, branchId, 'shared');
    expect(shared.commands).toStrictEqual(recorded.commands);
    await expect(banner).toHaveCount(0);
    await expect(button).toHaveAccessibleName('Branches, 4 shared');
    await expect(item).toContainText('Shared');
    expect(await server.state(), 'sharing changes neither draft nor version').toStrictEqual(before);
  });
});
