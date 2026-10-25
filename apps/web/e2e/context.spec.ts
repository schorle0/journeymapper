import { audit, isStale } from '@journeymapper/model';
import type { Id, Source } from '@journeymapper/model';

import { appPath, elementByTitle, openApp } from './app.js';
import {
  addSourceButton,
  auditButton,
  auditPanel,
  auditSentence,
  auditThroughMcp,
  cardSources,
  chooseSourceAction,
  expectAuditShown,
  expectSourcesShown,
  findingButton,
  named,
  nowIso,
  officialSnapshot,
  openAudit,
  PLAN_HANDOVER,
  sourceByLabel,
  sourceForm,
  sourceMore,
  sourcesOf,
  sourcesSection,
  STALE_SOURCE,
  tierCounts,
} from './context.js';
import { depthUrl, detailsPanel, openAt, stepPath, waitForLevel } from './depth.js';
import { expect, test } from './fixtures.js';
import type { TestServer } from './fixtures.js';
import { cardDomId } from './grid.js';

// Sources and the audit in more detail than the gate (docs/CONTEXT-CONTRACT.md 2.7, 3.3, 3.4):
// every seed source as the panel and the expanded card show it; the source form's checks, Escape
// and Cancel, and an edit that changes nothing; a location that becomes a web address, a system
// that is emptied, the last source removed, and undo and redo through them; the journey panel's
// Audit line, Escape in the Audit panel, and a stage's finding leading to its stage; and
// `audit_blueprint` on the official version and with no journey named.

/** Opens level 3 on a frailty step and waits for the side panel to show it. */
async function openStep(
  page: Parameters<typeof openAt>[0],
  server: TestServer,
  title: string,
): Promise<Id> {
  const step = elementByTitle(await server.draft(), title);
  await openAt(page, stepPath(server, 3, step), 3);
  await expect(
    detailsPanel(page).getByRole('heading', { name: `Element: ${title}` }),
  ).toBeVisible();
  await expect(page.locator(`[id="${cardDomId(step.id)}"]`)).toHaveClass(/jm-card--expanded/);
  return step.id;
}

