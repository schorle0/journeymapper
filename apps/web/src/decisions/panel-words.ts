import { LOCAL_USER_ID } from '@journeymapper/model';
import type { Branch, Decision, Investigation, Proposal } from '@journeymapper/model';

import { daysAgoText, formatDate } from '../format.js';

// The words of the Decisions panel, its forms and its lists (DECISION-CONTRACT 6.2, 6.4 and 6.5,
// APP-CONTRACT 6.2): plain English, UK spelling, sentence case, short, no exclamation marks. A
// message from the server is shown as it is, never reworded.

const MS_PER_DAY = 86_400_000;

// --- The panel and its tabs -----------------------------------------------------------------------

/** The panel's heading and name. */
export const DECISIONS_LABEL = 'Decisions';

/** The tablist's name. */
export const DECISIONS_TABS_LABEL = 'Decisions, versions and investigations';

/** The four tabs. */
export const WAITING_TAB = 'Waiting';
export const DECIDED_TAB = 'Decided';
export const VERSIONS_TAB = 'Versions';
export const INVESTIGATIONS_TAB = 'Investigations';

export const LOADING_TEXT = 'Loading decisions…';
export const LOAD_FAILED_TEXT =
  "The decisions can't be loaded right now. They load again once the server answers.";

/** What stands in for a journey's name when the journey is gone. */
export const GONE_JOURNEY_NAME = 'A journey that no longer exists';

/** What stands in for a proposal's title when the proposal can't be found. */
export const GONE_PROPOSAL_TITLE = 'A proposal that no longer exists';

// --- The Waiting tab ------------------------------------------------------------------------------

export const WAITING_EMPTY_TEXT =
  'No decisions waiting. When a gap is ready, ask Claude to turn it into a proposal.';

/** On a waiting proposal whose last decision opened an investigation that isn't closed. */
export const INVESTIGATING_TEXT = 'Investigating';

/** "1 conflict", "2 conflicts". */
export function conflictsText(count: number): string {
  return count === 1 ? '1 conflict' : `${count} conflicts`;
}

/**
 * Where a proposal came from: "From 3 branches: Community nurse, Home care worker, GP" with the
 * roles of the branches the person can see, in the proposal's own order (a branch they can't see
 * is skipped, but still counts); "Drafted by Claude"; "From you" for a proposal the local user
 * filed, "From a person" for any other.
 */
export function sourceText(proposal: Proposal, branches: readonly Branch[]): string {
  const { source } = proposal;
  switch (source.kind) {
    case 'branches': {
      const roles = new Map(branches.map((branch) => [branch.id, branch.authorRole]));
      const seen = source.branchIds.flatMap((id) => {
        const role = roles.get(id);
        return role === undefined ? [] : [role];
      });
      const count = source.branchIds.length;
      const from = `From ${count} ${count === 1 ? 'branch' : 'branches'}`;
      return seen.length === 0 ? from : `${from}: ${seen.join(', ')}`;
    }
    case 'assistant':
      return 'Drafted by Claude';
    case 'person':
      return source.userId === LOCAL_USER_ID ? 'From you' : 'From a person';
  }
}

/** How long ago something happened, in whole days: "today", "yesterday", "2 days ago". */
export function ageText(createdAt: string, now: string): string {
  return daysAgoText((Date.parse(now) - Date.parse(createdAt)) / MS_PER_DAY);
}

// --- The Decided tab ------------------------------------------------------------------------------

export const DECIDED_EMPTY_TEXT = 'No decisions yet.';

/**
 * What a decision did: "Merged into version 3", "Declined", "Investigation opened". A merge whose
 * version isn't known says just "Merged".
 */
export function outcomeText(outcome: Decision['outcome'], versionNumber?: number): string {
  switch (outcome) {
    case 'merge':
      return versionNumber === undefined ? 'Merged' : `Merged into version ${versionNumber}`;
    case 'decline':
      return 'Declined';
    case 'investigate':
      return 'Investigation opened';
  }
}

/** Each loop level in words. */
export const LOOP_TEXT: Readonly<Record<Decision['loop'], string>> = {
  single: 'Single loop',
  double: 'Double loop',
  triple: 'Triple loop',
};

/** The most of a rationale the list shows, in characters. */
export const RATIONALE_START_LENGTH = 120;

/**
 * The start of a rationale: its whitespace run together, cut at 120 characters, with an ellipsis
 * when something was cut.
 */
export function rationaleStart(rationale: string): string {
  const flat = rationale.replace(/\s+/g, ' ').trim();
  const characters = Array.from(flat);
  if (characters.length <= RATIONALE_START_LENGTH) {
    return flat;
  }
  return `${characters.slice(0, RATIONALE_START_LENGTH).join('').trimEnd()}…`;
}

// --- The Versions tab -----------------------------------------------------------------------------

export const NO_JOURNEY_TEXT = 'Open a journey to see its versions.';
export const NO_VERSIONS_TEXT = 'No versions yet.';

/** "Version 3". */
export function versionText(number: number): string {
  return `Version ${number}`;
}

/** A version with no decision behind it, which is every version 1 (D27). */
export const RELEASED_WITHOUT_DECISION_TEXT = 'Released without a decision';

/** "Merged: Move the pharmacy call"; just "Merged" when the proposal can't be found. */
export function mergedText(proposalTitle?: string): string {
  return proposalTitle === undefined ? 'Merged' : `Merged: ${proposalTitle}`;
}

/** Compares a version with the one before it. */
export const SHOW_CHANGES_LABEL = 'Show changes';

/** The compare form's heading, button and two selects. */
export const COMPARE_HEADING = 'Compare';
export const COMPARE_LABEL = 'Compare';
export const COMPARE_FROM_LABEL = 'From';
export const COMPARE_TO_LABEL = 'To';

