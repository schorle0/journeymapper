import type { Id, WorkspaceState } from '@journeymapper/model';
import { useEffect, useEffectEvent, useRef } from 'react';

import { formatUrl, goTo, parseUrl } from '../view';
import type { ViewState } from '../view';
import { formatShellUrl, parseBranch, parseDecisionMode, parseSuggestion } from '../view/url';
import type { BranchMode, UrlBranch, UrlDecisionMode } from '../view/url';
import { pageOf } from './route';
import type { SetView } from './use-view';

// The view in the address bar (docs/APP-CONTRACT.md 7.5, MCP contract 8.5, BRANCH-CONTRACT 6.7,
// DECISION-CONTRACT 6.9). A new level or focus is a new history entry, so Back goes back a zoom
// step; anything else only corrects the URL in place. While a suggestion's review is open,
// `suggestion=<id>` follows the level keys; while a branch is on the grid, `branch=<id>` follows
// them, with `compare=side` or `mode=adjust`; while a mode of the decision flow is on, its keys
// come last (`proposal=<id>`, `decision=<id>` or `from=<id>&to=<id or draft>`, with
// `compare=side`). Opening and closing a review, a branch or a decision mode, and switching how
// one is shown, rewrite the entry rather than adding one. Back and Forward go to the URL's level
// and focus with `goTo`; an entry without the open review's suggestion closes it, and an entry
// that shows the open branch or decision mode another way, or not at all, is followed. Starting
// to adjust a branch from its overlay is the one change of mode that adds an entry, so Back
// returns to the overlay.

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

/** The branch the URL shows, and how to follow Back and Forward to an entry that differs. */
export interface UrlBranchSync {
  /** The branch on the grid and how it is shown, or `null`. */
  branch: UrlBranch | null;
  /**
   * Back or Forward went to an entry that shows the open branch another way (`entry`), or shows
   * another branch or none. Follows it as far as it can, and gives the branch the URL shows now
   * and the workspace state the view runs against.
   */
  follow: (entry: UrlBranch | null) => { branch: UrlBranch | null; state: WorkspaceState };
}

/** The decision mode the URL shows, and how to follow Back and Forward to an entry that differs. */
export interface UrlDecisionSync {
  /** The proposal, decision or compare on the grid, and how it is shown, or `null`. */
  mode: UrlDecisionMode | null;
  /**
   * Back or Forward went to an entry that shows the open mode another way (`entry`), or shows
   * another mode or none. Follows it as far as it can, and gives the mode the URL shows now and
   * the workspace state the view runs against.
   */
  follow: (entry: UrlDecisionMode | null) => {
    mode: UrlDecisionMode | null;
    state: WorkspaceState;
  };
}

/** What the address bar was last brought in step with. */
interface Synced {
  /** The level and focus, as `formatUrl` writes them. */
  level: string;
  suggestion: Id | null;
  /** The branch and how it is shown, as one string; `null` with none. */
  branch: string | null;
  /** The decision mode and how it is shown, as one string; `null` with none. */
  decision: string | null;
}

/** A branch and its mode as one string, so two can be compared; `null` for none. */
function branchKey(branch: UrlBranch | null): string | null {
  return branch === null ? null : `${branch.branchId}:${branch.mode}`;
}

