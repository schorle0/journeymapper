import { encodeUlid, LOCAL_USER } from '@journeymapper/model';
import type {
  Command,
  Id,
  JourneySnapshot,
  LayoutEntity,
  WorkspaceState,
} from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { App } from '../App.js';
import { fetchHistory } from '../api/client.js';
import { everyTierCommands, UNATTACHED_LIMIT } from '../audit/test-kit.js';
import { entityDomId } from '../canvas/index.js';
import { addElementCommand } from '../editing/commands.js';
import { withCommands } from '../panel/test-kit.js';
import type { WorkspaceView } from '../state/workspace.js';
import { draftSuggestion } from '../suggestions/test-kit.js';
import { SEED_NOW, seedBranches, seedWorkspace } from '../test/seed-state.js';
import { createFakeStore } from './test-kit.js';
import type { FakeStore } from './test-kit.js';

// The audit in the working grid (CONTEXT-CONTRACT 3.4) on the frailty demo, with the fake store in
// place of the server: the Audit button and its badge, the panel in the side panel's place, one
// panel at a time, going to a finding's step, stage or hard limit, the journey panel's one line,
// and the read-only modes, which the Audit button closes as the Decisions button does. jsdom does
// no layout, so the canvas area is given a size.
//
// The demo's frailty journey, at the app's clock below, has five findings: a handoff with no link,
// a decision on anecdote and a step at risk (tier 2), a source not checked for 153 days and a step
// not verified for 123 days (tier 3). The medicines journey has none.

vi.mock('../api/client.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client.js')>();
  return {
    ...actual,
    fetchHistory: vi.fn(() => Promise.resolve({ ok: true, value: [] })),
  };
});

// --- The seed --------------------------------------------------------------------------------------

/** The app's clock: three days after the seed's. */
const NOW = '2026-10-20T12:00:00.000Z';
const workspace = seedWorkspace(SEED_NOW);
const seeded = seedBranches(SEED_NOW);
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
const FRAILTY_NAME = frailty.journey.name;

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
const URGENT = elementNamed(frailty, 'Decide how urgent it is');
const HANDOVER = elementNamed(frailty, 'Hand over to home care');
const RECORD = elementNamed(frailty, 'Open the shared care record');
const SUMMARY = elementNamed(frailty, 'Draft the call summary');

/** A valid ULID that differs for each `n`, for what the tests and the fake store make. */
function kitId(n: number): Id {
  const random = new Uint8Array(10);
  random[8] = 0xa8;
  random[9] = n;
  return encodeUlid(9_000, random);
}

/** The commands that give the frailty draft a finding in every tier: ten, six in tiers 1–2. */
const EVERY_TIER = everyTierCommands(frailty, { limit: kitId(1), source: kitId(2) });
const everyTier = withCommands(workspace, FRAILTY, EVERY_TIER);

type Flow = WorkspaceView['flow'];
const EMPTY_FLOW: Flow = {
  status: 'ready',
  rev: 1,
  proposals: [],
  decisions: [],
  investigations: [],
  narratives: [],
  gapLabels: [],
};

