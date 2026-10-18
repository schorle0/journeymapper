import type { WorkspaceState } from '@journeymapper/model';
import { useEffect, useEffectEvent, useRef } from 'react';

import { formatUrl, goTo, parseUrl } from '../view';
import type { ViewState } from '../view';
import type { SetView } from './use-view';

// The view in the address bar (docs/APP-CONTRACT.md 7.5). A new level or focus is a new history
// entry, so Back goes back a zoom step; anything else only corrects the URL in place. Back and
// Forward go to the URL's level and focus with `goTo`.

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
 * Keeps the URL in step with the view, and the view with the URL on `popstate`. `currentState`
 * gives the freshest workspace state when Back or Forward is pressed.
 */
export function useUrlSync(
  view: ViewState | null,
  setView: SetView,
  currentState: () => WorkspaceState,
): void {
  /** The URL of the level and focus the address bar was last brought in step with. */
  const synced = useRef<string | null>(null);

  useEffect(() => {
    if (view === null) {
      return;
    }
    // `formatUrl` writes only the level and the focus, so a new string means a new level or focus.
    const url = formatUrl(view);
    const first = synced.current === null;
    const moved = !first && url !== synced.current;
    synced.current = url;
    if (url !== window.location.search) {
      // The first sync corrects whatever URL the app opened on, rather than adding to it.
      writeUrl(url, moved);
    }
  }, [view]);

  const onPopState = useEffectEvent(() => {
    if (view === null) {
      return;
    }
    const url = parseUrl(window.location.search);
    const state = currentState();
    const focus = {
      serviceId: url.serviceId ?? null,
      journeyId: url.journeyId ?? null,
      stageId: url.stageId ?? null,
      elementId: url.elementId ?? null,
    };
    const next = goTo(view, state, url.level, focus);
    // The browser is already at this entry, so the view's change must not push another. When the
    // entry names something that has gone since, the URL is corrected in place.
    const canonical = formatUrl(next);
    synced.current = canonical;
    if (canonical !== window.location.search) {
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
