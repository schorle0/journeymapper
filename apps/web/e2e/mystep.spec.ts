import { LOCAL_USER } from '@journeymapper/model';
import type { Id, Version } from '@journeymapper/model';
import type { Page } from '@playwright/test';

import { elementByTitle, stageIdByName } from './app.js';
import {
  accountForm,
  BRANCH_FIXTURE,
  BRANCH_LINES,
  cardsOnCanvas,
  duplicateIds,
  FIXTURE_STAGE,
  getBranch,
  getGaps,
  idsByMark,
  journeyLink,
  listBranches,
  myBranchItem,
  myStepPreview,
  NURSE_ACCOUNT,
  openMyStep,
  PENDING_SEED_KEY,
  PHONE,
  placeholderId,
  recordThroughMcp,
  SAVED_ACCOUNT_TEXT,
  scrollsSideways,
  versionOf,
  waitForStatus,
} from './branches.js';
import type { Recorded } from './branches.js';
import { expect, test } from './fixtures.js';
import type { TestServer } from './fixtures.js';
import type { McpSession } from './mcp.js';

// The M3 gate "An account typed in My step becomes a draft branch through Claude", end to end
// (docs/BRANCH-CONTRACT.md 8): on a phone, 375 px wide, a person picks the frailty pathway and a
// stage, reads the brief and saves an account. Claude's part is played by the MCP package's
// fixture, recorded through the real MCP server over stdio against the test's own server:
// `list_pending_accounts` finds the account and `record_branch` turns it into a draft. Recording
// changes neither the draft nor version 1. The review link opens the preview with its marks and
// lines; saving privately and then sharing (confirmed) make it count in the gaps.

/** One pending account as `list_pending_accounts` returns it (BRANCH-CONTRACT 5). */
interface PendingAccount {
  branchId: Id;
  journeyId: Id;
  journeyName: string;
  authorRole: string;
  stageId?: Id;
  stageName?: string;
  text: string;
  createdAt: string;
  baseVersion: { id: Id; number: number };
}

/** The pending accounts Claude sees for the frailty pathway. */
async function pendingAccounts(claude: McpSession, server: TestServer): Promise<PendingAccount[]> {
  const answer = await claude.call('list_pending_accounts', { journeyId: server.journeyId });
  expect(answer.isError, answer.text).toBe(false);
  const accounts = answer.structured?.accounts;
  if (!Array.isArray(accounts)) {
    throw new Error(`list_pending_accounts answered without accounts: ${answer.text}`);
  }
  return accounts as PendingAccount[];
}

/** The ids of what the fixture adds and changes, in version 1 of the frailty pathway. */
interface FixtureIds {
  lastCheck: Id;
  callFamily: Id;
  handOver: Id;
}

function fixtureIds(version: Version, recorded: Recorded): FixtureIds {
  return {
    lastCheck: placeholderId(recorded, '$last-check'),
    callFamily: elementByTitle(version.snapshot, 'Call the family').id,
    handOver: elementByTitle(version.snapshot, 'Hand over to home care').id,
  };
}

/**
 * Checks the open preview: exactly the fixture's marks on its compact canvas (the new step added,
 * the two steps it changes changed), the server's summary lines, and no id twice on the page.
 */
async function expectFixturePreview(page: Page, ids: FixtureIds): Promise<void> {
  const preview = myStepPreview(page);
  await expect(preview).toBeVisible();
  await expect(preview.getByText(`${FIXTURE_STAGE}, with what you changed marked`)).toBeVisible();
  await expect
    .poll(async () => idsByMark(await cardsOnCanvas(page, 'mystep-')), {
      message: 'the preview marks exactly what the fixture adds and changes',
    })
    .toStrictEqual({
      added: [`mystep-jm-element-${ids.lastCheck}`],
      changed: [
        `mystep-jm-element-${ids.callFamily}`,
        `mystep-jm-element-${ids.handOver}`,
      ].toSorted(),
    });
  await expect(page.locator(`[id="mystep-jm-element-${ids.lastCheck}"]`)).toHaveAccessibleName(
    /, added in this branch$/,
  );
  await expect(page.locator(`[id="mystep-jm-element-${ids.callFamily}"]`)).toHaveAccessibleName(
    /, changed in this branch$/,
  );
  await expect(
    preview.getByRole('list', { name: 'What changes' }).getByRole('listitem'),
  ).toHaveText(BRANCH_LINES);
  expect(await duplicateIds(page), 'no id is on the page twice').toEqual([]);
}

