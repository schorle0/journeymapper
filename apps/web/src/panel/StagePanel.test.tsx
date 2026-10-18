import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { seedId } from '@journeymapper/seed';
import { describe, expect, it, vi } from 'vitest';
import type { LayoutEntity } from '@journeymapper/model';

import { stageOutcomes } from '../details';
import {
  addStageCommand,
  moveStageCommand,
  renameStageCommand,
  setIntendedOutcomeCommand,
} from '../editing/commands';
import { seedWorkspace } from '../test/seed-state';
import {
  idFactory,
  journeyOf,
  pendingSend,
  recordingSend,
  rejection,
  renderPanel,
  stageEntity,
  stageNamed,
  withCommands,
} from './test-kit';

const state = seedWorkspace();
const journeyId = seedId('journey.frailty');
const { draft } = journeyOf(state, journeyId);
const stageIds = draft.journey.stageIds;

const access = stageNamed(draft, 'Access care');
const first = stageNamed(draft, 'Stay well');
const last = stageNamed(draft, 'Return home');

function saveButton(): HTMLElement {
  return screen.getByRole('button', { name: /^(Save changes|Saving…)$/ });
}

async function replaceText(user: ReturnType<typeof userEvent.setup>, label: string, text: string) {
  const field = screen.getByLabelText(label);
  await user.clear(field);
  if (text !== '') {
    await user.type(field, text);
  }
}

describe('StagePanel: the frame', () => {
  it('names the stage and shows its name and intended outcome', () => {
    renderPanel(state, journeyId, { selection: stageEntity(access) });

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Stage: Access care');
    expect(screen.getByLabelText('Name')).toHaveValue('Access care');
    expect(screen.getByLabelText('Name')).toBeRequired();
    expect(screen.getByLabelText('Intended outcome')).toHaveValue(access.intendedOutcome);
  });

  it("lists the stage's outcomes", () => {
    renderPanel(state, journeyId, { selection: stageEntity(access) });
    const outcomes = stageOutcomes(draft, access.id);
    expect(outcomes.length).toBeGreaterThan(0);

    const section = screen.getByRole('region', { name: 'Outcomes' });
    for (const outcome of outcomes) {
      expect(within(section).getByText(outcome.statement)).toBeInTheDocument();
    }
  });

  it('leaves out Outcomes for a stage that has none', () => {
    const bare = withCommands(
      state,
      journeyId,
      stageOutcomes(draft, access.id).map((outcome) => ({
        type: 'removeOutcome' as const,
        outcomeId: outcome.id,
      })),
    );
    renderPanel(bare, journeyId, { selection: stageEntity(access) });

    expect(screen.queryByRole('region', { name: 'Outcomes' })).not.toBeInTheDocument();
  });

  it('asks to delete the stage without deleting anything itself', async () => {
    const user = userEvent.setup();
    const onRequestDelete = vi.fn<(entity: LayoutEntity) => void>();
    const { send, calls } = recordingSend();
    renderPanel(state, journeyId, { selection: stageEntity(access), onRequestDelete, send });

    await user.click(screen.getByRole('button', { name: 'Delete stage' }));

    expect(onRequestDelete).toHaveBeenCalledExactlyOnceWith(stageEntity(access));
    expect(calls).toStrictEqual([]);
  });
});

