import { seedId } from '@journeymapper/seed';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { bareSeedWorkspace } from '../test/seed-state';
import {
  elementEntity,
  idFactory,
  journeyOf,
  pendingSend,
  recordingSend,
  rejection,
} from './test-kit';
import { TouchpointsSection } from './TouchpointsSection';
import { fakePictures, renderVisualPanel, testId, withVisual } from './visual-test-kit';

// The element panel's Touchpoints (VISUAL-CONTRACT 5.5): the step's chips, each removable, and
// Add a touchpoint, which places one from the registry or adds a new one with its name and kind
// in the same send.

const FRAILTY = seedId('journey.frailty');
const ASK = seedId('element.ask-for-help');
const URGENT = seedId('element.decide-how-urgent-it-is');

const LINE = testId(40);
const GP = testId(41);
const RECORD = testId(42);

const state = withVisual(bareSeedWorkspace(), FRAILTY, [
  { type: 'addTouchpoint', touchpoint: { id: LINE, name: 'Link worker line', kind: 'channel' } },
  { type: 'addTouchpoint', touchpoint: { id: GP, name: 'GP phone line', kind: 'channel' } },
  { type: 'addTouchpoint', touchpoint: { id: RECORD, name: 'Shared care record', kind: 'system' } },
  { type: 'updateElement', elementId: ASK, patch: { touchpointIds: [LINE, GP] } },
]);
const draft = journeyOf(state, FRAILTY).draft;
/** The first id the panel's `newId` gives. */
const NEW_ID = idFactory()();

function show(elementId: string, send = recordingSend().send) {
  const element = draft.elements[elementId];
  if (element === undefined) throw new Error('Expected the element.');
  renderVisualPanel(
    state,
    FRAILTY,
    { selection: elementEntity(element), send, newId: idFactory() },
    fakePictures().services,
  );
  return userEvent.setup();
}

const section = () => screen.getByRole('region', { name: 'Touchpoints' });
const chips = () =>
  Array.from(section().querySelectorAll('.jm-touchpoint-chip')).map((chip) => chip.textContent);
const addButton = () => within(section()).getByRole('button', { name: 'Add a touchpoint' });
const form = () => screen.getByRole('form', { name: 'Add a touchpoint' });

