import { applyToWorkspace, encodeUlid, LOCAL_USER, LOCAL_USER_ID } from '@journeymapper/model';
import type {
  Conflict,
  Decision,
  GapView,
  Id,
  Investigation,
  Proposal,
  WorkspaceState,
} from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { allGaps } from '../branches/modes.js';
import { branchByRole } from '../branches/test-kit.js';
import { formatDate } from '../format.js';
import { SEED_NOW, seedBranches, seedWorkspace } from '../test/seed-state.js';
import { DecisionsPanel } from './DecisionsPanel.js';
import type { DecisionsPanelProps, DecisionsTab } from './DecisionsPanel.js';
import type { ReleaseInput } from './ReleaseForm.js';
import type { ActionResult, FlowData } from './types.js';

// The Decisions panel (DECISION-CONTRACT 6.2) on the frailty demo: the tablist, the Waiting and
// Decided lists with their words and order, the release form, and what the Versions and
// Investigations tabs pass through.

const workspace = seedWorkspace(SEED_NOW);
const branches = seedBranches(SEED_NOW);
const FRAILTY = seedId('journey.frailty');
const MEDICINES = seedId('journey.medicines');
const FRAILTY_NAME = workspace.journeys[FRAILTY]?.draft.journey.name ?? '';
const MEDICINES_NAME = workspace.journeys[MEDICINES]?.draft.journey.name ?? '';
const nurse = branchByRole(branches, 'Community nurse');
const homeCare = branchByRole(branches, 'Home care worker');
const gp = branchByRole(branches, 'GP');

const NOW = '2026-10-20T12:00:00.000Z';
const MS_PER_DAY = 86_400_000;

/** The moment this many whole days before now. */
function ago(days: number): string {
  return new Date(Date.parse(NOW) - days * MS_PER_DAY).toISOString();
}

function panelId(n: number): Id {
  const random = new Uint8Array(10);
  random[8] = 0xe5;
  random[9] = n;
  return encodeUlid(5_000, random);
}

const NO_FLOW: FlowData = {
  proposals: [],
  decisions: [],
  investigations: [],
  narratives: [],
  gapLabels: [],
};

const conflict = (index: number): Conflict => ({
  commandIndex: index,
  kind: 'missing-target',
  message: `Line ${index + 1} needs a step that is gone.`,
});

/** A proposal on the frailty journey, open, from Claude, filed today: change what differs. */
function proposalOf(n: number, overrides: Partial<Proposal> = {}): Proposal {
  return {
    id: panelId(n),
    journeyId: FRAILTY,
    baseVersionId: panelId(90),
    title: `Proposal ${n}`,
    source: { kind: 'assistant' },
    commands: [],
    rationale: `Why proposal ${n}.`,
    evidenceIds: [],
    impact: {
      stagesTouched: [],
      elementsTouched: [],
      rolesTouched: [],
      agentsTouched: [],
      outcomesTouched: [],
      lintAfter: [],
      conflicts: [],
    },
    status: 'open',
    createdAt: NOW,
    ...overrides,
  };
}

function decisionOf(n: number, proposal: Proposal, overrides: Partial<Decision> = {}): Decision {
  return {
    id: panelId(n),
    proposalId: proposal.id,
    outcome: 'decline',
    rationale: `Why decision ${n}.`,
    decidedBy: [LOCAL_USER_ID],
    loop: 'single',
    decidedAt: NOW,
    ...overrides,
  };
}

function investigationOf(n: number, overrides: Partial<Investigation> = {}): Investigation {
  return {
    id: panelId(n),
    journeyId: FRAILTY,
    hypothesis: `Hypothesis ${n}`,
    ownerRole: 'Pharmacist',
    status: 'open',
    dueAt: '2026-11-03T00:00:00.000Z',
    openedAt: '2026-10-10T09:00:00.000Z',
    ...overrides,
  };
}

