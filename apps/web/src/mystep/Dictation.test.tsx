import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { officialVersion } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { SEED_NOW, seedBranches, seedWorkspace } from '../test/seed-state.js';
import { AccountForm } from './AccountForm.js';
import { appendPhrase } from './dictation.js';
import type { SpeechRecognitionLike } from './dictation.js';
import { MyStep } from './MyStep.js';
import { createMyStepStore, stageNamed } from './test-kit.js';

// Dictating the account in My step (D47): the browser's speech recognition, replaced here by a fake
// that the tests drive by hand. The button and its note appear only where the browser has the API;
// a press starts and stops it; words being worked out show at the end of the box without joining
// the account, and final phrases do; each error says what happened; saving stops the listening.

// --- A recognizer the tests drive ----------------------------------------------------------------

/** What a result list holds: a phrase and whether it is final. */
interface Heard {
  text: string;
  final: boolean;
}

/** The part of the recognizer's `result` event the page reads, built from what was heard. */
function resultEvent(heard: readonly Heard[], resultIndex: number) {
  const results = heard.map((item) =>
    Object.assign([{ transcript: item.text }], { isFinal: item.final }),
  );
  return { resultIndex, results: Object.assign(results, {}) };
}

class FakeRecognition implements SpeechRecognitionLike {
  /** Every recognizer the page built, in order: none until someone presses the button. */
  static made: FakeRecognition[] = [];
  /** Makes the next `start()` throw, as a browser that won't listen does. */
  static failToStart = false;

  continuous = false;
  interimResults = false;
  lang = '';
  onresult: SpeechRecognitionLike['onresult'] = null;
  onerror: SpeechRecognitionLike['onerror'] = null;
  onend: SpeechRecognitionLike['onend'] = null;
  starts = 0;
  stops = 0;
  aborts = 0;

  constructor() {
    FakeRecognition.made.push(this);
  }

  start(): void {
    if (FakeRecognition.failToStart) {
      throw new Error('InvalidStateError');
    }
    this.starts += 1;
  }
  stop(): void {
    this.stops += 1;
  }
  abort(): void {
    this.aborts += 1;
  }

  /** The service sends what it heard: `resultIndex` is the first result that changed. */
  hear(heard: readonly Heard[], resultIndex = 0): void {
    act(() => {
      this.onresult?.(resultEvent(heard, resultIndex));
    });
  }
  /** The service fails. */
  fail(error: string): void {
    act(() => {
      this.onerror?.({ error });
    });
  }
  /** The service is done: after a stop, an error or silence. */
  end(): void {
    act(() => {
      this.onend?.();
    });
  }
}

const said = (text: string): Heard => ({ text, final: true });
const hearing = (text: string): Heard => ({ text, final: false });

/** The recognizer the last press built. */
function recognizer(): FakeRecognition {
  const last = FakeRecognition.made.at(-1);
  if (last === undefined) throw new Error('Expected a press to have built a recognizer.');
  return last;
}

/** Gives the browser a recognizer, under the name Chrome and Edge use or the standard one. */
function installRecognition(
  name: 'SpeechRecognition' | 'webkitSpeechRecognition' = 'SpeechRecognition',
) {
  vi.stubGlobal(name, FakeRecognition);
}

/**
 * The page's stylesheet, as written: jsdom applies no CSS, and Vitest empties imported CSS, so the
 * tests read its rules from the file. Vitest runs from the repo's root or from apps/web.
 */
const css = readFileSync(
  ['apps/web/src/mystep/MyStep.css', 'src/mystep/MyStep.css']
    .map((path) => resolve(process.cwd(), path))
    .find((path) => existsSync(path)) ?? 'MyStep.css',
  'utf8',
);

// --- The form on its own -------------------------------------------------------------------------

const NOTE =
  'Your browser turns speech into text using its speech service (Microsoft in Edge, Google in Chrome), only while the microphone is on.';

interface HarnessProps {
  readOnly?: boolean;
  saving?: boolean;
  onSave?: () => void;
}

