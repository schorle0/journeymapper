import { encodeUlid } from '@journeymapper/model';
import type { Id, Investigation } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { gapsOf } from '../branches/index.js';
import type { ActionResult } from '../decisions/types.js';
import { seedBranches, seedWorkspace } from '../test/seed-state.js';
import type { PanelGaps } from './BranchesAndGaps.js';
import {
  elementEntity,
  elementTitled,
  journeyOf,
  laneEntity,
  laneNamed,
  renderPanel,
  stageEntity,
  stageNamed,
} from './test-kit.js';

// Level 3's `Investigations` in the side panel (DECISION-CONTRACT 6.5), on the frailty demo: the
// ones on the selected element, in the Decisions panel's words and with its status buttons.

const state = seedWorkspace();
const frailtyId = seedId('journey.frailty');
const { draft } = journeyOf(state, frailtyId);
const urgent = elementTitled(draft, 'Decide how urgent it is');
const ready = elementTitled(draft, 'Decide if they are ready to go home');
const transport = elementTitled(draft, 'Book transport to the clinic');

function investigationId(n: number): Id {
  const random = new Uint8Array(10);
  random[8] = 0xe5;
  random[9] = n;
  return encodeUlid(5_000, random);
}

/** An open investigation on this element, due after the panel's "now" (17 Oct 2026). */
function investigation(
  n: number,
  elementId: Id,
  overrides: Partial<Investigation> = {},
): Investigation {
  return {
    id: investigationId(n),
    journeyId: frailtyId,
    elementId,
    hypothesis: `Hypothesis ${n}`,
    ownerRole: 'Pharmacist',
    status: 'open',
    dueAt: '2026-11-03T00:00:00.000Z',
    openedAt: '2026-10-10T09:00:00.000Z',
    ...overrides,
  };
}

function section(): HTMLElement | null {
  return screen.queryByRole('region', { name: 'Investigations' });
}

function found(): HTMLElement {
  const region = section();
  if (region === null) throw new Error('Expected the Investigations section.');
  return region;
}

/** The hypotheses listed, in the order shown. */
function hypotheses(): string[] {
  return within(found())
    .getAllByRole('listitem')
    .map((item) => within(item).getAllByRole('button')[0]?.textContent ?? '');
}

function spies() {
  return {
    onSetInvestigationStatus: vi.fn<
      (id: Id, status: Investigation['status']) => Promise<ActionResult>
    >(() => Promise.resolve({ ok: true })),
    onSelectInvestigation: vi.fn<(investigation: Investigation) => void>(),
  };
}

