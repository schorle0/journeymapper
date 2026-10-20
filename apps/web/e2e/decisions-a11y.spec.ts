import type { Page } from '@playwright/test';

import { appPath, elementByTitle, openApp, waitForSettled } from './app.js';
import { branchesButton, branchesPanel, expectNoViolations } from './branches.js';
import {
  compareBannerText,
  decideForm,
  decisionModePath,
  decisionView,
  officialLine,
  openDecisionsTab,
  proposalBannerText,
  proposalView,
  proposePharmacy,
  seedJourneyId,
} from './decisions.js';
import { expect, test } from './fixtures.js';
import type { McpClients, TestServer } from './fixtures.js';

// Accessibility of M4 (docs/DECISION-CONTRACT.md 6, 8): axe with the WCAG 2.0, 2.1 and 2.2 A and
// AA rules, none turned off, finds nothing on the Decisions panel's four tabs, proposal mode with
// the proposal view and the decide form (each outcome's fields, its problems and the merge
// confirmation), side by side in proposal mode, compare mode, the decision view, the official line,
// the Gaps tab with its inline investigation form, and the board page. Each view is checked once
// it has settled. The proposal is the pharmacy fixture filed through the real MCP server from the
// three branches, so its view has every section, the accounts included.

/** Files the pharmacy proposal through MCP and opens it from a link to proposal mode. */
async function openPharmacyProposal(
  page: Page,
  server: TestServer,
  mcp: McpClients,
  extra = '',
): Promise<string> {
  const { proposed } = await proposePharmacy(await mcp.connect(), server.journeyId);
  await page.goto(
    decisionModePath(server, server.journeyId, `proposal=${proposed.proposalId}${extra}`),
  );
  await expect(page.locator('.jm-live--open')).toBeVisible();
  await expect(page.getByText(proposalBannerText(2), { exact: true })).toBeVisible();
  return proposed.proposalId;
}

/** Edits the medicines journey's draft from outside, so its line and Waiting tab offer a release. */
async function editMedicines(server: TestServer): Promise<void> {
  const journeyId = seedJourneyId(server, 'medicines');
  const decide = elementByTitle(await server.draft(journeyId), 'Decide what stays');
  const posted = await server.post(journeyId, [
    {
      type: 'updateElement',
      elementId: decide.id,
      patch: { description: 'The GP and the pharmacist decide together, on the same call.' },
    },
  ]);
  expect(posted.status, JSON.stringify(posted.body)).toBe(200);
}

