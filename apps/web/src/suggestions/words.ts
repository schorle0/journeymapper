import type { Actor, Suggestion, WorkspaceState } from '@journeymapper/model';

import { formatDateTime, verifiedByText } from '../format';

// The Suggestions panel's words (MCP contract 8.3, APP-CONTRACT 6.2): plain English, UK
// spelling, sentence case, no exclamation marks. A message from the server or the model is shown
// as it is, never reworded.

// --- The inbox ---------------------------------------------------------------------------------

/** The inbox's heading, and the name of the panel. */
export const INBOX_HEADING = 'Suggestions';

/** When no suggestion is waiting. */
export const INBOX_EMPTY_TEXT =
  'No suggestions waiting. Ask Claude to map a document or structure an account, and what it suggests appears here.';

/** What stands in for a journey's name when the journey is gone. */
export const GONE_JOURNEY_NAME = 'A journey that no longer exists';

/** "1 line", "12 lines". */
export function lineCountText(count: number): string {
  return `${count} ${count === 1 ? 'line' : 'lines'}`;
}

/**
 * What a suggestion is about: the name of the journey it changes (as the workspace holds it), or
 * "New journey: <name>" for a journey it would create.
 */
export function suggestionTitle(suggestion: Suggestion, state: WorkspaceState): string {
  if (suggestion.target.kind === 'newJourney') {
    return `New journey: ${suggestion.target.name}`;
  }
  return state.journeys[suggestion.journeyId]?.draft.journey.name ?? GONE_JOURNEY_NAME;
}

/** Who wrote the suggestion: "Claude (claude-code)". */
export function whoText(source: Actor): string {
  return verifiedByText(source);
}

/** When the suggestion was filed: "17 Oct 2026, 19:30". */
export function whenText(createdAt: string): string {
  return formatDateTime(createdAt);
}

// --- The review --------------------------------------------------------------------------------

/** The name of the review panel for screen readers. */
export const REVIEW_LABEL = 'Review suggestion';

export const BACK_LABEL = 'Back to suggestions';

/** Who wrote the suggestion and when, under the review's heading. */
export function suggestedByText(source: Actor, createdAt: string): string {
  return `Suggested by ${whoText(source)}, ${whenText(createdAt)}`;
}

/** The summary of the collapsed source text. */
export const SOURCE_SUMMARY = 'What Claude worked from';

/** The legend of the lines, for screen readers; the list needs no visible heading. */
export const LINES_LEGEND = 'Lines to accept';

/** What a line says if the suggestion has no summary for it. */
export function fallbackLineText(index: number): string {
  return `Line ${index + 1}`;
}

export const SELECT_ALL_LABEL = 'Select all';
export const SELECT_NONE_LABEL = 'Select none';

/** Under a ticked line the model couldn't apply. */
export function cantApplyText(message: string): string {
  return `Can't apply: ${message}`;
}

/** When the model failed a line without saying why. */
export const NO_REASON_TEXT = 'no reason was given.';

/** After a toggle that also ticked lines: "Also ticked 2 lines it needs." */
export function alsoTickedText(count: number): string {
  return `Also ticked ${lineCountText(count)} it needs.`;
}

/** After a toggle that also unticked lines: "Also unticked 3 lines that need it." */
export function alsoUntickedText(count: number): string {
  return `Also unticked ${lineCountText(count)} that ${count === 1 ? 'needs' : 'need'} it.`;
}

/** The accept button: "Accept 5 lines", "Accept 1 line". */
export function acceptLabel(count: number): string {
  return `Accept ${lineCountText(count)}`;
}

/** Beside the disabled accept button when a ticked line can't apply. */
export const PROBLEMS_REASON = "Untick the lines that can't apply, or tick what they need.";

/** Beside the disabled accept button when no line is ticked. */
export const NOTHING_TICKED_REASON = 'Tick at least one line to accept.';

/** In place of the lines when the suggestion's journey is gone. */
export const JOURNEY_GONE_TEXT = 'The journey this suggestion was for no longer exists.';

export const REJECT_LABEL = 'Reject suggestion';

/** The confirmation before a suggestion is rejected. */
export const REJECT_TITLE = 'Reject this suggestion?';
export const REJECT_MESSAGE = 'Nothing in it will be applied.';

/** When a call fails without a message of its own. */
export const REQUEST_FAILED_TEXT = "The request didn't go through. Try again.";
