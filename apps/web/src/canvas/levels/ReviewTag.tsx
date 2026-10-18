import type { ReviewMark } from '../marks';
import { REVIEW_TAG_WORDS, reviewNameText } from './words';
import './ReviewTag.css';

export interface ReviewTagProps {
  mark: ReviewMark['mark'];
}

/**
 * The small tag on an item a suggestion adds ("New") or changes (an accent dot and "Changed"),
 * placed over the item's corner so no box moves (MCP contract 8.4). It is decoration: the item's
 * accessible name says the same in words, and the tag is never the only sign, so it is hidden from
 * assistive technology. Nothing for an unmarked item.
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
      <span className="jm-review-tag__word" data-word={REVIEW_TAG_WORDS[mark]} />
    </span>
  );
}

/**
 * What a mark adds to the name of an item that is named by its content (", suggested" or ", changed
 * by the suggestion"): read by a screen reader, not shown, and last, so the name still starts with
 * the text the item shows (WCAG 2.5.3, Label in Name). Nothing for an unmarked item.
 */
export function ReviewName({ mark }: ReviewTagProps) {
  const text = reviewNameText(mark);
  return text === '' ? null : <span className="jm-visually-hidden">{text}</span>;
}
