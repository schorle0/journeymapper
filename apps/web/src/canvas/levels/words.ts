import type { DetailPage } from '@journeymapper/model';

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

/**
 * What that adds to the element's accessible name, after any other words but ", has detail"
 * (`DETAIL_NAME_TEXT`), which comes last.
 */
export const INVESTIGATION_NAME_TEXT = ', under investigation';

/** The small marker on an element with detail pages or a child journey (DEPTH-CONTRACT 6.3). */
export const DETAIL_TAG_WORD = 'Detail';

/**
 * What that adds to the element's accessible name. Always last, after ", under investigation", so
 * every name of a step with detail ends with it.
 */
export const DETAIL_NAME_TEXT = ', has detail';

/**
 * What a card's name adds while a touchpoint is chosen and its step places it (VISUAL-CONTRACT
 * 5.2): ", uses Shared care record". It comes before ", has detail", which is always last.
 */
export function touchpointNameText(name: string): string {
  return `, uses ${name}`;
}

/** Items as a sentence lists them: "A", "A and B", "A, B and C". */
export function andList(items: readonly string[]): string {
  const last = items.at(-1);
  if (last === undefined) {
    return '';
  }
  return items.length === 1 ? last : `${items.slice(0, -1).join(', ')} and ${last}`;
}

// --- Level 4: a step's detail (DEPTH-CONTRACT 6.2) ----------------------------------------------

/**
 * The line under the step's title: `Detail of "Ask for help" in Access care.`, or without the
 * stage when it has no name to give.
 */
export function detailLineText(title: string, stageName: string): string {
  const stage = stageName.trim();
  return stage === '' ? `Detail of "${title}".` : `Detail of "${title}" in ${stage}.`;
}

/** A detail page's kind in a word, as the delivery manual writes it (DEPTH-CONTRACT 3.2). */
export const DETAIL_KIND_WORDS: Readonly<Record<DetailPage['kind'], string>> = {
  technical: 'Technical',
  manual: 'Manual',
  note: 'Note',
};

/**
 * Who a page is for: "For: Digital lead and Integration engineer", or "For everyone" when it names
 * nobody. Blank roles are left out.
 */
export function audienceText(roles: readonly string[]): string {
  const named = roles.map((role) => role.trim()).filter((role) => role !== '');
  return named.length === 0 ? 'For everyone' : `For: ${andList(named)}`;
}

/** The label over a page's references. */
export const REFERENCES_LABEL = 'References';

/** The name of a page's scrolling text, which holds its references and its body. */
export function pageTextLabel(title: string): string {
  return `Text of ${title}`;
}

/** The heading over the child journey's grid. */
export function childJourneyHeading(name: string): string {
  return `Blueprinted in detail: ${name}`;
}

/** The button beside it, which goes to the child journey's level 1. */
export const OPEN_JOURNEY_LABEL = 'Open this journey';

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
