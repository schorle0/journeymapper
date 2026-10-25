import {
  applyToWorkspace,
  branchOverlay,
  computeImpact,
  encodeUlid,
  journeyVersions,
  LOCAL_USER,
  proposalReview,
} from '@journeymapper/model';
import type {
  Branch,
  Decision,
  Id,
  Investigation,
  JourneySnapshot,
  Proposal,
  Version,
  WorkspaceState,
} from '@journeymapper/model';
import { buildFrailtySeed, createSeedContext, seedId } from '@journeymapper/seed';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { App } from '../App.js';
import { fetchHistory } from '../api/client.js';
import { allGaps } from '../branches/modes.js';
import { branchByRole } from '../branches/test-kit.js';
import { entityDomId } from '../canvas/index.js';
import { addElementCommand, renameStageCommand } from '../editing/commands.js';
import { formatDate } from '../format.js';
import { goTo, initialView, parseUrl, zoomOut } from '../view/index.js';
import type { WorkspaceView } from '../state/workspace.js';
import { draftSuggestion } from '../suggestions/test-kit.js';
import { SEED_NOW, seedBranches, seedWorkspace } from '../test/seed-state.js';
import { createFakeStore, refused } from './test-kit.js';
import type { FakeStore } from './test-kit.js';

// The decision flow in the working grid (DECISION-CONTRACT 6.2 to 6.9) on the frailty demo and
// its seeded flow, with the fake store in place of the server: the Decisions button and panel,
// proposal, decision and compare modes, the official line, the investigation markers and level
// 0's counts, investigations in the side panel and the Gaps tab, and the URL that opens each. jsdom
// does no layout, so the canvas area is given a size.
//
// The seed's flow (DECISION-CONTRACT 7): version 2 of the medicines journey, released by a merged
// proposal of the local user's; an open proposal from Claude on the frailty journey's version 1
// that changes one step's description; and an open investigation on the gap the nurse and the
// home care worker make by moving the medicines check.

vi.mock('../api/client.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client.js')>();
  return {
    ...actual,
    fetchHistory: vi.fn(() => Promise.resolve({ ok: true, value: [] })),
  };
});

// --- The seed and its flow -----------------------------------------------------------------------

const NOW = '2026-10-20T12:00:00.000Z';
const workspace = seedWorkspace(SEED_NOW);
const seeded = seedBranches(SEED_NOW);
const plan = buildFrailtySeed(createSeedContext(SEED_NOW));
const SERVICE = Object.keys(workspace.services)[0] ?? '';
const FRAILTY = seedId('journey.frailty');
const MEDICINES = seedId('journey.medicines');

function draftOf(state: WorkspaceState, journeyId: Id): JourneySnapshot {
  const found = state.journeys[journeyId]?.draft;
  if (found === undefined) throw new Error(`Expected the journey ${journeyId}.`);
  return found;
}
const frailty = draftOf(workspace, FRAILTY);
const medicines = draftOf(workspace, MEDICINES);

function versionOf(journeyId: Id, number: number): Version {
  const found = journeyVersions(workspace, journeyId).find((version) => version.number === number);
  if (found === undefined) throw new Error(`Expected version ${number} of ${journeyId}.`);
  return found;
}
const frailtyV1 = versionOf(FRAILTY, 1);
const medicinesV1 = versionOf(MEDICINES, 1);
const medicinesV2 = versionOf(MEDICINES, 2);

function elementNamed(snapshot: JourneySnapshot, title: string): Id {
  const found = Object.values(snapshot.elements).find((element) => element.title === title);
  if (found === undefined) throw new Error(`Expected the element "${title}".`);
  return found.id;
}
function stageNamed(snapshot: JourneySnapshot, name: string): Id {
  const found = Object.values(snapshot.stages).find((stage) => stage.name === name);
  if (found === undefined) throw new Error(`Expected the stage "${name}".`);
  return found.id;
}
const ACCESS_CARE = stageNamed(frailty, 'Access care');
const CALL_SUMMARY = elementNamed(frailty, 'Draft the call summary');
const URGENT = elementNamed(frailty, 'Decide how urgent it is');
const CHECKLIST = elementNamed(medicinesV2.snapshot, 'Work through the safety checklist');

/** A valid ULID that differs for each `n`, for what the tests and the fake store make. */
function kitId(n: number): Id {
  const random = new Uint8Array(10);
  random[8] = 0xd4;
  random[9] = n;
  return encodeUlid(9_000, random);
}

const open = plan.flow.openProposal;
/** The seed's open proposal, as the store filed it: Claude's, on the frailty journey's version 1. */
const openProposal: Proposal = {
  id: open.id,
  journeyId: FRAILTY,
  baseVersionId: frailtyV1.id,
  title: open.title,
  source: { kind: 'assistant' },
  commands: open.commands,
  rationale: open.rationale,
  evidenceIds: open.evidenceIds,
  impact: computeImpact({
    draft: frailty,
    base: frailtyV1.snapshot,
    commands: open.commands,
    evidence: workspace.journeys[FRAILTY]?.records.evidence ?? {},
    now: open.createdAt,
  }).summary,
  status: 'open',
  createdAt: open.createdAt,
};

const past = plan.flow.pastRelease;
/** The person's proposal that released version 2 of the medicines journey (B59). */
const pastProposal: Proposal = {
  id: past.proposal.id,
  journeyId: MEDICINES,
  baseVersionId: medicinesV1.id,
  title: past.proposal.title,
  source: { kind: 'person', userId: LOCAL_USER.userId },
  commands: [],
  rationale: past.proposal.rationale,
  evidenceIds: [],
  impact: computeImpact({
    draft: medicines,
    base: medicinesV1.snapshot,
    commands: [],
    evidence: {},
    now: past.proposal.createdAt,
  }).summary,
  status: 'decided',
  createdAt: past.proposal.createdAt,
};
const pastDecision: Decision = {
  id: past.decision.id,
  proposalId: past.proposal.id,
  outcome: 'merge',
  rationale: past.decision.rationale,
  decidedBy: [LOCAL_USER.userId],
  loop: past.decision.loop,
  decidedAt: past.decision.decidedAt,
  versionId: past.versionId,
};

const seededInvestigation = plan.flow.investigation;
const investigation: Investigation = {
  id: seededInvestigation.id,
  journeyId: FRAILTY,
  gapId: seededInvestigation.gapId,
  elementId: seededInvestigation.elementId,
  hypothesis: seededInvestigation.hypothesis,
  ownerRole: seededInvestigation.ownerRole,
  status: 'open',
  openedAt: seededInvestigation.openedAt,
  dueAt: seededInvestigation.dueAt,
};

type Flow = WorkspaceView['flow'];
const SEED_FLOW: Flow = {
  status: 'ready',
  rev: 5,
  proposals: [openProposal, pastProposal],
  decisions: [pastDecision],
  investigations: [investigation],
  narratives: [],
  gapLabels: [],
};

/** The query string for a level and focus, as `formatUrl` writes it, then the mode keys. */
function urlAt(
  level: 0 | 1 | 2 | 3,
  ids: {
    journey?: Id;
    stage?: Id;
    element?: Id;
    suggestion?: Id;
    branch?: Id;
    proposal?: Id;
    decision?: Id;
    from?: Id;
    to?: Id;
    compare?: 'side';
  } = {},
): string {
  const parts = [`level=${level}`, `service=${SERVICE}`];
  if (level >= 1) parts.push(`journey=${ids.journey ?? FRAILTY}`);
  if (level >= 2) parts.push(`stage=${ids.stage ?? ACCESS_CARE}`);
  if (level >= 3) parts.push(`element=${ids.element ?? URGENT}`);
  if (ids.suggestion !== undefined) parts.push(`suggestion=${ids.suggestion}`);
  if (ids.branch !== undefined) parts.push(`branch=${ids.branch}`);
  if (ids.proposal !== undefined) parts.push(`proposal=${ids.proposal}`);
  if (ids.decision !== undefined) parts.push(`decision=${ids.decision}`);
  if (ids.from !== undefined) parts.push(`from=${ids.from}`, `to=${ids.to ?? 'draft'}`);
  if (ids.compare !== undefined) parts.push(`compare=${ids.compare}`);
  return `?${parts.join('&')}`;
}

// --- Rendering ---------------------------------------------------------------------------------

/** The size jsdom gives the canvas area and the canvas, which otherwise measure 0 by 0. */
const AREA = { width: 1000, height: 700 };

/** Lets promises settle and the renders after them run. */
async function flush(): Promise<void> {
  await act(async () => {
    for (let step = 0; step < 10; step += 1) {
      await Promise.resolve();
    }
  });
}