/** The query string for a level and focus, as `formatUrl` writes it, then a suggestion's key. */
function urlAt(
  level: 0 | 1 | 2 | 3 | 4,
  ids: { journey?: Id; stage?: Id; element?: Id; suggestion?: Id; branch?: Id } = {},
): string {
  const parts = [`level=${level}`, `service=${SERVICE}`];
  if (level >= 1) parts.push(`journey=${ids.journey ?? FRAILTY}`);
  if (level >= 2) parts.push(`stage=${ids.stage ?? ACCESS_CARE}`);
  if (level >= 3) parts.push(`element=${ids.element ?? URGENT}`);
  if (ids.suggestion !== undefined) parts.push(`suggestion=${ids.suggestion}`);
  if (ids.branch !== undefined) parts.push(`branch=${ids.branch}`);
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

async function renderApp(
  options: { url?: string; state?: WorkspaceState; view?: Partial<WorkspaceView> } = {},
): Promise<{ store: FakeStore; user: ReturnType<typeof userEvent.setup> }> {
  window.history.replaceState(null, '', `/${options.url ?? urlAt(1)}`);
  let next = 100;
  const store = createFakeStore(
    options.state ?? workspace,
    {
      branches: { status: 'ready', rev: 1, list: seeded },
      flow: EMPTY_FLOW,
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

/** Sends commands to a journey's draft through the store, as an edit or the live stream would. */
async function send(store: FakeStore, journeyId: Id, commands: Command[]): Promise<void> {
  await act(async () => {
    const result = await store.send(journeyId, commands);
    if (!result.ok) throw new Error(result.error.message);
  });
  await flush();
}

function banner(): HTMLElement {
  return screen.getByRole('banner');
}
function auditButton(): HTMLElement {
  return within(banner()).getByRole('button', { name: /^Audit/ });
}
function decisionsButton(): HTMLElement {
  return within(banner()).getByRole('button', { name: /^Decisions/ });
}
function branchesButton(): HTMLElement {
  return within(banner()).getByRole('button', { name: /^Branches/ });
}
function suggestionsButton(): HTMLElement {
  return within(banner()).getByRole('button', { name: /^Suggestions/ });
}
function panel(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Audit' });
}
function queryPanel(): HTMLElement | null {
  return screen.queryByRole('complementary', { name: 'Audit' });
}
function details(): HTMLElement | null {
  return screen.queryByRole('complementary', { name: 'Details' });
}
function canvas(): HTMLElement {
  return screen.getByRole('region', { name: 'Blueprint canvas' });
}
function breadcrumbCurrent(): string {
  const current = screen
    .getByRole('navigation', { name: 'Zoom levels' })
    .querySelector('[aria-current="page"]');
  return current?.textContent ?? '';
}
function isCurrent(entity: LayoutEntity): boolean {
  return document.getElementById(entityDomId(entity))?.getAttribute('aria-current') === 'true';
}
/** The polite live region the shell announces moves in. */
function announced(): string {
  return document.querySelector('[aria-live="polite"][aria-atomic="true"]')?.textContent ?? '';
}
/** The tiers the panel shows, by their headings. */
function tierNames(): string[] {
  return within(panel())
    .queryAllByRole('heading', { level: 3 })
    .map((heading) => heading.textContent);
}
/** The finding whose message starts with `start`. */
function finding(start: string): HTMLElement {
  const found = within(panel())
    .getAllByRole('button')
    .find((button) => button.textContent.startsWith(start));
  if (found === undefined) throw new Error(`Expected a finding starting "${start}".`);
  return found;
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

// --- The button (3.4) -----------------------------------------------------------------------------

describe('Shell: the Audit button', () => {
  it('counts the focus journey’s findings in tiers 1 and 2 as a badge, with none at 0', async () => {
    await renderApp();

    expect(auditButton()).toHaveAccessibleName('Audit, 3 to fix first');
    expect(auditButton()).toHaveTextContent(/^Audit 3$/);
    expect(auditButton().querySelector('[aria-hidden="true"]')).toHaveTextContent('3');

    cleanup();
    await renderApp({ url: urlAt(1, { journey: MEDICINES }) });

    expect(auditButton()).toHaveAccessibleName('Audit');
    expect(auditButton()).toHaveTextContent(/^Audit$/);
    expect(auditButton().querySelector('[aria-hidden="true"]')).toBeNull();
  });

  it('counts tiers 1 and 2 only, live as the draft changes', async () => {
    const { store } = await renderApp();
    const [unescalated, unattached, unowned, staleSource, noOutcome] = EVERY_TIER;
    if (
      unescalated === undefined ||
      unattached === undefined ||
      unowned === undefined ||
      staleSource === undefined ||
      noOutcome === undefined
    ) {
      throw new Error('Expected five commands.');
    }

    // Tier 1: an agent with no escalation.
    await send(store, FRAILTY, [unescalated]);
    expect(auditButton()).toHaveAccessibleName('Audit, 4 to fix first');
    // Tier 1 again: a hard limit that applies to nothing.
    await send(store, FRAILTY, [unattached]);
    expect(auditButton()).toHaveAccessibleName('Audit, 5 to fix first');
    // Tier 2: a step with no owner.
    await send(store, FRAILTY, [unowned]);
    expect(auditButton()).toHaveAccessibleName('Audit, 6 to fix first');
    expect(auditButton()).toHaveTextContent(/^Audit 6$/);

    // Tiers 3 and 4 aren't counted: a stale source, a stage with no intended outcome.
    await send(store, FRAILTY, [staleSource, noOutcome]);
    expect(auditButton()).toHaveAccessibleName('Audit, 6 to fix first');

    // A fix takes one off: the agent escalates again.
    const agent = frailty.elements[SUMMARY]?.agent;
    if (agent === undefined) throw new Error('Expected the agent.');
    await send(store, FRAILTY, [{ type: 'bindAgent', elementId: SUMMARY, binding: agent }]);
    expect(auditButton()).toHaveAccessibleName('Audit, 5 to fix first');
  });

  it.each([0, 1, 2, 3] as const)(
    'is in the top bar at level %i, after Decisions, with My step and Board after it',
    async (level) => {
      await renderApp({ url: urlAt(level) });

      expect(decisionsButton().nextElementSibling).toBe(auditButton());
      const links = within(banner()).getAllByRole('link');
      expect(links.map((link) => link.textContent)).toStrictEqual(['My step', 'Board']);
      // The links are in the bar's quiet second row, after every button of the first.
      expect(auditButton().compareDocumentPosition(links[0] as Node)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
    },
  );

  it('is there at level 4 too, counting the focus journey', async () => {
    const stage = frailty.elements[RECORD]?.stageId;
    await renderApp({ url: urlAt(4, { stage, element: RECORD }) });

    expect(breadcrumbCurrent()).toBe('Detail');
    expect(auditButton()).toHaveAccessibleName('Audit, 3 to fix first');
  });

  it('opens the panel in the side panel’s place with focus on its heading, and closes it', async () => {
    const { user } = await renderApp();
    const button = auditButton();
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).not.toHaveAttribute('aria-controls');

    await user.click(button);

    expect(button).toHaveAttribute('aria-expanded', 'true');
    const controlled = document.getElementById(button.getAttribute('aria-controls') ?? '');
    expect(controlled).toContainElement(panel());
    expect(details()).not.toBeInTheDocument();
    expect(
      within(panel()).getByRole('heading', { level: 2, name: `Audit: ${FRAILTY_NAME}` }),
    ).toHaveFocus();

    await user.click(button);

    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(queryPanel()).not.toBeInTheDocument();
    expect(details()).toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it('closes on Escape inside the panel, and focus goes back to the button', async () => {
    const { user } = await renderApp();
    await user.click(auditButton());
    await user.tab();
    expect(finding('The handoff "Hand over to home care"')).toHaveFocus();

    await user.keyboard('{Escape}');

    expect(queryPanel()).not.toBeInTheDocument();
    expect(details()).toBeInTheDocument();
    expect(auditButton()).toHaveFocus();
  });

  it('works from the keyboard alone: open, move to a finding, go to its step, close', async () => {
    const { user } = await renderApp();
    act(() => {
      auditButton().focus();
    });

    await user.keyboard('{Enter}');
    expect(within(panel()).getByRole('heading', { level: 2 })).toHaveFocus();
    await user.tab();
    const handover = finding('The handoff "Hand over to home care"');
    expect(handover).toHaveFocus();
    await user.keyboard('{Enter}');

    expect(window.location.search).toBe(
      urlAt(3, { stage: frailty.elements[HANDOVER]?.stageId, element: HANDOVER }),
    );
    expect(handover).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(auditButton()).toHaveFocus();
    await user.keyboard(' ');
    expect(panel()).toBeInTheDocument();
  });

  it('shares the side panel’s place with Decisions, Branches and Suggestions: one open at a time', async () => {
    const { user } = await renderApp();

    await user.click(decisionsButton());
    await user.click(auditButton());
    expect(screen.queryByRole('complementary', { name: 'Decisions' })).not.toBeInTheDocument();
    expect(decisionsButton()).toHaveAttribute('aria-expanded', 'false');
    expect(panel()).toBeInTheDocument();

    await user.click(decisionsButton());
    expect(queryPanel()).not.toBeInTheDocument();
    expect(auditButton()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('complementary', { name: 'Decisions' })).toBeInTheDocument();

    await user.click(auditButton());
    await user.click(branchesButton());
    expect(queryPanel()).not.toBeInTheDocument();
    expect(auditButton()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('complementary', { name: 'Branches' })).toBeInTheDocument();

    await user.click(auditButton());
    expect(screen.queryByRole('complementary', { name: 'Branches' })).not.toBeInTheDocument();
    expect(branchesButton()).toHaveAttribute('aria-expanded', 'false');
    expect(panel()).toBeInTheDocument();

    await user.click(suggestionsButton());
    expect(queryPanel()).not.toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Suggestions' })).toBeInTheDocument();

    await user.click(auditButton());
    expect(screen.queryByRole('complementary', { name: 'Suggestions' })).not.toBeInTheDocument();
    expect(suggestionsButton()).toHaveAttribute('aria-expanded', 'false');
    expect(panel()).toBeInTheDocument();
    // Only one panel holder stands in the side panel's place.
    expect(document.querySelectorAll('.jm-app__suggestions')).toHaveLength(1);
  });

  it('gives way to the Decisions panel the top bar’s main action opens', async () => {
    const { store, user } = await renderApp({ url: urlAt(1, { journey: MEDICINES }) });
    // A step the official version doesn't have, so the line offers Show changes.
    const beside = Object.values(medicines.elements)[0];
    if (beside === undefined) throw new Error('Expected a step in the medicines journey.');
    await send(store, MEDICINES, [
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
    await user.click(auditButton());

    // The official line offers the release as the top bar's one primary button (VISUAL-CONTRACT 5.3).
    expect(screen.getByRole('region', { name: 'Official version' })).toHaveTextContent(
      'not released yet',
    );
    await user.click(within(banner()).getByRole('button', { name: 'Propose release' }));

    expect(queryPanel()).not.toBeInTheDocument();
    expect(auditButton()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('complementary', { name: 'Decisions' })).toBeInTheDocument();
  });
});

// --- The panel (3.4) ------------------------------------------------------------------------------

describe('Shell: the Audit panel', () => {
  it('lists the focus journey’s findings by tier, from the draft and the app’s clock', async () => {
    const { user } = await renderApp();
    await user.click(auditButton());

    expect(tierNames()).toStrictEqual(['Ownership and hand-offs', 'Freshness']);
    // The stale source first, then the step; 150 and 120 days at the seed's clock, three more at
    // the app's.
    const [source, step, ...rest] = within(
      within(panel()).getByRole('region', { name: 'Freshness' }),
    ).getAllByRole('button');
    expect(rest).toStrictEqual([]);
    expect(source).toHaveTextContent(
      'The source "Local hospital discharge policy" on "Decide if they are ready to go home" ' +
        "hasn't been checked for 153 days. Check that it still holds, then mark it as checked. " +
        'Check the source still holds, then mark it as checked.',
    );
    expect(step).toHaveTextContent(
      '"Book transport to the clinic" hasn\'t been verified for 123 days. Ask its owner to ' +
        'confirm it still holds. Ask the owner to confirm the step still holds.',
    );
  });

  it('shows every tier in order, with each finding’s message and fix', async () => {
    const { user } = await renderApp({ state: everyTier });
    await user.click(auditButton());

    expect(auditButton()).toHaveAccessibleName('Audit, 6 to fix first');
    expect(tierNames()).toStrictEqual([
      'Agents and hard limits',
      'Ownership and hand-offs',
      'Freshness',
      'Tidiness',
    ]);
    expect(finding('The agent on "Draft the call summary"')).toHaveTextContent(
      /Name the role the agent escalates to\.$/,
    );
    expect(finding(`The hard limit "${UNATTACHED_LIMIT}"`)).toHaveTextContent(
      /Attach the hard limit to the stages or steps it governs\.$/,
    );
    expect(finding('"Decide how urgent it is" has no owner role')).toHaveTextContent(
      /Name the role responsible for this step\.$/,
    );
    expect(finding('"Visit the same day" is at risk')).toHaveTextContent(
      /Find out why, and open an investigation if it needs one\.$/,
    );
    expect(finding('The stage "Access care"')).toHaveTextContent(
      /Say what the stage should achieve\.$/,
    );
    expect(within(panel()).getAllByRole('button')).toHaveLength(10);
  });

  it('updates live as the draft changes, with the panel open', async () => {
    const { store, user } = await renderApp();
    await user.click(auditButton());
    expect(tierNames()).toStrictEqual(['Ownership and hand-offs', 'Freshness']);

    await send(store, FRAILTY, EVERY_TIER);

    expect(tierNames()).toStrictEqual([
      'Agents and hard limits',
      'Ownership and hand-offs',
      'Freshness',
      'Tidiness',
    ]);
    expect(within(panel()).getAllByRole('button')).toHaveLength(10);
    expect(auditButton()).toHaveAccessibleName('Audit, 6 to fix first');
  });

  it('says there is nothing to fix for a journey with no findings', async () => {
    const { user } = await renderApp({ url: urlAt(1, { journey: MEDICINES }) });
    await user.click(auditButton());

    expect(
      within(panel()).getByRole('heading', { level: 2, name: `Audit: ${medicines.journey.name}` }),
    ).toBeInTheDocument();
    expect(within(panel()).getByText('Nothing to fix.')).toBeInTheDocument();
    expect(within(panel()).queryByRole('button')).not.toBeInTheDocument();
  });

  it('goes to a step’s finding at level 3, selected, and stays open beside it', async () => {
    const { user } = await renderApp({ state: everyTier });
    await user.click(auditButton());
    const unowned = finding('"Decide how urgent it is" has no owner role');

    await user.click(unowned);

    expect(window.location.search).toBe(urlAt(3, { stage: ACCESS_CARE, element: URGENT }));
    expect(breadcrumbCurrent()).toBe('Decide how urgent it is');
    expect(isCurrent({ kind: 'element', elementId: URGENT })).toBe(true);
    expect(announced()).toBe('Element: Decide how urgent it is');
    expect(panel()).toBeInTheDocument();
    expect(unowned).toHaveFocus();
  });

  it('goes to a step’s finding from level 4 and level 0 as well', async () => {
    const stage = frailty.elements[RECORD]?.stageId;
    const { user } = await renderApp({ url: urlAt(4, { stage, element: RECORD }) });
    await user.click(auditButton());

    await user.click(finding('The handoff "Hand over to home care"'));

    expect(window.location.search).toBe(
      urlAt(3, { stage: frailty.elements[HANDOVER]?.stageId, element: HANDOVER }),
    );
    expect(isCurrent({ kind: 'element', elementId: HANDOVER })).toBe(true);
  });

  it('goes to a stage’s finding at level 2, the stage selected', async () => {
    const { user } = await renderApp({ state: everyTier, url: urlAt(3) });
    await user.click(auditButton());

    await user.click(finding('The stage "Access care"'));

    expect(window.location.search).toBe(urlAt(2, { stage: ACCESS_CARE }));
    expect(breadcrumbCurrent()).toBe('Access care');
    expect(isCurrent({ kind: 'stage', stageId: ACCESS_CARE })).toBe(true);
    expect(announced()).toBe('Stage: Access care');
    expect(panel()).toBeInTheDocument();
  });

  it('takes a hard limit’s finding to the journey panel’s Purpose section at level 1', async () => {
    const { user } = await renderApp({ state: everyTier, url: urlAt(3) });
    await user.click(auditButton());

    await user.click(finding(`The hard limit "${UNATTACHED_LIMIT}"`));

    expect(window.location.search).toBe(urlAt(1));
    expect(breadcrumbCurrent()).toBe(FRAILTY_NAME);
    // Nothing selected, so the side panel shows the journey, with its hard limits.
    expect(queryPanel()).not.toBeInTheDocument();
    expect(auditButton()).toHaveAttribute('aria-expanded', 'false');
    const side = details();
    expect(side).toBeInTheDocument();
    expect(
      within(side ?? document.body).getByRole('heading', {
        level: 2,
        name: `Journey: ${FRAILTY_NAME}`,
      }),
    ).toBeInTheDocument();
    const purpose = within(side ?? document.body).getByRole('region', { name: 'Purpose' });
    expect(within(purpose).getByText(UNATTACHED_LIMIT)).toBeInTheDocument();
    expect(within(purpose).getByRole('heading', { level: 3, name: 'Purpose' })).toHaveFocus();
    expect(document.querySelector('.jm-canvas [aria-current="true"]')).toBeNull();
  });
});

// --- Level 0 ---------------------------------------------------------------------------------------

describe('Shell: the Audit panel at level 0', () => {
  it('is there with nothing to count and asks for a journey when none is selected', async () => {
    const { user } = await renderApp({ url: urlAt(0) });
    expect(auditButton()).toHaveAccessibleName('Audit');

    await user.click(auditButton());

    expect(within(panel()).getByRole('heading', { level: 2, name: 'Audit' })).toHaveFocus();
    expect(within(panel()).getByText('Choose a journey to see what to fix.')).toBeInTheDocument();
  });

  it('opens on the selected journey, as the side panel shows it, and goes to its steps', async () => {
    const { user } = await renderApp();
    // Zooming out to level 0 selects the journey that was in focus.
    const crumbs = within(screen.getByRole('navigation', { name: 'Zoom levels' }));
    await user.click(crumbs.getAllByRole('button')[0] ?? document.body);
    expect(window.location.search).toBe(urlAt(0));
    expect(auditButton()).toHaveAccessibleName('Audit, 3 to fix first');

    await user.click(auditButton());
    expect(
      within(panel()).getByRole('heading', { level: 2, name: `Audit: ${FRAILTY_NAME}` }),
    ).toHaveFocus();

    await user.click(finding('The handoff "Hand over to home care"'));
    expect(window.location.search).toBe(
      urlAt(3, { stage: frailty.elements[HANDOVER]?.stageId, element: HANDOVER }),
    );
  });
});

// --- The journey panel's line (3.4) -----------------------------------------------------------------

describe('Shell: the journey panel’s Audit line', () => {
  it('opens the Audit panel in its place, with focus on its heading', async () => {
    const { user } = await renderApp();
    const side = details() ?? document.body;
    const line = within(side).getByRole('button', { name: 'Audit: 5 findings' });
    expect(within(side).queryByText(/doesn't lead to anything/)).not.toBeInTheDocument();

    await user.click(line);

    expect(details()).not.toBeInTheDocument();
    expect(auditButton()).toHaveAttribute('aria-expanded', 'true');
    expect(
      within(panel()).getByRole('heading', { level: 2, name: `Audit: ${FRAILTY_NAME}` }),
    ).toHaveFocus();
    expect(within(panel()).getAllByRole('button')).toHaveLength(5);

    // Escape closes it, and focus goes to the top bar's button, as the Decisions panel's does.
    await user.keyboard('{Escape}');
    expect(details()).toBeInTheDocument();
    expect(auditButton()).toHaveFocus();
  });

  it('counts what the panel lists, live, and says when there is nothing to fix', async () => {
    const { store } = await renderApp({ url: urlAt(1, { journey: MEDICINES }) });
    expect(
      within(details() ?? document.body).getByRole('button', { name: 'Audit: nothing to fix' }),
    ).toBeInTheDocument();

    // A stage with no intended outcome: one finding.
    const stageId = medicines.journey.stageIds[0] ?? '';
    await send(store, MEDICINES, [{ type: 'setIntendedOutcome', stageId, intendedOutcome: '' }]);

    expect(
      within(details() ?? document.body).getByRole('button', { name: 'Audit: 1 finding' }),
    ).toBeInTheDocument();
  });
});

// --- Read-only modes ---------------------------------------------------------------------------------

describe('Shell: the Audit button in the read-only modes', () => {
  it('closes a suggestion’s preview as it opens, as Decisions does, and audits the draft', async () => {
    const draft = draftSuggestion(workspace, FRAILTY);
    const { user } = await renderApp({
      view: { suggestions: { status: 'ready', rev: 1, pending: [draft] } },
    });
    await user.click(suggestionsButton());
    await user.click(
      within(screen.getByRole('complementary', { name: 'Suggestions' })).getByRole('button', {
        name: /Frailty pathway/,
      }),
    );
    await flush();
    expect(window.location.search).toBe(urlAt(1, { suggestion: draft.id }));
    expect(canvas()).toHaveAttribute('data-readonly', 'true');
    // The badge counts the draft, not the preview.
    expect(auditButton()).toHaveAccessibleName('Audit, 3 to fix first');

    await user.click(auditButton());

    expect(window.location.search).toBe(urlAt(1));
    expect(screen.queryByText(/^Previewing Claude/)).not.toBeInTheDocument();
    expect(canvas()).not.toHaveAttribute('data-readonly');
    expect(screen.queryByRole('complementary', { name: 'Suggestions' })).not.toBeInTheDocument();
    expect(within(panel()).getAllByRole('button')).toHaveLength(5);
  });

  it('takes a branch’s overlay, and side by side, off the grid as it opens', async () => {
    const { user } = await renderApp();
    await user.click(branchesButton());
    await user.click(
      within(screen.getByRole('complementary', { name: 'Branches' }))
        .getAllByRole('button')
        .find((button) => button.textContent.startsWith('GP')) ?? document.body,
    );
    await flush();
    expect(screen.getByText("Showing GP's branch over version 1.")).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Side by side' }));
    expect(window.location.search).toMatch(/&compare=side$/);

    await user.click(auditButton());

    expect(screen.queryByText(/^Showing GP/)).not.toBeInTheDocument();
    expect(window.location.search).toBe(urlAt(1));
    expect(canvas()).not.toHaveAttribute('data-readonly');
    expect(panel()).toBeInTheDocument();
  });

  it('takes a compare off the grid as it opens, and gives way when one opens', async () => {
    const { store, user } = await renderApp({ url: urlAt(1, { journey: MEDICINES }) });
    const beside = Object.values(medicines.elements)[0];
    if (beside === undefined) throw new Error('Expected a step in the medicines journey.');
    await send(store, MEDICINES, [
      addElementCommand({
        id: kitId(71),
        stageId: beside.stageId,
        laneId: beside.laneId,
        slot: 0,
        type: beside.type,
        title: 'Ring the pharmacy',
        now: NOW,
        actor: LOCAL_USER,
      }),
    ]);
    const line = () => screen.getByRole('region', { name: 'Official version' });
    await user.click(within(line()).getByRole('button', { name: 'Show changes' }));
    await flush();
    expect(screen.getByText('Comparing version 2 with the draft.')).toBeInTheDocument();
    expect(canvas()).toHaveAttribute('data-readonly', 'true');

    await user.click(auditButton());

    expect(screen.queryByText(/^Comparing/)).not.toBeInTheDocument();
    expect(window.location.search).toBe(urlAt(1, { journey: MEDICINES }));
    expect(canvas()).not.toHaveAttribute('data-readonly');
    expect(panel()).toBeInTheDocument();

    // Show changes again: the compare comes back with the Decisions panel, and the audit goes.
    await user.click(within(line()).getByRole('button', { name: 'Show changes' }));
    await flush();
    expect(screen.getByText('Comparing version 2 with the draft.')).toBeInTheDocument();
    expect(queryPanel()).not.toBeInTheDocument();
    expect(auditButton()).toHaveAttribute('aria-expanded', 'false');
  });
});
