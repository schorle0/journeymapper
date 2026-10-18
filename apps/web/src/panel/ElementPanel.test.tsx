import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LOCAL_USER } from '@journeymapper/model';
import type { LayoutEntity, LogEntry } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { describe, expect, it, vi } from 'vitest';

import { elementEvidence, stageOutcomes } from '../details';
import {
  linkCommand,
  unlinkCommand,
  updateElementCommand,
  verifyCommand,
} from '../editing/commands';
import { SEED_NOW, seedWorkspace } from '../test/seed-state';
import {
  elementEntity,
  elementTitled,
  idFactory,
  journeyOf,
  laneNamed,
  modelSend,
  NOW,
  pendingSend,
  recordingSend,
  rejection,
  renderPanel,
  stageNamed,
  withCommands,
} from './test-kit';

const state = seedWorkspace();
const journeyId = seedId('journey.frailty');
const { draft, records } = journeyOf(state, journeyId);

// A decision in the middle of the journey: no agent binding, links both ways.
const urgent = elementTitled(draft, 'Decide how urgent it is');
// An agent task, which has a binding.
const summary = elementTitled(draft, 'Draft the call summary');
// A decision with evidence, in a stage with outcomes.
const ready = elementTitled(draft, 'Decide if they are ready to go home');

function titleField(): HTMLInputElement {
  const field = screen.getByLabelText('Title');
  if (!(field instanceof HTMLInputElement)) {
    throw new Error('Expected the title to be an input.');
  }
  return field;
}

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

