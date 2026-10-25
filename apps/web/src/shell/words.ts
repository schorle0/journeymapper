import { formatDate } from '../format';
import { RELEASE_LABEL, releasedText, releaseQuestion, RELEASING_LABEL } from '../mystep/words';
import { STATUS_FILTER_LABELS } from '../view';
import type { Level, StatusFilter } from '../view';

// The shell's words (docs/APP-CONTRACT.md 9.1 and 6.2): plain English, UK spelling, sentence
// case, no exclamation marks. Messages from the server are shown as they are, never reworded.

/** The app's name, as the page title and the screens write it. */
export const APP_NAME = 'journeymapper';

/** Before the first load. */
export const LOADING_TEXT = 'Loading…';

/** When the first load fails. "pnpm start" is the command to run, so the screen marks it as code. */
export const UNREACHABLE_TEXT = {
  before: "Can't reach the local server. Start it with ",
  command: 'pnpm start',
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

/** The top bar's tag beside the breadcrumb: the view the grid is (VISUAL-CONTRACT 5.3). */
export const BLUEPRINT_TAG = 'Blueprint';

/** The top bar's icon buttons' names. */
export const UNDO_LABEL = 'Undo';
export const REDO_LABEL = 'Redo';

/** The breadcrumb's name. */
export const BREADCRUMB_LABEL = 'Zoom levels';

/** What each level is called in the breadcrumb's announcements. */
export const LEVEL_NAMES: Readonly<Record<Level, string>> = {
  0: 'Service',
  1: 'Journey',
  2: 'Stage',
  3: 'Element',
  4: 'Detail',
};

/** The breadcrumb's last step at level 4, after the element (DEPTH-CONTRACT 6.1). */
export const DETAIL_CRUMB = LEVEL_NAMES[4];

/**
 * What the announcer says when the level or focus changes: "Stage: Access care". Level 4's crumb
 * is the level's own name, so it is said once: "Detail".
 */
export function levelAnnouncement(level: Level, name: string): string {
  return level === 4 ? name : `${LEVEL_NAMES[level]}: ${name}`;
}

/** The page title: the journey in focus, if there is one, then the app's name. */
export function pageTitle(journeyName: string | null): string {
  return journeyName === null ? APP_NAME : `${journeyName} · ${APP_NAME}`;
}

/** What the side panel's send answers when it shows no journey to send to. */
export const NO_JOURNEY_TEXT = 'Choose a journey first.';

/** The top bar's Export button and the items in the panel it opens (PACKAGING-CONTRACT 3.5). */
export const EXPORT_LABEL = 'Export';
export const EXPORT_SVG_LABEL = 'Export as SVG';
export const EXPORT_PNG_LABEL = 'Export as PNG';
export const EXPORT_MERMAID_LABEL = 'Export as Mermaid';
export const BACKUP_LABEL = 'Back up everything (JSON)';

/** The links between the app's pages (BRANCH-CONTRACT 6.7, DECISION-CONTRACT 6.9). */
export const MY_STEP_LINK = 'My step';
export const WORKING_GRID_LINK = 'Working grid';
export const BOARD_LINK = 'Board';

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

// --- Decisions (DECISION-CONTRACT 6.2 to 6.9) ---------------------------------------------------

/** The top bar's button that opens and closes the Decisions panel. */
export const DECISIONS_BUTTON_LABEL = 'Decisions';

/** The Decisions button's name: "Decisions, 2 waiting", or just "Decisions" at 0. */
export function decisionsButtonName(waiting: number): string {
  return waiting > 0 ? `${DECISIONS_BUTTON_LABEL}, ${waiting} waiting` : DECISIONS_BUTTON_LABEL;
}

/** "Version 2". */
export function versionName(number: number): string {
  return `Version ${number}`;
}

/** The draft, as a compare's heading names it. */
export const THE_DRAFT = 'The draft';

/** Proposal mode's banner: "Showing version 3 as it would be with this proposal." */
export function proposalBannerText(nextVersion: number): string {
  return `Showing version ${nextVersion} as it would be with this proposal.`;
}

/** Proposal mode side by side: the right-hand pane's heading. */
export function proposalPaneHeading(nextVersion: number): string {
  return `Version ${nextVersion} with this proposal`;
}

/**
 * Compare mode's banner: "Comparing version 2 with version 3.", or "Comparing version 2 with the
 * draft." when `to` is `null`.
 */
export function compareBannerText(from: number, to: number | null): string {
  return to === null
    ? `Comparing version ${from} with the draft.`
    : `Comparing version ${from} with version ${to}.`;
}

/** The names of the banners' overlay or side-by-side toggles. */
export const PROPOSAL_TOGGLE_LABEL = 'Show the proposal';
export const COMPARE_TOGGLE_LABEL = 'Show the versions';

/** When a link opens a proposal that was decided: its last decision opens instead. */
export const PROPOSAL_DECIDED_TEXT = 'That proposal has already been decided.';

/** When a link opens a proposal that isn't there. */
export const PROPOSAL_MISSING_TEXT = "That proposal doesn't exist.";

/** When the proposal on the grid was decided somewhere else, such as another tab. */
export const DECIDED_ELSEWHERE_TEXT = 'This proposal was decided elsewhere.';

/** When a link opens a decision that isn't there. */
export const DECISION_MISSING_TEXT = "That decision doesn't exist.";

/** When a link compares versions that aren't there, or aren't of one journey. */
export const COMPARE_MISSING_TEXT = "Those versions can't be compared.";

// --- The official line (DECISION-CONTRACT 6.7) ------------------------------------------------

/** The line's name, as a region above the grid. */
export const OFFICIAL_LINE_LABEL = 'Official version';

/** "Official: version 2, released 20 Oct 2026." */
export function officialText(number: number, releasedAt: string): string {
  return `Official: version ${number}, released ${formatDate(releasedAt)}.`;
}

/** "The draft has 3 changes not released yet.", "The draft has 1 change not released yet." */
export function unreleasedText(count: number): string {
  return `The draft has ${count} ${count === 1 ? 'change' : 'changes'} not released yet.`;
}

/** "The draft matches version 2." */
export function draftMatchesText(number: number): string {
  return `The draft matches version ${number}.`;
}

export const NO_OFFICIAL_TEXT = 'No official version yet.';
export const SHOW_CHANGES_LABEL = 'Show changes';
export const PROPOSE_RELEASE_LABEL = 'Propose release';

// Releasing version 1 asks first, in My step's words (BRANCH-CONTRACT 6.2), so both say the same.
export const RELEASE_FIRST_LABEL = RELEASE_LABEL;
export const RELEASING_FIRST_LABEL = RELEASING_LABEL;
export const releaseFirstQuestion = releaseQuestion;
export const releasedFirstText = releasedText;

// --- The canvas toolbar (VISUAL-CONTRACT 5.3) -----------------------------------------------------

/** The toolbar's name. */
export const TOOLBAR_LABEL = 'Canvas tools';

/** The Add menu and its items. */
export const ADD_LABEL = 'Add';
export const ADD_STEP_LABEL = 'Step';
export const ADD_STAGE_LABEL = 'Stage';
export const ADD_LANE_LABEL = 'Lane';

/** The button that takes the selected step to the side panel's form for a link. */
export const LINK_LABEL = 'Link to another step';

/** The zoom levels as the toolbar's menu names them, as the round 4 kit does. */
export const TOOLBAR_LEVEL_NAMES: Readonly<Record<Level, string>> = {
  0: 'Service',
  1: 'Journey',
  2: 'Stage',
  3: 'Step',
  4: 'Detail',
};

/** "Zoom level: Journey": the level menu's button, which shows the level's name. */
export function zoomLevelName(level: Level): string {
  return `Zoom level: ${TOOLBAR_LEVEL_NAMES[level]}`;
}

export const ZOOM_OUT_LABEL = 'Zoom out';
export const ZOOM_IN_LABEL = 'Zoom in';

/** Read before the zoom amount. */
export const ZOOM_AMOUNT_PREFIX = 'Zoom: ';

/** The camera's scale as the zoom amount: "72%". */
export function zoomText(scale: number): string {
  return `${Math.round(scale * 100)}%`;
}

/** "Show: Today": the status filter's button, which shows the filter's name. */
export function filterButtonName(filter: StatusFilter): string {
  return `Show: ${STATUS_FILTER_LABELS[filter]}`;
}

/**
 * The side panel's own buttons that the toolbar's `Add › Stage` and `Add › Lane` press: after the
 * selected stage or below the selected lane, else at the journey's end. They are the panel's words
 * (StagePanel, LanePanel, JourneyPanel), and a test keeps them so.
 */
export const ADD_STAGE_AFTER_LABEL = 'Add stage after';
export const ADD_STAGE_END_LABEL = 'Add stage';
export const ADD_LANE_BELOW_LABEL = 'Add lane below';
export const ADD_LANE_END_LABEL = 'Add lane';

/** The side panel's form for a link, whose first field the toolbar's `Link` button focuses. */
export const ADD_LINK_FORM_LABEL = 'Add link';
