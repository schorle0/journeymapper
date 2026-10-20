import type { Branch, Gap } from '@journeymapper/model';

import { INVESTIGATION_FORM_HEADING } from '../decisions/panel-words.js';

// The words of branches on the grid (BRANCH-CONTRACT 6.3 and 6.6, APP-CONTRACT 6.2): plain
// English, UK spelling, sentence case, short, no exclamation marks. A message from the server is
// shown as it is, never reworded.

// --- The button and the panel ------------------------------------------------------------------

/** The top bar's button, the panel's heading and the panel's name. */
export const BRANCHES_LABEL = 'Branches';

/** The Branches button's name: "Branches, 3 shared", or just "Branches" with none shared. */
export function branchesButtonName(shared: number): string {
  return shared > 0 ? `${BRANCHES_LABEL}, ${shared} shared` : BRANCHES_LABEL;
}

/** The tablist's name, and the level 3 side panel section's heading. */
export const BRANCHES_AND_GAPS = 'Branches and gaps';

/** The two tabs. */
export const BRANCHES_TAB = 'Branches';
export const GAPS_TAB = 'Gaps';

/** The Branches tab's two lists. */
export const YOURS_HEADING = 'Yours';
export const SHARED_HEADING = 'Shared by others';

export const LOADING_TEXT = 'Loading branches…';
export const LOAD_FAILED_TEXT =
  "The branches can't be loaded right now. They load again once the server answers.";
export const YOURS_EMPTY_TEXT =
  'You have no branches yet. Write how your step really works in My step, then ask Claude to structure it.';
export const SHARED_EMPTY_TEXT = 'No one else has shared a branch yet.';
export const GAPS_EMPTY_TEXT =
  'No gaps yet. Gaps show where shared branches differ from the official version.';

/** Each status in words (BRANCH-CONTRACT 6.2 for the first four). */
export const STATUS_TEXT: Readonly<Record<Branch['status'], string>> = {
  pending: 'Waiting for Claude',
  draft: 'Draft',
  private: 'Private',
  shared: 'Shared',
  proposed: 'Proposed',
  merged: 'Merged',
  declined: 'Declined',
};

/** "No changes yet", "1 change", "4 changes". */
export function changesText(count: number): string {
  if (count === 0) {
    return 'No changes yet';
  }
  return count === 1 ? '1 change' : `${count} changes`;
}

/** "GP's branch". */
export function branchName(role: string): string {
  return `${role}'s branch`;
}

/** "1 branch", "3 branches". */
function branches(count: number): string {
  return count === 1 ? '1 branch' : `${count} branches`;
}

/**
 * What a gap is, in words, with how many branches say so: "Missing in 2 branches", "Moved in 2
 * branches", "Done differently in 1 branch", "Extra step in 3 branches".
 */
export function gapKindText(kind: Gap['kind'], count: number): string {
  const words: Record<Gap['kind'], string> = {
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

/** A gap that enough branches share to propose a change. */
export const READY_TEXT = 'Ready for a proposal';

/** A gap's stage, said on a gap listed under a label, where no stage heading says it. */
export function stageText(stageName: string): string {
  return `Stage: ${stageName}`;
}

/** What stands in for a journey's name when the journey is gone. */
export const GONE_JOURNEY_NAME = 'A journey that no longer exists';

// --- Proposals and investigations from a gap (DECISION-CONTRACT 6.5) ---------------------------

/** On a gap that is in an open proposal; a button that opens the proposal when the shell can. */
export const IN_PROPOSAL_TEXT = 'In a proposal';

/** Each gap's button, and the form it opens: the Decisions panel's own words for it. */
export const OPEN_INVESTIGATION_LABEL = INVESTIGATION_FORM_HEADING;

/**
 * The line that names the gap an investigation is about, "About: Call the pharmacy about
 * medicines, Return home": its title and its stage, whichever it has. `undefined` for a gap with
 * neither.
 */
export function aboutText(title: string, stageName: string): string | undefined {
  const parts = [title, stageName].filter((part) => part !== '');
  return parts.length === 0 ? undefined : `About: ${parts.join(', ')}`;
}

/** After an investigation is opened from a gap. */
export const OPENED_INVESTIGATION_TEXT = 'Opened an investigation.';

// --- The banners ---------------------------------------------------------------------------------

/** "Showing GP's branch over version 1." */
export function overlayBannerText(role: string, versionNumber: number): string {
  return `Showing ${role}'s branch over version ${versionNumber}.`;
}

/** The overlay banner's toggle, its name and its two buttons. */
export const COMPARE_LABEL = 'Show the branch';
export const OVERLAY_LABEL = 'Overlay';
export const SIDE_LABEL = 'Side by side';

/** Closes the overlay and goes back to the view the person had. */
export const CLOSE_LABEL = 'Close';

/** On the overlay of the person's own draft or private branch: adjusts it on the grid. */
export const ADJUST_LABEL = 'Adjust';

/** Side by side: the official version's heading, "Version 1". */
export function versionHeading(versionNumber: number): string {
  return `Version ${versionNumber}`;
}

export const ADJUST_BANNER_TEXT = 'Adjusting your branch. Changes stay private until you share.';
export const SAVE_PRIVATELY_LABEL = 'Save privately';
export const SHARE_LABEL = 'Share';
export const DONE_LABEL = 'Done';

/** The confirmation before a branch is shared. */
export const SHARE_TITLE = 'Share this branch?';
export const SHARE_MESSAGE = 'It will show your role, not your name.';
export const SHARE_CONFIRM_LABEL = 'Share branch';

// --- Messages for the status area --------------------------------------------------------------

/** When the branch on screen disappears, discarded in another tab or no longer visible. */
export const DISCARDED_ELSEWHERE_TEXT = 'This branch was discarded elsewhere.';

/** When the branch being adjusted is shared from somewhere else, so it can't change any more. */
export const SHARED_ELSEWHERE_TEXT =
  'This branch was shared elsewhere, so it can no longer be adjusted.';

/** When a link names a branch the person can't see. */
export const NOT_AVAILABLE_TEXT =
  "That branch can't be shown. It may have been discarded, or it isn't shared yet.";

/** When a link asks to adjust a branch that isn't the person's own draft or private branch. */
export const ADJUST_FALLBACK_TEXT =
  "Only your own draft or private branch can be adjusted, so it's shown as an overlay instead.";

/** After saving a draft privately. */
export const SAVED_TEXT = 'Saved the branch privately.';

/** After sharing. */
export const SHARED_TEXT = 'Shared the branch. It shows your role, not your name.';

/** When an edit while adjusting is for another journey than the branch's. */
export const OTHER_JOURNEY_TEXT =
  "Only the branch's own journey can be changed while you adjust it. Choose Done first.";

/** When the journey a branch is for is gone, so it can't be drawn. */
export const JOURNEY_GONE_TEXT =
  "This branch can't be shown, because its journey no longer exists.";
