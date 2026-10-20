import type { Id } from '@journeymapper/model';
import type { Page } from '@playwright/test';

import { urlView, waitForSettled } from './app.js';
import { PHONE, scrollsSideways, SEED_PLAN } from './branches.js';
import { dayText, decideAsApp, getBoard, pdfPages } from './decisions.js';
import { expect, SEED_NOW, test } from './fixtures.js';
import type { TestServer } from './fixtures.js';

// The board page (docs/DECISION-CONTRACT.md 6.8, 8, B65): `/board?journey=<id>` gives one journey
// on one page, built in the browser from `boardData`, and the M4 gate "The board page prints on one
// A4 page".
//
// - The frailty pathway's board shows what the server's `boardData` holds for the seed: its
//   metrics, the top five of its seven gaps, the open investigation and Claude's waiting proposal.
//   Its links go into the grid: a gap's opens level 3 at its element. After a merge, made as the
//   app makes it, the board shows the decision and the new version without a reload.
// - Chromium's PDF of the page at A4, with backgrounds, has exactly one page: for the seed, after
//   the merge, and with a summary of 150 words that Claude wrote through the real MCP server.
//   The pages are counted in the PDF's bytes, two ways that must agree.
// - At 375 px wide the page doesn't scroll sideways.

/** A summary of 150 words, as `write_board_summary` asks Claude for at most: plain, no figures. */
const SUMMARY_150 =
  'The frailty pathway mostly runs as the map says, but the people who do the work describe a ' +
  'few places where it goes differently. Three of them ring the pharmacy before the home care ' +
  'visits start, a step the map leaves out, and a proposal to add it is waiting for a decision. ' +
  'Two say the medicines check happens once the person is back home rather than while they are ' +
  'cared for, and a pharmacist is finding out when each check really happens. The trial of call ' +
  'summaries drafted by the assistant went well once nurses corrected the drafts, and a proposal ' +
  'asks for that sign off to be written into the step. The metrics on this board are synthetic ' +
  'demo data, so they show how the board reads, not how the service is doing. Next, decide ' +
  'whether to add the pharmacy call and how the sign off is recorded.';

/** The seed's open proposal, Claude's, on the frailty pathway. */
const OPEN_PROPOSAL = SEED_PLAN.flow.openProposal;

/** The board's path for a journey. */
function boardPath(journeyId: Id): string {
  return `/board?journey=${journeyId}`;
}

/** Opens the board and waits until its sections have loaded. */
async function openBoard(page: Page, journeyId: Id): Promise<void> {
  await page.goto(boardPath(journeyId));
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Board');
  await expect(page.getByRole('region', { name: 'Last decisions' })).toBeVisible();
}

/** A section of the board, by its heading. */
function section(page: Page, heading: string) {
  return page.getByRole('region', { name: heading, exact: true });
}

/**
 * Prints the page to a PDF at A4 with its backgrounds, as Chromium's print does, and expects
 * exactly one page. The page count is logged and kept as a measurement of the test.
 */
async function expectOnePage(page: Page, what: string): Promise<void> {
  const pdf = await page.pdf({ format: 'A4', printBackground: true });
  const pages = pdfPages(pdf);
  const text = `Board PDF, ${what}: ${pages.objects} page objects, page tree count ${pages.count}, ${pdf.length} bytes`;
  console.log(text);
  test.info().annotations.push({ type: 'measurement', description: text });
  expect(pages, `the board prints on one A4 page, ${what}`).toStrictEqual({ objects: 1, count: 1 });
}

/** Merges the seed's open proposal as the app does, which releases version 2 of the journey. */
async function mergeOpenProposal(server: TestServer): Promise<Id> {
  const merged = await decideAsApp(server, server.seed.flow.proposalIds.open, {
    outcome: 'merge',
    rationale: 'The nurses already sign off every summary. The map should say who does it.',
    loop: 'single',
  });
  expect(merged.version?.number).toBe(2);
  return merged.decision.id;
}

