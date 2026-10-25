import type {
  BoardData,
  BoardNarrative,
  Decision,
  GapLabel,
  GapView,
  Id,
  Investigation,
  Point,
  Proposal,
  Version,
} from '@journeymapper/model';
import type { Locator, Page } from '@playwright/test';

import { postAsApp } from './branches.js';
import { expect, test } from './fixtures.js';
import type { TestServer } from './fixtures.js';
import { readMcpFixture } from './mcp.js';
import type { McpSession, ToolAnswer } from './mcp.js';

// Helpers for the M4 end-to-end tests (docs/DECISION-CONTRACT.md 6, 8): the decision flow's routes
// read from the test process, a proposal filed through the real MCP server with the MCP package's
// fixture, the Decisions panel, the proposal and decision views and the decide form by role and
// name, the official line, the board, connectors told apart by their paths, and the pages of a
// PDF.

// --- The decision flow's routes, from the test process ------------------------------------------

/** `GET /api/flow` (DECISION-CONTRACT 4.1). */
export interface FlowResponse {
  rev: number;
  proposals: Proposal[];
  decisions: Decision[];
  investigations: Investigation[];
  narratives: BoardNarrative[];
  gapLabels: GapLabel[];
}

/** `GET /api/decisions/:id`: a decision with what it touched. */
export interface DecisionResponse {
  decision: Decision;
  proposal: Proposal;
  version?: Version;
  investigation?: Investigation;
}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`GET ${url} answered ${response.status}: ${await response.text()}`);
  }
  return (await response.json()) as T;
}

/** `GET /api/flow`, every journey's or one journey's. */
export async function getFlow(server: TestServer, journeyId?: Id): Promise<FlowResponse> {
  const query = journeyId === undefined ? '' : `?journeyId=${journeyId}`;
  return getJson<FlowResponse>(`${server.url}/api/flow${query}`);
}

/** `GET /api/proposals/:id`. */
export async function getProposal(server: TestServer, id: Id): Promise<Proposal> {
  return (await getJson<{ proposal: Proposal }>(`${server.url}/api/proposals/${id}`)).proposal;
}

/** `GET /api/decisions/:id`. */
export async function getDecision(server: TestServer, id: Id): Promise<DecisionResponse> {
  return getJson<DecisionResponse>(`${server.url}/api/decisions/${id}`);
}

/** `GET /api/journeys/:id/board`: `boardData` as the server works it out. */
export async function getBoard(server: TestServer, journeyId: Id): Promise<BoardData> {
  return (await getJson<{ board: BoardData }>(`${server.url}/api/journeys/${journeyId}/board`))
    .board;
}

/** An investigation's status, from the flow; `undefined` when there is none with the id. */
export async function investigationStatus(
  server: TestServer,
  id: Id,
): Promise<Investigation['status'] | undefined> {
  return (await getFlow(server)).investigations.find((investigation) => investigation.id === id)
    ?.status;
}

/** The decisions on one proposal, from the flow. */
export async function decisionsOn(server: TestServer, proposalId: Id): Promise<Decision[]> {
  return (await getFlow(server)).decisions.filter((decision) => decision.proposalId === proposalId);
}

/**
 * Decides a proposal as the app does: a POST with the app's own `Origin`, which deciding requires
 * (DECISION-CONTRACT 4.1). Must succeed.
 */
export async function decideAsApp(
  server: TestServer,
  proposalId: Id,
  input: Record<string, unknown>,
): Promise<{ decision: Decision; version?: Version }> {
  const answer = await postAsApp(server, `/api/proposals/${proposalId}/decide`, input);
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return answer.body as { decision: Decision; version?: Version };
}

/** The seed's journey id for a plan key (`frailty`, `medicines`); throws when there is none. */
export function seedJourneyId(server: TestServer, key: string): Id {
  const id = server.seed.journeyIds[key];
  if (id === undefined) {
    throw new Error(`The seed has no journey "${key}".`);
  }
  return id;
}

// --- Claude's part, from the MCP package's fixtures ---------------------------------------------

