import type { AgentBinding } from '@journeymapper/model';

import type { Mark } from './blueprint';

// The page's words. My step's own words mirror the app's (apps/web/src/mystep/words.ts), kept
// here rather than imported so the demo doesn't move when the app's My step does. Plain, short
// British English in sentence case.

export const GOOD_HEADING = 'What good looks like';
export const HAPPENS_HEADING = 'What happens here';
export const AGENTS_HEADING = 'Agents involved';
export const ESCALATE_HEADING = 'When to escalate';
export const ESCALATES_TO_TEXT = 'escalates to';

const AUTHORITY_WORDS: Readonly<Record<AgentBinding['authority'], string>> = {
  assistive: 'assists',
  collaborative: 'works alongside',
  delegated: 'acts for',
  autonomous: 'acts on its own',
};

/** "Triage assistant assists the Call nurse.", as My step says it. */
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

export function accountableText(role: string): string {
  return `The ${role} is accountable for it.`;
}

export function inStageText(stageName: string): string {
  return `in ${stageName}`;
}

// --- The blueprint panel -----------------------------------------------------------------------

export function planStatus(versionNumber: number): string {
  return `Version ${versionNumber}, the official plan.`;
}

const MARK_NOUNS: Readonly<Record<Mark, [string, string]>> = {
  added: ['new step', 'new steps'],
  changed: ['changed step', 'changed steps'],
  removed: ['removed step', 'removed steps'],
  moved: ['moved step', 'moved steps'],
  ghost: ['old place', 'old places'],
};

/** Items as a sentence lists them: "A", "A and B", "A, B and C". */
export function andList(items: readonly string[]): string {
  const last = items.at(-1);
  if (last === undefined) {
    return '';
  }
  return items.length === 1 ? last : `${items.slice(0, -1).join(', ')} and ${last}`;
}

/** "The Call nurse's branch over version 1: 1 new step and 4 changed steps." */
export function branchStatus(
  role: string,
  versionNumber: number,
  counts: Readonly<Record<Mark, number>>,
): string {
  const parts = (Object.keys(MARK_NOUNS) as Mark[])
    .filter((mark) => mark !== 'ghost' && counts[mark] > 0)
    .map((mark) => {
      const [one, many] = MARK_NOUNS[mark];
      return `${counts[mark]} ${counts[mark] === 1 ? one : many}`;
    });
  const what = parts.length === 0 ? 'no steps changed' : andList(parts);
  return `The ${role}'s branch over version ${versionNumber}: ${what}, marked on the grid.`;
}

// --- Claude --------------------------------------------------------------------------------------

export const READING_TEXT = 'Claude is reading your account and the blueprint…';
export const WRITING_TEXT = 'Claude is writing the branch…';

export function checkingText(count: number): string {
  return count === 1
    ? "Claude is checking its branch with journeymapper's model…"
    : `Claude is checking its branch again (check ${count})…`;
}

export function fixingText(problems: number): string {
  return `The check found ${problems} problem${problems === 1 ? '' : 's'}. Claude is fixing ${problems === 1 ? 'it' : 'them'}…`;
}

// --- Pictures for the steps a branch adds -------------------------------------------------------

export function pictureSketchingText(title: string): string {
  return `Claude is sketching a picture for '${title}'…`;
}

export function pictureDrawingText(title: string): string {
  return `Drawing the picture for '${title}'…`;
}

export function pictureAddedText(title: string): string {
  return `Drew a picture for '${title}'.`;
}

export function pictureFailedText(title: string): string {
  return `Couldn't draw a picture for '${title}'.`;
}

export const PASSED_TEXT = 'The check passed. Claude is writing its answer…';

export const UNAVAILABLE_TEXT =
  "Claude isn't available in this view, so the branch can't be drafted here. You can still choose a role, read your step and write how it really works.";

export const STOPPED_TEXT = 'Stopped. Nothing was recorded.';

/** What to tell the worker for a rejection that leaves the button in place. */
export function sampleErrorText(code: string): string {
  switch (code) {
    case 'rate_limited':
      return 'Claude is busy for you right now. Wait a minute, then try again.';
    case 'session_expired':
      return 'Your claude.ai session has ended. Sign in again, then try again.';
    case 'refused':
      return 'Claude declined to work on this account. Change the words, then try again.';
    case 'prompt_too_large':
      return 'The account is too long for one go. Shorten it, then try again.';
    case 'invalid_json':
    case 'empty_completion':
      return "Claude's answer didn't come back as a branch. Try again.";
    default:
      return "Claude's answer didn't come through. Try again.";
  }
}

export function problemsIntro(count: number): string {
  return `Claude's branch has ${count} problem${count === 1 ? '' : 's'} that journeymapper's model found, so nothing was drawn:`;
}

// --- Dictation -----------------------------------------------------------------------------------

export const DICTATION_NOTE = 'Speech is turned into text by claude.ai.';

export function dictationEndText(reason: string): string | null {
  switch (reason) {
    case 'not_granted':
      return 'Dictation is off for this page, so type instead.';
    case 'unavailable':
      return "Dictation isn't available here, so type instead.";
    case 'rate_limited':
      return 'Dictation is busy. Try again in a moment.';
    case 'time_limit':
      return 'Dictation stopped after an hour. Press Speak to go on.';
    case 'upstream_error':
    case 'no_gesture':
    case 'invalid_argument':
      return 'The microphone stopped. Type, or press Speak to try again.';
    default:
      return null;
  }
}
