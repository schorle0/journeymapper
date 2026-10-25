import type { Id } from '@journeymapper/model';
import type { Page } from '@playwright/test';

import { appPath, elementByTitle, openApp } from './app.js';
import { expectNoViolations } from './branches.js';
import {
  addSourceButton,
  auditPanel,
  chooseSourceAction,
  expectAuditShown,
  expectSourcesShown,
  findingButton,
  FIRST_CALL,
  openAudit,
  sourceForm,
  sourceMenuItem,
  sourceMore,
  sourcesOf,
  STALE_SOURCE,
  STALE_STEP,
} from './context.js';
import { detailsPanel, openAt, stepPath, waitForLevel } from './depth.js';
import { expect, test } from './fixtures.js';
import type { TestServer } from './fixtures.js';
import { cardDomId } from './grid.js';

// Accessibility of M7 (docs/CONTEXT-CONTRACT.md 2.7, 3.4, 6): axe with the WCAG 2.0, 2.1 and 2.2
// A and AA rules, none turned off, as the other axe tests run it, finds nothing at level 3 on the
// element panel and the expanded card with the stale source (a link, and the warning); on a step
// with a link and a system alone, with the Add source form open, empty and with its problem, with
// a source's `···` menu open, with an Edit form open, and with the remove confirmation open; and
// on the Audit panel, at level 1 and beside the step a finding leads to. Each view is checked
// once it has settled.

/** Opens level 3 on a frailty step, with its sources shown in the panel and on its card. */
async function openStepWithSources(page: Page, server: TestServer, title: string): Promise<Id> {
  const step = elementByTitle(await server.draft(), title);
  await openAt(page, stepPath(server, 3, step), 3);
  await expect(
    detailsPanel(page).getByRole('heading', { name: `Element: ${title}` }),
  ).toBeVisible();
  await expect(page.locator(`[id="${cardDomId(step.id)}"]`)).toHaveClass(/jm-card--expanded/);
  const sources = await expectSourcesShown(page, server, step.id);
  expect(sources.length).toBeGreaterThan(0);
  return step.id;
}

test.describe('Accessibility of sources', () => {
  test('the element panel and the expanded card with a stale source on a web address', async ({
    page,
    server,
  }) => {
    await openStepWithSources(page, server, STALE_STEP);
    await expect(
      detailsPanel(page).getByRole('link', { name: STALE_SOURCE, exact: true }),
    ).toBeVisible();
    await expectNoViolations(page, 'the element panel with a stale source, at level 3');
  });

  test('the Add source form, empty and with its problem', async ({ page, server }) => {
    await openStepWithSources(page, server, FIRST_CALL);
    await addSourceButton(page).click();
    const add = sourceForm(page, 'Add source');
    await expect(add.label).toBeFocused();
    await expectNoViolations(page, 'the Add source form');
    await add.submit.click();
    await expect(add.label).toHaveAttribute('aria-invalid', 'true');
    await expect(add.label).toHaveAccessibleDescription('Give the source a label.');
    await expectNoViolations(page, 'the Add source form with its problem');
  });

  test('an Edit form, and the remove confirmation', async ({ page, server }) => {
    const elementId = await openStepWithSources(page, server, FIRST_CALL);
    const [first] = sourcesOf(await server.draft(), elementId);
    if (first === undefined) {
      throw new Error(`"${FIRST_CALL}" has no source.`);
    }
    // The source's `···` menu, open on its first item.
    await sourceMore(page, first.label).click();
    await expect(sourceMenuItem(page, 'Edit', first.label)).toBeFocused();
    await expectNoViolations(page, "a source's menu");
    await page.keyboard.press('Escape');
    await expect(sourceMore(page, first.label)).toBeFocused();

    await chooseSourceAction(page, 'Edit', first.label);
    const edit = sourceForm(page, 'Edit source');
    await expect(edit.label).toHaveValue(first.label);
    await expect(edit.label).toBeFocused();
    await expectNoViolations(page, 'an Edit source form');
    await edit.cancel.click();
    await expect(edit.form).toHaveCount(0);

    await chooseSourceAction(page, 'Remove', first.label);
    const dialog = page.getByRole('dialog', { name: `Remove "${first.label}"?` });
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
    await expectNoViolations(page, 'the confirmation before a source is removed');
  });
});

test.describe('Accessibility of the audit', () => {
  test('the Audit panel at level 1, and beside the step a finding leads to', async ({
    page,
    server,
  }) => {
    await openApp(page, appPath(server, 1), 1);
    await openAudit(page);
    const findings = await expectAuditShown(page, server, { panel: true });
    await expect(auditPanel(page).getByRole('heading', { level: 2 })).toBeFocused();
    await expectNoViolations(page, 'the Audit panel at level 1');

    const finding = findings.find((candidate) => candidate.rule === 'source-stale');
    if (finding === undefined) {
      throw new Error('The audit has no stale source finding.');
    }
    await findingButton(page, finding).click();
    await waitForLevel(page, 3);
    await expect(auditPanel(page)).toBeVisible();
    await expect(findingButton(page, finding)).toBeFocused();
    await expectNoViolations(page, 'the Audit panel beside a step at level 3');
  });
});