describe('ElementPanel: the frame', () => {
  it('names what it shows and holds the element in a form', () => {
    renderPanel(state, journeyId, { selection: elementEntity(urgent) });

    expect(screen.getByRole('complementary', { name: 'Details' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(`Element: ${urgent.title}`);
    expect(titleField()).toHaveValue(urgent.title);
    expect(titleField()).toBeRequired();
    expect(screen.getByLabelText('Type')).toHaveValue('decision');
    expect(screen.getByLabelText('Description')).toHaveValue(urgent.description ?? '');
    expect(screen.getByLabelText('Owner role')).toHaveValue(urgent.ownerRole ?? '');
  });

  it('shows how fresh the element is', () => {
    renderPanel(state, journeyId, { selection: elementEntity(urgent) });

    expect(screen.getByText(/^Verified .* by /)).toBeInTheDocument();
  });

  it('asks to delete the element without deleting anything itself', async () => {
    const user = userEvent.setup();
    const onRequestDelete = vi.fn<(entity: LayoutEntity) => void>();
    const { send, calls } = recordingSend();
    renderPanel(state, journeyId, { selection: elementEntity(urgent), onRequestDelete, send });

    await user.click(screen.getByRole('button', { name: 'Delete element' }));

    expect(onRequestDelete).toHaveBeenCalledExactlyOnceWith(elementEntity(urgent));
    expect(calls).toStrictEqual([]);
  });
});

describe('ElementPanel: saving', () => {
  it('starts with Save changes and Reset disabled', () => {
    renderPanel(state, journeyId, { selection: elementEntity(urgent) });

    expect(saveButton()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reset' })).toBeDisabled();
  });

  it('sends the title trimmed, and only the title, as the builder makes it', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    renderPanel(state, journeyId, { selection: elementEntity(urgent), send });

    await replaceText(user, 'Title', '  Judge how urgent it is  ');
    expect(saveButton()).toBeEnabled();
    await user.click(saveButton());

    const expected = updateElementCommand(urgent, { title: 'Judge how urgent it is' });
    expect(expected).not.toBeNull();
    expect(calls).toStrictEqual([[expected]]);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
  });

  it('sends every changed field, and a blank description or owner role as null', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    const withDescription = withCommands(state, journeyId, [
      {
        type: 'updateElement',
        elementId: urgent.id,
        patch: { description: 'Called in by phone.' },
      },
    ]);
    const element = elementTitled(journeyOf(withDescription, journeyId).draft, urgent.title);
    renderPanel(withDescription, journeyId, { selection: elementEntity(element), send });

    await user.selectOptions(screen.getByLabelText('Type'), 'Touchpoint');
    await replaceText(user, 'Description', '');
    await replaceText(user, 'Owner role', '');
    await user.click(saveButton());

    expect(calls).toStrictEqual([
      [
        {
          type: 'updateElement',
          elementId: element.id,
          patch: { type: 'touchpoint', description: null, ownerRole: null },
        },
      ],
    ]);
    expect(rejection(journeyOf(withDescription, journeyId).draft, calls[0] ?? [])).toBeNull();
  });

  it('keeps Save changes disabled when the edit only adds spaces', async () => {
    const user = userEvent.setup();
    renderPanel(state, journeyId, { selection: elementEntity(urgent) });

    await user.type(titleField(), '   ');

    expect(saveButton()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reset' })).toBeEnabled();
  });

  it('says what is missing for a blank title, sends nothing and keeps the form', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    renderPanel(state, journeyId, { selection: elementEntity(urgent), send });

    await replaceText(user, 'Title', '   ');
    await user.click(saveButton());

    expect(screen.getByRole('alert')).toHaveTextContent('Give the element a title.');
    expect(titleField()).toHaveAttribute('aria-invalid', 'true');
    expect(titleField()).toHaveFocus();
    expect(calls).toStrictEqual([]);
  });

  it('clears the missing-title message once the title is edited', async () => {
    const user = userEvent.setup();
    renderPanel(state, journeyId, { selection: elementEntity(urgent) });

    await replaceText(user, 'Title', '');
    await user.click(saveButton());
    await user.type(titleField(), 'A');

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(titleField()).not.toHaveAttribute('aria-invalid');
  });

  it('shows the server message in an alert inside the form and keeps what was typed', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend({ ok: false, message: 'The server says no.' });
    renderPanel(state, journeyId, { selection: elementEntity(urgent), send });

    await replaceText(user, 'Title', 'A new title');
    await user.click(saveButton());

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('The server says no.');
    expect(screen.getByRole('form', { name: 'Edit element' })).toContainElement(alert);
    expect(titleField()).toHaveValue('A new title');
    expect(calls).toHaveLength(1);
    expect(saveButton()).toBeEnabled();
  });

  it("shows the model's own words when it refuses the change", async () => {
    const user = userEvent.setup();
    // An element with an agent binding in a lane that isn't for agents: the type list allows an
    // agent task, and the model refuses it.
    const bound = withCommands(state, journeyId, [
      {
        type: 'bindAgent',
        elementId: urgent.id,
        binding: {
          agentName: 'Triage helper',
          authority: 'assistive',
          escalatesTo: 'Duty nurse',
          accountableRole: 'Duty nurse',
        },
      },
    ]);
    const { draft: boundDraft } = journeyOf(bound, journeyId);
    const { send, calls } = modelSend(boundDraft);
    renderPanel(bound, journeyId, { selection: elementEntity(urgent), send });

    await user.selectOptions(screen.getByLabelText('Type'), 'Agent task');
    await user.click(saveButton());

    const message = rejection(boundDraft, calls[0] ?? []);
    expect(message).toMatch(/agent/i);
    expect(screen.getByRole('alert')).toHaveTextContent(message ?? '');
    expect(screen.getByLabelText('Type')).toHaveValue('agentTask');
  });

  it('disables the form buttons and says "Saving…" while the send is in flight', async () => {
    const user = userEvent.setup();
    const pending = pendingSend();
    renderPanel(state, journeyId, { selection: elementEntity(urgent), send: pending.send });

    await replaceText(user, 'Title', 'A new title');
    await user.click(saveButton());

    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reset' })).toBeDisabled();

    await act(async () => {
      pending.release();
      await Promise.resolve();
    });
    expect(screen.queryByRole('button', { name: 'Saving…' })).not.toBeInTheDocument();
  });

  it('does not send twice when the form is submitted again while saving', async () => {
    const user = userEvent.setup();
    const pending = pendingSend();
    renderPanel(state, journeyId, { selection: elementEntity(urgent), send: pending.send });

    await replaceText(user, 'Title', 'A new title');
    await user.click(saveButton());
    // A click on the disabled button does nothing; Enter in a field submits the form itself.
    await user.click(screen.getByRole('button', { name: 'Saving…' }));
    fireEvent.submit(screen.getByRole('form', { name: 'Edit element' }));

    expect(pending.calls).toHaveLength(1);
  });

  it('shows a message when send throws, and lets the user try again', async () => {
    const user = userEvent.setup();
    renderPanel(state, journeyId, {
      selection: elementEntity(urgent),
      send: () => Promise.reject(new Error('The connection dropped.')),
    });

    await replaceText(user, 'Title', 'A new title');
    await user.click(saveButton());

    expect(screen.getByRole('alert')).toHaveTextContent('The connection dropped.');
    expect(saveButton()).toBeEnabled();
  });

  it('puts the saved values back with Reset', async () => {
    const user = userEvent.setup();
    renderPanel(state, journeyId, { selection: elementEntity(urgent) });

    await replaceText(user, 'Title', 'Something else');
    await replaceText(user, 'Description', 'More words');
    await user.click(screen.getByRole('button', { name: 'Reset' }));

    expect(titleField()).toHaveValue(urgent.title);
    expect(screen.getByLabelText('Description')).toHaveValue(urgent.description ?? '');
    expect(saveButton()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reset' })).toBeDisabled();
  });

  it('shows the trimmed title after a save, with Save changes disabled again', async () => {
    const user = userEvent.setup();
    const { send } = recordingSend();
    const view = renderPanel(state, journeyId, { selection: elementEntity(urgent), send });

    await replaceText(user, 'Title', '  Judge how urgent it is  ');
    await user.click(saveButton());
    // The server's answer arrives as new state, with the title as stored.
    const saved = withCommands(state, journeyId, [
      { type: 'updateElement', elementId: urgent.id, patch: { title: 'Judge how urgent it is' } },
    ]);
    view.update({ state: saved });

    expect(titleField()).toHaveValue('Judge how urgent it is');
    expect(saveButton()).toBeDisabled();
  });
});

describe('ElementPanel: the draft and live updates', () => {
  const renamed = withCommands(state, journeyId, [
    { type: 'updateElement', elementId: urgent.id, patch: { title: 'Decide how soon' } },
  ]);
  const reworded = withCommands(state, journeyId, [
    { type: 'updateElement', elementId: urgent.id, patch: { description: 'Changed elsewhere.' } },
  ]);

  it('follows the element when it changes from outside and the form is clean', () => {
    const view = renderPanel(state, journeyId, { selection: elementEntity(urgent) });

    view.update({ state: renamed });

    expect(titleField()).toHaveValue('Decide how soon');
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Element: Decide how soon');
  });

  it('keeps unsaved edits when the element changes from outside', async () => {
    const user = userEvent.setup();
    const view = renderPanel(state, journeyId, { selection: elementEntity(urgent) });

    await replaceText(user, 'Title', 'My own wording');
    view.update({ state: renamed });

    expect(titleField()).toHaveValue('My own wording');
    expect(saveButton()).toBeEnabled();
  });

  it('shows an outside change to a field that has no unsaved edit, and never sends it back', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    const view = renderPanel(state, journeyId, { selection: elementEntity(urgent), send });

    await replaceText(user, 'Title', 'My own wording');
    view.update({ state: reworded });
    expect(screen.getByLabelText('Description')).toHaveValue('Changed elsewhere.');

    await user.click(saveButton());
    const element = elementTitled(journeyOf(reworded, journeyId).draft, urgent.title);
    expect(calls).toStrictEqual([[updateElementCommand(element, { title: 'My own wording' })]]);
  });

  it('follows the element again after a save, so a later outside change shows', async () => {
    const user = userEvent.setup();
    const { send } = recordingSend();
    const view = renderPanel(state, journeyId, { selection: elementEntity(urgent), send });

    await replaceText(user, 'Title', '  Judge how urgent it is  ');
    await user.click(saveButton());
    view.update({
      state: withCommands(state, journeyId, [
        {
          type: 'updateElement',
          elementId: urgent.id,
          patch: { title: 'Judge how urgent it is' },
        },
      ]),
    });
    view.update({
      state: withCommands(state, journeyId, [
        { type: 'updateElement', elementId: urgent.id, patch: { title: 'Judge how soon' } },
      ]),
    });

    expect(titleField()).toHaveValue('Judge how soon');
  });

  it('starts a new draft when another element is selected', async () => {
    const user = userEvent.setup();
    const view = renderPanel(state, journeyId, { selection: elementEntity(urgent) });

    await replaceText(user, 'Title', 'Unsaved');
    view.update({ selection: elementEntity(summary) });

    expect(titleField()).toHaveValue(summary.title);
    expect(saveButton()).toBeDisabled();
  });
});

describe('ElementPanel: edit requests', () => {
  it('focuses and selects the title when editRequest increases', () => {
    const view = renderPanel(state, journeyId, {
      selection: elementEntity(urgent),
      editRequest: 0,
    });
    expect(titleField()).not.toHaveFocus();

    view.update({ editRequest: 1 });

    expect(titleField()).toHaveFocus();
    expect(titleField().selectionStart).toBe(0);
    expect(titleField().selectionEnd).toBe(urgent.title.length);
  });

  it('does not take focus when the panel opens with a request already counted', () => {
    renderPanel(state, journeyId, { selection: elementEntity(urgent), editRequest: 3 });

    expect(titleField()).not.toHaveFocus();
  });

  it('does not take focus again when it renders with the same request', async () => {
    const user = userEvent.setup();
    const view = renderPanel(state, journeyId, {
      selection: elementEntity(urgent),
      editRequest: 1,
    });
    view.update({ editRequest: 2 });
    await user.click(screen.getByLabelText('Owner role'));

    view.update({ now: SEED_NOW });

    expect(screen.getByLabelText('Owner role')).toHaveFocus();
  });
});

describe('ElementPanel: the type list', () => {
  it('disables Agent task with its hint for an element with no agent binding', () => {
    renderPanel(state, journeyId, { selection: elementEntity(urgent) });

    expect(screen.getByRole('option', { name: 'Agent task' })).toBeDisabled();
    expect(screen.getByLabelText('Type')).toHaveAccessibleDescription(
      'An agent task needs an agent binding first.',
    );
  });

  it('enables Agent task, with no hint, for an element with an agent binding', () => {
    renderPanel(state, journeyId, { selection: elementEntity(summary) });

    expect(screen.getByLabelText('Type')).toHaveValue('agentTask');
    expect(screen.getByRole('option', { name: 'Agent task' })).toBeEnabled();
    expect(
      screen.queryByText('An agent task needs an agent binding first.'),
    ).not.toBeInTheDocument();
  });

  it('lists every type in the usual order', () => {
    renderPanel(state, journeyId, { selection: elementEntity(urgent) });

    const options = within(screen.getByLabelText('Type')).getAllByRole('option');
    expect(options.map((option) => option.textContent)).toStrictEqual([
      'Action',
      'Touchpoint',
      'Handoff',
      'Decision',
      'System',
      'Agent task',
    ]);
  });
});

describe('ElementPanel: freshness', () => {
  it('marks the element as verified by the actor at the current time', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    renderPanel(state, journeyId, { selection: elementEntity(urgent), send });

    await user.click(screen.getByRole('button', { name: 'Mark as verified' }));

    expect(calls).toStrictEqual([[verifyCommand(urgent.id, NOW, LOCAL_USER)]]);
  });

  it('sends a command the model accepts', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    renderPanel(state, journeyId, { selection: elementEntity(urgent), send });

    await user.click(screen.getByRole('button', { name: 'Mark as verified' }));

    expect(rejection(draft, calls[0] ?? [])).toBeNull();
  });

  it('shows a failure next to the button and says "Saving…" while it waits', async () => {
    const user = userEvent.setup();
    const pending = pendingSend();
    renderPanel(state, journeyId, { selection: elementEntity(urgent), send: pending.send });

    await user.click(screen.getByRole('button', { name: 'Mark as verified' }));
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();

    await act(async () => {
      pending.release({ ok: false, message: 'Could not verify.' });
      await Promise.resolve();
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Could not verify.');
    expect(screen.getByRole('button', { name: 'Mark as verified' })).toBeEnabled();
  });
});

describe('ElementPanel: links', () => {
  const linksOut = Object.values(draft.links).filter((link) => link.from === urgent.id);
  const linksIn = Object.values(draft.links).filter((link) => link.to === urgent.id);

  function titleOf(id: string): string {
    return Object.values(draft.elements).find((element) => element.id === id)?.title ?? '';
  }

  it('has links in both directions to look at', () => {
    expect(linksOut.length).toBeGreaterThan(0);
    expect(linksIn.length).toBeGreaterThan(0);
  });

  it('lists links out, then links in, naming the other element and its stage', () => {
    renderPanel(state, journeyId, { selection: elementEntity(urgent) });

    const items = within(screen.getByRole('list', { name: 'Links' })).getAllByRole('listitem');
    expect(items).toHaveLength(linksOut.length + linksIn.length);
    const kindLabels = { flow: 'Flow', handoff: 'Handoff', escalation: 'Escalation' };
    const expected = [
      ...linksOut.map((link) => ({
        link,
        other: elementTitled(draft, titleOf(link.to)),
        word: 'to',
      })),
      ...linksIn.map((link) => ({
        link,
        other: elementTitled(draft, titleOf(link.from)),
        word: 'from',
      })),
    ];
    // Out before in, then each group by the other element's place in the grid, so the order of
    // the page is fixed; here every item must be one of the expected, and out must come first.
    const directions = items.map((item) =>
      item.querySelector('button')?.getAttribute('aria-label')?.startsWith('Remove link to ')
        ? 'to'
        : 'from',
    );
    expect(directions).toStrictEqual([
      ...Array<string>(linksOut.length).fill('to'),
      ...Array<string>(linksIn.length).fill('from'),
    ]);
    for (const { link, other, word } of expected) {
      const item = items.find(
        (candidate) =>
          candidate.querySelector('.jm-links__what')?.textContent ===
          `${kindLabels[link.kind]} ${word} ${other.title}`,
      );
      expect(item).toBeDefined();
      expect(item).toHaveTextContent(`Stage: ${draft.stages[other.stageId]?.name ?? ''}`);
    }
  });

  it('gives each remove button a name that says which link it removes', () => {
    renderPanel(state, journeyId, { selection: elementEntity(urgent) });

    for (const link of linksOut) {
      expect(
        screen.getAllByRole('button', { name: `Remove link to ${titleOf(link.to)}` }).length,
      ).toBeGreaterThan(0);
    }
    for (const link of linksIn) {
      expect(
        screen.getAllByRole('button', { name: `Remove link from ${titleOf(link.from)}` }).length,
      ).toBeGreaterThan(0);
    }
  });

  it('removes the link that was clicked', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    renderPanel(state, journeyId, { selection: elementEntity(urgent), send });
    const link = linksOut[0];
    if (link === undefined) {
      throw new Error('Expected a link out.');
    }
    const sameTitle = linksOut.filter((candidate) => candidate.to === link.to);
    expect(sameTitle).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: `Remove link to ${titleOf(link.to)}` }));

    expect(calls).toStrictEqual([[unlinkCommand(link.id)]]);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
  });

  it('shows a failed removal under the list and keeps the link listed', async () => {
    const user = userEvent.setup();
    const { send } = recordingSend({ ok: false, message: 'That link is already gone.' });
    renderPanel(state, journeyId, { selection: elementEntity(urgent), send });
    const link = linksOut[0];
    if (link === undefined) {
      throw new Error('Expected a link out.');
    }

    await user.click(screen.getByRole('button', { name: `Remove link to ${titleOf(link.to)}` }));

    expect(screen.getByRole('alert')).toHaveTextContent('That link is already gone.');
    expect(
      screen.getByRole('button', { name: `Remove link to ${titleOf(link.to)}` }),
    ).toBeEnabled();
  });

  it('disables every link button, and says "Saving…" on the one clicked, while it waits', async () => {
    const user = userEvent.setup();
    const pending = pendingSend();
    renderPanel(state, journeyId, { selection: elementEntity(urgent), send: pending.send });
    const link = linksOut[0];
    if (link === undefined) {
      throw new Error('Expected a link out.');
    }

    await user.click(screen.getByRole('button', { name: `Remove link to ${titleOf(link.to)}` }));

    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    for (const button of screen.getAllByRole('button', { name: /^Remove link / })) {
      expect(button).toBeDisabled();
    }
    expect(screen.getByRole('button', { name: 'Add link' })).toBeDisabled();
    await act(async () => {
      pending.release();
      await Promise.resolve();
    });
  });

  it('says there are no links for an element without any', () => {
    const lonely = withCommands(state, journeyId, [
      ...Object.values(draft.links)
        .filter((link) => link.from === urgent.id || link.to === urgent.id)
        .map((link) => unlinkCommand(link.id)),
    ]);
    renderPanel(lonely, journeyId, { selection: elementEntity(urgent) });

    expect(screen.getByText('No links yet.')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Links' })).not.toBeInTheDocument();
  });
});

