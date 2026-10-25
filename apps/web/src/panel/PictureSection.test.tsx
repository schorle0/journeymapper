import type { WorkspaceState } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { PictureServicesProvider } from '../pictures';
import { bareSeedWorkspace } from '../test/seed-state';
import { CLAUDE_CAN_DRAW, PictureSection } from './PictureSection';
import {
  elementEntity,
  elementTitled,
  journeyOf,
  pendingSend,
  recordingSend,
  rejection,
} from './test-kit';
import { recipeText, starterRecipe } from './visual';
import {
  fakePictures,
  GRACE,
  IMAGE_ID,
  renderVisualPanel,
  ROUTINES_DESCRIPTION,
  routinesRecipe,
  settlePictures,
  watchDigests,
  withVisual,
} from './visual-test-kit';
import type { FakePictureOptions } from './visual-test-kit';

// The element panel's Picture (VISUAL-CONTRACT 5.5): adding an image (uploaded, then described
// before it is set), writing or editing a scene's recipe (checked live by the kit, saved only when
// it can be drawn), changing the description, and taking the picture off (asking first). Each
// change is one `updateElement`, which the model accepts.

watchDigests();

const FRAILTY = seedId('journey.frailty');
const ROUTINES = seedId('element.keep-up-daily-routines');
const FIRST_CALL = seedId('element.take-the-first-call');

const withCast = withVisual(bareSeedWorkspace(), FRAILTY, [
  { type: 'addCastMember', member: GRACE },
]);
const withScene = withVisual(withCast, FRAILTY, [
  {
    type: 'updateElement',
    elementId: ROUTINES,
    patch: {
      picture: { kind: 'scene', recipe: routinesRecipe(), description: ROUTINES_DESCRIPTION },
    },
  },
]);
const draft = (state: WorkspaceState) => journeyOf(state, FRAILTY).draft;
const routines = () => elementTitled(draft(withScene), 'Keep up daily routines');
const firstCall = () => elementTitled(draft(withCast), 'Take the first call');

function show(
  state: WorkspaceState,
  elementId: string,
  send = recordingSend().send,
  options: FakePictureOptions = {},
) {
  const fake = fakePictures(options);
  const element = draft(state).elements[elementId];
  if (element === undefined) throw new Error('Expected the element.');
  const view = renderVisualPanel(
    state,
    FRAILTY,
    { selection: elementEntity(element), send },
    fake.services,
  );
  return { ...fake, view, user: userEvent.setup() };
}

const section = () => screen.getByRole('region', { name: 'Picture' });
const inSection = () => within(section());
const fileInput = (): HTMLInputElement => {
  const input = section().querySelector('input[type="file"]');
  if (!(input instanceof HTMLInputElement)) throw new Error('Expected the file input.');
  return input;
};
const form = (name: string) => screen.getByRole('form', { name });

/** Opens the picture's `···` menu and chooses an item in it. */
async function fromMenu(user: ReturnType<typeof userEvent.setup>, item: string): Promise<void> {
  await user.click(inSection().getByRole('button', { name: 'More for the picture' }));
  await user.click(screen.getByRole('menuitem', { name: item }));
}

/** Lets the frames finish: their render keys, then the server, the queue and the drawing. */
async function flush(): Promise<void> {
  await act(async () => {
    await settlePictures();
  });
}

function png(name = 'grace.png', type = 'image/png'): File {
  return new File(['png bytes'], name, { type });
}

