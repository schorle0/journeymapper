import type { Direction } from '../editing/navigation';
import type { Level } from '../view';
import { KEY_ZOOM_IN, KEY_ZOOM_OUT } from './input';

// The canvas's key map (docs/APP-CONTRACT.md 8.1, B25). Pure: it says what a key press means at
// a level, and the canvas does it. A key that maps to nothing here is not the canvas's, so the
// canvas leaves it alone: Ctrl or Cmd + Z and Y belong to the shell's undo and redo.

/** What a key press asks the canvas to do. */
export type CanvasKeyAction =
  /** Arrows: move the selection (8.2). */
  | { kind: 'select'; direction: Direction }
  /** Alt + arrows: move the selected element one slot or cell (8.3). */
  | { kind: 'move'; direction: Direction }
  /** Enter: zoom into the selection, or edit at level 3. */
  | { kind: 'enter' }
  /** Esc: cancel a drag or the new-element input, else zoom out. */
  | { kind: 'escape' }
  /** `+` / `=` and `-`: zoom by a factor around the selection or the viewport's centre. */
  | { kind: 'zoom'; factor: number }
  /** N at levels 1 and 2: a new element at the insertion point (8.4). */
  | { kind: 'add' }
  /** Delete and Backspace: ask to delete the selection (8.5). */
  | { kind: 'delete' };

/** The modifier keys and the key of a key press, as `KeyboardEvent` has them. */
export interface KeyPress {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

const ARROWS: Readonly<Record<string, Direction>> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

/**
 * The action for a key press at a level, or `null` when the canvas doesn't handle it. Arrows
 * count only on their own or with Alt alone, so the browser's and the system's own shortcuts
 * still work. `+` usually needs Shift, so Shift is allowed with the zoom keys and with N.
 */
export function canvasKeyAction(press: KeyPress, level: Level): CanvasKeyAction | null {
  const { key, altKey, ctrlKey, metaKey, shiftKey } = press;
  if (key === 'Escape') {
    return { kind: 'escape' };
  }
  if (ctrlKey || metaKey) {
    return null;
  }
  const direction = ARROWS[key];
  if (direction !== undefined) {
    if (shiftKey) {
      return null;
    }
    return altKey ? { kind: 'move', direction } : { kind: 'select', direction };
  }
  if (altKey) {
    return null;
  }
  switch (key) {
    case 'Enter':
      return shiftKey ? null : { kind: 'enter' };
    case '+':
    case '=':
      return { kind: 'zoom', factor: KEY_ZOOM_IN };
    case '-':
      return { kind: 'zoom', factor: KEY_ZOOM_OUT };
    case 'n':
    case 'N':
      return level === 1 || level === 2 ? { kind: 'add' } : null;
    case 'Delete':
    case 'Backspace':
      return shiftKey ? null : { kind: 'delete' };
    default:
      return null;
  }
}
