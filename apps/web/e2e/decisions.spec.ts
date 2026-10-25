import type { Id } from '@journeymapper/model';
import type { Locator, Page } from '@playwright/test';

import {
  appPath,
  elementByTitle,
  laneIdByName,
  openApp,
  stageIdByName,
  waitForSettled,
} from './app.js';
import {
  branchesButton,
  branchesPanel,
  cardsOnCanvas,
  getGaps,
  idsByMark,
  SEED_PLAN,
  versionOf,
} from './branches.js';
import {
  anyMainAction,
  compareBannerText,
  dayText,
  decideForm,
  decisionsButton,
  decisionsOn,
  decisionsPanel,
  decisionsTab,
  getFlow,
  getProposal,
  investigationMarker,
  investigationStatus,
  mainAction,
  officialLine,
  openDecisions,
  openDecisionsTab,
  proposalBannerText,
  proposalView,
  proposedId,
  proposeThroughMcp,
  seedJourneyId,
  viewSection,
  waitingItem,
} from './decisions.js';
import { expect, SEED_NOW, test } from './fixtures.js';
import type { TestServer } from './fixtures.js';
import { cardDomId } from './grid.js';
import { statusArea } from './review.js';

// The decision flow beyond the gate (docs/DECISION-CONTRACT.md 6.2 to 6.7, 8), in the app against
// the seed's flow (7): Claude's open proposal on the frailty pathway, version 2 of the medicines
// journey from a past decision, and an open investigation on the pharmacist's moved check.
//
// - Declining the seed's open proposal with a reason: it leaves Waiting for Decided, and the draft
//   and the versions don't change.
// - Removing a line of a proposal filed through the real MCP server that two other lines need: the
//   app asks first, then removes exactly those three, as the server's proposal shows.
// - An investigation opened from a gap in the Gaps tab: its element's card is marked at levels 1
//   to 3 and says so in its name, the expanded card draws the ring and `Investigating` (a
//   collapsed card draws only its findings since M8), the element's side panel lists it, and the
//   Investigations tab moves it to reporting and closes it. One opened from a decision keeps the
//   proposal waiting, marked `Investigating`.
// - The official line on the medicines journey: version 2, then one change after an edit, its
//   compare with the draft, and a person's proposal to release it from the top bar's main action,
//   which merging makes version 3.

/** The seed's open proposal, Claude's, on the frailty pathway (DECISION-CONTRACT 7). */
const OPEN_PROPOSAL = SEED_PLAN.flow.openProposal;

/** The seed's open proposal's id, as the server loaded it. */
function openProposalId(server: TestServer): Id {
  return server.seed.flow.proposalIds.open;
}

/** The gap's own item in the Gaps tab, by the start of its title: its button and what is below. */
function gapItem(page: Page, title: string): Locator {
  return branchesPanel(page)
    .getByRole('tabpanel', { name: 'Gaps' })
    .getByRole('listitem')
    .filter({ has: page.getByRole('button', { name: new RegExp(`^${title} `) }) });
}

/** The investigation's item in a list of them, by its hypothesis. */
function investigationItem(list: Locator, hypothesis: string): Locator {
  return list.getByRole('listitem').filter({ hasText: hypothesis });
}

