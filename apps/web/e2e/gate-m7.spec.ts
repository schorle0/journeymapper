import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { audit, checkInvariants, isStale, LOCAL_USER } from '@journeymapper/model';
import type { AuditFinding, Id, JourneySnapshot, Source } from '@journeymapper/model';

import { appPath, boxById, centreOf, elementByTitle, openApp, waitForSettled } from './app.js';
import {
  addSourceButton,
  AGENTS_FILE,
  auditButton,
  auditPanel,
  auditSentence,
  auditThroughMcp,
  cardSources,
  checkButton,
  chooseSourceAction,
  expectAuditShown,
  expectCheckedBetween,
  expectSourcesShown,
  findingButton,
  FIRST_CALL,
  firstToFix,
  GUIDE_FILE,
  guideToolNames,
  MARKETPLACE_FILE,
  MCPB_FILE,
  named,
  nowIso,
  openAudit,
  readAuditPanel,
  readJsonFile,
  readZip,
  REPO_FOLDER,
  sourceByLabel,
  sourceForm,
  sourceMore,
  sourcesOf,
  sourcesSection,
  STALE_SOURCE,
  STALE_STEP,
  tierCounts,
} from './context.js';
import { depthUrl, detailsPanel, openAt, stepPath, waitForLevel } from './depth.js';
import { expect, test } from './fixtures.js';
import { cardDomId } from './grid.js';
import {
  applied,
  idOf,
  inboxItem,
  lineLabels,
  openInbox,
  reviewPanel,
  statusArea,
  suggestThroughMcp,
  waitForWaiting,
} from './review.js';

// The M7 gate, end to end (docs/CONTEXT-CONTRACT.md, the gate and 6), with the real pieces: the
// built app and server in a browser, and the built MCP server over stdio playing Claude's part,
// with no model.
//
// 1. Sources: a person adds, edits, marks as checked and removes a step's sources in the side
//    panel at level 3, each one command the server holds, and Ctrl + Z restores a removed one;
//    Claude adds one and renames one through a suggestion that the person accepts; the seed's
//    source unchecked for 150 days is flagged in the panel and on the expanded card.
// 2. The audit: the Audit button counts tiers 1 and 2 and the panel lists every finding in the
//    model's order with its fix, both held against the model's `audit` of the server's draft;
//    the stale source's finding leads to its step at level 3, selected, and goes once the source
//    is marked as checked, live. `audit_blueprint` gives the same findings, named, in the same
//    order as the model and the app.
// 3. The install artefacts `pnpm build` writes, as far as a test can: the Desktop extension
//    carries the server's version and the same bundle the Claude Code plugin points at.
// 4. The agent guide is served at `/journeymapper.md` exactly as the repo has it, with the
//    contract's content type, `AGENTS.md` points to it, and its tools are the MCP server's.

/** A source the person adds: a plain location, which shows as text rather than a link. */
const ADDED = {
  label: 'Ward discharge checklist',
  url: 'Ward 7 office > Discharge folder > Checklist',
  system: 'Paper file',
};

/** The system the person then gives it. */
const EDITED_SYSTEM = 'Shared drive';

/** Claude's suggestion: a source it read about, and a clearer name for one already there. */
const CLAUDE_SOURCE = {
  label: 'Out-of-hours call rota',
  url: 'https://example.org/care-navigation/out-of-hours-rota',
  system: 'SharePoint',
};
const RENAMED_FROM = 'Call-handling guide';
const RENAMED_TO = 'Call-handling guide for care navigators';

/** The lines the model writes for Claude's two commands (describe.ts). */
const CLAUDE_LINES = [
  `Add the source '${CLAUDE_SOURCE.label}' to '${FIRST_CALL}'`,
  `Change the source '${RENAMED_FROM}' on '${FIRST_CALL}'`,
];

/** A copy of a draft with one step's sources replaced: nothing else may differ. */
function withSources(draft: JourneySnapshot, elementId: Id, sources: Source[]): JourneySnapshot {
  const copy = structuredClone(draft);
  const element = copy.elements[elementId];
  if (element === undefined) {
    throw new Error(`The draft has no element ${elementId}.`);
  }
  if (sources.length === 0) {
    delete element.sources;
  } else {
    element.sources = sources;
  }
  return copy;
}

