import { AxeBuilder } from '@axe-core/playwright';
import type { Page } from '@playwright/test';

import { appPath, openApp, waitForSettled } from './app.js';
import { expect, test } from './fixtures.js';
import type { TestServer } from './fixtures.js';
import { cardDomId } from './grid.js';
import { readMcpFixture, readSuggestCall, readSummaryLines } from './mcp.js';
import type { McpSession, SuggestCall } from './mcp.js';
import {
  applied,
  appliedCommands,
  hoveredCardIds,
  idOf,
  inbox,
  inboxItem,
  lineBox,
  openInbox,
  reviewPanel,
  statusArea,
  suggestionsButton,
  suggestThroughMcp,
  tabTo,
  tickedLines,
  waitForWaiting,
} from './review.js';
import type { Filed } from './review.js';

// The Suggestions panel and review mode for everyone (docs/MCP-CONTRACT.md 8.3 to 8.5, 9): axe
// with the WCAG 2.0, 2.1 and 2.2 A and AA rules, none turned off, finds nothing on the inbox,
// on a review with its preview, and on the canvas in review mode with a line pointed at; and one
// keyboard-only run, with no mouse at all once the page has loaded, from the Suggestions button
// to an accept. The suggestions are filed through the real MCP server, as in suggestions.spec.ts.

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const DISCHARGE = readSuggestCall('discharge-commands.json');
const DISCHARGE_DOCUMENT = readMcpFixture('discharge-document.md');
const DISCHARGE_TITLE = 'New journey: Leaving hospital';
const ACCOUNT = readSuggestCall('account-commands.json');
const ACCOUNT_TEXT = readMcpFixture('account-nurse.md');
const ACCOUNT_LINES = readSummaryLines('account-summary.txt');

/**
 * Runs axe on the whole page and expects no violations; reports what it found either way. As in
 * a11y.spec.ts, what axe can't decide is listed for review by hand and doesn't fail the test.
 */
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

/** Opens the app at level 1 of the seed journey and files a fixture through MCP. */
async function openAndFile(
  page: Page,
  server: TestServer,
  session: McpSession,
  call: SuggestCall,
  sourceText: string,
): Promise<Filed> {
  await openApp(page, appPath(server, 1), 1);
  const filed = await suggestThroughMcp(session, call, sourceText, (id) => server.suggestion(id));
  await waitForWaiting(page, 1, filed.returnedAt, 'Accessibility');
  return filed;
}

test.describe('Accessibility of suggestions', () => {
  test('the inbox, with one suggestion waiting', async ({ page, server, mcp }) => {
    await openAndFile(page, server, await mcp.connect(), DISCHARGE, DISCHARGE_DOCUMENT);
    await openInbox(page);
    await expect(inboxItem(page, DISCHARGE_TITLE)).toBeVisible();
    await expectNoViolations(page, 'the inbox with one suggestion');
  });

  test('a review, with its preview on the canvas', async ({ page, server, mcp }) => {
    const filed = await openAndFile(
      page,
      server,
      await mcp.connect(),
      DISCHARGE,
      DISCHARGE_DOCUMENT,
    );
    await openInbox(page);
    await inboxItem(page, DISCHARGE_TITLE).click();
    await expect(reviewPanel(page)).toBeVisible();
    await waitForSettled(page, 1);
    await expect(page.locator(`[id="${cardDomId(idOf(filed, '$ask-matters'))}"]`)).toHaveAttribute(
      'data-mark',
      'added',
    );
    // The source text, opened.
    await reviewPanel(page).getByText('What Claude worked from').click();
    await expectNoViolations(page, 'the review of a new journey');
  });

  test('the canvas in review mode, with added and changed marks and a line pointed at', async ({
    page,
    server,
    mcp,
  }) => {
    const filed = await openAndFile(page, server, await mcp.connect(), ACCOUNT, ACCOUNT_TEXT);
    const journeyName = (await server.draft()).journey.name;
    await openInbox(page);
    await inboxItem(page, journeyName).click();
    await expect(reviewPanel(page)).toBeVisible();
    await waitForSettled(page, 1);
    await expect(page.locator('.jm-canvas')).toHaveAttribute('data-readonly', 'true');
    await expect(page.locator('.jm-canvas [data-mark="changed"]').first()).toBeVisible();
    const lastCheck = idOf(filed, '$last-check');
    await lineBox(page, ACCOUNT_LINES[0] ?? '').hover();
    await expect.poll(() => hoveredCardIds(page)).toStrictEqual([cardDomId(lastCheck)]);
    await expectNoViolations(page, 'the canvas in review mode');
  });
});

test('a keyboard-only run from the Suggestions button to an accept', async ({
  page,
  server,
  mcp,
}) => {
  test.setTimeout(90_000);
  const before = await server.draft();
  const filed = await openAndFile(page, server, await mcp.connect(), ACCOUNT, ACCOUNT_TEXT);
  const { suggestion } = filed;

  // Tab from the top of the page to the Suggestions button, and Enter opens the inbox.
  const button = suggestionsButton(page);
  await tabTo(page, button);
  await expect(button).toHaveAccessibleName('Suggestions, 1 waiting');
  await page.keyboard.press('Enter');
  await expect(inbox(page)).toBeVisible();
  await expect(button).toHaveAttribute('aria-expanded', 'true');

  // Tab to the suggestion, and Enter opens its review, with focus on its heading.
  await tabTo(page, inboxItem(page, before.journey.name));
  await page.keyboard.press('Enter');
  const review = reviewPanel(page);
  await expect(review).toBeVisible();
  await expect(review.getByRole('heading', { level: 2, name: before.journey.name })).toBeFocused();
  await waitForSettled(page, 1);

  // Tab to the first line and untick it with Space: the link that needs it unticks too.
  const first = lineBox(page, ACCOUNT_LINES[0] ?? '');
  await tabTo(page, first);
  await page.keyboard.press('Space');
  await expect(first).not.toBeChecked();
  await expect(review.getByRole('status')).toHaveText('Also unticked 1 line that needs it.');
  const selected = [false, false, true, true, true];
  expect(await tickedLines(page)).toStrictEqual(selected);

  // Tab to the accept button, and Enter accepts the three lines left.
  const seq = await server.seq();
  const accept = review.getByRole('button', { name: 'Accept 3 lines', exact: true });
  await tabTo(page, accept);
  await page.keyboard.press('Enter');
  await expect(
    statusArea(page).getByText(`Accepted 3 of ${ACCOUNT_LINES.length} lines.`, { exact: true }),
  ).toBeVisible();
  await expect(button).toBeFocused();

  await server.waitForSeq(seq + 1);
  expect(await server.draft()).toStrictEqual(
    applied(before, appliedCommands(before, suggestion, selected)),
  );
  expect((await server.suggestion(filed.id)).status).toBe('partly');
});
