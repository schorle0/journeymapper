import {
  ADJUST_BANNER_TEXT,
  ADJUST_LABEL,
  CLOSE_LABEL,
  COMPARE_LABEL,
  DONE_LABEL,
  OVERLAY_LABEL,
  overlayBannerText,
  SAVE_PRIVATELY_LABEL,
  SHARE_LABEL,
  SIDE_LABEL,
} from '../branches/words.js';
import { ToolButton } from './ToolButton.js';
import './BranchBanners.css';

// The banners above the canvas while a branch is on the grid (BRANCH-CONTRACT 6.6): what is shown
// and what can be done with it. Each is a region named by its own words, so it can be found as a
// landmark, and its words can hold the focus when the mode opens, so a screen reader reads them
// out first; they are plain text, not a live region.

/** A branch: a line with another parting from it. */
function BranchIcon() {
  return (
    <svg
      className="jm-branch-banner__icon"
      viewBox="0 0 16 16"
      width="16"
      height="16"
      aria-hidden="true"
    >
      <path
        d="M4 3v10M4 10c0-3 8-2 8-6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <circle cx="4" cy="3" r="1.6" fill="currentColor" />
      <circle cx="4" cy="13" r="1.6" fill="currentColor" />
      <circle cx="12" cy="4" r="1.6" fill="currentColor" />
    </svg>
  );
}

export interface OverlayBannerProps {
  /** The id of the banner's words, which take the focus when the overlay opens. */
  textId: string;
  role: string;
  versionNumber: number;
  /** On one canvas, or side by side. */
  mode: 'overlay' | 'side';
  onMode: (mode: 'overlay' | 'side') => void;
  /**
   * Adjusts the branch on the grid; given only for the person's own draft or private branch, and
   * the `Adjust` button shows only then.
   */
  onAdjust?: () => void;
  onClose: () => void;
}

/**
 * The overlay's banner: "Showing GP's branch over version 1.", a toggle between the overlay and
 * side by side (two buttons that say which is on with `aria-pressed`), `Adjust` for the person's
 * own draft or private branch, and Close.
 */
export function OverlayBanner({
  textId,
  role,
  versionNumber,
  mode,
  onMode,
  onAdjust,
  onClose,
}: OverlayBannerProps) {
  return (
    <section className="jm-branch-banner" aria-labelledby={textId}>
      <BranchIcon />
      <p id={textId} className="jm-branch-banner__text" tabIndex={-1}>
        {overlayBannerText(role, versionNumber)}
      </p>
      <div className="jm-branch-banner__actions">
        <div className="jm-branch-banner__toggle" role="group" aria-label={COMPARE_LABEL}>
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
        {onAdjust !== undefined && <ToolButton onClick={onAdjust}>{ADJUST_LABEL}</ToolButton>}
        <ToolButton onClick={onClose}>{CLOSE_LABEL}</ToolButton>
      </div>
    </section>
  );
}

export interface AdjustBannerProps {
  /** The id of the banner's words, which take the focus when adjusting starts. */
  textId: string;
  /** Whether the branch is still a draft, which `Save privately` turns private. */
  canSave: boolean;
  /** While a save or share is in flight: both wait. */
  busy: boolean;
  onSave: () => void;
  onShare: () => void;
  onDone: () => void;
}

/**
 * The banner while the author adjusts their branch: "Adjusting your branch. Changes stay private
 * until you share.", with `Save privately` for a draft, `Share` and `Done`.
 */
export function AdjustBanner({
  textId,
  canSave,
  busy,
  onSave,
  onShare,
  onDone,
}: AdjustBannerProps) {
  return (
    <section className="jm-branch-banner" aria-labelledby={textId}>
      <BranchIcon />
      <p id={textId} className="jm-branch-banner__text" tabIndex={-1}>
        {ADJUST_BANNER_TEXT}
      </p>
      <div className="jm-branch-banner__actions">
        {canSave && (
          <ToolButton unavailable={busy} onClick={onSave}>
            {SAVE_PRIVATELY_LABEL}
          </ToolButton>
        )}
        <ToolButton unavailable={busy} onClick={onShare}>
          {SHARE_LABEL}
        </ToolButton>
        <ToolButton onClick={onDone}>{DONE_LABEL}</ToolButton>
      </div>
    </section>
  );
}