/** `fixtures/proposal-pharmacy-commands.json`: Claude's commands for the pharmacy gap. */
export interface ProposalFixture {
  journeyId: Id;
  commands: unknown[];
}

function readProposalFixture(): ProposalFixture {
  const parsed: unknown = JSON.parse(readMcpFixture('proposal-pharmacy-commands.json'));
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('journeyId' in parsed) ||
    !('commands' in parsed) ||
    typeof parsed.journeyId !== 'string' ||
    !Array.isArray(parsed.commands)
  ) {
    throw new Error('proposal-pharmacy-commands.json is not a propose_change call with commands.');
  }
  return { journeyId: parsed.journeyId, commands: parsed.commands };
}

/**
 * The pharmacy proposal: draft commands for the seed's three-branch gap against version 1 of the
 * frailty pathway, as the MCP package's contract tests file it (DECISION-CONTRACT 5.4).
 */
export const PROPOSAL_FIXTURE = readProposalFixture();

/** The step the fixture adds, which is also the title of the gap the three branches make. */
export const PHARMACY_TITLE = 'Call the pharmacy about medicines';

/** The placeholder the fixture's new step goes by. */
export const PHARMACY_PLACEHOLDER = '$call-pharmacy';

/** The step the fixture's new step flows into. */
export const PHARMACY_NEXT = 'Start the home care visits';

/** What Claude calls the pharmacy proposal. */
export const PHARMACY_PROPOSAL = {
  title: 'Call the pharmacy when the medicines at home do not match the list',
  rationale:
    'The community nurse, the home care worker and the GP each say they ring the pharmacy ' +
    'before the home care visits start. This adds the step once.',
};

/** The gaps Claude reads with `list_gaps`, which must succeed. */
export async function listGapsThroughMcp(session: McpSession, journeyId: Id): Promise<GapView[]> {
  const answer = await session.call('list_gaps', { journeyId });
  expect(answer.isError, answer.text).toBe(false);
  const gaps = answer.structured?.gaps;
  if (!Array.isArray(gaps)) {
    throw new Error(`list_gaps answered without gaps: ${answer.text}`);
  }
  return gaps as GapView[];
}

/** What `propose_change` answered, checked to be a success. */
export interface Proposed {
  answer: ToolAnswer;
  proposalId: Id;
  /** Each placeholder, with its `$`, and the id it got. */
  ids: Record<string, Id>;
  reviewUrl: string;
  /** `performance.now()` in the test process the moment the MCP call returned. */
  returnedAt: number;
}

/** Calls `propose_change`, which must succeed, and returns what it said. */
export async function proposeThroughMcp(
  session: McpSession,
  args: Record<string, unknown>,
): Promise<Proposed> {
  const answer = await session.call('propose_change', args);
  const returnedAt = performance.now();
  expect(answer.isError, answer.text).toBe(false);
  const { proposalId, ids, reviewUrl } = answer.structured ?? {};
  if (
    typeof proposalId !== 'string' ||
    typeof reviewUrl !== 'string' ||
    typeof ids !== 'object' ||
    ids === null
  ) {
    throw new Error(`propose_change answered without a proposal: ${answer.text}`);
  }
  return { answer, proposalId, ids: ids as Record<string, Id>, reviewUrl, returnedAt };
}

/** The id a placeholder got. */
export function proposedId(proposed: Proposed, placeholder: string): Id {
  const id = proposed.ids[placeholder];
  if (id === undefined) {
    throw new Error(`propose_change gave no id to ${placeholder}.`);
  }
  return id;
}

/** Files the fixture through `propose_change` from the branches behind the pharmacy gap. */
export async function proposePharmacy(
  session: McpSession,
  journeyId: Id,
): Promise<{ proposed: Proposed; gap: GapView }> {
  const gap = (await listGapsThroughMcp(session, journeyId)).find(
    (view) => view.title === PHARMACY_TITLE,
  );
  if (gap === undefined) {
    throw new Error('list_gaps lists no pharmacy gap.');
  }
  const proposed = await proposeThroughMcp(session, {
    journeyId,
    ...PHARMACY_PROPOSAL,
    source: { kind: 'branches', branchIds: gap.gap.branchIds },
    commands: PROPOSAL_FIXTURE.commands,
  });
  return { proposed, gap };
}