describe('StagePanel: saving', () => {
  it('starts with Save changes and Reset disabled', () => {
    renderPanel(state, journeyId, { selection: stageEntity(access) });

    expect(saveButton()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reset' })).toBeDisabled();
  });

  it('renames the stage with the name trimmed', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    renderPanel(state, journeyId, { selection: stageEntity(access), send });

    await replaceText(user, 'Name', '  Get help  ');
    await user.click(saveButton());

    expect(calls).toStrictEqual([[renameStageCommand(access.id, 'Get help')]]);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
  });

  it('sets the intended outcome', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    renderPanel(state, journeyId, { selection: stageEntity(access), send });

    await replaceText(user, 'Intended outcome', 'A person is heard once.');
    await user.click(saveButton());

    expect(calls).toStrictEqual([
      [setIntendedOutcomeCommand(access.id, 'A person is heard once.')],
    ]);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
  });

  it('clears the intended outcome when its text is emptied', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    renderPanel(state, journeyId, { selection: stageEntity(access), send });

    await replaceText(user, 'Intended outcome', '');
    await user.click(saveButton());

    expect(calls).toStrictEqual([[setIntendedOutcomeCommand(access.id, '')]]);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
  });

  it('sends both commands in one call when both fields changed', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    renderPanel(state, journeyId, { selection: stageEntity(access), send });

    await replaceText(user, 'Name', 'Get help');
    await replaceText(user, 'Intended outcome', 'A person is heard once.');
    await user.click(saveButton());

    expect(calls).toStrictEqual([
      [
        renameStageCommand(access.id, 'Get help'),
        setIntendedOutcomeCommand(access.id, 'A person is heard once.'),
      ],
    ]);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
  });

  it('keeps Save changes disabled when the edit only adds spaces', async () => {
    const user = userEvent.setup();
    renderPanel(state, journeyId, { selection: stageEntity(access) });

    await user.type(screen.getByLabelText('Name'), '  ');

    expect(saveButton()).toBeDisabled();
  });

  it('says what is missing for a blank name and sends nothing', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    renderPanel(state, journeyId, { selection: stageEntity(access), send });

    await replaceText(user, 'Name', '   ');
    await user.click(saveButton());

    expect(screen.getByRole('alert')).toHaveTextContent('Give the stage a name.');
    expect(screen.getByLabelText('Name')).toHaveAttribute('aria-invalid', 'true');
    expect(calls).toStrictEqual([]);
  });

  it('shows the server message in an alert inside the form and keeps what was typed', async () => {
    const user = userEvent.setup();
    const { send } = recordingSend({ ok: false, message: 'The server says no.' });
    renderPanel(state, journeyId, { selection: stageEntity(access), send });

    await replaceText(user, 'Name', 'Get help');
    await user.click(saveButton());

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('The server says no.');
    expect(screen.getByRole('form', { name: 'Edit stage' })).toContainElement(alert);
    expect(screen.getByLabelText('Name')).toHaveValue('Get help');
  });

  it('disables the form buttons and says "Saving…" while the send is in flight', async () => {
    const user = userEvent.setup();
    const pending = pendingSend();
    renderPanel(state, journeyId, { selection: stageEntity(access), send: pending.send });

    await replaceText(user, 'Name', 'Get help');
    await user.click(saveButton());

    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reset' })).toBeDisabled();
    await act(async () => {
      pending.release();
      await Promise.resolve();
    });
    expect(screen.queryByRole('button', { name: 'Saving…' })).not.toBeInTheDocument();
  });

  it('puts the saved values back with Reset', async () => {
    const user = userEvent.setup();
    renderPanel(state, journeyId, { selection: stageEntity(access) });

    await replaceText(user, 'Name', 'Something else');
    await user.click(screen.getByRole('button', { name: 'Reset' }));

    expect(screen.getByLabelText('Name')).toHaveValue('Access care');
    expect(saveButton()).toBeDisabled();
  });

  it('follows an outside change when clean, and keeps unsaved edits when not', async () => {
    const user = userEvent.setup();
    const renamed = withCommands(state, journeyId, [renameStageCommand(access.id, 'Reach help')]);
    const view = renderPanel(state, journeyId, { selection: stageEntity(access) });

    view.update({ state: renamed });
    expect(screen.getByLabelText('Name')).toHaveValue('Reach help');

    await replaceText(user, 'Intended outcome', 'Mine.');
    view.update({
      state: withCommands(renamed, journeyId, [renameStageCommand(access.id, 'Get help')]),
    });
    expect(screen.getByLabelText('Intended outcome')).toHaveValue('Mine.');
    expect(screen.getByLabelText('Name')).toHaveValue('Get help');
  });

  it('starts a new draft when another stage is selected', async () => {
    const user = userEvent.setup();
    const view = renderPanel(state, journeyId, { selection: stageEntity(access) });

    await replaceText(user, 'Name', 'Unsaved');
    view.update({ selection: stageEntity(first) });

    expect(screen.getByLabelText('Name')).toHaveValue('Stay well');
  });
});

