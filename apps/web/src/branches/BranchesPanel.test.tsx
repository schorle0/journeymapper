import { LOCAL_USER } from '@journeymapper/model';
import type { Branch, GapLabel, GapView, Id, Proposal } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import type { ActionResult, InvestigationInput } from '../decisions/types.js';
import { formatDate } from '../format.js';
import { SEED_NOW, seedBranches, seedWorkspace } from '../test/seed-state.js';
import { BranchesPanel } from './BranchesPanel.js';
import type { BranchesPanelProps, BranchesTab } from './BranchesPanel.js';
import { allGaps } from './modes.js';
import type { JourneyGaps } from './modes.js';
import { branchByRole, branchKitId, ownBranch } from './test-kit.js';
import {
  GAPS_EMPTY_TEXT,
  IN_PROPOSAL_TEXT,
  LOAD_FAILED_TEXT,
  LOADING_TEXT,
  OPENED_INVESTIGATION_TEXT,
  READY_TEXT,
  SHARED_EMPTY_TEXT,
  YOURS_EMPTY_TEXT,
} from './words.js';

// The Branches panel (BRANCH-CONTRACT 6.3) on the frailty demo and its seed branches: the
// tablist, the two lists with their words and empty states, and the gaps grouped by stage with
// their kind, roles and threshold in words. From M4 the gaps also come grouped under their labels
// (D33), say when they are in a proposal and open an investigation (DECISION-CONTRACT 6.5).

const workspace = seedWorkspace(SEED_NOW);
const branches = seedBranches(SEED_NOW);
const FRAILTY = seedId('journey.frailty');
const JOURNEY_NAME = workspace.journeys[FRAILTY]?.draft.journey.name ?? '';
const gp = branchByRole(branches, 'GP');
const nurse = branchByRole(branches, 'Community nurse');
const pending = branches.find((branch) => branch.status === 'pending');
if (pending === undefined) throw new Error('Expected the seed’s pending account.');
const gaps = allGaps(workspace, branches);

/** A record without one key. */
function without<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([id]) => id !== key));
}

interface Spies {
  onTab: ReturnType<typeof vi.fn<(tab: BranchesTab) => void>>;
  onOpenBranch: ReturnType<typeof vi.fn<(id: Id) => void>>;
  onOpenGap: ReturnType<typeof vi.fn<(gap: GapView) => void>>;
  onClose: ReturnType<typeof vi.fn<() => void>>;
}

