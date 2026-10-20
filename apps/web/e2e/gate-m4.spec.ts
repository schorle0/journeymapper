import {
  branchOverlay,
  layoutGrid,
  LEVEL_METRICS,
  LOCAL_USER,
  routeConnectors,
} from '@journeymapper/model';
import type { Id } from '@journeymapper/model';

import { appPath, openApp, waitForSettled } from './app.js';
import {
  cardsOnCanvas,
  getBranch,
  getGaps,
  idsByMark,
  SHARED_SEED_KEYS,
  versionOf,
} from './branches.js';
import {
  compareBannerText,
  decideForm,
  decisionsButton,
  decisionsOn,
  decisionsTab,
  decisionView,
  drawnLines,
  getDecision,
  getProposal,
  LOOP_OPTIONS,
  openDecisions,
  openDecisionsTab,
  pathData,
  PHARMACY_PLACEHOLDER,
  PHARMACY_PROPOSAL,
  PHARMACY_TITLE,
  proposalBannerText,
  proposalView,
  proposedId,
  proposePharmacy,
  viewSection,
  waitForDecisionsWaiting,
} from './decisions.js';
import { expect, test } from './fixtures.js';
import { cardDomId } from './grid.js';
import { applied, LIVE_LIMIT_MS, statusArea } from './review.js';

// The M4 gate, end to end (docs/DECISION-CONTRACT.md 8): "Three shared branches become a proposal
// that you merge" and "The new version shows the change and links to its decision", through the
// real MCP server and no model. Claude's part is played by the MCP package's fixture: `list_gaps`
// finds the three branches behind the pharmacy gap, and `propose_change` files the fixture's
// commands with those branches as the source. Then, in the app:
//
// - The Decisions badge counts it within a second, timed from the moment the MCP call returned.
//   It is first in Waiting, with the three roles it came from.
// - Proposal mode draws version 2 with the added step marked; the panel shows the three
//   accounts, the impact and no conflicts. The person merges it with a rationale and the loop the
//   model suggests (double), and confirms.
// - The server then holds what the model says a merge gives: the draft is `applyAll` of the draft
//   before with the proposal's commands, version 2 is that draft and names the decision, the three
//   branches are merged and the pharmacy gap is gone.
// - The Versions tab shows version 2 linked to its decision. Its compare with version 1 marks
//   exactly what the fixture created, the step and its link, by the ids the server gave them:
//   nothing else on the level is marked. The decision view shows the rationale and opens version 2.

/** Why the person merges. */
const RATIONALE =
  'Three people who do this work each ring the pharmacy before the visits start. The map should say so.';

