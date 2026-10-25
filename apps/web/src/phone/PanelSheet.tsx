import { useEffect, useRef } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';

import { CLOSE_LABEL } from './words';
import './Sheet.css';

export interface PanelSheetProps {
  /** The panel's name: Suggestions, Branches, Decisions or Audit. */
  label: string;
  /** Closes the panel, as its top bar button does when pressed again. */
  onClose: () => void;
  /** The shell's panel, in its holder. */
  children: ReactNode;
}

/**
 * One of the shell's panels on a phone (VISUAL-CONTRACT 7): the Suggestions, Branches, Decisions
 * or Audit panel, full width and the full height of the window in `dvh`, over the stage, which is
 * inert behind it. The panel is the shell's own, as it is beside the grid; the sheet adds only a
 * Close button, since the menu that opened it is behind it, and Esc, which closes it unless the
 * panel used the key first.
 *
 * As it opens, focus moves to the panel's heading. Beside the grid the Suggestions panel leaves
 * focus on its button, but on a phone that button has gone with the menu.
 */
export function PanelSheet({ label, onClose, children }: PanelSheetProps) {
  const sheet = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const holder = sheet.current;
    if (holder === null || holder.contains(document.activeElement)) {
      return;
    }
    const heading = holder.querySelector<HTMLElement>('h2');
    if (heading === null) {
      holder.querySelector<HTMLElement>('button')?.focus();
      return;
    }
    // A heading isn't a tab stop, but it can hold focus so the person starts reading there.
    heading.setAttribute('tabindex', '-1');
    heading.focus();
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      onClose();
    }
  };
  return (
    <div
      ref={sheet}
      className="jm-panel-sheet"
      role="dialog"
      aria-modal="true"
      aria-label={label}
      onKeyDown={onKeyDown}
    >
      <div className="jm-panel-sheet__bar">
        <button
          type="button"
          className="jm-button jm-button--default jm-panel-sheet__close"
          onClick={onClose}
        >
          {CLOSE_LABEL}
        </button>
      </div>
      <div className="jm-panel-sheet__body">{children}</div>
    </div>
  );
}
