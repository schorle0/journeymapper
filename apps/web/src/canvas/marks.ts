import type { Id } from '@journeymapper/model';

// What a suggestion's preview (docs/MCP-CONTRACT.md 8.4), a branch's overlay
// (docs/BRANCH-CONTRACT.md 2.5 and 6.4), a proposal's preview or a version compare
// (docs/DECISION-CONTRACT.md 6.6) marks on the canvas. Pure. The review model, the overlay and the
// decision flow work out the sets; the canvas looks each item up by its own id: an element card by its
// element, a stage header by its stage, a lane header by its lane, a connector by its link and a
// journey row by its journey.

/**
 * The ids a suggestion or a branch adds, changes, and touches on the line being hovered; and, for
 * a branch's overlay, the ids it removes and moves, and its ghosts. The overlay's sets are
 * optional, so a suggestion's preview, which has none of them, still builds its marks as it did:
 * a set that is left out marks nothing.
 */
export interface CanvasMarks {
  added: ReadonlySet<Id>;
  changed: ReadonlySet<Id>;
  hovered: ReadonlySet<Id>;
  /** What the branch removes, drawn faded and struck through (BRANCH-CONTRACT 6.4). */
  removed?: ReadonlySet<Id>;
  /** Elements at their new place, and stages and lanes that moved. */
  moved?: ReadonlySet<Id>;
  /** Ghost id → the moved element it stands for: the place the element was. */
  ghosts?: ReadonlyMap<Id, Id>;
}

/** No marks at all: the canvas outside a review or an overlay. */
export const NO_MARKS: CanvasMarks = Object.freeze({
  added: new Set<Id>(),
  changed: new Set<Id>(),
  hovered: new Set<Id>(),
  removed: new Set<Id>(),
  moved: new Set<Id>(),
  ghosts: new Map<Id, Id>(),
});

/**
 * Whether the canvas has marks of any kind: a suggestion's preview, a branch's overlay, a
 * proposal's preview or a compare. It has when any of the sets holds an id, a hovered one
 * included. `NO_MARKS`, a canvas given no marks, and a preview that marks nothing (every set
 * empty) have none. The canvas can't tell an empty preview from no preview, and draws it as it
 * would draw none: what only belongs to the plain grid, the investigation markers, comes back
 * with it (DECISION-CONTRACT 6.6).
 */
export function hasMarks(marks: CanvasMarks): boolean {
  return (
    marks.added.size > 0 ||
    marks.changed.size > 0 ||
    marks.hovered.size > 0 ||
    (marks.removed?.size ?? 0) > 0 ||
    (marks.moved?.size ?? 0) > 0 ||
    (marks.ghosts?.size ?? 0) > 0
  );
}

/**
 * Whose marks they are, which decides the words they add to a name: a suggestion's preview
 * (", suggested"), a branch (", added in this branch"), a proposal's preview (", added by the
 * proposal") or a compare of two versions (", added in this version"). Removed, moved and ghost
 * read the same in all four.
 */
export type MarksContext = 'suggestion' | 'branch' | 'proposal' | 'version';

/** One item's mark. */
export type CanvasMark = 'added' | 'removed' | 'moved' | 'changed' | 'ghost';

/**
 * How one item is marked: its mark, and whether its line is hovered. A ghost is always a ghost;
 * otherwise, when an id is in several sets, added wins, then removed, then moved, then changed.
 */
export interface ReviewMark {
  mark: CanvasMark | null;
  hovered: boolean;
}

/** An item with no mark, shared so unmarked items compare equal. */
export const NO_REVIEW_MARK: ReviewMark = Object.freeze({ mark: null, hovered: false });

/** The mark of the item with this id, by the precedence in `ReviewMark`. */
function markOf(marks: CanvasMarks, id: Id): CanvasMark | null {
  if (marks.ghosts?.has(id) === true) {
    return 'ghost';
  }
  if (marks.added.has(id)) {
    return 'added';
  }
  if (marks.removed?.has(id) === true) {
    return 'removed';
  }
  if (marks.moved?.has(id) === true) {
    return 'moved';
  }
  return marks.changed.has(id) ? 'changed' : null;
}

/** The mark of the item with this id. */
export function reviewMarkOf(marks: CanvasMarks, id: Id): ReviewMark {
  const mark = markOf(marks, id);
  const hovered = marks.hovered.has(id);
  return mark === null && !hovered ? NO_REVIEW_MARK : { mark, hovered };
}

/** Whether the item with this id is a ghost: the place a moved element was. */
export function isGhost(marks: CanvasMarks, id: Id): boolean {
  return marks.ghosts?.has(id) === true;
}

/** The attributes that carry a mark to the stylesheet; none for an unmarked item. */
export interface ReviewMarkAttributes {
  'data-mark'?: CanvasMark;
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
