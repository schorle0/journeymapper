import {
  checkInvariants,
  dependencyClosure,
  lineDependencies,
  LOCAL_USER,
  previewSuggestion,
} from '@journeymapper/model';
import type { Id, Suggestion } from '@journeymapper/model';
import type { Page } from '@playwright/test';

import {
  appPath,
  boxById,
  cardNamePattern,
  centreOf,
  laneIdByName,
  openApp,
  pause,
  urlView,
  waitForSettled,
} from './app.js';
import { expect, test } from './fixtures.js';
import type { TestServer } from './fixtures.js';
import { cardDomId, expectGridMatchesServer } from './grid.js';
import { readMcpFixture, readSuggestCall, readSummaryLines } from './mcp.js';
import type { McpSession, SuggestCall } from './mcp.js';
import {
  acceptBase,
  applied,
  appliedCommands,
  cardIdsOnCanvas,
  hoveredCardIds,
  idOf,
  inbox,
  inboxItem,
  LIVE_LIMIT_MS,
  lineBox,
  lineLabels,
  openInbox,
  reviewPanel,
  statusArea,
  suggestionsBadge,
  suggestionsButton,
  suggestThroughMcp,
  throughJson,
  tickedLines,
  urlSuggestion,
  waitForWaiting,
} from './review.js';
import type { Filed } from './review.js';

// The M2 gate end to end (docs/MCP-CONTRACT.md 9): Claude's part is played by the MCP package's
// fixtures, filed through the real MCP server process over stdio (`suggest_changes`), pointed at
// the test's own server. A suggestion shows in the app live, previews on a read-only canvas with
// marks, can be accepted in part (exactly the ticked lines apply) or rejected (nothing changes),
// and an accepted change undoes. Only the app can accept, and commands Claude got wrong come
// back as problems it can fix, with nothing filed. Each test has its own server.

/** The discharge document mapped into a new journey in the seed's service. */
const DISCHARGE = readSuggestCall('discharge-commands.json');
const DISCHARGE_DOCUMENT = readMcpFixture('discharge-document.md');
const DISCHARGE_LINES = readSummaryLines('discharge-summary.txt');
const DISCHARGE_TITLE = 'New journey: Leaving hospital';

/** A nurse's account structured into changes to the seed journey. */
const ACCOUNT = readSuggestCall('account-commands.json');
const ACCOUNT_TEXT = readMcpFixture('account-nurse.md');
const ACCOUNT_LINES = readSummaryLines('account-summary.txt');

/** The banner above the canvas while a suggestion is previewed. */
const PREVIEW_BANNER = "Previewing Claude's suggestion. Nothing changes until you accept it.";

/** Files a fixture through MCP, after checking it is aimed at this server's seed. */
async function file(
  session: McpSession,
  server: TestServer,
  call: SuggestCall,
  sourceText: string,
): Promise<Filed> {
  if (call.newJourney !== undefined) {
    expect(call.newJourney.serviceId, 'the fixture uses the seed service').toBe(server.serviceId);
  } else {
    expect(call.journeyId, 'the fixture uses the seed journey').toBe(server.journeyId);
  }
  return suggestThroughMcp(session, call, sourceText, (id) => server.suggestion(id));
}

/** An element card, by element id. */
function card(page: Page, elementId: Id) {
  return page.locator(`[id="${cardDomId(elementId)}"]`);
}

/** The ids of the elements the lines at `indexes` add. */
function addedElementIds(suggestion: Suggestion, indexes: readonly number[]): Id[] {
  return indexes.flatMap((index) => {
    const command = suggestion.commands[index];
    return command?.type === 'addElement' ? [command.element.id] : [];
  });
}

/** Opens a suggestion's review from the inbox and waits for the preview to settle. */
async function openReview(page: Page, title: string): Promise<void> {
  await openInbox(page);
  await inboxItem(page, title).click();
  await expect(reviewPanel(page).getByRole('heading', { level: 2, name: title })).toBeVisible();
  await waitForSettled(page, 1);
}

