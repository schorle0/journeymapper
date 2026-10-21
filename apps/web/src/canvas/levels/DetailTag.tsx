import { DETAIL_NAME_TEXT, DETAIL_TAG_WORD } from './words';
import './DetailTag.css';

export interface DetailTagProps {
  /**
   * Draw the icon alone, with no word or chip: the compact card at level 1, which has no room for
   * the word. False by default.
   */
  iconOnly?: boolean;
}

/**
 * The small marker on a card whose element has detail pages or a child journey (DEPTH-CONTRACT
 * 6.3): a page icon and, from level 2, "Detail", placed over the card so no box moves (B23). The
 * investigation marker and a review tag take the top right corner, so this one has a place of its
 * own: the middle of the right edge on the compact card, the bottom right corner on a full card,
 * and the bottom right corner of the header on the expanded card (Card.css and DetailTag.css say
 * how). It is decoration: the card's accessible name ends with ", has detail" at every level, and
 * the icon is a shape, so the marker is hidden from assistive technology.
 *
 * The word is drawn by the stylesheet from `data-word`, not written as text, for the reason
 * `ReviewTag` gives: a compact card is a button named by its label, and a label must hold the text
 * the button shows (WCAG 2.5.3, Label in Name).
 */
export function DetailTag({ iconOnly = false }: DetailTagProps) {
  return (
    <span
      className={iconOnly ? 'jm-detail-tag jm-detail-tag--icon-only' : 'jm-detail-tag'}
      aria-hidden="true"
    >
      <svg
        className="jm-detail-tag__icon"
        viewBox="0 0 12 12"
        aria-hidden="true"
        focusable="false"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      >
        {/* A page with its top right corner folded over. */}
        <path d="M2.5 1H7.5L10 3.5V11H2.5Z" />
        <path d="M7.5 1V3.5H10" />
      </svg>
      {!iconOnly && <span className="jm-detail-tag__word" data-word={DETAIL_TAG_WORD} />}
    </span>
  );
}

/**
 * What the marker adds to the name of a card that is named by its content (", has detail"): read
 * by a screen reader, not shown, and last of all, so the name still starts with the text the card
 * shows (WCAG 2.5.3, Label in Name).
 */
export function DetailName() {
  return <span className="jm-visually-hidden">{DETAIL_NAME_TEXT}</span>;
}
