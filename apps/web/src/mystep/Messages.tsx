import { useId } from 'react';

import { DISMISS_LABEL } from './words.js';

// The messages beside each part of My step: what an action did, in the note tone (the accent rule
// and an "i", as the shell's status area draws it), and what went wrong, in the error tone (a red
// rule and an exclamation mark). Each tone has its own live region, always in the page, so a
// message is read out as it appears: notes politely, errors at once (role="alert").

/** One message. A new key shows it, and reads it out, afresh. */
export interface Message {
  key: number;
  text: string;
}

/** A circle with an "i": a note. */
function NoteIcon() {
  return (
    <svg
      className="jm-mystep-message__icon"
      viewBox="0 0 16 16"
      width="16"
      height="16"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="8" cy="4.6" r="0.9" fill="currentColor" />
      <path d="M8 7v4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** A circle with an exclamation mark: something went wrong. */
function ErrorIcon() {
  return (
    <svg
      className="jm-mystep-message__icon"
      viewBox="0 0 16 16"
      width="16"
      height="16"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8 4.5v4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="8" cy="11.5" r="0.9" fill="currentColor" />
    </svg>
  );
}

function MessageItem({
  message,
  tone,
  focusKey,
  onDismiss,
}: {
  message: Message;
  tone: 'note' | 'error';
  focusKey?: string;
  onDismiss: () => void;
}) {
  const textId = useId();
  return (
    <div
      className={`jm-mystep-message jm-mystep-message--${tone}`}
      // The page moves focus here after an action, so the person lands on what it did.
      tabIndex={-1}
      data-focus={focusKey}
    >
      {tone === 'note' ? <NoteIcon /> : <ErrorIcon />}
      <p id={textId} className="jm-mystep-message__text">
        {message.text}
      </p>
      <button
        type="button"
        className="jm-mystep-message__dismiss jm-mystep-target"
        aria-describedby={textId}
        onClick={onDismiss}
      >
        {DISMISS_LABEL}
      </button>
    </div>
  );
}

export interface MessagesProps {
  note?: Message | null;
  error?: Message | null;
  /** Whether this part of the page has notes at all; false leaves out the status region. */
  withNotes?: boolean;
  /** The `data-focus` key of the note, so the page can move focus to it. */
  noteFocusKey?: string;
  onDismissNote?: () => void;
  onDismissError?: () => void;
}

/** A part of the page's messages: its errors in an alert region, its notes in a status region. */
export function Messages({
  note = null,
  error = null,
  withNotes = true,
  noteFocusKey,
  onDismissNote = () => undefined,
  onDismissError = () => undefined,
}: MessagesProps) {
  return (
    <div className="jm-mystep-messages">
      <div role="alert" className="jm-mystep-messages__region">
        {error !== null && (
          <MessageItem key={error.key} message={error} tone="error" onDismiss={onDismissError} />
        )}
      </div>
      {withNotes && (
        <div role="status" className="jm-mystep-messages__region">
          {note !== null && (
            <MessageItem
              key={note.key}
              message={note}
              tone="note"
              focusKey={noteFocusKey}
              onDismiss={onDismissNote}
            />
          )}
        </div>
      )}
    </div>
  );
}
