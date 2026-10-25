import type { Ref } from 'react';

import { BRANCHES_LABEL, branchesButtonName } from '../branches/words.js';
import { ToolButton } from './ToolButton.js';
import './SuggestionsButton.css';

export interface BranchesButtonProps {
  /** How many branches are shared; a badge shows the count when there is at least one. */
  shared: number;
  /** Whether the Branches panel is open. */
  open: boolean;
  /** The id of the panel it opens, named while the panel is there. */
  panelId: string;
  onToggle: () => void;
  ref?: Ref<HTMLButtonElement>;
}

/**
 * The top bar's Branches button (BRANCH-CONTRACT 6.3), beside Suggestions and built the same way:
 * it opens and closes the Branches panel, with the number of shared branches as a badge. Its
 * name says the number in words ("Branches, 3 shared"); with none shared it is just "Branches",
 * with no badge. It points at the panel with `aria-controls` only while the panel is there.
 */
export function BranchesButton({ shared, open, panelId, onToggle, ref }: BranchesButtonProps) {
  return (
    <ToolButton
      ref={ref}
      variant="ghost"
      className="jm-suggestions-button"
      aria-label={branchesButtonName(shared)}
      aria-expanded={open}
      aria-controls={open ? panelId : undefined}
      onClick={onToggle}
    >
      {BRANCHES_LABEL}
      {/* The space keeps the visible text "Branches 3", which the name holds (WCAG 2.5.3). */}
      {shared > 0 && (
        <>
          {' '}
          <span className="jm-suggestions-button__badge" aria-hidden="true">
            {shared}
          </span>
        </>
      )}
    </ToolButton>
  );
}