test.describe('My step on a phone, with Claude through MCP', () => {
  test.use(PHONE);

  test('an account typed in My step becomes a draft through the MCP server, previews with its marks, is saved privately, then shared, and counts in the gaps', async ({
    page,
    server,
    mcp,
  }) => {
    test.setTimeout(120_000);
    const start = await server.state();
    const version = versionOf(start.state, server.journeyId);
    const stageId = stageIdByName(version.snapshot, FIXTURE_STAGE);
    const journeyName = version.snapshot.journey.name;
    expect(BRANCH_FIXTURE.journeyId, 'the fixture is for the seed journey').toBe(server.journeyId);
    const role = BRANCH_FIXTURE.authorRole;

    // Pick the journey, then the stage, with the page no wider than the phone.
    await openMyStep(page);
    expect(await scrollsSideways(page), 'the journey list fits 375 px').toBe(false);
    await journeyLink(page, journeyName).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Your step' })).toBeFocused();
    await page
      .getByRole('list', { name: 'Stages' })
      .getByRole('link', { name: FIXTURE_STAGE, exact: true })
      .click();
    await expect(page.getByText(`Stage: ${FIXTURE_STAGE}`, { exact: true })).toBeVisible();
    expect(new URL(page.url()).search).toBe(`?journey=${server.journeyId}&stage=${stageId}`);

    // The brief: what happens in the stage, every step of it, by lane.
    const happens = page.getByRole('region', { name: 'What happens here' });
    await expect(happens).toBeVisible();
    const steps = Object.values(version.snapshot.elements).filter(
      (element) => element.stageId === stageId,
    );
    expect(steps.length).toBeGreaterThan(0);
    for (const step of steps) {
      await expect(happens).toContainText(step.title);
    }
    expect(await scrollsSideways(page), 'the brief fits 375 px').toBe(false);

    // Write the account and save it: a pending branch on version 1, about the stage.
    const form = accountForm(page);
    await form.role.fill(role);
    await form.text.fill(NURSE_ACCOUNT);
    await form.save.click();
    await expect(page.getByText(SAVED_ACCOUNT_TEXT, { exact: true })).toBeVisible();
    const saved = (await listBranches(server, 'pending')).filter(
      (branch) => branch.authorRole === role,
    );
    expect(saved).toHaveLength(1);
    const [account] = saved;
    if (account === undefined) {
      throw new Error('The account was not saved.');
    }
    expect(account).toMatchObject({
      journeyId: server.journeyId,
      baseVersionId: version.id,
      author: LOCAL_USER,
      authorRole: role,
      showName: false,
      account: { text: NURSE_ACCOUNT.trim(), stageId },
      commands: [],
      status: 'pending',
    });
    const item = myBranchItem(page, account.id);
    await expect(item).toContainText('Waiting for Claude');
    await expect(item).toContainText(`${FIXTURE_STAGE}, as ${role}`);
    expect(await scrollsSideways(page), 'My branches fits 375 px').toBe(false);
    // Saving an account wrote the branches table only.
    expect(await server.state()).toStrictEqual(start);

    // Claude lists the pending accounts: the seed's and this one.
    const claude = await mcp.connect();
    const accounts = await pendingAccounts(claude, server);
    const seedPending = server.seed.branchIds[PENDING_SEED_KEY];
    expect(accounts.map((entry) => entry.branchId).toSorted()).toStrictEqual(
      [account.id, seedPending].toSorted(),
    );
    expect(accounts.find((entry) => entry.branchId === account.id)).toStrictEqual({
      branchId: account.id,
      journeyId: server.journeyId,
      journeyName,
      authorRole: role,
      stageId,
      stageName: FIXTURE_STAGE,
      text: account.account.text,
      createdAt: account.createdAt,
      baseVersion: { id: version.id, number: 1 },
    });

    // And records it with the fixture's commands: a draft, with the draft and version 1 unchanged.
    const before = await server.state();
    const recorded = await recordThroughMcp(claude, {
      branchId: account.id,
      commands: BRANCH_FIXTURE.commands,
    });
    expect(await server.state(), 'record_branch changes neither draft nor version').toStrictEqual(
      before,
    );
    const reviewUrl = `${server.url}/my-step?branch=${account.id}`;
    expect(recorded.branchId).toBe(account.id);
    expect(recorded.answer.structured).toMatchObject({
      branchId: account.id,
      journeyId: server.journeyId,
      journeyName,
      status: 'draft',
      lines: BRANCH_LINES.map((text, index) => ({ line: index + 1, text })),
      reviewUrl,
    });
    expect(recorded.answer.text.split('\n')[0]).toBe(
      `Recorded a draft branch with ${BRANCH_LINES.length} changes for '${journeyName}'. ` +
        `The author reviews it in My step before saving or sharing: ${reviewUrl}`,
    );
    const draft = await getBranch(server, account.id);
    expect(draft).toMatchObject({ status: 'draft', baseVersionId: version.id, author: LOCAL_USER });
    expect(draft.commands).toHaveLength(BRANCH_FIXTURE.commands.length);
    expect(await pendingAccounts(claude, server)).toHaveLength(1);

    // The review link opens the preview: the stage, the marks and the lines.
    const ids = fixtureIds(version, recorded);
    await page.goto(recorded.reviewUrl);
    await expect(
      myStepPreview(page).getByRole('heading', { name: 'Your branch over version 1' }),
    ).toBeFocused();
    await expect
      .poll(() => new URL(page.url()).search)
      .toBe(`?journey=${server.journeyId}&stage=${stageId}&branch=${account.id}`);
    await expect(myBranchItem(page, account.id)).toContainText('Draft');
    await expectFixturePreview(page, ids);
    expect(await scrollsSideways(page), 'the preview fits 375 px').toBe(false);

    // Save privately.
    const preview = myStepPreview(page);
    await preview.getByRole('button', { name: 'Save privately', exact: true }).click();
    await expect(
      preview.getByText('Saved privately. Only you can see it.', { exact: true }),
    ).toBeVisible();
    await waitForStatus(server, account.id, 'private');
    await expect(myBranchItem(page, account.id)).toContainText('Private');
    await expect(preview.getByRole('button', { name: 'Save privately', exact: true })).toHaveCount(
      0,
    );

    // Share, which asks first.
    await preview.getByRole('button', { name: 'Share', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Share this branch' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Share this branch? It will show your role, not your name.');
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await dialog.getByRole('button', { name: 'Share branch', exact: true }).click();
    await expect(
      page.getByText('Shared. It shows your role, not your name.', { exact: true }),
    ).toBeVisible();
    await expect(dialog).toHaveCount(0);
    const shared = await waitForStatus(server, account.id, 'shared');
    expect(shared.commands).toStrictEqual(draft.commands);
    await expect(myStepPreview(page)).toHaveCount(0);
    await expect(myBranchItem(page, account.id)).toContainText('Shared');
    // Neither saving nor sharing touched the draft or version 1.
    expect(await server.state()).toStrictEqual(before);

    // The gaps count the new branch: a new extra step and a changed step of its own, and it joins
    // the home care worker on the handover.
    const { gaps } = await getGaps(server);
    expect(gaps).toHaveLength(9);
    const homeCareWorker = server.seed.branchIds['home-care-worker'];
    const withNew = gaps
      .filter((view) => view.gap.branchIds.includes(account.id))
      .map((view) => ({
        kind: view.gap.kind,
        elementId: view.gap.elementId ?? null,
        stageId: view.gap.stageId,
        title: view.title,
        branchIds: view.gap.branchIds,
        roles: view.roles,
      }))
      .toSorted((a, b) => a.title.localeCompare(b.title));
    expect(withNew).toStrictEqual([
      {
        kind: 'differs',
        elementId: ids.callFamily,
        stageId,
        title: 'Call the family',
        branchIds: [account.id],
        roles: [role],
      },
      {
        kind: 'extra',
        elementId: null,
        stageId,
        title: 'Do a last check before the decision',
        branchIds: [account.id],
        roles: [role],
      },
      {
        kind: 'differs',
        elementId: ids.handOver,
        stageId,
        title: 'Hand over to home care',
        branchIds: [homeCareWorker, account.id],
        roles: ['Home care worker', role],
      },
    ]);
  });

  test('an account told in the chat is recorded with journeyId, authorRole and account as a new draft, and its link opens the preview', async ({
    page,
    server,
    mcp,
  }) => {
    test.setTimeout(90_000);
    const before = await server.state();
    const version = versionOf(before.state, server.journeyId);
    const stageId = stageIdByName(version.snapshot, FIXTURE_STAGE);
    const claude = await mcp.connect();

    const recorded = await recordThroughMcp(claude, {
      journeyId: BRANCH_FIXTURE.journeyId,
      authorRole: BRANCH_FIXTURE.authorRole,
      account: { text: NURSE_ACCOUNT, stageId },
      commands: BRANCH_FIXTURE.commands,
    });
    expect(await server.state(), 'record_branch changes neither draft nor version').toStrictEqual(
      before,
    );
    expect(recorded.answer.structured).toMatchObject({
      branchId: recorded.branchId,
      journeyId: server.journeyId,
      status: 'draft',
      lines: BRANCH_LINES.map((text, index) => ({ line: index + 1, text })),
      reviewUrl: `${server.url}/my-step?branch=${recorded.branchId}`,
    });

    // A new branch, by the person whose account it is, never pending.
    const branch = await getBranch(server, recorded.branchId);
    expect(branch).toMatchObject({
      journeyId: server.journeyId,
      baseVersionId: version.id,
      author: LOCAL_USER,
      authorRole: BRANCH_FIXTURE.authorRole,
      showName: false,
      account: { stageId },
      status: 'draft',
    });
    expect(branch.account.text.trim()).toBe(NURSE_ACCOUNT.trim());
    expect(branch.commands).toHaveLength(BRANCH_FIXTURE.commands.length);
    expect(
      (await pendingAccounts(claude, server)).map((entry) => entry.branchId),
      'only the seed account waits',
    ).toStrictEqual([server.seed.branchIds[PENDING_SEED_KEY]]);

    // My step opens it from the link, at its stage, with its marks and lines.
    await page.goto(recorded.reviewUrl);
    await expect(
      myStepPreview(page).getByRole('heading', { name: 'Your branch over version 1' }),
    ).toBeFocused();
    await expect
      .poll(() => new URL(page.url()).search)
      .toBe(`?journey=${server.journeyId}&stage=${stageId}&branch=${recorded.branchId}`);
    await expect(myBranchItem(page, recorded.branchId)).toContainText('Draft');
    await expectFixturePreview(page, fixtureIds(version, recorded));
    expect(await scrollsSideways(page), 'the preview fits 375 px').toBe(false);
  });
});