test.describe('Deciding in the app', () => {
  test('declining the seed’s open proposal with a reason moves it from Waiting to Decided and changes no draft or version', async ({
    page,
    server,
  }) => {
    const before = await server.state();
    const id = openProposalId(server);
    await openApp(page, appPath(server, 1), 1);
    await expect(decisionsButton(page)).toHaveAccessibleName('Decisions, 1 waiting');

    // Waiting: the one proposal, Claude's.
    await openDecisions(page);
    const item = waitingItem(page, OPEN_PROPOSAL.title);
    await expect(item).toContainText('Drafted by Claude');
    await item.click();
    const view = proposalView(page);
    await expect(view.getByRole('heading', { level: 2, name: OPEN_PROPOSAL.title })).toBeVisible();
    await expect(page.getByText(proposalBannerText(2), { exact: true })).toBeVisible();

    // Decline, with a reason. The button says what it does.
    const decide = decideForm(page);
    await decide.outcome('Decline').check();
    await expect(decide.note).toHaveCount(0);
    const reason = 'The trial was one ward for two weeks. We want a second trial before this.';
    await decide.why.fill(reason);
    await decide.form.getByRole('button', { name: 'Decline proposal', exact: true }).click();

    // Back to Waiting, which is empty now; the status says so.
    await expect(
      statusArea(page).getByText('Declined the proposal.', { exact: true }),
    ).toBeVisible();
    await expect(proposalView(page)).toHaveCount(0);
    await expect(decisionsTab(page, 'Waiting')).toBeVisible();
    await expect(
      decisionsTab(page, 'Waiting').getByText(
        'No decisions waiting. When a gap is ready, ask Claude to turn it into a proposal.',
        { exact: true },
      ),
    ).toBeVisible();
    await expect(decisionsButton(page)).toHaveAccessibleName('Decisions');
    await expect(page.getByText(proposalBannerText(2), { exact: true })).toHaveCount(0);

    // Decided: Declined, first, with the title and the start of the reason.
    const decided = await openDecisionsTab(page, 'Decided');
    const first = decided.getByRole('button').first();
    await expect(first).toContainText('Declined');
    await expect(first).toContainText(OPEN_PROPOSAL.title);
    await expect(first).toContainText(reason);

    // The server: the proposal is decided by one decline, and the draft and the versions are as
    // they were.
    expect((await getProposal(server, id)).status).toBe('decided');
    const decisions = await decisionsOn(server, id);
    expect(decisions).toHaveLength(1);
    expect(decisions[0]).toMatchObject({ outcome: 'decline', rationale: reason });
    expect(await server.state(), 'declining changes neither draft nor version').toStrictEqual(
      before,
    );
  });

  test('removing a line that two others need asks first, then removes exactly those three', async ({
    page,
    server,
    mcp,
  }) => {
    const version = versionOf((await server.state()).state, server.journeyId);
    const snapshot = version.snapshot;
    const returnHome = stageIdByName(snapshot, 'Return home');
    const startVisits = elementByTitle(snapshot, 'Start the home care visits').id;
    const handOver = elementByTitle(snapshot, 'Hand over to home care').id;
    const callFamily = elementByTitle(snapshot, 'Call the family').id;

    // Claude's own proposal: a new step (line 1), two links that need it (lines 2 and 3), and a
    // change to a step that is already there (line 4), which needs nothing.
    const proposed = await proposeThroughMcp(await mcp.connect(), {
      journeyId: server.journeyId,
      title: 'Agree the visit times with the family',
      rationale: 'The family often hears of the first visit late.',
      commands: [
        {
          type: 'addElement',
          element: {
            id: '$agree-times',
            stageId: returnHome,
            laneId: laneIdByName(snapshot, 'Backstage'),
            type: 'action',
            title: 'Agree the visit times with the family',
            ownerRole: 'Home care coordinator',
          },
        },
        { type: 'linkElements', link: { from: handOver, to: '$agree-times', kind: 'flow' } },
        { type: 'linkElements', link: { from: '$agree-times', to: startVisits, kind: 'flow' } },
        {
          type: 'updateElement',
          elementId: callFamily,
          patch: { description: 'The ward calls the family on the day the person goes home.' },
        },
      ],
    });
    const filed = await getProposal(server, proposed.proposalId);
    expect(filed.commands).toHaveLength(4);

    // Claude's link opens proposal mode.
    expect(proposed.reviewUrl).toBe(`${server.url}/?proposal=${proposed.proposalId}`);
    await page.goto(proposed.reviewUrl);
    await expect(page.locator('.jm-live--open')).toBeVisible();
    const view = proposalView(page);
    await expect(
      view.getByRole('heading', { level: 2, name: 'Agree the visit times with the family' }),
    ).toBeVisible();
    await waitForSettled(page, 1);
    const lines = viewSection(view, 'Lines').getByRole('listitem');
    await expect(lines).toHaveCount(4);
    // The grid draws the next version with the new step added and the changed one marked.
    await expect
      .poll(async () => idsByMark(await cardsOnCanvas(page)))
      .toStrictEqual({
        added: [cardDomId(proposedId(proposed, '$agree-times'))],
        changed: [cardDomId(callFamily)],
      });

    // Removing line 1 asks first, naming the two lines that need it. Cancel changes nothing.
    await lines.nth(0).getByRole('button', { name: 'Remove line' }).click();
    const dialog = page.getByRole('dialog', {
      name: 'Remove this line and the 2 lines that need it?',
    });
    await expect(dialog).toContainText('Lines 2 and 3 need line 1, so they go too.');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    expect((await getProposal(server, proposed.proposalId)).commands).toStrictEqual(filed.commands);

    // Again, and confirm: the three go, and the line that needed nothing stays.
    await lines.nth(0).getByRole('button', { name: 'Remove line' }).click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Remove 3 lines', exact: true }).click();
    await expect(view.getByText('Removed 3 lines.', { exact: true })).toBeVisible();
    await expect(lines).toHaveCount(1);
    await expect(lines.first()).toContainText('Call the family');
    await expect
      .poll(async () => (await getProposal(server, proposed.proposalId)).commands, {
        message: 'the server keeps only the fourth line',
      })
      .toStrictEqual([filed.commands[3]]);
    // The grid follows: the new step is gone from the next version, and the changed one is marked.
    await expect
      .poll(async () => idsByMark(await cardsOnCanvas(page)))
      .toStrictEqual({ changed: [cardDomId(callFamily)] });
  });
});

