import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import type { Page } from '@playwright/test';

import { appPath, openApp, waitForSettled } from './app.js';
import {
  BRANCH_FIXTURE,
  listBranches,
  PENDING_SEED_KEY,
  postAsApp,
  recordThroughMcp,
  versionOf,
  waitForStatus,
} from './branches.js';
import {
  decideForm,
  decisionsTab,
  getFlow,
  openDecisions,
  PHARMACY_PROPOSAL,
  proposalView,
  proposePharmacy,
  waitForDecisionsWaiting,
} from './decisions.js';
import { expect, Guards, test as base, testServer } from './fixtures.js';
import type { McpClients, TestServer } from './fixtures.js';
import { expectGridMatchesServer } from './grid.js';
import { readMcpFixture, readSuggestCall } from './mcp.js';
import { linesOf, runRestore, sandboxFixture, startServerProcess } from './processes.js';
import type { Sandbox } from './processes.js';
import {
  cardIdsOnCanvas,
  inboxItem,
  openInbox,
  reviewPanel,
  statusArea,
  suggestThroughMcp,
  waitForWaiting,
} from './review.js';

// The backup round trip, end to end (docs/PACKAGING-CONTRACT.md 3, 7, B78): what a person does
// to move their work to a new database, with the real pieces. In the app, on the fixture's server,
// a few things happen so the backup is more than the seed: Claude records the seed's waiting
// account and its author saves and shares it; the pharmacy proposal is merged into version 2 as
// the M4 gate does; a suggestion is accepted, so the draft moves past version 2; and Claude writes
// the board summary. Then:
//
// - The Export menu's `Back up everything (JSON)` saves `journeymapper-backup-<date>.json`, named
//   for its `exportedAt` (UTC), whose text is `GET /api/backup`'s apart from `exportedAt`.
// - The built restore command restores it into a new database, saying what it restored and where.
// - The built server, started on that database, holds the same: `/api/state` deep-equals the
//   source's, so do the flow, the branches and the suggestions, and its own backup is the same
//   text apart from `exportedAt`. The app on it, in a browser context with its own guards, shows
//   the same grid, checked against its server as every grid test checks it.
// - Restoring again onto the same database is refused with the contract's message, and leaves
//   every file beside it as it was.

const test = base.extend<{ sandbox: Sandbox }>(sandboxFixture);

/** A nurse's account structured into changes to the seed journey, accepted in the app. */
const ACCOUNT = readSuggestCall('account-commands.json');
const ACCOUNT_TEXT = readMcpFixture('account-nurse.md');

/** What Claude writes on the board, so a board summary is in the backup too. */
const SUMMARY =
  'Three people who do this work ring the pharmacy before the home care visits start, and ' +
  'version 2 now says so. The metrics on this board are synthetic demo data.';

/** The kinds the restore counts, in the order it names them, with their words (3.4). */
const COUNTED = [
  ['journeys', 'journey', 'journeys'],
  ['versions', 'version', 'versions'],
  ['branches', 'branch', 'branches'],
  ['suggestions', 'suggestion', 'suggestions'],
  ['proposals', 'proposal', 'proposals'],
  ['decisions', 'decision', 'decisions'],
  ['investigations', 'investigation', 'investigations'],
] as const;

/** The parts of a backup this test reads (3.1). */
interface BackupFile {
  format: string;
  exportedAt: string;
  tables: Record<string, unknown[]>;
}

/**
 * The restore's counts in words, written from the backup's rows: `2 journeys, 4 versions and 1
 * decision`, a kind with none left out, `and` before the last.
 */
function countsInWords(backup: BackupFile): string {
  const parts = COUNTED.flatMap(([table, one, many]) => {
    const count = backup.tables[table]?.length ?? 0;
    return count === 0 ? [] : [`${count} ${count === 1 ? one : many}`];
  });
  const last = parts.pop() ?? 'nothing';
  return parts.length === 0 ? last : `${parts.join(', ')} and ${last}`;
}

/** The backup's `exportedAt` line, which is all that may differ between two backups. */
const EXPORTED_AT_LINE = /^ {2}"exportedAt": "[^"\n]*",$/gm;

/** A backup's text with its one `exportedAt` line set aside. */
function withoutExportedAt(text: string): string {
  expect(text.match(EXPORTED_AT_LINE), 'the backup has one exportedAt line').toHaveLength(1);
  return text.replace(EXPORTED_AT_LINE, '  "exportedAt": "(set aside)",');
}