// Waiting: five open proposals, filed in a different order than the inbox shows them.
const three = proposalOf(1, {
  title: 'Add the pharmacy call',
  source: { kind: 'branches', branchIds: [nurse.id, homeCare.id, gp.id] },
  createdAt: ago(2),
});
const one = proposalOf(2, {
  title: 'Rename the check',
  source: { kind: 'branches', branchIds: [gp.id] },
  createdAt: ago(5),
});
const others = proposalOf(3, {
  title: 'Tidy the medicines list',
  journeyId: MEDICINES,
  source: { kind: 'person', userId: panelId(60) },
  createdAt: ago(10),
});
const mine = proposalOf(4, {
  title: 'Release the reviewed checklist',
  journeyId: MEDICINES,
  source: { kind: 'person', userId: LOCAL_USER_ID },
  createdAt: ago(1),
  impact: { ...proposalOf(0).impact, conflicts: [conflict(0), conflict(1)] },
});
const claude = proposalOf(5, {
  title: 'Add a safety check',
  createdAt: NOW,
  impact: { ...proposalOf(0).impact, conflicts: [conflict(0)] },
});
// Decided, so not waiting.
const merged = proposalOf(6, { title: 'Move the pharmacy call', status: 'decided' });
const declined = proposalOf(7, { title: 'Drop the weekly visit', status: 'decided' });

// "Tidy the medicines list" has an investigation open on it, which is why it is still open.
const investigation = investigationOf(31);
const investigate = decisionOf(21, others, {
  outcome: 'investigate',
  investigationId: investigation.id,
  loop: 'triple',
  decidedAt: ago(2),
  rationale: 'We need the numbers first.',
});
const merge = decisionOf(22, merged, {
  outcome: 'merge',
  versionId: panelId(81),
  loop: 'double',
  decidedAt: ago(1),
  rationale: 'The pharmacy call belongs in Return home.',
});
const declineEarly = decisionOf(23, declined, { decidedAt: ago(3), rationale: 'Too costly.' });
// Decided at the same moment as the one above, with the greater id: it comes first.
const declineLate = decisionOf(24, declined, {
  decidedAt: ago(3),
  loop: 'single',
  rationale: 'x'.repeat(130),
});

/** The frailty journey with its version 2, released by the merge. */
const withVersion2: WorkspaceState = (() => {
  const result = applyToWorkspace(
    workspace,
    null,
    [
      {
        type: 'releaseVersion',
        version: {
          id: panelId(81),
          journeyId: FRAILTY,
          number: 2,
          note: 'The pharmacy call moves.',
          releasedAt: ago(1),
          decisionId: merge.id,
        },
      },
    ],
    LOCAL_USER,
  );
  if (!result.ok) throw new Error(result.error.message);
  return result.state;
})();

const flow: FlowData = {
  ...NO_FLOW,
  proposals: [claude, mine, three, others, one, declined, merged],
  decisions: [declineEarly, investigate, merge, declineLate],
  investigations: [investigation],
};

interface Spies {
  onTabChange: ReturnType<typeof vi.fn<(tab: DecisionsTab) => void>>;
  onOpenProposal: ReturnType<typeof vi.fn<(id: Id) => void>>;
  onOpenDecision: ReturnType<typeof vi.fn<(id: Id) => void>>;
  onFileRelease: ReturnType<typeof vi.fn<(input: ReleaseInput) => Promise<ActionResult>>>;
  onCompare: ReturnType<typeof vi.fn<(fromVersionId: Id, to: Id) => void>>;
  onSetInvestigationStatus: ReturnType<
    typeof vi.fn<(id: Id, status: Investigation['status']) => Promise<ActionResult>>
  >;
  onSelectInvestigation: ReturnType<typeof vi.fn<(investigation: Investigation) => void>>;
  onClose: ReturnType<typeof vi.fn<() => void>>;
}

