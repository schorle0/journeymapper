import type { WorkspaceState } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { mouthPath } from '../details';
import { bareSeedWorkspace } from '../test/seed-state';
import { FacePicker, FeelingSection } from './FeelingSection';
import { elementEntity, journeyOf, pendingSend, recordingSend, rejection } from './test-kit';
import { fakePictures, renderVisualPanel, withVisual } from './visual-test-kit';

// The element panel's Feeling (VISUAL-CONTRACT 5.5), in person lanes only: five faces as a radio
// group, the word (required), their words and what it rests on, each save one `updateElement`.

const FRAILTY = seedId('journey.frailty');
const ROUTINES = seedId('element.keep-up-daily-routines');
const ASK = seedId('element.ask-for-help');
const FIRST_CALL = seedId('element.take-the-first-call');

const felt = withVisual(bareSeedWorkspace(), FRAILTY, [
  {
    type: 'updateElement',
    elementId: ROUTINES,
    patch: {
      feeling: { score: 1, word: 'Content', quote: 'I like my mornings.', basis: 'qualitative' },
    },
  },
]);
const draft = journeyOf(felt, FRAILTY).draft;

function show(elementId: string, send = recordingSend().send, state: WorkspaceState = felt) {
  const element = journeyOf(state, FRAILTY).draft.elements[elementId];
  if (element === undefined) throw new Error('Expected the element.');
  renderVisualPanel(
    state,
    FRAILTY,
    { selection: elementEntity(element), send },
    fakePictures().services,
  );
  return userEvent.setup();
}

const section = () => screen.getByRole('region', { name: 'Feeling' });
const faces = () =>
  within(section()).getByRole('radiogroup', { name: 'How does the person feel?' });
const face = (name: string) => within(faces()).getByRole('radio', { name });
const NAMES = ['Very bad', 'Bad', 'Neutral', 'Good', 'Very good'];

