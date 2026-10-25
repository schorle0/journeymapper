import { AxeBuilder } from '@axe-core/playwright';
import { LOCAL_USER, officialVersion } from '@journeymapper/model';
import type { Branch, GapView, Id, Version, WorkspaceState } from '@journeymapper/model';
import { buildFrailtySeed, createSeedContext, seedId } from '@journeymapper/seed';
import type { ExpectedGap, SeedBranch, SeedBranchDiff } from '@journeymapper/seed';
import type { Locator, Page } from '@playwright/test';

import { escapeRegExp } from './app.js';
import { expect, SEED_NOW, test } from './fixtures.js';
import type { TestServer } from './fixtures.js';
import { readMcpFixture, readSummaryLines } from './mcp.js';
import type { McpSession, ToolAnswer } from './mcp.js';

// Helpers for the M3 end-to-end tests (docs/BRANCH-CONTRACT.md 8): the seed's branches and the
// oracle written by hand beside them, the branch routes read from the test process, a branch
// recorded through the real MCP server, My step's parts, axe, and moving focus with Tab alone.

// --- The seed's branches and their oracle ------------------------------------------------------

/** The seed's plan, built with the clock the test servers load it at. */
export const SEED_PLAN = buildFrailtySeed(createSeedContext(SEED_NOW));

/** The keys of the three shared seed branches, in the order the plan lists them. */
export const SHARED_SEED_KEYS = ['nurse', 'home-care-worker', 'gp'] as const;
export type SharedSeedKey = (typeof SHARED_SEED_KEYS)[number];

/** The seed's account that waits for Claude: by the local user, about Manage change. */
export const PENDING_SEED_KEY = 'pending-account';

/** A seed branch from the plan, by its key; throws when the plan has none. */
export function seedBranch(key: string): SeedBranch {
  const found = SEED_PLAN.branches.find((branch) => branch.key === key);
  if (found === undefined) {
    throw new Error(`The seed plan has no branch with the key "${key}".`);
  }
  return found;
}

/** What one kind of change marks, by element and by link. */
export interface ExpectedIds {
  elements: Id[];
  links: Id[];
}

/** The ids a branch adds, removes, changes and moves, from the keys written by hand. */
export interface ExpectedMarks {
  added: ExpectedIds;
  removed: ExpectedIds;
  changed: ExpectedIds;
  moved: ExpectedIds;
}

export const MARK_KINDS = ['added', 'removed', 'changed', 'moved'] as const;

/** Whether a readable seed key names a link: `link.…`, or a branch's own `branch.<key>.link.…`. */
function isLinkKey(key: string): boolean {
  return /(^|\.)link\./.test(key);
}

/** Whether a readable seed key names an element. */
function isElementKey(key: string): boolean {
  return /(^|\.)element\./.test(key);
}

/** Splits keys into element and link ids with `seedId`, sorted; throws on any other kind. */
export function idsOfKeys(keys: readonly string[]): ExpectedIds {
  const elements: Id[] = [];
  const links: Id[] = [];
  for (const key of keys) {
    if (isLinkKey(key)) {
      links.push(seedId(key));
    } else if (isElementKey(key)) {
      elements.push(seedId(key));
    } else {
      throw new Error(`The key "${key}" names neither an element nor a link.`);
    }
  }
  return { elements: elements.toSorted(), links: links.toSorted() };
}

/** A branch's hand-written `expectedDiff`, as ids. */
export function expectedMarks(diff: SeedBranchDiff): ExpectedMarks {
  return {
    added: idsOfKeys(diff.added),
    removed: idsOfKeys(diff.removed),
    changed: idsOfKeys(diff.changed),
    moved: idsOfKeys(diff.moved),
  };
}

/** The plan's hand-written gaps, in the order the gap rules sort them. */
export function expectedGaps(): readonly ExpectedGap[] {
  return SEED_PLAN.expectedGaps;
}