// --- The app's parts, by role and name ----------------------------------------------------------

/** The top bar's Decisions button. Its name says how many are waiting: "Decisions, 2 waiting". */
export function decisionsButton(page: Page): Locator {
  return page.getByRole('button', { name: /^Decisions(, \d+ waiting)?$/ });
}

/** The badge on the Decisions button, there only while a proposal is open. */
export function decisionsBadge(page: Page): Locator {
  return decisionsButton(page).locator('.jm-suggestions-button__badge');
}

/** The Decisions panel, in the side panel's place. */
export function decisionsPanel(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Decisions', exact: true });
}

/** One of the panel's four tab panels, by its tab's name. */
export function decisionsTab(page: Page, name: string): Locator {
  return decisionsPanel(page).getByRole('tabpanel', { name });
}

/** Opens the Decisions panel with its button, unless it is open already. */
export async function openDecisions(page: Page): Promise<void> {
  if (!(await decisionsPanel(page).isVisible())) {
    await decisionsButton(page).click();
  }
  await expect(decisionsPanel(page)).toBeVisible();
}

/** Opens the Decisions panel on a tab. */
export async function openDecisionsTab(page: Page, name: string): Promise<Locator> {
  await openDecisions(page);
  await decisionsPanel(page).getByRole('tab', { name }).click();
  const panel = decisionsTab(page, name);
  await expect(panel).toBeVisible();
  return panel;
}

/** A waiting proposal's item, found by its title. */
export function waitingItem(page: Page, title: string): Locator {
  return decisionsTab(page, 'Waiting').getByRole('button').filter({ hasText: title });
}

/** The proposal view, in the side panel's place. */
export function proposalView(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Proposal', exact: true });
}

/** The decision view, in the side panel's place. */
export function decisionView(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Decision', exact: true });
}

/** A section of the proposal or decision view, by its heading. */
export function viewSection(view: Locator, heading: string): Locator {
  return view.getByRole('region', { name: heading, exact: true });
}

/** The decide form's parts (DECISION-CONTRACT 6.3). */
export function decideForm(page: Page) {
  const form = proposalView(page).getByRole('form', { name: 'Decide' });
  return {
    form,
    outcome: (name: string) => form.getByRole('radio', { name, exact: true }),
    why: form.getByRole('textbox', { name: 'Why you decided this' }),
    loop: (name: string) => form.getByRole('radio', { name, exact: true }),
    note: form.getByRole('textbox', { name: 'Release note' }),
    hypothesis: form.getByRole('textbox', { name: 'Hypothesis' }),
    ownerRole: form.getByRole('textbox', { name: 'Owner role' }),
    submit: form.locator('.jm-decide__submit'),
  };
}

/** The loop options as the decide form offers them. */
export const LOOP_OPTIONS = {
  single: 'Single loop: tactics within the current design',
  double: 'Double loop: changes the design itself',
  triple: 'Triple loop: changes the purpose',
} as const;

/** The proposal mode's banner words for the next version. */
export function proposalBannerText(nextVersion: number): string {
  return `Showing version ${nextVersion} as it would be with this proposal.`;
}

/** Compare mode's banner words: `to` is a version's number, or `null` for the draft. */
export function compareBannerText(from: number, to: number | null): string {
  return to === null
    ? `Comparing version ${from} with the draft.`
    : `Comparing version ${from} with version ${to}.`;
}

/** The official line above the grid (DECISION-CONTRACT 6.7). */
export function officialLine(page: Page): Locator {
  return page.getByRole('region', { name: 'Official version', exact: true });
}

/**
 * The top bar's main action by its words: the one primary button in the view (VISUAL-CONTRACT
 * 5.3). Since M8, `Propose release` and `Release version 1` are here rather than on the official
 * line, which keeps its words and `Show changes`.
 */
export function mainAction(page: Page, name: string): Locator {
  return page.getByRole('banner').getByRole('button', { name, exact: true });
}

/** The top bar's main action, whatever it says; none while the draft matches the official one. */
export function anyMainAction(page: Page): Locator {
  return page.locator('.jm-topbar__main');
}

