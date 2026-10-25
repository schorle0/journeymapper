import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { audit, emptyRecords, emptySnapshot } from '@journeymapper/model';
import type { Id, LayoutEntity, WorkspaceState } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { describe, expect, it, vi } from 'vitest';

import { JOURNEY_PURPOSE_ID, OpenAuditContext } from '../audit';
import { addLaneCommand, addStageCommand } from '../editing/commands';
import { seedWorkspace } from '../test/seed-state';
import { SidePanel } from './SidePanel';
import type { SidePanelProps } from './SidePanel';
import {
  idFactory,
  journeyOf,
  NOW,
  panelProps,
  recordingSend,
  rejection,
  renderPanel,
  withCommands,
} from './test-kit';

const state = seedWorkspace();
const frailtyId = seedId('journey.frailty');
const medicinesId = seedId('journey.medicines');
const frailty = journeyOf(state, frailtyId);

// The five warnings the frailty demo carries on purpose. The journey panel no longer lists them:
// the Audit panel does (CONTEXT-CONTRACT 3.4).
const FRAILTY_WARNINGS = [
  '"Decide if they are ready to go home" is a decision backed only by anecdote. Add stronger evidence or test it.',
  '"Book transport to the clinic" hasn\'t been verified for 120 days. Ask its owner to confirm it still holds.',
  'The handoff "Hand over to home care" doesn\'t lead to anything. Link it to the element that receives it.',
  'The source "Local hospital discharge policy" on "Decide if they are ready to go home" hasn\'t been checked for 150 days. Check that it still holds, then mark it as checked.',
  '"Visit the same day" is at risk.',
];

/** A workspace with one journey that has nothing in it yet. */
function emptyJourneyWorkspace(): { state: WorkspaceState; journeyId: string } {
  const journeyId = seedId('journey.empty');
  return {
    journeyId,
    state: {
      services: {},
      journeys: {
        [journeyId]: {
          draft: emptySnapshot({
            id: journeyId,
            serviceId: seedId('service'),
            name: 'A new journey',
            stageIds: [],
            laneIds: [],
            gapThreshold: 3,
          }),
          records: emptyRecords(),
        },
      },
      versions: {},
    },
  };
}

describe('JourneyPanel: the frame', () => {
  it('shows the journey with its counts when nothing is selected', () => {
    renderPanel(state, frailtyId, { selection: null });

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
      'Journey: Frailty pathway, end to end (demo)',
    );
    expect(screen.getByText('5 stages · 6 lanes · 28 elements')).toBeInTheDocument();
  });

  it('counts a single stage, lane and element in the singular', () => {
    const { state: empty, journeyId } = emptyJourneyWorkspace();
    const one = withCommands(empty, journeyId, [
      addStageCommand({ name: 'Only stage', index: 0, id: seedId('s') }),
      addLaneCommand({ kind: 'person', name: 'Only lane', index: 0, id: seedId('l') }),
      {
        type: 'addElement',
        element: {
          id: seedId('e'),
          stageId: seedId('s'),
          laneId: seedId('l'),
          slot: 0,
          type: 'action',
          title: 'Only element',
          freshness: {
            verifiedAt: '2026-10-17T12:00:00.000Z',
            verifiedBy: { kind: 'feed', source: 'test' },
          },
        },
      },
    ]);
    renderPanel(one, journeyId);

    expect(screen.getByText('1 stage · 1 lane · 1 element')).toBeInTheDocument();
  });

  it('shows the selected journey, not the focus journey, at level 0', () => {
    renderPanel(state, frailtyId, { selection: { kind: 'journey', journeyId: medicinesId } });

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
      'Journey: Medication reconciliation (demo)',
    );
    expect(screen.getByText('3 stages · 4 lanes · 9 elements')).toBeInTheDocument();
  });

  it('shows the journey of a selected segment', () => {
    renderPanel(state, null, {
      selection: {
        kind: 'segment',
        journeyId: medicinesId,
        stageId: seedId('whatever'),
      },
    });

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
      'Journey: Medication reconciliation (demo)',
    );
  });
});

