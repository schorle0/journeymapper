import type { Branch, GapView, Id } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { formatDate } from '../format.js';
import { SEED_NOW, seedBranches, seedWorkspace } from '../test/seed-state.js';
import { BranchesPanel } from './BranchesPanel.js';
import type { BranchesPanelProps, BranchesTab } from './BranchesPanel.js';
import { allGaps } from './modes.js';
import { branchByRole, ownBranch } from './test-kit.js';
import {
  GAPS_EMPTY_TEXT,
  LOAD_FAILED_TEXT,
  LOADING_TEXT,
  SHARED_EMPTY_TEXT,
  YOURS_EMPTY_TEXT,
} from './words.js';

// The Branches panel (BRANCH-CONTRACT 6.3) on the frailty demo and its seed branches: the
// tablist, the two lists with their words and empty states, and the gaps grouped by stage with
// their kind, roles and threshold in words.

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