test.describe('The board page', () => {
  test('shows the seed’s metrics, gaps, investigation and waiting proposal, links into the grid, and shows a merge as it happens', async ({
    page,
    server,
  }) => {
    test.setTimeout(90_000);
    const journeyId = server.journeyId;
    const board = await getBoard(server, journeyId);
    await openBoard(page, journeyId);

    // The heading: the journey, Board, the official version and today.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`${board.journey.name} Board`);
    await expect(page.getByText(`Version 1, released ${dayText(SEED_NOW)}`)).toBeVisible();
    await expect(section(page, 'Summary')).toContainText(
      'No summary yet. Ask Claude to write the board summary.',
    );

    // The metrics, as boardData chose them, each with its traffic light in words.
    expect(board.metrics.person.length + board.metrics.business.length).toBeGreaterThan(0);
    for (const [heading, metrics] of [
      ['For people', board.metrics.person],
      ['For the business', board.metrics.business],
    ] as const) {
      const items = section(page, heading).getByRole('listitem');
      await expect(items).toHaveCount(metrics.length);
      for (const [index, metric] of metrics.entries()) {
        await expect(items.nth(index)).toContainText(metric.name);
        await expect(items.nth(index)).toContainText(
          { 'on-target': 'On target', 'off-target': 'Off target', unknown: 'No data' }[
            metric.status
          ],
        );
        if (metric.synthetic) {
          await expect(items.nth(index)).toContainText('Synthetic demo data');
        }
      }
    }

    // The top five gaps of seven, each a link, and how many more.
    expect(board.gapCount).toBe(7);
    const gaps = section(page, 'Top gaps');
    await expect(gaps.getByRole('link')).toHaveText(board.gaps.map((view) => view.title));
    await expect(gaps.getByText('2 more', { exact: true })).toBeVisible();

    // The open investigation, the waiting proposal and no decision yet on this journey.
    const [investigation] = board.investigations;
    expect(board.investigations).toHaveLength(1);
    expect(investigation?.id).toBe(server.seed.flow.investigationId);
    await expect(
      section(page, 'Open investigations').getByRole('link', {
        name: investigation?.hypothesis ?? '',
      }),
    ).toBeVisible();
    await expect(section(page, 'Open investigations')).toContainText('Owner: Pharmacist');
    const waiting = section(page, 'Decisions waiting').getByRole('link', {
      name: OPEN_PROPOSAL.title,
    });
    await expect(waiting).toHaveAttribute(
      'href',
      `/?proposal=${server.seed.flow.proposalIds.open}`,
    );
    await expect(section(page, 'Decisions waiting')).toContainText('Drafted by Claude');
    await expect(section(page, 'Last decisions')).toHaveText(/^Last decisions\s*None$/);

    // A gap's link opens the grid at level 3, at the gap's element. (The first gap is the extra
    // step, which has no element of its own; its link opens its stage.)
    const first = board.gaps.find((view) => view.gap.elementId !== undefined);
    if (first?.gap.elementId === undefined) {
      throw new Error('No gap on the board has an element.');
    }
    await gaps.getByRole('link', { name: first.title, exact: true }).click();
    await expect(page.locator('.jm-live--open')).toBeVisible();
    await waitForSettled(page, 3);
    expect(urlView(page)).toMatchObject({
      level: 3,
      journeyId,
      elementId: first.gap.elementId,
    });
    await expect(
      page.locator(`.jm-canvas__layer--current [id="jm-element-${first.gap.elementId}"]`),
    ).toHaveClass(/jm-card--expanded/);

    // Back on the board, a merge made as the app makes it shows without a reload.
    await openBoard(page, journeyId);
    const decisionId = await mergeOpenProposal(server);
    const last = section(page, 'Last decisions').getByRole('link', { name: OPEN_PROPOSAL.title });
    await expect(last).toBeVisible();
    await expect(last).toHaveAttribute('href', `/?decision=${decisionId}`);
    await expect(section(page, 'Last decisions')).toContainText('Merged');
    await expect(section(page, 'Last decisions')).toContainText('Version 2');
    await expect(section(page, 'Decisions waiting')).toHaveText(/^Decisions waiting\s*None$/);
    // The branches were on version 1, so with version 2 official there are no gaps (B61).
    await expect(section(page, 'Top gaps')).toHaveText(/^Top gaps\s*None$/);
    const after = await getBoard(server, journeyId);
    await expect(
      page.getByText(`Version 2, released ${dayText(after.official?.releasedAt ?? '')}`),
    ).toBeVisible();
  });

  test('prints on one A4 page for the seed, after a merge, and with a 150-word summary Claude wrote through MCP', async ({
    page,
    server,
    mcp,
  }) => {
    test.setTimeout(90_000);
    const journeyId = server.journeyId;
    await openBoard(page, journeyId);
    await expect(section(page, 'Top gaps').getByRole('link')).toHaveCount(5);
    await expectOnePage(page, 'the seed');

    // After a merge: a decision, a second version, no gaps.
    await mergeOpenProposal(server);
    await expect(section(page, 'Last decisions').getByRole('link')).toHaveCount(1);
    await expectOnePage(page, 'after the merge');

    // With Claude's summary of 150 words, written through the real MCP server.
    expect(SUMMARY_150.split(/\s+/)).toHaveLength(150);
    const claude = await mcp.connect();
    const answer = await claude.call('set_board_narrative', { journeyId, text: SUMMARY_150 });
    expect(answer.isError, answer.text).toBe(false);
    expect(answer.structured?.boardUrl).toBe(`${server.url}${boardPath(journeyId)}`);
    const summary = section(page, 'Summary');
    await expect(summary.getByText(SUMMARY_150, { exact: true })).toBeVisible();
    await expect(summary).toContainText('Written by Claude (claude-code)');
    await expectOnePage(page, 'after the merge, with a 150-word summary');
  });

  test('prints on one A4 page for the seed with a 150-word summary', async ({
    page,
    server,
    mcp,
  }) => {
    const journeyId = server.journeyId;
    const claude = await mcp.connect();
    const answer = await claude.call('set_board_narrative', { journeyId, text: SUMMARY_150 });
    expect(answer.isError, answer.text).toBe(false);
    await openBoard(page, journeyId);
    await expect(section(page, 'Summary').getByText(SUMMARY_150, { exact: true })).toBeVisible();
    await expect(section(page, 'Top gaps').getByRole('link')).toHaveCount(5);
    await expectOnePage(page, 'the seed, with a 150-word summary');
  });

  test('counts the pages of a PDF that needs two as two, so one page is a real reading', async ({
    page,
  }) => {
    // A page of its own, with nothing from the server: two A4 pages tall.
    await page.setContent('<main style="height: 400mm">Two pages tall</main>');
    const pdf = await page.pdf({ format: 'A4', printBackground: true });
    expect(pdfPages(pdf)).toStrictEqual({ objects: 2, count: 2 });
  });

  test.describe('on a phone', () => {
    test.use(PHONE);

    test('doesn’t scroll sideways at 375 px wide, with a summary', async ({
      page,
      server,
      mcp,
    }) => {
      const journeyId = server.journeyId;
      await openBoard(page, journeyId);
      expect(await scrollsSideways(page), 'the seed’s board fits 375 px').toBe(false);
      const claude = await mcp.connect();
      const answer = await claude.call('set_board_narrative', { journeyId, text: SUMMARY_150 });
      expect(answer.isError, answer.text).toBe(false);
      await expect(section(page, 'Summary').getByText(SUMMARY_150, { exact: true })).toBeVisible();
      expect(await scrollsSideways(page), 'the board with a summary fits 375 px').toBe(false);
    });
  });
});
