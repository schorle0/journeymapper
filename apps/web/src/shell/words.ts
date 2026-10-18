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