/** The account form with the page's own state: the text in the box, and what the page holds. */
function Harness({ readOnly = false, saving = false, onSave = () => undefined }: HarnessProps) {
  const [role, setRole] = useState('Community nurse');
  const [text, setText] = useState('');
  return (
    <>
      <AccountForm
        role={role}
        text={text}
        onRole={setRole}
        onText={setText}
        problems={{}}
        saving={saving}
        onSave={onSave}
        messages={null}
        readOnly={readOnly}
      />
      {/* What the page would save: the account's text alone. */}
      <output data-testid="account">{text}</output>
    </>
  );
}

function renderForm(props: HarnessProps = {}) {
  const user = userEvent.setup();
  const view = render(<Harness {...props} />);
  return { ...view, user };
}

const box = () => screen.getByRole('textbox', { name: 'How it really works' });
const account = () => screen.getByTestId('account').textContent;
const dictate = () => screen.getByRole('button', { name: 'Dictate' });
const stopButton = () => screen.getByRole('button', { name: 'Stop dictating' });
const queryDictate = () => screen.queryByRole('button', { name: /dictat/i });
const liveRegion = () => {
  const found = document.querySelector('[aria-live="polite"]');
  if (found === null) throw new Error('Expected the polite live region.');
  return found;
};

let consoleError: MockInstance<typeof console.error>;
beforeEach(() => {
  FakeRecognition.made = [];
  FakeRecognition.failToStart = false;
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  // React reports updates outside act, bad props and keys through console.error.
  const errors = consoleError.mock.calls.map((call) => String(call[0]));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
  expect(errors).toStrictEqual([]);
});

describe('where the browser can and cannot recognise speech', () => {
  it('shows no button and no note without the API, and typing is as before', async () => {
    const { user } = renderForm();
    expect(queryDictate()).toBeNull();
    expect(screen.queryByText(NOTE)).toBeNull();
    expect(document.querySelector('[aria-live="polite"]')).toBeNull();
    await user.type(box(), 'We ring back twice.');
    expect(account()).toBe('We ring back twice.');
    expect(FakeRecognition.made).toHaveLength(0);
  });

  it.each(['SpeechRecognition', 'webkitSpeechRecognition'] as const)(
    'shows the button and the note once the browser has %s',
    (name) => {
      installRecognition(name);
      renderForm();
      expect(dictate()).toBeVisible();
      expect(screen.getByText(NOTE)).toBeVisible();
      expect(dictate()).toHaveAccessibleDescription(NOTE);
    },
  );

  it('builds no recognizer, and starts no listening, until a person presses the button', () => {
    installRecognition();
    renderForm();
    expect(FakeRecognition.made).toHaveLength(0);
  });

  it('shows neither the button nor the note where the form is read-only', () => {
    installRecognition();
    renderForm({ readOnly: true });
    expect(queryDictate()).toBeNull();
    expect(screen.queryByText(NOTE)).toBeNull();
    expect(box()).toHaveAttribute('readonly');
  });
});

