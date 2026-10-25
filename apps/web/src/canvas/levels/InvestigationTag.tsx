import { INVESTIGATION_NAME_TEXT, INVESTIGATION_TAG_WORD } from './words';
import './InvestigationTag.css';

/**
 * The small marker on the expanded card whose element has an open or reporting investigation
 * (DECISION-CONTRACT 6.6, VISUAL-CONTRACT 5.2): a hollow ring and "Investigating", placed over the
 * card's top right corner so no box moves (the header leaves room for it). The collapsed card
 * carries one marker only, its findings, so this one lives on the expanded card, beside the
 * Investigations section of the side panel. It is decoration: the card's accessible name says ",
 * under investigation" at every level, and the ring is a shape, so the marker is hidden from
 * assistive technology.
 *
 * The word is drawn by the stylesheet from `data-word`, not written as text, for the reason
 * `ReviewTag` gives: a card's name must hold the text the card shows (WCAG 2.5.3, Label in Name).
 */
export function InvestigationTag() {
  return (
    <span className="jm-investigation-tag" aria-hidden="true">
      <span className="jm-investigation-tag__ring" />
      <span className="jm-investigation-tag__word" data-word={INVESTIGATION_TAG_WORD} />
    </span>
  );
}

/**
 * What the marker adds to the name of a card that is named by its content (", under
 * investigation"): read by a screen reader, not shown, and last, so the name still starts with the
 * text the card shows (WCAG 2.5.3, Label in Name).
 */
export function InvestigationName() {
  return <span className="jm-visually-hidden">{INVESTIGATION_NAME_TEXT}</span>;
}