test.describe('Investigations', () => {
  test('one opened from a gap marks its step at levels 1 to 3, shows in its side panel, and moves to reporting and closed from the Investigations tab', async ({
    page,
    server,
  }) => {
    test.setTimeout(90_000);
    const title = 'Book transport to the clinic';
    const draft = await server.draft();
    const element = elementByTitle(draft, title);
    const { gaps } = await getGaps(server);
    const gap = gaps.find((view) => view.gap.elementId === element.id);
    if (gap === undefined) {
      throw new Error(`The seed has no gap on "${title}".`);
    }
    const hypothesis = 'We think the transport is booked late because no one owns the booking.';

    // The Gaps tab: the gap's own button opens the form below it, with focus in the hypothesis.
    await openApp(page, appPath(server, 1), 1);
    await branchesButton(page).click();
    await branchesPanel(page).getByRole('tab', { name: 'Gaps' }).click();
    const item = gapItem(page, title);
    await item.getByRole('button', { name: 'Open an investigation', exact: true }).click();
    const form = item.getByRole('form', { name: 'Open an investigation' });
    await expect(form).toBeVisible();
    await expect(form).toContainText(`About: ${title}, ${gap.stageName}`);
    const hypothesisBox = form.getByRole('textbox', { name: 'Hypothesis' });
    await expect(hypothesisBox).toBeFocused();
    await hypothesisBox.fill(hypothesis);
    await form.getByRole('textbox', { name: 'Owner role' }).fill('Transport coordinator');
    await form.getByLabel('Due date').fill('2026-11-03');
    await form.getByRole('button', { name: 'Open investigation', exact: true }).click();
    await expect(item.getByText('Opened an investigation.', { exact: true })).toBeVisible();
    await expect(form).toHaveCount(0);

    // The server: an open investigation on the gap and its element, due that day.
    const opened = (await getFlow(server)).investigations.filter(
      (investigation) => investigation.hypothesis === hypothesis,
    );
    expect(opened).toHaveLength(1);
    const [investigation] = opened;
    const investigationId = investigation?.id ?? '';
    expect(investigation).toMatchObject({
      journeyId: server.journeyId,
      gapId: gap.gap.id,
      elementId: element.id,
      ownerRole: 'Transport coordinator',
      status: 'open',
      dueAt: '2026-11-03T00:00:00.000Z',
    });

    // Levels 1 and 2: the card is marked as investigating and its name says so; a collapsed card
    // draws one marker only, its findings, so the tag waits for the expanded card
    // (VISUAL-CONTRACT 5.2).
    const card = page.locator(`.jm-canvas__layer--current [id="${cardDomId(element.id)}"]`);
    await expect
      .poll(() => investigationMarker(page, element.id))
      .toStrictEqual({ investigating: true, tag: null });
    await expect(card).toHaveAccessibleName(/, under investigation$/);
    await openApp(page, appPath(server, 2, { stageId: element.stageId }), 2);
    await expect
      .poll(() => investigationMarker(page, element.id))
      .toStrictEqual({ investigating: true, tag: null });
    await expect(card).toHaveAccessibleName(/, under investigation$/);

    // Level 3: the expanded card draws the ring and the word.
    await openApp(page, appPath(server, 3, { stageId: element.stageId, elementId: element.id }), 3);
    await expect
      .poll(() => investigationMarker(page, element.id))
      .toStrictEqual({ investigating: true, tag: { ring: true, word: 'Investigating' } });
    await expect(card).toHaveAccessibleName(/, under investigation$/);

    // The element's side panel lists it, with its words.
    const details = page.getByRole('complementary', { name: 'Details' });
    const listed = details.getByRole('region', { name: 'Investigations' });
    await expect(listed).toBeVisible();
    const here = investigationItem(listed, hypothesis);
    await expect(here).toContainText('Owner: Transport coordinator');
    await expect(here).toContainText('Due 3 Nov 2026');
    await expect(here.locator('.jm-investigation-item__status')).toHaveText('Open');

    // The Investigations tab: mark it as reporting, then close it.
    const tab = await openDecisionsTab(page, 'Investigations');
    const row = investigationItem(tab, hypothesis);
    await expect(row).toContainText(title);
    await row.getByRole('button', { name: 'Mark as reporting' }).click();
    await expect(row.locator('.jm-investigation-item__status')).toHaveText('Reporting');
    await expect.poll(() => investigationStatus(server, investigationId)).toBe('reporting');
    await expect(row.getByRole('button', { name: 'Mark as reporting' })).toHaveCount(0);
    await row.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(row.locator('.jm-investigation-item__status')).toHaveText('Closed');
    await expect.poll(() => investigationStatus(server, investigationId)).toBe('closed');
    // Closed, it has no status buttons left: only its hypothesis, which goes to its step.
    await expect(row.getByRole('button')).toHaveText([hypothesis]);

    // Closed, the step carries no marker.
    await decisionsButton(page).click();
    await expect(decisionsPanel(page)).toHaveCount(0);
    await expect
      .poll(() => investigationMarker(page, element.id))
      .toStrictEqual({ investigating: false, tag: null });
    await expect(card).not.toHaveAccessibleName(/, under investigation$/);
  });

  test('one opened from a decision keeps the proposal waiting, marked Investigating', async ({
    page,
    server,
  }) => {
    const id = openProposalId(server);
    const draft = await server.draft();
    const step = elementByTitle(draft, 'Draft the call summary');
    const before = await server.state();

    await openApp(page, appPath(server, 1), 1);
    await openDecisions(page);
    await waitingItem(page, OPEN_PROPOSAL.title).click();
    const view = proposalView(page);
    await expect(view.getByRole('heading', { level: 2, name: OPEN_PROPOSAL.title })).toBeVisible();

    // Investigate first: the form asks for the hypothesis, the owner and, optionally, the step.
    const decide = decideForm(page);
    await decide.outcome('Investigate first').check();
    await decide.why.fill('We want to see how often the summaries are corrected first.');
    await decide.hypothesis.fill('We think most summaries need a correction before they are used.');
    await decide.ownerRole.fill('Duty nurse');
    await decide.form.getByRole('combobox', { name: 'Step' }).selectOption({ label: step.title });
    await decide.form.getByRole('button', { name: 'Open investigation', exact: true }).click();
    await expect(
      statusArea(page).getByText('Opened an investigation.', { exact: true }),
    ).toBeVisible();

    // The proposal stays open, in the panel and on the grid, now standing as Investigating.
    await expect(view.getByText('Investigating', { exact: true })).toBeVisible();
    await expect(view.getByRole('button', { name: 'Open the decision' })).toBeVisible();
    await expect(page.getByText(proposalBannerText(2), { exact: true })).toBeVisible();
    await view.getByRole('button', { name: 'Back to decisions' }).click();
    const item = waitingItem(page, OPEN_PROPOSAL.title);
    await expect(item).toContainText('Investigating');
    await expect(decisionsButton(page)).toHaveAccessibleName('Decisions, 1 waiting');

    // The server: the proposal is open, with one decision that opened the investigation on the
    // step; nothing else changed.
    expect((await getProposal(server, id)).status).toBe('open');
    const decisions = await decisionsOn(server, id);
    expect(decisions).toHaveLength(1);
    const [decision] = decisions;
    expect(decision?.outcome).toBe('investigate');
    const investigation = (await getFlow(server)).investigations.find(
      (entry) => entry.id === decision?.investigationId,
    );
    expect(investigation).toMatchObject({
      journeyId: server.journeyId,
      elementId: step.id,
      ownerRole: 'Duty nurse',
      status: 'open',
    });
    expect(await server.state(), 'investigating changes neither draft nor version').toStrictEqual(
      before,
    );
  });
});

