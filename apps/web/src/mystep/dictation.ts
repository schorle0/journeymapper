import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import {
  DICTATION_ERROR_FALLBACK,
  DICTATION_ERRORS,
  LISTENING_ANNOUNCEMENT,
  STOPPED_ANNOUNCEMENT,
} from './words.js';

// Dictating the account in My step (D47): the browser's own speech recognition, started only by a
// person pressing the button. The audio goes to the browser's speech service (Microsoft in Edge,
// Google in Chrome) while the microphone is on, and nowhere else; the words come back as text and
// join the account like typed ones. Nothing here runs, or even builds a recognizer, until a press.
//
// The DOM's types leave out the recognizer itself (and Chrome and Edge still prefix it), so this
// file names the few parts of it that it uses.

/** One alternative of a result: the words heard. */
interface RecognitionAlternative {
  readonly transcript: string;
}

/** One result: a phrase, still being worked out or final. */
interface RecognitionResult {
  readonly isFinal: boolean;
  readonly [index: number]: RecognitionAlternative | undefined;
}

/** What the recognizer sends as it hears. `resultIndex` is the first result that changed. */
interface RecognitionResultEvent {
  readonly resultIndex: number;
  readonly results: {
    readonly length: number;
    readonly [index: number]: RecognitionResult | undefined;
  };
}

/** What the recognizer sends when it fails: `not-allowed`, `no-speech`, `network` and so on. */
interface RecognitionErrorEvent {
  readonly error: string;
}

