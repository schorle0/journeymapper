import { encodeUlid } from '@journeymapper/model';
import type { Id } from '@journeymapper/model';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { ReleaseForm } from './ReleaseForm.js';
import type { ReleaseFormProps, ReleaseInput } from './ReleaseForm.js';
import type { ActionResult } from './types.js';

// The form that proposes releasing the draft (DECISION-CONTRACT 6.2): its words, its checks, the
// exact input it sends, a server's refusal and the busy state.

const JOURNEY: Id = encodeUlid(2_000, Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 7]));
const JOURNEY_NAME = 'Frailty pathway, end to end (demo)';

/** A promise the test settles by hand, to hold the form in its busy state. */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function setup(onFileRelease?: ReleaseFormProps['onFileRelease']) {
  const file = vi.fn<(input: ReleaseInput) => Promise<ActionResult>>(
    onFileRelease ?? (() => Promise.resolve({ ok: true })),
  );
  const result = render(
    <ReleaseForm
      journeyId={JOURNEY}
      journeyName={JOURNEY_NAME}
      versionNumber={2}
      onFileRelease={file}
    />,
  );
  return { ...result, file, user: userEvent.setup() };
}

function titleField(): HTMLElement {
  return screen.getByRole('textbox', { name: 'Title' });
}

function whyField(): HTMLElement {
  return screen.getByRole('textbox', { name: 'Why' });
}

