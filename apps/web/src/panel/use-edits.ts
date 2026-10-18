import { useState } from 'react';

// A form's draft, kept as the fields the user has changed on top of the saved record. Because
// only changes are held, a form with none follows the record as it changes from outside (live
// updates), and a form with some keeps them without also holding stale copies of the other
// fields, which a save would send back and undo someone else's change.

/** The edits to a record's text fields, and the values the form shows. */
export interface Edits<T extends Record<string, string>> {
  /** What each field shows: the user's edit, else the saved value. */
  values: T;
  /** Whether any field has an edit, even one that only adds whitespace. */
  hasEdits: boolean;
  setField: (field: keyof T, value: string) => void;
  /** Puts the saved values back. */
  reset: () => void;
  /**
   * After a save: swaps the sent text for what the server stored (trimmed, say) in every field
   * the user hasn't typed in since. Without this a trimmed title would stay "edited".
   */
  settle: (sent: T, stored: T) => void;
}

function fieldsOf<T extends Record<string, string>>(edits: Partial<T>): (keyof T)[] {
  return Object.keys(edits);
}

function without<T extends Record<string, string>>(
  edits: Partial<T>,
  drop: (keyof T)[],
): Partial<T> {
  const kept: Partial<T> = {};
  for (const field of fieldsOf(edits)) {
    if (!drop.includes(field)) {
      kept[field] = edits[field];
    }
  }
  return kept;
}

/**
 * Edits on top of `saved`. An edit the saved record has caught up with (after a save, or an
 * outside change to the same text) stops being an edit, so that field follows the record again.
 */
export function useEdits<T extends Record<string, string>>(saved: T): Edits<T> {
  const [edits, setEdits] = useState<Partial<T>>({});

  const caughtUp = fieldsOf(edits).filter((field) => edits[field] === saved[field]);
  const current = caughtUp.length === 0 ? edits : without(edits, caughtUp);
  if (caughtUp.length > 0) {
    // Adjusting state during render, as React advises for state that follows props: React
    // renders this component again straight away, before anything reaches the screen.
    setEdits(current);
  }

  return {
    values: { ...saved, ...current },
    hasEdits: Object.keys(current).length > 0,
    setField: (field, value) => {
      setEdits((previous) => ({ ...previous, [field]: value }));
    },
    reset: () => {
      setEdits({});
    },
    settle: (sent, stored) => {
      setEdits((previous) => {
        const next: Partial<T> = { ...previous };
        for (const field of fieldsOf(previous)) {
          if (previous[field] === sent[field]) {
            next[field] = stored[field];
          }
        }
        return next;
      });
    },
  };
}
