import type { AgentBinding, Branch, Outcome } from '@journeymapper/model';

import { OUTCOME_LEVEL_LABELS } from '../labels.js';

// My step's words (docs/BRANCH-CONTRACT.md 6.2, APP-CONTRACT 6.2). The page is read on a phone by
// people who look after other people, so the words are plain, short British English in sentence
// case, warm without being chatty. The person served comes first. Messages from the server are
// shown as they are, never reworded.

/** The page's heading, and the link to it from the working grid. */
export const MY_STEP_TITLE = 'My step';

/** The browser tab's title while My step is open. */
export const MY_STEP_PAGE_TITLE = 'My step · journeymapper';

/** The top bar's link back to the working grid (BRANCH-CONTRACT 6.7). */
export const WORKING_GRID_LABEL = 'Working grid';

/** Under the heading: what the page is for. */
export const INTRO_TEXT =
  'Read what should happen in your part of the journey, then tell us how it really goes for the people you support.';

/** Before the first load of the workspace. */
export const LOADING_TEXT = 'Loading…';

/** When the workspace can't be loaded. "pnpm start" is the command to run, set as code. */
export const UNREACHABLE_TEXT = {
  before: "Can't reach the local server. Start it with ",
  command: 'pnpm start',
  after: '.',
};

// --- Pick ----------------------------------------------------------------------------------------

export const JOURNEY_HEADING = 'Your journey';
export const NO_JOURNEYS_TEXT = 'No journeys yet. Map one on the working grid first.';
export const NO_VERSION_TEXT = 'No official version yet';
export const RELEASE_LABEL = 'Release version 1';
export const RELEASING_LABEL = 'Releasing…';
export const CHANGE_JOURNEY_LABEL = 'Change journey';

/** "Version 1". */
export function versionText(number: number): string {
  return `Version ${number}`;
}

/** The confirmation before releasing version 1, in the contract's words (BRANCH-CONTRACT 6.2). */
export function releaseQuestion(journeyName: string): string {
  return `Release version 1 of "${journeyName}"? People can then branch from it.`;
}

/** After a release. */
export function releasedText(journeyName: string): string {
  return `Released version 1 of "${journeyName}".`;
}

export const STEP_HEADING = 'Your step';
export const STEP_HINT = 'Choose the stage you work in, or your role.';
export const CHOOSE_BY_LABEL = 'Choose by';
export const BY_STAGE_LABEL = 'By stage';
export const BY_ROLE_LABEL = 'By role';
export const STAGES_LABEL = 'Stages';
export const ROLES_LABEL = 'Roles';
export const NO_STAGES_TEXT = 'This version has no stages yet.';
export const NO_ROLES_TEXT = 'No step in this version names a role yet. Choose by stage instead.';
export const CHANGE_STEP_LABEL = 'Change step';

/** The picked stage or role, as the page shows it once chosen. */
export function focusText(
  focus: { kind: 'stage'; name: string } | { kind: 'role'; role: string },
): string {
  return focus.kind === 'stage' ? `Stage: ${focus.name}` : `Role: ${focus.role}`;
}

// --- The brief -----------------------------------------------------------------------------------

export const GOOD_HEADING = 'What good looks like';
export const HAPPENS_HEADING = 'What happens here';
export const AGENTS_HEADING = 'Agents involved';
export const ESCALATE_HEADING = 'When to escalate';
export const NOTHING_MAPPED_TEXT = 'Nothing is mapped for this step yet.';

/** How much an agent may do, in words (BRANCH-CONTRACT 6.2). */
export const AUTHORITY_WORDS: Readonly<Record<AgentBinding['authority'], string>> = {
  assistive: 'assists',
  collaborative: 'works alongside',
  delegated: 'acts for',
  autonomous: 'acts on its own',
};

/**
 * What an agent does, with whom: "Intake assistant assists the Care navigator.", or for an agent
 * that acts on its own, "Intake assistant acts on its own." The person is the step's owner, else
 * the role accountable for the agent.
 */
export function agentText(
  agentName: string,
  authority: AgentBinding['authority'],
  person: string,
): string {
  const words = AUTHORITY_WORDS[authority];
  return authority === 'autonomous' || person.trim() === ''
    ? `${agentName} ${words}.`
    : `${agentName} ${words} the ${person.trim()}.`;
}

/** Who answers for an agent. */
export function accountableText(role: string): string {
  return `The ${role} is accountable for it.`;
}

/** "Person outcome: People feel safe at home." */
export function outcomeText(level: Outcome['level'], statement: string): string {
  return `${OUTCOME_LEVEL_LABELS[level]} outcome: ${statement}`;
}

/** The words between the two ends of an escalation. */
export const ESCALATES_TO_TEXT = 'escalates to';

/** Where a role's step sits, after its owner: "in Access care". */
export function inStageText(stageName: string): string {
  return `in ${stageName}`;
}

// --- Tell us how it really works ---------------------------------------------------------------

export const ACCOUNT_HEADING = 'Tell us how it really works';
export const ROLE_LABEL = 'Your role';
export const ROLE_HINT = 'Only your role is shown when you share, never your name.';
export const TEXT_LABEL = 'How it really works';
export const TEXT_HINT =
  'Write it as you would tell a colleague: what you do, who you wait for and what gets in the way. Leave out names and anything that could identify someone.';