/** `GET /api/backup`'s text, from the test process. */
async function backupText(server: TestServer): Promise<string> {
  const response = await fetch(`${server.url}/api/backup`);
  expect(response.status).toBe(200);
  return response.text();
}

/** Every file under a folder, by its path relative to it, with the SHA-256 of its bytes. */
function fileHashes(dir: string): Record<string, string> {
  const hashes: Record<string, string> = {};
  const walk = (folder: string, prefix: string): void => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = `${prefix}${entry.name}`;
      if (entry.isDirectory()) {
        walk(join(folder, entry.name), `${path}/`);
      } else {
        hashes[path] = createHash('sha256')
          .update(readFileSync(join(folder, entry.name)))
          .digest('hex');
      }
    }
  };
  walk(dir, '');
  return hashes;
}

/** Writes a measurement to the test's output and its annotations. */
function report(text: string): void {
  console.log(text);
  test.info().annotations.push({ type: 'measurement', description: text });
}

/** The top bar's Export button. */
function exportButton(page: Page) {
  return page.getByRole('button', { name: 'Export', exact: true });
}

/** The changes made before the backup, through MCP, the app and the app's own routes. */
async function changeTheWork(page: Page, server: TestServer, mcp: McpClients): Promise<void> {
  const journeyId = server.journeyId;
  const claude = await mcp.connect();

  // The seed's waiting account: Claude records it as a branch; its author saves and shares it.
  const accountId = server.seed.branchIds[PENDING_SEED_KEY];
  if (accountId === undefined) {
    throw new Error('The seed has no waiting account.');
  }
  await recordThroughMcp(claude, { branchId: accountId, commands: BRANCH_FIXTURE.commands });
  await waitForStatus(server, accountId, 'draft');
  expect((await postAsApp(server, `/api/branches/${accountId}/save`)).status).toBe(200);
  expect((await postAsApp(server, `/api/branches/${accountId}/share`)).status).toBe(200);
  await waitForStatus(server, accountId, 'shared');

  // The pharmacy proposal from the three branches behind its gap, merged in the app.
  await openApp(page, appPath(server, 1), 1);
  const { proposed } = await proposePharmacy(claude, journeyId);
  await waitForDecisionsWaiting(page, 2, proposed.returnedAt, 'Backup round trip');
  await openDecisions(page);
  await decisionsTab(page, 'Waiting')
    .getByRole('button')
    .filter({ hasText: PHARMACY_PROPOSAL.title })
    .click();
  await expect(
    proposalView(page).getByRole('heading', { level: 2, name: PHARMACY_PROPOSAL.title }),
  ).toBeVisible();
  const decide = decideForm(page);
  await expect(decide.outcome('Merge into version 2')).toBeChecked();
  await decide.why.fill('Three accounts agree. The map should say so.');
  await decide.form.getByRole('button', { name: 'Merge and release version 2' }).click();
  await page
    .getByRole('dialog', { name: 'Merge this proposal and release version 2?' })
    .getByRole('button', { name: 'Merge and release version 2' })
    .click();
  await expect(statusArea(page).getByText('Released version 2.', { exact: true })).toBeVisible();
  await waitForSettled(page, 1);
  expect(versionOf((await server.state()).state, journeyId).number).toBe(2);

  // A suggestion Claude files, accepted in the app: the draft moves past version 2.
  const filed = await suggestThroughMcp(claude, ACCOUNT, ACCOUNT_TEXT, (id) =>
    server.suggestion(id),
  );
  await waitForWaiting(page, 1, filed.returnedAt, 'Backup round trip');
  const name = (await server.draft()).journey.name;
  await openInbox(page);
  await inboxItem(page, name).click();
  const lines = filed.suggestion.summary.length;
  await reviewPanel(page)
    .getByRole('button', { name: `Accept ${lines} lines`, exact: true })
    .click();
  await expect(
    statusArea(page).getByText(`Accepted all ${lines} lines.`, { exact: true }),
  ).toBeVisible();
  await expect.poll(async () => (await server.suggestion(filed.id)).status).toBe('accepted');
  await waitForSettled(page, 1);

  // Claude writes the board summary.
  const written = await claude.call('set_board_narrative', { journeyId, text: SUMMARY });
  expect(written.isError, written.text).toBe(false);
}

