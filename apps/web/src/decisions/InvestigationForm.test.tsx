import { encodeUlid } from '@journeymapper/model';
import type { Id } from '@journeymapper/model';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { InvestigationForm } from './InvestigationForm.js';
import type { InvestigationFormProps } from './InvestigationForm.js';
import type { ActionResult, InvestigationInput } from './types.js';

// The form that opens an investigation (DECISION-CONTRACT 6.5): its fields and words, its checks,
// the exact input it sends, a server's refusal, the busy state and Escape.

function formId(n: number): Id {
  const random = new Uint8Array(10);
  random[9] = n;
  return encodeUlid(2_000, random);
}

const JOURNEY = formId(1);
const GAP = formId(2);
const ELEMENT = formId(3);

/** A promise the test settles by hand, to hold the form in its busy state. */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function setup(
  props: Partial<InvestigationFormProps> = {},
  onSubmit?: (input: InvestigationInput) => Promise<ActionResult>,
) {
  const submit = vi.fn<(input: InvestigationInput) => Promise<ActionResult>>(
    onSubmit ?? (() => Promise.resolve({ ok: true })),
  );
  const onCancel = vi.fn<() => void>();
  const outside = vi.fn<() => void>();
  const result = render(
    // A parent that hears every key, as the panel does for Escape.
    <div
      onKeyDown={(event) => {
        if (event.key === 'Escape') outside();
      }}
    >
      <InvestigationForm journeyId={JOURNEY} onSubmit={submit} onCancel={onCancel} {...props} />
    </div>,
  );
  return { ...result, submit, onCancel, outside, user: userEvent.setup() };
}

function hypothesisField(): HTMLElement {
  return screen.getByRole('textbox', { name: 'Hypothesis' });
}

function roleField(): HTMLElement {
  return screen.getByRole('textbox', { name: 'Owner role' });
}

function dueField(): HTMLInputElement {
  const field = screen.getByLabelText('Due date');
  if (!(field instanceof HTMLInputElement)) throw new Error('Expected an input.');
  return field;
}

function openButton(): HTMLElement {
  return screen.getByRole('button', { name: /^(Open investigation|Opening…)$/ });
}

let consoleError: MockInstance<typeof console.error>;
beforeEach(() => {
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  const errors = consoleError.mock.calls.map((call) => String(call[0]));
  vi.restoreAllMocks();
  expect(errors).toStrictEqual([]);
});

