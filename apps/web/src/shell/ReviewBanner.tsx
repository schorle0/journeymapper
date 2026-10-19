import { ToolButton } from './ToolButton';
import { CLOSE_PREVIEW_LABEL, PREVIEW_BANNER_TEXT } from './words';
import './ReviewBanner.css';

/**
 * The banner above the canvas while a suggestion is previewed (MCP contract 8.5): it says that
 * what the canvas shows is Claude's suggestion and that nothing has changed yet, with a button
 * that closes the preview. Plain text and a button, not a live region: the review's heading takes
 * the focus when the preview opens, and that is what a screen reader reads out.
 */
export function ReviewBanner({ onClose }: { onClose: () => void }) {
  return (
    <div className="jm-review-banner">
      <svg
        className="jm-review-banner__icon"
        viewBox="0 0 16 16"
        width="16"
        height="16"
        aria-hidden="true"
      >
        <path
          d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <circle cx="8" cy="8" r="2" fill="currentColor" />
      </svg>
      <p className="jm-review-banner__text">{PREVIEW_BANNER_TEXT}</p>
      <ToolButton onClick={onClose}>{CLOSE_PREVIEW_LABEL}</ToolButton>
    </div>
  );
}
