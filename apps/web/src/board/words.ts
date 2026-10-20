import { LOCAL_USER } from '@journeymapper/model';
import type { Decision, Gap, Investigation, Proposal } from '@journeymapper/model';

import { daysAgoText, formatDate } from '../format.js';

// The board page's words (DECISION-CONTRACT 6.8, APP-CONTRACT 6.2). Leaders read the board and
// print it, so the words are plain, short British English in sentence case. A message from the
// server is shown as it is, never reworded.

const MS_PER_DAY = 86_400_000;

/** The page's heading, and the link to it from the working grid's top bar. */
export const BOARD_TITLE = 'Board';

/** The browser tab's title while the board is open. */
export const BOARD_PAGE_TITLE = 'Board · journeymapper';

/** The link back to the working grid, as My step words it. */
export const WORKING_GRID_LABEL = 'Working grid';

/** The journey select's label. */
export const JOURNEY_LABEL = 'Journey';

/** While the decision flow loads. */
export const LOADING_TEXT = 'Loading the board…';

/** When the decision flow can't be loaded. */
export const FAILED_TEXT =
  "The board can't be loaded right now. It loads again once the server answers.";

/** When the workspace holds no journey to put on the board. */
export const NO_JOURNEYS_TEXT = 'No journeys yet. Map one on the working grid first.';

/** The heading's official version: "Version 2, released 20 Oct 2026". */
export function versionReleasedText(number: number, releasedAt: string): string {
  return `Version ${number}, released ${formatDate(releasedAt)}`;
}

/** When the journey has no official version. */
export const NO_VERSION_TEXT = 'No official version yet';

/** Names the date in the heading for people who can't see where it sits. */
export const TODAY_LABEL = 'Today: ';

// --- The summary ---------------------------------------------------------------------------------

export const SUMMARY_HEADING = 'Summary';
export const NO_SUMMARY_TEXT = 'No summary yet. Ask Claude to write the board summary.';

/** Under the summary: "Written by Claude (claude-code), 20 Oct 2026". `by` is `verifiedByText`'s. */
export function writtenByText(by: string, writtenAt: string): string {
  return `Written by ${by}, ${formatDate(writtenAt)}`;
}

export const REMOVE_SUMMARY_LABEL = 'Remove summary';
export const REMOVING_SUMMARY_LABEL = 'Removing…';
export const REMOVE_SUMMARY_TITLE = 'Remove the summary';
/** The confirmation before removing the summary, in the contract's words. */
export const REMOVE_SUMMARY_QUESTION = 'Remove the board summary? Claude can write a new one.';

// --- Metrics -------------------------------------------------------------------------------------

export const PEOPLE_HEADING = 'For people';
export const BUSINESS_HEADING = 'For the business';
export const NO_PEOPLE_METRICS_TEXT = 'No person metrics yet.';
export const NO_BUSINESS_METRICS_TEXT = 'No business metrics yet.';
export const SYNTHETIC_TEXT = 'Synthetic demo data';

/** The target in words: "Target: below 3 days", "Target: above 85 %", or "No target set". */
export function targetText(
  threshold: { op: '<' | '>'; value: number } | undefined,
  formatValue: (value: number) => string,
): string {
  if (threshold === undefined) {
    return 'No target set';
  }
  return `Target: ${threshold.op === '<' ? 'below' : 'above'} ${formatValue(threshold.value)}`;
}

// --- Gaps ----------------------------------------------------------------------------------------

export const GAPS_HEADING = 'Top gaps';

/** The Gaps tab's words for a gap that a proposal already covers, and for one with a label. */
export const IN_PROPOSAL_TEXT = 'In a proposal';

/** "1 branch", "3 branches". */
function branches(count: number): string {
  return count === 1 ? '1 branch' : `${count} branches`;
}

/**
 * What a gap is, with how many branches say so, as the Gaps tab words it (copied from
 * `branches/words.ts`): "Missing in 2 branches", "Moved in 2 branches", "Done differently in 1
 * branch", "Extra step in 3 branches".
 */
export function gapKindText(kind: Gap['kind'], count: number): string {
  const words = {
    missing: 'Missing',
    moved: 'Moved',
    differs: 'Done differently',
    extra: 'Extra step',
  };
  return `${words[kind]} in ${branches(count)}`;
}

/** The roles behind a gap: "Community nurse, GP". */
export function rolesText(roles: readonly string[]): string {
  return roles.join(', ');
}

/** After the five gaps listed: "3 more". */
export function moreGapsText(count: number): string {
  return `${count} more`;
}

// --- Investigations ------------------------------------------------------------------------------

export const INVESTIGATIONS_HEADING = 'Open investigations';

/** An investigation's status in words (DECISION-CONTRACT 6.5). */
export const INVESTIGATION_STATUS_WORDS: Readonly<Record<Investigation['status'], string>> = {
  open: 'Open',
  reporting: 'Reporting',
  closed: 'Closed',
};

/** Who owns an investigation: "Owner: Pharmacist". */
export function ownerText(role: string): string {
  return `Owner: ${role}`;
}

export const NO_DUE_TEXT = 'No due date';
export const OVERDUE_TEXT = 'Overdue';

/** The due date: "Due 3 Nov 2026". */
export function dueText(dueAt: string): string {
  return `Due ${formatDate(dueAt)}`;
}

/** The calendar day (UTC) of an ISO time, as "2026-11-03". */
function dayOf(iso: string): string {
  return new Date(iso).toISOString().slice(0, 10);
}

/** Whether an investigation's due day has passed: from the day after it, never on the day itself. */
export function isOverdue(dueAt: string, now: string): boolean {
  return dayOf(dueAt) < dayOf(now);
}

// --- Decisions waiting ---------------------------------------------------------------------------

export const WAITING_HEADING = 'Decisions waiting';
export const INVESTIGATING_TEXT = 'Investigating';

/**
 * Where a proposal came from (DECISION-CONTRACT 6.2): "From 3 branches", "Drafted by Claude",
 * "From you". A proposal from someone else reads "From a person".
 */
export function proposalSourceText(source: Proposal['source']): string {
  switch (source.kind) {
    case 'branches':
      return `From ${branches(source.branchIds.length)}`;
    case 'assistant':
      return 'Drafted by Claude';
    case 'person':
      return source.userId === LOCAL_USER.userId ? 'From you' : 'From a person';
  }
}

/** How long ago: "today", "yesterday", "2 days ago", in whole days and never in the future. */
export function ageText(from: string, now: string): string {
  return daysAgoText(Math.max(0, Math.floor((Date.parse(now) - Date.parse(from)) / MS_PER_DAY)));
}

// --- Last decisions ------------------------------------------------------------------------------

export const LAST_DECISIONS_HEADING = 'Last decisions';

/** What each decision did, in words. */
export const OUTCOME_WORDS: Readonly<Record<Decision['outcome'], string>> = {
  merge: 'Merged',
  decline: 'Declined',
  investigate: 'Investigation opened',
};

/** The version a merge released: "Version 3". */
export function versionText(number: number): string {
  return `Version ${number}`;
}

/** What a list says when it has nothing in it. */
export const NONE_TEXT = 'None';
