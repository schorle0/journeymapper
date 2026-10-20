import type { GapView, Id } from '@journeymapper/model';

import { BRANCHES_AND_GAPS, branchName, gapKindText, READY_TEXT } from '../branches/words.js';
import { Button, PanelSection } from './controls.js';
import './BranchesAndGaps.css';

/** Level 3's gaps (BRANCH-CONTRACT 6.3): what the shell gives the side panel there. */
export interface PanelGaps {
  /** The gaps on the official version of the journey the panel shows. */
  gaps: readonly GapView[];
  /** Shows one of the branches behind a gap over its version, at this element. */
  onOpenBranch: (branchId: Id, elementId: Id) => void;
}

export interface BranchesAndGapsProps extends PanelGaps {
  elementId: Id;
}

/**
 * Level 3's `Branches and gaps`: the gaps on this element, each with its kind and count in words,
 * whether it is ready for a proposal, and a button for each branch behind it, which shows that
 * branch over its version here. Nothing at all when the element has no gaps.
 */
export function BranchesAndGaps({ gaps, elementId, onOpenBranch }: BranchesAndGapsProps) {
  const here = gaps.filter((view) => view.gap.elementId === elementId);
  if (here.length === 0) {
    return null;
  }
  return (
    <PanelSection title={BRANCHES_AND_GAPS}>
      <ul className="jm-panel-gaps">
        {here.map((view) => (
          <li key={view.gap.id} className="jm-panel-gaps__gap">
            <p className="jm-panel-gaps__kind">
              {gapKindText(view.gap.kind, view.gap.branchIds.length)}
              {view.reachedThreshold && (
                <>
                  {' '}
                  <span className="jm-panel-gaps__ready">{READY_TEXT}</span>
                </>
              )}
            </p>
            <ul className="jm-panel-gaps__branches">
              {view.gap.branchIds.map((branchId, index) => (
                <li key={branchId}>
                  <Button
                    onClick={() => {
                      onOpenBranch(branchId, elementId);
                    }}
                  >
                    {branchName(view.roles[index] ?? 'A person')}
                  </Button>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </PanelSection>
  );
}