/** The draft, in the compare form's `To` select. */
export const DRAFT_LABEL = 'The draft';

/** Beside the disabled Compare button, when both selects name the same version. */
export const COMPARE_SAME_TEXT = 'Choose two different versions to compare.';

// --- The Investigations tab -----------------------------------------------------------------------

export const INVESTIGATIONS_EMPTY_TEXT = 'No investigations yet.';

/** Each status in words. */
export const INVESTIGATION_STATUS_TEXT: Readonly<Record<Investigation['status'], string>> = {
  open: 'Open',
  reporting: 'Reporting',
  closed: 'Closed',
};

/** Moves an open investigation to reporting. */
export const MARK_REPORTING_LABEL = 'Mark as reporting';

/** Closes an open or reporting investigation. */
export const CLOSE_INVESTIGATION_LABEL = 'Close';

/** On the button whose change is on its way. */
export const SAVING_LABEL = 'Saving…';

/** When a status change fails without a message of its own. */
export const STATUS_FAILED_TEXT = 'The status could not be changed. Try again.';

/** When an investigation has neither a step nor a gap that can be found. */
export const NO_STEP_TEXT = 'No step';

/** "A gap in Return home", for an investigation on a gap that has no step of its own. */
export function gapInText(stageName: string): string {
  return `A gap in ${stageName}`;
}

/** "Owner: Pharmacist". */
export function ownerText(role: string): string {
  return `Owner: ${role}`;
}

export const NO_DUE_DATE_TEXT = 'No due date';

/** The calendar day (UTC) of an ISO time, as "2026-11-03". */
function dayOf(iso: string): string {
  return new Date(iso).toISOString().slice(0, 10);
}

/**
 * Whether an investigation that isn't closed is past its due day at `now`: from the day after it
 * (UTC), never on the day itself, as the board page reads it.
 */
export function isOverdue(dueAt: string, status: Investigation['status'], now: string): boolean {
  return status !== 'closed' && dayOf(dueAt) < dayOf(now);
}

/**
 * When an investigation is due: "Due 3 Nov 2026", or "Overdue 3 Nov 2026" once `now` is past it
 * and the investigation isn't closed. A due date is a day, so it reads in UTC, the zone the form
 * stores it in: it is the same day for everyone.
 */
export function dueText(dueAt: string, status: Investigation['status'], now: string): string {
  const date = formatDate(dueAt, 'UTC');
  return `${isOverdue(dueAt, status, now) ? 'Overdue' : 'Due'} ${date}`;
}

// --- The release form -----------------------------------------------------------------------------

export const RELEASE_HEADING = 'Propose releasing the draft';

/** "The draft of Frailty pathway has changes not in version 2." */
export function releaseIntroText(journeyName: string, versionNumber: number): string {
  return `The draft of ${journeyName} has changes not in version ${versionNumber}.`;
}

export const TITLE_LABEL = 'Title';
export const DEFAULT_RELEASE_TITLE = 'Release the draft changes';
export const WHY_LABEL = 'Why';
export const FILE_PROPOSAL_LABEL = 'File proposal';
export const FILING_LABEL = 'Filing…';

/** The longest a proposal's title may be, as the model holds it. */
export const TITLE_MAX_LENGTH = 120;

export const TITLE_BLANK_TEXT = 'Give the proposal a title.';
export const TITLE_TOO_LONG_TEXT = `Keep the title to ${TITLE_MAX_LENGTH} characters or fewer.`;
export const WHY_BLANK_TEXT = 'Write why the draft should be released.';

/** When filing fails without a message of its own. */
export const FILE_FAILED_TEXT = 'The proposal could not be filed. Try again.';

// --- The investigation form -----------------------------------------------------------------------

export const INVESTIGATION_FORM_HEADING = 'Open an investigation';
export const HYPOTHESIS_LABEL = 'Hypothesis';
export const OWNER_ROLE_LABEL = 'Owner role';
export const DUE_DATE_LABEL = 'Due date';
export const OPEN_INVESTIGATION_LABEL = 'Open investigation';
export const OPENING_LABEL = 'Opening…';
export const CANCEL_LABEL = 'Cancel';

/** The longest a hypothesis and an owner role may be, as the model holds them. */
export const HYPOTHESIS_MAX_LENGTH = 2000;
export const OWNER_ROLE_MAX_LENGTH = 120;

export const HYPOTHESIS_BLANK_TEXT = 'Write the hypothesis to test.';
export const HYPOTHESIS_TOO_LONG_TEXT = 'Keep the hypothesis to 2,000 characters or fewer.';
export const OWNER_ROLE_BLANK_TEXT = 'Give the role that owns the investigation.';
export const OWNER_ROLE_TOO_LONG_TEXT = `Keep the owner role to ${OWNER_ROLE_MAX_LENGTH} characters or fewer.`;

/** When opening fails without a message of its own. */
export const OPEN_FAILED_TEXT = 'The investigation could not be opened. Try again.';

/**
 * A date input's value ("2026-11-03") as that day at 00:00 UTC, an ISO datetime. `undefined` for
 * a blank value, and for one that isn't a day on the calendar ("2026-02-31"), which a date input
 * never gives.
 */
export function dueDateToIso(value: string): string | undefined {
  const iso = `${value}T00:00:00.000Z`;
  const date = new Date(iso);
  // Only the one spelling a date input gives survives the round trip, and a day that rolls over
  // (Feb 31 into Mar 3) comes back as another day.
  return Number.isNaN(date.getTime()) || date.toISOString() !== iso ? undefined : iso;
}
