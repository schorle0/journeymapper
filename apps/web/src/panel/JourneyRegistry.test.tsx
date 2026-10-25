import { seedId } from '@journeymapper/seed';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { bareSeedWorkspace } from '../test/seed-state';
import { CastSection } from './CastSection';
import { journeyOf, recordingSend, rejection } from './test-kit';
import { TouchpointRegistry } from './TouchpointRegistry';
import {
  AMARA,
  fakePictures,
  GRACE,
  renderVisualPanel,
  testId,
  withVisual,
} from './visual-test-kit';

// The journey panel's registries (VISUAL-CONTRACT 5.5): the touchpoints, each with its kind, how
// many steps place it, Edit and Remove (which can't be pressed while a step places it, and says
// where); and the cast, each member's name and role, with the look as JSON under Advanced.

const FRAILTY = seedId('journey.frailty');
const ASK = seedId('element.ask-for-help');
const FIRST_CALL = seedId('element.take-the-first-call');

const LINE = testId(50);
const LETTER = testId(51);

const state = withVisual(bareSeedWorkspace(), FRAILTY, [
  { type: 'addCastMember', member: GRACE },
  { type: 'addCastMember', member: AMARA },
  { type: 'addTouchpoint', touchpoint: { id: LINE, name: 'Link worker line', kind: 'channel' } },
  {
    type: 'addTouchpoint',
    touchpoint: { id: LETTER, name: 'Discharge letter', kind: 'document', ownerRole: 'Ward clerk' },
  },
  { type: 'updateElement', elementId: ASK, patch: { touchpointIds: [LINE] } },
  { type: 'updateElement', elementId: FIRST_CALL, patch: { touchpointIds: [LINE] } },
]);
const draft = journeyOf(state, FRAILTY).draft;

function show(send = recordingSend().send) {
  renderVisualPanel(state, FRAILTY, { send }, fakePictures().services);
  return userEvent.setup();
}

const registry = () => screen.getByRole('region', { name: 'Touchpoints' });
const cast = () => screen.getByRole('region', { name: 'Cast' });
const editForm = () => screen.getByRole('form', { name: /^Edit the touchpoint/ });
const itemOf = (id: string) => {
  const found = registry().querySelector(`[data-touchpoint-id="${id}"]`);
  if (!(found instanceof HTMLElement)) throw new Error(`Expected the touchpoint ${id}.`);
  return found;
};