// --- The branch routes, from the test process ---------------------------------------------------

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`GET ${url} answered ${response.status}: ${await response.text()}`);
  }
  return (await response.json()) as T;
}

/** `GET /api/branches/:id`: one branch the local user may see. */
export async function getBranch(server: TestServer, id: Id): Promise<Branch> {
  return (await getJson<{ branch: Branch }>(`${server.url}/api/branches/${id}`)).branch;
}

/** `GET /api/branches`, with an optional status: the branches the local user may see. */
export async function listBranches(
  server: TestServer,
  status?: Branch['status'],
): Promise<Branch[]> {
  const query = status === undefined ? '' : `?status=${status}`;
  return (await getJson<{ branches: Branch[] }>(`${server.url}/api/branches${query}`)).branches;
}

/** `GET /api/journeys/:id/gaps`: the gaps on the journey's official version, sorted. */
export async function getGaps(
  server: TestServer,
  journeyId: Id = server.journeyId,
): Promise<{ versionId: Id | null; gaps: GapView[] }> {
  return getJson(`${server.url}/api/journeys/${journeyId}/gaps`);
}

/**
 * A write as the app sends it: a POST with the app's own `Origin`, which the branch routes that
 * save, share and discard require (BRANCH-CONTRACT 4).
 */
export async function postAsApp(
  server: TestServer,
  path: string,
  body: unknown = {},
): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`${server.url}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: server.url },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

/** The journey's official version, from the server's state; throws when it has none. */
export function versionOf(state: WorkspaceState, journeyId: Id): Version {
  const version = officialVersion(state, journeyId);
  if (version === undefined) {
    throw new Error(`The journey ${journeyId} has no official version.`);
  }
  return version;
}

/** Waits until the server holds the branch with this status, and returns it. */
export async function waitForStatus(
  server: TestServer,
  id: Id,
  status: Branch['status'],
): Promise<Branch> {
  await expect
    .poll(async () => (await getBranch(server, id)).status, {
      message: `the branch ${id} to be ${status}`,
    })
    .toBe(status);
  return getBranch(server, id);
}

/** Whether the local user wrote the branch. */
export function isLocalUsers(branch: Branch): boolean {
  return branch.author.kind === 'person' && branch.author.userId === LOCAL_USER.userId;
}

// --- Claude's part, from the MCP package's fixtures ---------------------------------------------

/** `fixtures/account-branch-commands.json`: a ward nurse's account as draft commands. */
export interface BranchFixture {
  journeyId: Id;
  authorRole: string;
  commands: unknown[];
}

function readBranchFixture(): BranchFixture {
  const parsed: unknown = JSON.parse(readMcpFixture('account-branch-commands.json'));
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('journeyId' in parsed) ||
    !('authorRole' in parsed) ||
    !('commands' in parsed) ||
    typeof parsed.journeyId !== 'string' ||
    typeof parsed.authorRole !== 'string' ||
    !Array.isArray(parsed.commands)
  ) {
    throw new Error('account-branch-commands.json is not a record_branch call with commands.');
  }
  return { journeyId: parsed.journeyId, authorRole: parsed.authorRole, commands: parsed.commands };
}

/** The ward nurse's branch: draft commands against version 1 of the frailty pathway. */
export const BRANCH_FIXTURE = readBranchFixture();

/** The ward nurse's account, as the person wrote it. */
export const NURSE_ACCOUNT = readMcpFixture('account-nurse.md');

/** The summary lines the server writes for the fixture's commands (the MCP package's snapshot). */
export const BRANCH_LINES = readSummaryLines('account-branch-summary.txt');

/** The stage all of the fixture's changes are in. */
export const FIXTURE_STAGE = 'Return home';

/** What `record_branch` answered, checked to be a success. */
export interface Recorded {
  answer: ToolAnswer;
  branchId: Id;
  /** Each placeholder, with its `$`, and the id it got. */
  ids: Record<string, Id>;
  reviewUrl: string;
}

/** Calls `record_branch`, which must succeed, and returns what it said. */
export async function recordThroughMcp(
  session: McpSession,
  args: Record<string, unknown>,
): Promise<Recorded> {
  const answer = await session.call('record_branch', args);
  expect(answer.isError, answer.text).toBe(false);
  const structured = answer.structured ?? {};
  const { branchId, ids, reviewUrl } = structured;
  if (
    typeof branchId !== 'string' ||
    typeof reviewUrl !== 'string' ||
    typeof ids !== 'object' ||
    ids === null
  ) {
    throw new Error(`record_branch answered without a branch: ${answer.text}`);
  }
  return { answer, branchId, ids: ids as Record<string, Id>, reviewUrl };
}

/** The id a placeholder got. */
export function placeholderId(recorded: Recorded, placeholder: string): Id {
  const id = recorded.ids[placeholder];
  if (id === undefined) {
    throw new Error(`record_branch gave no id to ${placeholder}.`);
  }
  return id;
}

// --- My step -------------------------------------------------------------------------------------

/** A phone held upright: My step is mobile first (BRANCH-CONTRACT 6.2). */
export const PHONE = { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true };

/** The frailty pathway's name, which its link in My step starts with. */
export function journeyLink(page: Page, name: string): Locator {
  return page.getByRole('link', { name: new RegExp(`^${escapeRegExp(name)} Version 1$`) });
}

/** Opens My step at a path and waits until the workspace has loaded. */
export async function openMyStep(page: Page, path = '/my-step'): Promise<void> {
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1, name: 'My step' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Your journey' })).toBeVisible();
}

/** My step's path for a journey and a stage. */
export function myStepStagePath(journeyId: Id, stageId: Id): string {
  return `/my-step?journey=${journeyId}&stage=${stageId}`;
}

/** The account form's parts. */
export function accountForm(page: Page) {
  const form = page.getByRole('form', { name: 'Tell us how it really works' });
  return {
    form,
    role: form.getByRole('textbox', { name: 'Your role' }),
    text: form.getByRole('textbox', { name: 'How it really works' }),
    save: form.getByRole('button', { name: 'Save my account' }),
  };
}

/** What My step says once an account is saved (BRANCH-CONTRACT 6.2). */
export const SAVED_ACCOUNT_TEXT =
  'Saved. Ask Claude to structure it: in Claude Code or Claude Desktop, say "Structure my pending accounts".';

/** A branch's item in My branches, by its id. */
export function myBranchItem(page: Page, branchId: Id): Locator {
  return page.locator(`li[data-branch="${branchId}"]`);
}

/** The open preview in My step. */
export function myStepPreview(page: Page): Locator {
  return page.getByRole('region', { name: 'Your branch over version 1' });
}

/** Whether the page scrolls sideways: its content is wider than the window. */
export async function scrollsSideways(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
}

// --- The grid's branch modes ---------------------------------------------------------------------

/** The grid at the frailty pathway's level 1 with a branch shown, as `branch=` links open it. */
export function branchPath(server: TestServer, branchId: Id, extra = ''): string {
  return (
    `/?level=1&service=${server.serviceId}&journey=${server.journeyId}&branch=${branchId}` + extra
  );
}

/** The overlay banner's words for a branch's role. */
export function overlayBannerText(role: string): string {
  return `Showing ${role}'s branch over version 1.`;
}

