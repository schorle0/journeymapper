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

/**
 * What a suggestion's mark adds to an item's accessible name (MCP contract 8.4), so the mark
 * never rests on colour or on the tag alone: ", suggested", ", changed by the suggestion", or
 * nothing.
 */
export function reviewNameText(mark: 'added' | 'changed' | null): string {
  switch (mark) {
    case 'added':
      return ', suggested';
    case 'changed':
      return ', changed by the suggestion';
    case null:
      return '';
  }
}
