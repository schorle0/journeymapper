import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { emptyRecords, emptySnapshot } from '@journeymapper/model';
import type { LayoutEntity, WorkspaceState } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { describe, expect, it, vi } from 'vitest';

import { addLaneCommand, addStageCommand } from '../editing/commands';
import { seedWorkspace } from '../test/seed-state';
import {
  idFactory,
  journeyOf,
  recordingSend,
  rejection,
  renderPanel,
  withCommands,
} from './test-kit';

const state = seedWorkspace();
const frailtyId = seedId('journey.frailty');
const medicinesId = seedId('journey.medicines');
const frailty = journeyOf(state, frailtyId);

// The three warnings the frailty demo carries on purpose.
const FRAILTY_WARNINGS = [
  '"Decide if they are ready to go home" is a decision backed only by anecdote. Add stronger evidence or test it.',
  '"Book transport to the clinic" hasn\'t been verified for 120 days. Ask its owner to confirm it still holds.',
  'The handoff "Hand over to home care" doesn\'t lead to anything. Link it to the element that receives it.',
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
    expect(screen.getByText('5 stages · 6 lanes · 27 elements')).toBeInTheDocument();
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

describe('JourneyPanel: checks', () => {
  it("lists the model's three warnings for the frailty journey", () => {
    renderPanel(state, frailtyId);

    const items = within(screen.getByRole('region', { name: 'Checks' })).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toStrictEqual(FRAILTY_WARNINGS);
    expect(screen.queryByText('No warnings.')).not.toBeInTheDocument();
  });

  it('says there are no warnings when the model finds none', () => {
    renderPanel(state, medicinesId);

    const section = screen.getByRole('region', { name: 'Checks' });
    expect(within(section).getByText('No warnings.')).toBeInTheDocument();
    expect(within(section).queryByRole('list')).not.toBeInTheDocument();
  });

  it('checks at the time it is given', () => {
    // A year later every element has gone unverified for long enough to be flagged.
    renderPanel(state, medicinesId, { now: '2027-10-17T12:00:00.000Z' });

    const items = within(screen.getByRole('region', { name: 'Checks' })).getAllByRole('listitem');
    expect(items.length).toBeGreaterThan(0);
    expect(items.some((item) => item.textContent.includes("hasn't been verified"))).toBe(true);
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
    expect(screen.getByText('No warnings.')).toBeInTheDocument();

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
