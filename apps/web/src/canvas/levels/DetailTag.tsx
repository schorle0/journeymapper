import { DETAIL_NAME_TEXT, DETAIL_TAG_WORD } from './words';
import './DetailTag.css';

/**
 * The small marker on the expanded card whose element has detail pages or a child journey
 * (DEPTH-CONTRACT 6.3, VISUAL-CONTRACT 5.2): a page icon and "Detail", in the bottom right corner
 * of the card's header, placed over it so no box moves (B23). The collapsed card carries one
 * marker only, its findings, so this one lives on the expanded card, beside the Open detail button
 * in its body. It is decoration: the card's accessible name ends with ", has detail" at every
 * level, and the icon is a shape, so the marker is hidden from assistive technology.
 *
 * The word is drawn by the stylesheet from `data-word`, not written as text, for the reason
 * `ReviewTag` gives: a card's name must hold the text the card shows (WCAG 2.5.3, Label in Name).
 */
export function DetailTag() {
  return (
    <span className="jm-detail-tag" aria-hidden="true">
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
      <span className="jm-detail-tag__word" data-word={DETAIL_TAG_WORD} />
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
