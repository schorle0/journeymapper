import type { CanvasMark, MarksContext } from '../marks';

// The words the level renderers write themselves. Plain English, UK spelling, sentence case
// (contract 6.2). The badge's own words for a health status are shared from `details`.
export { HEALTH_WORDS } from '../../details';

/** A count with its noun: "1 stage", "5 stages", "0 elements". */
export function countText(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

/** The note on a card that links to elements in other stages (contract 9.4). */
export function otherStageLinksText(count: number): string {
  return count === 1 ? '1 link to another stage' : `${count} links to other stages`;
}

/** The small tag on an item a suggestion adds or changes (MCP contract 8.4). */
export const REVIEW_TAG_WORDS = { added: 'New', changed: 'Changed' } as const;

/** The small tag on an item a branch removes or moves, and on a moved element's ghost (6.4). */
export const OVERLAY_TAG_WORDS = { removed: 'Removed', moved: 'Moved', ghost: 'Was here' } as const;

/** Every mark's tag word: a suggestion's and a branch overlay's. */
export const MARK_TAG_WORDS: Readonly<Record<CanvasMark, string>> = {
  ...REVIEW_TAG_WORDS,
  ...OVERLAY_TAG_WORDS,
};

/**
 * What a mark adds to an item's accessible name (MCP contract 8.4, BRANCH-CONTRACT 6.4), so the
 * mark never rests on colour or on the tag alone. A suggestion's preview says ", suggested" and
 * ", changed by the suggestion"; a branch says ", added in this branch" and ", changed in this
 * branch". Both say ", removed", ", moved" and, for a ghost, ", moved from here". Nothing for an
 * unmarked item.
 */
export function reviewNameText(
  mark: CanvasMark | null,
  context: MarksContext = 'suggestion',
): string {
  switch (mark) {
    case 'added':
      return context === 'branch' ? ', added in this branch' : ', suggested';
    case 'changed':
      return context === 'branch' ? ', changed in this branch' : ', changed by the suggestion';
    case 'removed':
      return ', removed';
    case 'moved':
      return ', moved';
    case 'ghost':
      return ', moved from here';
    case null:
      return '';
  }
}