test.describe('Accessibility of decisions on the grid', () => {
  test('the Decisions panel, all four tabs', async ({ page, server }) => {
    // The medicines journey, with an edit not released yet: Waiting has the release form, and
    // Versions has two versions, the second merged by a decision.
    await editMedicines(server);
    await openApp(page, appPath(server, 1, { journeyId: seedJourneyId(server, 'medicines') }), 1);
    const waiting = await openDecisionsTab(page, 'Waiting');
    await expect(waiting.getByRole('form', { name: 'Propose releasing the draft' })).toBeVisible();
    await expect(
      waiting.getByRole('button').filter({ hasText: 'Drafted by Claude' }),
    ).toBeVisible();
    await expectNoViolations(page, 'the Decisions panel, the Waiting tab with the release form');
    const decided = await openDecisionsTab(page, 'Decided');
    await expect(decided.getByRole('button').first()).toContainText('Merged into version 2');
    await expectNoViolations(page, 'the Decisions panel, the Decided tab');
    const versions = await openDecisionsTab(page, 'Versions');
    await expect(versions.getByRole('button', { name: /^Merged: / })).toBeVisible();
    await expectNoViolations(page, 'the Decisions panel, the Versions tab');
    const investigations = await openDecisionsTab(page, 'Investigations');
    await expect(investigations.getByRole('button', { name: 'Mark as reporting' })).toBeVisible();
    await expectNoViolations(page, 'the Decisions panel, the Investigations tab');
  });

  test('proposal mode, with the proposal view and every state of the decide form', async ({
    page,
    server,
    mcp,
  }) => {
    await openPharmacyProposal(page, server, mcp);
    await waitForSettled(page, 1);
    const view = proposalView(page);
    await expect(view.getByRole('region', { name: 'Accounts behind it' })).toBeVisible();
    await expect(page.locator('.jm-canvas [data-mark="added"]').first()).toBeVisible();
    await expectNoViolations(page, 'proposal mode, the proposal and the decide form to merge');

    // Investigating first shows its own fields; sending it blank shows its problems.
    const decide = decideForm(page);
    await decide.outcome('Investigate first').check();
    await expect(decide.hypothesis).toBeVisible();
    await decide.form.getByRole('button', { name: 'Open investigation', exact: true }).click();
    await expect(decide.why).toHaveAttribute('aria-invalid', 'true');
    await expectNoViolations(page, 'proposal mode, the decide form to investigate, with problems');

    // The merge's confirmation.
    await decide.outcome('Merge into version 2').check();
    await decide.why.fill('Three accounts agree.');
    await decide.form.getByRole('button', { name: 'Merge and release version 2' }).click();
    const dialog = page.getByRole('dialog', { name: 'Merge this proposal and release version 2?' });
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await expectNoViolations(page, 'proposal mode, the merge confirmation');
  });

  test('side by side in proposal mode', async ({ page, server, mcp }) => {
    await openPharmacyProposal(page, server, mcp, '&compare=side');
    await expect(
      page.getByRole('region', { name: 'Blueprint canvas, Version 1', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('region', {
        name: 'Blueprint canvas, Version 2 with this proposal',
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.locator('.jm-side-by-side__pane [data-mark="added"]').first()).toBeVisible();
    await expectNoViolations(page, 'side by side in proposal mode');
  });

  test('compare mode, and the decision view', async ({ page, server }) => {
    const journeyId = seedJourneyId(server, 'medicines');
    await openApp(page, appPath(server, 1, { journeyId }), 1);
    const versions = await openDecisionsTab(page, 'Versions');
    await versions.getByRole('button', { name: 'Show changes' }).click();
    await expect(page.getByText(compareBannerText(1, 2), { exact: true })).toBeVisible();
    await waitForSettled(page, 1);
    await expect(page.locator('.jm-canvas [data-mark="added"]').first()).toBeVisible();
    await expectNoViolations(page, 'compare mode, version 1 with version 2');

    // The decision that released version 2, from its link.
    await openApp(
      page,
      decisionModePath(server, journeyId, `decision=${server.seed.flow.decisionId}`),
      1,
    );
    const decided = decisionView(page);
    await expect(
      decided.getByRole('heading', { level: 2, name: 'Merged into version 2' }),
    ).toBeVisible();
    await expect(page.getByText(compareBannerText(1, 2), { exact: true })).toBeVisible();
    await waitForSettled(page, 1);
    await expectNoViolations(page, 'the decision view');
  });

  test('the official line, with changes not released yet', async ({ page, server }) => {
    await editMedicines(server);
    await openApp(page, appPath(server, 1, { journeyId: seedJourneyId(server, 'medicines') }), 1);
    const line = officialLine(page);
    await expect(line).toContainText('The draft has 1 change not released yet.');
    await expect(line.getByRole('button', { name: 'Propose release' })).toBeVisible();
    await expectNoViolations(page, 'the official line with a change not released yet');
  });

  test('the Gaps tab, with the inline investigation form', async ({ page, server }) => {
    await openApp(page, appPath(server, 1), 1);
    await branchesButton(page).click();
    const panel = branchesPanel(page);
    await panel.getByRole('tab', { name: 'Gaps' }).click();
    const gaps = panel.getByRole('tabpanel', { name: 'Gaps' });
    await gaps.getByRole('button', { name: 'Open an investigation', exact: true }).first().click();
    const form = gaps.getByRole('form', { name: 'Open an investigation' });
    await expect(form.getByRole('textbox', { name: 'Hypothesis' })).toBeFocused();
    await expectNoViolations(page, 'the Gaps tab with the investigation form');
  });
});

test.describe('Accessibility of the board', () => {
  test('the board page, with a summary', async ({ page, server, mcp }) => {
    const answer = await (
      await mcp.connect()
    ).call('set_board_narrative', {
      journeyId: server.journeyId,
      text: 'The pathway mostly runs as the map says. The metrics are synthetic demo data.',
    });
    expect(answer.isError, answer.text).toBe(false);
    await page.goto(`/board?journey=${server.journeyId}`);
    await expect(page.getByRole('region', { name: 'Last decisions' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove summary' })).toBeVisible();
    await expectNoViolations(page, 'the board page');
  });
});