describe('the button', () => {
  beforeEach(() => {
    installRecognition();
  });

  it('starts listening on a press and stops on the next, with focus staying on it', async () => {
    const { user } = renderForm();
    const button = dictate();
    expect(button).toHaveAttribute('aria-pressed', 'false');
    expect(button).toHaveTextContent('Dictate');

    await user.click(button);
    const listening = recognizer();
    expect(FakeRecognition.made).toHaveLength(1);
    expect(listening.starts).toBe(1);
    expect(listening.continuous).toBe(true);
    expect(listening.interimResults).toBe(true);
    // The same button, now saying what a press does, pressed, with the focus where it was.
    expect(stopButton()).toBe(button);
    expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(button).toHaveTextContent('Stop');
    expect(button).toHaveFocus();
    expect(liveRegion()).toHaveTextContent('Listening');
    // The note stays while listening.
    expect(screen.getByText(NOTE)).toBeVisible();

    await user.click(button);
    expect(listening.stops).toBe(1);
    expect(listening.aborts).toBe(0);
    expect(dictate()).toBe(button);
    expect(button).toHaveAttribute('aria-pressed', 'false');
    expect(button).toHaveFocus();
    expect(liveRegion()).toHaveTextContent('Stopped');
  });

  it('works from the keyboard', async () => {
    const { user } = renderForm();
    await user.tab();
    await user.tab();
    await user.tab();
    expect(dictate()).toHaveFocus();
    await user.keyboard(' ');
    expect(stopButton()).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(dictate()).toHaveFocus();
    expect(recognizer().stops).toBe(1);
  });

  it('listens for the browser’s language, else British English', async () => {
    const language = vi.spyOn(navigator, 'language', 'get');
    language.mockReturnValue('nb-NO');
    const { user } = renderForm();
    await user.click(dictate());
    expect(recognizer().lang).toBe('nb-NO');
    await user.click(stopButton());

    language.mockReturnValue('');
    await user.click(dictate());
    expect(recognizer().lang).toBe('en-GB');
  });

  it('is 44 px tall like every control on the page', () => {
    renderForm();
    expect(dictate().classList.contains('jm-mystep-target')).toBe(true);
    expect(css).toMatch(/\.jm-mystep-target \{\s*min-height: 44px;\s*\}/);
  });

  it('pulses only where motion is welcome, and sits still otherwise', async () => {
    const { user } = renderForm();
    await user.click(dictate());
    expect(document.querySelector('.jm-mystep-dictate__live')).not.toBeNull();
    // Every animation in the page's styles is inside the no-preference query.
    const animated = css.split('@media (prefers-reduced-motion: no-preference)');
    expect(animated).toHaveLength(2);
    expect(animated[0]).not.toMatch(/animation:/);
    expect(animated[1]).toMatch(/\.jm-mystep-dictate__live \{\s*animation: jm-mystep-listening/);
  });
});

describe('the words', () => {
  beforeEach(() => {
    installRecognition();
  });

  it('shows words being worked out at the end of the box, but never saves them', async () => {
    const { user } = renderForm();
    await user.type(box(), 'We ring back');
    await user.click(dictate());

    recognizer().hear([hearing('twice')]);
    expect(box()).toHaveValue('We ring back twice');
    expect(account()).toBe('We ring back');

    recognizer().hear([hearing('twice a day')]);
    expect(box()).toHaveValue('We ring back twice a day');
    expect(account()).toBe('We ring back');

    // The service gives up on them: the box goes back to the account.
    recognizer().end();
    expect(box()).toHaveValue('We ring back');
    expect(account()).toBe('We ring back');
  });

  it('adds each final phrase to the text with a space, and the next phrase after it', async () => {
    const { user } = renderForm();
    await user.type(box(), 'We ring back');
    await user.click(dictate());

    recognizer().hear([said('twice')]);
    expect(box()).toHaveValue('We ring back twice');
    expect(account()).toBe('We ring back twice');

    // The next phrase is a result of its own; the one before it has not changed. The service
    // sometimes starts a phrase with a space.
    recognizer().hear([said('twice'), said(' because the daughter calls')], 1);
    expect(account()).toBe('We ring back twice because the daughter calls');

    // A phrase final while the next is worked out: the first joins the account, the second shows.
    recognizer().hear(
      [said('twice'), said('because the daughter calls'), said('first'), hearing('then')],
      2,
    );
    expect(account()).toBe('We ring back twice because the daughter calls first');
    expect(box()).toHaveValue('We ring back twice because the daughter calls first then');
  });

  it('starts an empty box without a leading space, and adds none after a line break', async () => {
    const { user } = renderForm();
    await user.click(dictate());
    recognizer().hear([said(' Hello')]);
    expect(account()).toBe('Hello');
    expect(appendPhrase('', ' x ')).toBe('x');
    expect(appendPhrase('One.\n', 'two')).toBe('One.\ntwo');
    expect(appendPhrase('One.', '   ')).toBe('One.');
  });

  it('keeps every phrase when several arrive before the page has drawn', async () => {
    const { user } = renderForm();
    await user.click(dictate());
    act(() => {
      recognizer().onresult?.(resultEvent([said('one')], 0));
      recognizer().onresult?.(resultEvent([said('one'), said('two')], 1));
      recognizer().onresult?.(resultEvent([said('one'), said('two'), said('three')], 2));
    });
    expect(account()).toBe('one two three');
  });

  it('lets a person type over the words being worked out, which then drop away', async () => {
    const { user } = renderForm();
    await user.type(box(), 'Hello');
    await user.click(dictate());
    recognizer().hear([hearing('wor')]);
    expect(box()).toHaveValue('Hello wor');

    // Typed at the start: the box's end is still the half-heard words, which are not the account.
    await user.type(box(), 'X', { initialSelectionStart: 0, initialSelectionEnd: 0 });
    expect(account()).toBe('XHello');
    expect(box()).toHaveValue('XHello');

    recognizer().hear([said('world')]);
    expect(account()).toBe('XHello world');
  });

  it('still takes typing while listening', async () => {
    const { user } = renderForm();
    await user.click(dictate());
    recognizer().hear([said('First')]);
    await user.type(box(), ' second');
    expect(account()).toBe('First second');
    recognizer().hear([said('First'), said('third')], 1);
    expect(account()).toBe('First second third');
  });
});

describe('stopping', () => {
  beforeEach(() => {
    installRecognition();
  });

  it('rests when the service ends, with no error', async () => {
    const { user } = renderForm();
    await user.click(dictate());
    recognizer().hear([said('Hello'), hearing('wor')]);
    recognizer().end();
    expect(dictate()).toHaveAttribute('aria-pressed', 'false');
    expect(liveRegion()).toHaveTextContent('Stopped');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(box()).toHaveValue('Hello');
  });

  it('keeps the words the service was still working out when a person presses Stop', async () => {
    const { user } = renderForm();
    await user.click(dictate());
    const first = recognizer();
    first.hear([hearing('last words')]);
    await user.click(stopButton());
    expect(box()).toHaveValue('');
    // The service finishes the phrase before it ends.
    first.hear([said('last words')]);
    expect(account()).toBe('last words');
    first.end();
    // Nothing from it counts any more.
    first.hear([said('too late')]);
    expect(account()).toBe('last words');
  });

  it('starts afresh after a stop, and the old session’s end does not stop the new one', async () => {
    const { user } = renderForm();
    await user.click(dictate());
    const first = recognizer();
    await user.click(stopButton());
    await user.click(dictate());
    const second = recognizer();
    expect(FakeRecognition.made).toHaveLength(2);
    expect(second).not.toBe(first);
    expect(second.starts).toBe(1);

    first.end();
    expect(stopButton()).toHaveAttribute('aria-pressed', 'true');
    second.hear([said('second')]);
    expect(account()).toBe('second');
  });

  it('drops the session when the form turns read-only, and when the page is left', async () => {
    const { user, rerender, unmount } = renderForm();
    await user.click(dictate());
    const listening = recognizer();
    rerender(<Harness readOnly />);
    expect(listening.aborts).toBe(1);
    expect(queryDictate()).toBeNull();

    rerender(<Harness />);
    await user.click(dictate());
    const next = recognizer();
    unmount();
    expect(next.aborts).toBe(1);
  });
});

describe('when something goes wrong', () => {
  beforeEach(() => {
    installRecognition();
  });

  const LINES: [string, string][] = [
    [
      'not-allowed',
      "The microphone isn't allowed for this page. Allow it in the browser's address bar, or type instead.",
    ],
    [
      'no-speech',
      'No speech was heard, so dictation stopped. Press Dictate and speak, or type instead.',
    ],
    [
      'network',
      "The browser's speech service can't be reached, so dictation stopped. Check your connection and try again, or type instead.",
    ],
    [
      'audio-capture',
      'No microphone was found. Check one is plugged in and no other app is using it, or type instead.',
    ],
    ['language-not-supported', 'Dictation stopped. Try again, or type instead.'],
  ];

  it.each(LINES)('says what the %s error means, and what to do', async (code, line) => {
    const { user } = renderForm();
    await user.type(box(), 'Kept.');
    await user.click(dictate());
    recognizer().fail(code);

    expect(screen.getByRole('alert')).toHaveTextContent(line);
    // The microphone is off now, and the words are still there.
    expect(dictate()).toHaveAttribute('aria-pressed', 'false');
    expect(liveRegion()).toHaveTextContent('Stopped');
    expect(box()).toHaveValue('Kept.');

    // The browser's `end` after its error changes nothing, and the line stays until the next try.
    recognizer().end();
    expect(screen.getByRole('alert')).toHaveTextContent(line);
    await user.click(dictate());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(recognizer().starts).toBe(1);
    expect(FakeRecognition.made).toHaveLength(2);
  });

  it('says nothing about the abort that a stop causes', async () => {
    const { user } = renderForm();
    await user.click(dictate());
    recognizer().fail('aborted');
    expect(screen.queryByRole('alert')).toBeNull();
    // Still listening: only `end` ends it.
    expect(stopButton()).toHaveAttribute('aria-pressed', 'true');
  });

  it('says nothing of an error that comes after the person pressed Stop', async () => {
    const { user } = renderForm();
    await user.click(dictate());
    const first = recognizer();
    await user.click(stopButton());
    first.fail('no-speech');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says so when the browser will not start', async () => {
    FakeRecognition.failToStart = true;
    const { user } = renderForm();
    await user.click(dictate());
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Dictation stopped. Try again, or type instead.',
    );
    expect(dictate()).toHaveAttribute('aria-pressed', 'false');
  });
});