/** The recognizer, as far as My step uses it. */
export interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: RecognitionResultEvent) => void) | null;
  onerror: ((event: RecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type RecognitionConstructor = new () => SpeechRecognitionLike;

interface SpeechHost {
  SpeechRecognition?: RecognitionConstructor;
  webkitSpeechRecognition?: RecognitionConstructor;
}

/** The browser's recognizer, or nothing where it has none (Firefox, and Safari without it). */
export function recognitionConstructor(): RecognitionConstructor | undefined {
  const host = window as Window & SpeechHost;
  const found = host.SpeechRecognition ?? host.webkitSpeechRecognition;
  return typeof found === 'function' ? found : undefined;
}

/** The language to listen for: the browser's own, else British English. */
function listeningLanguage(): string {
  const language = navigator.language.trim();
  return language === '' ? 'en-GB' : language;
}

/** Adds words to a text with one space between, unless the text is empty or ends in a space. */
export function appendPhrase(text: string, phrase: string): string {
  const words = phrase.trim();
  if (words === '') {
    return text;
  }
  return text === '' || /\s$/.test(text) ? `${text}${words}` : `${text} ${words}`;
}

/** What one `result` event brings: the phrases now final, and the one still being worked out. */
function readResults(event: RecognitionResultEvent): { done: string; pending: string } {
  let done = '';
  let pending = '';
  for (let index = event.resultIndex; index < event.results.length; index += 1) {
    const result = event.results[index];
    const words = result?.[0]?.transcript ?? '';
    if (result?.isFinal === true) {
      done = appendPhrase(done, words);
    } else {
      pending = appendPhrase(pending, words);
    }
  }
  return { done, pending };
}

/** One press of the button, from the recognizer's creation to its `end`. */
interface Session {
  recognition: SpeechRecognitionLike;
  /** Whether its words still count. A stopped session stays open until `end`, so the words it was
   * still working out arrive; a dropped one is closed at once. */
  open: boolean;
}

export interface Dictation {
  /** Whether the button is offered: the browser has a recognizer, and the form takes words. */
  supported: boolean;
  listening: boolean;
  /** The words heard so far in the phrase being worked out: shown, never saved. */
  interim: string;
  /** What went wrong, in words, until the next press. */
  error: string | null;
  /** What the polite live region says: "Listening", "Stopped", or nothing yet. */
  announcement: string;
  /** Starts listening, or stops it, as the button does. */
  toggle: () => void;
  /** Drops the session at once, with its last words: for saving, and for leaving the page. */
  abort: () => void;
  /** Forgets the interim words, when the person types over them. */
  discardInterim: () => void;
}

export interface DictationOptions {
  /** False where the form is read-only: nothing is offered and nothing listens. */
  enabled: boolean;
  /** Called with each final phrase, trimmed. */
  onPhrase: (phrase: string) => void;
}

export function useDictation({ enabled, onPhrase }: DictationOptions): Dictation {
  const supported = enabled && recognitionConstructor() !== undefined;
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');

  /** The session the person sees as listening, if any. */
  const current = useRef<Session | null>(null);
  /** Every session still open: the current one, and any stopped one finishing its words. */
  const open = useRef(new Set<Session>());
  const phrase = useRef(onPhrase);
  useLayoutEffect(() => {
    phrase.current = onPhrase;
  });

  /** The page at rest: not listening, nothing half heard. */
  const rest = useCallback((): void => {
    setListening(false);
    setInterim('');
    setAnnouncement(STOPPED_ANNOUNCEMENT);
  }, []);

  /** A session is over (its `end`, or an error): its words stop counting. */
  const settle = useCallback(
    (session: Session): void => {
      session.open = false;
      open.current.delete(session);
      if (current.current === session) {
        current.current = null;
        rest();
      }
    },
    [rest],
  );

  const start = useCallback((): void => {
    const Recognition = recognitionConstructor();
    if (Recognition === undefined) {
      return;
    }
    let recognition: SpeechRecognitionLike;
    try {
      recognition = new Recognition();
    } catch {
      setError(DICTATION_ERROR_FALLBACK);
      return;
    }
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = listeningLanguage();
    const session: Session = { recognition, open: true };

    recognition.onresult = (event) => {
      if (!session.open) {
        return;
      }
      const { done, pending } = readResults(event);
      if (done !== '') {
        phrase.current(done);
      }
      if (current.current === session) {
        setInterim(pending);
      }
    };
    recognition.onerror = (event) => {
      if (!session.open || event.error === 'aborted') {
        return;
      }
      // An error after the person pressed Stop is no news to them.
      if (current.current === session) {
        setError(DICTATION_ERRORS[event.error] ?? DICTATION_ERROR_FALLBACK);
      }
      settle(session);
    };
    recognition.onend = () => {
      settle(session);
    };

    current.current = session;
    open.current.add(session);
    setError(null);
    setInterim('');
    setListening(true);
    setAnnouncement(LISTENING_ANNOUNCEMENT);
    try {
      recognition.start();
    } catch {
      // The browser refused to start (one is already running, or the page may not listen).
      settle(session);
      setError(DICTATION_ERROR_FALLBACK);
    }
  }, [settle]);

  const stop = useCallback((): void => {
    const session = current.current;
    if (session === null) {
      return;
    }
    // The page rests at once, but the session stays open until `end`: the service still sends
    // the words it was working out, and they belong in the account.
    current.current = null;
    rest();
    session.recognition.stop();
  }, [rest]);

  const abort = useCallback((): void => {
    const sessions = [...open.current];
    open.current.clear();
    const showing = current.current !== null;
    current.current = null;
    for (const session of sessions) {
      session.open = false;
      session.recognition.abort();
    }
    if (showing) {
      rest();
    }
  }, [rest]);

  const toggle = useCallback((): void => {
    if (current.current === null) {
      start();
    } else {
      stop();
    }
  }, [start, stop]);

  const discardInterim = useCallback((): void => {
    setInterim('');
  }, []);

  // A form that stops taking words stops listening, and so does leaving the page.
  useEffect(() => {
    if (!supported) {
      abort();
    }
  }, [supported, abort]);
  useEffect(() => abort, [abort]);

  return {
    supported,
    listening,
    interim,
    error,
    announcement,
    toggle,
    abort,
    discardInterim,
  };
}
