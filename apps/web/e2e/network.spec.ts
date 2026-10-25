import { existsSync, mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { slug } from '@journeymapper/exports';
import type { Element } from '@journeymapper/model';
import type { Page } from '@playwright/test';

import { appPath, elementByTitle, openApp, waitForSettled } from './app.js';
import {
  accountForm,
  branchesButton,
  branchesPanel,
  journeyLink,
  NURSE_ACCOUNT,
  openMyStep,
  overlayBannerText,
  SAVED_ACCOUNT_TEXT,
  SEED_PLAN,
  versionOf,
} from './branches.js';
import {
  decisionsTab,
  openDecisions,
  openDecisionsTab,
  proposalView,
  waitingItem,
} from './decisions.js';
import {
  currentLayer,
  getExports,
  openAt,
  SHARED_RECORD,
  stepPath,
  TECHNICAL_PAGE,
} from './depth.js';
import { expect, test as base, testServer } from './fixtures.js';
import type { TestServer } from './fixtures.js';
import { expectGridMatchesServer } from './grid.js';
import { readMcpFixture, readSuggestCall, startMcp } from './mcp.js';
import type { McpSession, ToolAnswer } from './mcp.js';
import {
  childEnvironment,
  HOOK_URL,
  hookSettings,
  outboundAttempts,
  readNetworkLog,
  runNode,
  runRestore,
  seedAsLoaded,
  startServerProcess,
  sandboxFixture,
} from './processes.js';
import type { NetworkAttempt, Sandbox, ServerProcess } from './processes.js';
import {
  inboxItem,
  openInbox,
  reviewPanel,
  statusArea,
  suggestionsButton,
  suggestThroughMcp,
} from './review.js';
import {
  cardPicture,
  DRAWING_LIMIT_MS,
  describeScene,
  expectPictureShown,
  kitchenScene,
  panelPicture,
  PictureWatch,
  pictureSection,
  renderKeyOf,
} from './visual.js';

// The network check (docs/PACKAGING-CONTRACT.md 5.2, D37, B80), run by `pnpm check:network` and
// with the rest of the end-to-end suite. Each of journeymapper's own Node processes runs with the
// network hook (scripts/network/hook.mjs, 5.1) loaded and blocking on, logging every connection,
// UDP send and DNS lookup it tries to a file of its own:
//
// 1. The built server, `node apps/server/dist/main.js --seed --port 0`, on a temporary database.
// 2. The MCP server, `node apps/mcp/dist/index.js --server <url>`, with the hook through
//    NODE_OPTIONS, as a child process gets it. It calls every tool that says it only reads, and
//    `suggest_changes` once. `get_picture` reads one of the demo's drawings from the server.
// 3. The browser drives the app on that server through its main flows: levels 0 to 4 with the
//    demo's drawings, a scene written in the panel and drawn in the page (its Web Worker and
//    three.js, bundled with the app) then kept on the server, Suggestions, My step, Branches and
//    Gaps, Decisions with every tab and a version's exports with a file downloaded, the board,
//    and every item of the Export menu. The browser's side is the fixture's guards: any request
//    off the app's own origin, console error or CSP violation fails the test.
// 4. The built restore command, on the backup the browser downloaded, into another file.
//
// Then everything is stopped and the logs are read: no entry may be anything but local. The MCP
// server's log must hold its connections to the server on 127.0.0.1, which shows the hook was
// really loaded there. The server and the restore command connect to nothing, so their logs are
// empty; what shows the hook was loaded into them is that the log exists at all, since the hook
// makes the file as it loads and nothing else writes there. A second test shows the check can
// fail: a process that tries to reach another computer is read as outbound.
//
// What it can't see (B80): worker threads, native addons and processes that aren't Node, none of
// which journeymapper uses; and the browser's own traffic outside the page, which the guards
// don't see either.

/** A nurse's account structured into changes to the seed journey: the one suggestion filed. */
const ACCOUNT = readSuggestCall('account-commands.json');
const ACCOUNT_TEXT = readMcpFixture('account-nurse.md');

/** The Export menu's items, in order (PACKAGING-CONTRACT 3.5). */
const EXPORT_ITEMS = [
  'Export as SVG',
  'Export as PNG',
  'Export as Mermaid',
  'Back up everything (JSON)',
] as const;

/** The Decisions panel's four tabs (DECISION-CONTRACT 6.2). */
const DECISIONS_TABS = ['Waiting', 'Decided', 'Investigations', 'Versions'] as const;

/** A frontstage step whose scene the demo ships drawn (B96): `get_picture` reads it. */
const PICTURED_STEP = 'Visit at home each week';

/** A frontstage step without a picture: the browser writes a scene for it, and draws it. */
const SCENE_STEP = 'Check medicines at home';

/** Writes a measurement to the test's output and its annotations. */
function report(text: string): void {
  console.log(text);
  test.info().annotations.push({ type: 'measurement', description: text });
}

// --- The server, started with the hook ------------------------------------------------------------

/** The built server running with the hook, and where each process writes its log. */
interface Hooked {
  child: ServerProcess;
  logs: { server: string; mcp: string; restore: string };
}

const test = base.extend<{ sandbox: Sandbox; hooked: Hooked }>({
  ...sandboxFixture,

  hooked: async ({ sandbox }, provide) => {
    const logs = {
      server: join(sandbox.folder, 'logs', 'server.jsonl'),
      mcp: join(sandbox.folder, 'logs', 'mcp.jsonl'),
      restore: join(sandbox.folder, 'logs', 'restore.jsonl'),
    };
    mkdirSync(dirname(logs.server), { recursive: true });
    // No log yet: whatever is there after the start, the hook wrote.
    expect(Object.values(logs).filter((log) => existsSync(log))).toEqual([]);
    const child = await startServerProcess(sandbox, {
      db: join(sandbox.folder, 'data', 'blueprint.sqlite'),
      seed: true,
      networkLog: logs.server,
    });
    await provide({ child, logs });
  },

  // The fixtures' `server` is this child process, so `baseURL`, `guards` and `page` point at it.
  server: async ({ hooked }, provide) => {
    const exportsDir = join(dirname(hooked.child.db), 'exports');
    await provide(testServer(hooked.child.url, await seedAsLoaded(), exportsDir));
  },
});

// --- Reading the logs -------------------------------------------------------------------------------

/**
 * A process's log, read as the check reads it, with what in it went anywhere but this computer.
 * The file must exist: the hook makes it as it loads.
 */
function readLog(file: string): { attempts: NetworkAttempt[]; outbound: NetworkAttempt[] } {
  expect(existsSync(file), `the hook made ${file} as it loaded`).toBe(true);
  const attempts = readNetworkLog(file);
  return { attempts, outbound: outboundAttempts(attempts) };
}

/** A log in a few words, for the report. */
function described(what: string, attempts: readonly NetworkAttempt[]): string {
  const local = attempts.filter((attempt) => attempt.local).length;
  const pids = new Set(attempts.map((attempt) => attempt.pid)).size;
  return (
    `${what}: ${attempts.length} attempts from ${pids} processes, ${local} local, ` +
    `${attempts.length - local} outbound`
  );
}

// --- The MCP server ------------------------------------------------------------------------------

/**
 * The arguments for each MCP tool that only reads, so each is called with something it accepts.
 * The check calls the tools the server lists as read-only, and this list must name exactly
 * those: a new read tool fails the check until it is added here. `pictured` is a step with a
 * scene the server holds a drawing of, so `get_picture` fetches it.
 */
function readToolArguments(
  server: TestServer,
  step: Element,
  pictured: Element,
): Record<string, object> {
  const journeyId = server.journeyId;
  return {
    list_journeys: {},
    get_blueprint_context: { depth: 4, journeyId },
    get_element_detail: { elementId: step.id },
    lint_blueprint: { journeyId },
    list_suggestions: {},
    list_pending_accounts: {},
    list_gaps: { journeyId },
    list_branches: { journeyId },
    list_open_decisions: {},
    get_decision: { id: server.seed.flow.proposalIds.open },
    get_board_data: { journeyId },
    audit_blueprint: { journeyId },
    get_picture_kit: { journeyId },
    get_picture: { elementId: pictured.id },
  };
}

/**
 * Calls every tool the MCP server lists as read-only, once each; none may answer an error.
 * Returns each tool's answer, by name.
 */
async function callEveryReadTool(
  claude: McpSession,
  server: TestServer,
  step: Element,
  pictured: Element,
): Promise<Map<string, ToolAnswer>> {
  const reads = (await claude.listTools()).filter((tool) => tool.readOnly).map((tool) => tool.name);
  const args = readToolArguments(server, step, pictured);
  expect(reads.toSorted(), 'the check has arguments for exactly the tools that read').toEqual(
    Object.keys(args).toSorted(),
  );
  const answers = new Map<string, ToolAnswer>();
  for (const name of reads) {
    const answer = await claude.call(name, { ...args[name] });
    expect(answer.isError, `${name}: ${answer.text}`).toBe(false);
    answers.set(name, answer);
  }
  return answers;
}

// --- The browser ---------------------------------------------------------------------------------

/** The top bar's Export button. */
function exportButton(page: Page) {
  return page.getByRole('button', { name: 'Export', exact: true });
}

/**
 * Chooses every item of the Export menu at level 1 and checks each file's name; saves the backup
 * into `folder` and returns its path.
 */
async function exportEverything(page: Page, server: TestServer, folder: string): Promise<string> {
  await openApp(page, appPath(server, 1), 1);
  const journeySlug = slug((await server.draft()).journey.name);
  let backup: string | undefined;
  for (const item of EXPORT_ITEMS) {
    await exportButton(page).click();
    await expect(exportButton(page)).toHaveAttribute('aria-expanded', 'true');
    const started = page.waitForEvent('download');
    await page.getByRole('button', { name: item, exact: true }).click();
    const file = await started;
    const name = file.suggestedFilename();
    if (item === 'Back up everything (JSON)') {
      expect(name).toMatch(/^journeymapper-backup-\d{4}-\d{2}-\d{2}\.json$/);
      backup = join(folder, name);
      await file.saveAs(backup);
    } else {
      const extension = {
        'Export as SVG': 'svg',
        'Export as PNG': 'png',
        'Export as Mermaid': 'mmd',
      }[item];
      expect(name).toBe(`${journeySlug}.${extension}`);
    }
    expect(
      (await readFile(await file.path())).length,
      `${name} has something in it`,
    ).toBeGreaterThan(0);
    await expect(exportButton(page)).toBeFocused();
  }
  await expect(statusArea(page)).toBeEmpty();
  if (backup === undefined) {
    throw new Error('The Export menu saved no backup.');
  }
  return backup;
}

/**
 * Drives the app through its main flows on the hooked server. Returns the backup file the Export
 * menu saved.
 */
async function driveTheApp(
  page: Page,
  server: TestServer,
  step: Element,
  folder: string,
): Promise<string> {
  const { state } = await server.state();
  const draft = state.journeys[server.journeyId]?.draft;
  if (draft === undefined) {
    throw new Error('The server has no frailty draft.');
  }
  const name = draft.journey.name;

  // Levels 0 to 3, each grid as the server holds it, and the step's detail at level 4.
  await openApp(page, appPath(server, 0), 0);
  await expect(currentLayer(page).getByText(name).first()).toBeVisible();
  await openApp(page, appPath(server, 1), 1);
  await expectGridMatchesServer(page, server);
  await openApp(page, appPath(server, 2, { stageId: step.stageId }), 2);
  await expectGridMatchesServer(page, server);
  await openApp(page, appPath(server, 3, { stageId: step.stageId, elementId: step.id }), 3);
  await expectGridMatchesServer(page, server);
  await openAt(page, stepPath(server, 4, step), 4);
  await expect(
    currentLayer(page).getByRole('heading', { name: TECHNICAL_PAGE.title }),
  ).toBeVisible();

  // Pictures: the demo's drawings at level 1, then a scene written for a step without one, drawn
  // in the page's worker and kept on the server.
  const watch = new PictureWatch(page);
  await openApp(page, appPath(server, 1), 1);
  const pictured = elementByTitle(draft, PICTURED_STEP);
  await expectPictureShown(cardPicture(page, pictured.id));
  const sceneStep = elementByTitle(draft, SCENE_STEP);
  await openApp(
    page,
    appPath(server, 3, { stageId: sceneStep.stageId, elementId: sceneStep.id }),
    3,
  );
  await expect(pictureSection(page).getByText('No picture', { exact: true })).toBeVisible();
  await describeScene(
    page,
    kitchenScene(draft, 'network-check'),
    'The community nurse checks the medicines with Grace at her table.',
  );
  await expectPictureShown(panelPicture(page), DRAWING_LIMIT_MS);
  const key = await renderKeyOf(await server.draft(), sceneStep.id, 'frame');
  await expect
    .poll(() => watch.stored().map((answer) => `${answer.key} ${answer.status}`), {
      message: 'the drawing to be kept on the server',
    })
    .toStrictEqual([`${key} 200`]);
  expect(watch.workers, 'the page drew it in its worker').toHaveLength(1);

  // Suggestions: the one Claude filed, opened for review.
  await openApp(page, appPath(server, 1), 1);
  await expect(suggestionsButton(page)).toHaveAccessibleName('Suggestions, 1 waiting');
  await openInbox(page);
  await inboxItem(page, name).click();
  await expect(reviewPanel(page).getByRole('heading', { level: 2, name })).toBeVisible();
  await waitForSettled(page, 1);

  // My step: pick the journey and a stage, and save an account.
  const stageName = draft.stages[step.stageId]?.name ?? '';
  await openMyStep(page);
  await journeyLink(page, versionOf(state, server.journeyId).snapshot.journey.name).click();
  await page
    .getByRole('list', { name: 'Stages' })
    .getByRole('link', { name: stageName, exact: true })
    .click();
  await expect(page.getByText(`Stage: ${stageName}`, { exact: true })).toBeVisible();
  const form = accountForm(page);
  await form.role.fill('Ward nurse');
  await form.text.fill(NURSE_ACCOUNT);
  await form.save.click();
  await expect(page.getByText(SAVED_ACCOUNT_TEXT, { exact: true })).toBeVisible();

  // Branches and Gaps: both tabs, and the gap ready for a proposal shown over version 1.
  await openApp(page, appPath(server, 1), 1);
  await branchesButton(page).click();
  const panel = branchesPanel(page);
  await expect(panel.getByRole('tabpanel', { name: 'Branches' })).toBeVisible();
  await panel.getByRole('tab', { name: 'Gaps' }).click();
  const ready = panel
    .getByRole('tabpanel', { name: 'Gaps' })
    .getByRole('button')
    .filter({ hasText: 'Ready for a proposal' });
  await expect(ready).toHaveCount(1);
  await ready.click();
  await expect(page.getByText(overlayBannerText('GP'), { exact: true })).toBeVisible();
  await waitForSettled(page, 2);

  // Decisions: every tab; Claude's waiting proposal opened; version 1's exports, one downloaded.
  await openApp(page, appPath(server, 1), 1);
  await openDecisions(page);
  for (const tab of DECISIONS_TABS) {
    await openDecisionsTab(page, tab);
  }
  const version = versionOf(state, server.journeyId);
  const item = decisionsTab(page, 'Versions')
    .locator('li.jm-version-item')
    .filter({ hasText: 'Version 1' });
  await expect(item).toHaveCount(1);
  await item.getByRole('button', { name: 'Exports', exact: true }).click();
  const served = await getExports(server, version.id);
  await expect(item.locator('.jm-version-exports__title')).toHaveText(
    served.files.map((file) => file.title),
  );
  const skill = served.files.find((file) => file.kind === 'skill');
  if (skill === undefined) {
    throw new Error('Version 1 has no SKILL.md.');
  }
  const started = page.waitForEvent('download');
  await item.getByRole('button', { name: `Download ${skill.title}`, exact: true }).click();
  const download = await started;
  expect(download.suggestedFilename()).toBe(
    `${served.journeySlug}-version-1-${skill.path.replace(/\//g, '-')}`,
  );
  expect(await readFile(await download.path(), 'utf8')).toBe(skill.text);
  await openDecisionsTab(page, 'Waiting');
  await waitingItem(page, SEED_PLAN.flow.openProposal.title).click();
  await expect(proposalView(page).getByRole('heading', { level: 2 })).toBeVisible();
  await waitForSettled(page, 1);

  // The board.
  await page.goto(`/board?journey=${server.journeyId}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`${name} Board`);
  await expect(page.getByRole('region', { name: 'Last decisions' })).toBeVisible();

  // Every item of the Export menu, keeping the backup.
  return exportEverything(page, server, folder);
}

// --- The check -----------------------------------------------------------------------------------

test.describe('The network check', () => {
  test('no part of journeymapper makes an outbound call: the server, the app, the MCP server and restore', async ({
    page,
    guards,
    server,
    hooked,
    sandbox,
  }) => {
    test.setTimeout(240_000);
    const { logs } = hooked;
    const serverPort = Number(new URL(server.url).port);

    // The server runs the seed with the ids loaded here, and the hook made its log as it loaded.
    const { state } = await server.state();
    expect(state.services[server.serviceId], 'the seed service').toBeDefined();
    const draft = state.journeys[server.journeyId]?.draft;
    if (draft === undefined) {
      throw new Error('The server has no frailty draft.');
    }
    expect(existsSync(logs.server), 'the hook made the server log as it loaded').toBe(true);
    const step = elementByTitle(draft, SHARED_RECORD);

    // The MCP server, with the hook through NODE_OPTIONS, blocking on: every read tool, then a
    // suggestion filed.
    expect(existsSync(logs.mcp)).toBe(false);
    const claude = await startMcp(server.url, 'claude-code', {
      env: { NODE_OPTIONS: `--import=${HOOK_URL}`, ...hookSettings(logs.mcp) },
    });
    sandbox.defer(() => claude.close());
    await expect
      .poll(() => claude.stderr(), { message: 'the MCP server to say which server it uses' })
      .toContain(`journeymapper MCP server, using ${server.url}\n`);
    const pictured = elementByTitle(draft, PICTURED_STEP);
    const answers = await callEveryReadTool(claude, server, step, pictured);
    // get_picture read the drawing the server keeps for the step's scene, from 127.0.0.1.
    const picture = answers.get('get_picture');
    expect(picture?.structured).toMatchObject({ drawn: true, framing: 'frame' });
    expect(picture?.images.map((image) => image.mimeType)).toStrictEqual(['image/png']);
    const filed = await suggestThroughMcp(claude, ACCOUNT, ACCOUNT_TEXT, (id) =>
      server.suggestion(id),
    );
    expect(filed.suggestion.status).toBe('pending');
    const reads = [...answers.keys()];
    report(`MCP: called ${reads.length} read tools (${reads.join(', ')}) and suggest_changes`);

    // The browser, through the main flows, under the guards.
    const folder = join(sandbox.folder, 'downloads');
    mkdirSync(folder, { recursive: true });
    const backup = await driveTheApp(page, server, step, folder);
    // Whatever the page logged has arrived; then it goes, so stopping the server can't upset it.
    await page.evaluate(() => 0);
    guards.assertClean();
    report(`Browser: ${guards.requests.length} requests, every one to ${server.url}`);
    await page.close();

    // The restore command, with the hook, on the backup the browser saved.
    const restoredDb = join(sandbox.folder, 'restored', 'blueprint.sqlite');
    const restored = await runRestore(sandbox, backup, restoredDb, { networkLog: logs.restore });
    expect(restored.code, restored.stderr).toBe(0);
    expect(existsSync(restoredDb)).toBe(true);

    // Stop everything and wait until each process has exited.
    await claude.close();
    await claude.exited;
    const stopped = await hooked.child.stop();
    report(`Server stopped: ${JSON.stringify(stopped)}`);

    // The logs: nothing but local attempts, and the MCP server's connections to the server.
    const serverLog = readLog(logs.server);
    const mcpLog = readLog(logs.mcp);
    const restoreLog = readLog(logs.restore);
    report(described('Server log', serverLog.attempts));
    report(described('MCP server log', mcpLog.attempts));
    report(described('Restore log', restoreLog.attempts));
    expect(serverLog.outbound, 'the server tried to reach another computer').toEqual([]);
    expect(mcpLog.outbound, 'the MCP server tried to reach another computer').toEqual([]);
    expect(restoreLog.outbound, 'restore tried to reach another computer').toEqual([]);
    expect(
      mcpLog.attempts.filter(
        (attempt) =>
          attempt.kind === 'tcp' && attempt.host === '127.0.0.1' && attempt.port === serverPort,
      ).length,
      'the MCP server connected to the server on 127.0.0.1, so the hook was loaded there',
    ).toBeGreaterThan(0);
  });

  test('can fail: a process that tries to reach another computer is read as outbound', async ({
    sandbox,
  }) => {
    // The same hook and settings, in a process that tries what journeymapper never may.
    const log = join(sandbox.folder, 'outbound.jsonl');
    const script =
      "try { await fetch('http://192.0.2.1/'); console.log('reached'); } " +
      'catch (error) { console.log(error.cause?.code ?? error.code); }';
    const run = await runNode(
      sandbox,
      ['--import', HOOK_URL, '--input-type=module', '--eval', script],
      childEnvironment(hookSettings(log)),
    );
    expect(run.code, run.stderr).toBe(0);
    expect(run.stdout.trim(), 'the hook blocked it').toBe('EJOURNEYMAPPER_BLOCKED');

    const { attempts, outbound } = readLog(log);
    expect(attempts).toHaveLength(1);
    expect(outbound).toEqual([
      expect.objectContaining({ kind: 'tcp', host: '192.0.2.1', port: 80, local: false }),
    ]);
  });
});
