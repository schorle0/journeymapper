import { useEffect, useEffectEvent } from 'react';

// Undo and redo from the keyboard (docs/APP-CONTRACT.md 8.1, B25): Ctrl or Cmd + Z undoes, and
// Ctrl or Cmd + Shift + Z and Ctrl + Y redo, anywhere on the page except in a text field, which
// keeps its own undo for the text being typed.

/** The modifier keys and the key of a key press, as `KeyboardEvent` has them. */
export interface UndoKeyPress {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

/** What a key press asks for: `'undo'`, `'redo'`, or `null` when it is neither. */
export function undoKeyAction(press: UndoKeyPress): 'undo' | 'redo' | null {
  // Alt is left alone: on many keyboards Ctrl + Alt is AltGr, which types characters.
  if (press.altKey) {
    return null;
  }
  // With Shift held, `key` is the capital letter.
  const key = press.key.toLowerCase();
  if ((press.ctrlKey || press.metaKey) && key === 'z') {
    return press.shiftKey ? 'redo' : 'undo';
  }
  if (press.ctrlKey && !press.metaKey && !press.shiftKey && key === 'y') {
    return 'redo';
  }
  return null;
}

/** Whether a key press comes from a text field: an input, textarea, select or editable text. */
export function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  // jsdom has no `isContentEditable`, so the attribute is checked as well.
  return (
    target.isContentEditable ||
    target.matches('input, textarea, select') ||
    target.closest('[contenteditable]:not([contenteditable="false"])') !== null
  );
}

/**
 * Listens on the window for the undo and redo keys and calls `onUndo` or `onRedo`, unless the key
 * press comes from a text field or `enabled` is false (while the confirmation dialog is open). A
 * held key's repeats are ignored, so one press is one undo.
 */
export function useUndoKeys(handlers: {
  enabled: boolean;
  onUndo: () => void;
  onRedo: () => void;
}): void {
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (!handlers.enabled || event.defaultPrevented || event.isComposing) {
      return;
    }
    const action = undoKeyAction(event);
    if (action === null || isTextField(event.target)) {
      return;
    }
    // The browser has nothing of its own to undo outside a text field, so the shell takes it.
    event.preventDefault();
    if (event.repeat) {
      return;
    }
    if (action === 'undo') {
      handlers.onUndo();
    } else {
      handlers.onRedo();
    }
  });

  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      onKeyDown(event);
    };
    window.addEventListener('keydown', listener);
    return () => {
      window.removeEventListener('keydown', listener);
    };
  }, []);
}
