import { AxeBuilder } from '@axe-core/playwright';
import type { Page } from '@playwright/test';

import { appPath, boxById, centreOf, elementByTitle, openApp, stageIdByName } from './app.js';
import { expect, test } from './fixtures.js';
import { cardDomId } from './grid.js';

// Accessibility (contract 6.2, 11): axe with the WCAG 2.0, 2.1 and 2.2 A and AA rules, none
// turned off, finds nothing at each zoom level, with an element selected in the side panel, and
// with the delete confirmation open. Each view is checked once the cross-fade is over and the
// history it shows has loaded.

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** Runs axe on the whole page and expects no violations; reports what it found either way. */
async function expectNoViolations(page: Page, view: string): Promise<void> {
  await expect(page.getByText('Loading history…')).toHaveCount(0);
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const violations = results.violations.map(
    (violation) =>
      `${violation.id} (${violation.impact ?? 'no impact'}): ${violation.help} at ` +
      violation.nodes.map((node) => node.target.join(' ')).join(', '),
  );
  const count = (list: { id: string; nodes: unknown[] }[]) =>
    list.map((rule) => `${rule.id} on ${rule.nodes.length} nodes`).join(', ') || 'none';
  const text =
    `axe on ${view}: violations ${count(results.violations)}; ` +
    `to review by hand ${count(results.incomplete)}; ${results.passes.length} rules passed, ` +
    `${results.inapplicable.length} not applicable`;
  console.log(text);
  test.info().annotations.push({ type: 'measurement', description: text });
  expect(violations, `axe violations on ${view}`).toEqual([]);
}

/** Selects a card at level 1 with a click and waits for the side panel to show it. */
async function selectCard(page: Page, title: string, elementId: string): Promise<void> {
  const centre = centreOf(await boxById(page, cardDomId(elementId)));
  await page.mouse.click(Math.round(centre.x), Math.round(centre.y));
  await expect(
    page.getByRole('complementary', { name: 'Details' }).getByRole('heading', {
      name: `Element: ${title}`,
    }),
  ).toBeVisible();
}

test.describe('Accessibility', () => {
  test('level 0, the service', async ({ page, server }) => {
    await openApp(page, appPath(server, 0), 0);
    await expectNoViolations(page, 'level 0');
  });

  test('level 1, the journey', async ({ page, server }) => {
    await openApp(page, appPath(server, 1), 1);
    await expectNoViolations(page, 'level 1');
  });

  test('level 2, a stage', async ({ page, server }) => {
    const draft = await server.draft();
    await openApp(page, appPath(server, 2, { stageId: stageIdByName(draft, 'Access care') }), 2);
    await expectNoViolations(page, 'level 2');
  });

  test('level 3, an element', async ({ page, server }) => {
    const draft = await server.draft();
    const element = elementByTitle(draft, 'Decide how urgent it is');
    await openApp(page, appPath(server, 3, { stageId: element.stageId, elementId: element.id }), 3);
    await expect(page.locator(`[id="${cardDomId(element.id)}"]`)).toHaveClass(/jm-card--expanded/);
    await expectNoViolations(page, 'level 3');
  });

  test('an element selected, with the side panel showing it', async ({ page, server }) => {
    await openApp(page, appPath(server, 1), 1);
    const element = elementByTitle(await server.draft(), 'Decide how urgent it is');
    await selectCard(page, element.title, element.id);
    await expectNoViolations(page, 'the side panel with an element');
  });

  test('the delete confirmation dialog', async ({ page, server }) => {
    await openApp(page, appPath(server, 1), 1);
    const element = elementByTitle(await server.draft(), 'Decide how urgent it is');
    await selectCard(page, element.title, element.id);
    await page.keyboard.press('Delete');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await expectNoViolations(page, 'the delete confirmation dialog');
  });
});