test('three shared branches become a proposal through the MCP server, which the person merges into version 2, linked to its decision', async ({
  page,
  server,
  mcp,
}) => {
  test.setTimeout(120_000);
  const journeyId = server.journeyId;
  const start = await server.state();
  const version1 = versionOf(start.state, journeyId);
  const draftBefore = await server.draft();

  // The grid at level 1. The seed's own open proposal, Claude's, is already waiting.
  await openApp(page, appPath(server, 1), 1);
  await expect(decisionsButton(page)).toHaveAccessibleName('Decisions, 1 waiting');

  // Claude reads the gaps and files the fixture from the three branches behind the pharmacy gap.
  const claude = await mcp.connect();
  const { proposed, gap } = await proposePharmacy(claude, journeyId);
  const sharedIds = SHARED_SEED_KEYS.map((key) => server.seed.branchIds[key]);
  expect(gap.reachedThreshold, 'the pharmacy gap is ready for a proposal').toBe(true);
  expect(gap.gap.branchIds.toSorted()).toStrictEqual(sharedIds.toSorted());
  expect(proposed.answer.text.split('\n')[0]).toBe(
    `Filed a proposal with 2 lines for '${version1.snapshot.journey.name}'. ` +
      `A person decides on it in the app: ${proposed.reviewUrl}`,
  );

  // The badge counts it within a second.
  const elapsed = await waitForDecisionsWaiting(page, 2, proposed.returnedAt, 'Gate');
  expect(elapsed).toBeLessThan(LIVE_LIMIT_MS);

  // Filing changed neither the draft nor a version; the three branches are now proposed.
  expect(await server.state(), 'propose_change changes neither draft nor version').toStrictEqual(
    start,
  );
  for (const id of gap.gap.branchIds) {
    expect((await getBranch(server, id)).status, id).toBe('proposed');
  }
  const proposal = await getProposal(server, proposed.proposalId);
  expect(proposal).toMatchObject({
    journeyId,
    baseVersionId: version1.id,
    title: PHARMACY_PROPOSAL.title,
    source: { kind: 'branches', branchIds: gap.gap.branchIds },
    status: 'open',
  });
  // What the fixture creates, by the ids the server gave it: the step and the link from it.
  const createdElement = proposedId(proposed, PHARMACY_PLACEHOLDER);
  const [addCommand, linkCommand] = proposal.commands;
  if (addCommand?.type !== 'addElement' || linkCommand?.type !== 'linkElements') {
    throw new Error('Expected the fixture to be an addElement and a linkElements.');
  }
  expect(addCommand.element.id).toBe(createdElement);
  expect(linkCommand.link.from).toBe(createdElement);
  const createdLink = linkCommand.link.id;

  // Waiting: the new proposal comes first, from the three branches, by their roles.
  await openDecisions(page);
  const waiting = decisionsTab(page, 'Waiting').getByRole('button');
  await expect(waiting).toHaveCount(2);
  await expect(waiting.first()).toContainText(PHARMACY_PROPOSAL.title);
  await expect(waiting.first()).toContainText(`From 3 branches: ${gap.roles.join(', ')}`);

  // Open it: proposal mode draws version 2 with the added step, read-only.
  await waiting.first().click();
  const view = proposalView(page);
  await expect(
    view.getByRole('heading', { level: 2, name: PHARMACY_PROPOSAL.title }),
  ).toBeVisible();
  await expect(page.getByText(proposalBannerText(2), { exact: true })).toBeVisible();
  await waitForSettled(page, 1);
  expect(new URL(page.url()).searchParams.get('proposal')).toBe(proposed.proposalId);
  await expect(page.locator('.jm-canvas')).toHaveAttribute('data-readonly', 'true');
  await expect
    .poll(async () => idsByMark(await cardsOnCanvas(page)), {
      message: 'proposal mode marks exactly the added step',
    })
    .toStrictEqual({ added: [cardDomId(createdElement)] });
  await expect(page.locator(`[id="${cardDomId(createdElement)}"]`)).toHaveAccessibleName(
    /, added by the proposal$/,
  );

  // The panel: the three accounts, each under its role; the impact; no conflicts; two lines.
  const accounts = viewSection(view, 'Accounts behind it');
  await expect(accounts.locator('summary')).toHaveText(gap.roles);
  for (const [index, id] of gap.gap.branchIds.entries()) {
    const branch = await getBranch(server, id);
    await accounts.locator('summary').nth(index).click();
    await expect(accounts.getByText(branch.account.text, { exact: true })).toBeVisible();
  }
  const changes = viewSection(view, 'What it changes');
  await expect(changes.getByText('Stages: Return home', { exact: true })).toBeVisible();
  await expect(changes.getByText(/^Steps: /)).toContainText(PHARMACY_TITLE);
  await expect(viewSection(view, 'Conflicts')).toHaveCount(0);
  const lines = viewSection(view, 'Lines').getByRole('listitem');
  const mcpLines = proposed.answer.structured?.lines as { line: number; text: string }[];
  await expect(lines).toHaveCount(mcpLines.length);
  for (const [index, line] of mcpLines.entries()) {
    await expect(lines.nth(index)).toContainText(`${line.line}. ${line.text}`);
  }
  await expect(lines.getByText('Conflict', { exact: true })).toHaveCount(0);

  // Decide: merge, the default, with a rationale and the suggested loop; the note is the title.
  const decide = decideForm(page);
  await expect(decide.outcome('Merge into version 2')).toBeChecked();
  await expect(
    decide.form.getByText('Suggested: double loop, because steps change.', { exact: true }),
  ).toBeVisible();
  await expect(decide.loop(LOOP_OPTIONS.double)).toBeChecked();
  await expect(decide.note).toHaveValue(PHARMACY_PROPOSAL.title);
  await decide.why.fill(RATIONALE);
  await decide.form.getByRole('button', { name: 'Merge and release version 2' }).click();

  // It asks first.
  const dialog = page.getByRole('dialog', {
    name: 'Merge this proposal and release version 2?',
  });
  await expect(dialog).toContainText('People and agents reading the official version get it.');
  expect(await server.state(), 'nothing is merged before the person confirms').toStrictEqual(start);
  await dialog.getByRole('button', { name: 'Merge and release version 2' }).click();
  await expect(statusArea(page).getByText('Released version 2.', { exact: true })).toBeVisible();
  await expect(proposalView(page)).toHaveCount(0);
  await expect(decisionsButton(page)).toHaveAccessibleName('Decisions, 1 waiting');
  await expect(decisionsButton(page)).toBeFocused();
  await waitForSettled(page, 1);
  expect(new URL(page.url()).searchParams.get('proposal')).toBeNull();

  // The server: the draft is the draft before with the proposal's commands, and version 2 is it.
  const after = await server.state();
  const draft = after.state.journeys[journeyId]?.draft;
  expect(draft, 'the draft after the merge').toStrictEqual(applied(draftBefore, proposal.commands));
  const version2 = versionOf(after.state, journeyId);
  expect(version2.number).toBe(2);
  expect(version2.snapshot).toStrictEqual(draft);
  expect(version2.note).toBe(PHARMACY_PROPOSAL.title);
  const decisions = await decisionsOn(server, proposed.proposalId);
  expect(decisions).toHaveLength(1);
  const [decision] = decisions;
  if (decision === undefined) {
    throw new Error('The merge wrote no decision.');
  }
  expect(decision).toMatchObject({
    outcome: 'merge',
    rationale: RATIONALE,
    loop: 'double',
    decidedBy: [LOCAL_USER.userId],
    versionId: version2.id,
  });
  expect(version2.decisionId).toBe(decision.id);
  expect((await getProposal(server, proposed.proposalId)).status).toBe('decided');
  for (const id of gap.gap.branchIds) {
    expect((await getBranch(server, id)).status, id).toBe('merged');
  }
  // The pharmacy gap is gone. So is every other: the branches were on version 1 (B61).
  const gapsAfter = await getGaps(server);
  expect(gapsAfter.versionId).toBe(version2.id);
  expect(gapsAfter.gaps.map((view) => view.title)).not.toContain(PHARMACY_TITLE);
  expect(gapsAfter.gaps).toStrictEqual([]);

  // The Versions tab: version 2, merged by the decision; version 1 without one.
  const versions = await openDecisionsTab(page, 'Versions');
  const items = versions.getByRole('listitem');
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText('Version 2');
  await expect(items.nth(0)).toContainText(PHARMACY_PROPOSAL.title);
  const merged = items
    .nth(0)
    .getByRole('button', { name: `Merged: ${PHARMACY_PROPOSAL.title}`, exact: true });
  await expect(merged).toBeVisible();
  await expect(items.nth(1)).toContainText('Version 1');
  await expect(items.nth(1)).toContainText('Released without a decision');
  await expect(items.nth(1).getByRole('button', { name: 'Show changes' })).toHaveCount(0);

  // Show changes: version 1 compared with version 2 marks exactly the step and the link the
  // fixture created, and nothing else.
  await items.nth(0).getByRole('button', { name: 'Show changes' }).click();
  await expect(page.getByText(compareBannerText(1, 2), { exact: true })).toBeVisible();
  await waitForSettled(page, 1);
  const search = new URL(page.url()).searchParams;
  expect(search.get('from')).toBe(version1.id);
  expect(search.get('to')).toBe(version2.id);
  await expect
    .poll(async () => idsByMark(await cardsOnCanvas(page)), {
      message: 'the compare marks exactly the created step',
    })
    .toStrictEqual({ added: [cardDomId(createdElement)] });
  await expect(page.locator(`[id="${cardDomId(createdElement)}"]`)).toHaveAccessibleName(
    /, added in this version$/,
  );
  await expect(
    page.locator(
      '.jm-canvas__layer--current [data-entity="stage"][data-mark], ' +
        '.jm-canvas__layer--current [data-entity="lane"][data-mark]',
    ),
  ).toHaveCount(0);
  // Connectors carry no id, so each drawn line is named by its path, routed as the canvas
  // routes the compare's overlay; which line is marked is checked against the created link.
  const display = branchOverlay(version1.snapshot, version2.snapshot).display;
  const routes = routeConnectors(
    layoutGrid(display, { metrics: LEVEL_METRICS[1] }),
    Object.values(display.links),
  );
  const linkOfPath = new Map<string, Id[]>();
  for (const route of routes) {
    const d = pathData(route.points);
    linkOfPath.set(d, [...(linkOfPath.get(d) ?? []), route.linkId]);
  }
  const drawn = await drawnLines(page);
  expect(drawn).toHaveLength(routes.length);
  const linksByMark: Record<string, Id[]> = {};
  for (const line of drawn) {
    const named = linkOfPath.get(line.d) ?? [];
    expect(named, `one link is drawn as ${line.d}`).toHaveLength(1);
    if (line.mark !== null) {
      (linksByMark[line.mark] ??= []).push(named[0] ?? '');
    }
  }
  expect(linksByMark, 'the compare marks exactly the created link').toStrictEqual({
    added: [createdLink],
  });

  // The decision, from its version: what it did, why, and a way back to version 2's changes.
  await decisionsTab(page, 'Versions')
    .getByRole('button', { name: `Merged: ${PHARMACY_PROPOSAL.title}`, exact: true })
    .click();
  const decided = decisionView(page);
  await expect(
    decided.getByRole('heading', { level: 2, name: 'Merged into version 2' }),
  ).toBeVisible();
  await expect(viewSection(decided, 'Why')).toContainText(RATIONALE);
  await expect(decided).toContainText('Double loop');
  await expect(viewSection(decided, 'Proposal')).toContainText(PHARMACY_PROPOSAL.title);
  expect(new URL(page.url()).searchParams.get('decision')).toBe(decision.id);
  // A merge's decision compares its version with the one before on the grid.
  await expect(page.getByText(compareBannerText(1, 2), { exact: true })).toBeVisible();
  const fromServer = await getDecision(server, decision.id);
  expect(fromServer.version?.id).toBe(version2.id);
  const toVersion = viewSection(decided, 'Version').getByRole('button', {
    name: 'Version 2',
    exact: true,
  });
  await toVersion.click();
  await expect(decisionsTab(page, 'Versions')).toBeVisible();
  await expect(page.getByText(compareBannerText(1, 2), { exact: true })).toBeVisible();
  await expect
    .poll(() => {
      const params = new URL(page.url()).searchParams;
      return [params.get('from'), params.get('to')];
    })
    .toStrictEqual([version1.id, version2.id]);
});
