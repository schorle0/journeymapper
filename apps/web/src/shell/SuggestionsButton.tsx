import type { Ref } from 'react';

import { ToolButton } from './ToolButton';
import { SUGGESTIONS_LABEL, suggestionsButtonName } from './words';
import './SuggestionsButton.css';

export interface SuggestionsButtonProps {
  /** How many suggestions are waiting; a badge shows the count when there is at least one. */
  waiting: number;
  /** Whether the Suggestions panel is open, the inbox or a review. */
  open: boolean;
  /** The id of the panel it opens, named while the panel is there. */
  panelId: string;
  onToggle: () => void;
  ref?: Ref<HTMLButtonElement>;
}

/**
 * The top bar's Suggestions button (MCP contract 8.5): opens and closes the Suggestions panel,
 * with the number waiting as a badge. Its name says the number in words ("Suggestions, 2
 * waiting"), since the badge alone is a bare number; at 0 it is just "Suggestions", with no
 * badge. It points at the panel with `aria-controls` only while the panel is there.
 */
export function SuggestionsButton({
  waiting,
  open,
  panelId,
  onToggle,
  ref,
}: SuggestionsButtonProps) {
  return (
    <ToolButton
      ref={ref}
      variant="ghost"
      className="jm-suggestions-button"
      aria-label={suggestionsButtonName(waiting)}
      aria-expanded={open}
      aria-controls={open ? panelId : undefined}
      onClick={onToggle}
    >
      {SUGGESTIONS_LABEL}
      {/* The space keeps the visible text "Suggestions 2", which the name holds (WCAG 2.5.3,
          Label in Name); the flex layout draws the gap, not the space. */}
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