describe('Feeling: where it shows', () => {
  it('is in the panel of a step in a person lane, after the fields', () => {
    show(ASK);
    const fields = screen.getByRole('form', { name: 'Edit element' });
    expect(
      fields.compareDocumentPosition(section()) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('isn’t in the panel of a step in any other lane', () => {
    show(FIRST_CALL);
    expect(screen.queryByRole('region', { name: 'Feeling' })).toBeNull();
  });
});

describe('Feeling: the five faces', () => {
  it('are a required radio group, Very bad to Very good, none chosen to begin with', () => {
    show(ASK);

    expect(faces()).toHaveAttribute('aria-required', 'true');
    const radios = within(faces()).getAllByRole('radio');
    expect(radios.map((radio) => radio.getAttribute('value'))).toStrictEqual([
      '-2',
      '-1',
      '0',
      '1',
      '2',
    ]);
    expect(NAMES.map((name) => face(name))).toStrictEqual(radios);
    for (const radio of radios) {
      expect(radio).not.toBeChecked();
    }
  });

  it('are drawn as the mock-up draws them: the mouth by the score, red at Bad and below', () => {
    show(ASK);
    const options = faces().querySelectorAll('.jm-faces__option');
    expect(options).toHaveLength(5);
    [-2, -1, 0, 1, 2].forEach((score, index) => {
      const option = options[index];
      const svg = option?.querySelector('svg');
      expect(svg).toHaveAttribute('data-score', String(score));
      expect(svg).toHaveAttribute('aria-hidden', 'true');
      expect(svg?.querySelector('.jm-face__mouth')).toHaveAttribute('d', mouthPath(score as -2));
      expect(option).toHaveAttribute('data-low', String(score <= -1));
      expect(svg?.classList.contains('jm-face--low')).toBe(score <= -1);
      expect(option).toHaveTextContent(NAMES[index] ?? '');
    });
    expect(mouthPath(2)).toBe('M-6.5 5.5 Q0 13.5 6.5 5.5');
    expect(mouthPath(-2)).toBe('M-6.5 5.5 Q0 -2.5 6.5 5.5');
  });

  it('show the step’s feeling chosen, its face filled', () => {
    show(ROUTINES);
    expect(face('Good')).toBeChecked();
    const option = face('Good').closest('.jm-faces__option');
    expect(option).toHaveAttribute('data-checked', 'true');
    expect(option?.querySelector('svg')).toHaveClass('jm-face--filled');
    expect(face('Neutral').closest('.jm-faces__option')?.querySelector('svg')).not.toHaveClass(
      'jm-face--filled',
    );
  });

  it('move with the arrow keys, choosing as they go, as one radio group', async () => {
    const user = show(ROUTINES);
    face('Good').focus();

    await user.keyboard('{ArrowRight}');
    expect(face('Very good')).toHaveFocus();
    expect(face('Very good')).toBeChecked();
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(face('Neutral')).toBeChecked();
    expect(face('Good')).not.toBeChecked();
    await user.keyboard('{ArrowDown}');
    expect(face('Good')).toBeChecked();
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(face('Bad')).toBeChecked();
    expect(
      within(faces())
        .getAllByRole('radio')
        .filter((radio) => (radio as HTMLInputElement).checked),
    ).toHaveLength(1);
  });

  it('share one name, so the browser keeps them one group with one stop in the tab order', () => {
    show(ASK);
    const names = new Set(
      within(faces())
        .getAllByRole('radio')
        .map((radio) => radio.getAttribute('name')),
    );
    expect(names.size).toBe(1);
    expect([...names][0]).not.toBe('');
  });

  it('can be disabled as one', () => {
    render(<FacePicker value="0" onChange={() => undefined} disabled />);
    for (const radio of screen.getAllByRole('radio')) {
      expect(radio).toBeDisabled();
    }
  });
});

describe('Feeling: saving and removing', () => {
  it('saves the face, the word, their words and its basis as one updateElement', async () => {
    const { send, calls } = recordingSend();
    const user = show(ASK, send);

    await user.click(face('Very bad'));
    await user.type(within(section()).getByRole('textbox', { name: 'Word' }), ' Anxious ');
    await user.type(
      within(section()).getByRole('textbox', { name: 'Their words' }),
      'I didn’t want to be a burden.',
    );
    await user.selectOptions(
      within(section()).getByRole('combobox', { name: 'What it rests on' }),
      'One account',
    );
    await user.click(within(section()).getByRole('button', { name: 'Save feeling' }));

    expect(calls).toStrictEqual([
      [
        {
          type: 'updateElement',
          elementId: ASK,
          patch: {
            feeling: {
              score: -2,
              word: 'Anxious',
              quote: 'I didn’t want to be a burden.',
              basis: 'anecdote',
            },
          },
        },
      ],
    ]);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
  });

  it('starts assumed, and lists what it can rest on in plain words', () => {
    show(ASK);
    const basis = within(section()).getByRole('combobox', { name: 'What it rests on' });
    expect(basis).toHaveValue('assumption');
    expect(
      within(basis)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toStrictEqual([
      'Assumed, not yet asked',
      'One account',
      'Interviews or observation',
      'Surveys or data',
      'Tested with people',
    ]);
  });

  it('asks for a face and a word before sending anything, the faces focused first', async () => {
    const { send, calls } = recordingSend();
    const user = show(ASK, send);

    await user.click(within(section()).getByRole('button', { name: 'Save feeling' }));

    expect(calls).toStrictEqual([]);
    expect(faces()).toHaveAttribute('aria-invalid', 'true');
    expect(faces()).toHaveAccessibleDescription('Choose how the person feels.');
    expect(face('Very bad')).toHaveFocus();
    const word = within(section()).getByRole('textbox', { name: 'Word' });
    expect(word).toHaveAccessibleDescription('Give the feeling a word, such as "Anxious".');

    // Choosing a face clears its own problem, and only its own.
    await user.click(face('Neutral'));
    expect(faces()).not.toHaveAttribute('aria-invalid');
    expect(word).toHaveAttribute('aria-invalid', 'true');
  });

  it('keeps the word to 40 characters and their words to 280', async () => {
    const { send, calls } = recordingSend();
    const user = show(ASK, send);
    await user.click(face('Bad'));
    fireEvent.change(within(section()).getByRole('textbox', { name: 'Word' }), {
      target: { value: 'w'.repeat(41) },
    });
    fireEvent.change(within(section()).getByRole('textbox', { name: 'Their words' }), {
      target: { value: 'q'.repeat(281) },
    });
    await user.click(within(section()).getByRole('button', { name: 'Save feeling' }));

    expect(calls).toStrictEqual([]);
    expect(within(section()).getByRole('textbox', { name: 'Word' })).toHaveFocus();
    expect(
      within(section()).getByRole('textbox', { name: 'Their words' }),
    ).toHaveAccessibleDescription(/^Keep their words to 280 characters or fewer\./);
  });

  it('shows the step’s feeling, and saves only a change', async () => {
    const { send, calls } = recordingSend();
    const user = show(ROUTINES, send);
    const save = within(section()).getByRole('button', { name: 'Save feeling' });

    expect(within(section()).getByRole('textbox', { name: 'Word' })).toHaveValue('Content');
    expect(within(section()).getByRole('textbox', { name: 'Their words' })).toHaveValue(
      'I like my mornings.',
    );
    expect(within(section()).getByRole('combobox', { name: 'What it rests on' })).toHaveValue(
      'qualitative',
    );
    expect(save).toBeDisabled();

    await user.click(face('Very good'));
    expect(save).toBeEnabled();
    await user.click(within(section()).getByRole('button', { name: 'Reset' }));
    expect(face('Good')).toBeChecked();
    expect(save).toBeDisabled();

    await user.clear(within(section()).getByRole('textbox', { name: 'Their words' }));
    await user.click(save);
    expect(calls).toStrictEqual([
      [
        {
          type: 'updateElement',
          elementId: ROUTINES,
          patch: { feeling: { score: 1, word: 'Content', basis: 'qualitative' } },
        },
      ],
    ]);
  });

  it('removes the feeling with one updateElement', async () => {
    const { send, calls } = recordingSend();
    const user = show(ROUTINES, send);

    await user.click(within(section()).getByRole('button', { name: 'Remove the feeling' }));

    expect(calls).toStrictEqual([
      [{ type: 'updateElement', elementId: ROUTINES, patch: { feeling: null } }],
    ]);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
  });

  it('offers no Remove for a step without a feeling', () => {
    show(ASK);
    expect(within(section()).queryByRole('button', { name: 'Remove the feeling' })).toBeNull();
  });

  it('shows the server’s message, keeps what was typed, and disables its buttons in flight', async () => {
    const pending = pendingSend();
    const user = show(ROUTINES, pending.send);
    await user.click(face('Neutral'));
    await user.click(within(section()).getByRole('button', { name: 'Save feeling' }));

    expect(within(section()).getByRole('button', { name: 'Saving…' })).toBeDisabled();
    expect(within(section()).getByRole('button', { name: 'Remove the feeling' })).toBeDisabled();
    await act(async () => {
      pending.release({ ok: false, message: 'The step has moved on.' });
      await Promise.resolve();
    });
    expect(within(section()).getByRole('alert')).toHaveTextContent('The step has moved on.');
    expect(face('Neutral')).toBeChecked();
  });
});

describe('Feeling: read-only', () => {
  it('shows the face, the word and score, their words and its basis, and nothing to change', () => {
    const element = draft.elements[ROUTINES];
    if (element === undefined) throw new Error('Expected the element.');
    render(<FeelingSection element={element} send={recordingSend().send} readOnly />);

    expect(within(section()).getByText('Content, good (+1)')).toBeInTheDocument();
    expect(within(section()).getByText('“I like my mornings.”')).toBeInTheDocument();
    expect(within(section()).getByText('Rests on: Interviews or observation')).toBeInTheDocument();
    expect(section().querySelector('svg.jm-face--filled')).toHaveAttribute('data-score', '1');
    expect(within(section()).queryAllByRole('radio')).toHaveLength(0);
    expect(within(section()).queryAllByRole('button')).toHaveLength(0);
    expect(within(section()).queryAllByRole('textbox')).toHaveLength(0);
  });

  it('draws an assumed feeling hollow, and says when there is none', () => {
    const assumed = withVisual(felt, FRAILTY, [
      {
        type: 'updateElement',
        elementId: ASK,
        patch: { feeling: { score: -1, word: 'Worried', basis: 'assumption' } },
      },
    ]);
    const ask = journeyOf(assumed, FRAILTY).draft.elements[ASK];
    const plain = draft.elements[ASK];
    if (ask === undefined || plain === undefined) throw new Error('Expected the element.');
    const view = render(<FeelingSection element={ask} send={recordingSend().send} readOnly />);
    expect(section().querySelector('svg')).not.toHaveClass('jm-face--filled');
    expect(section().querySelector('svg')).toHaveClass('jm-face--low');
    expect(within(section()).getByText('Rests on: Assumed, not yet asked')).toBeInTheDocument();
    view.unmount();

    render(<FeelingSection element={plain} send={recordingSend().send} readOnly />);
    expect(within(section()).getByText('No feeling recorded yet.')).toBeInTheDocument();
  });
});
