import type { WorkspaceState } from '@journeymapper/model';
import { useCallback, useState } from 'react';

import { initialView, parseUrl, reconcile } from '../view';
import type { ViewState } from '../view';

// The view state the shell owns (docs/APP-CONTRACT.md 7.1 and 7.4). It is made once the canvas
// area's size is known, and every new workspace state is reconciled into it before anything is
// drawn with it, so no render ever pairs a new state with a view that points at something gone.

/** Changes the view; the canvas and the shell pass the change, never a whole new view. */
export type SetView = (update: (view: ViewState) => ViewState) => void;

export interface ViewHandle {
  /** `null` until `start` has made it. */
  view: ViewState | null;
  setView: SetView;
  /** Makes the view from the page's URL, fitted to the canvas area. Once only. */
  start: (viewport: { width: number; height: number }) => void;
}

interface Tracked {
  /** The workspace state the view was last reconciled with. */
  state: WorkspaceState;
  view: ViewState | null;
}

/** The shell's view of `state`, reconciled with each new state as it arrives. */
export function useView(state: WorkspaceState): ViewHandle {
  const [tracked, setTracked] = useState<Tracked>({ state, view: null });

  // A new state is reconciled during render, React's way of adjusting state to a new prop:
  // React draws again at once with the result and never shows the stale pairing. This is the one
  // change to the view made while rendering, and it is safe: if React works the view out again
  // from before this render without it (M4-21, in useReview), the next render reconciles again.
  let current = tracked;
  if (tracked.state !== state) {
    current = {
      state,
      view: tracked.view === null ? null : reconcile(tracked.view, state, tracked.state),
    };
    setTracked(current);
  }

  const setView = useCallback<SetView>((update) => {
    setTracked((before) => {
      if (before.view === null) {
        return before;
      }
      const view = update(before.view);
      return view === before.view ? before : { ...before, view };
    });
  }, []);

  const start = useCallback((viewport: { width: number; height: number }) => {
    setTracked((before) =>
      before.view === null
        ? { ...before, view: initialView(before.state, parseUrl(window.location.search), viewport) }
        : before,
    );
  }, []);

  return { view: current.view, setView, start };
}