test.describe('Suggestions filed through MCP', () => {
  test('show in the app live, without a reload, with their source client in the inbox', async ({
    page,
    server,
    mcp,
  }) => {
    await openApp(page, appPath(server, 1), 1);
    await expect(suggestionsButton(page)).toHaveAccessibleName('Suggestions');
    await expect(suggestionsBadge(page)).toHaveCount(0);
    const document = await page.evaluate(() => performance.timeOrigin);
    const claude = await mcp.connect('claude-code');

    // From just before the request leaves the MCP client, and from the moment its answer is back.
    const started = performance.now();
    const answer = await claude.call('suggest_changes', {
      ...DISCHARGE,
      sourceText: DISCHARGE_DOCUMENT,
    });
    const returned = performance.now();
    const elapsed = await waitForWaiting(page, 1, returned, 'Shown live');
    const text =
      `Shown live: suggest_changes took ${(returned - started).toFixed(1)} ms; ` +
      `call start to badge ${(returned - started + elapsed).toFixed(1)} ms`;
    console.log(text);
    test.info().annotations.push({ type: 'measurement', description: text });
    expect(elapsed).toBeLessThan(LIVE_LIMIT_MS);
    // The same document: no reload, no navigation.
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(document);

    // What Claude was told.
    expect(answer.isError, answer.text).toBe(false);
    const id = String(answer.structured?.suggestionId);
    expect(answer.structured).toMatchObject({
      suggestionId: id,
      journeyName: 'Leaving hospital',
      status: 'pending',
      reviewUrl: `${server.url}/?suggestion=${id}`,
      lines: DISCHARGE_LINES.map((line, index) => ({ line: index + 1, text: line })),
    });
    // Its sentence, which may go on to say what lint would warn about.
    const sentence =
      `Filed a suggestion with ${DISCHARGE_LINES.length} lines for 'Leaving hospital'. Nothing ` +
      `changes until the person accepts it in the app: ${server.url}/?suggestion=${id}`;
    const [firstLine = ''] = answer.text.split('\n');
    expect(firstLine === sentence || firstLine.startsWith(`${sentence} `), firstLine).toBe(true);

    // What the server filed: pending, a new journey, from Claude Code.
    expect(await server.suggestion(id)).toMatchObject({
      id,
      status: 'pending',
      target: { kind: 'newJourney', serviceId: server.serviceId, name: 'Leaving hospital' },
      source: { kind: 'assistant', client: 'claude-code' },
      summary: DISCHARGE_LINES,
    });

    // The inbox lists it, with who wrote it and how many lines it has.
    await openInbox(page);
    const items = inbox(page).getByRole('listitem');
    await expect(items).toHaveCount(1);
    const item = inboxItem(page, DISCHARGE_TITLE);
    await expect(item).toContainText(DISCHARGE_TITLE);
    await expect(item).toContainText('Claude (claude-code)');
    await expect(item).toContainText(`${DISCHARGE_LINES.length} lines`);
  });

  test('preview on a read-only canvas with marks, and change nothing on the server', async ({
    page,
    server,
    mcp,
  }) => {
    await openApp(page, appPath(server, 1), 1);
    const filed = await file(await mcp.connect(), server, DISCHARGE, DISCHARGE_DOCUMENT);
    await waitForWaiting(page, 1, filed.returnedAt, 'Preview');
    const { suggestion } = filed;
    const before = await server.state();
    expect(before.state.journeys[suggestion.journeyId], 'no journey yet').toBeUndefined();

    await openReview(page, DISCHARGE_TITLE);
    const review = reviewPanel(page);

    // Review mode: the suggestion's journey at level 1, in the URL, read-only, with the banner.
    expect(urlView(page)).toMatchObject({
      level: 1,
      serviceId: server.serviceId,
      journeyId: suggestion.journeyId,
    });
    expect(urlSuggestion(page)).toBe(filed.id);
    await expect(page.locator('.jm-canvas')).toHaveAttribute('data-readonly', 'true');
    await expect(page.getByRole('grid')).toHaveAttribute('aria-readonly', 'true');
    await expect(page.getByText(PREVIEW_BANNER, { exact: true })).toBeVisible();
    await expect(review).toContainText('Suggested by Claude (claude-code), ');

    // One ticked checkbox per line, labelled with the server's summary line.
    expect(suggestion.summary).toStrictEqual(DISCHARGE_LINES);
    expect(await lineLabels(page)).toStrictEqual(DISCHARGE_LINES);
    expect(await tickedLines(page)).toStrictEqual(DISCHARGE_LINES.map(() => true));
    await expect(
      review.getByRole('button', { name: `Accept ${DISCHARGE_LINES.length} lines`, exact: true }),
    ).toBeEnabled();

    // The canvas shows the preview: every element the suggestion adds, each marked as added, and
    // its stages and lanes marked too.
    const preview = previewSuggestion(
      acceptBase(suggestion),
      suggestion.commands,
      null,
      LOCAL_USER,
    );
    expect(preview.failed).toEqual([]);
    expect(checkInvariants(preview.after)).toEqual([]);
    const elementIds = Object.keys(preview.after.elements);
    expect(elementIds.length).toBeGreaterThanOrEqual(15);
    await expect
      .poll(() => cardIdsOnCanvas(page))
      .toStrictEqual(elementIds.map(cardDomId).toSorted());
    for (const elementId of elementIds) {
      await expect(card(page, elementId)).toHaveAttribute('data-mark', 'added');
    }
    for (const stageId of preview.after.journey.stageIds) {
      await expect(page.locator(`[id="jm-stage-${stageId}"]`)).toHaveAttribute(
        'data-mark',
        'added',
      );
    }
    for (const laneId of preview.after.journey.laneIds) {
      await expect(page.locator(`[id="jm-lane-${laneId}"]`)).toHaveAttribute('data-mark', 'added');
    }
    // A card is named by what it shows: its type and title, since M8 its owner, then the mark.
    const asked = preview.after.elements[idOf(filed, '$ask-matters')];
    expect(asked?.ownerRole).toBe('Ward nurse');
    await expect(card(page, idOf(filed, '$ask-matters'))).toHaveAccessibleName(
      cardNamePattern(['Touchpoint: Ask what matters most', 'Ward nurse', 'suggested']),
    );

    // Hovering a line marks what it touches; moving to another line moves the mark.
    await expect.poll(() => hoveredCardIds(page)).toStrictEqual([]);
    for (const placeholder of ['$ask-matters', '$say-matters']) {
      const index = suggestion.commands.findIndex(
        (command) =>
          command.type === 'addElement' && command.element.id === idOf(filed, placeholder),
      );
      const summary = suggestion.summary[index] ?? '';
      const touched = (preview.lines[index]?.touched ?? []).filter(
        (id) => preview.after.elements[id] !== undefined,
      );
      expect(touched).toStrictEqual([idOf(filed, placeholder)]);
      await lineBox(page, summary).hover();
      await expect
        .poll(() => hoveredCardIds(page), { message: `hovering "${summary}"` })
        .toStrictEqual(touched.map(cardDomId));
    }

    // Opening the review wrote nothing: the state and the log are exactly as before.
    expect(await server.state()).toStrictEqual(before);
    expect((await server.suggestion(filed.id)).status).toBe('pending');
  });

  test('untick the lines that need an unticked stage, and accepting the rest applies exactly those', async ({
    page,
    server,
    mcp,
  }) => {
    test.setTimeout(120_000);
    await openApp(page, appPath(server, 1), 1);
    const filed = await file(await mcp.connect(), server, DISCHARGE, DISCHARGE_DOCUMENT);
    await waitForWaiting(page, 1, filed.returnedAt, 'Accept some lines');
    const { suggestion } = filed;
    const total = suggestion.commands.length;
    await openReview(page, DISCHARGE_TITLE);
    const review = reviewPanel(page);

    // The first line adds the stage 'Prepare to leave'; the model says which lines need it.
    const stageCommand = suggestion.commands[0];
    if (stageCommand?.type !== 'addStage') {
      throw new Error('The first line of the discharge suggestion should add a stage.');
    }
    const stageId = stageCommand.stage.id;
    const base = acceptBase(suggestion);
    const needing = dependencyClosure(lineDependencies(base, suggestion.commands), 0, 'neededBy');
    const goneElements = addedElementIds(suggestion, needing);
    expect(needing.length).toBeGreaterThan(1);
    expect(goneElements.length).toBeGreaterThan(0);
    for (const elementId of goneElements) {
      await expect(card(page, elementId)).toBeVisible();
    }
    await expect(page.locator(`[id="jm-stage-${stageId}"]`)).toBeVisible();

    // Untick it: the lines that need it untick too, and the panel says so.
    await lineBox(page, DISCHARGE_LINES[0] ?? '').uncheck();
    await expect(review.getByRole('status')).toHaveText(
      `Also unticked ${needing.length} lines that need it.`,
    );
    const selected = suggestion.commands.map((_command, index) => {
      return index !== 0 && !needing.includes(index);
    });
    expect(await tickedLines(page)).toStrictEqual(selected);

    // Their cards, and the stage, leave the preview; the canvas shows exactly what remains.
    for (const elementId of goneElements) {
      await expect(card(page, elementId)).toHaveCount(0);
    }
    await expect(page.locator(`[id="jm-stage-${stageId}"]`)).toHaveCount(0);
    const preview = previewSuggestion(base, suggestion.commands, selected, LOCAL_USER);
    await expect
      .poll(() => cardIdsOnCanvas(page))
      .toStrictEqual(Object.keys(preview.after.elements).map(cardDomId).toSorted());

    // Accept the remaining ticked lines.
    const ticked = selected.filter(Boolean).length;
    const before = await server.state();
    await review.getByRole('button', { name: `Accept ${ticked} lines`, exact: true }).click();
    await expect(
      statusArea(page).getByText(`Accepted ${ticked} of ${total} lines.`, { exact: true }),
    ).toBeVisible();

    // Two entries: the new journey, then the applied lines, as one change.
    await server.waitForSeq(before.seq + 2);
    const after = await server.state();
    expect(after.seq).toBe(before.seq + 2);
    const expected = applied(base, appliedCommands(base, suggestion, selected));
    const draft = after.state.journeys[suggestion.journeyId]?.draft;
    expect(draft, 'the draft is exactly the ticked lines applied').toStrictEqual(expected);
    expect(draft).toStrictEqual(throughJson(preview.after));
    expect(checkInvariants(expected)).toEqual([]);
    expect(Object.keys(expected.elements).length).toBe(Object.keys(preview.after.elements).length);
    // Nothing else changed.
    const others = Object.fromEntries(
      Object.entries(after.state.journeys).filter(([id]) => id !== suggestion.journeyId),
    );
    expect(others).toStrictEqual(before.state.journeys);
    expect(after.state.services[server.serviceId]?.journeyIds).toStrictEqual([
      ...(before.state.services[server.serviceId]?.journeyIds ?? []),
      suggestion.journeyId,
    ]);
    expect((await server.suggestion(filed.id)).status).toBe('partly');

    // The panel closes and the new journey shows on the grid at level 1, editable.
    await expect(reviewPanel(page)).toHaveCount(0);
    await expect(inbox(page)).toHaveCount(0);
    await expect(suggestionsButton(page)).toHaveAccessibleName('Suggestions');
    await waitForSettled(page, 1);
    expect(urlView(page)).toMatchObject({ level: 1, journeyId: suggestion.journeyId });
    expect(urlSuggestion(page)).toBeNull();
    await expect(page.locator('.jm-canvas')).not.toHaveAttribute('data-readonly');
    await expect(page.locator('.jm-canvas [data-mark]')).toHaveCount(0);
    expect((await expectGridMatchesServer(page, server)).draft).toStrictEqual(expected);

    // Reloading keeps it.
    await page.reload();
    await expect(page.locator('.jm-live--open')).toBeVisible();
    await waitForSettled(page, 1);
    expect(urlView(page)).toMatchObject({ level: 1, journeyId: suggestion.journeyId });
    expect((await expectGridMatchesServer(page, server)).draft).toStrictEqual(expected);
  });

  test('accepted on an existing journey, say where the change came from, and Ctrl + Z restores the draft', async ({
    page,
    server,
    mcp,
  }) => {
    test.setTimeout(90_000);
    await openApp(page, appPath(server, 1), 1);
    const before = await server.draft();
    const filed = await file(await mcp.connect(), server, ACCOUNT, ACCOUNT_TEXT);
    await waitForWaiting(page, 1, filed.returnedAt, 'Accept on an existing journey');
    const { suggestion } = filed;
    expect(suggestion.target).toStrictEqual({ kind: 'draft' });
    expect(suggestion.summary).toStrictEqual(ACCOUNT_LINES);

    await openReview(page, before.journey.name);
    expect(urlView(page)).toMatchObject({ level: 1, journeyId: server.journeyId });
    // The seed journey's own elements show; the suggestion's new one is marked added, and the
    // ones it changes are marked changed.
    const lastCheck = idOf(filed, '$last-check');
    await expect(card(page, lastCheck)).toHaveAttribute('data-mark', 'added');
    for (const command of suggestion.commands) {
      if (command.type === 'updateElement') {
        await expect(card(page, command.elementId)).toHaveAttribute('data-mark', 'changed');
      }
    }

    const seq = await server.seq();
    await reviewPanel(page)
      .getByRole('button', { name: `Accept ${ACCOUNT_LINES.length} lines`, exact: true })
      .click();
    await expect(
      statusArea(page).getByText(`Accepted all ${ACCOUNT_LINES.length} lines.`, { exact: true }),
    ).toBeVisible();
    await server.waitForSeq(seq + 1);
    expect(await server.seq()).toBe(seq + 1);
    const accepted = await server.draft();
    expect(accepted).toStrictEqual(applied(before, suggestion.commands));
    expect(checkInvariants(accepted)).toEqual([]);
    expect((await server.suggestion(filed.id)).status).toBe('accepted');
    await waitForSettled(page, 1);
    await expectGridMatchesServer(page, server);

    // The new element's history says the change came from Claude's suggestion.
    const centre = centreOf(await boxById(page, cardDomId(lastCheck)));
    await page.mouse.click(Math.round(centre.x), Math.round(centre.y));
    const panel = page.getByRole('complementary', { name: 'Details' });
    await expect(
      panel.getByRole('heading', { name: 'Element: Do a last check before the decision' }),
    ).toBeVisible();
    await expect(panel.getByText('Loading history…')).toHaveCount(0);
    await expect(panel.getByText("From Claude's suggestion", { exact: true })).toBeVisible();

    // Ctrl + Z from the canvas undoes the whole accepted change: the draft is exactly as before.
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await expect(card(page, lastCheck)).toBeFocused();
    await page.keyboard.press('Control+z');
    await server.waitForSeq(seq + 2);
    expect(await server.draft()).toStrictEqual(before);
    await expectGridMatchesServer(page, server);
    await expect(card(page, lastCheck)).toHaveCount(0);
  });

  test('rejected with the confirmation, change nothing and leave the inbox', async ({
    page,
    server,
    mcp,
  }) => {
    await openApp(page, appPath(server, 1), 1);
    const claude = await mcp.connect();
    const discharge = await file(claude, server, DISCHARGE, DISCHARGE_DOCUMENT);
    const account = await file(claude, server, ACCOUNT, ACCOUNT_TEXT);
    await waitForWaiting(page, 2, account.returnedAt, 'Reject');
    const journeyName = (await server.draft()).journey.name;
    const before = await server.state();

    await openReview(page, journeyName);
    const review = reviewPanel(page);
    await review.getByRole('button', { name: 'Reject suggestion', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Reject this suggestion?' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Nothing in it will be applied.');
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await dialog.getByRole('button', { name: 'Reject suggestion', exact: true }).click();

    await expect(
      statusArea(page).getByText('Rejected the suggestion.', { exact: true }),
    ).toBeVisible();
    await expect(dialog).toHaveCount(0);
    // Back in the inbox, which lists only the other suggestion.
    await expect(inbox(page)).toBeVisible();
    await expect(inbox(page).getByRole('listitem')).toHaveCount(1);
    await expect(inboxItem(page, DISCHARGE_TITLE)).toHaveCount(1);
    await expect(inboxItem(page, journeyName)).toHaveCount(0);
    await expect(suggestionsButton(page)).toHaveAccessibleName('Suggestions, 1 waiting');
    expect(urlSuggestion(page)).toBeNull();
    await expect(page.locator('.jm-canvas')).not.toHaveAttribute('data-readonly');

    // The draft and the log's last seq are exactly as before.
    expect(await server.state()).toStrictEqual(before);
    expect((await server.suggestion(account.id)).status).toBe('rejected');
    expect((await server.suggestion(discharge.id)).status).toBe('pending');
    await expectGridMatchesServer(page, server);
  });

  test('are accepted and rejected only in the app: without an Origin both are refused', async ({
    page,
    server,
    mcp,
  }) => {
    const filed = await file(await mcp.connect(), server, ACCOUNT, ACCOUNT_TEXT);
    const before = await server.state();
    const refusal = {
      error: {
        code: 'FORBIDDEN',
        message:
          'Suggestions are accepted or rejected in the app. ' +
          `Open ${server.url}/ and use the Suggestions panel.`,
      },
    };

    // From the test process, as any script on this computer could: Node's fetch sends no Origin.
    for (const [action, body] of [
      ['accept', { lines: ACCOUNT_LINES.map((_line, index) => index) }],
      ['reject', {}],
    ] as const) {
      const response = await fetch(`${server.url}/api/suggestions/${filed.id}/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      expect(response.status, action).toBe(403);
      expect(await response.json(), action).toMatchObject(refusal);
    }

    // Nothing changed: the state, the log and the suggestion, which still waits in the app.
    expect(await server.state()).toStrictEqual(before);
    expect(await server.suggestion(filed.id)).toStrictEqual(filed.suggestion);
    await openApp(page, appPath(server, 1), 1);
    await expect(suggestionsButton(page)).toHaveAccessibleName('Suggestions, 1 waiting');
  });

  test('with invalid commands come back as problems Claude can fix, and nothing is filed', async ({
    page,
    server,
    mcp,
  }) => {
    await openApp(page, appPath(server, 1), 1);
    const draft = await server.draft();
    const laneId = laneIdByName(draft, 'Backstage');
    const before = await server.state();
    const claude = await mcp.connect();

    // Two problems: a stage placeholder that nothing defines, and a link to a stage.
    const answer = await claude.call('suggest_changes', {
      journeyId: server.journeyId,
      commands: [
        { type: 'addStage', stage: { id: '$assess', name: 'Assess' } },
        {
          type: 'addElement',
          element: { stageId: '$return', laneId, type: 'action', title: 'Call the family' },
        },
        {
          type: 'addElement',
          element: { id: '$check', stageId: '$assess', laneId, type: 'action', title: 'Check' },
        },
        { type: 'linkElements', link: { from: '$check', to: '$assess', kind: 'flow' } },
      ],
    });

    expect(answer.isError).toBe(true);
    expect(answer.structured).toBeUndefined();
    expect(answer.text.split('\n')).toStrictEqual([
      'The suggestion has 2 problems, so nothing was filed. Fix them and send it again.',
      'Command 2 (addElement "Call the family"), element.stageId: "$return" isn\'t defined by an ' +
        'earlier command. Define it first, for example in addStage as stage.id "$return", or use ' +
        'the id of an existing stage from get_blueprint_context.',
      'Command 4 (linkElements), link.to: "$assess" is a stage, but link.to needs an element.',
    ]);

    // Nothing was filed: the suggestions table was never written, and the app shows no badge.
    expect(await server.suggestions()).toStrictEqual({ rev: 0, suggestions: [] });
    expect(await server.state()).toStrictEqual(before);
    await pause(LIVE_LIMIT_MS);
    await expect(suggestionsButton(page)).toHaveAccessibleName('Suggestions');
    await expect(suggestionsBadge(page)).toHaveCount(0);
  });

  test('from Claude Desktop, which calls itself claude-ai, say so as claude-desktop', async ({
    page,
    server,
    mcp,
  }) => {
    await openApp(page, appPath(server, 1), 1);
    const desktop = await mcp.connect('claude-ai');
    const filed = await file(desktop, server, DISCHARGE, DISCHARGE_DOCUMENT);
    await waitForWaiting(page, 1, filed.returnedAt, "Claude Desktop's name");
    expect(filed.suggestion.source).toStrictEqual({ kind: 'assistant', client: 'claude-desktop' });

    await openInbox(page);
    const item = inboxItem(page, DISCHARGE_TITLE);
    await expect(item).toContainText('Claude (claude-desktop)');
    await item.click();
    await expect(reviewPanel(page)).toContainText('Suggested by Claude (claude-desktop), ');
  });
});