/** The panel, with its tab kept as the shell keeps it. */
function setup(props: Partial<DecisionsPanelProps> = {}) {
  const spies: Spies = {
    onTabChange: vi.fn<(tab: DecisionsTab) => void>(),
    onOpenProposal: vi.fn<(id: Id) => void>(),
    onOpenDecision: vi.fn<(id: Id) => void>(),
    onFileRelease: vi.fn<(input: ReleaseInput) => Promise<ActionResult>>(() =>
      Promise.resolve({ ok: true }),
    ),
    onCompare: vi.fn<(fromVersionId: Id, to: Id) => void>(),
    onSetInvestigationStatus: vi.fn<
      (id: Id, status: Investigation['status']) => Promise<ActionResult>
    >(() => Promise.resolve({ ok: true })),
    onSelectInvestigation: vi.fn<(investigation: Investigation) => void>(),
    onClose: vi.fn<() => void>(),
  };
  let tab: DecisionsTab = props.tab ?? 'waiting';
  let current = props;
  const panel = () => (
    <DecisionsPanel
      state={withVersion2}
      flow={flow}
      status="ready"
      branches={branches}
      focusJourneyId={FRAILTY}
      now={NOW}
      hasUnreleased={false}
      onOpenProposal={spies.onOpenProposal}
      onOpenDecision={spies.onOpenDecision}
      onFileRelease={spies.onFileRelease}
      onCompare={spies.onCompare}
      onSetInvestigationStatus={spies.onSetInvestigationStatus}
      onSelectInvestigation={spies.onSelectInvestigation}
      onClose={spies.onClose}
      {...current}
      tab={tab}
      onTabChange={(next) => {
        spies.onTabChange(next);
        tab = next;
        result.rerender(panel());
      }}
    />
  );
  const result = render(panel());
  return {
    ...result,
    spies,
    user: userEvent.setup(),
    /** Renders again with other props, as the shell does when something changes. */
    update: (next: Partial<DecisionsPanelProps>) => {
      current = { ...current, ...next };
      result.rerender(panel());
    },
  };
}

function tabs(): HTMLElement[] {
  return within(screen.getByRole('tablist')).getAllByRole('tab');
}

function tab(name: string): HTMLElement {
  return screen.getByRole('tab', { name });
}

function visiblePanel(): HTMLElement {
  return screen.getByRole('tabpanel');
}

/** The buttons of the visible tab's list, as their text. */
function listed(): string[] {
  return within(visiblePanel())
    .getAllByRole('listitem')
    .map((entry) => entry.textContent);
}

/** A promise the test settles by hand, to hold an action in flight. */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

let consoleError: MockInstance<typeof console.error>;
beforeEach(() => {
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  const errors = consoleError.mock.calls.map((call) => String(call[0]));
  vi.restoreAllMocks();
  expect(errors).toStrictEqual([]);
});