/** A decision mode and how it is shown as one string, so two can be compared; `null` for none. */
export function decisionKey(mode: UrlDecisionMode | null): string | null {
  if (mode === null) {
    return null;
  }
  switch (mode.kind) {
    case 'proposal':
      return `proposal:${mode.proposalId}:${mode.shown}`;
    case 'decision':
      return `decision:${mode.decisionId}:${mode.shown}`;
    case 'compare':
      return `compare:${mode.fromId}:${mode.to}:${mode.shown}`;
  }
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
 * Keeps the URL in step with the view, the open review, the branch on the grid and the decision
 * mode, and the view with the URL on `popstate`. `currentState` gives the freshest state the view
 * runs against (the preview's while a review is open, the branch's or the decision mode's while
 * one is shown) when Back or Forward is pressed. Without `branch`, no branch is ever shown;
 * without `decision`, no decision mode.
 */
export function useUrlSync(
  view: ViewState | null,
  setView: SetView,
  currentState: () => WorkspaceState,
  review: UrlReview,
  branch?: UrlBranchSync,
  decision?: UrlDecisionSync,
): void {
  const synced = useRef<Synced | null>(null);
  const { suggestionId } = review;
  const branchId = branch?.branch?.branchId ?? null;
  const branchMode: BranchMode | null = branch?.branch?.mode ?? null;
  // The same object while the mode is the same, so the effect below runs only for a new one.
  const decisionMode = decision?.mode ?? null;

  useEffect(() => {
    if (view === null) {
      return;
    }
    const shownBranch: UrlBranch | null =
      branchId === null || branchMode === null ? null : { branchId, mode: branchMode };
    // `formatUrl` writes only the level and the focus, so a new string means a new level or focus.
    const level = formatUrl(view);
    const url = formatShellUrl(view, { suggestionId, branch: shownBranch, decision: decisionMode });
    const key = branchKey(shownBranch);
    const dKey = decisionKey(decisionMode);
    const before = synced.current;
    // The first sync corrects whatever URL the app opened on, rather than adding to it, and a
    // review or a branch opening or closing moves the view without a step to come back to. Going
    // from a branch's overlay to adjusting it is a step of its own, so Back returns to the overlay.
    const startsAdjusting =
      before !== null &&
      shownBranch?.mode === 'adjust' &&
      before.branch !== null &&
      before.branch !== key &&
      before.branch.startsWith(`${shownBranch.branchId}:`);
    const push =
      before !== null &&
      suggestionId === before.suggestion &&
      dKey === before.decision &&
      ((level !== before.level && key === before.branch) || startsAdjusting);
    synced.current = { level, suggestion: suggestionId, branch: key, decision: dKey };
    if (url !== window.location.search) {
      writeUrl(url, push);
    }
  }, [view, suggestionId, branchId, branchMode, decisionMode]);

  const onPopState = useEffectEvent(() => {
    // Back or Forward to another page: that page answers it, and the grid is about to go.
    if (view === null || pageOf(window.location.pathname) !== 'grid') {
      return;
    }
    const search = window.location.search;
    const url = parseUrl(search);
    // An entry without the open review's suggestion is from before or after it: it closes.
    const leaving = review.suggestionId !== null && parseSuggestion(search) !== review.suggestionId;
    let state = leaving ? review.leave() : currentState();
    const suggestion = leaving ? null : review.suggestionId;
    // An entry that shows the open branch another way, or not at all, is followed. With no
    // branch on the grid, an entry's branch keys are dropped, as a closed review's key is.
    let shownBranch = branch?.branch ?? null;
    if (branch !== undefined && shownBranch !== null) {
      const entry = parseBranch(search);
      if (branchKey(entry) !== branchKey(shownBranch)) {
        const followed = branch.follow(entry);
        shownBranch = followed.branch;
        state = followed.state;
      }
    }
    // The same for a decision mode: followed when the entry shows it another way or not at all,
    // and the entry's keys dropped when none is on.
    let shownMode = decision?.mode ?? null;
    if (decision !== undefined && shownMode !== null) {
      const entry = parseDecisionMode(search);
      if (decisionKey(entry) !== decisionKey(shownMode)) {
        const followed = decision.follow(entry);
        shownMode = followed.mode;
        state = followed.state;
      }
    }
    const focus = {
      serviceId: url.serviceId ?? null,
      journeyId: url.journeyId ?? null,
      stageId: url.stageId ?? null,
      elementId: url.elementId ?? null,
    };
    const next = goTo(view, state, url.level, focus);
    // The browser is already at this entry, so the view's change must not push another. When the
    // entry names something that has gone since, or a review or branch that isn't open, the URL
    // is corrected in place.
    const canonical = formatShellUrl(next, {
      suggestionId: suggestion,
      branch: shownBranch,
      decision: shownMode,
    });
    synced.current = {
      level: formatUrl(next),
      suggestion,
      branch: branchKey(shownBranch),
      decision: decisionKey(shownMode),
    };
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
