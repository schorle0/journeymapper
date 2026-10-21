import { isId } from '@journeymapper/model';
import type { Id } from '@journeymapper/model';

import type { Focus, Level } from './levels';
import type { ViewState } from './view-state';

// The view in the URL (docs/APP-CONTRACT.md section 7.5): the level and the focus as a query
// string, for example "?level=2&service=…&journey=…&stage=…". Only the keys the level uses, and
// only ids that are ULIDs, in both directions; level 4 uses level 3's keys (DEPTH-CONTRACT 6.1).
// While a suggestion's review is open, `suggestion` follows the level keys (MCP contract 8.5);
// while a branch is shown, `branch` comes after them, then `compare=side` for side by side or
// `mode=adjust` for adjusting (BRANCH-CONTRACT 6.7). The decision flow's modes come last
// (DECISION-CONTRACT 6.9): `proposal=<id>`, `decision=<id>`, or
// `from=<versionId>&to=<versionId or draft>`, each followed by `compare=side` for side by side.

/** The level and focus a URL names. Ids the level doesn't use are left out. */
export interface UrlView {
  level: Level;
  serviceId?: Id;
  journeyId?: Id;
  stageId?: Id;
  elementId?: Id;
}

/**
 * Each key, the focus field it holds, and the first level that uses it, in URL order. Every
 * deeper level uses it too.
 */
const KEYS = [
  { key: 'service', field: 'serviceId', level: 0 },
  { key: 'journey', field: 'journeyId', level: 1 },
  { key: 'stage', field: 'stageId', level: 2 },
  { key: 'element', field: 'elementId', level: 3 },
] as const satisfies readonly { key: string; field: keyof Focus; level: Level }[];

/** Exactly "0" to "4"; anything else is level 0. */
function parseLevel(raw: string | null): Level {
  switch (raw) {
    case '1':
      return 1;
    case '2':
      return 2;
    case '3':
      return 3;
    case '4':
      return 4;
    default:
      return 0;
  }
}

/**
 * Reads a query string, with or without its leading "?". A missing or bad level falls back to
 * level 0; ids that aren't ULIDs, and ids the level doesn't use, are dropped.
 */
export function parseUrl(search: string): UrlView {
  const params = new URLSearchParams(search);
  const level = parseLevel(params.get('level'));
  const url: UrlView = { level };
  for (const { key, field, level: from } of KEYS) {
    const value = params.get(key);
    if (from <= level && value !== null && isId(value)) {
      url[field] = value;
    }
  }
  return url;
}

/**
 * Writes the view's level and focus as a query string: `level`, then `service`, `journey`,
 * `stage` and `element` as far as the level uses them, leaving out ids that are missing or
 * aren't ULIDs.
 */
export function formatUrl(view: ViewState): string {
  const parts = [`level=${view.level}`];
  for (const { key, field, level: from } of KEYS) {
    const value = view.focus[field];
    if (from <= view.level && value !== null && isId(value)) {
      parts.push(`${key}=${value}`);
    }
  }
  return `?${parts.join('&')}`;
}

/**
 * The suggestion a query string opens for review, from its `suggestion` key: `null` when there
 * is none, or when it isn't a ULID. The first value of a repeated key counts.
 */
export function parseSuggestion(search: string): Id | null {
  const value = new URLSearchParams(search).get('suggestion');
  return value !== null && isId(value) ? value : null;
}

/**
 * The view's query string as `formatUrl` writes it, then `suggestion=<id>` while that
 * suggestion's review is open. With no suggestion, or an id that isn't a ULID, it is exactly
 * `formatUrl`'s.
 */
export function formatReviewUrl(view: ViewState, suggestionId: Id | null): string {
  const url = formatUrl(view);
  return suggestionId !== null && isId(suggestionId) ? `${url}&suggestion=${suggestionId}` : url;
}

/**
 * How a branch is shown on the grid (BRANCH-CONTRACT 6.6): over its version on one canvas, side
 * by side with its version, or on a canvas its author can change.
 */
export type BranchMode = 'overlay' | 'side' | 'adjust';

/** The branch a URL shows, and how. */
export interface UrlBranch {
  branchId: Id;
  mode: BranchMode;
}

/**
 * The branch a query string shows, from its `branch` key, and how: `mode=adjust` adjusts it,
 * else `compare=side` shows it side by side, else it is an overlay. `null` when there is no
 * `branch` key or it isn't a ULID. The first value of a repeated key counts.
 */