describe('DecisionsPanel: the panel and its tabs', () => {
  it('is a complementary region named Decisions, with its heading', () => {
    setup();
    const panel = screen.getByRole('complementary', { name: 'Decisions' });
    expect(within(panel).getByRole('heading', { level: 2 })).toHaveTextContent('Decisions');
  });

  it('has a named tablist with Waiting, Decided, Versions and Investigations, each controlling its tab panel', () => {
    setup();
    expect(screen.getByRole('tablist')).toHaveAccessibleName(
      'Decisions, versions and investigations',
    );
    expect(tabs().map((item) => item.textContent)).toStrictEqual([
      'Waiting',
      'Decided',
      'Versions',
      'Investigations',
    ]);
    expect(tab('Waiting')).toHaveAttribute('aria-selected', 'true');
    for (const name of ['Decided', 'Versions', 'Investigations']) {
      expect(tab(name)).toHaveAttribute('aria-selected', 'false');
    }
    // One tab stop: the selected tab.
    expect(tab('Waiting')).toHaveAttribute('tabindex', '0');
    expect(tab('Decided')).toHaveAttribute('tabindex', '-1');
    for (const item of tabs()) {
      const controlled = document.getElementById(item.getAttribute('aria-controls') ?? '');
      expect(controlled).toHaveAttribute('role', 'tabpanel');
      // Labelled by its tab (a hidden panel has no name to compute, so the reference is checked).
      expect(controlled).toHaveAttribute('aria-labelledby', item.id);
    }
    expect(visiblePanel()).toHaveAccessibleName('Waiting');
    expect(visiblePanel()).toHaveAttribute('tabindex', '0');
  });

  it('shows the tab it is given', () => {
    setup({ tab: 'versions' });
    expect(tab('Versions')).toHaveAttribute('aria-selected', 'true');
    expect(visiblePanel()).toHaveAccessibleName('Versions');
  });

  it('switches tabs with a click', async () => {
    const { spies, user } = setup();
    await user.click(tab('Decided'));
    expect(spies.onTabChange).toHaveBeenCalledWith('decided');
    expect(tab('Decided')).toHaveAttribute('aria-selected', 'true');
    expect(visiblePanel()).toHaveAccessibleName('Decided');

    await user.click(tab('Investigations'));
    expect(spies.onTabChange).toHaveBeenLastCalledWith('investigations');
    await user.click(tab('Versions'));
    expect(spies.onTabChange).toHaveBeenLastCalledWith('versions');
    await user.click(tab('Waiting'));
    expect(spies.onTabChange).toHaveBeenLastCalledWith('waiting');
  });

  it('moves between tabs with the arrow keys, Home and End, round the ends, focus following', () => {
    const { spies } = setup();
    act(() => {
      tab('Waiting').focus();
    });

    fireEvent.keyDown(tab('Waiting'), { key: 'ArrowRight' });
    expect(tab('Decided')).toHaveFocus();
    expect(tab('Decided')).toHaveAttribute('aria-selected', 'true');

    fireEvent.keyDown(tab('Decided'), { key: 'ArrowRight' });
    expect(tab('Versions')).toHaveFocus();
    fireEvent.keyDown(tab('Versions'), { key: 'ArrowRight' });
    expect(tab('Investigations')).toHaveFocus();
    // Round the end.
    fireEvent.keyDown(tab('Investigations'), { key: 'ArrowRight' });
    expect(tab('Waiting')).toHaveFocus();
    // And round the start.
    fireEvent.keyDown(tab('Waiting'), { key: 'ArrowLeft' });
    expect(tab('Investigations')).toHaveFocus();
    fireEvent.keyDown(tab('Investigations'), { key: 'ArrowLeft' });
    expect(tab('Versions')).toHaveFocus();

    fireEvent.keyDown(tab('Versions'), { key: 'Home' });
    expect(tab('Waiting')).toHaveFocus();
    fireEvent.keyDown(tab('Waiting'), { key: 'End' });
    expect(tab('Investigations')).toHaveFocus();

    expect(spies.onTabChange.mock.calls.map((call) => call[0])).toStrictEqual([
      'decided',
      'versions',
      'investigations',
      'waiting',
      'investigations',
      'versions',
      'waiting',
      'investigations',
    ]);
  });

  it('leaves other keys on a tab alone', () => {
    const { spies } = setup();
    fireEvent.keyDown(tab('Waiting'), { key: 'a' });
    fireEvent.keyDown(tab('Waiting'), { key: 'ArrowDown' });
    expect(spies.onTabChange).not.toHaveBeenCalled();
  });

  it('closes on Escape inside the panel, when it is given a way to close', () => {
    const { spies } = setup();
    fireEvent.keyDown(tab('Waiting'), { key: 'Escape' });
    expect(spies.onClose).toHaveBeenCalledTimes(1);
  });

  it('does nothing on Escape without a way to close', () => {
    setup({ onClose: undefined });
    expect(() => {
      fireEvent.keyDown(tab('Waiting'), { key: 'Escape' });
    }).not.toThrow();
  });

  it('keeps every tab’s panel in the page, the others hidden, so each tab still controls one', () => {
    setup({ tab: 'investigations' });
    for (const name of ['Waiting', 'Decided', 'Versions']) {
      const hidden = document.getElementById(tab(name).getAttribute('aria-controls') ?? '');
      expect(hidden).toHaveAttribute('hidden');
    }
    expect(screen.getAllByRole('tabpanel')).toHaveLength(1);
  });
});

