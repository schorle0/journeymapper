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
