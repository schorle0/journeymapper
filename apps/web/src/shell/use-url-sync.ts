import type { Id, WorkspaceState } from '@journeymapper/model';
import { useEffect, useEffectEvent, useRef } from 'react';

import { formatUrl, goTo, parseUrl } from '../view';
import type { ViewState } from '../view';
import { formatReviewUrl, parseSuggestion } from '../view/url';
import type { SetView } from './use-view';

// The view in the address bar (docs/APP-CONTRACT.md 7.5, MCP contract 8.5). A new level or focus
// is a new history entry, so Back goes back a zoom step; anything else only corrects the URL in
// place. While a suggestion's review is open, `suggestion=<id>` follows the level keys; opening
// and closing a review rewrite the entry rather than adding one. Back and Forward go to the
// URL's level and focus with `goTo`, and an entry without the open review's suggestion closes it.

/** The review the URL names, and how to close it when Back or Forward leaves it. */
export interface UrlReview {
  /** The suggestion whose review is open, or that the page's link is still waiting to open. */
  suggestionId: Id | null;
  /**
   * Closes the review because Back or Forward went to an entry without its suggestion. Gives the
   * workspace state the view runs against once it is closed.
   */
  leave: () => WorkspaceState;
}

/** What the address bar was last brought in step with. */
interface Synced {
  /** The level and focus, as `formatUrl` writes them. */
  level: string;
  suggestion: Id | null;
}

/** Writes `search` into the address bar, keeping the path; `push` adds a history entry. */
function writeUrl(search: string, push: boolean): void {
  const url = `${window.location.pathname}${search}`;
  if (push) {
    window.history.pushState(null, '', url);
  } else {
    window.history.replaceState(window.history.state, '', url);
  }
}

/**
 * Keeps the URL in step with the view and the open review, and the view with the URL on
 * `popstate`. `currentState` gives the freshest state the view runs against (the preview's while
 * a review is open) when Back or Forward is pressed.
 */
export function useUrlSync(
  view: ViewState | null,
  setView: SetView,
  currentState: () => WorkspaceState,
  review: UrlReview,
): void {
  const synced = useRef<Synced | null>(null);
  const { suggestionId } = review;

  useEffect(() => {
    if (view === null) {
      return;
    }
    // `formatUrl` writes only the level and the focus, so a new string means a new level or focus.
    const level = formatUrl(view);
    const url = formatReviewUrl(view, suggestionId);
    const before = synced.current;
    // The first sync corrects whatever URL the app opened on, rather than adding to it, and a
    // review opening or closing moves the view without a step to come back to.
    const push = before !== null && level !== before.level && suggestionId === before.suggestion;
    synced.current = { level, suggestion: suggestionId };
    if (url !== window.location.search) {
      writeUrl(url, push);
    }
  }, [view, suggestionId]);

  const onPopState = useEffectEvent(() => {
    if (view === null) {
      return;
    }
    const search = window.location.search;
    const url = parseUrl(search);
    // An entry without the open review's suggestion is from before or after it: it closes.
    const leaving = review.suggestionId !== null && parseSuggestion(search) !== review.suggestionId;
    const state = leaving ? review.leave() : currentState();
    const suggestion = leaving ? null : review.suggestionId;
    const focus = {
      serviceId: url.serviceId ?? null,
      journeyId: url.journeyId ?? null,
      stageId: url.stageId ?? null,
      elementId: url.elementId ?? null,
    };
    const next = goTo(view, state, url.level, focus);
    // The browser is already at this entry, so the view's change must not push another. When the
    // entry names something that has gone since, or a review that isn't open, the URL is
    // corrected in place.
    const canonical = formatReviewUrl(next, suggestion);
    synced.current = { level: formatUrl(next), suggestion };
    if (canonical !== search) {
      writeUrl(canonical, false);
    }
    const base = view;
    setView((current) => (current === base ? next : goTo(current, state, url.level, focus)));
  });

  useEffect(() => {
    const listener = () => {
      onPopState();
    };
    window.addEventListener('popstate', listener);
    return () => {
      window.removeEventListener('popstate', listener);
    };
  }, []);
}
