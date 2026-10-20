import { INVESTIGATION_NAME_TEXT, INVESTIGATION_TAG_WORD } from './words';
import './InvestigationTag.css';

export interface InvestigationTagProps {
  /**
   * Draw the ring alone, with no word: the compact card at level 1, where a word would take most
   * of the title's width. False by default.
   */
  ringOnly?: boolean;
}

/**
 * The small marker on a card whose element has an open or reporting investigation
 * (DECISION-CONTRACT 6.6): a hollow ring and, from level 2, "Investigating", placed over the card's
 * top right corner so no box moves (the card's title leaves room for it, as for a review tag). At
 * level 1 it is the ring alone, since the compact card has no room for the word. It is
 * decoration: the card's accessible name says ", under investigation" at every level, and the ring
 * is a shape, not a colour alone, so the marker is hidden from assistive technology.
 *
 * The word is drawn by the stylesheet from `data-word`, not written as text, for the reason
 * `ReviewTag` gives: a compact card is a button named by its label, and a label must hold the text
 * the button shows (WCAG 2.5.3, Label in Name).
 */
export function InvestigationTag({ ringOnly = false }: InvestigationTagProps) {
  return (
    <span className="jm-investigation-tag" aria-hidden="true">
      <span className="jm-investigation-tag__ring" />
      {!ringOnly && (
        <span className="jm-investigation-tag__word" data-word={INVESTIGATION_TAG_WORD} />
      )}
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