describe('Touchpoints: the step’s chips', () => {
  it('shows each with its kind’s icon, in the step’s order, each with a button to take it off', () => {
    show(ASK);

    expect(chips()).toStrictEqual(['Link worker line', 'GP phone line']);
    const list = within(section()).getByRole('list', { name: 'Touchpoints this step uses' });
    const icons = Array.from(list.querySelectorAll('svg.jm-touchpoint-icon'));
    expect(icons.map((icon) => icon.getAttribute('data-kind'))).toStrictEqual([
      'channel',
      'channel',
    ]);
    expect(icons.every((icon) => icon.getAttribute('aria-hidden') === 'true')).toBe(true);
    expect(
      within(list)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toStrictEqual(['Take Link worker line off this step', 'Take GP phone line off this step']);
  });

  it('says there are none on a step without touchpoints', () => {
    show(URGENT);
    expect(within(section()).getByText('No touchpoints yet.')).toBeInTheDocument();
    expect(addButton()).toBeEnabled();
  });

  it('takes one off with one updateElement', async () => {
    const { send, calls } = recordingSend();
    const user = show(ASK, send);

    await user.click(
      within(section()).getByRole('button', { name: 'Take Link worker line off this step' }),
    );

    expect(calls).toStrictEqual([
      [{ type: 'updateElement', elementId: ASK, patch: { touchpointIds: [GP] } }],
    ]);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
  });

  it('disables the buttons while one is on its way, and shows the server’s message', async () => {
    const pending = pendingSend();
    const user = show(ASK, pending.send);

    await user.click(
      within(section()).getByRole('button', { name: 'Take GP phone line off this step' }),
    );
    for (const button of within(section()).getAllByRole('button', { name: /^Take / })) {
      expect(button).toBeDisabled();
    }
    await act(async () => {
      pending.release({ ok: false, message: 'The step is gone.' });
      await Promise.resolve();
    });
    expect(within(section()).getByRole('alert')).toHaveTextContent('The step is gone.');
  });
});

describe('Touchpoints: adding one', () => {
  it('offers the registry’s touchpoints the step doesn’t use, by name, then a new one', async () => {
    const user = show(ASK);
    await user.click(addButton());

    const choice = within(form()).getByRole('combobox', { name: 'Touchpoint' });
    expect(
      within(choice)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toStrictEqual(['Shared care record (system)', 'A new touchpoint']);
    expect(choice).toHaveValue(RECORD);
    expect(choice).toHaveFocus();
    expect(within(form()).queryByRole('textbox', { name: 'Name' })).toBeNull();
  });

  it('places one from the registry after those the step has', async () => {
    const { send, calls } = recordingSend();
    const user = show(ASK, send);
    await user.click(addButton());
    await user.click(within(form()).getByRole('button', { name: 'Add a touchpoint' }));

    expect(calls).toStrictEqual([
      [{ type: 'updateElement', elementId: ASK, patch: { touchpointIds: [LINE, GP, RECORD] } }],
    ]);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
    expect(screen.queryByRole('form', { name: 'Add a touchpoint' })).toBeNull();
    expect(addButton()).toHaveFocus();
  });

  it('adds a new one with its name and kind, and places it, in one send', async () => {
    const { send, calls } = recordingSend();
    const user = show(ASK, send);
    await user.click(addButton());
    await user.selectOptions(
      within(form()).getByRole('combobox', { name: 'Touchpoint' }),
      'A new touchpoint',
    );
    await user.type(within(form()).getByRole('textbox', { name: 'Name' }), ' 111 ');
    const kind = within(form()).getByRole('combobox', { name: 'Kind' });
    expect(
      within(kind)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toStrictEqual(['Channel', 'System', 'Document', 'Place', 'Device']);
    await user.selectOptions(kind, 'Channel');
    await user.click(within(form()).getByRole('button', { name: 'Add a touchpoint' }));

    expect(calls).toStrictEqual([
      [
        { type: 'addTouchpoint', touchpoint: { id: NEW_ID, name: '111', kind: 'channel' } },
        { type: 'updateElement', elementId: ASK, patch: { touchpointIds: [LINE, GP, NEW_ID] } },
      ],
    ]);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
  });

  it('asks only for a new one when the step uses every touchpoint, its name focused', async () => {
    const { send, calls } = recordingSend();
    const all = withVisual(state, FRAILTY, [
      { type: 'updateElement', elementId: URGENT, patch: { touchpointIds: [LINE, GP, RECORD] } },
    ]);
    const element = journeyOf(all, FRAILTY).draft.elements[URGENT];
    if (element === undefined) throw new Error('Expected the element.');
    renderVisualPanel(
      all,
      FRAILTY,
      { selection: elementEntity(element), send, newId: idFactory() },
      fakePictures().services,
    );
    const user = userEvent.setup();

    await user.click(addButton());
    expect(
      within(within(form()).getByRole('combobox', { name: 'Touchpoint' }))
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toStrictEqual(['A new touchpoint']);
    expect(within(form()).getByRole('textbox', { name: 'Name' })).toHaveFocus();

    await user.type(within(form()).getByRole('textbox', { name: 'Name' }), 'Home');
    await user.selectOptions(within(form()).getByRole('combobox', { name: 'Kind' }), 'Place');
    await user.click(within(form()).getByRole('button', { name: 'Add a touchpoint' }));
    expect(calls[0]?.[0]).toStrictEqual({
      type: 'addTouchpoint',
      touchpoint: { id: NEW_ID, name: 'Home', kind: 'place' },
    });
  });

  it('refuses a name the journey already has, ignoring case, before sending', async () => {
    const { send, calls } = recordingSend();
    const user = show(ASK, send);
    await user.click(addButton());
    await user.selectOptions(
      within(form()).getByRole('combobox', { name: 'Touchpoint' }),
      'A new touchpoint',
    );
    const name = within(form()).getByRole('textbox', { name: 'Name' });
    await user.click(within(form()).getByRole('button', { name: 'Add a touchpoint' }));
    expect(name).toHaveAccessibleDescription('Give the touchpoint a name.');

    await user.type(name, 'shared CARE record');
    await user.click(within(form()).getByRole('button', { name: 'Add a touchpoint' }));

    expect(calls).toStrictEqual([]);
    expect(name).toHaveAccessibleDescription(
      'The journey already has the touchpoint "Shared care record". Choose it from the list instead.',
    );
  });

  it('closes with Cancel or Esc, sending nothing, the focus back on Add a touchpoint', async () => {
    const { send, calls } = recordingSend();
    const user = show(ASK, send);
    await user.click(addButton());
    await user.click(within(form()).getByRole('button', { name: 'Cancel' }));
    expect(addButton()).toHaveFocus();

    await user.click(addButton());
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('form', { name: 'Add a touchpoint' })).toBeNull();
    expect(addButton()).toHaveFocus();
    expect(calls).toStrictEqual([]);
  });

  it('shows the model’s refusal in the form', async () => {
    const user = show(
      ASK,
      recordingSend({ ok: false, message: 'There is no such touchpoint.' }).send,
    );
    await user.click(addButton());
    await user.click(within(form()).getByRole('button', { name: 'Add a touchpoint' }));
    expect(within(form()).getByRole('alert')).toHaveTextContent('There is no such touchpoint.');
  });
});

describe('Touchpoints: read-only', () => {
  it('shows the chips with nothing to press', () => {
    const element = draft.elements[ASK];
    if (element === undefined) throw new Error('Expected the element.');
    render(
      <TouchpointsSection
        element={element}
        snapshot={draft}
        send={recordingSend().send}
        newId={idFactory()}
        readOnly
      />,
    );
    expect(chips()).toStrictEqual(['Link worker line', 'GP phone line']);
    expect(within(section()).queryAllByRole('button')).toHaveLength(0);
  });
});