/** A day as the app writes it, en-GB in this machine's time zone: "17 Oct 2026". */
export function dayText(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(Date.parse(iso));
}

/**
 * Waits until the Decisions button shows `waiting` and returns how long that took from `since`
 * (a `performance.now()` in the test process). The wait polls the page, so this is an upper bound.
 * The time is logged and kept as a measurement of the test.
 */
export async function waitForDecisionsWaiting(
  page: Page,
  waiting: number,
  since: number,
  what: string,
): Promise<number> {
  await expect(decisionsBadge(page)).toHaveText(String(waiting), { timeout: 5000 });
  const elapsed = performance.now() - since;
  await expect(decisionsButton(page)).toHaveAccessibleName(`Decisions, ${waiting} waiting`);
  const text = `${what}: MCP call returned to Decisions badge in ${elapsed.toFixed(1)} ms`;
  console.log(text);
  test.info().annotations.push({ type: 'measurement', description: text });
  return elapsed;
}

// --- Connectors, told apart by their paths ------------------------------------------------------

/** The path data the canvas draws for a connector's points (Connectors.tsx). */
export function pathData(points: readonly Point[]): string {
  return points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`).join(' ');
}

/** A connector line as drawn in the current level layer: its path and its mark. */
export interface DrawnLine {
  d: string;
  mark: string | null;
}

/** Every connector drawn in the current level layer. */
export async function drawnLines(page: Page): Promise<DrawnLine[]> {
  return page.locator('.jm-canvas__layer--current path.jm-connector').evaluateAll((paths) =>
    paths.map((path) => ({
      d: path.getAttribute('d') ?? '',
      mark: path.getAttribute('data-mark'),
    })),
  );
}

// --- Cards under investigation ------------------------------------------------------------------

/**
 * What an element's card in the current level layer shows of an investigation. Since M8 a
 * collapsed card carries one marker, its findings (VISUAL-CONTRACT 5.2): the card is marked as
 * investigating at every level, and the drawn tag, a ring and "Investigating", is on the expanded
 * card only. The name says it at every level (checked apart).
 */
export interface InvestigationMarker {
  /** The card is marked as investigating (`jm-card--investigating`). */
  investigating: boolean;
  /** The drawn tag, on the expanded card; `null` when the card has none. */
  tag: {
    /** The ring is drawn. */
    ring: boolean;
    /** The word the stylesheet draws beside the ring; `null` when there is none. */
    word: string | null;
  } | null;
}

/** What an element's card in the current level layer shows of an investigation. */
export async function investigationMarker(page: Page, elementId: Id): Promise<InvestigationMarker> {
  return page.evaluate((id) => {
    const card = document.querySelector(`.jm-canvas__layer--current [id="jm-element-${id}"]`);
    if (card === null) {
      throw new Error(`No card for ${id} in the current layer.`);
    }
    const tag = card.querySelector('.jm-investigation-tag');
    const word = tag?.querySelector('.jm-investigation-tag__word') ?? null;
    const content = word === null ? null : getComputedStyle(word, '::after').content;
    return {
      investigating: card.classList.contains('jm-card--investigating'),
      tag:
        tag === null
          ? null
          : {
              ring: tag.querySelector('.jm-investigation-tag__ring') !== null,
              // `content` comes back quoted: "\"Investigating\"".
              word: content === null || content === 'none' ? null : content.replace(/^"|"$/g, ''),
            },
    };
  }, elementId);
}

// --- PDF ----------------------------------------------------------------------------------------

/**
 * The pages of a PDF, counted two ways that must agree: the page objects (`/Type /Page`, not
 * `/Pages`) and the page tree's `/Count`. Chromium writes both uncompressed.
 */
export function pdfPages(pdf: Buffer): { objects: number; count: number } {
  const text = pdf.toString('latin1');
  const objects = text.match(/\/Type\s*\/Page(?![a-zA-Z])/g)?.length ?? 0;
  const tree =
    /\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)|\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/.exec(text);
  const count = Number(tree?.[1] ?? tree?.[2] ?? Number.NaN);
  return { objects, count };
}