describe('DecisionsPanel: the Waiting tab', () => {
  it('lists the open proposals of every journey, most branches first, then oldest first', () => {
    setup();
    const items = within(visiblePanel()).getAllByRole('button');
    expect(items.map((item) => item.querySelector('span')?.textContent)).toStrictEqual([
      // Three branches, then one branch although it is older, then no branches by age.
      'Add the pharmacy call',
      'Rename the check',
      'Tidy the medicines list',
      'Release the reviewed checklist',
      'Add a safety check',
    ]);
  });

  it('leaves out proposals that have been decided', () => {
    setup();
    expect(within(visiblePanel()).queryByText('Move the pharmacy call')).not.toBeInTheDocument();
    expect(within(visiblePanel()).queryByText('Drop the weekly visit')).not.toBeInTheDocument();
  });

  it('shows each proposal’s title, journey, source, age and flags in words', () => {
    setup();
    expect(listed()).toStrictEqual([
      `Add the pharmacy call ${FRAILTY_NAME} From 3 branches: Community nurse, Home care worker, GP 2 days ago`,
      `Rename the check ${FRAILTY_NAME} From 1 branch: GP 5 days ago`,
      `Tidy the medicines list ${MEDICINES_NAME} From a person 10 days ago Investigating`,
      `Release the reviewed checklist ${MEDICINES_NAME} From you yesterday 2 conflicts`,
      `Add a safety check ${FRAILTY_NAME} Drafted by Claude today 1 conflict`,
    ]);
  });

  it('says a branch it can’t see isn’t named, but still counts', () => {
    setup({ branches: [nurse, gp] });
    expect(listed()[0]).toBe(
      `Add the pharmacy call ${FRAILTY_NAME} From 3 branches: Community nurse, GP 2 days ago`,
    );
  });

  it('says Investigating only while the investigation isn’t closed', () => {
    const closed = { ...investigation, status: 'closed' as const };
    setup({ flow: { ...flow, investigations: [closed] } });
    expect(within(visiblePanel()).queryByText('Investigating')).not.toBeInTheDocument();
  });

  it('says both Investigating and the conflicts on a proposal that has both', () => {
    const both = proposalOf(8, {
      title: 'Both',
      impact: { ...proposalOf(0).impact, conflicts: [conflict(0), conflict(1), conflict(2)] },
    });
    const decision = decisionOf(25, both, {
      outcome: 'investigate',
      investigationId: investigation.id,
    });
    setup({ flow: { ...flow, proposals: [both], decisions: [decision] } });
    expect(listed()[0]).toBe(
      `Both ${FRAILTY_NAME} Drafted by Claude today Investigating 3 conflicts`,
    );
  });

  it('opens a proposal from its item', async () => {
    const { spies, user } = setup();
    await user.click(screen.getByRole('button', { name: /^Add the pharmacy call/ }));
    expect(spies.onOpenProposal).toHaveBeenCalledExactlyOnceWith(three.id);
    expect(spies.onOpenDecision).not.toHaveBeenCalled();
  });

  it('makes each item a plain button, so it never submits anything', () => {
    setup();
    for (const item of within(visiblePanel()).getAllByRole('button')) {
      expect(item.tagName).toBe('BUTTON');
      expect(item).toHaveAttribute('type', 'button');
    }
  });

  it('names a journey that is gone', () => {
    const journeys = Object.fromEntries(
      Object.entries(workspace.journeys).filter(([id]) => id !== FRAILTY),
    );
    setup({ state: { ...workspace, journeys }, flow: { ...NO_FLOW, proposals: [three] } });
    expect(listed()[0]).toContain('A journey that no longer exists');
  });

  it('has an empty state', () => {
    setup({ flow: NO_FLOW });
    expect(
      within(visiblePanel()).getByText(
        'No decisions waiting. When a gap is ready, ask Claude to turn it into a proposal.',
      ),
    ).toBeInTheDocument();
    expect(within(visiblePanel()).queryByRole('list')).not.toBeInTheDocument();
  });

  it('says when the decisions are loading, or can’t be loaded', () => {
    setup({ status: 'loading', flow: NO_FLOW });
    expect(within(visiblePanel()).getByText('Loading decisions…')).toBeInTheDocument();
    cleanup();
    setup({ status: 'error', flow: NO_FLOW });
    expect(
      within(visiblePanel()).getByText(
        "The decisions can't be loaded right now. They load again once the server answers.",
      ),
    ).toBeInTheDocument();
    cleanup();
    // A failed refetch keeps the list that is there.
    setup({ status: 'error' });
    expect(listed()).toHaveLength(5);
  });
});

