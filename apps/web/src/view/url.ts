import { isId } from '@journeymapper/model';
import type { Id } from '@journeymapper/model';

import type { Focus, Level } from './levels';
import type { ViewState } from './view-state';

// The view in the URL (docs/APP-CONTRACT.md section 7.5): the level and the focus as a query
// string, for example "?level=2&service=…&journey=…&stage=…". Only the keys the level uses, and
// only ids that are ULIDs, in both directions. While a suggestion's review is open, `suggestion`
// follows the level keys (MCP contract 8.5); while a branch is shown, `branch` comes after them,
// then `compare=side` for side by side or `mode=adjust` for adjusting (BRANCH-CONTRACT 6.7).

/** The level and focus a URL names. Ids the level doesn't use are left out. */
export interface UrlView {
  level: Level;
  serviceId?: Id;
  journeyId?: Id;
  stageId?: Id;
  elementId?: Id;
}

/** Each key, the focus field it holds, and the first level that uses it, in URL order. */
const KEYS = [
  { key: 'service', field: 'serviceId', level: 0 },
  { key: 'journey', field: 'journeyId', level: 1 },
  { key: 'stage', field: 'stageId', level: 2 },
  { key: 'element', field: 'elementId', level: 3 },
] as const satisfies readonly { key: string; field: keyof Focus; level: Level }[];

/** Exactly "0" to "3"; anything else is level 0. */
function parseLevel(raw: string | null): Level {
  switch (raw) {
    case '1':
      return 1;
    case '2':
      return 2;
    case '3':
      return 3;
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

/** What the grid's URL says beyond the level and focus: an open review, or a branch shown. */
export interface UrlModes {
  suggestionId?: Id | null;
  branch?: UrlBranch | null;
}

/**
 * The grid's whole query string: the view's level and focus as `formatUrl` writes them, then
 * `suggestion=<id>` while a review is open, then `branch=<id>` while a branch is shown, followed
 * by `compare=side` side by side or `mode=adjust` while adjusting. Ids that aren't ULIDs are left
 * out with their keys; with no modes it is exactly `formatUrl`'s.
 */
export function formatShellUrl(view: ViewState, modes: UrlModes = {}): string {
  const url = formatReviewUrl(view, modes.suggestionId ?? null);
  const branch = modes.branch ?? null;
  if (branch === null || !isId(branch.branchId)) {
    return url;
  }
  const extra = { overlay: '', side: '&compare=side', adjust: '&mode=adjust' }[branch.mode];
  return `${url}&branch=${branch.branchId}${extra}`;
}