test.describe('Sources in the app', () => {
  test('every seed source shows in the panel and on the expanded card as the server holds it, a link only for a web address', async ({
    page,
    server,
  }) => {
    test.setTimeout(90_000);
    const draft = await server.draft();
    const steps = Object.values(draft.elements).filter(
      (element) => (element.sources ?? []).length > 0,
    );
    const all = steps.flatMap((step) => step.sources ?? []);
    // The seed (2.6): sources on four or more steps, one stale, and each way a source can be
    // written: a web address, a plain location, a system alone.
    expect(steps.length).toBeGreaterThanOrEqual(4);
    expect(all.filter((source) => isStale(source.freshness, nowIso()))).toStrictEqual([
      expect.objectContaining({ label: STALE_SOURCE }),
    ]);
    const web = (source: Source) => source.url?.startsWith('https://') === true;
    expect(all.some(web)).toBe(true);
    expect(all.some((source) => source.url !== undefined && !web(source))).toBe(true);
    expect(all.some((source) => source.url === undefined && source.system !== undefined)).toBe(
      true,
    );

    for (const step of steps) {
      await openStep(page, server, step.title);
      const shown = await expectSourcesShown(page, server, step.id);
      expect(shown, step.title).toStrictEqual(step.sources);
      // Every web address is a link that opens in a new tab without the opener; nothing else is.
      for (const source of shown) {
        const item = sourcesSection(page).locator(`li[data-source-id="${source.id}"]`);
        const link = item.getByRole('link', { name: source.label, exact: true });
        if (web(source)) {
          await expect(link).toHaveAttribute('href', source.url ?? '');
          await expect(link).toHaveAttribute('target', '_blank');
          await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
        } else {
          await expect(item.getByRole('link')).toHaveCount(0);
        }
      }
    }

    // A step with no sources says so in the panel, and its card has no Sources list.
    const bare = Object.values(draft.elements).find(
      (element) => element.sources === undefined && element.detailIds === undefined,
    );
    if (bare === undefined) {
      throw new Error('The seed has no step without sources.');
    }
    await openStep(page, server, bare.title);
    await expect(sourcesSection(page).getByText('No sources yet.', { exact: true })).toBeVisible();
    await expect(cardSources(page, bare.id)).toHaveCount(0);
    await expect(addSourceButton(page)).toBeVisible();
  });

  test('the source form says what is wrong in words and sends nothing, Escape and Cancel close it, and an unchanged edit sends nothing', async ({
    page,
    server,
  }) => {
    const elementId = await openStep(page, server, PLAN_HANDOVER);
    const [source] = await expectSourcesShown(page, server, elementId);
    if (source === undefined) {
      throw new Error(`"${PLAN_HANDOVER}" has no source.`);
    }
    const seq = await server.seq();

    // A blank label: the problem under the field, which takes the focus; nothing is sent.
    await addSourceButton(page).click();
    const add = sourceForm(page, 'Add source');
    await add.location.fill('Somewhere on the shared drive');
    await add.submit.click();
    await expect(add.label).toHaveAttribute('aria-invalid', 'true');
    await expect(add.label).toBeFocused();
    await expect(add.label).toHaveAccessibleDescription('Give the source a label.');
    // Typing in the field clears its problem.
    await add.label.fill('Draft label');
    await expect(add.label).not.toHaveAttribute('aria-invalid');
    // Escape closes the form, and the focus goes back to Add source.
    await page.keyboard.press('Escape');
    await expect(add.form).toHaveCount(0);
    await expect(addSourceButton(page)).toBeFocused();

    // An edit that changes nothing closes the form and sends nothing; so does Cancel. Edit and
    // Remove are in the source's `···` menu, which takes the focus back as each closes.
    await chooseSourceAction(page, 'Edit', source.label);
    const edit = sourceForm(page, 'Edit source');
    await expect(edit.label).toHaveValue(source.label);
    await edit.submit.click();
    await expect(edit.form).toHaveCount(0);
    await expect(sourceMore(page, source.label)).toBeFocused();
    await chooseSourceAction(page, 'Edit', source.label);
    await edit.label.fill('Something else');
    await edit.cancel.click();
    await expect(edit.form).toHaveCount(0);
    await expect(sourceMore(page, source.label)).toBeFocused();

    // Remove, then Cancel in the dialog: nothing is removed.
    await chooseSourceAction(page, 'Remove', source.label);
    const dialog = page.getByRole('dialog', { name: `Remove "${source.label}"?` });
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(sourceMore(page, source.label)).toBeFocused();

    expect(await server.seq(), 'nothing was sent').toBe(seq);
    await expectSourcesShown(page, server, elementId);
  });

  test('a location edited to a web address becomes a link, an emptied system is removed, and removing the last source leaves none; undo and redo walk back and forth', async ({
    page,
    server,
  }) => {
    test.setTimeout(90_000);
    const elementId = await openStep(page, server, PLAN_HANDOVER);
    const before = await server.draft();
    const [source] = sourcesOf(before, elementId);
    if (source === undefined) {
      throw new Error(`"${PLAN_HANDOVER}" has no source.`);
    }
    // The seed's source here has a plain location and no system.
    expect(source.url?.startsWith('http')).toBe(false);
    expect(source.system).toBeUndefined();
    const address = 'https://example.org/governance/information-sharing-agreement';

    // A web address and a system: one updateSource with both, and the label becomes a link.
    let seq = await server.seq();
    await chooseSourceAction(page, 'Edit', source.label);
    const edit = sourceForm(page, 'Edit source');
    await edit.location.fill(address);
    await edit.system.fill('SharePoint');
    await edit.submit.click();
    await server.waitForSeq(seq + 1);
    const linked: Source = { ...source, url: address, system: 'SharePoint' };
    expect(sourcesOf(await server.draft(), elementId)).toStrictEqual([linked]);
    await expectSourcesShown(page, server, elementId);
    const item = sourcesSection(page).locator(`li[data-source-id="${source.id}"]`);
    await expect(item.getByRole('link', { name: source.label, exact: true })).toHaveAttribute(
      'href',
      address,
    );
    await expect(
      cardSources(page, elementId).getByRole('link', { name: source.label, exact: true }),
    ).toHaveAttribute('rel', 'noopener noreferrer');

    // Emptying the system removes it.
    seq = await server.seq();
    await chooseSourceAction(page, 'Edit', source.label);
    await edit.system.fill('');
    await edit.submit.click();
    await server.waitForSeq(seq + 1);
    const withoutSystem: Source = {
      id: source.id,
      label: source.label,
      url: address,
      freshness: source.freshness,
    };
    expect(sourcesOf(await server.draft(), elementId)).toStrictEqual([withoutSystem]);
    await expectSourcesShown(page, server, elementId);
    await expect(item.locator('.jm-source__system')).toHaveCount(0);

    // Removing the only source: the step has none, the panel says so, the card lists none.
    seq = await server.seq();
    await chooseSourceAction(page, 'Remove', source.label);
    await page
      .getByRole('dialog', { name: `Remove "${source.label}"?` })
      .getByRole('button', { name: 'Remove source', exact: true })
      .click();
    await server.waitForSeq(seq + 1);
    const emptied = await server.draft();
    expect(emptied.elements[elementId]?.sources).toBeUndefined();
    await expect(sourcesSection(page).getByText('No sources yet.', { exact: true })).toBeVisible();
    await expect(cardSources(page, elementId)).toHaveCount(0);
    await expect(addSourceButton(page)).toBeFocused();

    // Ctrl + Z three times walks back to the seed; Ctrl + Shift + Z forward again to none.
    for (const expected of [[withoutSystem], [linked], [source]]) {
      seq = await server.seq();
      await page.keyboard.press('Control+z');
      await server.waitForSeq(seq + 1);
      expect(sourcesOf(await server.draft(), elementId)).toStrictEqual(expected);
      await expectSourcesShown(page, server, elementId);
    }
    expect(await server.draft()).toStrictEqual(before);
    for (const expected of [[linked], [withoutSystem], []]) {
      seq = await server.seq();
      await page.keyboard.press('Control+Shift+z');
      await server.waitForSeq(seq + 1);
      expect(sourcesOf(await server.draft(), elementId)).toStrictEqual(expected);
      if (expected.length > 0) {
        await expectSourcesShown(page, server, elementId);
      }
    }
    await expect(sourcesSection(page).getByText('No sources yet.', { exact: true })).toBeVisible();
    expect(await server.draft()).toStrictEqual(emptied);
  });
});

