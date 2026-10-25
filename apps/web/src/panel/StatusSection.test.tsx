import { seedId } from '@journeymapper/seed';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { seedWorkspace } from '../test/seed-state';
import { StatusSection } from './StatusSection';
import { elementEntity, journeyOf, recordingSend, rejection } from './test-kit';
import { fakePictures, renderVisualPanel, withVisual } from './visual-test-kit';

// The element panel's Status (VISUAL-CONTRACT 5.5): a select of the six statuses with Live
// first, `Planned for` once planned, and Save sending one `updateElement` with what changed.

const FRAILTY = seedId('journey.frailty');
const ASK = seedId('element.ask-for-help');
const URGENT = seedId('element.decide-how-urgent-it-is');

const state = withVisual(seedWorkspace(), FRAILTY, [
  { type: 'updateElement', elementId: URGENT, patch: { status: 'planned', plannedFor: 'Q1 2027' } },
]);
const draft = journeyOf(state, FRAILTY).draft;

function show(elementId: string, send = recordingSend().send) {
  const element = draft.elements[elementId];
  if (element === undefined) throw new Error('Expected the element.');
  renderVisualPanel(
    state,
    FRAILTY,
    { selection: elementEntity(element), send },
    fakePictures().services,
  );
  return userEvent.setup();
}

const section = () => screen.getByRole('region', { name: 'Status' });
const select = () => within(section()).getByRole('combobox', { name: 'Status' });
const plannedFor = () => within(section()).queryByRole('textbox', { name: 'Planned for' });
const save = () => within(section()).getByRole('button', { name: 'Save status' });

describe('Status', () => {
  it('lists the six statuses, Live first, with the step’s chosen and what it means', () => {
    show(ASK);

    expect(
      within(select())
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toStrictEqual(['Live', 'Proposed', 'Planned', 'Built', 'At risk', 'Retired']);
    expect(select()).toHaveValue('live');
    expect(select()).toHaveAccessibleDescription('In use today.');
    expect(plannedFor()).toBeNull();
    expect(save()).toBeDisabled();
  });

  it('sends the status chosen, once saved', async () => {
    const { send, calls } = recordingSend();
    const user = show(ASK, send);

    await user.selectOptions(select(), 'At risk');
    expect(select()).toHaveAccessibleDescription('In use, but failing or under strain.');
    expect(calls).toStrictEqual([]);
    await user.click(save());

    expect(calls).toStrictEqual([
      [{ type: 'updateElement', elementId: ASK, patch: { status: 'atRisk' } }],
    ]);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
  });

  it('asks when it is planned for once Planned is chosen, and sends both', async () => {
    const { send, calls } = recordingSend();
    const user = show(ASK, send);

    await user.selectOptions(select(), 'Planned');
    const field = plannedFor();
    if (field === null) throw new Error('Expected Planned for.');
    expect(field).toHaveAccessibleDescription('When it should be in use, such as "Q1 2027".');
    await user.type(field, ' Q2 2027 ');
    await user.click(save());

    expect(calls).toStrictEqual([
      [
        {
          type: 'updateElement',
          elementId: ASK,
          patch: { status: 'planned', plannedFor: 'Q2 2027' },
        },
      ],
    ]);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
  });

  it('shows a planned step’s date, and changes the date alone', async () => {
    const { send, calls } = recordingSend();
    const user = show(URGENT, send);

    expect(select()).toHaveValue('planned');
    expect(plannedFor()).toHaveValue('Q1 2027');
    const field = plannedFor();
    if (field === null) throw new Error('Expected Planned for.');
    await user.clear(field);
    await user.type(field, 'Q3 2027');
    await user.click(save());

    expect(calls).toStrictEqual([
      [{ type: 'updateElement', elementId: URGENT, patch: { plannedFor: 'Q3 2027' } }],
    ]);
  });

  it.each([
    ['Live', { status: null }],
    ['Built', { status: 'built' }],
    ['Retired', { status: 'retired' }],
  ] as const)('moves a planned step to %s, the model taking the date off', async (label, patch) => {
    const { send, calls } = recordingSend();
    const user = show(URGENT, send);

    await user.selectOptions(select(), label);
    expect(plannedFor()).toBeNull();
    await user.click(save());

    expect(calls).toStrictEqual([[{ type: 'updateElement', elementId: URGENT, patch }]]);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
  });

  it('keeps the date to 40 characters, sending nothing', async () => {
    const { send, calls } = recordingSend();
    const user = show(URGENT, send);
    const field = plannedFor();
    if (field === null) throw new Error('Expected Planned for.');
    fireEvent.change(field, { target: { value: 'd'.repeat(41) } });
    await user.click(save());

    expect(calls).toStrictEqual([]);
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription(
      /^Keep when it is planned for to 40 characters or fewer\./,
    );
  });

  it('shows the server’s message', async () => {
    const user = show(ASK, recordingSend({ ok: false, message: 'The step is gone.' }).send);
    await user.selectOptions(select(), 'Built');
    await user.click(save());
    expect(within(section()).getByRole('alert')).toHaveTextContent('The step is gone.');
  });

  it('read-only, says the status in words, the date after a planned one, at risk in red', () => {
    const urgent = draft.elements[URGENT];
    const ask = draft.elements[ASK];
    if (urgent === undefined || ask === undefined) throw new Error('Expected the elements.');
    const view = render(<StatusSection element={urgent} send={recordingSend().send} readOnly />);
    expect(section()).toHaveTextContent('Planned · Q1 2027');
    expect(within(section()).queryAllByRole('combobox')).toHaveLength(0);
    expect(within(section()).queryAllByRole('button')).toHaveLength(0);
    view.unmount();

    render(
      <StatusSection element={{ ...ask, status: 'atRisk' }} send={recordingSend().send} readOnly />,
    );
    expect(within(section()).getByText('At risk')).toHaveAttribute('data-status', 'atRisk');
  });
});