export const ADJUST_BANNER_TEXT = 'Adjusting your branch. Changes stay private until you share.';

/** The top bar's Branches button, whose name says how many are shared. */
export function branchesButton(page: Page): Locator {
  return page.getByRole('button', { name: /^Branches(, \d+ shared)?$/ });
}

/** The Branches panel. */
export function branchesPanel(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Branches', exact: true });
}

/** The cards of the current level layer of the canvas whose ids start with `prefix`. */
export interface CardOnCanvas {
  id: string;
  mark: string | null;
  /** Its accessible name, exactly as Playwright computes it in the browser. */
  name: string;
  cell: string | null;
}

/**
 * The accessible name Playwright computes for an element, as its ARIA snapshot gives it: since
 * M8 a card is named by its content, so the name isn't an attribute to read.
 */
export async function accessibleName(locator: Locator): Promise<string> {
  const [first = ''] = (await locator.ariaSnapshot()).split('\n');
  // `- button "Name"`, or in YAML's single quotes when the name needs them (a colon, say), with a
  // quote in it doubled: `- 'button "Type: Name"'`. Either may be followed by `:` and, when the
  // name isn't the text, the text: `- 'button "Type: Name, Owner"': Name`.
  const line = first.replace(/^- /, '');
  const quoted = /^'((?:[^']|'')*)'/.exec(line);
  const entry = quoted?.[1] === undefined ? line : quoted[1].replace(/''/g, "'");
  const match = /^[\w-]+ "((?:[^"\\]|\\.)*)"/.exec(entry);
  if (match?.[1] === undefined) {
    throw new Error(`The ARIA snapshot names nothing: ${first}`);
  }
  return JSON.parse(`"${match[1]}"`) as string;
}