describe('JourneyPanel: purpose', () => {
  it('shows identity, intent and operations, and the hard limits as a list', () => {
    renderPanel(state, frailtyId);
    const purpose = frailty.draft.purpose;
    expect(purpose).toBeDefined();

    const section = screen.getByRole('region', { name: 'Purpose' });
    expect(within(section).getByText('Identity').nextElementSibling).toHaveTextContent(
      purpose?.identity ?? '',
    );
    expect(within(section).getByText('Intent').nextElementSibling).toHaveTextContent(
      purpose?.intent ?? '',
    );
    expect(within(section).getByText('Operations').nextElementSibling).toHaveTextContent(
      purpose?.operations ?? '',
    );
    expect(within(section).getByText('Hard limits')).toBeInTheDocument();
    const limits = within(within(section).getByRole('list')).getAllByRole('listitem');
    expect(limits.map((item) => item.textContent)).toStrictEqual(
      purpose?.hardLimits.map((limit) => limit.text),
    );
    expect(limits).toHaveLength(3);
  });

  it('leaves the Purpose section out for a journey without one', () => {
    renderPanel(state, medicinesId);

    expect(screen.queryByRole('region', { name: 'Purpose' })).not.toBeInTheDocument();
  });
});

/** The panel inside the shell's opener for the Audit panel, as the shell renders it. */
function renderInShell(
  workspace: WorkspaceState,
  journeyId: Id | null,
  overrides: Partial<SidePanelProps> = {},
): { onOpenAudit: ReturnType<typeof vi.fn<() => void>> } {
  const onOpenAudit = vi.fn<() => void>();
  render(
    <OpenAuditContext value={onOpenAudit}>
      <SidePanel {...panelProps(workspace, journeyId, overrides)} />
    </OpenAuditContext>,
  );
  return { onOpenAudit };
}

/** The `Checks` section, which holds the one line. */
function checks(): HTMLElement {
  return screen.getByRole('region', { name: 'Checks' });
}

describe('JourneyPanel: checks, as one line that opens the Audit panel', () => {
  it('counts the frailty journey’s five findings in one button, and lists none of them', () => {
    renderInShell(state, frailtyId);

    const section = checks();
    expect(within(section).getByRole('button', { name: 'Audit: 5 findings' })).toBeInTheDocument();
    // The one line is all there is: no list, and none of the warnings it used to list.
    expect(within(section).queryByRole('list')).not.toBeInTheDocument();
    expect(within(section).queryAllByRole('button')).toHaveLength(1);
    for (const warning of FRAILTY_WARNINGS) {
      expect(screen.queryByText(warning)).not.toBeInTheDocument();
    }
    expect(screen.queryByText('No warnings.')).not.toBeInTheDocument();
  });

  it('opens the Audit panel when the line is pressed, by pointer or by keyboard', async () => {
    const user = userEvent.setup();
    const { onOpenAudit } = renderInShell(state, frailtyId);
    const line = within(checks()).getByRole('button', { name: 'Audit: 5 findings' });

    await user.click(line);
    expect(onOpenAudit).toHaveBeenCalledOnce();

    line.focus();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    expect(onOpenAudit).toHaveBeenCalledTimes(3);
  });

  it('says there is nothing to fix when the audit finds nothing', () => {
    renderInShell(state, medicinesId);

    expect(
      within(checks()).getByRole('button', { name: 'Audit: nothing to fix' }),
    ).toBeInTheDocument();
  });

  it('counts a single finding in the singular', () => {
    const { state: empty, journeyId } = emptyJourneyWorkspace();
    // A stage with no intended outcome is the one finding.
    const one = withCommands(empty, journeyId, [
      addStageCommand({ name: 'Only stage', index: 0, id: seedId('s') }),
    ]);
    renderInShell(one, journeyId);

    expect(within(checks()).getByRole('button', { name: 'Audit: 1 finding' })).toBeInTheDocument();
  });

  it('counts what the audit counts, at the time it is given', () => {
    // A year later every element has gone unverified for long enough to be flagged.
    const later = '2027-10-17T12:00:00.000Z';
    const medicines = journeyOf(state, medicinesId);
    const count = audit(medicines.draft, medicines.records, later).length;
    expect(count).toBeGreaterThan(1);
    expect(audit(medicines.draft, medicines.records, NOW)).toHaveLength(0);

    renderInShell(state, medicinesId, { now: later });

    expect(
      within(checks()).getByRole('button', { name: `Audit: ${count} findings` }),
    ).toBeInTheDocument();
  });

  it('counts the selected journey at level 0, as the panel shows it', () => {
    renderInShell(state, null, { selection: { kind: 'journey', journeyId: frailtyId } });

    expect(within(checks()).getByRole('button', { name: 'Audit: 5 findings' })).toBeInTheDocument();
  });

  it('is plain text, not a button, outside the shell, where there is no Audit panel to open', () => {
    renderPanel(state, frailtyId);

    const section = checks();
    expect(within(section).getByText('Audit: 5 findings')).toBeInTheDocument();
    expect(within(section).queryByRole('button')).not.toBeInTheDocument();
    expect(within(section).queryByRole('list')).not.toBeInTheDocument();
  });

  it('marks the Purpose section, where a hard limit’s finding leads', () => {
    renderInShell(state, frailtyId);

    const holder = document.getElementById(JOURNEY_PURPOSE_ID);
    expect(holder).toContainElement(screen.getByRole('region', { name: 'Purpose' }));
    expect(holder?.querySelector('h3')).toHaveTextContent('Purpose');
  });
});

