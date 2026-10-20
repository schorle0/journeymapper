import type { Id } from '@journeymapper/model';

// What the decision flow tells the canvas that the workspace state does not (docs/DECISION-CONTRACT.md
// 6.6): which elements are under investigation, and how many gaps and waiting proposals each
// journey has. The shell works both out from the flow and the branches; the canvas only looks them
// up by id, and draws nothing of its own accord.

/** A journey's counts for its level 0 row: its open gaps, and the proposals waiting on it. */
export interface JourneyCounts {
  gaps: number;
  waiting: number;
}

/**
 * No element is under investigation: the canvas's default. One shared set, so a canvas that is
 * given none doesn't hand its memoised levels a new value on every render.
 */
export const NO_INVESTIGATIONS: ReadonlySet<Id> = Object.freeze(new Set<Id>());

/** No journey has any counts, so every row says "none": the canvas's default, shared likewise. */
export const NO_COUNTS: ReadonlyMap<Id, JourneyCounts> = Object.freeze(
  new Map<Id, JourneyCounts>(),
);
