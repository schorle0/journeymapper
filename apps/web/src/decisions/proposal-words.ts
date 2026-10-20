import type { Decision, Investigation } from '@journeymapper/model';

import { daysAgoText, formatDate, formatDateTime } from '../format';

// The words of the proposal view, the decide form and the decision view (DECISION-CONTRACT 6.3
// and 6.4, APP-CONTRACT 6.2): plain English, UK spelling, sentence case, short, no exclamation
// marks. A message from the server or the model is shown as it is, never reworded. Lines are
// numbered from 1 for people; the model and the server count them from 0.

/** "1 line", "3 lines"; the same for any noun whose plural adds an s. */
function counted(count: number, noun: string): string {
  return `${count} ${count === 1 ? noun : `${noun}s`}`;
}

/** "4", "4 and 5", "4, 5 and 6": line numbers, from 1. */
function numbersText(indexes: readonly number[]): string {
  const numbers = indexes.map((index) => String(index + 1));
  const last = numbers.pop();
  if (last === undefined) {
    return '';
  }
  return numbers.length === 0 ? last : `${numbers.join(', ')} and ${last}`;
}

/** "17,000": a count with the thousands marked, as the limits are written. */
function thousands(count: number): string {
  return count.toLocaleString('en-GB');
}

// --- Shared ------------------------------------------------------------------------------------

/** Back to the Decisions panel, from a proposal or a decision. */
export const BACK_LABEL = 'Back to decisions';

/** What stands in for a journey's name when the journey is gone. */
export const GONE_JOURNEY_NAME = 'A journey that no longer exists';

/** When a call fails without a message of its own. */
export const REQUEST_FAILED_TEXT = "The request didn't go through. Try again.";

/** Under a field that is longer than the server takes: "Keep the title to 120 characters or fewer." */
export function tooLongText(what: string, max: number): string {
  return `Keep ${what} to ${thousands(max)} characters or fewer.`;
}

// --- The proposal: its heading -----------------------------------------------------------------

/** The name of the proposal view for screen readers. */
export const PROPOSAL_LABEL = 'Proposal';

/** Where a proposal came from (DECISION-CONTRACT 6.2): "From 3 branches: Community nurse, GP". */
export function fromBranchesText(count: number, roles: readonly string[]): string {
  const from = `From ${count === 1 ? '1 branch' : `${count} branches`}`;
  return roles.length === 0 ? from : `${from}: ${roles.join(', ')}`;
}

export const DRAFTED_BY_CLAUDE_TEXT = 'Drafted by Claude';
export const FROM_YOU_TEXT = 'From you';
export const FROM_A_PERSON_TEXT = 'From a person';

/** When the proposal was filed: "Filed today, 17 Oct 2026", "Filed 3 days ago, 14 Oct 2026". */
export function filedText(createdAt: string, days: number): string {
  return `Filed ${daysAgoText(days)}, ${formatDate(createdAt)}`;
}

/**
 * What a decision did (DECISION-CONTRACT 6.2): "Merged into version 3", "Declined",
 * "Investigation opened". A merge whose version can't be found says just "Merged".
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

/** On an open proposal whose last decision opened an investigation that isn't closed. */
export const INVESTIGATING_TEXT = 'Investigating';

/** How a proposal that isn't simply waiting stands: "Merged into version 3", "Declined", "Investigating". */
export function standingText(
  state: 'merged' | 'declined' | 'investigating',
  versionNumber?: number,
): string {
  switch (state) {
    case 'merged':
      return outcomeText('merge', versionNumber);
    case 'declined':
      return outcomeText('decline');
    case 'investigating':
      return INVESTIGATING_TEXT;
  }
}

/** Opens the decision that says how the proposal stands. */
export const OPEN_DECISION_LABEL = 'Open the decision';

/** In place of what the review shows, when the review failed without a message. */
export const REVIEW_FAILED_TEXT = "This proposal can't be reviewed right now.";

// --- Why ---------------------------------------------------------------------------------------

export const WHY_HEADING = 'Why';
export const EDIT_LABEL = 'Edit';
export const TITLE_LABEL = 'Title';
export const RATIONALE_LABEL = 'Why';
export const SAVE_LABEL = 'Save';
export const SAVING_LABEL = 'Saving…';
export const CANCEL_LABEL = 'Cancel';

export const TITLE_BLANK_TEXT = 'Give the proposal a title.';
export const RATIONALE_BLANK_TEXT = 'Write why this change is needed.';
/** The thing that is too long, as `tooLongText` names it. */
export const TITLE_NAME = 'the title';
export const RATIONALE_NAME = 'it';

/** After the title or the rationale is saved, for the panel's live region. */
export const SAVED_TEXT = 'Saved the proposal.';

// --- Evidence and the accounts behind it -------------------------------------------------------

export const EVIDENCE_HEADING = 'Evidence';
export const NO_EVIDENCE_TEXT = 'No evidence attached.';
export const ACCOUNTS_HEADING = 'Accounts behind it';