describe('InvestigationForm: what it says', () => {
  it('is a form named by its heading, with Hypothesis, Owner role and Due date', () => {
    setup();
    const form = screen.getByRole('form', { name: 'Open an investigation' });
    expect(within(form).getByRole('heading', { level: 3 })).toHaveTextContent(
      'Open an investigation',
    );
    expect(hypothesisField()).toHaveValue('');
    expect(roleField()).toHaveValue('');
    expect(dueField()).toHaveValue('');
    expect(dueField()).toHaveAttribute('type', 'date');
    expect(openButton()).toHaveTextContent('Open investigation');
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
  });

  it('requires the hypothesis and the owner role, but not the due date', () => {
    setup();
    expect(hypothesisField()).toBeRequired();
    expect(roleField()).toBeRequired();
    expect(dueField()).not.toBeRequired();
  });

  it('puts the cursor in the hypothesis, as it opens from a button', () => {
    setup();
    expect(hypothesisField()).toHaveFocus();
  });

  it('says what the investigation is about, when it is told', () => {
    setup({ context: 'Check medicines at home: moved in 2 branches' });
    expect(screen.getByText('Check medicines at home: moved in 2 branches')).toBeInTheDocument();
    cleanup();
    setup();
    expect(screen.queryByText(/moved in 2 branches/)).not.toBeInTheDocument();
  });

  it('shows no problem and no error before anything is sent', () => {
    setup();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('InvestigationForm: the checks', () => {
  it('asks for the hypothesis and the role when blank, each under its field, and sends nothing', async () => {
    const { submit, user } = setup();
    await user.type(hypothesisField(), '   ');
    await user.click(openButton());

    expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toStrictEqual([
      'Write the hypothesis to test.',
      'Give the role that owns the investigation.',
    ]);
    expect(hypothesisField()).toHaveAttribute('aria-invalid', 'true');
    expect(roleField()).toHaveAttribute('aria-invalid', 'true');
    expect(submit).not.toHaveBeenCalled();
  });

  it('asks for only what is missing', async () => {
    const { submit, user } = setup();
    await user.type(hypothesisField(), 'The pharmacist check cuts errors.');
    await user.click(openButton());
    expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toStrictEqual([
      'Give the role that owns the investigation.',
    ]);
    expect(hypothesisField()).not.toHaveAttribute('aria-invalid');

    await user.type(roleField(), 'Pharmacist');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(roleField()).not.toHaveAttribute('aria-invalid');
    expect(submit).not.toHaveBeenCalled();
  });

  it('refuses a hypothesis of 2,001 characters and takes one of 2,000', async () => {
    const { submit, user } = setup();
    await user.type(roleField(), 'Pharmacist');
    await user.click(hypothesisField());
    await user.paste('h'.repeat(2001));
    await user.click(openButton());
    expect(
      screen.getByText('Keep the hypothesis to 2,000 characters or fewer.'),
    ).toBeInTheDocument();
    expect(submit).not.toHaveBeenCalled();

    await user.clear(hypothesisField());
    await user.paste('h'.repeat(2000));
    await user.click(openButton());
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('refuses an owner role of 121 characters and takes one of 120', async () => {
    const { submit, user } = setup();
    await user.type(hypothesisField(), 'A hypothesis.');
    await user.click(roleField());
    await user.paste('r'.repeat(121));
    await user.click(openButton());
    expect(screen.getByText('Keep the owner role to 120 characters or fewer.')).toBeInTheDocument();
    expect(submit).not.toHaveBeenCalled();

    await user.clear(roleField());
    await user.paste('r'.repeat(120));
    await user.click(openButton());
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('counts both after trimming them', async () => {
    const { submit, user } = setup();
    await user.click(hypothesisField());
    await user.paste(` ${'h'.repeat(2000)} `);
    await user.click(roleField());
    await user.paste(` ${'r'.repeat(120)} `);
    await user.click(openButton());
    expect(submit).toHaveBeenCalledTimes(1);
  });
});

describe('InvestigationForm: opening', () => {
  it('sends the hypothesis, the role and the day at 00:00 UTC, with the gap and element', async () => {
    const { submit, user } = setup({ gapId: GAP, elementId: ELEMENT });
    await user.type(hypothesisField(), '  Moving the check cuts errors. ');
    await user.type(roleField(), ' Pharmacist  ');
    fireEvent.change(dueField(), { target: { value: '2026-11-03' } });
    await user.click(openButton());

    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0]?.[0]).toStrictEqual({
      journeyId: JOURNEY,
      gapId: GAP,
      elementId: ELEMENT,
      hypothesis: 'Moving the check cuts errors.',
      ownerRole: 'Pharmacist',
      dueAt: '2026-11-03T00:00:00.000Z',
    });
  });

  it('leaves out the due date, the gap and the element when there are none', async () => {
    const { submit, user } = setup();
    await user.type(hypothesisField(), 'A hypothesis.');
    await user.type(roleField(), 'Coordinator');
    await user.click(openButton());

    expect(submit.mock.calls[0]?.[0]).toStrictEqual({
      journeyId: JOURNEY,
      hypothesis: 'A hypothesis.',
      ownerRole: 'Coordinator',
    });
  });

  it('sends only the gap, or only the element, when it has only one', async () => {
    const withGap = setup({ gapId: GAP });
    await withGap.user.type(hypothesisField(), 'H');
    await withGap.user.type(roleField(), 'R');
    await withGap.user.click(openButton());
    expect(withGap.submit.mock.calls[0]?.[0]).toStrictEqual({
      journeyId: JOURNEY,
      gapId: GAP,
      hypothesis: 'H',
      ownerRole: 'R',
    });
    cleanup();

    const withElement = setup({ elementId: ELEMENT });
    await withElement.user.type(hypothesisField(), 'H');
    await withElement.user.type(roleField(), 'R');
    await withElement.user.click(openButton());
    expect(withElement.submit.mock.calls[0]?.[0]).toStrictEqual({
      journeyId: JOURNEY,
      elementId: ELEMENT,
      hypothesis: 'H',
      ownerRole: 'R',
    });
  });

  it('empties the form after opening, and calls nothing else', async () => {
    const { submit, onCancel, user } = setup();
    await user.type(hypothesisField(), 'A hypothesis.');
    await user.type(roleField(), 'Coordinator');
    fireEvent.change(dueField(), { target: { value: '2026-11-03' } });
    await user.click(openButton());

    expect(submit).toHaveBeenCalledTimes(1);
    expect(hypothesisField()).toHaveValue('');
    expect(roleField()).toHaveValue('');
    expect(dueField()).toHaveValue('');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('shows the server’s message as it is and keeps what was typed', async () => {
    const message = 'The gap is gone: its branches were merged.';
    const { submit, user } = setup({}, () => Promise.resolve({ ok: false, message }));
    await user.type(hypothesisField(), 'A hypothesis.');
    await user.type(roleField(), 'Coordinator');
    fireEvent.change(dueField(), { target: { value: '2026-11-03' } });
    await user.click(openButton());

    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(hypothesisField()).toHaveValue('A hypothesis.');
    expect(roleField()).toHaveValue('Coordinator');
    expect(dueField()).toHaveValue('2026-11-03');
    expect(openButton()).toBeEnabled();

    // Editing any field, the date too, takes the message away; a second try sends again.
    fireEvent.change(dueField(), { target: { value: '2026-11-04' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await user.click(openButton());
    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit.mock.calls[1]?.[0].dueAt).toBe('2026-11-04T00:00:00.000Z');
    expect(screen.getByRole('alert')).toHaveTextContent(message);
  });

  it('clears the due date by emptying it', async () => {
    const { submit, user } = setup();
    await user.type(hypothesisField(), 'H');
    await user.type(roleField(), 'R');
    fireEvent.change(dueField(), { target: { value: '2026-11-03' } });
    fireEvent.change(dueField(), { target: { value: '' } });
    await user.click(openButton());
    expect(submit.mock.calls[0]?.[0]).not.toHaveProperty('dueAt');
  });

  it('shows a thrown error’s message, or its own words when nothing says why', async () => {
    const first = setup({}, () => Promise.reject(new Error('The network dropped.')));
    await first.user.type(hypothesisField(), 'H');
    await first.user.type(roleField(), 'R');
    await first.user.click(openButton());
    expect(screen.getByRole('alert')).toHaveTextContent('The network dropped.');
    cleanup();

    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
    const second = setup({}, () => Promise.reject('nope'));
    await second.user.type(hypothesisField(), 'H');
    await second.user.type(roleField(), 'R');
    await second.user.click(openButton());
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The investigation could not be opened. Try again.',
    );
  });
});

describe('InvestigationForm: while opening', () => {
  it('says Opening… and disables both buttons until the answer comes', async () => {
    const pending = deferred<ActionResult>();
    const { user } = setup({}, () => pending.promise);
    await user.type(hypothesisField(), 'H');
    await user.type(roleField(), 'R');
    await user.click(openButton());

    expect(openButton()).toHaveTextContent('Opening…');
    expect(openButton()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();

    await act(async () => {
      pending.resolve({ ok: true });
      await pending.promise;
    });
    expect(openButton()).toHaveTextContent('Open investigation');
    expect(openButton()).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
  });

  it('sends once when the form is submitted again before the first answer', async () => {
    const pending = deferred<ActionResult>();
    const { submit, user } = setup({}, () => pending.promise);
    await user.type(hypothesisField(), 'H');
    await user.type(roleField(), 'R');
    await user.click(openButton());
    fireEvent.submit(screen.getByRole('form', { name: 'Open an investigation' }));
    expect(submit).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.resolve({ ok: true });
      await pending.promise;
    });
  });
});

describe('InvestigationForm: cancelling', () => {
  it('calls onCancel from the Cancel button, and sends nothing', async () => {
    const { submit, onCancel, user } = setup();
    await user.type(hypothesisField(), 'H');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(submit).not.toHaveBeenCalled();
  });

  it('cancels on Escape, without the panel around it hearing the key', () => {
    const { onCancel, outside } = setup();
    fireEvent.keyDown(hypothesisField(), { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(outside).not.toHaveBeenCalled();
  });

  it('doesn’t cancel on Escape while the investigation is on its way', async () => {
    const pending = deferred<ActionResult>();
    const { onCancel, outside, user } = setup({}, () => pending.promise);
    await user.type(hypothesisField(), 'H');
    await user.type(roleField(), 'R');
    await user.click(openButton());

    fireEvent.keyDown(roleField(), { key: 'Escape' });
    expect(onCancel).not.toHaveBeenCalled();
    expect(outside).not.toHaveBeenCalled();

    await act(async () => {
      pending.resolve({ ok: true });
      await pending.promise;
    });
  });

  it('leaves other keys alone', () => {
    const { onCancel } = setup();
    fireEvent.keyDown(hypothesisField(), { key: 'a' });
    fireEvent.keyDown(hypothesisField(), { key: 'Enter' });
    expect(onCancel).not.toHaveBeenCalled();
  });
});
