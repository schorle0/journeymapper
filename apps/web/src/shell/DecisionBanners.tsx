import { CLOSE_LABEL, OVERLAY_LABEL, SIDE_LABEL } from '../branches/words.js';
import type { CompareView } from '../view/url.js';
import { ToolButton } from './ToolButton.js';
import './BranchBanners.css';

// The banner above the canvas while a mode of the decision flow draws on the grid
// (DECISION-CONTRACT 6.3, 6.4, 6.9): a proposal's next version, a decision's version, or two
// versions compared. Built like the branch overlay's banner (BRANCH-CONTRACT 6.6), in its styles:
// a region named by its own words, which can hold the focus when the mode opens; plain text, not
// a live region.

/** Two sheets, one over the other: a version over another. */
function VersionsIcon() {
  return (
    <svg
      className="jm-branch-banner__icon"
      viewBox="0 0 16 16"
      width="16"
      height="16"
      aria-hidden="true"
    >
      <rect
        x="1.75"
        y="4.75"
        width="9.5"
        height="9.5"
        rx="1"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path
        d="M4.75 2.75V2.5a.75.75 0 0 1 .75-.75h8a.75.75 0 0 1 .75.75v8a.75.75 0 0 1-.75.75h-.25"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export interface DecisionBannerProps {
  /** The id of the banner's words, which take the focus when a compare opens. */
  textId: string;
  /**
   * What the grid shows: "Showing version 3 as it would be with this proposal." or "Comparing
   * version 2 with version 3."
   */
  text: string;
  /** The name of the toggle: what it shows on one canvas or two. */
  toggleLabel: string;
  /** On one canvas, or side by side. */
  mode: CompareView;
  onMode: (mode: CompareView) => void;
  onClose: () => void;
}

/**
 * The banner of a proposal, a decision or a compare: what the grid shows, a toggle between the
 * overlay and side by side (two buttons that say which is on with `aria-pressed`), and `Close`.
 */
export function DecisionBanner({
  textId,
  text,
  toggleLabel,
  mode,
  onMode,
  onClose,
}: DecisionBannerProps) {
  return (
    <section className="jm-branch-banner" aria-labelledby={textId}>
      <VersionsIcon />
      <p id={textId} className="jm-branch-banner__text" tabIndex={-1}>
        {text}
      </p>
      <div className="jm-branch-banner__actions">
        <div className="jm-branch-banner__toggle" role="group" aria-label={toggleLabel}>
          <ToolButton
            aria-pressed={mode === 'overlay'}
            onClick={() => {
              onMode('overlay');
            }}
          >
            {OVERLAY_LABEL}
          </ToolButton>
          <ToolButton
            aria-pressed={mode === 'side'}
            onClick={() => {
              onMode('side');
            }}
          >
            {SIDE_LABEL}
          </ToolButton>
        </div>
        <ToolButton onClick={onClose}>{CLOSE_LABEL}</ToolButton>
      </div>
    </section>
  );
}
