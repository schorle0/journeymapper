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

/** What an added item's name ends with, by whose marks they are. */
const ADDED_NAME_TEXT: Readonly<Record<MarksContext, string>> = {
  suggestion: ', suggested',
  branch: ', added in this branch',
  proposal: ', added by the proposal',
  version: ', added in this version',
};

/** What a changed item's name ends with, by whose marks they are. */
const CHANGED_NAME_TEXT: Readonly<Record<MarksContext, string>> = {
  suggestion: ', changed by the suggestion',
  branch: ', changed in this branch',
  proposal: ', changed by the proposal',
  version: ', changed in this version',
};

/**
 * What a mark adds to an item's accessible name (MCP contract 8.4, BRANCH-CONTRACT 6.4,
 * DECISION-CONTRACT 6.6), so the mark never rests on colour or on the tag alone. A suggestion's
 * preview says ", suggested" and ", changed by the suggestion"; a branch says ", added in this
 * branch" and ", changed in this branch"; a proposal's preview says ", added by the proposal" and
 * ", changed by the proposal"; a compare says ", added in this version" and ", changed in this
 * version". All four say ", removed", ", moved" and, for a ghost, ", moved from here". Nothing for
 * an unmarked item.
 */
export function reviewNameText(
  mark: CanvasMark | null,
  context: MarksContext = 'suggestion',
): string {
  switch (mark) {
    case 'added':
      return ADDED_NAME_TEXT[context];
    case 'changed':
      return CHANGED_NAME_TEXT[context];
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

/** The small marker on an element with an open or reporting investigation (DECISION-CONTRACT 6.6). */
export const INVESTIGATION_TAG_WORD = 'Investigating';

/** What that adds to the element's accessible name, after any other words. */
export const INVESTIGATION_NAME_TEXT = ', under investigation';

/** A level 0 summary line: "Gaps: 3", or "Gaps: none" for none (DECISION-CONTRACT 6.6). */
function summaryLineText(label: string, count: number): string {
  return `${label}: ${count > 0 ? count : 'none'}`;
}

/** The journey's gaps in the level 0 summary. */
export function gapsText(count: number): string {
  return summaryLineText('Gaps', count);
}

/** The proposals waiting on the journey, in the level 0 summary. */
export function waitingText(count: number): string {
  return summaryLineText('Decisions waiting', count);
}