/** Every element card in the current level layer, with its mark, name and cell, by id prefix. */
export async function cardsOnCanvas(page: Page, prefix = ''): Promise<CardOnCanvas[]> {
  const cards = await page.evaluate((idPrefix) => {
    const found = document.querySelectorAll<HTMLElement>(
      `.jm-canvas__layer--current [data-entity="element"][id^="${idPrefix}jm-element-"]`,
    );
    return Array.from(found, (card) => ({
      id: card.id,
      mark: card.getAttribute('data-mark'),
      cell: card.closest('[data-entity="cell"]')?.id ?? null,
    }));
  }, prefix);
  return Promise.all(
    cards.map(async (card) => ({
      ...card,
      name: await accessibleName(page.locator(`.jm-canvas__layer--current [id="${card.id}"]`)),
    })),
  );
}

/** Card DOM ids by their mark, each list sorted; unmarked cards are left out. */
export function idsByMark(cards: readonly CardOnCanvas[]): Record<string, string[]> {
  const byMark: Record<string, string[]> = {};
  for (const card of cards) {
    if (card.mark !== null) {
      (byMark[card.mark] ??= []).push(card.id);
    }
  }
  for (const list of Object.values(byMark)) {
    list.sort();
  }
  return byMark;
}

/** Every id on the page that more than one element carries. */
export async function duplicateIds(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const seen = new Map<string, number>();
    for (const node of document.querySelectorAll('[id]')) {
      seen.set(node.id, (seen.get(node.id) ?? 0) + 1);
    }
    return [...seen].filter(([, count]) => count > 1).map(([id]) => id);
  });
}

// --- Focus with the keyboard alone ----------------------------------------------------------------

/**
 * Presses Tab (or Shift + Tab, going `backward`) until `target` has the focus, as a keyboard user
 * would. Fails after `limit` presses.
 */
export async function tabUntil(
  page: Page,
  target: Locator,
  { backward = false, limit = 40 }: { backward?: boolean; limit?: number } = {},
): Promise<void> {
  const key = backward ? 'Shift+Tab' : 'Tab';
  for (let presses = 0; presses <= limit; presses += 1) {
    if (await target.evaluate((node) => node === document.activeElement).catch(() => false)) {
      return;
    }
    if (presses < limit) {
      await page.keyboard.press(key);
    }
  }
  throw new Error(`Focus didn't reach ${target.toString()} in ${limit} presses of ${key}.`);
}

// --- axe -------------------------------------------------------------------------------------------

/** The WCAG 2.0, 2.1 and 2.2 A and AA rules, none turned off, as the other axe tests use. */
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/**
 * Runs axe on the whole page and expects no violations; reports what it found either way. As in
 * a11y.spec.ts, what axe can't decide is listed for review by hand and doesn't fail the test.
 */
export async function expectNoViolations(page: Page, view: string): Promise<void> {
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