test.describe('The official line', () => {
  test('on the medicines journey: version 2, an edit not released yet, its changes, and a proposal to release it that merges into version 3', async ({
    page,
    server,
  }) => {
    test.setTimeout(90_000);
    const journeyId = seedJourneyId(server, 'medicines');
    const version2 = versionOf((await server.state()).state, journeyId);
    expect(version2.number).toBe(2);
    expect(version2.decisionId).toBe(server.seed.flow.decisionId);

    // The draft matches version 2, released by the seed's past decision.
    await openApp(page, appPath(server, 1, { journeyId }), 1);
    const line = officialLine(page);
    await expect(line).toHaveText(
      `Official: version 2, released ${dayText(SEED_NOW)}. The draft matches version 2.`,
    );
    await expect(line.getByRole('button')).toHaveCount(0);
    await expect(anyMainAction(page), 'no main action while the draft matches').toHaveCount(0);

    // An edit from outside: one change not released yet.
    const decide = elementByTitle(await server.draft(journeyId), 'Decide what stays');
    const posted = await server.post(journeyId, [
      {
        type: 'updateElement',
        elementId: decide.id,
        patch: { description: 'The GP and the pharmacist decide together, on the same call.' },
      },
    ]);
    expect(posted.status, JSON.stringify(posted.body)).toBe(200);
    await expect(line).toContainText('The draft has 1 change not released yet.');

    // Show changes: version 2 compared with the draft, the changed step marked.
    await line.getByRole('button', { name: 'Show changes' }).click();
    await expect(page.getByText(compareBannerText(2, null), { exact: true })).toBeVisible();
    await waitForSettled(page, 1);
    const search = new URL(page.url()).searchParams;
    expect(search.get('from')).toBe(version2.id);
    expect(search.get('to')).toBe('draft');
    await expect
      .poll(async () => idsByMark(await cardsOnCanvas(page)))
      .toStrictEqual({ changed: [cardDomId(decide.id)] });
    await expect(line, 'the line is for the plain grid only').toHaveCount(0);
    await page
      .getByRole('region', { name: compareBannerText(2, null) })
      .getByRole('button', { name: 'Close', exact: true })
      .click();
    await expect(line).toContainText('The draft has 1 change not released yet.');

    // Propose release, the top bar's one primary button: the Waiting tab's form, filed as a
    // person's proposal, which opens.
    const propose = mainAction(page, 'Propose release');
    await expect(propose).toHaveClass(/jm-button--primary/);
    await expect(anyMainAction(page)).toHaveCount(1);
    await propose.click();
    const release = decisionsTab(page, 'Waiting').getByRole('form', {
      name: 'Propose releasing the draft',
    });
    await expect(
      release.getByRole('heading', { name: 'Propose releasing the draft' }),
    ).toBeFocused();
    await expect(release).toContainText(
      `The draft of ${version2.snapshot.journey.name} has changes not in version 2.`,
    );
    await expect(release.getByRole('textbox', { name: 'Title' })).toHaveValue(
      'Release the draft changes',
    );
    await release
      .getByRole('textbox', { name: 'Why' })
      .fill('The GP and the pharmacist now decide on the same call.');
    await release.getByRole('button', { name: 'File proposal', exact: true }).click();

    const view = proposalView(page);
    await expect(
      view.getByRole('heading', { level: 2, name: 'Release the draft changes' }),
    ).toBeVisible();
    await expect(view).toContainText('From you');
    await expect(page.getByText(proposalBannerText(3), { exact: true })).toBeVisible();
    await expect(viewSection(view, 'Released with it')).toContainText(
      "The draft has 1 change that isn't in version 2 yet. Merging releases it too.",
    );
    await expect(viewSection(view, 'Lines')).toContainText(
      "This proposal has no lines of its own. Merging releases the draft's changes.",
    );
    const filed = (await getFlow(server, journeyId)).proposals.find(
      (proposal) => proposal.status === 'open' && proposal.title === 'Release the draft changes',
    );
    expect(filed?.source).toMatchObject({ kind: 'person' });
    expect(filed?.commands).toStrictEqual([]);

    // Merge it: version 3.
    const form = decideForm(page);
    await form.why.fill('The change is how the work is done now.');
    await form.form.getByRole('button', { name: 'Merge and release version 3' }).click();
    await page
      .getByRole('dialog', { name: 'Merge this proposal and release version 3?' })
      .getByRole('button', { name: 'Merge and release version 3' })
      .click();
    await expect(statusArea(page).getByText('Released version 3.', { exact: true })).toBeVisible();

    const after = await server.state();
    const version3 = versionOf(after.state, journeyId);
    expect(version3.number).toBe(3);
    expect(version3.snapshot).toStrictEqual(after.state.journeys[journeyId]?.draft);
    const [decision] = await decisionsOn(server, filed?.id ?? '');
    expect(version3.decisionId).toBe(decision?.id);
    await expect(line).toHaveText(
      `Official: version 3, released ${dayText(version3.releasedAt)}. The draft matches version 3.`,
    );
  });
});
