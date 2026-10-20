import type { Level } from '../view';

// The shell's words (docs/APP-CONTRACT.md 9.1 and 6.2): plain English, UK spelling, sentence
// case, no exclamation marks. Messages from the server are shown as they are, never reworded.

/** The app's name, as the page title and the screens write it. */
export const APP_NAME = 'journeymapper';

/** Before the first load. */
export const LOADING_TEXT = 'Loading…';

/** When the first load fails. "pnpm dev" is the command to run, so the screen marks it as code. */
export const UNREACHABLE_TEXT = {
  before: "Can't reach the local server. Start it with ",
  command: 'pnpm dev',
  after: '.',
};

/** With no services in the workspace. */
export const NO_SERVICES_TEXT = {
  before: 'No services yet. Run ',
  command: 'pnpm seed',
  after: ' to load the demo.',
};

/** The live status: the event stream is open, or it isn't. */
export const LIVE_TEXT = 'Live';
export const RECONNECTING_TEXT = 'Reconnecting…';

/** The breadcrumb's name. */
export const BREADCRUMB_LABEL = 'Zoom levels';

/** What each level is called in the breadcrumb's announcements. */
export const LEVEL_NAMES: Readonly<Record<Level, string>> = {
  0: 'Service',
  1: 'Journey',
  2: 'Stage',
  3: 'Element',
};

/** What the announcer says when the level or focus changes: "Stage: Access care". */
export function levelAnnouncement(level: Level, name: string): string {
  return `${LEVEL_NAMES[level]}: ${name}`;
}

/** The page title: the journey in focus, if there is one, then the app's name. */
export function pageTitle(journeyName: string | null): string {
  return journeyName === null ? APP_NAME : `${journeyName} · ${APP_NAME}`;
}

/** What the side panel's send answers when it shows no journey to send to. */
export const NO_JOURNEY_TEXT = 'Choose a journey first.';

/** The links between the app's two pages (BRANCH-CONTRACT 6.7). */
export const MY_STEP_LINK = 'My step';
export const WORKING_GRID_LINK = 'Working grid';

// --- Suggestions (MCP contract 8.5) ------------------------------------------------------------

/** The top bar's button that opens and closes the Suggestions panel. */
export const SUGGESTIONS_LABEL = 'Suggestions';

/** "1 line", "7 lines". */
function lines(count: number): string {
  return `${count} ${count === 1 ? 'line' : 'lines'}`;
}

/** The Suggestions button's name: "Suggestions, 2 waiting", or just "Suggestions" at 0. */
export function suggestionsButtonName(waiting: number): string {
  return waiting > 0 ? `${SUGGESTIONS_LABEL}, ${waiting} waiting` : SUGGESTIONS_LABEL;
}

/** The banner above the canvas while a suggestion is previewed. */
export const PREVIEW_BANNER_TEXT =
  "Previewing Claude's suggestion. Nothing changes until you accept it.";

/** The banner's button, which closes the preview and goes back to the inbox. */
export const CLOSE_PREVIEW_LABEL = 'Close preview';

/**
 * After an accept: "Accepted 5 of 7 lines.", or "Accepted all 7 lines." when every line was
 * ticked, and "Accepted 1 line." for a suggestion of one line.
 */
export function acceptedText(accepted: number, total: number): string {
  if (total === 1 && accepted === 1) {
    return 'Accepted 1 line.';
  }
  return accepted === total
    ? `Accepted all ${lines(total)}.`
    : `Accepted ${accepted} of ${lines(total)}.`;
}

/** After a reject. */
export const REJECTED_TEXT = 'Rejected the suggestion.';

/** When the suggestion being reviewed was accepted or rejected somewhere else, such as another tab. */
export const HANDLED_ELSEWHERE_TEXT = 'This suggestion was handled elsewhere.';

/** When a link opens a suggestion that is no longer waiting. */
export const ALREADY_HANDLED_TEXT = 'That suggestion has already been handled.';
