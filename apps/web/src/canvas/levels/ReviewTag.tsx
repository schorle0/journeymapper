import type { MarksContext, ReviewMark } from '../marks';
import { MARK_TAG_WORDS, reviewNameText } from './words';
import './ReviewTag.css';

export interface ReviewTagProps {
  mark: ReviewMark['mark'];
}

/**
 * The small tag on a marked item, placed over the item's corner so no box moves: "New" for an
 * item a suggestion or branch adds, an accent dot and "Changed" for one it changes (MCP contract
 * 8.4), and "Removed", "Moved" or "Was here" for what a branch removes, an element at its new place
 * and the ghost where it was (BRANCH-CONTRACT 6.4). It is decoration: the item's accessible name
 * says the same in words, and the tag is never the only sign, so it is hidden from assistive
 * technology. Nothing for an unmarked item.
 *
 * The word is drawn by the stylesheet from `data-word`, not written as text. A compact card is a
 * button named by its label, and a label must hold the text the button shows (WCAG 2.5.3, Label in
 * Name); the tag's word is a status beside the label, not part of it, and as text it would fail
 * that check (axe's `label-content-name-mismatch`).
 */
export function ReviewTag({ mark }: ReviewTagProps) {
  if (mark === null) {
    return null;
  }
  return (
    <span className={`jm-review-tag jm-review-tag--${mark}`} aria-hidden="true">
      {mark === 'changed' && <span className="jm-review-tag__dot" />}
      <span className="jm-review-tag__word" data-word={MARK_TAG_WORDS[mark]} />
    </span>
  );
}

export interface ReviewNameProps extends ReviewTagProps {
  /** Whose marks they are; a suggestion's by default (MCP contract 8.4). */
  context?: MarksContext;
}

/**
 * What a mark adds to the name of an item that is named by its content (", suggested", ", added in
 * this branch", ", removed" and so on): read by a screen reader, not shown, and last, so the name
 * still starts with the text the item shows (WCAG 2.5.3, Label in Name). Nothing for an unmarked
 * item.
 */
export function ReviewName({ mark, context = 'suggestion' }: ReviewNameProps) {
  const text = reviewNameText(mark, context);
  return text === '' ? null : <span className="jm-visually-hidden">{text}</span>;
}