describe('DecisionsPanel: the release form', () => {
  it('sits at the top of the Waiting tab when the focus journey has unreleased changes', () => {
    setup({ hasUnreleased: true });
    const form = within(visiblePanel()).getByRole('form', { name: 'Propose releasing the draft' });
    expect(form).toHaveTextContent(`The draft of ${FRAILTY_NAME} has changes not in version 2.`);
    // Before the list in the page.
    const list = within(visiblePanel()).getByRole('list');
    expect(form.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(form).getByRole('textbox', { name: 'Title' })).toHaveValue(
      'Release the draft changes',
    );
  });

  it('shows it above the empty state too', () => {
    setup({ hasUnreleased: true, flow: NO_FLOW });
    expect(within(visiblePanel()).getByRole('form')).toBeInTheDocument();
    expect(within(visiblePanel()).getByText(/^No decisions waiting/)).toBeInTheDocument();
  });

  it('is left out when the draft has nothing unreleased', () => {
    setup({ hasUnreleased: false });
    expect(
      screen.queryByRole('form', { name: 'Propose releasing the draft' }),
    ).not.toBeInTheDocument();
  });

  it('is left out when no journey is in focus, or the focus journey has no official version', () => {
    setup({ hasUnreleased: true, focusJourneyId: null });
    expect(
      screen.queryByRole('form', { name: 'Propose releasing the draft' }),
    ).not.toBeInTheDocument();
    cleanup();
    setup({ hasUnreleased: true, state: { ...workspace, versions: {} } });
    expect(
      screen.queryByRole('form', { name: 'Propose releasing the draft' }),
    ).not.toBeInTheDocument();
  });

  it('files a proposal for the focus journey, and the version it names is the focus journey’s', async () => {
    const { spies, user } = setup({ hasUnreleased: true });
    await user.type(
      within(visiblePanel()).getByRole('textbox', { name: 'Why' }),
      'The draft was reviewed.',
    );
    await user.click(within(visiblePanel()).getByRole('button', { name: 'File proposal' }));
    expect(spies.onFileRelease).toHaveBeenCalledExactlyOnceWith({
      journeyId: FRAILTY,
      title: 'Release the draft changes',
      rationale: 'The draft was reviewed.',
    });
  });

  it('names the focus journey and its official version', () => {
    setup({ hasUnreleased: true, focusJourneyId: MEDICINES });
    // The seed's past decision made version 2 the medicines journey's official version.
    expect(within(visiblePanel()).getByRole('form')).toHaveTextContent(
      `The draft of ${MEDICINES_NAME} has changes not in version 2.`,
    );
  });

  it('starts again when the focus journey changes, and keeps what was typed when it doesn’t', async () => {
    const { update, user } = setup({ hasUnreleased: true });
    await user.type(within(visiblePanel()).getByRole('textbox', { name: 'Why' }), 'Half a reason');
    // Another tab and back: the panel is still there, and so is the text.
    await user.click(tab('Decided'));
    await user.click(tab('Waiting'));
    expect(within(visiblePanel()).getByRole('textbox', { name: 'Why' })).toHaveValue(
      'Half a reason',
    );

    update({ focusJourneyId: MEDICINES });
    expect(within(visiblePanel()).getByRole('textbox', { name: 'Why' })).toHaveValue('');
  });
});