export function parseBranch(search: string): UrlBranch | null {
  const params = new URLSearchParams(search);
  const branchId = params.get('branch');
  if (branchId === null || !isId(branchId)) {
    return null;
  }
  if (params.get('mode') === 'adjust') {
    return { branchId, mode: 'adjust' };
  }
  return { branchId, mode: params.get('compare') === 'side' ? 'side' : 'overlay' };
}

/** What `to` says to compare a version with the journey's draft. */
export const DRAFT_KEY = 'draft';

/** How a proposal, a decision's version or a compare is drawn: on one canvas, or side by side. */
export type CompareView = 'overlay' | 'side';

/**
 * A mode of the decision flow on the grid (DECISION-CONTRACT 6.9): a proposal's next version, a
 * decision (whose version is compared with the one before when it merged), or two versions
 * compared, the second of which may be the draft: `to` is a version's id or `DRAFT_KEY`.
 */
export type UrlDecisionMode =
  | { kind: 'proposal'; proposalId: Id; shown: CompareView }
  | { kind: 'decision'; decisionId: Id; shown: CompareView }
  | { kind: 'compare'; fromId: Id; to: Id; shown: CompareView };

/**
 * The decision mode a query string opens: `proposal=<id>`, else `decision=<id>`, else
 * `from=<versionId>&to=<versionId or draft>`, the first that is there with ULIDs (and `draft`
 * for `to`), drawn side by side with `compare=side` and on one canvas otherwise. `null` when
 * none is. The first value of a repeated key counts.
 */
export function parseDecisionMode(search: string): UrlDecisionMode | null {
  const params = new URLSearchParams(search);
  const shown: CompareView = params.get('compare') === 'side' ? 'side' : 'overlay';
  const proposalId = params.get('proposal');
  if (proposalId !== null && isId(proposalId)) {
    return { kind: 'proposal', proposalId, shown };
  }
  const decisionId = params.get('decision');
  if (decisionId !== null && isId(decisionId)) {
    return { kind: 'decision', decisionId, shown };
  }
  const fromId = params.get('from');
  const to = params.get('to');
  if (fromId !== null && isId(fromId) && to !== null && (to === DRAFT_KEY || isId(to))) {
    return { kind: 'compare', fromId, to, shown };
  }
  return null;
}

/** A decision mode's keys, without the leading "&"; empty when an id isn't a ULID. */
function decisionKeys(mode: UrlDecisionMode): string {
  const side = mode.shown === 'side' ? '&compare=side' : '';
  switch (mode.kind) {
    case 'proposal':
      return isId(mode.proposalId) ? `proposal=${mode.proposalId}${side}` : '';
    case 'decision':
      return isId(mode.decisionId) ? `decision=${mode.decisionId}${side}` : '';
    case 'compare':
      return isId(mode.fromId) && (mode.to === DRAFT_KEY || isId(mode.to))
        ? `from=${mode.fromId}&to=${mode.to}${side}`
        : '';
  }
}

/**
 * What the grid's URL says beyond the level and focus: an open review, a branch shown, or a mode
 * of the decision flow. The shell shows one at a time.
 */
export interface UrlModes {
  suggestionId?: Id | null;
  branch?: UrlBranch | null;
  decision?: UrlDecisionMode | null;
}

/**
 * The grid's whole query string: the view's level and focus as `formatUrl` writes them, then
 * `suggestion=<id>` while a review is open, then `branch=<id>` while a branch is shown, followed
 * by `compare=side` side by side or `mode=adjust` while adjusting, then the decision mode's keys
 * (`proposal=<id>`, `decision=<id>` or `from=<id>&to=<id or draft>`, then `compare=side` side by
 * side). Ids that aren't ULIDs are left out with their keys; with no modes it is exactly
 * `formatUrl`'s.
 */
export function formatShellUrl(view: ViewState, modes: UrlModes = {}): string {
  let url = formatReviewUrl(view, modes.suggestionId ?? null);
  const branch = modes.branch ?? null;
  if (branch !== null && isId(branch.branchId)) {
    const extra = { overlay: '', side: '&compare=side', adjust: '&mode=adjust' }[branch.mode];
    url = `${url}&branch=${branch.branchId}${extra}`;
  }
  const decision = modes.decision ?? null;
  const keys = decision === null ? '' : decisionKeys(decision);
  return keys === '' ? url : `${url}&${keys}`;
}
