import { useId } from 'react';

import './StatusArea.css';

/** One message in the status area. */
export interface StatusMessage {
  /** Stable while the message shows; a new key shows it, and reads it out, afresh. */
  key: string;
  /** The message as it came, from the server or the export. */
  text: string;
  /**
   * What went wrong (the default), or a note, such as what became of a suggestion. Each has its
   * own icon, so the colour never carries the difference alone.
   */
  tone?: 'error' | 'note';
  onDismiss: () => void;
}

/** A circle with an exclamation mark: something went wrong. */
function ErrorIcon() {
  return (
    <svg className="jm-status__icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8 4.5v4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="8" cy="11.5" r="0.9" fill="currentColor" />
    </svg>
  );
}

/** A circle with an "i": a note, such as what became of a suggestion. */
function NoteIcon() {
  return (
    <svg className="jm-status__icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="8" cy="4.6" r="0.9" fill="currentColor" />
      <path d="M8 7v4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function StatusItem({ message }: { message: StatusMessage }) {
  const textId = useId();
  const note = message.tone === 'note';
  return (
    <div className={note ? 'jm-status__item jm-status__item--note' : 'jm-status__item'}>
      {note ? <NoteIcon /> : <ErrorIcon />}
      <p id={textId} className="jm-status__text">
        {message.text}
      </p>
      <button
        type="button"
        className="jm-status__dismiss"
        aria-describedby={textId}
        onClick={message.onDismiss}
      >
        Dismiss
      </button>
    </div>
  );
}

/**
 * The shell's messages (docs/APP-CONTRACT.md 8.7): what went wrong with keyboard moves, drags,
 * undo, redo and export, the store's last error while the live connection is down, and what
 * became of a suggestion (MCP contract 8.5). The region is always there, so each message added to
 * it is read out as it appears. Each message stays until it is dismissed.
 */
export function StatusArea({ messages }: { messages: readonly StatusMessage[] }) {
  return (
    <div className="jm-status" role="alert">
      {messages.map((message) => (
        <StatusItem key={message.key} message={message} />
      ))}
    </div>
  );
}