describe('ElementPanel: adding a link', () => {
  it('groups every other element by stage, each labelled with its lane', () => {
    renderPanel(state, journeyId, { selection: elementEntity(urgent) });

    const select = screen.getByLabelText('Link to');
    const groups = within(select).getAllByRole('group');
    const stagesWithTargets = draft.journey.stageIds.map((id) => draft.stages[id]?.name);
    expect(groups.map((group) => group.getAttribute('label'))).toStrictEqual(stagesWithTargets);

    const options = within(select).getAllByRole('option');
    // The placeholder, then every element but this one.
    expect(options).toHaveLength(1 + Object.keys(draft.elements).length - 1);
    expect(options[0]).toHaveTextContent('Choose an element');
    const lane = laneNamed(draft, 'Backstage');
    const sibling = elementTitled(draft, 'Review who is at risk');
    expect(sibling.laneId).toBe(lane.id);
    expect(
      within(select).getByRole('option', { name: 'Review who is at risk (Backstage)' }),
    ).toBeInTheDocument();
    expect(
      within(select).queryByRole('option', { name: new RegExp(`^${urgent.title} \\(`) }),
    ).not.toBeInTheDocument();
    const accessGroup = groups[draft.journey.stageIds.indexOf(stageNamed(draft, 'Access care').id)];
    expect(accessGroup).toBeDefined();
    expect(
      within(accessGroup ?? select).getByRole('option', {
        name: 'Take the first call (Frontstage)',
      }),
    ).toBeInTheDocument();
  });

  it('clears the chosen element when it no longer exists', async () => {
    const user = userEvent.setup();
    const view = renderPanel(state, journeyId, { selection: elementEntity(urgent) });
    const target = elementTitled(draft, 'Review who is at risk');

    await user.selectOptions(screen.getByLabelText('Link to'), target.id);
    expect(screen.getByLabelText('Link to')).toHaveValue(target.id);
    view.update({
      state: withCommands(state, journeyId, [{ type: 'removeElement', elementId: target.id }]),
    });

    expect(screen.getByLabelText('Link to')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Add link' })).toBeDisabled();
  });

  it('offers every link kind, with flow first', () => {
    renderPanel(state, journeyId, { selection: elementEntity(urgent) });

    const select = screen.getByLabelText('Kind');
    expect(select).toHaveValue('flow');
    expect(
      within(select)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toStrictEqual(['Flow', 'Handoff', 'Escalation']);
  });

  it('keeps Add link disabled until an element is chosen', async () => {
    const user = userEvent.setup();
    renderPanel(state, journeyId, { selection: elementEntity(urgent) });
    expect(screen.getByRole('button', { name: 'Add link' })).toBeDisabled();

    await user.selectOptions(screen.getByLabelText('Link to'), 'Review who is at risk (Backstage)');

    expect(screen.getByRole('button', { name: 'Add link' })).toBeEnabled();
  });

  it('adds the link with a fresh id, and clears the choice', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    const newId = idFactory();
    const expectedId = idFactory()();
    renderPanel(state, journeyId, { selection: elementEntity(urgent), send, newId });
    const target = elementTitled(draft, 'Review who is at risk');

    await user.selectOptions(screen.getByLabelText('Link to'), 'Review who is at risk (Backstage)');
    await user.selectOptions(screen.getByLabelText('Kind'), 'Escalation');
    await user.click(screen.getByRole('button', { name: 'Add link' }));

    expect(calls).toStrictEqual([
      [linkCommand({ from: urgent.id, to: target.id, kind: 'escalation', id: expectedId })],
    ]);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
    expect(screen.getByLabelText('Link to')).toHaveValue('');
  });

  it("shows the model's message inside the form when it refuses, and keeps the choice", async () => {
    const user = userEvent.setup();
    const { send } = modelSend(draft);
    renderPanel(state, journeyId, { selection: elementEntity(urgent), send });
    // The same kind of link to the same element is a duplicate.
    const existing = Object.values(draft.links).find(
      (link) => link.from === urgent.id && link.kind === 'flow',
    );
    expect(existing).toBeDefined();

    await user.selectOptions(screen.getByLabelText('Link to'), existing?.to ?? '');
    await user.click(screen.getByRole('button', { name: 'Add link' }));

    const alert = screen.getByRole('alert');
    expect(screen.getByRole('form', { name: 'Add link' })).toContainElement(alert);
    expect(alert).toHaveTextContent(/already/i);
    expect(screen.getByLabelText('Link to')).toHaveValue(existing?.to);
  });
});

describe('ElementPanel: what is known about the element', () => {
  it('lists the evidence attached to the element', () => {
    renderPanel(state, journeyId, { selection: elementEntity(ready) });
    const evidence = elementEvidence(records, ready.id);
    expect(evidence.length).toBeGreaterThan(0);

    const section = screen.getByRole('region', { name: 'Evidence' });
    for (const item of evidence) {
      expect(within(section).getByText(item.summary)).toBeInTheDocument();
    }
  });

  it("lists the stage's outcomes", () => {
    renderPanel(state, journeyId, { selection: elementEntity(ready) });
    const outcomes = stageOutcomes(draft, ready.stageId);
    expect(outcomes.length).toBeGreaterThan(0);

    const section = screen.getByRole('region', { name: 'Outcomes' });
    for (const outcome of outcomes) {
      expect(within(section).getByText(outcome.statement)).toBeInTheDocument();
    }
  });

  it('leaves out Evidence and Outcomes when there are none', () => {
    const call = elementTitled(draft, 'Take the first call');
    expect(elementEvidence(records, call.id)).toHaveLength(0);
    const bare = withCommands(
      state,
      journeyId,
      stageOutcomes(draft, call.stageId).map((outcome) => ({
        type: 'removeOutcome' as const,
        outcomeId: outcome.id,
      })),
    );
    renderPanel(bare, journeyId, { selection: elementEntity(call) });

    expect(screen.queryByRole('region', { name: 'Evidence' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Outcomes' })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'History' })).toBeInTheDocument();
  });

  it('shows the history it is given, in the order it is given', () => {
    const entry = (seq: number, at: string, type: 'updateElement' | 'verifyElement'): LogEntry => ({
      seq,
      at,
      actor: LOCAL_USER,
      journeyId,
      kind: 'do',
      targetSeq: null,
      commands:
        type === 'updateElement'
          ? [{ type, elementId: urgent.id, patch: { title: 'x' } }]
          : [
              {
                type,
                elementId: urgent.id,
                freshness: { verifiedAt: at, verifiedBy: LOCAL_USER },
              },
            ],
      inverse: [],
    });
    renderPanel(state, journeyId, {
      selection: elementEntity(urgent),
      history: {
        entries: [
          entry(9, '2026-10-17T09:00:00.000Z', 'verifyElement'),
          entry(8, '2026-10-16T09:00:00.000Z', 'updateElement'),
        ],
        loading: false,
        error: null,
      },
    });

    const section = screen.getByRole('region', { name: 'History' });
    const items = within(section).getAllByRole('listitem');
    expect(items.map((item) => item.querySelector('p')?.textContent)).toStrictEqual([
      'Verified',
      'Edited',
    ]);
  });

  it('shows history that is loading, failed or empty', () => {
    const view = renderPanel(state, journeyId, {
      selection: elementEntity(urgent),
      history: { entries: null, loading: true, error: null },
    });
    expect(screen.getByRole('status')).toHaveTextContent('Loading history…');

    view.update({ history: { entries: null, loading: false, error: 'No history just now.' } });
    expect(
      within(screen.getByRole('region', { name: 'History' })).getByRole('alert'),
    ).toHaveTextContent('No history just now.');

    view.update({ history: { entries: [], loading: false, error: null } });
    expect(screen.getByText('No history yet.')).toBeInTheDocument();
  });
});
