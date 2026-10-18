import { isId } from '@journeymapper/model';
import type { Id } from '@journeymapper/model';

import type { Focus, Level } from './levels';
import type { ViewState } from './view-state';

// The view in the URL (docs/APP-CONTRACT.md section 7.5): the level and the focus as a query
// string, for example "?level=2&service=…&journey=…&stage=…". Only the keys the level uses, and
// only ids that are ULIDs, in both directions.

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