/** When none of the branches a proposal names can be seen (not loaded yet, say). */
export const ACCOUNTS_MISSING_TEXT = "The branches behind it can't be shown right now.";

// --- What it changes ---------------------------------------------------------------------------

export const CHANGES_HEADING = 'What it changes';
export const STAGES_LABEL = 'Stages';
export const STEPS_LABEL = 'Steps';
export const ROLES_LABEL = 'Roles';
export const AGENTS_LABEL = 'Agents';
export const OUTCOMES_LABEL = 'Outcomes';
export const NONE_TEXT = 'None';

/** One list of the impact: "Stages: Return home, Access care", or "Roles: None". */
export function listText(label: string, items: readonly string[]): string {
  return `${label}: ${items.length === 0 ? NONE_TEXT : items.join(', ')}`;
}

/** "Outcomes:", ahead of the list of statements; "Outcomes: None" when there are none. */
export function outcomesText(count: number): string {
  return count === 0 ? listText(OUTCOMES_LABEL, []) : `${OUTCOMES_LABEL}:`;
}

/** "Checks after: 3 warnings", "Checks after: 1 warning", "Checks after: No warnings". */
export function checksAfterText(count: number): string {
  return `Checks after: ${count === 0 ? 'No warnings' : counted(count, 'warning')}`;
}

// --- Conflicts ---------------------------------------------------------------------------------

export const CONFLICTS_HEADING = 'Conflicts';

/** A line by its number and words: "Line 3: Link 'Call the pharmacy' to an element". */
export function numberedLineText(index: number, text: string): string {
  return `Line ${index + 1}: ${text}`;
}

// --- Released with it --------------------------------------------------------------------------

export const RELEASED_HEADING = 'Released with it';

/** "The draft has 2 changes that aren't in version 2 yet. Merging releases them too." */
export function releasedWithText(count: number, versionNumber: number): string {
  return count === 1
    ? `The draft has 1 change that isn't in version ${versionNumber} yet. Merging releases it too.`
    : `The draft has ${count} changes that aren't in version ${versionNumber} yet. Merging releases them too.`;
}

// --- Lines -------------------------------------------------------------------------------------

export const LINES_HEADING = 'Lines';

/** The mark on a line that has a conflict: a word, so colour never carries it alone. */
export const CONFLICT_MARK = 'Conflict';

export const REMOVE_LINE_LABEL = 'Remove line';

/** In place of the lines, for a proposal with none (a person's proposal to release the draft). */
export const NO_LINES_TEXT =
  "This proposal has no lines of its own. Merging releases the draft's changes.";

/** The line's number, ahead of its words. */
export function lineNumberText(index: number): string {
  return `${index + 1}.`;
}

/** The confirmation's title: "Remove this line and the 2 lines that need it?" */
export function removeTitle(dependants: number): string {
  return dependants === 1
    ? 'Remove this line and the line that needs it?'
    : `Remove this line and the ${dependants} lines that need it?`;
}

/** The confirmation's message: "Lines 4 and 5 need line 3, so they go too." */
export function removeMessage(index: number, dependants: readonly number[]): string {
  return dependants.length === 1
    ? `Line ${numbersText(dependants)} needs line ${index + 1}, so it goes too.`
    : `Lines ${numbersText(dependants)} need line ${index + 1}, so they go too.`;
}

/** The confirmation's button: "Remove 3 lines". */
export function removeConfirmLabel(count: number): string {
  return `Remove ${counted(count, 'line')}`;
}

/** After lines are removed, for the panel's live region: "Removed 3 lines.", "Removed the line." */
export function removedText(count: number): string {
  return count === 1 ? 'Removed the line.' : `Removed ${count} lines.`;
}

// --- The decide form ---------------------------------------------------------------------------

export const DECIDE_HEADING = 'Decide';
export const OUTCOME_LEGEND = 'Your decision';

/** The outcomes, as the radio group offers them. */
export function outcomeOptionText(outcome: Decision['outcome'], nextVersion: number): string {
  switch (outcome) {
    case 'merge':
      return `Merge into version ${nextVersion}`;
    case 'decline':
      return 'Decline';
    case 'investigate':
      return 'Investigate first';
  }
}

export const WHY_DECIDED_LABEL = 'Why you decided this';
export const WHY_DECIDED_BLANK_TEXT = 'Write why you decided this.';

export const LOOP_LEGEND = 'Loop';

/** Each loop level in words (DECISION-CONTRACT 6.2): "Double loop". */
export const LOOP_TEXT: Readonly<Record<Decision['loop'], string>> = {
  single: 'Single loop',
  double: 'Double loop',
  triple: 'Triple loop',
};