/**
 * Makes a change to the store just as the canvas measures itself again at the same size: the race
 * M4-21 fixed. React sees that measuring wouldn't change the view and keeps the update queued at
 * the resize's priority without rendering it, so the store's update, at a higher one, renders
 * past it, and the view is worked out again from before that render once React takes it. A
 * change to the view made while rendering was lost there.
 */
async function pastHeldBackUpdate(change: () => void): Promise<void> {
  // React only holds an update back once nothing of the shell's is left to render, so the canvas
  // measures once to settle it, then again as the store's update comes.
  act(() => {
    window.dispatchEvent(new Event('resize'));
  });
  act(() => {
    window.dispatchEvent(new Event('resize'));
    change();
  });
  await flush();
}

async function renderApp(
  options: {
    url?: string;
    flow?: Partial<Flow>;
    branches?: Branch[];
    state?: WorkspaceState;
    view?: Partial<WorkspaceView>;
  } = {},
): Promise<{ store: FakeStore; user: ReturnType<typeof userEvent.setup> }> {
  window.history.replaceState(null, '', `/${options.url ?? urlAt(1)}`);
  let next = 100;
  const store = createFakeStore(
    options.state ?? workspace,
    {
      branches: { status: 'ready', rev: 1, list: options.branches ?? seeded },
      flow: { ...SEED_FLOW, ...options.flow },
      ...options.view,
    },
    {
      now: () => NOW,
      newId: () => {
        next += 1;
        return kitId(next);
      },
    },
  );
  const user = userEvent.setup();
  render(<App store={store} now={() => NOW} />);
  await flush();
  return { store, user };
}

function decisionsButton(): HTMLElement {
  return screen.getByRole('button', { name: /^Decisions/ });
}
function branchesButton(): HTMLElement {
  return screen.getByRole('button', { name: /^Branches/ });
}
function suggestionsButton(): HTMLElement {
  return screen.getByRole('button', { name: /^Suggestions/ });
}
function panel(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Decisions' });
}
function queryPanel(): HTMLElement | null {
  return screen.queryByRole('complementary', { name: 'Decisions' });
}
function proposalView(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Proposal' });
}
function decisionView(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Decision' });
}
function details(): HTMLElement | null {
  return screen.queryByRole('complementary', { name: 'Details' });
}
function canvas(): HTMLElement {
  return screen.getByRole('region', { name: 'Blueprint canvas' });
}
function line(): HTMLElement | null {
  return screen.queryByRole('region', { name: 'Official version' });
}
/** The top bar's primary button, the action that moves the work on (VISUAL-CONTRACT 5.3). */
function mainAction(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.jm-topbar__main');
}
function statusArea(): HTMLElement {
  const area = document.querySelector<HTMLElement>('.jm-status');
  if (area === null) throw new Error('Expected the status area.');
  return area;
}
/** The status area's notes: the messages in the note tone. */
function notes(): string[] {
  return [...statusArea().querySelectorAll('.jm-status__item--note')].map(
    (item) => item.querySelector('.jm-status__text')?.textContent ?? '',
  );
}
function cardOf(elementId: Id): HTMLElement | null {
  return document.getElementById(entityDomId({ kind: 'element', elementId }));
}
function breadcrumbCurrent(): string {
  const current = screen
    .getByRole('navigation', { name: 'Zoom levels' })
    .querySelector('[aria-current="page"]');
  return current?.textContent ?? '';
}
function tab(name: string): HTMLElement {
  return within(panel()).getByRole('tab', { name });
}
function pressUndoKeys(): void {
  fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
  fireEvent.keyDown(document.body, { key: 'y', ctrlKey: true });
}

/** Opens the Decisions panel and the proposal whose item starts with `title`. */
async function openFromWaiting(
  user: ReturnType<typeof userEvent.setup>,
  title = openProposal.title,
): Promise<void> {
  await user.click(decisionsButton());
  await user.click(within(panel()).getByRole('button', { name: new RegExp(`^${title}`) }));
  await flush();
}

/** Types the reason for a decision and picks the outcome in the decide form. */
async function fillDecision(
  user: ReturnType<typeof userEvent.setup>,
  outcome: 'Merge into version 2' | 'Decline' | 'Investigate first',
  why = 'Agreed with the duty nurses.',
): Promise<void> {
  const form = within(proposalView()).getByRole('form', { name: 'Decide' });
  await user.click(within(form).getByRole('radio', { name: outcome }));
  await user.type(within(form).getByRole('textbox', { name: /Why you decided this/ }), why);
}

/** Adds a step to the medicines journey's draft, so it holds a change version 2 doesn't. */
async function changeMedicines(store: FakeStore): Promise<void> {
  // Beside a step that is there, so its lane takes its type.
  const beside = Object.values(medicines.elements)[0];
  if (beside === undefined) throw new Error('Expected a step in the medicines journey.');
  await act(async () => {
    await store.send(MEDICINES, [
      addElementCommand({
        id: kitId(70),
        stageId: beside.stageId,
        laneId: beside.laneId,
        slot: 0,
        type: beside.type,
        title: 'Ring the pharmacy',
        now: NOW,
        actor: LOCAL_USER,
      }),
    ]);
  });
  await flush();
}

let consoleError: MockInstance<typeof console.error>;
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const sized = this.classList.contains('jm-canvas') || this.classList.contains('jm-app__main');
    const box = sized ? AREA : { width: 0, height: 0 };
    return {
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      width: box.width,
      height: box.height,
      right: box.width,
      bottom: box.height,
      toJSON: () => box,
    };
  });
  // Reduced motion ends each level change at once, so no fade timer outlives a test.
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.mocked(fetchHistory).mockImplementation(() => Promise.resolve({ ok: true, value: [] }));
});
afterEach(() => {
  cleanup();
  // React reports updates outside act, bad props and keys through console.error.
  const errors = consoleError.mock.calls.map((call) => String(call[0]));
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
  document.title = 'journeymapper';
  expect(errors).toStrictEqual([]);
});

// --- The Decisions button and panel (6.2) -----------------------------------------------------

