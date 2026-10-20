import { isId } from '@journeymapper/model';
import type { Id } from '@journeymapper/model';

// My step's URL (docs/BRANCH-CONTRACT.md 6.7): "/my-step?journey=<id>&stage=<id>", or
// "&role=<text>" in place of the stage, and "&branch=<id>" while a branch's preview is open.
// Pure: no window, no history. The page writes and reads the address bar itself.

/** Where My step lives. */
export const MY_STEP_PATH = '/my-step';

/** The longest role the URL carries; anything longer is left out. */
export const MAX_URL_ROLE_LENGTH = 200;

/** The stage or the role the person picked. */
export type MyStepUrlFocus = { kind: 'stage'; stageId: Id } | { kind: 'role'; role: string };

/** What My step's URL says: the journey, the stage or role in it, and the open preview. */
export interface MyStepUrl {
  journeyId: Id | null;
  /** Only with a journey: a stage or role means nothing without one. */
  focus: MyStepUrlFocus | null;
  /** The branch whose preview is open, or that a review link asks to open. */
  branchId: Id | null;
}

/** Nothing picked. */
export const NO_PICK: MyStepUrl = Object.freeze({ journeyId: null, focus: null, branchId: null });

/** A role as the URL keeps it: trimmed, and `null` when blank or too long. */
function cleanRole(role: string | null): string | null {
  const trimmed = role?.trim() ?? '';
  return trimmed === '' || trimmed.length > MAX_URL_ROLE_LENGTH ? null : trimmed;
}

/** A focus the URL can carry, or `null`. */
function cleanFocus(focus: MyStepUrlFocus | null): MyStepUrlFocus | null {
  if (focus === null) {
    return null;
  }
  if (focus.kind === 'stage') {
    return isId(focus.stageId) ? focus : null;
  }
  const role = cleanRole(focus.role);
  return role === null ? null : { kind: 'role', role };
}

/**
 * Reads a query string, with or without its leading "?". Ids that aren't ULIDs are dropped, and
 * so is a stage or role without a journey. A valid stage wins over a role; a role is trimmed, and
 * dropped when blank or longer than `MAX_URL_ROLE_LENGTH`. A repeated key counts once, the first.
 */
export function parseMyStepUrl(search: string): MyStepUrl {
  const params = new URLSearchParams(search);
  const journey = params.get('journey');
  const journeyId = journey !== null && isId(journey) ? journey : null;
  let focus: MyStepUrlFocus | null = null;
  if (journeyId !== null) {
    const stage = params.get('stage');
    const role = cleanRole(params.get('role'));
    if (stage !== null && isId(stage)) {
      focus = { kind: 'stage', stageId: stage };
    } else if (role !== null) {
      focus = { kind: 'role', role };
    }
  }
  const branch = params.get('branch');
  return { journeyId, focus, branchId: branch !== null && isId(branch) ? branch : null };
}

/**
 * Writes the query string, "?" included: `journey`, then `stage` or `role`, then `branch`. The
 * empty string when nothing is picked. Ids that aren't ULIDs, and a focus without a journey, are
 * left out, so `parseMyStepUrl(formatMyStepUrl(url))` gives back what the URL can carry.
 */
export function formatMyStepUrl(url: MyStepUrl): string {
  const params = new URLSearchParams();
  if (url.journeyId !== null && isId(url.journeyId)) {
    params.append('journey', url.journeyId);
    const focus = cleanFocus(url.focus);
    if (focus?.kind === 'stage') {
      params.append('stage', focus.stageId);
    } else if (focus?.kind === 'role') {
      params.append('role', focus.role);
    }
  }
  if (url.branchId !== null && isId(url.branchId)) {
    params.append('branch', url.branchId);
  }
  const query = params.toString();
  return query === '' ? '' : `?${query}`;
}

/** Whether two URLs say the same thing. */
export function sameMyStepUrl(a: MyStepUrl, b: MyStepUrl): boolean {
  return formatMyStepUrl(a) === formatMyStepUrl(b);
}

/** My step's link for a pick: the path and its query string. */
export function myStepHref(url: MyStepUrl): string {
  return `${MY_STEP_PATH}${formatMyStepUrl(url)}`;
}

/**
 * The working grid's link for adjusting a branch by hand (BRANCH-CONTRACT 6.6 and 6.7): its
 * journey at level 1, with the branch in adjust mode. The grid parses it.
 */
export function adjustOnGridHref(serviceId: Id, journeyId: Id, branchId: Id): string {
  return `/?level=1&service=${serviceId}&journey=${journeyId}&branch=${branchId}&mode=adjust`;
}

/** The working grid's link: the picked journey at level 1, or the grid as it opens. */
export function workingGridHref(serviceId: Id | null, journeyId: Id | null): string {
  return serviceId !== null && journeyId !== null && isId(serviceId) && isId(journeyId)
    ? `/?level=1&service=${serviceId}&journey=${journeyId}`
    : '/';
}