/** The panel, with its tab kept as the shell keeps it. */
function setup(props: Partial<BranchesPanelProps> = {}) {
  const spies: Spies = {
    onTab: vi.fn<(tab: BranchesTab) => void>(),
    onOpenBranch: vi.fn<(id: Id) => void>(),
    onOpenGap: vi.fn<(gap: GapView) => void>(),
    onClose: vi.fn<() => void>(),
  };
  let tab: BranchesTab = props.tab ?? 'branches';
  const panel = () => (
    <BranchesPanel
      state={workspace}
      status="ready"
      branches={branches}
      gaps={gaps}
      shownBranchId={null}
      {...props}
      tab={tab}
      onTab={(next) => {
        spies.onTab(next);
        tab = next;
        result.rerender(panel());
      }}
      onOpenBranch={spies.onOpenBranch}
      onOpenGap={spies.onOpenGap}
      onClose={spies.onClose}
    />
  );
  const result = render(panel());
  return { ...result, spies, user: userEvent.setup() };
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

/** The list under a heading of the Branches tab. */
function listUnder(heading: string): HTMLElement {
  const found = within(visiblePanel()).getByRole('heading', { name: heading });
  const list = found.parentElement?.querySelector('ul');
  if (list === null || list === undefined) throw new Error(`Expected a list under ${heading}.`);
  return list;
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

describe('BranchesPanel: the panel and its tabs', () => {
  it('is a complementary region named Branches, with its heading', () => {
    setup();
    const panel = screen.getByRole('complementary', { name: 'Branches' });
    expect(within(panel).getByRole('heading', { level: 2 })).toHaveTextContent('Branches');
  });

  it('has a named tablist with Branches and Gaps, each controlling its tab panel', () => {
    setup();
    expect(screen.getByRole('tablist')).toHaveAccessibleName('Branches and gaps');
    expect(tabs().map((item) => item.textContent)).toStrictEqual(['Branches', 'Gaps']);
    expect(tab('Branches')).toHaveAttribute('aria-selected', 'true');
    expect(tab('Gaps')).toHaveAttribute('aria-selected', 'false');
    // One tab stop: the selected tab.
    expect(tab('Branches')).toHaveAttribute('tabindex', '0');
    expect(tab('Gaps')).toHaveAttribute('tabindex', '-1');
    for (const item of tabs()) {
      const controlled = document.getElementById(item.getAttribute('aria-controls') ?? '');
      expect(controlled).toHaveAttribute('role', 'tabpanel');
      // Labelled by its tab (a hidden panel has no name to compute, so the reference is checked).
      expect(controlled).toHaveAttribute('aria-labelledby', item.id);
    }
    // Only the selected tab's panel shows.
    expect(visiblePanel()).toHaveAccessibleName('Branches');
    expect(visiblePanel()).toHaveAttribute('tabindex', '0');
  });

  it('switches tabs with a click', async () => {
    const { spies, user } = setup();
    await user.click(tab('Gaps'));
    expect(spies.onTab).toHaveBeenCalledWith('gaps');
    expect(tab('Gaps')).toHaveAttribute('aria-selected', 'true');
    expect(visiblePanel()).toHaveAccessibleName('Gaps');
  });

  it('moves between tabs with the arrow keys, Home and End, focus following', () => {
    const { spies } = setup();
    act(() => {
      tab('Branches').focus();
    });

    fireEvent.keyDown(tab('Branches'), { key: 'ArrowRight' });
    expect(tab('Gaps')).toHaveFocus();
    expect(tab('Gaps')).toHaveAttribute('aria-selected', 'true');

    fireEvent.keyDown(tab('Gaps'), { key: 'ArrowRight' });
    expect(tab('Branches')).toHaveFocus();

    fireEvent.keyDown(tab('Branches'), { key: 'ArrowLeft' });
    expect(tab('Gaps')).toHaveFocus();

    fireEvent.keyDown(tab('Gaps'), { key: 'Home' });
    expect(tab('Branches')).toHaveFocus();

    fireEvent.keyDown(tab('Branches'), { key: 'End' });
    expect(tab('Gaps')).toHaveFocus();
    expect(spies.onTab.mock.calls.map((call) => call[0])).toStrictEqual([
      'gaps',
      'branches',
      'gaps',
      'branches',
      'gaps',
    ]);
  });

  it('closes on Escape inside the panel', () => {
    const { spies } = setup();
    fireEvent.keyDown(tab('Branches'), { key: 'Escape' });
    expect(spies.onClose).toHaveBeenCalledTimes(1);
  });
});

describe('BranchesPanel: the Branches tab', () => {
  it('lists yours with their status in words, and others’ with role, date and changes', () => {
    const draft = ownBranch(workspace, FRAILTY, gp.commands.slice(0, 2));
    setup({ branches: [draft, ...branches] });

    const yours = within(listUnder('Yours')).getAllByRole('button');
    expect(yours.map((item) => item.textContent)).toStrictEqual([
      `Duty nurse Draft ${formatDate(draft.createdAt)} 2 changes ${JOURNEY_NAME}`,
      `Carer support worker Waiting for Claude ${formatDate(pending.createdAt)} No changes yet ${JOURNEY_NAME}`,
    ]);

    const shared = within(listUnder('Shared by others')).getAllByRole('button');
    expect(shared).toHaveLength(3);
    const gpItem = shared.find((item) => item.textContent.startsWith('GP'));
    expect(gpItem).toHaveTextContent(
      `GP ${formatDate(gp.createdAt)} ${gp.commands.length} changes ${JOURNEY_NAME}`,
    );
    // Others' branches don't say their status: they are all shared.
    expect(gpItem).not.toHaveTextContent('Shared');
  });

  it.each([
    ['pending', 'Waiting for Claude'],
    ['draft', 'Draft'],
    ['private', 'Private'],
    ['shared', 'Shared'],
    ['proposed', 'Proposed'],
    ['merged', 'Merged'],
    ['declined', 'Declined'],
  ] as const)('says a branch of yours that is %s is "%s"', (status, words) => {
    setup({ branches: [ownBranch(workspace, FRAILTY, [], { status })] });
    expect(within(listUnder('Yours')).getByRole('button')).toHaveTextContent(words);
  });

  it('says "1 change" for one', () => {
    setup({ branches: [ownBranch(workspace, FRAILTY, gp.commands.slice(0, 1))] });
    expect(within(listUnder('Yours')).getByRole('button')).toHaveTextContent('1 change ');
  });

  it('opens a branch’s overlay from its item, and marks the one on the grid', async () => {
    const { spies, user } = setup({ shownBranchId: nurse.id });
    const items = within(listUnder('Shared by others')).getAllByRole('button');
    const current = items.filter((item) => item.getAttribute('aria-current') === 'true');
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveTextContent(/^Community nurse/);

    await user.click(items.find((item) => item.textContent.startsWith('GP')) ?? document.body);
    expect(spies.onOpenBranch).toHaveBeenCalledWith(gp.id);
  });

  it('has an empty state for each list', () => {
    setup({ branches: [] });
    expect(within(visiblePanel()).getByText(YOURS_EMPTY_TEXT)).toBeInTheDocument();
    expect(within(visiblePanel()).getByText(SHARED_EMPTY_TEXT)).toBeInTheDocument();
    expect(within(visiblePanel()).queryByRole('button')).not.toBeInTheDocument();
  });

  it('says when the branches are loading, or can’t be loaded', () => {
    setup({ status: 'loading', branches: [] });
    expect(within(visiblePanel()).getByText(LOADING_TEXT)).toBeInTheDocument();
    cleanup();
    setup({ status: 'error', branches: [] });
    expect(within(visiblePanel()).getByText(LOAD_FAILED_TEXT)).toBeInTheDocument();
    cleanup();
    // A failed refetch keeps the list that is there.
    setup({ status: 'error', branches });
    expect(within(listUnder('Shared by others')).getAllByRole('button')).toHaveLength(3);
  });

  it('names a journey that is gone', () => {
    const journeys = without(workspace.journeys, FRAILTY);
    setup({ state: { ...workspace, journeys }, branches: [gp] });
    expect(within(listUnder('Shared by others')).getByRole('button')).toHaveTextContent(
      'A journey that no longer exists',
    );
  });
});

describe('BranchesPanel: the Gaps tab', () => {
  it('groups the seed’s seven gaps by stage, with their words', () => {
    setup({ tab: 'gaps' });
    const panel = visiblePanel();
    expect(within(panel).getByRole('heading', { level: 3 })).toHaveTextContent(JOURNEY_NAME);
    expect(
      within(panel)
        .getAllByRole('heading', { level: 4 })
        .map((heading) => heading.textContent),
    ).toStrictEqual(['Access care', 'Cared for', 'Return home']);

    const items = within(panel).getAllByRole('button');
    expect(items).toHaveLength(7);
    const text = items.map((item) => item.textContent);
    expect(text).toStrictEqual([
      // Access care
      'Book transport to the clinic Missing in 2 branches GP, Community nurse',
      // Cared for
      'Check medicines at home Moved in 2 branches Community nurse, Home care worker',
      'Visit at home each week Done differently in 1 branch Community nurse',
      'Reconcile the medicines list Done differently in 1 branch GP',
      // Return home: the extra step all three add reaches the threshold of 3.
      expect.stringMatching(
        /^.+ Extra step in 3 branches GP, Community nurse, Home care worker Ready for a proposal$/,
      ),
      'Hand over to home care Done differently in 1 branch Home care worker',
      'Fit equipment at home Done differently in 1 branch Home care worker',
    ]);
    expect(within(panel).getAllByText('Ready for a proposal')).toHaveLength(1);
  });

  it('opens a gap from its item', async () => {
    const { spies, user } = setup({ tab: 'gaps' });
    await user.click(screen.getByRole('button', { name: /^Book transport to the clinic/ }));
    expect(spies.onOpenGap).toHaveBeenCalledTimes(1);
    const view = spies.onOpenGap.mock.calls[0]?.[0];
    expect(view?.gap.kind).toBe('missing');
    expect(view?.title).toBe('Book transport to the clinic');
  });

  it('has an empty state, and says when the branches are loading', () => {
    setup({ tab: 'gaps', gaps: [] });
    expect(within(visiblePanel()).getByText(GAPS_EMPTY_TEXT)).toBeInTheDocument();
    cleanup();
    setup({ tab: 'gaps', gaps: [], status: 'loading' });
    expect(within(visiblePanel()).getByText(LOADING_TEXT)).toBeInTheDocument();
  });

  it('keeps the Branches tab’s list in the page, hidden, so its tab still controls it', () => {
    setup({ tab: 'gaps' });
    const hidden = document.getElementById(tab('Branches').getAttribute('aria-controls') ?? '');
    expect(hidden).toHaveAttribute('hidden');
  });
});

describe('BranchesPanel: words for every branch', () => {
  it('counts changes for a branch with many', () => {
    const many: Branch = { ...gp, commands: [...gp.commands, ...nurse.commands] };
    setup({ branches: [many] });
    expect(within(listUnder('Shared by others')).getByRole('button')).toHaveTextContent(
      `${many.commands.length} changes`,
    );
  });
});

// --- M4: labels, proposals and investigations on the gaps ---------------------------------------

const baseViews = gaps[0]?.views ?? [];

function viewTitled(title: string): GapView {
  const found = baseViews.find((view) => view.title === title);
  if (found === undefined) throw new Error(`Expected a gap on "${title}".`);
  return found;
}
const transport = viewTitled('Book transport to the clinic');
const medicines = viewTitled('Check medicines at home');
const visit = viewTitled('Visit at home each week');
/** The extra step all three branches add: ready for a proposal, and with no element of its own. */
const extra = baseViews.find((view) => view.gap.kind === 'extra');
if (extra === undefined) throw new Error('Expected the extra step.');

/** The gaps with every view passed through `update`. */
function changed(update: (view: GapView) => GapView): JourneyGaps[] {
  return gaps.map((journey) => ({ ...journey, views: journey.views.map(update) }));
}

/** The gaps with these fields on the views for these titles. */
function withFields(fields: Record<string, Partial<GapView>>): JourneyGaps[] {
  return changed((view) => ({ ...view, ...fields[view.title] }));
}

/** The list item of the gap with this title. */
function gapItem(title: string): HTMLElement {
  const button = screen.getByRole('button', { name: new RegExp(`^${title}`) });
  const item = button.closest('li');
  if (item === null) throw new Error(`Expected "${title}" to be in a list item.`);
  return item;
}

/** The headings of the Gaps tab's groups, in order. */
function groupHeadings(): string[] {
  return within(visiblePanel())
    .getAllByRole('heading', { level: 4 })
    .map((heading) => heading.textContent);
}

describe('BranchesPanel: gaps under their labels', () => {
  const labelled = withFields({
    [extra.title]: { label: 'Going home' },
    [transport.title]: { label: 'Transport' },
    [medicines.title]: { label: 'Medicines' },
    [visit.title]: { label: 'Medicines' },
  });

  it('puts labelled gaps in a group for their label first, each saying its stage', () => {
    setup({ tab: 'gaps', gaps: labelled });
    const panel = visiblePanel();
    // The groups come in the order their first gap does in the list (the extra step, transport,
    // then medicines), not by name and not by stage; then the stages of the gaps with no label.
    expect(groupHeadings()).toStrictEqual([
      'Going home',
      'Transport',
      'Medicines',
      'Cared for',
      'Return home',
    ]);
    expect(within(panel).getAllByRole('heading', { level: 3 })).toHaveLength(1);

    const group = (heading: string) => {
      const found = within(panel).getByRole('heading', { name: heading }).parentElement;
      if (found === null) throw new Error(`Expected a group for ${heading}.`);
      return within(found)
        .getAllByRole('button')
        .map((button) => button.textContent);
    };
    expect(group('Going home')).toStrictEqual([
      expect.stringMatching(
        /^.+ Stage: Return home Extra step in 3 branches GP, Community nurse, Home care worker Ready for a proposal$/,
      ),
    ]);
    expect(group('Transport')).toStrictEqual([
      'Book transport to the clinic Stage: Access care Missing in 2 branches GP, Community nurse',
    ]);
    expect(group('Medicines')).toStrictEqual([
      'Check medicines at home Stage: Cared for Moved in 2 branches Community nurse, Home care worker',
      'Visit at home each week Stage: Cared for Done differently in 1 branch Community nurse',
    ]);
    // The rest are grouped by stage as before, and don't repeat their stage.
    expect(group('Cared for')).toStrictEqual([
      'Reconcile the medicines list Done differently in 1 branch GP',
    ]);
    expect(group('Return home')).toStrictEqual([
      'Hand over to home care Done differently in 1 branch Home care worker',
      'Fit equipment at home Done differently in 1 branch Home care worker',
    ]);
    expect(within(panel).getAllByRole('button')).toHaveLength(7);
  });

  it('lists every gap once, and keeps the labelled groups above the stages in the page', () => {
    setup({ tab: 'gaps', gaps: labelled });
    const titles = within(visiblePanel())
      .getAllByRole('button')
      .map((button) => button.textContent.split(' Stage: ')[0] ?? '');
    expect(titles.slice(0, 4)).toStrictEqual([
      extra.title,
      transport.title,
      medicines.title,
      visit.title,
    ]);
    expect(new Set(titles).size).toBe(7);
  });

  it('is the stage list of before when nothing has a label, and never says "Stage:"', () => {
    setup({ tab: 'gaps', gaps: allGaps(workspace, branches, { labels: [], proposals: [] }) });
    expect(groupHeadings()).toStrictEqual(['Access care', 'Cared for', 'Return home']);
    expect(visiblePanel()).not.toHaveTextContent('Stage:');
    expect(within(visiblePanel()).getAllByRole('button')).toHaveLength(7);
  });

  it('groups by the labels the shell gives to the model', () => {
    const label = (gap: GapView, text: string): GapLabel => ({
      gapId: gap.gap.id,
      journeyId: FRAILTY,
      label: text,
      author: LOCAL_USER,
      labelledAt: '2026-10-19T09:00:00.000Z',
    });
    setup({
      tab: 'gaps',
      gaps: allGaps(workspace, branches, {
        labels: [label(medicines, 'Medicines'), label(visit, 'Medicines')],
      }),
    });
    expect(groupHeadings()).toStrictEqual(['Medicines', 'Access care', 'Cared for', 'Return home']);
    expect(
      within(gapItem(medicines.title)).getByRole('button', { name: /Stage: Cared for/ }),
    ).toBeInTheDocument();
  });

  it('opens a gap from its item under a label, as under a stage', async () => {
    const { spies, user } = setup({ tab: 'gaps', gaps: labelled });
    await user.click(screen.getByRole('button', { name: /^Check medicines at home/ }));
    expect(spies.onOpenGap).toHaveBeenCalledTimes(1);
    expect(spies.onOpenGap.mock.calls[0]?.[0].gap.id).toBe(medicines.gap.id);
  });
});

describe('BranchesPanel: gaps that are in a proposal', () => {
  const first = branchKitId(60);
  const second = branchKitId(61);
  const inProposal = withFields({
    [extra.title]: { proposalIds: [first, second] },
    [transport.title]: { proposalIds: [second] },
  });

  it('says it as a button that opens the first proposal the gap is in', async () => {
    const onOpenProposal = vi.fn<(id: Id) => void>();
    const { user } = setup({ tab: 'gaps', gaps: inProposal, onOpenProposal });

    const buttons = within(visiblePanel()).getAllByRole('button', { name: IN_PROPOSAL_TEXT });
    expect(buttons).toHaveLength(2);
    await user.click(within(gapItem(extra.title)).getByRole('button', { name: IN_PROPOSAL_TEXT }));
    expect(onOpenProposal.mock.calls).toStrictEqual([[first]]);
    await user.click(
      within(gapItem(transport.title)).getByRole('button', { name: IN_PROPOSAL_TEXT }),
    );
    expect(onOpenProposal.mock.calls).toStrictEqual([[first], [second]]);
  });

  it('names its gap for a screen reader, and sits beside the gap’s button, not inside it', () => {
    setup({ tab: 'gaps', gaps: inProposal, onOpenProposal: vi.fn<(id: Id) => void>() });
    const button = within(gapItem(transport.title)).getByRole('button', {
      name: IN_PROPOSAL_TEXT,
    });
    expect(button).toHaveAccessibleDescription(transport.title);
    const gapButton = screen.getByRole('button', { name: /^Book transport to the clinic/ });
    expect(gapButton).not.toContainElement(button);
    expect(within(gapButton).queryByRole('button')).not.toBeInTheDocument();
  });

  it('is plain text, not a button, when the panel can’t open a proposal', () => {
    setup({ tab: 'gaps', gaps: inProposal });
    expect(
      within(visiblePanel()).queryByRole('button', { name: IN_PROPOSAL_TEXT }),
    ).not.toBeInTheDocument();
    expect(within(visiblePanel()).getAllByText(IN_PROPOSAL_TEXT)).toHaveLength(2);
    expect(within(gapItem(extra.title)).getByText(IN_PROPOSAL_TEXT)).toBeInTheDocument();
    // The seven gaps are still seven buttons: nothing was added to press.
    expect(within(visiblePanel()).getAllByRole('button')).toHaveLength(7);
  });

  it('says nothing of proposals on a gap that is in none, even beside other buttons', () => {
    // With an investigation button on every gap, each has a row of actions where it could show.
    setup({
      tab: 'gaps',
      gaps: inProposal,
      onOpenProposal: vi.fn<(id: Id) => void>(),
      onOpenInvestigation: vi.fn<(input: InvestigationInput) => Promise<ActionResult>>(() =>
        Promise.resolve({ ok: true }),
      ),
    });
    expect(within(gapItem(medicines.title)).queryByText(IN_PROPOSAL_TEXT)).not.toBeInTheDocument();
    expect(
      within(gapItem(medicines.title)).queryByRole('button', { name: IN_PROPOSAL_TEXT }),
    ).not.toBeInTheDocument();
    expect(within(visiblePanel()).getAllByRole('button', { name: IN_PROPOSAL_TEXT })).toHaveLength(
      2,
    );
  });

  it('says a gap is ready for a proposal only when it is not in one', () => {
    setup({ tab: 'gaps', gaps });
    expect(within(gapItem(extra.title)).getByText(READY_TEXT)).toBeInTheDocument();
    cleanup();

    setup({ tab: 'gaps', gaps: inProposal });
    expect(within(visiblePanel()).queryByText(READY_TEXT)).not.toBeInTheDocument();
    expect(gapItem(extra.title)).not.toHaveTextContent(READY_TEXT);
    expect(within(gapItem(extra.title)).getByText(IN_PROPOSAL_TEXT)).toBeInTheDocument();
    // The gap's button reads as before, without the note.
    expect(
      screen.getByRole('button', { name: /^.+ Extra step in 3 branches/ }).textContent,
    ).toMatch(/GP, Community nurse, Home care worker$/);
  });

  it('shows the proposals the model found for the shell’s own extras', () => {
    const proposal: Proposal = {
      id: first,
      journeyId: FRAILTY,
      baseVersionId: gaps[0]?.version.id ?? first,
      title: 'Add the pharmacy call',
      source: { kind: 'branches', branchIds: [nurse.id] },
      commands: [],
      rationale: 'Three branches add it.',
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
      createdAt: '2026-10-18T10:00:00.000Z',
    };
    const onOpenProposal = vi.fn<(id: Id) => void>();
    setup({
      tab: 'gaps',
      gaps: allGaps(workspace, branches, { proposals: [proposal] }),
      onOpenProposal,
    });
    // The nurse's branch is behind four gaps, including the extra step.
    expect(within(visiblePanel()).getAllByRole('button', { name: IN_PROPOSAL_TEXT })).toHaveLength(
      4,
    );
    expect(gapItem(extra.title)).not.toHaveTextContent(READY_TEXT);
  });
});

describe('BranchesPanel: opening an investigation from a gap', () => {
  const GAP_DATE = '2026-11-03';

  function investigationSpy(result: ActionResult = { ok: true }) {
    return vi.fn<(input: InvestigationInput) => Promise<ActionResult>>(() =>
      Promise.resolve(result),
    );
  }

  /** A promise the test settles by hand, to hold the form in its busy state. */
  function deferred<T>() {
    let resolve: (value: T) => void = () => undefined;
    const promise = new Promise<T>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  }

  function investigateButton(title: string): HTMLElement {
    return within(gapItem(title)).getByRole('button', { name: 'Open an investigation' });
  }

  /** The hypothesis and the role typed into the form that is open, then sent. */
  async function fillAndSend(user: ReturnType<typeof userEvent.setup>): Promise<void> {
    await user.type(
      screen.getByRole('textbox', { name: 'Hypothesis' }),
      'A pharmacist call helps.',
    );
    await user.type(screen.getByRole('textbox', { name: 'Owner role' }), 'Pharmacist');
    await user.click(screen.getByRole('button', { name: 'Open investigation' }));
  }

  it('gives every gap the button when it can open one, and none when it can’t', () => {
    setup({ tab: 'gaps', onOpenInvestigation: investigationSpy() });
    expect(
      within(visiblePanel()).getAllByRole('button', { name: 'Open an investigation' }),
    ).toHaveLength(7);
    for (const view of baseViews) {
      expect(investigateButton(view.title)).toBeInTheDocument();
    }
    cleanup();

    setup({ tab: 'gaps' });
    expect(
      within(visiblePanel()).queryByRole('button', { name: 'Open an investigation' }),
    ).not.toBeInTheDocument();
    expect(within(visiblePanel()).getAllByRole('button')).toHaveLength(7);
  });

  it('keeps each button apart for a screen reader by the gap it is on', () => {
    setup({ tab: 'gaps', onOpenInvestigation: investigationSpy() });
    expect(investigateButton(transport.title)).toHaveAccessibleDescription(transport.title);
    expect(investigateButton(medicines.title)).toHaveAccessibleDescription(medicines.title);
    // Beside the gap’s button, not inside it.
    expect(
      within(screen.getByRole('button', { name: /^Book transport to the clinic/ })).queryByRole(
        'button',
      ),
    ).not.toBeInTheDocument();
  });

  it('opens the form below that gap, naming the gap, with the cursor in it', async () => {
    const { user } = setup({ tab: 'gaps', onOpenInvestigation: investigationSpy() });
    expect(screen.queryByRole('form')).not.toBeInTheDocument();

    await user.click(investigateButton(transport.title));

    const form = within(gapItem(transport.title)).getByRole('form', {
      name: 'Open an investigation',
    });
    expect(
      within(form).getByText('About: Book transport to the clinic, Access care'),
    ).toBeInTheDocument();
    expect(within(form).getByRole('textbox', { name: 'Hypothesis' })).toHaveFocus();
    expect(screen.getAllByRole('form')).toHaveLength(1);
    // Below the gap's own button and its actions, in the same item: then the live region.
    expect(
      Array.from(gapItem(transport.title).children).map((child) => child.className),
    ).toStrictEqual(['jm-gap-item', 'jm-gap__actions', 'jm-investigation-form', 'jm-gap__status']);
  });

  it('sends the journey, the gap and its element with what was typed', async () => {
    const onOpenInvestigation = investigationSpy();
    const { user } = setup({ tab: 'gaps', onOpenInvestigation });
    await user.click(investigateButton(transport.title));
    fireEvent.change(screen.getByLabelText('Due date'), { target: { value: GAP_DATE } });
    await fillAndSend(user);

    expect(onOpenInvestigation.mock.calls).toStrictEqual([
      [
        {
          journeyId: FRAILTY,
          gapId: transport.gap.id,
          elementId: transport.gap.elementId,
          hypothesis: 'A pharmacist call helps.',
          ownerRole: 'Pharmacist',
          dueAt: '2026-11-03T00:00:00.000Z',
        },
      ],
    ]);
    expect(transport.gap.elementId).toBeDefined();
  });

  it('sends no element for a gap that has none, such as the extra step', async () => {
    const onOpenInvestigation = investigationSpy();
    const { user } = setup({ tab: 'gaps', onOpenInvestigation });
    await user.click(investigateButton(extra.title));
    await fillAndSend(user);

    expect(extra.gap.elementId).toBeUndefined();
    expect(onOpenInvestigation.mock.calls).toStrictEqual([
      [
        {
          journeyId: FRAILTY,
          gapId: extra.gap.id,
          hypothesis: 'A pharmacist call helps.',
          ownerRole: 'Pharmacist',
        },
      ],
    ]);
  });

  it('closes the form, says it opened and puts the focus back on its button', async () => {
    const { user } = setup({ tab: 'gaps', onOpenInvestigation: investigationSpy() });
    await user.click(investigateButton(transport.title));
    await fillAndSend(user);

    expect(screen.queryByRole('form')).not.toBeInTheDocument();
    const status = within(gapItem(transport.title)).getByRole('status');
    expect(status).toHaveTextContent(OPENED_INVESTIGATION_TEXT);
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(investigateButton(transport.title)).toHaveFocus();
    // The gap itself is still listed.
    expect(gapItem(transport.title)).toBeInTheDocument();
  });

  it('shows the server’s message as it is, and keeps the form and what was typed', async () => {
    const message = 'The gap is gone: its branches were merged.';
    const onOpenInvestigation = investigationSpy({ ok: false, message });
    const { user } = setup({ tab: 'gaps', onOpenInvestigation });
    await user.click(investigateButton(transport.title));
    await fillAndSend(user);

    expect(onOpenInvestigation).toHaveBeenCalledTimes(1);
    expect(within(gapItem(transport.title)).getByRole('alert')).toHaveTextContent(message);
    expect(screen.getByRole('form')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Hypothesis' })).toHaveValue(
      'A pharmacist call helps.',
    );
    // Nothing opened, so nothing says so.
    expect(screen.queryByText(OPENED_INVESTIGATION_TEXT)).not.toBeInTheDocument();
  });

  it('cancels without sending, and puts the focus back on the gap’s button', async () => {
    const onOpenInvestigation = investigationSpy();
    const { user } = setup({ tab: 'gaps', onOpenInvestigation });
    await user.click(investigateButton(medicines.title));
    await user.type(screen.getByRole('textbox', { name: 'Hypothesis' }), 'Half written');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('form')).not.toBeInTheDocument();
    expect(onOpenInvestigation).not.toHaveBeenCalled();
    expect(investigateButton(medicines.title)).toHaveFocus();
    expect(screen.queryByText(OPENED_INVESTIGATION_TEXT)).not.toBeInTheDocument();

    // Opening it again starts empty.
    await user.click(investigateButton(medicines.title));
    expect(screen.getByRole('textbox', { name: 'Hypothesis' })).toHaveValue('');
  });

  it('cancels on Escape, without closing the panel', async () => {
    const { spies, user } = setup({ tab: 'gaps', onOpenInvestigation: investigationSpy() });
    await user.click(investigateButton(transport.title));
    await user.keyboard('{Escape}');

    expect(screen.queryByRole('form')).not.toBeInTheDocument();
    expect(spies.onClose).not.toHaveBeenCalled();
    expect(investigateButton(transport.title)).toHaveFocus();

    // With no form open, Escape closes the panel as before.
    await user.keyboard('{Escape}');
    expect(spies.onClose).toHaveBeenCalledTimes(1);
  });

  it('has one form open at a time', async () => {
    const { user } = setup({ tab: 'gaps', onOpenInvestigation: investigationSpy() });
    await user.click(investigateButton(transport.title));
    await user.type(screen.getByRole('textbox', { name: 'Hypothesis' }), 'First');
    await user.click(investigateButton(medicines.title));

    expect(screen.getAllByRole('form')).toHaveLength(1);
    expect(within(gapItem(medicines.title)).getByRole('form')).toBeInTheDocument();
    expect(within(gapItem(transport.title)).queryByRole('form')).not.toBeInTheDocument();
    expect(screen.getByText('About: Check medicines at home, Cared for')).toBeInTheDocument();
    // The new form is where the cursor is, and is empty.
    expect(screen.getByRole('textbox', { name: 'Hypothesis' })).toHaveFocus();
    expect(screen.getByRole('textbox', { name: 'Hypothesis' })).toHaveValue('');
  });

  it('takes the message away when another form opens', async () => {
    const { user } = setup({ tab: 'gaps', onOpenInvestigation: investigationSpy() });
    await user.click(investigateButton(transport.title));
    await fillAndSend(user);
    expect(screen.getByText(OPENED_INVESTIGATION_TEXT)).toBeInTheDocument();

    await user.click(investigateButton(medicines.title));
    expect(screen.queryByText(OPENED_INVESTIGATION_TEXT)).not.toBeInTheDocument();
  });

  it('closes only its own form when a send ends after the person moved on', async () => {
    const pending = deferred<ActionResult>();
    const onOpenInvestigation = vi.fn<(input: InvestigationInput) => Promise<ActionResult>>(
      () => pending.promise,
    );
    const { user } = setup({ tab: 'gaps', onOpenInvestigation });
    await user.click(investigateButton(transport.title));
    await fillAndSend(user);
    expect(screen.getByRole('button', { name: 'Opening…' })).toBeDisabled();

    // Another gap's form opens while the first is still sending.
    await user.click(investigateButton(medicines.title));
    const second = within(gapItem(medicines.title)).getByRole('textbox', { name: 'Hypothesis' });
    expect(second).toHaveFocus();

    await act(async () => {
      pending.resolve({ ok: true });
      await pending.promise;
    });
    // The first one says it opened; the second stays open, and keeps the cursor.
    expect(
      within(gapItem(transport.title)).getByText(OPENED_INVESTIGATION_TEXT),
    ).toBeInTheDocument();
    expect(within(gapItem(medicines.title)).getByRole('form')).toBeInTheDocument();
    expect(second).toHaveFocus();
  });

  it('still opens a gap from its button, with the form open', async () => {
    const { spies, user } = setup({ tab: 'gaps', onOpenInvestigation: investigationSpy() });
    await user.click(investigateButton(transport.title));
    await user.click(screen.getByRole('button', { name: /^Book transport to the clinic/ }));
    expect(spies.onOpenGap).toHaveBeenCalledTimes(1);
  });

  it('opens an investigation from a gap that is in a proposal and under a label', async () => {
    const onOpenInvestigation = investigationSpy();
    const { user } = setup({
      tab: 'gaps',
      gaps: withFields({
        [transport.title]: { label: 'Transport', proposalIds: [branchKitId(60)] },
      }),
      onOpenProposal: vi.fn<(id: Id) => void>(),
      onOpenInvestigation,
    });
    const item = gapItem(transport.title);
    expect(
      within(item)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toStrictEqual([
      'Book transport to the clinic Stage: Access care Missing in 2 branches GP, Community nurse',
      'In a proposal',
      'Open an investigation',
    ]);
    await user.click(investigateButton(transport.title));
    await fillAndSend(user);
    expect(onOpenInvestigation).toHaveBeenCalledTimes(1);
  });
});