export const SAVE_ACCOUNT_LABEL = 'Save my account';
export const SAVING_LABEL = 'Saving…';
export const ROLE_MISSING_TEXT = 'Add your role, such as Community nurse.';
export const TEXT_MISSING_TEXT = 'Write how it really works before you save.';

/** When the account is longer than the server takes. */
export function textTooLongText(length: number, max: number): string {
  return `This is ${length.toLocaleString('en-GB')} characters. Shorten it to ${max.toLocaleString('en-GB')} or fewer.`;
}

/** After saving an account, in the contract's words (BRANCH-CONTRACT 6.2). */
export const SAVED_ACCOUNT_TEXT =
  'Saved. Ask Claude to structure it: in Claude Code or Claude Desktop, say "Structure my pending accounts".';

// --- Dictating the account (D47) ---------------------------------------------------------------

/** The microphone button's words. Its name says what a press does, so it changes with the state. */
export const DICTATE_LABEL = 'Dictate';
export const DICTATING_LABEL = 'Stop';
export const DICTATE_NAME = 'Dictate';
export const DICTATING_NAME = 'Stop dictating';

/** Under the button, always: where the audio goes (D47). */
export const DICTATE_NOTE =
  'Your browser turns speech into text using its speech service (Microsoft in Edge, Google in Chrome), only while the microphone is on.';

/** Read out politely as dictation starts and stops. */
export const LISTENING_ANNOUNCEMENT = 'Listening';
export const STOPPED_ANNOUNCEMENT = 'Stopped';

/** What went wrong with the microphone, by the browser's error, and what to do about it. */
export const DICTATION_ERRORS: Readonly<Record<string, string>> = {
  'not-allowed':
    "The microphone isn't allowed for this page. Allow it in the browser's address bar, or type instead.",
  'no-speech':
    'No speech was heard, so dictation stopped. Press Dictate and speak, or type instead.',
  network:
    "The browser's speech service can't be reached, so dictation stopped. Check your connection and try again, or type instead.",
  'audio-capture':
    'No microphone was found. Check one is plugged in and no other app is using it, or type instead.',
};

/** Any other error the browser reports. */
export const DICTATION_ERROR_FALLBACK = 'Dictation stopped. Try again, or type instead.';

// --- My branches ---------------------------------------------------------------------------------

export const BRANCHES_HEADING = 'My branches';
export const BRANCHES_LOADING_TEXT = 'Loading your branches…';
export const BRANCHES_FAILED_TEXT = "Your branches didn't load.";
export const NO_BRANCHES_TEXT = 'Nothing saved yet. Your accounts appear here once you save them.';

/** A branch's status in words (BRANCH-CONTRACT 6.2). */
export const STATUS_WORDS: Readonly<Record<Branch['status'], string>> = {
  pending: 'Waiting for Claude',
  draft: 'Draft',
  private: 'Private',
  shared: 'Shared',
  proposed: 'Proposed',
  merged: 'Merged',
  declined: 'Declined',
};

/** Under a pending account. */
export const WAITING_NOTE =
  'Ask Claude to structure it: in Claude Code or Claude Desktop, say "Structure my pending accounts".';

/** What a branch is about: "Access care, as Community nurse", or "As Community nurse". */
export function branchAboutText(stageName: string | null, role: string): string {
  return stageName === null ? `As ${role}` : `${stageName}, as ${role}`;
}

export const OPEN_PREVIEW_LABEL = 'Preview';
export const CLOSE_PREVIEW_LABEL = 'Close preview';

/** The preview's heading. */
export function previewHeading(versionNumber: number): string {
  return `Your branch over version ${versionNumber}`;
}

/** Under the preview's heading. */
export function previewHint(stageName: string): string {
  return `${stageName}, with what you changed marked New, Changed, Removed or Moved.`;
}

export const CHANGES_HEADING = 'What changes';
export const NO_CHANGES_TEXT = 'This branch changes nothing yet.';
export const ACCOUNT_TEXT_SUMMARY = 'What you said';
export const SAVE_PRIVATELY_LABEL = 'Save privately';
export const SHARE_LABEL = 'Share';
export const DISCARD_LABEL = 'Discard';
export const ADJUST_LABEL = 'Adjust on the grid';
export const WORKING_LABEL = 'Working…';

export const SHARE_TITLE = 'Share this branch';
/** The confirmation before sharing, in the contract's words (BRANCH-CONTRACT 6.2). */
export const SHARE_QUESTION = 'Share this branch? It will show your role, not your name.';
export const SHARE_CONFIRM_LABEL = 'Share branch';

export const DISCARD_TITLE = 'Discard this branch';
export const DISCARD_QUESTION = "Discard this branch? It can't be brought back.";
export const DISCARD_CONFIRM_LABEL = 'Discard branch';

export const SAVED_PRIVATELY_TEXT = 'Saved privately. Only you can see it.';
export const SHARED_TEXT = 'Shared. It shows your role, not your name.';
export const DISCARDED_TEXT = 'Discarded your branch.';

/** When `branch=<id>` names a branch that isn't the person's own, or no branch at all. */
export const BRANCH_NOT_FOUND_TEXT = "That branch isn't yours, or it's gone.";

/** The button that clears a message. */
export const DISMISS_LABEL = 'Dismiss';