describe('Shell: the Decisions button', () => {
  it('names how many proposals are open and shows the count as a badge, with none at 0', async () => {
    const { store } = await renderApp();

    expect(decisionsButton()).toHaveAccessibleName('Decisions, 1 waiting');
    expect(decisionsButton()).toHaveTextContent(/^Decisions 1$/);
    expect(decisionsButton().querySelector('[aria-hidden="true"]')).toHaveTextContent('1');

    const second: Proposal = { ...openProposal, id: kitId(1), title: 'Another' };
    act(() => {
      store.set({ flow: { ...SEED_FLOW, proposals: [openProposal, second, pastProposal] } });
    });
    expect(decisionsButton()).toHaveAccessibleName('Decisions, 2 waiting');

    // A decided proposal isn't waiting.
    act(() => {
      store.set({ flow: { ...SEED_FLOW, proposals: [pastProposal] } });
    });
    expect(decisionsButton()).toHaveAccessibleName('Decisions');
    expect(decisionsButton()).toHaveTextContent(/^Decisions$/);
  });

  it.each([0, 1, 2, 3] as const)(
    'is in the top bar at level %i, after Branches, with My step and Board after it',
    async (level) => {
      await renderApp({ url: urlAt(level) });

      expect(screen.getByRole('banner')).toContainElement(decisionsButton());
      expect(branchesButton().nextElementSibling).toBe(decisionsButton());
      const links = within(screen.getByRole('banner')).getAllByRole('link');
      expect(links.map((link) => link.textContent)).toStrictEqual(['My step', 'Board']);
    },
  );

  it('opens the panel in the side panel’s place with focus on its heading, and closes it', async () => {
    const { user } = await renderApp();
    const button = decisionsButton();
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).not.toHaveAttribute('aria-controls');

    await user.click(button);

    expect(button).toHaveAttribute('aria-expanded', 'true');
    const controlled = document.getElementById(button.getAttribute('aria-controls') ?? '');
    expect(controlled).toContainElement(panel());
    expect(details()).not.toBeInTheDocument();
    expect(within(panel()).getByRole('heading', { level: 2, name: 'Decisions' })).toHaveFocus();
    expect(tab('Waiting')).toHaveAttribute('aria-selected', 'true');

    await user.click(button);

    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(queryPanel()).not.toBeInTheDocument();
    expect(details()).toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it('closes on Escape inside the panel, and focus goes back to the button', async () => {
    const { user } = await renderApp();
    await user.click(decisionsButton());
    await user.tab();
    expect(tab('Waiting')).toHaveFocus();

    await user.keyboard('{Escape}');

    expect(queryPanel()).not.toBeInTheDocument();
    expect(decisionsButton()).toHaveFocus();
  });

  it('shares the side panel’s place with Suggestions and Branches: one open at a time', async () => {
    const { user } = await renderApp();

    await user.click(branchesButton());
    await user.click(decisionsButton());
    expect(screen.queryByRole('complementary', { name: 'Branches' })).not.toBeInTheDocument();
    expect(branchesButton()).toHaveAttribute('aria-expanded', 'false');
    expect(panel()).toBeInTheDocument();

    await user.click(suggestionsButton());
    expect(queryPanel()).not.toBeInTheDocument();
    expect(decisionsButton()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('complementary', { name: 'Suggestions' })).toBeInTheDocument();

    await user.click(decisionsButton());
    expect(screen.queryByRole('complementary', { name: 'Suggestions' })).not.toBeInTheDocument();
    expect(suggestionsButton()).toHaveAttribute('aria-expanded', 'false');

    await user.click(branchesButton());
    expect(queryPanel()).not.toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Branches' })).toBeInTheDocument();
  });
});

describe('Shell: the Decisions panel', () => {
  it('lists the flow: waiting proposals, decisions, the focus journey’s versions and investigations', async () => {
    const { user } = await renderApp({ url: urlAt(1, { journey: MEDICINES }) });
    await user.click(decisionsButton());

    const waiting = within(panel()).getByRole('button', { name: new RegExp(openProposal.title) });
    expect(waiting).toHaveTextContent(frailty.journey.name);
    expect(waiting).toHaveTextContent('Drafted by Claude');
    // Its age is from the app's clock: filed on the seed's day, three days before now.
    expect(waiting).toHaveTextContent('3 days ago');

    await user.click(tab('Decided'));
    const decided = within(panel()).getByRole('button', { name: /^Merged into version 2/ });
    expect(decided).toHaveTextContent(pastProposal.title);

    // The versions are the focus journey's.
    await user.click(tab('Versions'));
    const versions = within(screen.getByRole('tabpanel'));
    expect(versions.getByText(`Merged: ${pastProposal.title}`)).toBeInTheDocument();
    expect(versions.getByText('Released without a decision')).toBeInTheDocument();

    await user.click(tab('Investigations'));
    expect(
      within(panel()).getByRole('button', { name: investigation.hypothesis }),
    ).toBeInTheDocument();
  });

  it('says the flow is loading until it has', async () => {
    const { store, user } = await renderApp({ flow: { status: 'loading', proposals: [] } });
    await user.click(decisionsButton());
    expect(within(screen.getByRole('tabpanel')).getByText('Loading decisions…')).toBeVisible();

    act(() => {
      store.set({ flow: SEED_FLOW });
    });
    expect(within(panel()).queryAllByText('Loading decisions…')).toStrictEqual([]);
    expect(
      within(panel()).getByRole('button', { name: new RegExp(openProposal.title) }),
    ).toBeInTheDocument();
  });

  it('offers to propose releasing the focus journey’s draft only when it holds changes', async () => {
    const { store, user } = await renderApp({ url: urlAt(1, { journey: MEDICINES }) });
    await user.click(decisionsButton());
    // The draft matches version 2.
    expect(
      within(panel()).queryByRole('form', { name: 'Propose releasing the draft' }),
    ).not.toBeInTheDocument();

    await changeMedicines(store);

    expect(
      within(panel()).getByRole('form', { name: 'Propose releasing the draft' }),
    ).toBeInTheDocument();
  });

  it('files the release, then opens the new proposal on the grid', async () => {
    const { store, user } = await renderApp({ url: urlAt(1, { journey: MEDICINES }) });
    await changeMedicines(store);
    await user.click(decisionsButton());
    const form = within(panel()).getByRole('form', { name: 'Propose releasing the draft' });

    await user.type(within(form).getByRole('textbox', { name: /Why/ }), 'The pharmacists agree.');
    await user.click(within(form).getByRole('button', { name: 'File proposal' }));
    await flush();

    expect(store.calls.fileReleaseProposal).toStrictEqual([
      {
        journeyId: MEDICINES,
        title: 'Release the draft changes',
        rationale: 'The pharmacists agree.',
      },
    ]);
    const filed = store.get().flow.proposals[0];
    expect(filed?.title).toBe('Release the draft changes');
    expect(window.location.search).toBe(urlAt(1, { journey: MEDICINES, proposal: filed?.id }));
    expect(
      within(proposalView()).getByRole('heading', { level: 2, name: 'Release the draft changes' }),
    ).toHaveFocus();
    expect(
      screen.getByText('Showing version 3 as it would be with this proposal.'),
    ).toBeInTheDocument();
  });

  it('moves an investigation on, and goes to its element at level 3', async () => {
    const { store, user } = await renderApp({ url: urlAt(0) });
    await user.click(decisionsButton());
    await user.click(tab('Investigations'));

    await user.click(within(panel()).getByRole('button', { name: 'Mark as reporting' }));
    await flush();

    expect(store.calls.setInvestigationStatus).toStrictEqual([
      { id: investigation.id, status: 'reporting' },
    ]);
    expect(within(panel()).getByText('Reporting')).toBeInTheDocument();

    await user.click(within(panel()).getByRole('button', { name: investigation.hypothesis }));

    const element = frailty.elements[investigation.elementId ?? ''];
    expect(window.location.search).toBe(
      urlAt(3, { stage: element?.stageId, element: element?.id }),
    );
    expect(breadcrumbCurrent()).toBe(element?.title);
    // The panel stays open beside it.
    expect(panel()).toBeInTheDocument();
  });

  it('names a gap’s stage for an investigation with no step, and goes to the gap’s element', async () => {
    const onGap: Investigation = { ...investigation, id: kitId(2), elementId: undefined };
    delete onGap.elementId;
    const { user } = await renderApp({ url: urlAt(0), flow: { investigations: [onGap] } });
    const gap = allGaps(workspace, seeded)
      .flatMap((entry) => entry.views)
      .find((view) => view.gap.id === investigation.gapId);
    expect(gap).toBeDefined();
    await user.click(decisionsButton());
    await user.click(tab('Investigations'));

    expect(within(panel()).getByText(`A gap in ${gap?.stageName ?? ''}`)).toBeInTheDocument();

    await user.click(within(panel()).getByRole('button', { name: investigation.hypothesis }));

    const element = frailty.elements[gap?.gap.elementId ?? ''];
    expect(window.location.search).toBe(
      urlAt(3, { stage: element?.stageId, element: element?.id }),
    );
  });
});

// --- Proposal mode (6.3, 6.9) ----------------------------------------------------------------------

describe('Shell: proposal mode', () => {
  it('draws the next version over the official one, read-only, from proposalReview', async () => {
    const { user } = await renderApp({
      url: urlAt(2, { journey: MEDICINES, stage: medicines.journey.stageIds[0] }),
    });

    await openFromWaiting(user);

    expect(window.location.search).toBe(urlAt(1, { proposal: openProposal.id }));
    expect(breadcrumbCurrent()).toBe(frailty.journey.name);
    expect(canvas()).toHaveAttribute('data-readonly', 'true');
    expect(screen.getByRole('grid')).toHaveAttribute('aria-readonly', 'true');
    // Every element of the review's release display, each with its mark.
    const reviewed = proposalReview(workspace, openProposal, NOW);
    if (!reviewed.ok) throw new Error(reviewed.error.message);
    const { release } = reviewed.review;
    const drawn = [...document.querySelectorAll<HTMLElement>('.jm-card')].map((card) =>
      card.id.replace(/^jm-element-/, ''),
    );
    expect(new Set(drawn)).toStrictEqual(new Set(Object.keys(release.display.elements)));
    expect(release.marks.changed.has(CALL_SUMMARY)).toBe(true);
    expect(cardOf(CALL_SUMMARY)).toHaveAttribute('data-mark', 'changed');
    expect(cardOf(CALL_SUMMARY)).toHaveAccessibleName(/, changed by the proposal$/);
    // The banner, named by its words, with the toggle and Close.
    const banner = within(screen.getByRole('main')).getByRole('region', {
      name: 'Showing version 2 as it would be with this proposal.',
    });
    const group = within(banner).getByRole('group', { name: 'Show the proposal' });
    expect(within(group).getByRole('button', { name: 'Overlay' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(banner).getByRole('button', { name: 'Close' })).toBeInTheDocument();
    // The panel shows the proposal, with focus on its title.
    expect(
      within(proposalView()).getByRole('heading', { level: 2, name: openProposal.title }),
    ).toHaveFocus();
    expect(decisionsButton()).toHaveAttribute('aria-expanded', 'true');
    // The official line and the investigation markers are the plain grid's.
    expect(line()).not.toBeInTheDocument();
    expect(cardOf(investigation.elementId ?? '')).not.toHaveAccessibleName(/under investigation$/);
  });

  it('turns undo and redo off, buttons and keys, and fetches no history', async () => {
    const { store, user } = await renderApp({
      view: { undo: { [FRAILTY]: { canUndo: true, canRedo: true } } },
    });
    expect(screen.getByRole('button', { name: 'Undo' })).not.toHaveAttribute('aria-disabled');

    await openFromWaiting(user);

    expect(screen.getByRole('button', { name: 'Undo' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: 'Redo' })).toHaveAttribute('aria-disabled', 'true');
    pressUndoKeys();
    await flush();
    expect(store.calls.undo).toStrictEqual([]);
    expect(store.calls.redo).toStrictEqual([]);
    act(() => {
      cardOf(CALL_SUMMARY)?.click();
    });
    await flush();
    expect(vi.mocked(fetchHistory)).not.toHaveBeenCalled();
  });

  it('shows version 1 and the next version side by side, and back', async () => {
    const { user } = await renderApp();
    await openFromWaiting(user);

    await user.click(screen.getByRole('button', { name: 'Side by side' }));

    expect(window.location.search).toBe(urlAt(1, { proposal: openProposal.id, compare: 'side' }));
    const before = screen.getByRole('region', { name: 'Version 1' });
    const after = screen.getByRole('region', { name: 'Version 2 with this proposal' });
    expect(after.querySelector('[data-mark="changed"]')).not.toBeNull();
    expect(
      within(after).getByRole('region', { name: 'Blueprint canvas, Version 2 with this proposal' }),
    ).toBeInTheDocument();
    expect(before).toBeInTheDocument();
    // The proposal's words, not a branch's.
    const card = after.querySelector<HTMLElement>('[data-mark="changed"]');
    expect(card).toHaveAccessibleName(/, changed by the proposal$/);

    await user.click(screen.getByRole('button', { name: 'Overlay' }));

    expect(window.location.search).toBe(urlAt(1, { proposal: openProposal.id }));
    expect(screen.queryByRole('region', { name: 'Version 1' })).not.toBeInTheDocument();
  });

  it('closes from the banner and from Back to decisions, to the view the person had', async () => {
    const start = urlAt(2, { journey: MEDICINES, stage: medicines.journey.stageIds[0] });
    const { user } = await renderApp({ url: start });
    await openFromWaiting(user);

    await user.click(screen.getByRole('button', { name: 'Close' }));

    expect(window.location.search).toBe(start);
    expect(canvas()).not.toHaveAttribute('data-readonly');
    expect(panel()).toBeInTheDocument();
    expect(within(panel()).getByRole('heading', { level: 2 })).toHaveFocus();

    await user.click(within(panel()).getByRole('button', { name: new RegExp(openProposal.title) }));
    await flush();
    await user.click(within(proposalView()).getByRole('button', { name: 'Back to decisions' }));

    expect(window.location.search).toBe(start);
    expect(within(panel()).getByRole('heading', { level: 2, name: 'Decisions' })).toHaveFocus();
  });

  it('closes with the panel from the Decisions button', async () => {
    const { user } = await renderApp({ url: urlAt(0) });
    await openFromWaiting(user);

    await user.click(decisionsButton());

    expect(window.location.search).toBe(urlAt(0));
    expect(details()).toBeInTheDocument();
    expect(screen.queryByText(/as it would be with this proposal/)).not.toBeInTheDocument();
  });

  it('edits the title and removes a line through the store', async () => {
    const { store, user } = await renderApp();
    await openFromWaiting(user);

    await user.click(within(proposalView()).getByRole('button', { name: 'Edit' }));
    const title = within(proposalView()).getByRole('textbox', { name: /Title/ });
    await user.clear(title);
    await user.type(title, 'Sign off every summary');
    await user.click(within(proposalView()).getByRole('button', { name: 'Save' }));
    await flush();

    expect(store.calls.editProposal).toStrictEqual([
      { id: openProposal.id, patch: { title: 'Sign off every summary' } },
    ]);
    expect(
      within(proposalView()).getByRole('heading', { level: 2, name: 'Sign off every summary' }),
    ).toBeInTheDocument();

    await user.click(within(proposalView()).getByRole('button', { name: 'Remove line' }));
    await flush();

    expect(store.calls.editProposal[1]).toStrictEqual({
      id: openProposal.id,
      patch: { removeLines: [0] },
    });
    // With no line left, the proposal changes nothing on the grid.
    expect(cardOf(CALL_SUMMARY)).not.toHaveAttribute('data-mark');
  });

  it('merges: the panel closes, the journey shows at level 1, and the version is released', async () => {
    const { store, user } = await renderApp({ url: urlAt(0) });
    await openFromWaiting(user);
    await fillDecision(user, 'Merge into version 2');

    await user.click(
      within(proposalView()).getByRole('button', { name: 'Merge and release version 2' }),
    );
    // A merge asks first.
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Merge this proposal and release version 2?');
    await user.click(within(dialog).getByRole('button', { name: 'Merge and release version 2' }));
    await flush();

    expect(store.calls.decideProposal).toHaveLength(1);
    expect(store.calls.decideProposal[0]?.id).toBe(openProposal.id);
    expect(store.calls.decideProposal[0]?.input).toMatchObject({
      outcome: 'merge',
      rationale: 'Agreed with the duty nurses.',
    });
    expect(queryPanel()).not.toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: 'Proposal' })).not.toBeInTheDocument();
    expect(details()).toBeInTheDocument();
    expect(decisionsButton()).toHaveFocus();
    expect(window.location.search).toBe(urlAt(1));
    expect(canvas()).not.toHaveAttribute('data-readonly');
    expect(notes()).toStrictEqual(['Released version 2.']);
    // The draft is now version 2.
    expect(line()).toHaveTextContent(
      `Official: version 2, released ${formatDate(NOW)}. The draft matches version 2.`,
    );
    expect(decisionsButton()).toHaveAccessibleName('Decisions');
  });

  it('declines: back to Waiting, with the view from before', async () => {
    const start = urlAt(1, { journey: MEDICINES });
    const { store, user } = await renderApp({ url: start });
    await openFromWaiting(user);
    await fillDecision(user, 'Decline');

    await user.click(within(proposalView()).getByRole('button', { name: 'Decline proposal' }));
    await flush();

    expect(store.calls.decideProposal[0]?.input).toMatchObject({ outcome: 'decline' });
    expect(window.location.search).toBe(start);
    expect(tab('Waiting')).toHaveAttribute('aria-selected', 'true');
    expect(within(panel()).getByRole('heading', { level: 2, name: 'Decisions' })).toHaveFocus();
    expect(
      within(panel()).getByText(
        'No decisions waiting. When a gap is ready, ask Claude to turn it into a proposal.',
      ),
    ).toBeInTheDocument();
    expect(notes()).toStrictEqual(['Declined the proposal.']);
  });

  it('investigates: the proposal stays open on the grid, and says so', async () => {
    const { store, user } = await renderApp();
    await openFromWaiting(user);
    await fillDecision(user, 'Investigate first');
    const form = within(proposalView()).getByRole('form', { name: 'Decide' });
    await user.type(within(form).getByRole('textbox', { name: /Hypothesis/ }), 'Nurses skip it.');
    await user.type(within(form).getByRole('textbox', { name: /Owner role/ }), 'Duty nurse');

    await user.click(within(form).getByRole('button', { name: 'Open investigation' }));
    await flush();

    expect(store.calls.decideProposal[0]?.input).toMatchObject({
      outcome: 'investigate',
      investigation: { hypothesis: 'Nurses skip it.', ownerRole: 'Duty nurse' },
    });
    expect(window.location.search).toBe(urlAt(1, { proposal: openProposal.id }));
    expect(within(proposalView()).getByText(/Investigating/)).toBeInTheDocument();
    expect(canvas()).toHaveAttribute('data-readonly', 'true');
    expect(notes()).toStrictEqual(['Opened an investigation.']);
    expect(store.get().flow.investigations).toHaveLength(2);
  });

  it('keeps the proposal open with the server’s message when deciding fails', async () => {
    const { store, user } = await renderApp();
    store.answerDecide = () => refused('The proposal has 1 conflict.', 'CONFLICTS', 409);
    await openFromWaiting(user);
    await fillDecision(user, 'Decline');

    await user.click(within(proposalView()).getByRole('button', { name: 'Decline proposal' }));
    await flush();

    expect(within(proposalView()).getByRole('alert')).toHaveTextContent(
      'The proposal has 1 conflict.',
    );
    expect(window.location.search).toBe(urlAt(1, { proposal: openProposal.id }));
    expect(notes()).toStrictEqual([]);
  });

  it('shows the review’s error in the panel, and the plain grid, when it can’t be reviewed', async () => {
    const orphan: Proposal = { ...openProposal, id: kitId(3), baseVersionId: kitId(4) };
    const { user } = await renderApp({ flow: { proposals: [orphan] } });

    await openFromWaiting(user);

    expect(window.location.search).toBe(urlAt(1, { proposal: orphan.id }));
    expect(
      within(proposalView()).getByText('The version this proposal was written against is gone.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/as it would be with this proposal/)).not.toBeInTheDocument();
  });

  it('moves to the decision when the proposal is decided elsewhere, and says so', async () => {
    const { store, user } = await renderApp();
    await openFromWaiting(user);

    const declined: Decision = {
      id: kitId(5),
      proposalId: openProposal.id,
      outcome: 'decline',
      rationale: 'Not now.',
      decidedBy: [LOCAL_USER.userId],
      loop: 'single',
      decidedAt: NOW,
    };
    act(() => {
      store.set({
        flow: {
          ...SEED_FLOW,
          rev: 9,
          proposals: [{ ...openProposal, status: 'decided' }, pastProposal],
          decisions: [declined, pastDecision],
        },
      });
    });
    await flush();

    expect(within(decisionView()).getByRole('heading', { level: 2 })).toHaveTextContent('Declined');
    expect(window.location.search).toBe(urlAt(1, { decision: declined.id }));
    expect(notes()).toStrictEqual(['This proposal was decided elsewhere.']);
  });

  it('closes back to the view the person had when the proposal leaves the flow past a held-back view update', async () => {
    const start = urlAt(2, { journey: MEDICINES, stage: medicines.journey.stageIds[0] });
    const { store, user } = await renderApp({ url: start });
    await openFromWaiting(user);
    expect(window.location.search).toBe(urlAt(1, { proposal: openProposal.id }));

    // Gone from the flow, as when the server's store no longer holds it.
    await pastHeldBackUpdate(() => {
      store.set({ flow: { ...SEED_FLOW, rev: 9, proposals: [pastProposal] } });
    });

    expect(notes()).toStrictEqual(["That proposal doesn't exist."]);
    expect(window.location.search).toBe(start);
    expect(canvas()).not.toHaveAttribute('data-readonly');
  });

  it('moves to a merge’s compare when the proposal is decided elsewhere past a held-back view update', async () => {
    const { store, user } = await renderApp({ url: urlAt(0) });
    await openFromWaiting(user);
    // The person moves within the proposal, to its journey's first stage.
    act(() => {
      document.getElementById(entityDomId({ kind: 'stage', stageId: ACCESS_CARE }))?.focus();
    });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Enter' });
    expect(window.location.search).toBe(
      urlAt(2, { stage: frailty.journey.stageIds[0], proposal: openProposal.id }),
    );

    // Another tab merges it: the store's flow and state move on without this tab deciding.
    await pastHeldBackUpdate(() => {
      void store.decideProposal(openProposal.id, {
        outcome: 'merge',
        rationale: 'Agreed with the duty nurses.',
        loop: 'single',
      });
    });

    const merge = store.get().flow.decisions.find((item) => item.proposalId === openProposal.id);
    expect(within(decisionView()).getByRole('heading', { level: 2 })).toHaveTextContent(
      'Merged into version 2',
    );
    expect(screen.getByText('Comparing version 1 with version 2.')).toBeVisible();
    expect(window.location.search).toBe(urlAt(1, { decision: merge?.id }));
    expect(breadcrumbCurrent()).toBe(frailty.journey.name);
    expect(notes()).toStrictEqual(['This proposal was decided elsewhere.']);
  });
});

describe('Shell: proposals in the URL', () => {
  it('opens the proposal once the flow has loaded, at its journey', async () => {
    window.history.replaceState(null, '', `/?proposal=${openProposal.id}`);
    const store = createFakeStore(workspace, {
      branches: { status: 'ready', rev: 1, list: seeded },
      flow: { ...SEED_FLOW, status: 'loading', proposals: [] },
    });
    render(<App store={store} now={() => NOW} />);
    await flush();
    expect(screen.queryByRole('complementary', { name: 'Proposal' })).not.toBeInTheDocument();

    act(() => {
      store.set({ flow: SEED_FLOW });
    });
    await flush();

    expect(window.location.search).toBe(urlAt(1, { proposal: openProposal.id }));
    expect(proposalView()).toBeInTheDocument();
    expect(screen.getByText('Showing version 2 as it would be with this proposal.')).toBeVisible();
  });

  it.each([
    [
      'proposal',
      `?proposal=${openProposal.id}`,
      FRAILTY,
      urlAt(1, { proposal: openProposal.id }),
      'Showing version 2 as it would be with this proposal.',
    ],
    [
      'decision',
      `?decision=${pastDecision.id}`,
      MEDICINES,
      urlAt(1, { journey: MEDICINES, decision: pastDecision.id }),
      'Comparing version 1 with version 2.',
    ],
  ])(
    'opens a bare %s link at its journey when the flow arrives past a held-back view update',
    async (_kind, link, journeyId, opened, bannerText) => {
      window.history.replaceState(null, '', `/${link}`);
      const store = createFakeStore(workspace, {
        branches: { status: 'ready', rev: 1, list: seeded },
        flow: { ...SEED_FLOW, status: 'loading', proposals: [], decisions: [] },
      });
      render(<App store={store} now={() => NOW} />);
      await flush();
      expect(breadcrumbCurrent()).toBe(workspace.services[SERVICE]?.name);

      await pastHeldBackUpdate(() => {
        store.set({ flow: SEED_FLOW });
      });

      expect(window.location.search).toBe(opened);
      expect(breadcrumbCurrent()).toBe(draftOf(workspace, journeyId).journey.name);
      expect(screen.getByText(bannerText)).toBeVisible();
    },
  );

  it('opens at the level and focus the link names, and side by side', async () => {
    const url = urlAt(2, { proposal: openProposal.id, compare: 'side' });
    await renderApp({ url });

    expect(window.location.search).toBe(url);
    expect(
      screen.getByRole('region', { name: 'Version 2 with this proposal' }),
    ).toBeInTheDocument();
    expect(breadcrumbCurrent()).toBe('Access care');
  });

  it('opens a decided proposal’s last decision instead, and says so', async () => {
    await renderApp({ url: `?proposal=${pastProposal.id}` });

    expect(window.location.search).toBe(
      urlAt(1, { journey: MEDICINES, decision: pastDecision.id }),
    );
    expect(within(decisionView()).getByRole('heading', { level: 2 })).toHaveTextContent(
      'Merged into version 2',
    );
    expect(notes()).toStrictEqual(['That proposal has already been decided.']);
  });

  it('says so, and opens the Waiting tab, for a proposal that doesn’t exist', async () => {
    await renderApp({ url: urlAt(1, { proposal: kitId(6) }) });

    expect(notes()).toStrictEqual(["That proposal doesn't exist."]);
    expect(tab('Waiting')).toHaveAttribute('aria-selected', 'true');
    expect(window.location.search).toBe(urlAt(1));
    expect(canvas()).not.toHaveAttribute('data-readonly');
  });

  it('lets a branch in the URL win over a proposal: one mode at a time', async () => {
    const gp = branchByRole(seeded, 'GP');
    await renderApp({ url: urlAt(1, { branch: gp.id, proposal: openProposal.id }) });

    expect(window.location.search).toBe(urlAt(1, { branch: gp.id }));
    expect(screen.getByText("Showing GP's branch over version 1.")).toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: 'Proposal' })).not.toBeInTheDocument();
  });

  it('pushes zoom steps within the proposal, follows Back and Forward, and closes past it', async () => {
    const push = vi.spyOn(window.history, 'pushState');
    const { user } = await renderApp({ url: urlAt(0) });
    await openFromWaiting(user);
    expect(push).not.toHaveBeenCalled();

    // A level change inside the mode is a history entry, with the key: an arrow selects the
    // first stage, and Enter zooms into it.
    act(() => {
      document.getElementById(entityDomId({ kind: 'stage', stageId: ACCESS_CARE }))?.focus();
    });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Enter' });
    expect(window.location.search).toBe(
      urlAt(2, { stage: frailty.journey.stageIds[0], proposal: openProposal.id }),
    );
    expect(push).toHaveBeenCalledTimes(1);

    // An entry that shows it side by side switches to side by side.
    act(() => {
      window.history.pushState(
        null,
        '',
        `/${urlAt(1, { proposal: openProposal.id, compare: 'side' })}`,
      );
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.getByRole('region', { name: 'Version 1' })).toBeInTheDocument();

    // An entry without the key closes it, and the view goes where the entry says.
    act(() => {
      window.history.pushState(null, '', `/${urlAt(1, { journey: MEDICINES })}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.queryByText(/as it would be with this proposal/)).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Version 1' })).not.toBeInTheDocument();
    expect(window.location.search).toBe(urlAt(1, { journey: MEDICINES }));
    expect(panel()).toBeInTheDocument();
  });

  it('drops the keys from an entry whose mode isn’t on', async () => {
    await renderApp({ url: urlAt(1) });

    act(() => {
      window.history.pushState(
        null,
        '',
        `/${urlAt(1, { journey: MEDICINES, proposal: openProposal.id })}`,
      );
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    expect(window.location.search).toBe(urlAt(1, { journey: MEDICINES }));
  });
});

// --- Decision mode (6.4) ---------------------------------------------------------------------------

describe('Shell: decision mode', () => {
  it('shows a merge’s decision in the panel and compares its version with the one before', async () => {
    const { user } = await renderApp({ url: urlAt(0) });
    await user.click(decisionsButton());
    await user.click(tab('Decided'));

    await user.click(within(panel()).getByRole('button', { name: /^Merged into version 2/ }));
    await flush();

    expect(window.location.search).toBe(
      urlAt(1, { journey: MEDICINES, decision: pastDecision.id }),
    );
    expect(within(decisionView()).getByRole('heading', { level: 2 })).toHaveFocus();
    expect(within(decisionView()).getByText(pastDecision.rationale)).toBeInTheDocument();
    expect(screen.getByText('Comparing version 1 with version 2.')).toBeInTheDocument();
    expect(canvas()).toHaveAttribute('data-readonly', 'true');
    const overlay = branchOverlay(medicinesV1.snapshot, medicinesV2.snapshot);
    expect(overlay.marks.added.has(CHECKLIST)).toBe(true);
    expect(cardOf(CHECKLIST)).toHaveAttribute('data-mark', 'added');
    expect(cardOf(CHECKLIST)).toHaveAccessibleName(/, added in this version$/);

    // Side by side: version 1 and version 2.
    await user.click(screen.getByRole('button', { name: 'Side by side' }));
    expect(window.location.search).toBe(
      urlAt(1, { journey: MEDICINES, decision: pastDecision.id, compare: 'side' }),
    );
    expect(screen.getByRole('region', { name: 'Version 1' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Version 2' })).toBeInTheDocument();
  });

  it('opens the version’s changes as a compare, with the Versions tab behind it', async () => {
    const { user } = await renderApp({ url: urlAt(1, { decision: pastDecision.id }) });

    await user.click(within(decisionView()).getByRole('button', { name: 'Version 2' }));
    await flush();

    expect(window.location.search).toBe(
      urlAt(1, { journey: MEDICINES, from: medicinesV1.id, to: medicinesV2.id }),
    );
    expect(tab('Versions')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Comparing version 1 with version 2.')).toBeInTheDocument();
  });

  it('goes back to the Decided tab and the view from before', async () => {
    const { user } = await renderApp({ url: urlAt(0) });
    await user.click(decisionsButton());
    await user.click(tab('Decided'));
    await user.click(within(panel()).getByRole('button', { name: /^Merged into version 2/ }));

    await user.click(within(decisionView()).getByRole('button', { name: 'Back to decisions' }));

    expect(window.location.search).toBe(urlAt(0));
    expect(tab('Decided')).toHaveAttribute('aria-selected', 'true');
  });

  it('draws nothing over the grid for a decline, and opens a proposal still waiting', async () => {
    const investigated: Decision = {
      id: kitId(7),
      proposalId: openProposal.id,
      outcome: 'investigate',
      rationale: 'Ask the nurses first.',
      decidedBy: [LOCAL_USER.userId],
      loop: 'single',
      decidedAt: NOW,
      investigationId: investigation.id,
    };
    const { user } = await renderApp({
      url: urlAt(1, { decision: investigated.id }),
      flow: { decisions: [investigated, pastDecision] },
    });

    expect(within(decisionView()).getByRole('heading', { level: 2 })).toHaveTextContent(
      'Investigation opened',
    );
    expect(screen.queryByText(/^Comparing/)).not.toBeInTheDocument();
    expect(canvas()).not.toHaveAttribute('data-readonly');
    expect(line()).toBeInTheDocument();

    await user.click(within(decisionView()).getByRole('button', { name: 'Show the proposal' }));
    await flush();

    expect(window.location.search).toBe(urlAt(1, { proposal: openProposal.id }));
    expect(proposalView()).toBeInTheDocument();
  });

  it('offers no way to the proposal of a decision that closed it', async () => {
    await renderApp({ url: urlAt(1, { decision: pastDecision.id }) });

    expect(
      within(decisionView()).queryByRole('button', { name: 'Show the proposal' }),
    ).not.toBeInTheDocument();
  });

  it('says so, and opens the Decided tab, for a decision that doesn’t exist', async () => {
    await renderApp({ url: urlAt(1, { decision: kitId(8) }) });

    expect(notes()).toStrictEqual(["That decision doesn't exist."]);
    expect(tab('Decided')).toHaveAttribute('aria-selected', 'true');
    expect(window.location.search).toBe(urlAt(1));
  });
});

// --- Compare mode (6.4) ----------------------------------------------------------------------------

describe('Shell: compare mode', () => {
  it('compares a version with the one before from the Versions tab, and closes back', async () => {
    const start = urlAt(1, { journey: MEDICINES });
    const { user } = await renderApp({ url: start });
    await user.click(decisionsButton());
    await user.click(tab('Versions'));

    await user.click(within(panel()).getByRole('button', { name: 'Show changes' }));
    await flush();

    expect(window.location.search).toBe(
      urlAt(1, { journey: MEDICINES, from: medicinesV1.id, to: medicinesV2.id }),
    );
    const banner = within(screen.getByRole('main')).getByRole('region', {
      name: 'Comparing version 1 with version 2.',
    });
    expect(within(banner).getByText('Comparing version 1 with version 2.')).toHaveFocus();
    expect(within(banner).getByRole('group', { name: 'Show the versions' })).toBeInTheDocument();
    expect(canvas()).toHaveAttribute('data-readonly', 'true');
    expect(cardOf(CHECKLIST)).toHaveAccessibleName(/, added in this version$/);
    // The panel stays on the Versions tab beside it.
    expect(tab('Versions')).toHaveAttribute('aria-selected', 'true');

    await user.click(within(banner).getByRole('button', { name: 'Close' }));

    expect(window.location.search).toBe(start);
    expect(tab('Versions')).toHaveAttribute('aria-selected', 'true');
    expect(canvas()).not.toHaveAttribute('data-readonly');
  });

  it('compares a version with the draft from the Compare form, side by side too', async () => {
    const { store, user } = await renderApp({ url: urlAt(1, { journey: MEDICINES }) });
    await changeMedicines(store);
    await user.click(decisionsButton());
    await user.click(tab('Versions'));
    const form = within(panel()).getByRole('form', { name: 'Compare' });
    await user.selectOptions(within(form).getByRole('combobox', { name: 'To' }), 'draft');

    await user.click(within(form).getByRole('button', { name: 'Compare' }));
    await flush();

    expect(window.location.search).toBe(
      urlAt(1, { journey: MEDICINES, from: medicinesV1.id, to: 'draft' }),
    );
    expect(screen.getByText('Comparing version 1 with the draft.')).toBeInTheDocument();
    expect(cardOf(kitId(70))).toHaveAccessibleName(/, added in this version$/);

    await user.click(screen.getByRole('button', { name: 'Side by side' }));

    expect(screen.getByRole('region', { name: 'Version 1' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'The draft' })).toBeInTheDocument();
  });

  it('opens from the URL side by side, with the Versions tab beside it', async () => {
    const url = urlAt(1, {
      journey: MEDICINES,
      from: medicinesV1.id,
      to: medicinesV2.id,
      compare: 'side',
    });
    await renderApp({ url });

    expect(window.location.search).toBe(url);
    expect(screen.getByRole('region', { name: 'Version 1' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Version 2' })).toBeInTheDocument();
    expect(tab('Versions')).toHaveAttribute('aria-selected', 'true');
  });

  it('says so, and opens the Versions tab, for versions it can’t compare', async () => {
    await renderApp({
      url: urlAt(1, { journey: MEDICINES, from: medicinesV1.id, to: frailtyV1.id }),
    });

    expect(notes()).toStrictEqual(["Those versions can't be compared."]);
    expect(tab('Versions')).toHaveAttribute('aria-selected', 'true');
    expect(window.location.search).toBe(urlAt(1, { journey: MEDICINES }));
  });

  it('gives way to a branch, and a branch gives way to it: one mode at a time', async () => {
    const { store, user } = await renderApp({ url: urlAt(1, { journey: MEDICINES }) });
    await changeMedicines(store);
    await user.click(within(line() ?? document.body).getByRole('button', { name: 'Show changes' }));
    expect(window.location.search).toBe(
      urlAt(1, { journey: MEDICINES, from: medicinesV2.id, to: 'draft' }),
    );

    // The Branches panel opens, and the compare closes with the Decisions panel.
    await user.click(branchesButton());
    expect(screen.queryByText(/^Comparing/)).not.toBeInTheDocument();
    await user.click(
      within(screen.getByRole('complementary', { name: 'Branches' }))
        .getAllByRole('button')
        .find((button) => button.textContent.startsWith('GP')) ?? document.body,
    );
    await flush();
    expect(screen.getByText("Showing GP's branch over version 1.")).toBeInTheDocument();

    // The Decisions panel opens, and the branch leaves the grid.
    await user.click(decisionsButton());
    expect(screen.queryByText(/^Showing GP/)).not.toBeInTheDocument();
    expect(window.location.search).toBe(urlAt(1, { journey: MEDICINES }));
  });
});

// --- The official line (6.7) -----------------------------------------------------------------------

describe('Shell: the official line', () => {
  it('says which version is official and that the draft matches it', async () => {
    await renderApp({ url: urlAt(1, { journey: MEDICINES }) });

    expect(line()).toHaveTextContent(
      `Official: version 2, released ${formatDate(medicinesV2.releasedAt)}. The draft matches version 2.`,
    );
    expect(within(line() ?? document.body).queryByRole('button')).not.toBeInTheDocument();
    // Quiet, in the top bar's second row (VISUAL-CONTRACT 5.3), above the grid; no main action
    // while the draft matches the official version.
    expect(screen.getByRole('banner')).toContainElement(line());
    expect(line()?.compareDocumentPosition(canvas()) ?? 0).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(mainAction()).toBeNull();
  });

  it('counts the draft’s changes as proposalReview lists them, with Show changes and Propose release', async () => {
    const { store, user } = await renderApp({
      url: urlAt(2, { journey: MEDICINES, stage: medicines.journey.stageIds[0] }),
    });
    await changeMedicines(store);
    const state = store.get().state ?? workspace;
    const release: Proposal = {
      ...pastProposal,
      id: kitId(9),
      status: 'open',
      baseVersionId: medicinesV2.id,
    };
    const reviewed = proposalReview(state, release, NOW);
    if (!reviewed.ok) throw new Error(reviewed.error.message);
    expect(reviewed.review.unreleased).toHaveLength(1);

    expect(line()).toHaveTextContent(
      `Official: version 2, released ${formatDate(medicinesV2.releasedAt)}. The draft has 1 change not released yet.`,
    );

    // The main action is the top bar's one primary button; Show changes stays in the line.
    expect(mainAction()).toHaveTextContent('Propose release');
    expect(mainAction()).toHaveClass('jm-button--primary');
    await user.click(
      within(screen.getByRole('banner')).getByRole('button', { name: 'Propose release' }),
    );
    await flush();

    expect(tab('Waiting')).toHaveAttribute('aria-selected', 'true');
    expect(
      within(panel()).getByRole('heading', { level: 3, name: 'Propose releasing the draft' }),
    ).toHaveFocus();
    // The panel is beside the plain grid, so the line is still there.
    await user.click(within(line() ?? document.body).getByRole('button', { name: 'Show changes' }));
    await flush();

    expect(window.location.search).toBe(
      urlAt(1, { journey: MEDICINES, from: medicinesV2.id, to: 'draft' }),
    );
    expect(screen.getByText('Comparing version 2 with the draft.')).toBeInTheDocument();
    expect(line()).not.toBeInTheDocument();
  });

  it('counts several changes in the plural', async () => {
    const { store } = await renderApp({ url: urlAt(1, { journey: MEDICINES }) });
    const [first = '', second = ''] = medicines.journey.stageIds;
    await act(async () => {
      await store.send(MEDICINES, [
        renameStageCommand(first, 'Gather everything'),
        renameStageCommand(second, 'Compare the lists'),
      ]);
    });
    await flush();

    const state = store.get().state ?? workspace;
    const reviewed = proposalReview(
      state,
      { ...pastProposal, status: 'open', baseVersionId: medicinesV2.id },
      NOW,
    );
    if (!reviewed.ok) throw new Error(reviewed.error.message);
    const count = reviewed.review.unreleased.length;
    expect(count).toBeGreaterThan(1);
    expect(line()).toHaveTextContent(`The draft has ${count} changes not released yet.`);
  });

  it('offers to release version 1, asking first in My step’s words', async () => {
    const id = kitId(10);
    const created = applyToWorkspace(
      workspace,
      null,
      [{ type: 'createJourney', journey: { id, serviceId: SERVICE, name: 'Hospital at home' } }],
      LOCAL_USER,
    );
    if (!created.ok) throw new Error(created.error.message);
    const { store, user } = await renderApp({
      state: created.state,
      url: urlAt(1, { journey: id }),
    });

    expect(line()).toHaveTextContent('No official version yet.');
    await user.click(
      within(screen.getByRole('banner')).getByRole('button', { name: 'Release version 1' }),
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent(
      'Release version 1 of "Hospital at home"? People can then branch from it.',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Release version 1' }));
    await flush();

    expect(store.calls.releaseVersion).toStrictEqual([{ journeyId: id }]);
    expect(notes()).toStrictEqual(['Released version 1 of "Hospital at home".']);
    expect(line()).toHaveTextContent(
      `Official: version 1, released ${formatDate(NOW)}. The draft matches version 1.`,
    );
    // Released, the draft matches it: no main action is left to take.
    expect(mainAction()).toBeNull();
  });

  it('releases nothing when the person says no', async () => {
    const id = kitId(11);
    const created = applyToWorkspace(
      workspace,
      null,
      [{ type: 'createJourney', journey: { id, serviceId: SERVICE, name: 'Hospital at home' } }],
      LOCAL_USER,
    );
    if (!created.ok) throw new Error(created.error.message);
    const { store, user } = await renderApp({
      state: created.state,
      url: urlAt(1, { journey: id }),
    });

    await user.click(
      within(screen.getByRole('banner')).getByRole('button', { name: 'Release version 1' }),
    );
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));

    expect(store.calls.releaseVersion).toStrictEqual([]);
    expect(line()).toHaveTextContent('No official version yet.');
  });

  it('compares the official version with the draft, and closes back with the panel as it was', async () => {
    const start = urlAt(1, { journey: MEDICINES });
    const { store, user } = await renderApp({ url: start });
    await changeMedicines(store);

    await user.click(within(line() ?? document.body).getByRole('button', { name: 'Show changes' }));
    await flush();

    expect(window.location.search).toBe(
      urlAt(1, { journey: MEDICINES, from: medicinesV2.id, to: 'draft' }),
    );
    expect(screen.getByText('Comparing version 2 with the draft.')).toHaveFocus();
    expect(cardOf(kitId(70))).toHaveAccessibleName(/, added in this version$/);
    // The Versions tab is beside it, in the side panel's place: nothing there edits the draft.
    expect(tab('Versions')).toHaveAttribute('aria-selected', 'true');
    expect(details()).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Close' }));

    expect(window.location.search).toBe(start);
    expect(queryPanel()).not.toBeInTheDocument();
    expect(details()).toBeInTheDocument();
    expect(line()).toHaveTextContent('The draft has 1 change not released yet.');
  });

  it('keeps a fitted level fitted as the line takes its room and gives it back', async () => {
    // The line takes 60 px from the canvas while it shows.
    const MAIN = { width: 1000, height: 700 };
    const WITH_LINE = { width: 1000, height: 640 };
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const lined = document.querySelector('.jm-official-line') !== null;
      const box = this.classList.contains('jm-app__main')
        ? MAIN
        : this.classList.contains('jm-canvas')
          ? lined
            ? WITH_LINE
            : MAIN
          : { width: 0, height: 0 };
      return {
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: box.width,
        bottom: box.height,
        ...box,
        toJSON: () => box,
      };
    });
    const layer = () => document.querySelector<HTMLElement>('.jm-canvas__layer--current');
    const transformOf = (url: string, size: { width: number; height: number }) => {
      const { camera } = initialView(workspace, parseUrl(url), size);
      return `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`;
    };
    const { user } = await renderApp({ url: urlAt(1) });
    expect(transformOf(urlAt(1), WITH_LINE)).not.toBe(transformOf(urlAt(1), MAIN));

    // The first view is fitted to the canvas under the line, not to the whole canvas area.
    expect(layer()?.style.transform).toBe(transformOf(urlAt(1), WITH_LINE));

    // At level 0 there is no line, and the level is fitted to all of it.
    const crumbs = within(screen.getByRole('navigation', { name: 'Zoom levels' }));
    await user.click(crumbs.getAllByRole('button')[0] ?? document.body);
    expect(line()).not.toBeInTheDocument();
    expect(layer()?.style.transform).toBe(transformOf(urlAt(0), MAIN));
  });

  it('keeps the steps where they were on the page as a zoom out takes the line away', async () => {
    // The line takes the canvas's top 40 px while it shows.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const lined = document.querySelector('.jm-official-line') !== null;
      const main = this.classList.contains('jm-app__main');
      const box = main
        ? { top: 0, width: 1000, height: 700 }
        : this.classList.contains('jm-canvas')
          ? lined
            ? { top: 40, width: 1000, height: 660 }
            : { top: 0, width: 1000, height: 700 }
          : { top: 0, width: 0, height: 0 };
      return {
        x: 0,
        y: box.top,
        left: 0,
        top: box.top,
        right: box.width,
        bottom: box.top + box.height,
        width: box.width,
        height: box.height,
        toJSON: () => box,
      };
    });
    const layer = () => document.querySelector<HTMLElement>('.jm-canvas__layer--current');
    await renderApp({ url: urlAt(1) });
    // Level 1 fitted under the line, as the view model fits it.
    const fitted = initialView(workspace, parseUrl(urlAt(1)), { width: 1000, height: 660 });
    const { camera } = fitted;
    expect(layer()?.style.transform).toBe(
      `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`,
    );

    // Escape zooms out keeping the journey where it is on the screen: not a fit.
    const out = zoomOut(fitted, workspace);
    expect(out.level).toBe(0);
    expect(goTo(out, workspace, 0, {}).camera).not.toStrictEqual(out.camera);
    const area = document.querySelector<HTMLElement>('.jm-canvas');
    act(() => {
      area?.focus();
    });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

    // The line has gone and the canvas starts 40 px higher on the page, so the camera moves 40
    // px down: what was under the pointer is still there.
    expect(line()).not.toBeInTheDocument();
    expect(window.location.search).toBe(urlAt(0));
    expect(layer()?.style.transform).toBe(
      `translate(${out.camera.x}px, ${out.camera.y + 40}px) scale(${out.camera.scale})`,
    );
  });

  it('hides at level 0 and in every mode but the plain grid', async () => {
    const draft = draftSuggestion(workspace, FRAILTY);
    const { user } = await renderApp({
      url: urlAt(1),
      view: { suggestions: { status: 'ready', rev: 1, pending: [draft] } },
    });
    expect(line()).toHaveTextContent('Official: version 1');

    // A suggestion's preview.
    await user.click(suggestionsButton());
    await user.click(
      within(screen.getByRole('complementary', { name: 'Suggestions' })).getByRole('button', {
        name: /Frailty pathway/,
      }),
    );
    await flush();
    expect(breadcrumbCurrent()).toBe(frailty.journey.name);
    expect(line()).not.toBeInTheDocument();

    // A branch's overlay.
    await user.click(branchesButton());
    await user.click(
      within(screen.getByRole('complementary', { name: 'Branches' }))
        .getAllByRole('button')
        .find((button) => button.textContent.startsWith('GP')) ?? document.body,
    );
    await flush();
    expect(line()).not.toBeInTheDocument();

    // A proposal.
    await openFromWaiting(user);
    expect(line()).not.toBeInTheDocument();

    // Back on the plain grid at level 1, then level 0.
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(window.location.search).toBe(urlAt(1));
    expect(line()).toHaveTextContent('Official: version 1');
    const crumbs = within(screen.getByRole('navigation', { name: 'Zoom levels' }));
    await user.click(crumbs.getAllByRole('button')[0] ?? document.body);
    expect(window.location.search).toBe(urlAt(0));
    expect(line()).not.toBeInTheDocument();
  });
});

// --- What the flow puts on the canvas (6.6) --------------------------------------------------------

describe('Shell: investigation markers and level 0 counts', () => {
  it('marks the elements under an open or reporting investigation on the plain grid', async () => {
    const { store } = await renderApp();
    const element = investigation.elementId ?? '';

    expect(cardOf(element)).toHaveAccessibleName(/, under investigation$/);

    act(() => {
      store.set({
        flow: { ...SEED_FLOW, investigations: [{ ...investigation, status: 'reporting' }] },
      });
    });
    expect(cardOf(element)).toHaveAccessibleName(/, under investigation$/);

    act(() => {
      store.set({
        flow: { ...SEED_FLOW, investigations: [{ ...investigation, status: 'closed' }] },
      });
    });
    expect(cardOf(element)).not.toHaveAccessibleName(/under investigation/);
  });

  it('gives each journey its gaps and waiting proposals at level 0', async () => {
    await renderApp({ url: urlAt(0) });
    const gaps = allGaps(workspace, seeded, { proposals: SEED_FLOW.proposals });
    const frailtyGaps = gaps.find((entry) => entry.journeyId === FRAILTY)?.views.length ?? 0;
    expect(frailtyGaps).toBeGreaterThan(0);

    const rows = document.querySelectorAll<HTMLElement>('.jm-service-row');
    const text = [...rows].map((row) => row.textContent);
    expect(text.find((row) => row.includes(frailty.journey.name))).toContain(
      `Gaps: ${frailtyGaps}`,
    );
    expect(text.find((row) => row.includes(frailty.journey.name))).toContain(
      'Decisions waiting: 1',
    );
    expect(text.find((row) => row.includes(medicines.journey.name))).toContain('Gaps: none');
    expect(text.find((row) => row.includes(medicines.journey.name))).toContain(
      'Decisions waiting: none',
    );
  });
});

describe('Shell: investigations in the side panel and the Gaps tab', () => {
  it('lists the element’s investigations at level 3, and moves them on', async () => {
    const element = frailty.elements[investigation.elementId ?? ''];
    const { store, user } = await renderApp({
      url: urlAt(3, { stage: element?.stageId, element: element?.id }),
    });
    const side = details();
    if (side === null) throw new Error('Expected the side panel.');

    expect(within(side).getByRole('heading', { name: 'Investigations' })).toBeInTheDocument();
    expect(
      within(side).getByRole('button', { name: investigation.hypothesis }),
    ).toBeInTheDocument();

    await user.click(within(side).getByRole('button', { name: 'Mark as reporting' }));
    await flush();

    expect(store.calls.setInvestigationStatus).toStrictEqual([
      { id: investigation.id, status: 'reporting' },
    ]);
  });

  it('opens an investigation from a gap through the store, and its element is marked', async () => {
    const { store, user } = await renderApp({ flow: { investigations: [] } });
    await user.click(branchesButton());
    const branches = screen.getByRole('complementary', { name: 'Branches' });
    await user.click(within(branches).getByRole('tab', { name: 'Gaps' }));

    await user.click(
      within(branches).getAllByRole('button', { name: 'Open an investigation' })[0] ??
        document.body,
    );
    await user.type(
      within(branches).getByRole('textbox', { name: /Hypothesis/ }),
      'It happens later.',
    );
    await user.type(within(branches).getByRole('textbox', { name: /Owner role/ }), 'Pharmacist');
    await user.click(within(branches).getByRole('button', { name: 'Open investigation' }));
    await flush();

    expect(store.calls.openInvestigation).toHaveLength(1);
    const input = store.calls.openInvestigation[0];
    expect(input).toMatchObject({
      journeyId: FRAILTY,
      hypothesis: 'It happens later.',
      ownerRole: 'Pharmacist',
    });
    const gapIds = allGaps(workspace, seeded).flatMap((entry) =>
      entry.views.map((view) => view.gap.id),
    );
    expect(gapIds).toContain(input?.gapId);
    const opened = store.get().flow.investigations[0];
    expect(opened?.elementId).toBeDefined();
    expect(cardOf(opened?.elementId ?? '')).toHaveAccessibleName(/, under investigation$/);
  });

  it('opens the proposal a gap is in, in place of the Branches panel', async () => {
    const nurse = branchByRole(seeded, 'Community nurse');
    const fromBranches: Proposal = {
      ...openProposal,
      id: kitId(12),
      title: 'Move the medicines check',
      source: { kind: 'branches', branchIds: [nurse.id] },
    };
    const proposed = seeded.map((branch) =>
      branch.id === nurse.id ? { ...branch, status: 'proposed' as const } : branch,
    );
    const { user } = await renderApp({
      branches: proposed,
      flow: { proposals: [fromBranches, pastProposal] },
    });
    await user.click(branchesButton());
    const branches = screen.getByRole('complementary', { name: 'Branches' });
    await user.click(within(branches).getByRole('tab', { name: 'Gaps' }));

    await user.click(
      within(branches).getAllByRole('button', { name: /In a proposal/ })[0] ?? document.body,
    );
    await flush();

    expect(screen.queryByRole('complementary', { name: 'Branches' })).not.toBeInTheDocument();
    expect(window.location.search).toBe(urlAt(1, { proposal: fromBranches.id }));
    expect(
      within(proposalView()).getByRole('heading', { level: 2, name: 'Move the medicines check' }),
    ).toHaveFocus();
    expect(decisionsButton()).toHaveAttribute('aria-expanded', 'true');
    // The roles behind it come from the branches the person can see.
    expect(within(proposalView()).getByText('From 1 branch: Community nurse')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => {
      expect(window.location.search).toBe(urlAt(1));
    });
  });
});