describe('Journey panel: the touchpoint registry', () => {
  it('sits in the journey panel, after Checks', () => {
    show();
    const headings = screen
      .getAllByRole('heading', { level: 3 })
      .map((heading) => heading.textContent);
    expect(headings.indexOf('Touchpoints')).toBe(headings.indexOf('Checks') + 1);
    expect(headings.indexOf('Cast')).toBe(headings.indexOf('Touchpoints') + 1);
  });

  it('lists each by name with its kind and how many steps place it', () => {
    show();

    const list = within(registry()).getByRole('list', { name: "The journey's touchpoints" });
    const names = Array.from(list.querySelectorAll('.jm-registry__name')).map(
      (name) => name.textContent,
    );
    expect(names).toStrictEqual(['Discharge letter', 'Link worker line']);
    expect(itemOf(LINE)).toHaveTextContent('Channel · Used on 2 steps');
    expect(itemOf(LETTER)).toHaveTextContent('Document · Not used on any step');
    expect(itemOf(LINE).querySelector('svg')).toHaveAttribute('data-kind', 'channel');
  });

  it('can’t remove one in use, and says where, while still letting the focus reach it', async () => {
    const { send, calls } = recordingSend();
    const user = show(send);

    const remove = within(itemOf(LINE)).getByRole('button', { name: 'Remove: Link worker line' });
    expect(remove).toHaveAttribute('aria-disabled', 'true');
    expect(remove).not.toBeDisabled();
    expect(remove).toHaveAccessibleDescription(
      'Used on "Ask for help" and "Take the first call". Take it off those steps first.',
    );
    await user.click(remove);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls).toStrictEqual([]);
  });

  it('removes one not in use, once confirmed', async () => {
    const { send, calls } = recordingSend();
    const user = show(send);

    const remove = within(itemOf(LETTER)).getByRole('button', { name: 'Remove: Discharge letter' });
    expect(remove).not.toHaveAttribute('aria-disabled');
    await user.click(remove);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAccessibleName('Remove "Discharge letter"?');
    await user.click(within(dialog).getByRole('button', { name: 'Remove touchpoint' }));

    expect(calls).toStrictEqual([[{ type: 'removeTouchpoint', touchpointId: LETTER }]]);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
  });

  it('edits one: its name, kind, description and owner, sending only what changed', async () => {
    const { send, calls } = recordingSend();
    const user = show(send);

    await user.click(
      within(itemOf(LETTER)).getByRole('button', { name: 'Edit: Discharge letter' }),
    );
    const form = screen.getByRole('form', { name: 'Edit the touchpoint Discharge letter' });
    const name = within(form).getByRole('textbox', { name: 'Name' });
    expect(name).toHaveFocus();
    expect(within(form).getByRole('combobox', { name: 'Kind' })).toHaveValue('document');
    expect(within(form).getByRole('textbox', { name: 'Owner' })).toHaveValue('Ward clerk');

    await user.type(
      within(form).getByRole('textbox', { name: 'Touchpoint description' }),
      'What the ward sends home.',
    );
    await user.clear(within(form).getByRole('textbox', { name: 'Owner' }));
    await user.click(within(form).getByRole('button', { name: 'Save touchpoint' }));

    expect(calls).toStrictEqual([
      [
        {
          type: 'updateTouchpoint',
          touchpointId: LETTER,
          patch: { description: 'What the ward sends home.', ownerRole: null },
        },
      ],
    ]);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
    expect(screen.queryByRole('form', { name: /^Edit the touchpoint/ })).toBeNull();
  });

  it('refuses a name another touchpoint has, focusing it, and sends nothing', async () => {
    const { send, calls } = recordingSend();
    const user = show(send);

    await user.click(
      within(itemOf(LETTER)).getByRole('button', { name: 'Edit: Discharge letter' }),
    );
    const name = within(editForm()).getByRole('textbox', { name: 'Name' });
    await user.clear(name);
    await user.type(name, 'LINK worker line');
    await user.click(within(editForm()).getByRole('button', { name: 'Save touchpoint' }));

    expect(calls).toStrictEqual([]);
    expect(name).toHaveFocus();
    expect(name).toHaveAccessibleDescription(
      'The journey already has a touchpoint called "Link worker line". Choose another name.',
    );
  });

  it('closes an edit with nothing changed, or with Esc, sending nothing, the focus back on Edit', async () => {
    const { send, calls } = recordingSend();
    const user = show(send);

    await user.click(within(itemOf(LINE)).getByRole('button', { name: 'Edit: Link worker line' }));
    await user.click(within(editForm()).getByRole('button', { name: 'Save touchpoint' }));
    expect(
      within(itemOf(LINE)).getByRole('button', { name: 'Edit: Link worker line' }),
    ).toHaveFocus();

    await user.click(within(itemOf(LINE)).getByRole('button', { name: 'Edit: Link worker line' }));
    fireEvent.keyDown(within(editForm()).getByRole('textbox', { name: 'Name' }), { key: 'Escape' });
    expect(screen.queryByRole('form', { name: /^Edit the touchpoint/ })).toBeNull();
    expect(calls).toStrictEqual([]);
  });

  it('says there are none yet in a journey without touchpoints', () => {
    renderVisualPanel(bareSeedWorkspace(), FRAILTY, {}, fakePictures().services);
    expect(within(registry()).getByText(/^No touchpoints yet\./)).toBeInTheDocument();
  });

  it('read-only, lists them with nothing to press', () => {
    render(<TouchpointRegistry snapshot={draft} send={recordingSend().send} readOnly />);
    expect(within(registry()).getAllByRole('listitem')).toHaveLength(2);
    expect(within(registry()).queryAllByRole('button')).toHaveLength(0);
  });
});

