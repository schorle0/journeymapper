import type { LayoutEntity, WorkspaceState } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { bareSeedWorkspace } from '../test/seed-state';
import { recipeText } from './visual';
import {
  fakePictures,
  fakeServer,
  GRACE,
  IMAGE_ID,
  ROUTINES_DESCRIPTION,
  routinesRecipe,
  settlePictures,
  watchDigests,
  StorePanel,
  testId,
  withVisual,
} from './visual-test-kit';

// M8's sections in the panel over the app's real workspace store (VISUAL-CONTRACT 5.5): each
// action is one write through `store.send`, the panel shows the state the store fetches after
// it, and the store's undo and redo take the action back and do it again, as the server's log
// does. Pictures come from stubbed services, so nothing reaches a server or a worker.

watchDigests();

const FRAILTY = seedId('journey.frailty');
const ROUTINES = seedId('element.keep-up-daily-routines');
const ASK = seedId('element.ask-for-help');
const LINE = testId(70);

const base = withVisual(bareSeedWorkspace(), FRAILTY, [
  { type: 'addCastMember', member: GRACE },
  { type: 'addTouchpoint', touchpoint: { id: LINE, name: 'Link worker line', kind: 'channel' } },
]);

const element = (elementId: string): LayoutEntity => ({ kind: 'element', elementId });

/** Lets the frames finish: their render keys, then the server, the queue and the drawing. */
async function flush(): Promise<void> {
  await act(async () => {
    await settlePictures();
  });
}

async function setup(selection: LayoutEntity | null, state: WorkspaceState = base) {
  const server = fakeServer(state);
  await act(async () => {
    await server.store.refresh();
  });
  const pictures = fakePictures();
  render(
    <StorePanel
      store={server.store}
      journeyId={FRAILTY}
      selection={selection}
      pictures={pictures.services}
    />,
  );
  await flush();
  const undo = async () => {
    await act(async () => {
      await server.store.undo(FRAILTY);
    });
    await flush();
  };
  const redo = async () => {
    await act(async () => {
      await server.store.redo(FRAILTY);
    });
    await flush();
  };
  return { server, pictures, user: userEvent.setup(), undo, redo };
}

const region = (name: string) => screen.getByRole('region', { name });
const draftOf = (state: WorkspaceState) => {
  const journey = state.journeys[FRAILTY];
  if (journey === undefined) throw new Error('Expected the journey.');
  return journey.draft;
};

