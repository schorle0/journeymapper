import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { seedId } from '@journeymapper/seed';
import { describe, expect, it, vi } from 'vitest';
import { LOCAL_USER } from '@journeymapper/model';
import type { LayoutEntity } from '@journeymapper/model';

import { addElementCommand } from '../editing/commands';
import { cellElements } from '../editing/navigation';
import { seedWorkspace } from '../test/seed-state';
import {
  idFactory,
  journeyOf,
  laneNamed,
  NOW,
  pendingSend,
  recordingSend,
  rejection,
  renderPanel,
  stageNamed,
} from './test-kit';

const state = seedWorkspace();
const journeyId = seedId('journey.frailty');
const { draft } = journeyOf(state, journeyId);

const access = stageNamed(draft, 'Access care');
const backstage = laneNamed(draft, 'Backstage');
const frontstage = laneNamed(draft, 'Frontstage');
const support = laneNamed(draft, 'Support');
const stayWell = stageNamed(draft, 'Stay well');

const cell = (stageId: string, laneId: string): LayoutEntity => ({ kind: 'cell', stageId, laneId });

describe('CellPanel: the frame', () => {
  it('says where the cell is and how many elements it holds', () => {
    renderPanel(state, journeyId, { selection: cell(stayWell.id, frontstage.id) });

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Cell');
    expect(screen.getByText('Frontstage, Stay well')).toBeInTheDocument();
    expect(cellElements(draft, stayWell.id, frontstage.id)).toHaveLength(1);
    expect(screen.getByText('1 element')).toBeInTheDocument();
  });

  it('counts several elements', () => {
    const caredFor = stageNamed(draft, 'Cared for');
    renderPanel(state, journeyId, { selection: cell(caredFor.id, frontstage.id) });

    expect(cellElements(draft, caredFor.id, frontstage.id)).toHaveLength(2);
    expect(screen.getByText('2 elements')).toBeInTheDocument();
  });

  it('says there are no elements in an empty cell', () => {
    expect(cellElements(draft, stayWell.id, support.id)).toHaveLength(0);
    renderPanel(state, journeyId, { selection: cell(stayWell.id, support.id) });

    expect(screen.getByText('Support, Stay well')).toBeInTheDocument();
    expect(screen.getByText('No elements')).toBeInTheDocument();
  });
});

describe('CellPanel: adding an element', () => {
  it('opens a form for a title and a type', async () => {
    const user = userEvent.setup();
    renderPanel(state, journeyId, { selection: cell(access.id, backstage.id) });

    await user.click(screen.getByRole('button', { name: 'Add element here' }));

    const form = screen.getByRole('form', { name: 'Add element here' });
    expect(within(form).getByLabelText('Title')).toHaveFocus();
    expect(within(form).getByLabelText('Title')).toBeRequired();
    expect(within(form).getByLabelText('Type')).toHaveValue('action');
  });

  it('lists Agent task as disabled, with the reason, because a new element has no binding', async () => {
    const user = userEvent.setup();
    renderPanel(state, journeyId, { selection: cell(access.id, backstage.id) });

    await user.click(screen.getByRole('button', { name: 'Add element here' }));

    expect(screen.getByRole('option', { name: 'Agent task' })).toBeDisabled();
    expect(screen.getByLabelText('Type')).toHaveAccessibleDescription(
      'An agent task needs an agent binding first.',
    );
  });

  it('adds the element at the end of the cell with the title trimmed, and selects it', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    const onSelect = vi.fn<(entity: LayoutEntity) => void>();
    const expectedId = idFactory()();
    renderPanel(state, journeyId, {
      selection: cell(access.id, backstage.id),
      send,
      onSelect,
      newId: idFactory(),
    });
    const slot = cellElements(draft, access.id, backstage.id).length;

    await user.click(screen.getByRole('button', { name: 'Add element here' }));
    await user.type(screen.getByLabelText('Title'), '  Check the notes  ');
    await user.selectOptions(screen.getByLabelText('Type'), 'Decision');
    await user.click(screen.getByRole('button', { name: 'Add element here' }));

    expect(calls).toStrictEqual([
      [
        addElementCommand({
          stageId: access.id,
          laneId: backstage.id,
          slot,
          title: 'Check the notes',
          type: 'decision',
          id: expectedId,
          now: NOW,
          actor: LOCAL_USER,
        }),
      ],
    ]);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({ kind: 'element', elementId: expectedId });
  });

  it('adds an action to an empty cell at slot 0', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    const expectedId = idFactory()();
    renderPanel(state, journeyId, {
      selection: cell(stayWell.id, support.id),
      send,
      newId: idFactory(),
    });

    await user.click(screen.getByRole('button', { name: 'Add element here' }));
    await user.type(screen.getByLabelText('Title'), 'Arrange a lift');
    await user.click(screen.getByRole('button', { name: 'Add element here' }));

    expect(calls).toStrictEqual([
      [
        addElementCommand({
          stageId: stayWell.id,
          laneId: support.id,
          slot: 0,
          title: 'Arrange a lift',
          type: 'action',
          id: expectedId,
          now: NOW,
          actor: LOCAL_USER,
        }),
      ],
    ]);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
  });

  it('says what is missing for a blank title and sends nothing', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    const onSelect = vi.fn<(entity: LayoutEntity) => void>();
    renderPanel(state, journeyId, {
      selection: cell(access.id, backstage.id),
      send,
      onSelect,
    });

    await user.click(screen.getByRole('button', { name: 'Add element here' }));
    await user.type(screen.getByLabelText('Title'), '  ');
    await user.click(screen.getByRole('button', { name: 'Add element here' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Give the element a title.');
    expect(calls).toStrictEqual([]);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('keeps the form, the title and the type when the send fails', async () => {
    const user = userEvent.setup();
    const { send } = recordingSend({ ok: false, message: 'The server says no.' });
    const onSelect = vi.fn<(entity: LayoutEntity) => void>();
    renderPanel(state, journeyId, {
      selection: cell(access.id, backstage.id),
      send,
      onSelect,
    });

    await user.click(screen.getByRole('button', { name: 'Add element here' }));
    await user.type(screen.getByLabelText('Title'), 'Check the notes');
    await user.selectOptions(screen.getByLabelText('Type'), 'System');
    await user.click(screen.getByRole('button', { name: 'Add element here' }));

    const form = screen.getByRole('form', { name: 'Add element here' });
    expect(within(form).getByRole('alert')).toHaveTextContent('The server says no.');
    expect(screen.getByLabelText('Title')).toHaveValue('Check the notes');
    expect(screen.getByLabelText('Type')).toHaveValue('system');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('disables the form buttons and says "Saving…" while the send is in flight', async () => {
    const user = userEvent.setup();
    const pending = pendingSend();
    renderPanel(state, journeyId, {
      selection: cell(access.id, backstage.id),
      send: pending.send,
    });

    await user.click(screen.getByRole('button', { name: 'Add element here' }));
    await user.type(screen.getByLabelText('Title'), 'Check the notes');
    await user.click(screen.getByRole('button', { name: 'Add element here' }));

    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await act(async () => {
      pending.release();
      await Promise.resolve();
    });
  });

  it('closes on Cancel and gives the focus back to the button', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    renderPanel(state, journeyId, { selection: cell(access.id, backstage.id), send });

    await user.click(screen.getByRole('button', { name: 'Add element here' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('form', { name: 'Add element here' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add element here' })).toHaveFocus();
    expect(calls).toStrictEqual([]);
  });
});
