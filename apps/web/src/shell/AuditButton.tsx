import type { Ref } from 'react';

import { AUDIT_LABEL, auditButtonName } from '../audit/index.js';
import { ToolButton } from './ToolButton.js';
import './SuggestionsButton.css';

export interface AuditButtonProps {
  /**
   * How many findings of the first two tiers the journey has (agents and hard limits, ownership
   * and hand-offs); a badge shows the count when there is at least one.
   */
  first: number;
  /** Whether the Audit panel is open. */
  open: boolean;
  /** The id of the panel it opens, named while the panel is there. */
  panelId: string;
  onToggle: () => void;
  ref?: Ref<HTMLButtonElement>;
}

/**
 * The top bar's Audit button (CONTEXT-CONTRACT 3.4), after Decisions and built the same way: it
 * opens and closes the Audit panel, with the number of findings to fix first as a badge. Its name
 * says the number in words ("Audit, 2 to fix first"); with none it is just "Audit", with no
 * badge. It points at the panel with `aria-controls` only while the panel is there.
 */
export function AuditButton({ first, open, panelId, onToggle, ref }: AuditButtonProps) {
  return (
    <ToolButton
      ref={ref}
      variant="ghost"
      className="jm-suggestions-button"
      aria-label={auditButtonName(first)}
      aria-expanded={open}
      aria-controls={open ? panelId : undefined}
      onClick={onToggle}
    >
      {AUDIT_LABEL}
      {/* The space keeps the visible text "Audit 2", which the name holds (WCAG 2.5.3). */}
      {first > 0 && (
        <>
          {' '}
          <span
            className="jm-suggestions-button__badge jm-suggestions-button__badge--fix"
            aria-hidden="true"
          >
            {first}
          </span>
        </>
      )}
    </ToolButton>
  );
}
