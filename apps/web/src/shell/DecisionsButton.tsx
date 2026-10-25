import type { Ref } from 'react';

import { ToolButton } from './ToolButton.js';
import { DECISIONS_BUTTON_LABEL, decisionsButtonName } from './words.js';
import './SuggestionsButton.css';

export interface DecisionsButtonProps {
  /** How many proposals are open; a badge shows the count when there is at least one. */
  waiting: number;
  /** Whether the Decisions panel is open. */
  open: boolean;
  /** The id of the panel it opens, named while the panel is there. */
  panelId: string;
  onToggle: () => void;
  ref?: Ref<HTMLButtonElement>;
}

/**
 * The top bar's Decisions button (DECISION-CONTRACT 6.2), beside Branches and built the same way:
 * it opens and closes the Decisions panel, with the number of open proposals as a badge. Its name
 * says the number in words ("Decisions, 2 waiting"); with none open it is just "Decisions", with
 * no badge. It points at the panel with `aria-controls` only while the panel is there.
 */
export function DecisionsButton({ waiting, open, panelId, onToggle, ref }: DecisionsButtonProps) {
  return (
    <ToolButton
      ref={ref}
      variant="ghost"
      className="jm-suggestions-button"
      aria-label={decisionsButtonName(waiting)}
      aria-expanded={open}
      aria-controls={open ? panelId : undefined}
      onClick={onToggle}
    >
      {DECISIONS_BUTTON_LABEL}
      {/* The space keeps the visible text "Decisions 2", which the name holds (WCAG 2.5.3). */}
      {waiting > 0 && (
        <>
          {' '}
          <span className="jm-suggestions-button__badge" aria-hidden="true">
            {waiting}
          </span>
        </>
      )}
    </ToolButton>
  );
}