test('the backup the app saves restores with the restore command into a server that holds the same', async ({
  page,
  server,
  mcp,
  sandbox,
  browser,
}) => {
  test.setTimeout(180_000);
  await changeTheWork(page, server, mcp);

  // The backup, from the Export menu.
  await openApp(page, appPath(server, 1), 1);
  await exportButton(page).click();
  const started = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Back up everything (JSON)', exact: true }).click();
  const download = await started;
  const backupFile = join(sandbox.folder, 'downloads', download.suggestedFilename());
  mkdirSync(dirname(backupFile), { recursive: true });
  await download.saveAs(backupFile);
  await expect(statusArea(page)).toBeEmpty();

  // Its name is its exportedAt's date in UTC, and its text is the server's apart from exportedAt.
  const text = await readFile(backupFile, 'utf8');
  const backup = JSON.parse(text) as BackupFile;
  expect(backup.format).toBe('journeymapper-backup');
  expect(download.suggestedFilename()).toBe(
    `journeymapper-backup-${new Date(backup.exportedAt).toISOString().slice(0, 10)}.json`,
  );
  const served = await backupText(server);
  expect(withoutExportedAt(text)).toBe(withoutExportedAt(served));
  // More than the seed: the merge's decision, the accepted suggestion and the board summary.
  for (const table of ['decisions', 'suggestions', 'board_narratives']) {
    expect(backup.tables[table]?.length, table).toBeGreaterThan(0);
  }

  // What the source holds, read once the backup is saved; nothing changes it after.
  const source = {
    state: await server.state(),
    flow: await getFlow(server),
    branches: await listBranches(server),
    suggestions: await server.suggestions(),
  };

  // The restore command, into a new database.
  const restoredDb = join(sandbox.folder, 'restored', 'blueprint.sqlite');
  const restore = await runRestore(sandbox, backupFile, restoredDb);
  expect(restore.code, restore.stderr).toBe(0);
  expect(restore.stderr).toBe('');
  expect(linesOf(restore.stdout).at(-1)).toBe(
    `Restored ${countsInWords(backup)} into ${restoredDb}. Start journeymapper with pnpm start.`,
  );
  report(`The restore said: ${linesOf(restore.stdout).join(' / ')}`);

  // The built server on it holds the same as the source.
  const child = await startServerProcess(sandbox, { db: restoredDb, seed: false });
  expect(child.stdout(), 'a database with a service is used as it is').not.toContain('Loaded');
  const restored = testServer(child.url, server.seed, join(dirname(restoredDb), 'exports'));
  expect(await restored.state()).toStrictEqual(source.state);
  expect(await getFlow(restored)).toStrictEqual(source.flow);
  expect(await listBranches(restored)).toStrictEqual(source.branches);
  expect(await restored.suggestions()).toStrictEqual(source.suggestions);
  expect(withoutExportedAt(await backupText(restored))).toBe(withoutExportedAt(served));

  // The app on it, in a context of its own with its own guards, shows the same grid.
  const context = await browser.newContext({
    baseURL: restored.url,
    viewport: page.viewportSize(),
  });
  try {
    const guards = new Guards(new URL(restored.url).origin);
    await guards.watchContext(context);
    const restoredPage = await context.newPage();
    await openApp(restoredPage, appPath(restored, 1), 1);
    const shown = await expectGridMatchesServer(restoredPage, restored);
    await openApp(page, appPath(server, 1), 1);
    const original = await expectGridMatchesServer(page, server);
    expect(shown.layout).toStrictEqual(original.layout);
    expect(await cardIdsOnCanvas(restoredPage)).toStrictEqual(await cardIdsOnCanvas(page));
    await restoredPage.evaluate(() => 0);
    guards.assertClean();
  } finally {
    await context.close();
  }

  // Restoring again onto the same database is refused, and nothing beside it changes.
  await child.stop();
  const before = fileHashes(dirname(restoredDb));
  const again = await runRestore(sandbox, backupFile, restoredDb);
  expect(again.code).toBe(1);
  expect(again.stdout).toBe('');
  expect(linesOf(again.stderr)).toStrictEqual([
    `${restoredDb} already exists. Stop journeymapper, then move or rename that file and run ` +
      'pnpm restore again, or restore to another file with --db <path>.',
  ]);
  expect(fileHashes(dirname(restoredDb))).toStrictEqual(before);
});