describe('DecisionsPanel: the Decided tab', () => {
  it('lists decisions newest first, a tie going to the greater id', () => {
    setup({ tab: 'decided' });
    const items = within(visiblePanel()).getAllByRole('button');
    expect(items.map((item) => item.querySelectorAll('span')[1]?.textContent)).toStrictEqual([
      'Move the pharmacy call',
      'Tidy the medicines list',
      'Drop the weekly visit',
      'Drop the weekly visit',
    ]);
    expect(listed().map((text) => text.slice(0, 15))).toStrictEqual([
      'Merged into ver',
      'Investigation o',
      'Declined Drop t',
      'Declined Drop t',
    ]);
    // The two at the same moment: the greater id (declineLate, with the long rationale) first.
    expect(listed()[2]).toContain('x'.repeat(120));
    expect(listed()[3]).toContain('Too costly.');
  });

  it('shows each decision’s outcome, title, date, loop and the start of its rationale', () => {
    setup({ tab: 'decided' });
    expect(listed()).toStrictEqual([
      `Merged into version 2 Move the pharmacy call ${formatDate(ago(1))} Double loop The pharmacy call belongs in Return home.`,
      `Investigation opened Tidy the medicines list ${formatDate(ago(2))} Triple loop We need the numbers first.`,
      `Declined Drop the weekly visit ${formatDate(ago(3))} Single loop ${'x'.repeat(120)}…`,
      `Declined Drop the weekly visit ${formatDate(ago(3))} Single loop Too costly.`,
    ]);
  });

  it('says just "Merged" for a merge whose version isn’t in the state', () => {
    setup({ tab: 'decided', state: workspace });
    expect(listed()[0]).toMatch(/^Merged Move the pharmacy call/);
  });

  it('says a proposal that can’t be found by name', () => {
    setup({ tab: 'decided', flow: { ...NO_FLOW, decisions: [declineEarly] } });
    expect(listed()[0]).toMatch(/^Declined A proposal that no longer exists/);
  });

  it('opens a decision from its item', async () => {
    const { spies, user } = setup({ tab: 'decided' });
    await user.click(screen.getByRole('button', { name: /^Merged into version 2/ }));
    expect(spies.onOpenDecision).toHaveBeenCalledExactlyOnceWith(merge.id);
    expect(spies.onOpenProposal).not.toHaveBeenCalled();
  });

  it('has an empty state', () => {
    setup({ tab: 'decided', flow: NO_FLOW });
    expect(within(visiblePanel()).getByText('No decisions yet.')).toBeInTheDocument();
    expect(within(visiblePanel()).queryByRole('button')).not.toBeInTheDocument();
  });

  it('says when the decisions are loading, or can’t be loaded', () => {
    setup({ tab: 'decided', status: 'loading', flow: NO_FLOW });
    expect(within(visiblePanel()).getByText('Loading decisions…')).toBeInTheDocument();
    cleanup();
    setup({ tab: 'decided', status: 'error', flow: NO_FLOW });
    expect(within(visiblePanel()).getByText(/can't be loaded right now/)).toBeInTheDocument();
    cleanup();
    setup({ tab: 'decided', status: 'error' });
    expect(listed()).toHaveLength(4);
  });
});

describe('DecisionsPanel: the Versions tab', () => {
  it('shows the focus journey’s versions, newest first', () => {
    setup({ tab: 'versions' });
    const items = within(visiblePanel()).getAllByRole('listitem');
    expect(items.map((entry) => entry.textContent.slice(0, 9))).toStrictEqual([
      'Version 2',
      'Version 1',
    ]);
    expect(
      within(visiblePanel()).getByRole('button', { name: 'Merged: Move the pharmacy call' }),
    ).toBeInTheDocument();
  });

  it('opens the decision behind a version, and compares through the callbacks it is given', async () => {
    const { spies, user } = setup({ tab: 'versions' });
    await user.click(
      within(visiblePanel()).getByRole('button', { name: 'Merged: Move the pharmacy call' }),
    );
    expect(spies.onOpenDecision).toHaveBeenCalledWith(merge.id);

    await user.click(within(visiblePanel()).getByRole('button', { name: 'Show changes' }));
    const v1 = Object.values(workspace.versions).find((version) => version.journeyId === FRAILTY);
    expect(spies.onCompare).toHaveBeenCalledExactlyOnceWith(v1?.id, panelId(81));
  });

  it('says to open a journey when none is in focus', () => {
    setup({ tab: 'versions', focusJourneyId: null });
    expect(
      within(visiblePanel()).getByText('Open a journey to see its versions.'),
    ).toBeInTheDocument();
  });

  it('says when the decisions are loading', () => {
    setup({ tab: 'versions', status: 'loading' });
    expect(within(visiblePanel()).getByText('Loading decisions…')).toBeInTheDocument();
  });

  it('still lists the versions when the decisions couldn’t be loaded', () => {
    setup({ tab: 'versions', status: 'error', flow: NO_FLOW });
    expect(within(visiblePanel()).getAllByRole('listitem')).toHaveLength(2);
    expect(within(visiblePanel()).getByRole('button', { name: 'Merged' })).toBeInTheDocument();
  });
});

describe('DecisionsPanel: the Investigations tab', () => {
  const closedOther = investigationOf(32, {
    journeyId: MEDICINES,
    hypothesis: 'Hypothesis 32',
    status: 'closed',
    elementId: undefined,
  });
  const soon = investigationOf(33, {
    hypothesis: 'Hypothesis 33',
    dueAt: '2026-10-25T00:00:00.000Z',
  });
  const crowd: FlowData = { ...flow, investigations: [closedOther, investigation, soon] };

  it('lists every investigation of every journey, open ones first', () => {
    setup({ tab: 'investigations', flow: crowd });
    expect(
      within(visiblePanel())
        .getAllByRole('listitem')
        .map((entry) => entry.querySelector('button')?.textContent),
    ).toStrictEqual(['Hypothesis 33', 'Hypothesis 31', 'Hypothesis 32']);
  });

  it('shows the words of each, with the time it is given', () => {
    setup({ tab: 'investigations', flow: crowd });
    const entries = within(visiblePanel()).getAllByRole('listitem');
    expect(entries[0]?.querySelector('p')?.textContent).toBe(
      'No step Owner: Pharmacist Due 25 Oct 2026 Open',
    );
    expect(entries[2]?.querySelector('p')?.textContent).toBe(
      'No step Owner: Pharmacist Due 3 Nov 2026 Closed',
    );
  });

  it('passes a status change to the callback it is given', async () => {
    const { spies, user } = setup({ tab: 'investigations', flow: crowd });
    const entry = within(visiblePanel())
      .getAllByRole('listitem')
      .find((item) => item.textContent.startsWith('Hypothesis 33'));
    await user.click(
      within(entry ?? document.body).getByRole('button', { name: 'Mark as reporting' }),
    );
    expect(spies.onSetInvestigationStatus).toHaveBeenCalledExactlyOnceWith(soon.id, 'reporting');
  });

  it('shows the server’s refusal under the investigation', async () => {
    const pending = deferred<ActionResult>();
    const { user } = setup({
      tab: 'investigations',
      flow: crowd,
      onSetInvestigationStatus: () => pending.promise,
    });
    await user.click(screen.getAllByRole('button', { name: 'Close' })[0] ?? document.body);
    await act(async () => {
      pending.resolve({ ok: false, message: 'Not now.' });
      await pending.promise;
    });
    expect(within(visiblePanel()).getByRole('alert')).toHaveTextContent('Not now.');
  });

  it('selects an investigation through the callback it is given', async () => {
    const { spies, user } = setup({ tab: 'investigations', flow: crowd });
    await user.click(screen.getByRole('button', { name: 'Hypothesis 33' }));
    expect(spies.onSelectInvestigation).toHaveBeenCalledExactlyOnceWith(soon);
  });

  it('names the stage of a gap that has no step, from the gaps it is given', () => {
    const views: GapView[] = allGaps(workspace, branches).flatMap((journey) => journey.views);
    const extra = views.find((view) => view.gap.kind === 'extra');
    if (extra === undefined) throw new Error('Expected the seed to have an extra step gap.');
    const onGap = investigationOf(34, { gapId: extra.gap.id, hypothesis: 'Hypothesis 34' });
    setup({ tab: 'investigations', flow: { ...flow, investigations: [onGap] }, gaps: views });
    expect(within(visiblePanel()).getByRole('listitem')).toHaveTextContent('A gap in Return home');
    cleanup();
    setup({ tab: 'investigations', flow: { ...flow, investigations: [onGap] } });
    expect(within(visiblePanel()).getByRole('listitem')).toHaveTextContent('No step');
  });

  it('has an empty state', () => {
    setup({ tab: 'investigations', flow: NO_FLOW });
    expect(within(visiblePanel()).getByText('No investigations yet.')).toBeInTheDocument();
  });

  it('says when the decisions are loading, or can’t be loaded', () => {
    setup({ tab: 'investigations', status: 'loading', flow: NO_FLOW });
    expect(within(visiblePanel()).getByText('Loading decisions…')).toBeInTheDocument();
    cleanup();
    setup({ tab: 'investigations', status: 'error', flow: NO_FLOW });
    expect(within(visiblePanel()).getByText(/can't be loaded right now/)).toBeInTheDocument();
    cleanup();
    setup({ tab: 'investigations', status: 'error', flow: crowd });
    expect(within(visiblePanel()).getAllByRole('listitem')).toHaveLength(3);
  });
});