test.describe('The audit in the app', () => {
  test('the journey panel’s Audit line opens the panel, and Escape closes it with the focus back on the Audit button', async ({
    page,
    server,
  }) => {
    await openApp(page, appPath(server, 1), 1);
    const findings = await expectAuditShown(page, server, { panel: false });
    const count = findings.length;
    const line = detailsPanel(page).getByRole('button', {
      name:
        count === 0
          ? 'Audit: nothing to fix'
          : `Audit: ${count} ${count === 1 ? 'finding' : 'findings'}`,
      exact: true,
    });
    await line.click();
    const panel = auditPanel(page);
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('heading', { level: 2 })).toBeFocused();
    await expectAuditShown(page, server, { panel: true });
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(auditButton(page)).toBeFocused();
    await expect(auditButton(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(line).toBeVisible();
  });

  test('a stage’s finding shows live and leads to the stage at level 2, selected', async ({
    page,
    server,
  }) => {
    const draft = await server.draft();
    const stageId = draft.journey.stageIds[0];
    const stage = stageId === undefined ? undefined : draft.stages[stageId];
    if (stageId === undefined || stage === undefined) {
      throw new Error('The frailty pathway has no stages.');
    }
    expect(stage.intendedOutcome.trim()).not.toBe('');
    await openApp(page, appPath(server, 1), 1);
    await openAudit(page);
    const before = await expectAuditShown(page, server, { panel: true });
    expect(before.some((finding) => finding.tier === 4)).toBe(false);

    // Another client empties the stage's intended outcome: the Tidiness section appears.
    const posted = await server.post(server.journeyId, [
      { type: 'setIntendedOutcome', stageId, intendedOutcome: '' },
    ]);
    expect(posted.status, JSON.stringify(posted.body)).toBe(200);
    const after = await expectAuditShown(page, server, { panel: true });
    const finding = after.find(
      (candidate) => candidate.target.kind === 'stage' && candidate.target.id === stageId,
    );
    if (finding === undefined) {
      throw new Error(`The audit has no finding for the stage "${stage.name}".`);
    }
    expect(finding).toMatchObject({
      tier: 4,
      tierName: 'Tidiness',
      rule: 'stage-without-intended-outcome',
    });
    // The last tier, so the last finding.
    expect(after.at(-1)).toStrictEqual(finding);

    // Choosing it goes to the stage at level 2, selected, with the panel left open.
    await findingButton(page, finding).click();
    await waitForLevel(page, 2);
    expect(depthUrl(page)).toStrictEqual({
      level: 2,
      serviceId: server.serviceId,
      journeyId: server.journeyId,
      stageId,
      elementId: null,
    });
    await expect(page.locator(`[id="jm-stage-${stageId}"]`)).toHaveClass(/jm-selected/);
    await expect(auditPanel(page)).toBeVisible();
    await expect(findingButton(page, finding)).toBeFocused();
  });
});

test.describe('The audit through MCP', () => {
  test('audit_blueprint audits the official version too, and asks which journey when none is named', async ({
    server,
    mcp,
  }) => {
    const claude = await mcp.connect();
    const { number, snapshot } = await officialSnapshot(server);
    const journey = (await server.state()).state.journeys[server.journeyId];
    if (journey === undefined) {
      throw new Error('The server has no frailty journey.');
    }
    const expected = audit(snapshot, journey.records, nowIso());
    const answer = await auditThroughMcp(claude, {
      journeyId: server.journeyId,
      version: 'official',
    });
    expect(answer.version).toBe('official');
    expect(answer.findings).toStrictEqual(named(snapshot, expected));
    expect(answer.counts).toStrictEqual(tierCounts(expected));
    expect(answer.answer.text.split('\n')[0]).toBe(
      auditSentence(snapshot.journey.name, expected, number),
    );

    // The seed has two journeys, so a call that names none is asked to say which.
    const unnamed = await claude.call('audit_blueprint', {});
    expect(unnamed.isError).toBe(true);
    expect(unnamed.text).toContain(
      'Say which journey to audit: give journeyId. Call list_journeys to see the journeys and their ids.',
    );
    // The stale source, by its label, is in the draft's findings and named with its step.
    const draft = await auditThroughMcp(claude, { journeyId: server.journeyId });
    const stale = draft.findings.find((finding) => finding.rule === 'source-stale');
    const step = elementByTitle(journey.draft, 'Decide if they are ready to go home');
    expect(sourceByLabel(journey.draft, step.id, STALE_SOURCE)).toBeDefined();
    expect(stale).toMatchObject({
      tier: 3,
      target: { kind: 'element', id: step.id },
      targetName: `"${step.title}" in ${journey.draft.stages[step.stageId]?.name ?? ''}`,
    });
    expect(stale?.message).toContain(STALE_SOURCE);
  });
});
