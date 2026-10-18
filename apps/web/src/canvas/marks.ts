import type { Id } from '@journeymapper/model';

// What a suggestion's preview marks on the canvas (docs/MCP-CONTRACT.md 8.4). Pure. The review
// model works out the sets; the canvas looks each item up by its own id: an element card by its
// element, a stage header by its stage, a lane header by its lane, a connector by its link and a
// journey row by its journey.

/** The ids a suggestion adds, changes, and touches on the line being hovered. */
export interface CanvasMarks {
  added: ReadonlySet<Id>;
  changed: ReadonlySet<Id>;
  hovered: ReadonlySet<Id>;
}

/** No marks at all: the canvas outside a review. */
export const NO_MARKS: CanvasMarks = Object.freeze({
  added: new Set<Id>(),
  changed: new Set<Id>(),
  hovered: new Set<Id>(),
});

/** How one item is marked: added or changed (added wins), and whether its line is hovered. */
export interface ReviewMark {
  mark: 'added' | 'changed' | null;
  hovered: boolean;
}

/** An item with no mark, shared so unmarked items compare equal. */
export const NO_REVIEW_MARK: ReviewMark = Object.freeze({ mark: null, hovered: false });

/** The mark of the item with this id. */
export function reviewMarkOf(marks: CanvasMarks, id: Id): ReviewMark {
  const mark = marks.added.has(id) ? 'added' : marks.changed.has(id) ? 'changed' : null;
  const hovered = marks.hovered.has(id);
  return mark === null && !hovered ? NO_REVIEW_MARK : { mark, hovered };
}

/** The attributes that carry a mark to the stylesheet; none for an unmarked item. */
export interface ReviewMarkAttributes {
  'data-mark'?: 'added' | 'changed';
  'data-hovered'?: 'true';
}

/** `data-mark` and `data-hovered` for an item, only where they apply. */
export function reviewMarkAttributes(review: ReviewMark): ReviewMarkAttributes {
  return {
    ...(review.mark === null ? {} : { 'data-mark': review.mark }),
    ...(review.hovered ? { 'data-hovered': 'true' as const } : {}),
  };
}

/** Whether two sets hold the same ids, in any order. */
export function sameIds(a: ReadonlySet<Id>, b: ReadonlySet<Id>): boolean {
  if (a === b) {
    return true;
  }
  if (a.size !== b.size) {
    return false;
  }
  for (const id of a) {
    if (!b.has(id)) {
      return false;
    }
  }
  return true;
}
