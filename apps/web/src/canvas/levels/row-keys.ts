import { useState } from 'react';
import type { KeyboardEvent } from 'react';

// The roving tabindex of a row of buttons on the grid (VISUAL-CONTRACT 5.2): the feeling row's
// faces and the touchpoint row's chips. Each row is one toolbar and one tab stop, after the grid's
// own; Left and Right move between its buttons, Home and End go to the ends. Up and Down do
// nothing there, so the arrows never leave the row for the grid. Every other key goes on to the
// canvas: Enter and Space press the button, Esc is the canvas's.

/** The attribute that marks a row's buttons, in their order. */
export const ROW_ITEM_ATTRIBUTE = 'data-row-item';

const MOVES: Readonly<Record<string, 'previous' | 'next' | 'first' | 'last' | 'stay'>> = {
  ArrowLeft: 'previous',
  ArrowRight: 'next',
  Home: 'first',
  End: 'last',
  ArrowUp: 'stay',
  ArrowDown: 'stay',
};

export interface RovingRow {
  /** The tabindex of the button at `index`: 0 for the row's one tab stop, -1 for the rest. */
  tabIndexOf: (index: number) => 0 | -1;
  /** The row's own keys; it calls `preventDefault`, so the canvas leaves them alone. */
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  /** A button took focus: it becomes the tab stop. */
  onItemFocus: (index: number) => void;
}

/**
 * A row's roving tabindex over `count` buttons. The tab stop is the last button focused, or
 * `preferred` (the chosen chip) until one is, else the first.
 */
export function useRovingRow(count: number, preferred: number | null = null): RovingRow {
  const [focused, setFocused] = useState<number | null>(null);
  const stop = Math.min(Math.max(focused ?? preferred ?? 0, 0), Math.max(count - 1, 0));
  return {
    tabIndexOf: (index) => (index === stop ? 0 : -1),
    onItemFocus: setFocused,
    onKeyDown: (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        return;
      }
      const move = MOVES[event.key];
      if (move === undefined) {
        return;
      }
      event.preventDefault();
      if (move === 'stay') {
        return;
      }
      const items = Array.from(
        event.currentTarget.querySelectorAll<HTMLElement>(`[${ROW_ITEM_ATTRIBUTE}]`),
      );
      const at = items.findIndex((item) => item === document.activeElement);
      const last = items.length - 1;
      const next =
        move === 'first'
          ? 0
          : move === 'last'
            ? last
            : move === 'next'
              ? Math.min(at + 1, last)
              : Math.max(at - 1, 0);
      items[next]?.focus();
    },
  };
}