// --- In My step ----------------------------------------------------------------------------------

describe('in My step', () => {
  const workspace = seedWorkspace(SEED_NOW);
  const FRAILTY = seedId('journey.frailty');
  const version = officialVersion(workspace, FRAILTY);
  if (version === undefined) throw new Error('Expected the seed to release version 1.');
  const ACCESS_CARE = stageNamed(version.snapshot, 'Access care');

  function renderMyStep() {
    window.history.replaceState(null, '', `/my-step?journey=${FRAILTY}&stage=${ACCESS_CARE}`);
    const store = createMyStepStore(workspace, seedBranches(SEED_NOW));
    const user = userEvent.setup();
    render(<MyStep store={store} now={() => SEED_NOW} />);
    return { store, user };
  }

  beforeEach(() => {
    installRecognition();
  });

  it('sends the dictated text when saved, and not the words still being worked out', async () => {
    const { store, user } = renderMyStep();
    await user.type(screen.getByRole('textbox', { name: 'Your role' }), 'Care navigator');
    await user.click(screen.getByRole('button', { name: 'Dictate' }));
    const listening = recognizer();
    listening.hear([said('The first call comes from the daughter.'), hearing('so we ring')]);
    expect(box()).toHaveValue('The first call comes from the daughter. so we ring');

    await user.click(screen.getByRole('button', { name: 'Save my account' }));
    // Saving stops the listening for good, and what the service sends after is not taken.
    expect(listening.aborts).toBe(1);
    expect(store.calls.saveAccount).toStrictEqual([
      {
        journeyId: FRAILTY,
        authorRole: 'Care navigator',
        text: 'The first call comes from the daughter.',
        stageId: ACCESS_CARE,
      },
    ]);
    await waitFor(() => {
      expect(box()).toHaveValue('');
    });
    listening.hear([said('late words')]);
    expect(box()).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Dictate' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('stops listening on Save even when something is missing, and says what', async () => {
    const { store, user } = renderMyStep();
    await user.click(screen.getByRole('button', { name: 'Dictate' }));
    const listening = recognizer();
    listening.hear([said('Words but no role.')]);
    await user.click(screen.getByRole('button', { name: 'Save my account' }));
    expect(listening.aborts).toBe(1);
    expect(store.calls.saveAccount).toStrictEqual([]);
    expect(screen.getByText('Add your role, such as Community nurse.')).toBeVisible();
    expect(box()).toHaveValue('Words but no role.');
  });

  it('shows the button after the box and before Save, and names every control', () => {
    renderMyStep();
    const form = screen.getByRole('form', { name: 'Tell us how it really works' });
    const order = Array.from(form.querySelectorAll('textarea, button')).map(
      (item) => item.getAttribute('aria-label') ?? item.textContent,
    );
    expect(order).toStrictEqual(['', 'Dictate', 'Save my account']);
    for (const control of form.querySelectorAll('button, input, textarea')) {
      expect(control.classList.contains('jm-mystep-target')).toBe(true);
    }
    expect(screen.getByRole('button', { name: 'Dictate' })).toBeVisible();
  });
});
