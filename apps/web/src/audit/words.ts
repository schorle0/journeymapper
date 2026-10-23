// The words of the audit in the app (docs/CONTEXT-CONTRACT.md 3.4, APP-CONTRACT 6.2): plain
// English, UK spelling, sentence case, short, no exclamation marks. A finding's message and fix
// come from the model as they are, never reworded, so the app, Claude and `lint_blueprint` say
// the same thing.

/** The top bar's button, the panel's name, and the heading with no journey chosen. */
export const AUDIT_LABEL = 'Audit';

/**
 * The Audit button's name, counting the findings of the first two tiers (agents and hard limits,
 * ownership and hand-offs): "Audit, 2 to fix first", or just "Audit" with none.
 */
export function auditButtonName(first: number): string {
  return first > 0 ? `${AUDIT_LABEL}, ${first} to fix first` : AUDIT_LABEL;
}

/** The panel's heading: "Audit: Frailty pathway, end to end (demo)". */
export function auditHeading(journeyName: string): string {
  return `${AUDIT_LABEL}: ${journeyName}`;
}

/** When the journey has no findings at all. */
export const NOTHING_TO_FIX_TEXT = 'Nothing to fix.';

/** At level 0 with no journey selected, there is nothing to audit yet. */
export const NO_JOURNEY_TEXT = 'Choose a journey to see what to fix.';

/**
 * The journey panel's one line, a button that opens the panel: "Audit: 3 findings",
 * "Audit: 1 finding", or "Audit: nothing to fix".
 */
export function auditLineText(count: number): string {
  if (count === 0) {
    return `${AUDIT_LABEL}: nothing to fix`;
  }
  return `${AUDIT_LABEL}: ${count} ${count === 1 ? 'finding' : 'findings'}`;
}