describe('ElementPanel: Investigations', () => {
  it('lists the investigations on the element under a heading, in a section of its own', () => {
    renderPanel(state, frailtyId, {
      selection: elementEntity(urgent),
      investigations: [investigation(1, urgent.id)],
    });

    const region = found();
    expect(within(region).getByRole('heading', { level: 3 })).toHaveTextContent('Investigations');
    expect(region).toHaveAccessibleName('Investigations');
    expect(hypotheses()).toStrictEqual(['Hypothesis 1']);
  });

  it('says each one in the Decisions panel’s words, with the panel’s own time', () => {
    renderPanel(state, frailtyId, {
      selection: elementEntity(urgent),
      investigations: [
        investigation(1, urgent.id),
        investigation(2, urgent.id, { dueAt: '2026-10-10T00:00:00.000Z', status: 'reporting' }),
      ],
    });

    // The one that is due first is listed first: past its day and not closed, so overdue; then the
    // one due on 3 Nov 2026, still ahead at the panel's "now" of 17 Oct 2026.
    const items = within(found()).getAllByRole('listitem');
    expect(items[0]?.querySelector('p')?.textContent).toBe(
      `${urgent.title} Owner: Pharmacist Overdue 10 Oct 2026 Reporting`,
    );
    expect(items[1]?.querySelector('p')?.textContent).toBe(
      `${urgent.title} Owner: Pharmacist Due 3 Nov 2026 Open`,
    );
  });

  it('comes after Branches and gaps and before History', () => {
    const gaps: PanelGaps = {
      gaps: gapsOf(state, seedBranches(), frailtyId)?.views ?? [],
      onOpenBranch: vi.fn<PanelGaps['onOpenBranch']>(),
    };
    renderPanel(state, frailtyId, {
      selection: elementEntity(transport),
      gaps,
      investigations: [investigation(1, transport.id)],
    });

    const headings = screen
      .getAllByRole('heading', { level: 3 })
      .map((heading) => heading.textContent);
    expect(headings.indexOf('Branches and gaps')).toBeGreaterThan(-1);
    expect(headings.indexOf('Investigations')).toBe(headings.indexOf('Branches and gaps') + 1);
    expect(headings.indexOf('History')).toBe(headings.indexOf('Investigations') + 1);
  });

  it('shows only the investigations on the element that is selected', () => {
    const all = [
      investigation(1, urgent.id),
      investigation(2, ready.id),
      investigation(3, urgent.id),
      investigation(4, transport.id),
      // On a gap with no element, so on no element at all.
      investigation(5, urgent.id, { elementId: undefined, gapId: investigationId(90) }),
    ];
    const view = renderPanel(state, frailtyId, {
      selection: elementEntity(urgent),
      investigations: all,
    });
    expect(hypotheses()).toStrictEqual(['Hypothesis 1', 'Hypothesis 3']);

    view.update({ selection: elementEntity(ready) });
    expect(hypotheses()).toStrictEqual(['Hypothesis 2']);
    expect(within(found()).getByText(ready.title)).toBeInTheDocument();
  });

  it('is left out entirely when the element has none, with no heading and no empty note', () => {
    const view = renderPanel(state, frailtyId, {
      selection: elementEntity(urgent),
      investigations: [investigation(1, ready.id), investigation(2, transport.id)],
    });
    expect(section()).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Investigations' })).not.toBeInTheDocument();
    expect(screen.queryByText('No investigations yet.')).not.toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Details' })).toBeInTheDocument();

    view.update({ investigations: [] });
    expect(section()).toBeNull();
    expect(screen.queryByText('No investigations yet.')).not.toBeInTheDocument();

    view.update({ investigations: undefined });
    expect(section()).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Investigations' })).not.toBeInTheDocument();
  });

  it('is left out for a stage, a lane and the journey, whatever it is given', () => {
    const given = [investigation(1, urgent.id)];
    const view = renderPanel(state, frailtyId, {
      selection: stageEntity(stageNamed(draft, 'Access care')),
      investigations: given,
    });
    expect(section()).toBeNull();

    view.update({ selection: laneEntity(laneNamed(draft, 'Backstage')) });
    expect(section()).toBeNull();

    view.update({ selection: null });
    expect(section()).toBeNull();
    expect(screen.queryByText('Hypothesis 1')).not.toBeInTheDocument();
  });

  it('lists open and reporting ones first and closed ones last, as the list sorts', () => {
    renderPanel(state, frailtyId, {
      selection: elementEntity(urgent),
      investigations: [
        investigation(1, urgent.id, { status: 'closed', dueAt: '2026-10-20T00:00:00.000Z' }),
        investigation(2, urgent.id, { dueAt: '2026-12-01T00:00:00.000Z' }),
        investigation(3, urgent.id, { status: 'reporting', dueAt: '2026-11-01T00:00:00.000Z' }),
      ],
    });
    expect(hypotheses()).toStrictEqual(['Hypothesis 3', 'Hypothesis 2', 'Hypothesis 1']);
  });

  it('marks one as reporting, or closes it, through the callback, with its id', async () => {
    const user = userEvent.setup();
    const handlers = spies();
    renderPanel(state, frailtyId, {
      selection: elementEntity(urgent),
      investigations: [
        investigation(1, urgent.id),
        investigation(2, urgent.id, { status: 'reporting' }),
        investigation(3, urgent.id, { status: 'closed' }),
      ],
      ...handlers,
    });

    const items = within(found()).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    const item = (hypothesis: string) => {
      const match = items.find((entry) => within(entry).queryByText(hypothesis) !== null);
      if (match === undefined) throw new Error(`Expected an item for ${hypothesis}.`);
      return match;
    };
    expect(
      within(item('Hypothesis 1')).getByRole('button', { name: 'Mark as reporting' }),
    ).toBeEnabled();
    expect(
      within(item('Hypothesis 2')).queryByRole('button', { name: 'Mark as reporting' }),
    ).toBeNull();
    expect(within(item('Hypothesis 3')).queryByRole('button', { name: 'Close' })).toBeNull();

    await user.click(
      within(item('Hypothesis 1')).getByRole('button', { name: 'Mark as reporting' }),
    );
    expect(handlers.onSetInvestigationStatus.mock.calls).toStrictEqual([
      [investigationId(1), 'reporting'],
    ]);
    await user.click(within(item('Hypothesis 2')).getByRole('button', { name: 'Close' }));
    expect(handlers.onSetInvestigationStatus.mock.calls).toStrictEqual([
      [investigationId(1), 'reporting'],
      [investigationId(2), 'closed'],
    ]);
  });

  it('shows the server’s message as it is when a change fails', async () => {
    const user = userEvent.setup();
    const message = 'That investigation was closed elsewhere.';
    renderPanel(state, frailtyId, {
      selection: elementEntity(urgent),
      investigations: [investigation(1, urgent.id)],
      onSetInvestigationStatus: () => Promise.resolve({ ok: false, message }),
    });

    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(within(found()).getByRole('alert')).toHaveTextContent(message);
  });

  it('selects an investigation through its callback', async () => {
    const user = userEvent.setup();
    const handlers = spies();
    const chosen = investigation(1, urgent.id);
    renderPanel(state, frailtyId, {
      selection: elementEntity(urgent),
      investigations: [chosen],
      ...handlers,
    });

    await user.click(screen.getByRole('button', { name: 'Hypothesis 1' }));
    expect(handlers.onSelectInvestigation.mock.calls).toStrictEqual([[chosen]]);
    expect(handlers.onSetInvestigationStatus).not.toHaveBeenCalled();
  });

  it('follows the investigations it is given, a status change included', () => {
    const view = renderPanel(state, frailtyId, {
      selection: elementEntity(urgent),
      investigations: [investigation(1, urgent.id)],
    });
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();

    view.update({ investigations: [investigation(1, urgent.id, { status: 'closed' })] });
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    expect(within(found()).getByText('Closed')).toBeInTheDocument();

    view.update({ investigations: [] });
    expect(section()).toBeNull();
  });

  it('says a change can’t be made, rather than doing nothing, when it is given no way to', async () => {
    const user = userEvent.setup();
    renderPanel(state, frailtyId, {
      selection: elementEntity(urgent),
      investigations: [investigation(1, urgent.id)],
    });

    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(within(found()).getByRole('alert')).toHaveTextContent(
      'The status could not be changed. Try again.',
    );
    // Selecting does nothing, and breaks nothing.
    await user.click(screen.getByRole('button', { name: 'Hypothesis 1' }));
    expect(section()).not.toBeNull();
  });
});