describe('JourneyPanel: adding a stage or a lane at the end', () => {
  it('adds a stage at the end with the name trimmed, and selects it', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    const onSelect = vi.fn<(entity: LayoutEntity) => void>();
    const expectedId = idFactory()();
    renderPanel(state, frailtyId, { send, onSelect, newId: idFactory() });

    await user.click(screen.getByRole('button', { name: 'Add stage' }));
    expect(screen.queryByRole('button', { name: 'Add lane' })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Stage name'), '  Review  ');
    await user.click(screen.getByRole('button', { name: 'Add stage' }));

    expect(calls).toStrictEqual([[addStageCommand({ name: 'Review', index: 5, id: expectedId })]]);
    expect(rejection(frailty.draft, calls[0] ?? [])).toBeNull();
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({ kind: 'stage', stageId: expectedId });
  });

  it('adds a lane at the end with its kind, and selects it', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    const onSelect = vi.fn<(entity: LayoutEntity) => void>();
    const expectedId = idFactory()();
    renderPanel(state, frailtyId, { send, onSelect, newId: idFactory() });

    await user.click(screen.getByRole('button', { name: 'Add lane' }));
    expect(screen.queryByRole('button', { name: 'Add stage' })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Lane name'), 'Partners');
    await user.selectOptions(screen.getByLabelText('Kind'), 'Data');
    await user.click(screen.getByRole('button', { name: 'Add lane' }));

    expect(calls).toStrictEqual([
      [addLaneCommand({ kind: 'data', name: 'Partners', index: 6, id: expectedId })],
    ]);
    expect(rejection(frailty.draft, calls[0] ?? [])).toBeNull();
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({ kind: 'lane', laneId: expectedId });
  });

  it('starts an empty journey: the first stage and lane go in at 0', async () => {
    const user = userEvent.setup();
    const { state: empty, journeyId } = emptyJourneyWorkspace();
    const { send, calls } = recordingSend();
    const expectedId = idFactory()();
    renderPanel(empty, journeyId, { send, newId: idFactory() });
    expect(screen.getByText('0 stages · 0 lanes · 0 elements')).toBeInTheDocument();
    expect(screen.getByText('Audit: nothing to fix')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add stage' }));
    await user.type(screen.getByLabelText('Stage name'), 'First');
    await user.click(screen.getByRole('button', { name: 'Add stage' }));

    expect(calls).toStrictEqual([[addStageCommand({ name: 'First', index: 0, id: expectedId })]]);
    const { draft } = journeyOf(empty, journeyId);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
  });

  it('says what is missing for a blank name and sends nothing', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    renderPanel(state, frailtyId, { send });

    await user.click(screen.getByRole('button', { name: 'Add stage' }));
    await user.click(screen.getByRole('button', { name: 'Add stage' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Give the stage a name.');
    expect(calls).toStrictEqual([]);
  });

  it('keeps the form when the send fails', async () => {
    const user = userEvent.setup();
    const { send } = recordingSend({ ok: false, message: 'The server says no.' });
    renderPanel(state, frailtyId, { send });

    await user.click(screen.getByRole('button', { name: 'Add lane' }));
    await user.type(screen.getByLabelText('Lane name'), 'Partners');
    await user.click(screen.getByRole('button', { name: 'Add lane' }));

    const form = screen.getByRole('form', { name: 'Add lane' });
    expect(within(form).getByRole('alert')).toHaveTextContent('The server says no.');
    expect(screen.getByLabelText('Lane name')).toHaveValue('Partners');
  });
});