function fileButton(): HTMLElement {
  return screen.getByRole('button', { name: /^(File proposal|Filing…)$/ });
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

describe('ReleaseForm: what it says', () => {
  it('is a form named by its heading, with the line about what the draft holds', () => {
    setup();
    const form = screen.getByRole('form', { name: 'Propose releasing the draft' });
    expect(within(form).getByRole('heading', { level: 3 })).toHaveTextContent(
      'Propose releasing the draft',
    );
    expect(
      within(form).getByText(`The draft of ${JOURNEY_NAME} has changes not in version 2.`),
    ).toBeInTheDocument();
  });

  it('has a Title field with Release the draft changes in it, and an empty Why', () => {
    setup();
    expect(titleField()).toHaveValue('Release the draft changes');
    expect(whyField()).toHaveValue('');
    expect(titleField()).toBeRequired();
    expect(whyField()).toBeRequired();
    expect(screen.getByRole('button', { name: 'File proposal' })).toBeEnabled();
  });

  it('shows no problem and no error before anything is sent', () => {
    setup();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(titleField()).not.toHaveAttribute('aria-invalid');
    expect(whyField()).not.toHaveAttribute('aria-invalid');
  });
});

describe('ReleaseForm: the checks', () => {
  it('asks for why when it is blank, and sends nothing', async () => {
    const { file, user } = setup();
    await user.click(fileButton());

    expect(screen.getByText('Write why the draft should be released.')).toBeInTheDocument();
    expect(whyField()).toHaveAttribute('aria-invalid', 'true');
    expect(titleField()).not.toHaveAttribute('aria-invalid');
    expect(screen.queryByText('Give the proposal a title.')).not.toBeInTheDocument();
    expect(file).not.toHaveBeenCalled();
  });

  it('treats a why of only spaces and new lines as blank', async () => {
    const { file, user } = setup();
    await user.type(whyField(), '   {Enter}  ');
    await user.click(fileButton());
    expect(screen.getByText('Write why the draft should be released.')).toBeInTheDocument();
    expect(file).not.toHaveBeenCalled();
  });

  it('asks for a title when it is blank or only spaces', async () => {
    const { file, user } = setup();
    await user.clear(titleField());
    await user.type(whyField(), 'Because it is reviewed.');
    await user.click(fileButton());
    expect(screen.getByText('Give the proposal a title.')).toBeInTheDocument();
    expect(titleField()).toHaveAttribute('aria-invalid', 'true');

    await user.type(titleField(), '   ');
    await user.click(fileButton());
    expect(screen.getByText('Give the proposal a title.')).toBeInTheDocument();
    expect(file).not.toHaveBeenCalled();
  });

  it('says both problems at once, each under its own field', async () => {
    const { file, user } = setup();
    await user.clear(titleField());
    await user.click(fileButton());
    const alerts = screen.getAllByRole('alert').map((alert) => alert.textContent);
    expect(alerts).toStrictEqual([
      'Give the proposal a title.',
      'Write why the draft should be released.',
    ]);
    expect(file).not.toHaveBeenCalled();
  });

  it('refuses a title of 121 characters and takes one of 120', async () => {
    const { file, user } = setup();
    await user.type(whyField(), 'Because.');
    await user.clear(titleField());
    await user.click(titleField());
    await user.paste('t'.repeat(121));
    await user.click(fileButton());
    expect(screen.getByText('Keep the title to 120 characters or fewer.')).toBeInTheDocument();
    expect(file).not.toHaveBeenCalled();

    await user.clear(titleField());
    await user.paste('t'.repeat(120));
    await user.click(fileButton());
    expect(file).toHaveBeenCalledTimes(1);
    expect(file.mock.calls[0]?.[0].title).toBe('t'.repeat(120));
  });

  it('counts a title after trimming it', async () => {
    const { file, user } = setup();
    await user.type(whyField(), 'Because.');
    await user.clear(titleField());
    await user.paste(`  ${'t'.repeat(120)}  `);
    await user.click(fileButton());
    expect(file).toHaveBeenCalledTimes(1);
  });

  it('clears a field’s problem as soon as the person edits that field', async () => {
    const { user } = setup();
    await user.clear(titleField());
    await user.click(fileButton());
    expect(screen.getAllByRole('alert')).toHaveLength(2);

    await user.type(titleField(), 'A');
    expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toStrictEqual([
      'Write why the draft should be released.',
    ]);
    expect(titleField()).not.toHaveAttribute('aria-invalid');

    await user.type(whyField(), 'B');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('ReleaseForm: filing', () => {
  it('sends the journey, the title and why, trimmed, and nothing more', async () => {
    const { file, user } = setup();
    await user.clear(titleField());
    await user.type(titleField(), '  Release the reviewed checklist ');
    await user.type(whyField(), ' Two coordinators reviewed it.  ');
    await user.click(fileButton());

    expect(file).toHaveBeenCalledTimes(1);
    expect(file.mock.calls[0]?.[0]).toStrictEqual({
      journeyId: JOURNEY,
      title: 'Release the reviewed checklist',
      rationale: 'Two coordinators reviewed it.',
    });
  });

  it('sends the prefilled title when the person leaves it as it is', async () => {
    const { file, user } = setup();
    await user.type(whyField(), 'The draft is ready.');
    await user.click(fileButton());
    expect(file.mock.calls[0]?.[0]).toStrictEqual({
      journeyId: JOURNEY,
      title: 'Release the draft changes',
      rationale: 'The draft is ready.',
    });
  });

  it('files with Enter in the title field', async () => {
    const { file, user } = setup();
    await user.type(whyField(), 'The draft is ready.');
    await user.click(titleField());
    await user.keyboard('{Enter}');
    expect(file).toHaveBeenCalledTimes(1);
  });

  it('empties the form after filing, and does nothing else', async () => {
    const { file, user } = setup();
    await user.clear(titleField());
    await user.type(titleField(), 'Something else');
    await user.type(whyField(), 'Because.');
    await user.click(fileButton());

    expect(file).toHaveBeenCalledTimes(1);
    expect(titleField()).toHaveValue('Release the draft changes');
    expect(whyField()).toHaveValue('');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(fileButton()).toHaveTextContent('File proposal');
    expect(fileButton()).toBeEnabled();
  });

  it('shows the server’s message as it is, keeps what was typed, and lets the person try again', async () => {
    const message = 'The draft has nothing to release: it is the same as version 2.';
    const { file, user } = setup(() => Promise.resolve({ ok: false, message }));
    await user.clear(titleField());
    await user.type(titleField(), 'My title');
    await user.type(whyField(), 'My reason');
    await user.click(fileButton());

    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(titleField()).toHaveValue('My title');
    expect(whyField()).toHaveValue('My reason');
    expect(fileButton()).toBeEnabled();

    // The message goes when the person edits, and a second try sends again.
    await user.type(whyField(), '!');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await user.click(fileButton());
    expect(file).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('alert')).toHaveTextContent(message);
  });

  it('shows a thrown error’s message, or its own words when nothing says why', async () => {
    const { user } = setup(() => Promise.reject(new Error('The network dropped.')));
    await user.type(whyField(), 'Because.');
    await user.click(fileButton());
    expect(screen.getByRole('alert')).toHaveTextContent('The network dropped.');
    cleanup();

    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
    const second = setup(() => Promise.reject('nope'));
    await second.user.type(whyField(), 'Because.');
    await second.user.click(fileButton());
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The proposal could not be filed. Try again.',
    );
  });
});

describe('ReleaseForm: while filing', () => {
  it('says Filing… and disables the button until the answer comes', async () => {
    const pending = deferred<ActionResult>();
    const { user } = setup(() => pending.promise);
    await user.type(whyField(), 'Because.');
    await user.click(fileButton());

    expect(fileButton()).toHaveTextContent('Filing…');
    expect(fileButton()).toBeDisabled();

    await act(async () => {
      pending.resolve({ ok: true });
      await pending.promise;
    });
    expect(fileButton()).toHaveTextContent('File proposal');
    expect(fileButton()).toBeEnabled();
  });

  it('sends once when the form is submitted again before the first answer', async () => {
    const pending = deferred<ActionResult>();
    const { file, user } = setup(() => pending.promise);
    await user.type(whyField(), 'Because.');
    await user.click(fileButton());
    // The disabled button can't be clicked, but a second submit can still arrive.
    fireEvent.submit(screen.getByRole('form', { name: 'Propose releasing the draft' }));
    expect(file).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.resolve({ ok: true });
      await pending.promise;
    });
  });

  it('says Filing… on a failed send too, until it fails', async () => {
    const pending = deferred<ActionResult>();
    const { user } = setup(() => pending.promise);
    await user.type(whyField(), 'Because.');
    await user.click(fileButton());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await act(async () => {
      pending.resolve({ ok: false, message: 'Not now.' });
      await pending.promise;
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Not now.');
    expect(fileButton()).toHaveTextContent('File proposal');
  });
});