describe('M8’s sections through the store: one write each, undone and redone', () => {
  it('an image: uploaded, described, set, shown; then undone and redone', async () => {
    const { server, user, undo, redo } = await setup(element(ASK));
    const picture = () => region('Picture');

    await user.upload(
      picture().querySelector<HTMLInputElement>('input[type="file"]') ??
        document.createElement('input'),
      new File(['png'], 'grace.png', { type: 'image/png' }),
    );
    await flush();
    await user.type(
      screen.getByRole('textbox', { name: 'Picture description' }),
      'Grace on the phone.',
    );
    await user.click(screen.getByRole('button', { name: 'Use this image' }));
    await flush();

    expect(server.sent).toStrictEqual([
      [
        {
          type: 'updateElement',
          elementId: ASK,
          patch: {
            picture: { kind: 'image', imageId: IMAGE_ID, description: 'Grace on the phone.' },
          },
        },
      ],
    ]);
    expect(within(picture()).getByRole('img', { name: 'Grace on the phone.' })).toHaveAttribute(
      'src',
      `/api/pictures/${IMAGE_ID}`,
    );
    // The form has gone; the focus is on the section's first action, not lost.
    expect(within(picture()).getByRole('button', { name: 'Use another image' })).toHaveFocus();

    await undo();
    expect(draftOf(server.state()).elements[ASK]?.picture).toBeUndefined();
    expect(within(picture()).getByText('No picture')).toBeInTheDocument();

    await redo();
    expect(within(picture()).getByRole('img', { name: 'Grace on the phone.' })).toBeInTheDocument();
  });

  it('a scene: written, saved, drawn; then removed, and the removal undone', async () => {
    const { server, pictures, user, undo } = await setup(element(ROUTINES));
    const picture = () => region('Picture');

    await user.click(within(picture()).getByRole('button', { name: 'Describe a scene' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Recipe (JSON)' }), {
      target: { value: recipeText(routinesRecipe()) },
    });
    await user.type(
      screen.getByRole('textbox', { name: 'Picture description' }),
      ROUTINES_DESCRIPTION,
    );
    await user.click(screen.getByRole('button', { name: 'Save the scene' }));
    await flush();

    expect(server.sent).toHaveLength(1);
    expect(pictures.drawn).toHaveLength(1);
    expect(within(picture()).getByRole('img', { name: ROUTINES_DESCRIPTION })).toHaveAttribute(
      'src',
      pictures.created[0],
    );
    expect(within(picture()).getByRole('button', { name: 'Edit the scene' })).toHaveFocus();

    await user.click(within(picture()).getByRole('button', { name: 'More for the picture' }));
    await user.click(screen.getByRole('menuitem', { name: 'Remove the picture' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove picture' }),
    );
    await flush();
    expect(server.sent.at(-1)).toStrictEqual([
      { type: 'updateElement', elementId: ROUTINES, patch: { picture: null } },
    ]);
    expect(within(picture()).getByText('No picture')).toBeInTheDocument();
    expect(within(picture()).getByRole('button', { name: 'Add an image' })).toHaveFocus();

    await undo();
    expect(within(picture()).getByRole('img', { name: ROUTINES_DESCRIPTION })).toBeInTheDocument();
    // The same drawing: nothing is drawn twice.
    expect(pictures.drawn).toHaveLength(1);
  });

  it('a feeling: saved, then removed; each undone', async () => {
    const { server, user, undo } = await setup(element(ROUTINES));
    const feeling = () => region('Feeling');

    await user.click(within(feeling()).getByRole('radio', { name: 'Very bad' }));
    await user.type(within(feeling()).getByRole('textbox', { name: 'Word' }), 'Anxious');
    await user.click(within(feeling()).getByRole('button', { name: 'Save feeling' }));
    await flush();
    expect(draftOf(server.state()).elements[ROUTINES]?.feeling).toStrictEqual({
      score: -2,
      word: 'Anxious',
      basis: 'assumption',
    });
    expect(within(feeling()).getByRole('radio', { name: 'Very bad' })).toBeChecked();
    expect(within(feeling()).getByRole('button', { name: 'Save feeling' })).toBeDisabled();

    await user.click(within(feeling()).getByRole('button', { name: 'Remove the feeling' }));
    await flush();
    expect(draftOf(server.state()).elements[ROUTINES]?.feeling).toBeUndefined();
    expect(within(feeling()).getByRole('radio', { name: 'Very bad' })).not.toBeChecked();

    await undo();
    expect(within(feeling()).getByRole('textbox', { name: 'Word' })).toHaveValue('Anxious');
    await undo();
    expect(draftOf(server.state()).elements[ROUTINES]?.feeling).toBeUndefined();
    expect(within(feeling()).getByRole('textbox', { name: 'Word' })).toHaveValue('');
    expect(server.sent).toHaveLength(2);
  });

  it('a status, planned for a date; undone', async () => {
    const { server, user, undo } = await setup(element(ASK));
    const status = () => region('Status');

    await user.selectOptions(within(status()).getByRole('combobox', { name: 'Status' }), 'Planned');
    await user.type(within(status()).getByRole('textbox', { name: 'Planned for' }), 'Q1 2027');
    await user.click(within(status()).getByRole('button', { name: 'Save status' }));
    await flush();
    expect(draftOf(server.state()).elements[ASK]).toMatchObject({
      status: 'planned',
      plannedFor: 'Q1 2027',
    });
    expect(within(status()).getByRole('button', { name: 'Save status' })).toBeDisabled();

    await undo();
    expect(within(status()).getByRole('combobox', { name: 'Status' })).toHaveValue('live');
    expect(within(status()).queryByRole('textbox', { name: 'Planned for' })).toBeNull();
  });

  it('a new touchpoint and its placing: one write, one undo takes back both', async () => {
    const { server, user, undo, redo } = await setup(element(ASK));
    const touchpoints = () => region('Touchpoints');

    await user.click(within(touchpoints()).getByRole('button', { name: 'Add a touchpoint' }));
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Touchpoint' }),
      'A new touchpoint',
    );
    await user.type(screen.getByRole('textbox', { name: 'Name' }), 'GP phone line');
    await user.click(
      within(screen.getByRole('form', { name: 'Add a touchpoint' })).getByRole('button', {
        name: 'Add a touchpoint',
      }),
    );
    await flush();
    expect(server.sent).toHaveLength(1);
    expect(server.sent[0]?.map((command) => command.type)).toStrictEqual([
      'addTouchpoint',
      'updateElement',
    ]);
    expect(touchpoints()).toHaveTextContent('GP phone line');

    await undo();
    expect(draftOf(server.state()).touchpoints).toStrictEqual({
      [LINE]: { id: LINE, name: 'Link worker line', kind: 'channel' },
    });
    expect(within(touchpoints()).getByText('No touchpoints yet.')).toBeInTheDocument();

    await redo();
    expect(touchpoints()).toHaveTextContent('GP phone line');
  });

  it('a touchpoint placed and taken off; each undone, the focus kept', async () => {
    const { user, undo } = await setup(element(ASK));
    const touchpoints = () => region('Touchpoints');

    await user.click(within(touchpoints()).getByRole('button', { name: 'Add a touchpoint' }));
    await user.click(
      within(screen.getByRole('form', { name: 'Add a touchpoint' })).getByRole('button', {
        name: 'Add a touchpoint',
      }),
    );
    await flush();
    expect(touchpoints()).toHaveTextContent('Link worker line');

    await user.click(
      within(touchpoints()).getByRole('button', { name: 'Take Link worker line off this step' }),
    );
    await flush();
    expect(within(touchpoints()).getByText('No touchpoints yet.')).toBeInTheDocument();
    expect(within(touchpoints()).getByRole('button', { name: 'Add a touchpoint' })).toHaveFocus();

    await undo();
    expect(touchpoints()).toHaveTextContent('Link worker line');
  });

  it('the registry and the cast in the journey panel; each undone', async () => {
    const { server, user, undo } = await setup(null);

    const registry = region('Touchpoints');
    await user.click(within(registry).getByRole('button', { name: 'Edit: Link worker line' }));
    const edit = screen.getByRole('form', { name: 'Edit the touchpoint Link worker line' });
    await user.type(within(edit).getByRole('textbox', { name: 'Owner' }), 'Link worker lead');
    await user.click(within(edit).getByRole('button', { name: 'Save touchpoint' }));
    await flush();
    expect(draftOf(server.state()).touchpoints?.[LINE]?.ownerRole).toBe('Link worker lead');
    expect(
      within(region('Touchpoints')).getByRole('button', { name: 'Edit: Link worker line' }),
    ).toHaveFocus();

    const grace = screen.getByRole('form', { name: 'Cast member: Grace' });
    await user.clear(within(grace).getByRole('textbox', { name: 'Role' }));
    await user.type(within(grace).getByRole('textbox', { name: 'Role' }), 'Grandmother');
    await user.click(within(grace).getByRole('button', { name: 'Save' }));
    await flush();
    expect(draftOf(server.state()).cast?.[GRACE.id]?.role).toBe('Grandmother');

    await undo();
    expect(
      within(screen.getByRole('form', { name: 'Cast member: Grace' })).getByRole('textbox', {
        name: 'Role',
      }),
    ).toHaveValue('Older person');
    await undo();
    expect(draftOf(server.state()).touchpoints?.[LINE]?.ownerRole).toBeUndefined();

    await user.click(
      within(region('Touchpoints')).getByRole('button', { name: 'Remove: Link worker line' }),
    );
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove touchpoint' }),
    );
    await flush();
    expect(within(region('Touchpoints')).getByText(/^No touchpoints yet\./)).toBeInTheDocument();
    await undo();
    expect(region('Touchpoints')).toHaveTextContent('Link worker line');
    expect(server.undos).toBe(3);
  });
});
