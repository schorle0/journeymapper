// The phone view's words (VISUAL-CONTRACT 7): plain English, UK spelling, sentence case, no
// exclamation marks, as the shell's are.

/** The top bar's menu button. */
export const MENU_LABEL = 'Menu';

/** The menu's panel, for a screen reader. */
export const MENU_PANEL_LABEL = 'Panels, export and pages';

/** The strip of stage tabs. */
export const STAGES_LABEL = 'Stages';

/** At level 0: the service's journeys to choose from. */
export const JOURNEYS_HEADING = 'Journeys';

/** A service with no journey yet. */
export const NO_JOURNEYS_TEXT = 'This service has no journeys yet.';

/** A journey with no stage yet. */
export const NO_STAGES_TEXT = 'This journey has no stages yet.';

/** A lane with nothing in the stage shown. */
export const NO_STEPS_TEXT = 'No steps in this stage.';

/** The stage's touchpoints, above their chips. */
export const TOUCHPOINTS_LABEL = 'Touchpoints';

/** The touchpoint list's name: the stage's touchpoints. */
export function stageTouchpointsLabel(stageName: string): string {
  return `Touchpoints in ${stageName}`;
}

/** A step's sheet says the phone only reads (VISUAL-CONTRACT 7). */
export const EDIT_ELSEWHERE_TEXT = 'Edit on a larger screen.';

/** The sheets' close buttons. */
export const CLOSE_LABEL = 'Close';

/** A step without an owner role, under its title. */
export const NO_OWNER_TEXT = 'No owner';

/** What a feeling that rests on an assumption adds to its word, for a screen reader. */
export const ASSUMED_TEXT = 'assumed';

/** The Description section of a step's sheet. */
export const DESCRIPTION_HEADING = 'Description';

/** A stage without an intended outcome, as the grid's header says it. */
export const NO_INTENDED_TEXT = 'No intended outcome yet';