describe('StagePanel: moving', () => {
  it('moves the stage one place left or right', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    renderPanel(state, journeyId, { selection: stageEntity(access), send });
    const index = stageIds.indexOf(access.id);

    await user.click(screen.getByRole('button', { name: 'Move left' }));
    await user.click(screen.getByRole('button', { name: 'Move right' }));

    expect(calls).toStrictEqual([
      [moveStageCommand(access.id, index - 1)],
      [moveStageCommand(access.id, index + 1)],
    ]);
    for (const commands of calls) {
      expect(rejection(draft, commands)).toBeNull();
    }
  });

  it('cannot move left from the first stage', () => {
    renderPanel(state, journeyId, { selection: stageEntity(first) });

    expect(screen.getByRole('button', { name: 'Move left' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move right' })).toBeEnabled();
  });

  it('cannot move right from the last stage', () => {
    renderPanel(state, journeyId, { selection: stageEntity(last) });

    expect(screen.getByRole('button', { name: 'Move right' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move left' })).toBeEnabled();
  });

  it('shows a failed move in an alert and says "Saving…" while it waits', async () => {
    const user = userEvent.setup();
    const pending = pendingSend();
    renderPanel(state, journeyId, { selection: stageEntity(access), send: pending.send });

    await user.click(screen.getByRole('button', { name: 'Move left' }));
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move right' })).toBeDisabled();

    await act(async () => {
      pending.release({ ok: false, message: 'That stage is not there.' });
      await Promise.resolve();
    });
    expect(screen.getByRole('alert')).toHaveTextContent('That stage is not there.');
    expect(screen.getByRole('button', { name: 'Move left' })).toBeEnabled();
  });
});

describe('StagePanel: adding a stage', () => {
  it('opens a form for a name in place of the buttons', async () => {
    const user = userEvent.setup();
    renderPanel(state, journeyId, { selection: stageEntity(access) });

    await user.click(screen.getByRole('button', { name: 'Add stage before' }));

    expect(screen.getByRole('form', { name: 'Add stage before' })).toBeInTheDocument();
    expect(screen.getByLabelText('Stage name')).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Add stage after' })).not.toBeInTheDocument();
  });

  it('adds a stage before, with the name trimmed, and selects it', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    const onSelect = vi.fn<(entity: LayoutEntity) => void>();
    const newId = idFactory();
    const expectedId = idFactory()();
    renderPanel(state, journeyId, { selection: stageEntity(access), send, onSelect, newId });
    const index = stageIds.indexOf(access.id);

    await user.click(screen.getByRole('button', { name: 'Add stage before' }));
    await user.type(screen.getByLabelText('Stage name'), '  Prepare  ');
    await user.click(screen.getByRole('button', { name: 'Add stage before' }));

    expect(calls).toStrictEqual([[addStageCommand({ name: 'Prepare', index, id: expectedId })]]);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({ kind: 'stage', stageId: expectedId });
  });

  it('adds a stage after', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    const onSelect = vi.fn<(entity: LayoutEntity) => void>();
    const expectedId = idFactory()();
    renderPanel(state, journeyId, {
      selection: stageEntity(access),
      send,
      onSelect,
      newId: idFactory(),
    });
    const index = stageIds.indexOf(access.id);

    await user.click(screen.getByRole('button', { name: 'Add stage after' }));
    await user.type(screen.getByLabelText('Stage name'), 'Follow up');
    await user.click(screen.getByRole('button', { name: 'Add stage after' }));

    expect(calls).toStrictEqual([
      [addStageCommand({ name: 'Follow up', index: index + 1, id: expectedId })],
    ]);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({ kind: 'stage', stageId: expectedId });
  });

  it('says what is missing for a blank name and sends nothing', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    const onSelect = vi.fn<(entity: LayoutEntity) => void>();
    renderPanel(state, journeyId, { selection: stageEntity(access), send, onSelect });

    await user.click(screen.getByRole('button', { name: 'Add stage after' }));
    await user.type(screen.getByLabelText('Stage name'), '   ');
    await user.click(screen.getByRole('button', { name: 'Add stage after' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Give the stage a name.');
    expect(calls).toStrictEqual([]);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('keeps the form and the name when the send fails, and selects nothing', async () => {
    const user = userEvent.setup();
    const { send } = recordingSend({ ok: false, message: 'The server says no.' });
    const onSelect = vi.fn<(entity: LayoutEntity) => void>();
    renderPanel(state, journeyId, { selection: stageEntity(access), send, onSelect });

    await user.click(screen.getByRole('button', { name: 'Add stage after' }));
    await user.type(screen.getByLabelText('Stage name'), 'Follow up');
    await user.click(screen.getByRole('button', { name: 'Add stage after' }));

    const form = screen.getByRole('form', { name: 'Add stage after' });
    expect(within(form).getByRole('alert')).toHaveTextContent('The server says no.');
    expect(screen.getByLabelText('Stage name')).toHaveValue('Follow up');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('disables the form buttons and says "Saving…" while the send is in flight', async () => {
    const user = userEvent.setup();
    const pending = pendingSend();
    renderPanel(state, journeyId, { selection: stageEntity(access), send: pending.send });

    await user.click(screen.getByRole('button', { name: 'Add stage after' }));
    await user.type(screen.getByLabelText('Stage name'), 'Follow up');
    await user.click(screen.getByRole('button', { name: 'Add stage after' }));

    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await act(async () => {
      pending.release();
      await Promise.resolve();
    });
  });

  it('keeps the form open on Esc while the add is on its way', async () => {
    const user = userEvent.setup();
    const pending = pendingSend();
    renderPanel(state, journeyId, { selection: stageEntity(access), send: pending.send });

    await user.click(screen.getByRole('button', { name: 'Add stage after' }));
    await user.type(screen.getByLabelText('Stage name'), 'Follow up');
    await user.click(screen.getByRole('button', { name: 'Add stage after' }));
    await user.keyboard('{Escape}');

    expect(screen.getByRole('form', { name: 'Add stage after' })).toBeInTheDocument();
    await act(async () => {
      pending.release();
      await Promise.resolve();
    });
  });

  it('closes on Cancel and Esc, sends nothing, and gives the focus back to the button', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    renderPanel(state, journeyId, { selection: stageEntity(access), send });

    await user.click(screen.getByRole('button', { name: 'Add stage before' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('form', { name: 'Add stage before' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add stage before' })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Add stage after' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('form', { name: 'Add stage after' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add stage after' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Add stage before' })).toBeInTheDocument();
    expect(calls).toStrictEqual([]);
  });
});