/** Each loop level with what it means, as the radio group offers them. */
export const LOOP_OPTION_TEXT: Readonly<Record<Decision['loop'], string>> = {
  single: 'Single loop: tactics within the current design',
  double: 'Double loop: changes the design itself',
  triple: 'Triple loop: changes the purpose',
};

/** Why the model suggests each loop (DECISION-CONTRACT 2.3, `suggestLoop`). */
const LOOP_REASON: Readonly<Record<Decision['loop'], string>> = {
  single: 'no step changes',
  double: 'steps change',
  triple: 'the purpose changes',
};

/** Beside the loop: "Suggested: double loop, because steps change." */
export function suggestedLoopText(loop: Decision['loop']): string {
  return `Suggested: ${LOOP_TEXT[loop].toLowerCase()}, because ${LOOP_REASON[loop]}.`;
}

export const RELEASE_NOTE_LABEL = 'Release note';
export const HYPOTHESIS_LABEL = 'Hypothesis';
export const OWNER_ROLE_LABEL = 'Owner role';
export const DUE_DATE_LABEL = 'Due date';
export const STEP_LABEL = 'Step';
export const NO_STEP_OPTION = 'No step';

export const HYPOTHESIS_BLANK_TEXT = 'Write the hypothesis to test.';
export const OWNER_ROLE_BLANK_TEXT = 'Give the role that owns the investigation.';
/** The things that can be too long, as `tooLongText` names them. */
export const HYPOTHESIS_NAME = 'the hypothesis';
export const OWNER_ROLE_NAME = 'the owner role';

/** The button, saying what it does. */
export function submitLabel(outcome: Decision['outcome'], nextVersion: number): string {
  switch (outcome) {
    case 'merge':
      return `Merge and release version ${nextVersion}`;
    case 'decline':
      return 'Decline proposal';
    case 'investigate':
      return 'Open investigation';
  }
}

/** The button while its call is in flight, saying what is happening. */
export const SENDING_LABEL: Readonly<Record<Decision['outcome'], string>> = {
  merge: 'Merging…',
  decline: 'Declining…',
  investigate: 'Opening…',
};

/** The confirmation before a merge. */
export function mergeConfirmTitle(nextVersion: number): string {
  return `Merge this proposal and release version ${nextVersion}?`;
}
export const MERGE_CONFIRM_MESSAGE = 'People and agents reading the official version get it.';

// --- After deciding, for the shell's status area (DECISION-CONTRACT 6.3) ------------------------

/** After a merge: "Released version 3." */
export function releasedVersionText(versionNumber: number): string {
  return `Released version ${versionNumber}.`;
}
export const DECLINED_DONE_TEXT = 'Declined the proposal.';
export const INVESTIGATION_OPENED_TEXT = 'Opened an investigation.';

// --- A decision --------------------------------------------------------------------------------

/** The name of the decision view for screen readers. */
export const DECISION_LABEL = 'Decision';

/**
 * Who decided and when: "Decided by you, 20 Oct 2026, 14:05", "Decided by you and a person, …".
 * `who` is in words already; with no one in it, it says "a person".
 */
export function decidedByText(who: readonly string[], decidedAt: string): string {
  const names = who.length === 0 ? 'a person' : who.join(' and ');
  return `Decided by ${names}, ${formatDateTime(decidedAt)}`;
}

export const DECISION_WHY_HEADING = 'Why';
export const PROPOSAL_HEADING = 'Proposal';
export const SHOW_PROPOSAL_LABEL = 'Show the proposal';
export const VERSION_HEADING = 'Version';
export const INVESTIGATION_HEADING = 'Investigation';

/** "Version 3": the button that opens the version's changes. */
export function versionText(versionNumber: number): string {
  return `Version ${versionNumber}`;
}

/** Under the version: "Released 20 Oct 2026". */
export function releasedOnText(releasedAt: string): string {
  return `Released ${formatDate(releasedAt)}`;
}

/** When the version a merge released or the investigation a decision opened can't be found. */
export const VERSION_GONE_TEXT = "The version it released can't be found.";
export const INVESTIGATION_GONE_TEXT = "The investigation it opened can't be found.";

/** "Owner: Pharmacist". */
export function ownerText(role: string): string {
  return `Owner: ${role}`;
}

/**
 * When an investigation is due: "Due 3 Nov 2026", or "No due date". A due date is a day, stored
 * as 00:00 UTC, so it reads in UTC: the same day for everyone.
 */
export function dueText(dueAt: string | undefined): string {
  return dueAt === undefined ? 'No due date' : `Due ${formatDate(dueAt, 'UTC')}`;
}

/** Each investigation status in words (DECISION-CONTRACT 6.5). */
export const INVESTIGATION_STATUS_TEXT: Readonly<Record<Investigation['status'], string>> = {
  open: 'Open',
  reporting: 'Reporting',
  closed: 'Closed',
};

/** "Status: Open". */
export function statusText(status: Investigation['status']): string {
  return `Status: ${INVESTIGATION_STATUS_TEXT[status]}`;
}