/** The one source a list has with this id. */
function sourceWithId(sources: readonly Source[], id: Id): Source {
  const source = sources.find((candidate) => candidate.id === id);
  if (source === undefined) {
    throw new Error(`No source has the id ${id}.`);
  }
  return source;
}

test.describe('Gate 1: sources on steps', () => {
  test('a person adds, edits, checks and removes sources at level 3, Ctrl + Z restores one, and the stale one is flagged', async ({
    page,
    server,
  }) => {
    test.setTimeout(90_000);
    const draft = await server.draft();
    const step = elementByTitle(draft, STALE_STEP);
    const stale = sourceByLabel(draft, step.id, STALE_SOURCE);
    // The seed's stale source: checked more than 90 days ago, kept on a web address.
    expect(isStale(stale.freshness, nowIso()), 'the seed source is stale').toBe(true);
    expect(stale.url?.startsWith('https://')).toBe(true);

    const opened = Date.now();
    await openAt(page, stepPath(server, 3, step), 3);
    await expect(
      detailsPanel(page).getByRole('heading', { name: `Element: ${STALE_STEP}` }),
    ).toBeVisible();
    await expect(page.locator(`[id="${cardDomId(step.id)}"]`)).toHaveClass(/jm-card--expanded/);

    // Flagged: the panel and the expanded card list the step's sources as the server holds them,
    // the stale one with the warning in words, its label a link that opens in a new tab.
    const seeded = await expectSourcesShown(page, server, step.id);
    expect(seeded).toStrictEqual(sourcesOf(draft, step.id));
    const staleItem = sourcesSection(page).locator(`li[data-source-id="${stale.id}"]`);
    await expect(staleItem.locator('.jm-freshness__warning')).toHaveText(
      'Not verified for 90 days',
    );
    await expect(cardSources(page, step.id).locator('.jm-freshness__warning')).toHaveText(
      'Not verified for 90 days',
    );
    const link = staleItem.getByRole('link', { name: STALE_SOURCE, exact: true });
    await expect(link).toHaveAttribute('href', stale.url ?? '');
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');

    // Add source: one addSource, at the end, checked now by the local user; the form closes and
    // the focus goes back to Add source. A plain location shows as text after the label.
    let seq = await server.seq();
    await addSourceButton(page).click();
    const add = sourceForm(page, 'Add source');
    await expect(add.label).toBeFocused();
    await add.label.fill(ADDED.label);
    await add.location.fill(ADDED.url);
    await add.system.fill(ADDED.system);
    await add.submit.click();
    await server.waitForSeq(seq + 1);
    expect(await server.seq(), 'one command').toBe(seq + 1);
    let after = await server.draft();
    const withAdded = sourcesOf(after, step.id);
    expect(withAdded).toHaveLength(seeded.length + 1);
    expect(withAdded.slice(0, -1)).toStrictEqual(seeded);
    const added = withAdded.at(-1);
    if (added === undefined) {
      throw new Error('The step has no added source.');
    }
    expect(added).toStrictEqual({ id: added.id, ...ADDED, freshness: added.freshness });
    expect(added.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expectCheckedBetween(added.freshness, opened, Date.now(), LOCAL_USER);
    expect(after).toStrictEqual(withSources(draft, step.id, withAdded));
    await expect(add.form).toHaveCount(0);
    await expect(addSourceButton(page)).toBeFocused();
    await expectSourcesShown(page, server, step.id);
    const addedItem = sourcesSection(page).locator(`li[data-source-id="${added.id}"]`);
    await expect(addedItem.getByRole('link')).toHaveCount(0);
    await expect(addedItem.locator('.jm-source__location')).toHaveText(ADDED.url);

    // Edit, from the source's `···` menu: the form starts with what the source holds; changing
    // the system sends one updateSource with that field alone, and the focus goes back to `···`.
    seq = await server.seq();
    await chooseSourceAction(page, 'Edit', ADDED.label);
    const edit = sourceForm(page, 'Edit source');
    await expect(edit.label).toBeFocused();
    await expect(edit.label).toHaveValue(ADDED.label);
    await expect(edit.location).toHaveValue(ADDED.url);
    await expect(edit.system).toHaveValue(ADDED.system);
    await edit.system.fill(EDITED_SYSTEM);
    await edit.submit.click();
    await server.waitForSeq(seq + 1);
    expect(await server.seq(), 'one command').toBe(seq + 1);
    after = await server.draft();
    const edited: Source = { ...added, system: EDITED_SYSTEM };
    expect(after).toStrictEqual(withSources(draft, step.id, [...seeded, edited]));
    await expect(edit.form).toHaveCount(0);
    await expect(sourceMore(page, ADDED.label)).toBeFocused();
    await expectSourcesShown(page, server, step.id);

    // Mark as checked, on the stale one: only its freshness changes, to now, by the local user,
    // and the warning goes from the panel and the card.
    seq = await server.seq();
    await checkButton(page, STALE_SOURCE).click();
    await server.waitForSeq(seq + 1);
    expect(await server.seq(), 'one command').toBe(seq + 1);
    after = await server.draft();
    const checked = sourceWithId(sourcesOf(after, step.id), stale.id);
    expect({ ...checked, freshness: stale.freshness }).toStrictEqual(stale);
    expectCheckedBetween(checked.freshness, opened, Date.now(), LOCAL_USER);
    expect(isStale(checked.freshness, nowIso())).toBe(false);
    const checkedSources = seeded.map((source) => (source.id === stale.id ? checked : source));
    expect(after).toStrictEqual(withSources(draft, step.id, [...checkedSources, edited]));
    await expectSourcesShown(page, server, step.id);
    await expect(staleItem.locator('.jm-freshness__warning')).toHaveCount(0);
    await expect(cardSources(page, step.id).locator('.jm-freshness__warning')).toHaveCount(0);
    await expect(checkButton(page, STALE_SOURCE)).toBeFocused();

    // Remove, from the `···` menu, asks first, then sends one removeSource; the focus goes to the
    // `···` of the source that is left.
    const beforeRemove = after;
    seq = await server.seq();
    await chooseSourceAction(page, 'Remove', ADDED.label);
    const dialog = page.getByRole('dialog', { name: `Remove "${ADDED.label}"?` });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(
      `This removes the source "${ADDED.label}" from "${STALE_STEP}". You can undo this.`,
    );
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
    expect(await server.seq(), 'nothing is sent before the person confirms').toBe(seq);
    await dialog.getByRole('button', { name: 'Remove source', exact: true }).click();
    await server.waitForSeq(seq + 1);
    expect(await server.seq(), 'one command').toBe(seq + 1);
    after = await server.draft();
    expect(after).toStrictEqual(withSources(draft, step.id, checkedSources));
    await expect(dialog).toHaveCount(0);
    await expectSourcesShown(page, server, step.id);
    await expect(sourceMore(page, STALE_SOURCE)).toBeFocused();

    // Ctrl + Z restores it: the draft is exactly as it was before the removal.
    seq = await server.seq();
    await page.keyboard.press('Control+z');
    await server.waitForSeq(seq + 1);
    expect(await server.draft()).toStrictEqual(beforeRemove);
    await expectSourcesShown(page, server, step.id);
    await expect(sourceMore(page, ADDED.label)).toBeVisible();
  });

  test('Claude adds a source and renames one through a suggestion, and accepting it puts both in the draft', async ({
    page,
    server,
    mcp,
  }) => {
    test.setTimeout(90_000);
    const before = await server.draft();
    const step = elementByTitle(before, FIRST_CALL);
    const renamed = sourceByLabel(before, step.id, RENAMED_FROM);
    await openApp(page, appPath(server, 1), 1);

    // Claude's part, as the guide says to write it: the new source's id a placeholder and its
    // freshness left out; the rename a patch on the existing source's id.
    const commands = [
      { type: 'addSource', elementId: step.id, source: { id: '$rota', ...CLAUDE_SOURCE } },
      { type: 'updateSource', sourceId: renamed.id, patch: { label: RENAMED_TO } },
    ];
    const filed = await suggestThroughMcp(
      await mcp.connect('claude-code'),
      { journeyId: server.journeyId, commands },
      undefined,
      (id) => server.suggestion(id),
    );
    await waitForWaiting(page, 1, filed.returnedAt, 'A suggestion with sources');
    const sourceId = idOf(filed, '$rota');
    expect(sourceId).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(filed.answer.structured?.lines).toStrictEqual(
      CLAUDE_LINES.map((text, index) => ({ line: index + 1, text })),
    );
    // What the server filed: the placeholder is an id, and the source is checked now, by Claude.
    const { suggestion } = filed;
    expect(suggestion).toMatchObject({
      status: 'pending',
      target: { kind: 'draft' },
      source: { kind: 'assistant', client: 'claude-code' },
      summary: CLAUDE_LINES,
    });
    const [addCommand, renameCommand] = suggestion.commands;
    if (addCommand?.type !== 'addSource') {
      throw new Error('The first line should add a source.');
    }
    expect(addCommand.elementId).toBe(step.id);
    expect(addCommand.source).toStrictEqual({
      id: sourceId,
      ...CLAUDE_SOURCE,
      freshness: {
        verifiedAt: addCommand.source.freshness.verifiedAt,
        verifiedBy: { kind: 'assistant', client: 'claude-code' },
      },
    });
    expect(renameCommand).toStrictEqual(commands[1]);

    // The person reviews it: the inbox lists it, the review shows the model's two lines, and the
    // preview marks the step as changed, and nothing else. Opening it writes nothing.
    await openInbox(page);
    await inboxItem(page, before.journey.name).click();
    const review = reviewPanel(page);
    await expect(
      review.getByRole('heading', { level: 2, name: before.journey.name }),
    ).toBeVisible();
    await waitForSettled(page, 1);
    expect(await lineLabels(page)).toStrictEqual(CLAUDE_LINES);
    const card = page.locator(`.jm-canvas__layer--current [id="${cardDomId(step.id)}"]`);
    await expect(card).toHaveAttribute('data-mark', 'changed');
    await expect(
      page.locator('.jm-canvas__layer--current [data-entity="element"][data-mark]'),
    ).toHaveCount(1);
    expect(await server.draft()).toStrictEqual(before);

    // Accepting puts both changes in the draft, as one change.
    const seq = await server.seq();
    await review.getByRole('button', { name: 'Accept 2 lines', exact: true }).click();
    await expect(
      statusArea(page).getByText('Accepted all 2 lines.', { exact: true }),
    ).toBeVisible();
    await server.waitForSeq(seq + 1);
    expect(await server.seq()).toBe(seq + 1);
    const accepted = await server.draft();
    expect(accepted).toStrictEqual(applied(before, suggestion.commands));
    expect(checkInvariants(accepted)).toEqual([]);
    const sources = sourcesOf(accepted, step.id);
    expect(sources).toStrictEqual([
      ...sourcesOf(before, step.id).map((source) =>
        source.id === renamed.id ? { ...renamed, label: RENAMED_TO } : source,
      ),
      addCommand.source,
    ]);
    expect((await server.suggestion(filed.id)).status).toBe('accepted');

    // The app shows them: the step's panel lists the renamed source and Claude's, a link.
    await waitForSettled(page, 1);
    const centre = centreOf(await boxById(page, cardDomId(step.id)));
    await page.mouse.click(Math.round(centre.x), Math.round(centre.y));
    await expect(
      detailsPanel(page).getByRole('heading', { name: `Element: ${FIRST_CALL}` }),
    ).toBeVisible();
    await expectSourcesShown(page, server, step.id, { card: false });
    await expect(
      sourcesSection(page)
        .locator(`li[data-source-id="${sourceId}"]`)
        .getByRole('link', { name: CLAUDE_SOURCE.label, exact: true }),
    ).toHaveAttribute('href', CLAUDE_SOURCE.url);
    await expect(sourceMore(page, RENAMED_TO)).toBeVisible();
  });
});

test.describe('Gate 2: the ranked audit', () => {
  test('the Audit button counts what to fix first, the panel ranks every finding, and the stale source leads to its step until it is checked', async ({
    page,
    server,
  }) => {
    test.setTimeout(90_000);
    const draft = await server.draft();
    const step = elementByTitle(draft, STALE_STEP);
    const opened = Date.now();
    await openApp(page, appPath(server, 1), 1);
    const document = await page.evaluate(() => performance.timeOrigin);

    // The badge counts tiers 1 and 2 of the model's audit of the server's draft.
    const findings = await expectAuditShown(page, server, { panel: false });
    expect(firstToFix(findings), 'the seed has findings to fix first').toBeGreaterThan(0);
    const staleFinding = findings.find(
      (finding) => finding.rule === 'source-stale' && finding.target.id === step.id,
    );
    if (staleFinding === undefined) {
      throw new Error('The audit has no finding for the stale source.');
    }
    expect(staleFinding).toMatchObject({ tier: 3, tierName: 'Freshness' });
    expect(staleFinding.message).toContain(STALE_SOURCE);

    // The panel: the journey's name, then a section per tier with findings, first to fix first,
    // each finding with its fix, in the model's order. The focus goes to its heading.
    await auditButton(page).click();
    const panel = auditPanel(page);
    await expect(panel).toBeVisible();
    const heading = panel.getByRole('heading', { level: 2 });
    await expect(heading).toHaveText(`Audit: ${draft.journey.name}`);
    await expect(heading).toBeFocused();
    await expect(auditButton(page)).toHaveAttribute('aria-expanded', 'true');
    await expectAuditShown(page, server, { panel: true });
    const tiers = await readAuditPanel(page);
    expect(tiers.length).toBeGreaterThan(1);
    expect(tiers.flatMap((tier) => tier.findings)).toHaveLength(findings.length);

    // Choosing the stale source's finding goes to its step at level 3, selected, with the panel
    // left open and the focus on the finding.
    await findingButton(page, staleFinding).click();
    await waitForLevel(page, 3);
    expect(depthUrl(page)).toStrictEqual({
      level: 3,
      serviceId: server.serviceId,
      journeyId: server.journeyId,
      stageId: step.stageId,
      elementId: step.id,
    });
    const card = page.locator(`.jm-canvas__layer--current [id="${cardDomId(step.id)}"]`);
    await expect(card).toHaveClass(/jm-card--expanded/);
    await expect(card).toHaveClass(/jm-selected/);
    await expect(panel).toBeVisible();
    await expect(findingButton(page, staleFinding)).toBeFocused();
    await expect(cardSources(page, step.id).locator('.jm-freshness__warning')).toHaveText(
      'Not verified for 90 days',
    );

    // The person closes the panel, and the side panel shows the step: they mark the source as
    // checked there.
    await auditButton(page).click();
    await expect(panel).toHaveCount(0);
    await expect(
      detailsPanel(page).getByRole('heading', { name: `Element: ${STALE_STEP}` }),
    ).toBeVisible();
    const seq = await server.seq();
    await checkButton(page, STALE_SOURCE).click();
    await server.waitForSeq(seq + 1);
    const checked = sourceByLabel(await server.draft(), step.id, STALE_SOURCE);
    expectCheckedBetween(checked.freshness, opened, Date.now(), LOCAL_USER);
    await expectSourcesShown(page, server, step.id);

    // Open again, the finding has gone, and nothing else has.
    await auditButton(page).click();
    await expect(panel).toBeVisible();
    const afterCheck = await expectAuditShown(page, server, { panel: true });
    expect(afterCheck).toStrictEqual(findings.filter((finding) => finding !== staleFinding));
    await expect(panel.getByText(STALE_SOURCE)).toHaveCount(0);

    // The open panel follows the draft live: Ctrl + Z brings the finding back, and Ctrl + Shift
    // + Z takes it away again.
    await expect(heading).toBeFocused();
    await page.keyboard.press('Control+z');
    await server.waitForSeq(seq + 2);
    expect(await expectAuditShown(page, server, { panel: true })).toStrictEqual(findings);
    await expect(findingButton(page, staleFinding)).toBeVisible();
    await page.keyboard.press('Control+Shift+z');
    await server.waitForSeq(seq + 3);
    expect(await expectAuditShown(page, server, { panel: true })).toStrictEqual(afterCheck);
    await expect(findingButton(page, staleFinding)).toHaveCount(0);

    // And from elsewhere: a step losing its owner role adds a finding to fix first, so the badge
    // and the Ownership section follow, in the same document.
    const owned = elementByTitle(draft, FIRST_CALL);
    expect(owned.ownerRole, 'the step has an owner role to lose').toBeTruthy();
    const posted = await server.post(server.journeyId, [
      { type: 'updateElement', elementId: owned.id, patch: { ownerRole: null } },
    ]);
    expect(posted.status, JSON.stringify(posted.body)).toBe(200);
    const live = await expectAuditShown(page, server, { panel: true });
    expect(firstToFix(live)).toBe(firstToFix(findings) + 1);
    expect(
      live
        .filter((finding) => finding.rule === 'element-without-owner')
        .map((finding) => finding.target.id),
    ).toStrictEqual([owned.id]);
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(document);
  });

  test('audit_blueprint gives the model’s ranked findings, named, in the order the app shows them', async ({
    page,
    server,
    mcp,
  }) => {
    const claude = await mcp.connect();
    const answer = await auditThroughMcp(claude, { journeyId: server.journeyId });
    const { state } = await server.state();
    const journey = state.journeys[server.journeyId];
    if (journey === undefined) {
      throw new Error('The server has no frailty journey.');
    }
    const expected: AuditFinding[] = audit(journey.draft, journey.records, nowIso());
    expect(expected.length, 'the seed has findings').toBeGreaterThan(0);

    // The structured result: the model's findings in its order, each with what it is about.
    expect(answer.journeyId).toBe(server.journeyId);
    expect(answer.version).toBe('draft');
    expect(answer.findings).toStrictEqual(named(journey.draft, expected));
    expect(answer.counts).toStrictEqual(tierCounts(expected));
    const tiersInOrder = answer.findings.map((finding) => finding.tier);
    expect(tiersInOrder).toStrictEqual(tiersInOrder.toSorted());
    // Each step it names is a step of the draft, so each finding leads to its step.
    for (const finding of answer.findings) {
      if (finding.target.kind === 'element') {
        expect(journey.draft.elements[finding.target.id]).toBeDefined();
      }
    }

    // The text: a sentence with the counts, then tier by tier, each finding numbered from 1 with
    // what it is about and its fix.
    const { text } = answer.answer;
    const counts = tierCounts(expected);
    expect(text.split('\n')[0]).toBe(auditSentence(journey.draft.journey.name, expected));
    let from = 0;
    answer.findings.forEach((finding, index) => {
      const heading = `Tier ${finding.tier}: ${finding.tierName} (${counts[String(finding.tier)] ?? 0})`;
      if (index === 0 || answer.findings[index - 1]?.tier !== finding.tier) {
        const at = text.indexOf(heading, from);
        expect(at, `"${heading}" comes next`).toBeGreaterThanOrEqual(from);
        from = at + heading.length;
      }
      const start = `${index + 1}. `;
      const indent = ' '.repeat(start.length);
      const about =
        finding.target.kind === 'element'
          ? `the step ${finding.targetName}`
          : `the ${finding.target.kind === 'stage' ? 'stage' : 'hard limit'} "${finding.targetName}"`;
      const block =
        `${start}${finding.message}\n` +
        `${indent}About: ${about} (${finding.target.kind} ${finding.target.id})\n` +
        `${indent}Fix: ${finding.fix}`;
      const at = text.indexOf(block, from);
      expect(at, `finding ${index + 1} comes next:\n${block}`).toBeGreaterThanOrEqual(from);
      from = at + block.length;
    });

    // The app's Audit panel lists the same findings, in the same order.
    await openApp(page, appPath(server, 1), 1);
    await openAudit(page);
    await expectAuditShown(page, server, { panel: true });
    expect((await readAuditPanel(page)).flatMap((tier) => tier.findings)).toStrictEqual(
      answer.findings.map(({ message, fix }) => ({ message, fix })),
    );
  });
});

test.describe('Gate 3: the install artefacts', () => {
  test('the Desktop extension carries the server’s version and the bundle the Claude Code plugin points at', async ({
    mcp,
  }) => {
    const claude = await mcp.connect();
    const { name, version } = claude.serverInfo();
    expect(name).toBe('journeymapper');
    expect(version).toMatch(/^\d+\.\d+\.\d+$/);

    // The marketplace names the plugin's folder; the plugin has the server's version, and its
    // server is `node` on the bundle in its own folder, which `pnpm build` wrote.
    const marketplace = readJsonFile(MARKETPLACE_FILE) as {
      name: string;
      plugins: { name: string; source: string }[];
    };
    expect(marketplace.name).toBe('journeymapper');
    const listed = marketplace.plugins.find((plugin) => plugin.name === 'journeymapper');
    if (listed === undefined) {
      throw new Error('The marketplace lists no journeymapper plugin.');
    }
    const pluginRoot = join(REPO_FOLDER, listed.source);
    expect(readJsonFile(join(pluginRoot, '.claude-plugin', 'plugin.json'))).toMatchObject({
      name: 'journeymapper',
      version,
    });
    const config = readJsonFile(join(pluginRoot, '.mcp.json')) as {
      mcpServers: Record<string, { command: string; args: string[] }>;
    };
    const pluginServer = config.mcpServers['journeymapper'];
    expect(pluginServer?.command).toBe('node');
    const [entry, ...rest] = pluginServer?.args ?? [];
    expect(rest).toStrictEqual([]);
    const prefix = '${CLAUDE_PLUGIN_ROOT}/';
    expect(entry?.startsWith(prefix), `${entry} is in the plugin's folder`).toBe(true);
    const bundleFile = join(pluginRoot, (entry ?? '').slice(prefix.length));
    expect(existsSync(bundleFile), `${bundleFile} is built`).toBe(true);
    const bundle = readFileSync(bundleFile);

    // The extension: the manifest with the server's version, and the same bundle.
    expect(existsSync(MCPB_FILE), `${MCPB_FILE} is built`).toBe(true);
    const files = readZip(readFileSync(MCPB_FILE));
    expect(files.map((file) => file.name)).toStrictEqual([
      'manifest.json',
      'server/journeymapper-mcp.mjs',
    ]);
    const manifest = JSON.parse(files[0]?.data.toString('utf8') ?? '') as Record<string, unknown>;
    expect(manifest).toMatchObject({
      manifest_version: '0.3',
      name: 'journeymapper',
      version,
      server: {
        type: 'node',
        entry_point: 'server/journeymapper-mcp.mjs',
        mcp_config: {
          command: 'node',
          args: [
            '${__dirname}/server/journeymapper-mcp.mjs',
            '--server',
            '${user_config.server_url}',
          ],
        },
      },
    });
    expect(files[1]?.data.equals(bundle), 'the extension carries the plugin’s bundle').toBe(true);
  });
});

test.describe('Gate 4: the agent guide', () => {
  test('is served at /journeymapper.md as the repo has it, AGENTS.md points to it, and it lists the MCP server’s tools in order', async ({
    page,
    server,
    mcp,
  }) => {
    const file = readFileSync(GUIDE_FILE);

    // From the test process, as an agent would fetch it.
    const response = await fetch(`${server.url}/journeymapper.md`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    const body = Buffer.from(await response.arrayBuffer());
    expect(body.equals(file), 'the served guide is the repo’s file, byte for byte').toBe(true);

    // From the app's own page too, under its Content Security Policy.
    await openApp(page, appPath(server, 1), 1);
    const inPage = await page.evaluate(async () => {
      const answer = await fetch('/journeymapper.md');
      return {
        status: answer.status,
        type: answer.headers.get('content-type'),
        text: await answer.text(),
      };
    });
    expect(inPage).toStrictEqual({
      status: 200,
      type: 'text/markdown; charset=utf-8',
      text: file.toString('utf8'),
    });

    // AGENTS.md points to it, as a file and as the served address.
    const agents = readFileSync(AGENTS_FILE, 'utf8');
    expect(agents).toContain('`apps/web/public/journeymapper.md`');
    expect(agents).toContain('http://127.0.0.1:4280/journeymapper.md');

    // Its tools are the built MCP server's, in the server's order.
    const tools = await (await mcp.connect()).listTools();
    const names = guideToolNames(file.toString('utf8'));
    expect(names.length).toBeGreaterThan(0);
    expect(names).toStrictEqual(tools.map((tool) => tool.name));
  });
});