describe('Picture: without a picture', () => {
  it('shows a muted box with Add an image and Describe a scene, and says Claude can draw one', () => {
    show(withCast, FIRST_CALL);

    expect(inSection().getByText('No picture')).toBeInTheDocument();
    expect(inSection().getByRole('button', { name: 'Add an image' })).toBeEnabled();
    expect(inSection().getByRole('button', { name: 'Describe a scene' })).toBeEnabled();
    expect(inSection().getByText(CLAUDE_CAN_DRAW)).toBeInTheDocument();
    expect(CLAUDE_CAN_DRAW).toContain('draw_pictures');
    expect(fileInput()).toHaveAttribute('accept', 'image/png,image/jpeg,image/webp');
    expect(fileInput()).toHaveAttribute('tabindex', '-1');
  });

  it('comes first in the element panel, before the fields', () => {
    show(withCast, FIRST_CALL);
    const fields = screen.getByRole('form', { name: 'Edit element' });
    expect(
      section().compareDocumentPosition(fields) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});

describe('Picture: adding an image', () => {
  it('uploads the file, then asks for the description before it sets the picture', async () => {
    const { send, calls } = recordingSend();
    const { uploaded, user } = show(withCast, FIRST_CALL, send);
    const file = png();

    await user.click(inSection().getByRole('button', { name: 'Add an image' }));
    await user.upload(fileInput(), file);
    await flush();

    expect(uploaded).toStrictEqual([{ body: file, type: 'image/png' }]);
    expect(calls).toStrictEqual([]);
    const describe = form('Describe the image');
    expect(describe.querySelector('img')).toHaveAttribute('src', `/api/pictures/${IMAGE_ID}`);
    expect(describe.querySelector('img')).toHaveAttribute('alt', '');
    const field = within(describe).getByRole('textbox', { name: 'Picture description' });
    expect(field).toHaveFocus();
    expect(field).toBeRequired();

    // The description is required: nothing is sent without one.
    await user.click(within(describe).getByRole('button', { name: 'Use this image' }));
    expect(calls).toStrictEqual([]);
    expect(field).toHaveAccessibleDescription(
      /^Describe what the picture shows\. Say what the image shows/,
    );
    expect(field).toHaveFocus();

    await user.type(field, '  Grace answers the phone in her kitchen. ');
    await user.click(within(describe).getByRole('button', { name: 'Use this image' }));

    expect(calls).toStrictEqual([
      [
        {
          type: 'updateElement',
          elementId: FIRST_CALL,
          patch: {
            picture: {
              kind: 'image',
              imageId: IMAGE_ID,
              description: 'Grace answers the phone in her kitchen.',
            },
          },
        },
      ],
    ]);
    expect(rejection(draft(withCast), calls[0] ?? [])).toBeNull();
    expect(screen.queryByRole('form', { name: 'Describe the image' })).toBeNull();
  });

  it.each([
    ['a JPEG', 'image/jpeg'],
    ['a WebP', 'image/webp'],
  ])('takes %s, sending its type', async (_name, type) => {
    const { uploaded, user } = show(withCast, FIRST_CALL);
    await user.upload(fileInput(), png('photo', type));
    await flush();
    expect(uploaded.map((each) => each.type)).toStrictEqual([type]);
  });

  it('refuses another type or a file over 5 MB before uploading anything', async () => {
    const { uploaded } = show(withCast, FIRST_CALL);

    fireEvent.change(fileInput(), { target: { files: [png('anim.gif', 'image/gif')] } });
    await flush();
    expect(inSection().getByRole('alert')).toHaveTextContent('Choose a PNG, JPEG or WebP image.');

    const big = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' });
    fireEvent.change(fileInput(), { target: { files: [big] } });
    await flush();
    expect(inSection().getByRole('alert')).toHaveTextContent('Choose an image of 5 MB or less.');
    expect(uploaded).toStrictEqual([]);
    expect(screen.queryByRole('form', { name: 'Describe the image' })).toBeNull();
  });

  it('shows the server’s message when the upload fails, and asks for nothing', async () => {
    const { user } = show(withCast, FIRST_CALL, recordingSend().send, {
      upload: {
        ok: false,
        error: { status: 400, code: 'BAD_REQUEST', message: 'The image is larger than 5 MiB.' },
      },
    });

    await user.upload(fileInput(), png());
    await flush();

    expect(inSection().getByRole('alert')).toHaveTextContent('The image is larger than 5 MiB.');
    expect(screen.queryByRole('form', { name: 'Describe the image' })).toBeNull();
    expect(inSection().getByRole('button', { name: 'Add an image' })).toBeEnabled();
  });

  it('says it is adding while the upload is on its way', async () => {
    let answer: (value: unknown) => void = () => undefined;
    const fake = fakePictures();
    fake.services.uploadPicture = () =>
      new Promise((resolve) => {
        answer = resolve as (value: unknown) => void;
      });
    const element = firstCall();
    renderVisualPanel(withCast, FRAILTY, { selection: elementEntity(element) }, fake.services);

    fireEvent.change(fileInput(), { target: { files: [png()] } });
    await flush();
    expect(inSection().getByRole('button', { name: 'Adding…' })).toBeDisabled();
    expect(inSection().getByRole('button', { name: 'Describe a scene' })).toBeDisabled();

    await act(async () => {
      answer({ ok: true, value: { id: IMAGE_ID } });
      await Promise.resolve();
    });
    expect(form('Describe the image')).toBeInTheDocument();
  });

  it('cancels with Cancel or Esc, setting nothing', async () => {
    const { send, calls } = recordingSend();
    const { user } = show(withCast, FIRST_CALL, send);

    await user.upload(fileInput(), png());
    await flush();
    await user.click(within(form('Describe the image')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('form', { name: 'Describe the image' })).toBeNull();

    await user.upload(fileInput(), png());
    await flush();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('form', { name: 'Describe the image' })).toBeNull();
    expect(calls).toStrictEqual([]);
  });

  it('shows the server’s refusal in the form and keeps what was typed', async () => {
    const { user } = show(
      withCast,
      FIRST_CALL,
      recordingSend({ ok: false, message: 'There is no image with that id.' }).send,
    );
    await user.upload(fileInput(), png());
    await flush();
    const field = within(form('Describe the image')).getByRole('textbox', {
      name: 'Picture description',
    });
    await user.type(field, 'Grace on the phone.');
    await user.click(screen.getByRole('button', { name: 'Use this image' }));

    expect(within(form('Describe the image')).getByRole('alert')).toHaveTextContent(
      'There is no image with that id.',
    );
    expect(field).toHaveValue('Grace on the phone.');
  });
});

describe('Picture: describing a scene', () => {
  it('starts from a kitchen with the first cast member, which the kit says it can draw', async () => {
    const { user } = show(withCast, FIRST_CALL);

    await user.click(inSection().getByRole('button', { name: 'Describe a scene' }));

    const scene = form('Describe a scene');
    const recipe = within(scene).getByRole('textbox', { name: 'Recipe (JSON)' });
    expect(recipe).toHaveValue(recipeText(starterRecipe([GRACE])));
    expect(recipe).toHaveFocus();
    expect(recipe).toHaveAttribute('spellcheck', 'false');
    expect(within(scene).getByText('The kit can draw this scene.')).toBeInTheDocument();
    expect(inSection().getByRole('button', { name: 'Describe a scene' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('checks the recipe live, and saves it only when the kit can draw it', async () => {
    const { send, calls } = recordingSend();
    const { user } = show(withCast, FIRST_CALL, send);
    await user.click(inSection().getByRole('button', { name: 'Describe a scene' }));
    const scene = form('Describe a scene');
    const recipe = within(scene).getByRole('textbox', { name: 'Recipe (JSON)' });
    const save = () => within(scene).getByRole('button', { name: 'Save the scene' });

    fireEvent.change(recipe, { target: { value: '{ "v": 1,' } });
    expect(within(scene).getByText("The kit can't draw this yet:")).toBeInTheDocument();
    expect(within(scene).getByText(/^This isn't JSON yet: /)).toBeInTheDocument();
    expect(save()).toBeDisabled();

    const moon = { ...routinesRecipe(), setting: { kind: 'moon' } };
    fireEvent.change(recipe, { target: { value: JSON.stringify(moon) } });
    expect(
      within(scene).getByText(/^Unknown setting "moon"\. The kit knows: /),
    ).toBeInTheDocument();
    expect(save()).toBeDisabled();
    // The verdict is read out as it changes.
    expect(scene.querySelector('.jm-scene-check')).toHaveAttribute('aria-live', 'polite');

    fireEvent.change(recipe, { target: { value: recipeText(routinesRecipe()) } });
    expect(within(scene).getByText('The kit can draw this scene.')).toBeInTheDocument();
    expect(save()).toBeEnabled();

    // The description is required too.
    await user.click(save());
    expect(calls).toStrictEqual([]);
    const description = within(scene).getByRole('textbox', { name: 'Picture description' });
    expect(description).toHaveAttribute('aria-invalid', 'true');

    await user.type(description, ROUTINES_DESCRIPTION);
    await user.click(save());
    expect(calls).toStrictEqual([
      [
        {
          type: 'updateElement',
          elementId: FIRST_CALL,
          patch: {
            picture: { kind: 'scene', recipe: routinesRecipe(), description: ROUTINES_DESCRIPTION },
          },
        },
      ],
    ]);
    expect(rejection(draft(withCast), calls[0] ?? [])).toBeNull();
  });

  it('lists at most three of the kit’s problems', async () => {
    const { user } = show(withCast, FIRST_CALL);
    await user.click(inSection().getByRole('button', { name: 'Describe a scene' }));
    const bad = {
      v: 1,
      setting: { kind: 'kitchen' },
      people: [
        { who: 'nobody', at: 'nowhere' },
        { who: 'someone', at: 'elsewhere' },
      ],
      props: [{ kind: 'unicorn' }],
    };
    fireEvent.change(screen.getByRole('textbox', { name: 'Recipe (JSON)' }), {
      target: { value: JSON.stringify(bad) },
    });
    const items = within(form('Describe a scene')).getAllByRole('listitem');
    expect(items).toHaveLength(3);
  });

  it('closes with Cancel or Esc and sends nothing', async () => {
    const { send, calls } = recordingSend();
    const { user } = show(withCast, FIRST_CALL, send);
    await user.click(inSection().getByRole('button', { name: 'Describe a scene' }));
    await user.click(within(form('Describe a scene')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('form', { name: 'Describe a scene' })).toBeNull();

    await user.click(inSection().getByRole('button', { name: 'Describe a scene' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('form', { name: 'Describe a scene' })).toBeNull();
    expect(calls).toStrictEqual([]);
  });

  it('disables its buttons while the scene is on its way', async () => {
    const pending = pendingSend();
    const { user } = show(withCast, FIRST_CALL, pending.send);
    await user.click(inSection().getByRole('button', { name: 'Describe a scene' }));
    await user.type(screen.getByRole('textbox', { name: 'Picture description' }), 'Grace.');
    await user.click(screen.getByRole('button', { name: 'Save the scene' }));

    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    expect(within(form('Describe a scene')).getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await act(async () => {
      pending.release();
      await Promise.resolve();
    });
    expect(pending.calls).toHaveLength(1);
  });
});

describe('Picture: with a scene', () => {
  it('shows the picture with its description, where it came from, and its actions', async () => {
    const { user } = show(withScene, ROUTINES);
    await flush();

    expect(inSection().getByRole('img', { name: ROUTINES_DESCRIPTION })).toBeInTheDocument();
    expect(inSection().getByText(ROUTINES_DESCRIPTION, { selector: 'p' })).toHaveClass(
      'jm-picture-panel__description',
    );
    expect(inSection().getByText(/^Drawn from a scene\./)).toBeInTheDocument();
    // As the mock-up has them: the two links under the picture, the rest behind `···`.
    expect(
      inSection()
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label') ?? button.textContent),
    ).toStrictEqual(['More for the picture', 'Edit the scene', 'Use an image instead']);
    expect(inSection().queryByRole('textbox')).toBeNull();

    await user.click(inSection().getByRole('button', { name: 'More for the picture' }));
    expect(
      within(screen.getByRole('menu'))
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toStrictEqual(['Edit the description', 'Remove the picture']);
  });

  it('edits the scene: the recipe as JSON, and the description, saved as one command', async () => {
    const { send, calls } = recordingSend();
    const { user } = show(withScene, ROUTINES, send);
    await user.click(inSection().getByRole('button', { name: 'Edit the scene' }));

    const scene = form('Edit the scene');
    const recipe = within(scene).getByRole('textbox', { name: 'Recipe (JSON)' });
    // The stored recipe, two spaces in, whatever order the model keeps its keys in.
    const stored = routines().picture;
    expect(recipe).toHaveValue(
      recipeText(stored?.kind === 'scene' ? stored.recipe : routinesRecipe()),
    );
    expect(JSON.parse((recipe as HTMLTextAreaElement).value)).toStrictEqual(routinesRecipe());
    const description = within(scene).getByRole('textbox', { name: 'Picture description' });
    expect(description).toHaveValue(ROUTINES_DESCRIPTION);
    // The menu waits while a form is open.
    expect(inSection().getByRole('button', { name: 'More for the picture' })).toBeDisabled();

    const evening = { ...routinesRecipe(), setting: { kind: 'kitchen', light: 'evening' } };
    fireEvent.change(recipe, { target: { value: JSON.stringify(evening) } });
    await user.click(within(scene).getByRole('button', { name: 'Save the scene' }));

    expect(calls).toStrictEqual([
      [
        {
          type: 'updateElement',
          elementId: ROUTINES,
          patch: { picture: { kind: 'scene', recipe: evening, description: ROUTINES_DESCRIPTION } },
        },
      ],
    ]);
    expect(rejection(draft(withScene), calls[0] ?? [])).toBeNull();
  });

  it('sends nothing when the scene is saved unchanged, and closes', async () => {
    const { send, calls } = recordingSend();
    const { user } = show(withScene, ROUTINES, send);
    await user.click(inSection().getByRole('button', { name: 'Edit the scene' }));
    await user.click(screen.getByRole('button', { name: 'Save the scene' }));

    expect(calls).toStrictEqual([]);
    expect(screen.queryByRole('form', { name: 'Edit the scene' })).toBeNull();
  });

  it('changes the description alone, trimmed, from the menu, and closes', async () => {
    const { send, calls } = recordingSend();
    const { user } = show(withScene, ROUTINES, send);

    await fromMenu(user, 'Edit the description');
    const field = within(form('Picture description')).getByRole('textbox', {
      name: 'Picture description',
    });
    expect(field).toHaveFocus();
    expect(field).toHaveValue(ROUTINES_DESCRIPTION);
    expect(inSection().queryByText(ROUTINES_DESCRIPTION, { selector: 'p' })).toBeNull();

    await user.clear(field);
    await user.type(field, 'Grace by her window. ');
    await user.click(
      within(form('Picture description')).getByRole('button', { name: 'Save description' }),
    );
    expect(calls).toStrictEqual([
      [
        {
          type: 'updateElement',
          elementId: ROUTINES,
          patch: {
            picture: {
              kind: 'scene',
              recipe: routinesRecipe(),
              description: 'Grace by her window.',
            },
          },
        },
      ],
    ]);
    expect(rejection(draft(withScene), calls[0] ?? [])).toBeNull();
    expect(screen.queryByRole('form', { name: 'Picture description' })).toBeNull();
  });

  it('sends nothing for the same description, and closes with Cancel or Esc', async () => {
    const { send, calls } = recordingSend();
    const { user } = show(withScene, ROUTINES, send);

    await fromMenu(user, 'Edit the description');
    await user.type(screen.getByRole('textbox', { name: 'Picture description' }), '  ');
    await user.click(screen.getByRole('button', { name: 'Save description' }));
    expect(screen.queryByRole('form', { name: 'Picture description' })).toBeNull();
    expect(inSection().getByRole('button', { name: 'More for the picture' })).toHaveFocus();

    await fromMenu(user, 'Edit the description');
    await user.click(within(form('Picture description')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('form', { name: 'Picture description' })).toBeNull();

    await fromMenu(user, 'Edit the description');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('form', { name: 'Picture description' })).toBeNull();
    expect(inSection().getByRole('button', { name: 'More for the picture' })).toHaveFocus();
    expect(calls).toStrictEqual([]);
  });

  it('asks for a description when it is emptied', async () => {
    const { send, calls } = recordingSend();
    const { user } = show(withScene, ROUTINES, send);
    await fromMenu(user, 'Edit the description');
    const field = screen.getByRole('textbox', { name: 'Picture description' });
    await user.clear(field);
    await user.type(field, ' ');
    await user.click(screen.getByRole('button', { name: 'Save description' }));

    expect(calls).toStrictEqual([]);
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription(/^Describe what the picture shows\./);
  });

  it('uses an image instead: uploaded and described, it replaces the scene', async () => {
    const { send, calls } = recordingSend();
    const { user } = show(withScene, ROUTINES, send);
    await user.click(inSection().getByRole('button', { name: 'Use an image instead' }));
    await user.upload(fileInput(), png());
    await flush();
    await user.type(screen.getByRole('textbox', { name: 'Picture description' }), 'A photo.');
    await user.click(screen.getByRole('button', { name: 'Use this image' }));

    expect(calls).toStrictEqual([
      [
        {
          type: 'updateElement',
          elementId: ROUTINES,
          patch: { picture: { kind: 'image', imageId: IMAGE_ID, description: 'A photo.' } },
        },
      ],
    ]);
  });

  it('removes the picture once confirmed, and not on Cancel', async () => {
    const { send, calls } = recordingSend();
    const { user } = show(withScene, ROUTINES, send);

    await fromMenu(user, 'Remove the picture');
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAccessibleName('Remove the picture?');
    expect(dialog).toHaveAccessibleDescription(
      'This takes the picture off "Keep up daily routines". You can undo this.',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(calls).toStrictEqual([]);
    expect(inSection().getByRole('button', { name: 'More for the picture' })).toHaveFocus();

    await fromMenu(user, 'Remove the picture');
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove picture' }),
    );
    expect(calls).toStrictEqual([
      [{ type: 'updateElement', elementId: ROUTINES, patch: { picture: null } }],
    ]);
    expect(rejection(draft(withScene), calls[0] ?? [])).toBeNull();
  });

  it('shows why when the removal is refused', async () => {
    const { user } = show(
      withScene,
      ROUTINES,
      recordingSend({ ok: false, message: 'The journey has moved on.' }).send,
    );
    await fromMenu(user, 'Remove the picture');
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove picture' }),
    );

    expect(inSection().getByRole('alert')).toHaveTextContent('The journey has moved on.');
  });
});

describe('Picture: with an image', () => {
  const withImage = withVisual(withCast, FRAILTY, [
    {
      type: 'updateElement',
      elementId: FIRST_CALL,
      patch: { picture: { kind: 'image', imageId: IMAGE_ID, description: 'The duty desk.' } },
    },
  ]);

  it('says it is an image someone added, and offers another image but no scene to edit', () => {
    show(withImage, FIRST_CALL);

    expect(inSection().getByRole('img', { name: 'The duty desk.' })).toHaveAttribute(
      'src',
      `/api/pictures/${IMAGE_ID}`,
    );
    expect(inSection().getByText(/^An image someone added\./)).toBeInTheDocument();
    expect(inSection().queryByRole('button', { name: 'Edit the scene' })).toBeNull();
    expect(inSection().getByRole('button', { name: 'Use another image' })).toBeEnabled();
  });
});

describe('Picture: read-only', () => {
  function readOnly(state: WorkspaceState, id: string) {
    const fake = fakePictures();
    const snapshot = draft(state);
    const element = snapshot.elements[id];
    if (element === undefined) throw new Error('Expected the element.');
    render(
      <PictureServicesProvider services={fake.services}>
        <PictureSection
          element={element}
          snapshot={snapshot}
          send={recordingSend().send}
          readOnly
        />
      </PictureServicesProvider>,
    );
  }

  it('shows the picture and its description, with nothing to press or type in', async () => {
    readOnly(withScene, ROUTINES);
    await flush();

    expect(inSection().getByRole('img', { name: ROUTINES_DESCRIPTION })).toBeInTheDocument();
    expect(inSection().getByText(ROUTINES_DESCRIPTION, { selector: 'p' })).toBeInTheDocument();
    expect(inSection().queryAllByRole('button')).toHaveLength(0);
    expect(inSection().queryAllByRole('textbox')).toHaveLength(0);
    expect(section().querySelector('input')).toBeNull();
  });

  it('says there is no picture yet, offering nothing', () => {
    readOnly(withCast, FIRST_CALL);

    expect(inSection().getByText('No picture yet.')).toBeInTheDocument();
    expect(inSection().queryAllByRole('button')).toHaveLength(0);
  });
});
