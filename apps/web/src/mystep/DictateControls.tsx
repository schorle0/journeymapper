import { useId } from 'react';

import {
  DICTATE_LABEL,
  DICTATE_NAME,
  DICTATE_NOTE,
  DICTATING_LABEL,
  DICTATING_NAME,
} from './words.js';

// The microphone beside "How it really works" (D47): a button that starts and stops dictation,
// the note on where the audio goes, a line for what went wrong and a polite live region that says
// "Listening" and "Stopped". The form decides whether to show it at all; this only draws it.

/** A microphone. */
function MicIcon() {
  return (
    <svg
      className="jm-mystep-dictate__icon"
      viewBox="0 0 16 16"
      width="16"
      height="16"
      aria-hidden="true"
    >
      <rect
        x="5.75"
        y="1.5"
        width="4.5"
        height="8"
        rx="2.25"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path
        d="M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2.5M5.5 14.5h5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export interface DictateControlsProps {
  listening: boolean;
  /** Greys the button while the account is being saved. */
  disabled: boolean;
  /** What went wrong, in words; null when nothing has. */
  error: string | null;
  /** What the live region says: "Listening", "Stopped" or nothing yet. */
  announcement: string;
  onToggle: () => void;
}

export function DictateControls({
  listening,
  disabled,
  error,
  announcement,
  onToggle,
}: DictateControlsProps) {
  const noteId = useId();
  return (
    <div className="jm-mystep-dictate">
      <div className="jm-mystep-dictate__row">
        <button
          type="button"
          className="jm-mystep-button jm-mystep-dictate__button jm-mystep-target"
          aria-pressed={listening}
          // The name says what a press does; the visible word is the first part of it.
          aria-label={listening ? DICTATING_NAME : DICTATE_NAME}
          aria-describedby={noteId}
          disabled={disabled}
          onClick={onToggle}
        >
          <MicIcon />
          <span>{listening ? DICTATING_LABEL : DICTATE_LABEL}</span>
          {/* Still under reduced motion; it only pulses where motion is welcome. */}
          {listening && <span className="jm-mystep-dictate__live" aria-hidden="true" />}
        </button>
      </div>
      <p id={noteId} className="jm-mystep-hint">
        {DICTATE_NOTE}
      </p>
      {error !== null && (
        <p role="alert" className="jm-mystep-field__problem">
          {error}
        </p>
      )}
      <span aria-live="polite" className="jm-visually-hidden">
        {announcement}
      </span>
    </div>
  );
}