describe('Journey panel: the cast', () => {
  const memberForm = (name: string) => screen.getByRole('form', { name: `Cast member: ${name}` });

  it('lists each member by name, with their name and role to change and the look under Advanced', () => {
    show();

    const forms = within(cast()).getAllByRole('form');
    expect(forms.map((form) => form.getAttribute('aria-label'))).toStrictEqual([
      'Cast member: Amara',
      'Cast member: Grace',
    ]);
    const grace = memberForm('Grace');
    expect(within(grace).getByRole('textbox', { name: 'Name' })).toHaveValue('Grace');
    expect(within(grace).getByRole('textbox', { name: 'Role' })).toHaveValue('Older person');
    const advanced = grace.querySelector('details');
    expect(advanced).not.toHaveAttribute('open');
    expect(advanced?.querySelector('summary')).toHaveTextContent('Advanced');
    const look = within(grace).getByRole('textbox', { name: 'Look (JSON)', hidden: true });
    expect(JSON.parse((look as HTMLTextAreaElement).value)).toStrictEqual(GRACE.look);
    expect(within(grace).getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('saves a new name and role as one updateCastMember', async () => {
    const { send, calls } = recordingSend();
    const user = show(send);
    const grace = memberForm('Grace');

    await user.clear(within(grace).getByRole('textbox', { name: 'Role' }));
    await user.type(within(grace).getByRole('textbox', { name: 'Role' }), ' Grandmother ');
    await user.click(within(grace).getByRole('button', { name: 'Save' }));

    expect(calls).toStrictEqual([
      [{ type: 'updateCastMember', memberId: GRACE.id, patch: { role: 'Grandmother' } }],
    ]);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
  });

  it('saves a new look, checked as JSON first', async () => {
    const { send, calls } = recordingSend();
    const user = show(send);
    const grace = memberForm('Grace');
    const advanced = grace.querySelector('details');
    if (advanced === null) throw new Error('Expected Advanced.');
    await user.click(within(advanced).getByText('Advanced'));
    const look = within(grace).getByRole('textbox', { name: 'Look (JSON)' });

    fireEvent.change(look, { target: { value: '{ "build": ' } });
    await user.click(within(grace).getByRole('button', { name: 'Save' }));
    expect(calls).toStrictEqual([]);
    expect(look).toHaveAttribute('aria-invalid', 'true');
    expect(look).toHaveAccessibleDescription(/^This isn't JSON yet: /);
    expect(look).toHaveFocus();

    const next = { ...GRACE.look, build: 'medium' };
    fireEvent.change(look, { target: { value: JSON.stringify(next) } });
    await user.click(within(grace).getByRole('button', { name: 'Save' }));
    expect(calls).toStrictEqual([
      [{ type: 'updateCastMember', memberId: GRACE.id, patch: { look: next } }],
    ]);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
  });

  it('opens Advanced to show a problem with the look', async () => {
    const user = show();
    const grace = memberForm('Grace');
    fireEvent.change(within(grace).getByRole('textbox', { name: 'Look (JSON)', hidden: true }), {
      target: { value: '[]' },
    });
    await user.click(within(grace).getByRole('button', { name: 'Save' }));

    expect(grace.querySelector('details')).toHaveAttribute('open');
    expect(within(grace).getByRole('textbox', { name: 'Look (JSON)' })).toHaveAccessibleDescription(
      /^A look is a JSON object, between \{ and \}\./,
    );
  });

  it('asks for a name and a role before sending', async () => {
    const { send, calls } = recordingSend();
    const user = show(send);
    const amara = memberForm('Amara');
    await user.clear(within(amara).getByRole('textbox', { name: 'Name' }));
    await user.click(within(amara).getByRole('button', { name: 'Save' }));

    expect(calls).toStrictEqual([]);
    expect(within(amara).getByRole('textbox', { name: 'Name' })).toHaveAccessibleDescription(
      'Give them a name.',
    );
  });

  it('resets to what is stored', async () => {
    const user = show();
    const amara = memberForm('Amara');
    await user.type(within(amara).getByRole('textbox', { name: 'Name' }), ' B.');
    await user.click(within(amara).getByRole('button', { name: 'Reset' }));
    expect(within(amara).getByRole('textbox', { name: 'Name' })).toHaveValue('Amara');
    expect(within(amara).getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('says there is no one yet in a journey without a cast', () => {
    renderVisualPanel(bareSeedWorkspace(), FRAILTY, {}, fakePictures().services);
    expect(within(cast()).getByText(/^No one is in the cast yet\./)).toBeInTheDocument();
  });

  it('read-only, lists each member’s name and role with nothing to change', () => {
    render(<CastSection snapshot={draft} send={recordingSend().send} readOnly />);
    expect(cast()).toHaveTextContent('AmaraDaughter and carer');
    expect(within(cast()).queryAllByRole('textbox')).toHaveLength(0);
    expect(within(cast()).queryAllByRole('button')).toHaveLength(0);
  });
});
