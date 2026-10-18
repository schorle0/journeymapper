import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { seedId } from '@journeymapper/seed';
import { describe, expect, it, vi } from 'vitest';
import type { LayoutEntity } from '@journeymapper/model';

import { addLaneCommand, moveLaneCommand } from '../editing/commands';
import { seedWorkspace } from '../test/seed-state';
import {
  idFactory,
  journeyOf,
  laneEntity,
  laneNamed,
  pendingSend,
  recordingSend,
  rejection,
  renderPanel,
} from './test-kit';

const state = seedWorkspace();
const journeyId = seedId('journey.frailty');
const { draft } = journeyOf(state, journeyId);
const laneIds = draft.journey.laneIds;

const backstage = laneNamed(draft, 'Backstage');
const first = laneNamed(draft, 'Person');
const last = laneNamed(draft, 'AI agents');

describe('LanePanel: the frame', () => {
  it('names the lane and shows its name and kind as text, not fields', () => {
    renderPanel(state, journeyId, { selection: laneEntity(backstage) });

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Lane: Backstage');
    expect(screen.getByText('Name').nextElementSibling).toHaveTextContent('Backstage');
    expect(screen.getByText('Kind').nextElementSibling).toHaveTextContent('Backstage');
    // Lanes have no rename command, so there is nothing to type in.
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('shows the kind in words for a lane whose name differs from its kind', () => {
    renderPanel(state, journeyId, { selection: laneEntity(last) });

    expect(screen.getByText('Kind').nextElementSibling).toHaveTextContent('Agent');
    expect(screen.getByText('Name').nextElementSibling).toHaveTextContent('AI agents');
  });

  it('asks to delete the lane without deleting anything itself', async () => {
    const user = userEvent.setup();
    const onRequestDelete = vi.fn<(entity: LayoutEntity) => void>();
    const { send, calls } = recordingSend();
    renderPanel(state, journeyId, { selection: laneEntity(backstage), onRequestDelete, send });

    await user.click(screen.getByRole('button', { name: 'Delete lane' }));

    expect(onRequestDelete).toHaveBeenCalledExactlyOnceWith(laneEntity(backstage));
    expect(calls).toStrictEqual([]);
  });
});

describe('LanePanel: moving', () => {
  it('moves the lane one place up or down', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    renderPanel(state, journeyId, { selection: laneEntity(backstage), send });
    const index = laneIds.indexOf(backstage.id);

    await user.click(screen.getByRole('button', { name: 'Move up' }));
    await user.click(screen.getByRole('button', { name: 'Move down' }));

    expect(calls).toStrictEqual([
      [moveLaneCommand(backstage.id, index - 1)],
      [moveLaneCommand(backstage.id, index + 1)],
    ]);
    for (const commands of calls) {
      expect(rejection(draft, commands)).toBeNull();
    }
  });

  it('cannot move up from the first lane', () => {
    renderPanel(state, journeyId, { selection: laneEntity(first) });

    expect(screen.getByRole('button', { name: 'Move up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move down' })).toBeEnabled();
  });

  it('cannot move down from the last lane', () => {
    renderPanel(state, journeyId, { selection: laneEntity(last) });

    expect(screen.getByRole('button', { name: 'Move down' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move up' })).toBeEnabled();
  });

  it('shows a failed move in an alert and says "Saving…" while it waits', async () => {
    const user = userEvent.setup();
    const pending = pendingSend();
    renderPanel(state, journeyId, { selection: laneEntity(backstage), send: pending.send });

    await user.click(screen.getByRole('button', { name: 'Move down' }));
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move up' })).toBeDisabled();

    await act(async () => {
      pending.release({ ok: false, message: 'That lane is not there.' });
      await Promise.resolve();
    });
    expect(screen.getByRole('alert')).toHaveTextContent('That lane is not there.');
    expect(screen.getByRole('button', { name: 'Move down' })).toBeEnabled();
  });
});

describe('LanePanel: adding a lane below', () => {
  it('offers every kind and a name', async () => {
    const user = userEvent.setup();
    renderPanel(state, journeyId, { selection: laneEntity(backstage) });

    await user.click(screen.getByRole('button', { name: 'Add lane below' }));

    const form = screen.getByRole('form', { name: 'Add lane below' });
    expect(within(form).getByLabelText('Lane name')).toHaveFocus();
    expect(
      within(within(form).getByLabelText('Kind'))
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toStrictEqual(['Person', 'Frontstage', 'Backstage', 'Support', 'Data', 'Agent']);
  });

  it('adds the lane just below, with its kind and the name trimmed, and selects it', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    const onSelect = vi.fn<(entity: LayoutEntity) => void>();
    const expectedId = idFactory()();
    renderPanel(state, journeyId, {
      selection: laneEntity(backstage),
      send,
      onSelect,
      newId: idFactory(),
    });
    const index = laneIds.indexOf(backstage.id);

    await user.click(screen.getByRole('button', { name: 'Add lane below' }));
    await user.type(screen.getByLabelText('Lane name'), '  Partners  ');
    await user.selectOptions(screen.getByLabelText('Kind'), 'Support');
    await user.click(screen.getByRole('button', { name: 'Add lane below' }));

    expect(calls).toStrictEqual([
      [addLaneCommand({ kind: 'support', name: 'Partners', index: index + 1, id: expectedId })],
    ]);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({ kind: 'lane', laneId: expectedId });
  });

  it('says what is missing for a blank name and sends nothing', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    renderPanel(state, journeyId, { selection: laneEntity(backstage), send });

    await user.click(screen.getByRole('button', { name: 'Add lane below' }));
    await user.click(screen.getByRole('button', { name: 'Add lane below' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Give the lane a name.');
    expect(calls).toStrictEqual([]);
  });

  it('keeps the form, the name and the kind when the send fails', async () => {
    const user = userEvent.setup();
    const { send } = recordingSend({ ok: false, message: 'The server says no.' });
    const onSelect = vi.fn<(entity: LayoutEntity) => void>();
    renderPanel(state, journeyId, { selection: laneEntity(backstage), send, onSelect });

    await user.click(screen.getByRole('button', { name: 'Add lane below' }));
    await user.type(screen.getByLabelText('Lane name'), 'Partners');
    await user.selectOptions(screen.getByLabelText('Kind'), 'Data');
    await user.click(screen.getByRole('button', { name: 'Add lane below' }));

    const form = screen.getByRole('form', { name: 'Add lane below' });
    expect(within(form).getByRole('alert')).toHaveTextContent('The server says no.');
    expect(screen.getByLabelText('Lane name')).toHaveValue('Partners');
    expect(screen.getByLabelText('Kind')).toHaveValue('data');
    expect(onSelect).not.toHaveBeenCalled();
  });
});
