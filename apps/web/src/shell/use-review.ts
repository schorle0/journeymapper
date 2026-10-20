import type { Id, Suggestion, WorkspaceState } from '@journeymapper/model';
import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { RefObject } from 'react';

import type { CanvasMarks } from '../canvas';
import type { WorkspaceStore, WorkspaceView } from '../state/workspace';
import { reviewPreview, startReview } from '../suggestions';
import type {
  Review,
  ReviewActionResult,
  SuggestionInboxProps,
  SuggestionReviewProps,
} from '../suggestions';
import { goTo, reconcile, setViewport } from '../view';
import type { ViewState } from '../view';
import { parseSuggestion } from '../view/url';
import { useUrlSync } from './use-url-sync';
import type { UrlBranchSync, UrlDecisionSync } from './use-url-sync';
import { useView } from './use-view';
import type { SetView } from './use-view';
import { acceptedText, ALREADY_HANDLED_TEXT, HANDLED_ELSEWHERE_TEXT, REJECTED_TEXT } from './words';

// Suggestions in the working app (MCP contract 8.5): the Suggestions panel in the side panel's
// place, and review mode, which previews a suggestion on a read-only canvas with marks. The view
// runs against what the canvas shows, the preview's workspace while a review is open, so this
// hook owns the view too, and the URL that follows both.

/** A message for the status area: what went wrong, or a note that something worked. */
export type Report = (text: string, tone?: 'error' | 'note') => void;

/** The view the person had when a review opened, and the workspace it was made against. */
interface Remembered {
  view: ViewState;
  state: WorkspaceState;
}

/** An open review. */
interface OpenReview {
  /** The suggestion as it was when the review opened; a suggestion's lines never change. */
  suggestion: Suggestion;
  review: Review;
  remembered: Remembered;
  /**
   * While an accept or reject is in flight: the workspace the preview was made from, held still
   * so the preview doesn't redraw itself as the refetch that comes with the answer arrives.
   */
  frozen: WorkspaceState | null;
}

/** Where focus goes once the next change is on screen; a new `n` asks again. */
interface FocusRequest {
  target: 'review' | 'inbox' | 'button';
  n: number;
}

interface PanelState {
  /** Whether the Suggestions panel stands in the side panel's place. */
  open: boolean;
  review: OpenReview | null;
  /** The suggestion the page's link names, opened once the suggestions have loaded. */
  linked: Id | null;
  focus: FocusRequest | null;
  /**
   * The view just fitted to a journey (a review opening, an accept). It is fitted again once the
   * banner has come or gone and the canvas has its new size, unless the person has moved since.
   */
  fitted: ViewState | null;
}

/** The Suggestions panel to draw in the side panel's place. */
export type SuggestionPanel =
  { kind: 'inbox'; props: SuggestionInboxProps } | { kind: 'review'; props: SuggestionReviewProps };

export interface ReviewOptions {
  store: WorkspaceStore;
  /** The workspace as the server holds it. */
  state: WorkspaceState;
  suggestions: WorkspaceView['suggestions'];
  /** Adds a message to the status area. */
  report: Report;
  /** The canvas area, measured to fit the preview once the banner is in place. */
  main: RefObject<HTMLElement | null>;
  /**
   * What the canvas shows instead of the workspace while a branch or a decision mode is on the
   * grid (BRANCH-CONTRACT 6.6, DECISION-CONTRACT 6.9): the view runs against it as it does
   * against a preview. A review, a branch and a decision mode are never open together.
   */
  alternate?: WorkspaceState | null;
  /** The branch on the grid, for the URL; none by default. */
  branchUrl?: UrlBranchSync;
  /** The decision mode on the grid, for the URL (DECISION-CONTRACT 6.9); none by default. */
  decisionUrl?: UrlDecisionSync;
}

export interface ReviewHandle {
  /** The view, as `useView` keeps it, against `shown`. `null` until `start` has made it. */
  view: ViewState | null;
  setView: SetView;
  start: (viewport: { width: number; height: number }) => void;
  /**
   * What the canvas, the breadcrumb and export show: the preview's workspace while reviewing, the
   * branch's while one is on the grid.
   */
  shown: WorkspaceState;
  /**
   * The freshest of `shown`, for work that runs after a change: the store's state outside a
   * review or a branch.
   */
  shownState: () => WorkspaceState;
  /** Whether a suggestion is being reviewed: the canvas is read-only and undo waits. */
  reviewing: boolean;
  /** What the preview adds, changes and touches on the hovered line; none outside a review. */
  marks: CanvasMarks | undefined;
  /** The inbox or a review, in the side panel's place; `null` when the side panel shows. */
  panel: SuggestionPanel | null;
  /** The id of the element that holds the Suggestions panel. */
  panelId: string;
  /** The top bar's Suggestions button, which takes focus when the panel closes. */
  button: RefObject<HTMLButtonElement | null>;
  /** How many suggestions are waiting. */
  waiting: number;
  /** Opens the inbox, or closes the panel (and any review in it). */
  toggle: () => void;
  /** Closes the preview and goes back to the inbox. */
  closePreview: () => void;
}

/** A new focus request, one on from the panel's last. */
function focusOn(panel: PanelState, target: FocusRequest['target']): FocusRequest {
  return { target, n: (panel.focus?.n ?? 0) + 1 };
}

/**
 * The view the person had before the review, if what it shows still exists in `state`;
 * otherwise reconciled against it (APP-CONTRACT 7.4). The current transition is kept, so
 * transition ids only ever move on.
 */
function restoreView(remembered: Remembered, current: ViewState, state: WorkspaceState): ViewState {
  return reconcile({ ...remembered.view, transition: current.transition }, state, remembered.state);
}

/** The suggestion's journey at level 1, fitted (`goTo`), in `state`; the view as it is otherwise. */
function journeyView(view: ViewState, state: WorkspaceState, journeyId: Id): ViewState {
  const journey = state.journeys[journeyId]?.draft.journey;
  return journey === undefined
    ? view
    : goTo(view, state, 1, {
        serviceId: journey.serviceId,
        journeyId: journey.id,
        stageId: null,
        elementId: null,
      });
}

/**
 * Opens a suggestion's review: every line ticked, the person's view remembered, and the view on
 * the suggestion's journey at level 1 in the preview, fitted.
 */
function opening(
  panel: PanelState,
  suggestion: Suggestion,
  view: ViewState,
  state: WorkspaceState,
): { panel: PanelState; view: ViewState } {
  const review = startReview(suggestion);
  const display = reviewPreview(state, suggestion, review)?.display;
  const next = display === undefined ? view : journeyView(view, display, suggestion.journeyId);
  return {
    panel: {
      ...panel,
      open: true,
      review: {
        suggestion,
        review,
        // Opening one review from another keeps the view from before the first.
        remembered: panel.review?.remembered ?? { view, state },
        frozen: null,
      },
      linked: null,
      focus: focusOn(panel, 'review'),
      // A suggestion whose journey is gone has no preview: the view stays as the person had it.
      fitted: next === view ? null : next,
    },
    view: next,
  };
}

/** The panel with the review of `id` holding `frozen`, or as it was for any other review. */
function freeze(panel: PanelState, id: Id, frozen: WorkspaceState | null): PanelState {
  return panel.review?.suggestion.id === id
    ? { ...panel, review: { ...panel.review, frozen } }
    : panel;
}

/**
 * The Suggestions panel and review mode (MCP contract 8.5), with the view and the URL.
 *
 * - The inbox opens in the side panel's place; opening a suggestion opens its review there.
 * - A review previews the suggestion with `reviewPreview`: the view runs against its `display`,
 *   and the canvas draws it read-only with its marks. Opening a review remembers the view and
 *   goes to the suggestion's journey at level 1, fitted. Closing it, or rejecting, goes back to
 *   the remembered view if it still exists, and reconciles otherwise; accepting shows the
 *   journey, now real, at level 1.
 * - A review whose suggestion leaves the list without this tab deciding on it closes, saying it
 *   was handled elsewhere.
 * - The URL carries `suggestion=<id>` while a review is open, and a page opened on such a link
 *   opens that review once the suggestions have loaded.
 */
export function useReview({
  store,
  state,
  suggestions,
  report,
  main,
  alternate = null,
  branchUrl,
  decisionUrl,
}: ReviewOptions): ReviewHandle {
  const [panel, setPanel] = useState<PanelState>(() => ({
    open: false,
    review: null,
    linked: parseSuggestion(window.location.search),
    focus: null,
    fitted: null,
  }));
  const panelId = useId();
  const button = useRef<HTMLButtonElement>(null);

  const open = panel.review;
  const previewState = open?.frozen ?? state;
  const suggestion = open?.suggestion;
  const selected = open?.review.selected;
  const hovered = open?.review.hovered ?? null;

  // The preview depends on the ticks alone, so pointing at a line only changes the marks.
  const preview = useMemo(
    () =>
      suggestion === undefined || selected === undefined
        ? null
        : reviewPreview(previewState, suggestion, {
            suggestionId: suggestion.id,
            selected,
            hovered: null,
          }),
    [previewState, suggestion, selected],
  );
  const marks = useMemo((): CanvasMarks | undefined => {
    if (preview === null) {
      return undefined;
    }
    if (hovered === null) {
      return preview.marks;
    }
    return { ...preview.marks, hovered: new Set(preview.preview.lines[hovered]?.touched ?? []) };
  }, [preview, hovered]);

  const display = open === null ? null : (preview?.display ?? null);
  const shown = display ?? alternate ?? state;
  const { view, setView, start } = useView(shown);

  /** The freshest state the server holds, for work that runs after a request. */
  const currentState = (): WorkspaceState => store.get().state ?? state;
  const shownState = (): WorkspaceState => display ?? alternate ?? currentState();

  // The latest view, for work that finishes after a request.
  const latest = useRef({ view, panel });
  useLayoutEffect(() => {
    latest.current = { view, panel };
  });

  // --- Changes that follow from the suggestions list, once a render is committed ---

  // These are made in a layout effect, before the page is painted, and never while rendering
  // (M4-21). React can render a store update past an earlier update to the view that it held
  // back: the canvas measuring itself again at the same size, which React queues at the resize's
  // priority without a render, since it changes nothing. A change made while rendering then
  // reaches the view in that render alone; when React takes the held-back update, it works the
  // view out again from before that render, without the change. The panel had nothing held back
  // and kept its own, so a link's review opened over a grid left where it was. Made from an
  // effect, each change is an update of its own, which React keeps when it works the view out
  // again. Each check clears what triggers it, so it runs once.
  const followList = useEffectEvent(() => {
    // A link to a suggestion opens its review once the list is there to find it in.
    if (panel.linked !== null && view !== null && suggestions.status === 'ready') {
      const found = suggestions.pending.find((item) => item.id === panel.linked);
      if (found === undefined) {
        setPanel({ ...panel, open: true, linked: null });
        report(ALREADY_HANDLED_TEXT, 'note');
      } else {
        const next = opening(panel, found, view, state);
        setPanel(next.panel);
        setView(() => next.view);
      }
    }

    // The suggestion under review left the list, and not because this tab decided on it.
    if (
      open !== null &&
      open.frozen === null &&
      suggestions.status === 'ready' &&
      !suggestions.pending.some((item) => item.id === open.suggestion.id)
    ) {
      const { remembered } = open;
      setPanel({ ...panel, review: null, focus: focusOn(panel, 'inbox'), fitted: null });
      setView((current) => restoreView(remembered, current, state));
      report(HANDLED_ELSEWHERE_TEXT, 'note');
    }
  });
  useLayoutEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- while rendering, it can be lost
    followList();
  });

  // --- What the person does ---

  /** Closes the review and goes back to the inbox, with the view from before the review. */
  const backToInbox = () => {
    if (open === null) {
      return;
    }
    const { remembered } = open;
    const real = currentState();
    setPanel((before) => ({
      ...before,
      review: null,
      focus: focusOn(before, 'inbox'),
      fitted: null,
    }));
    setView((current) => restoreView(remembered, current, real));
  };

  const toggle = () => {
    if (!panel.open) {
      setPanel((before) => ({ ...before, open: true }));
      return;
    }
    // Focus is on the button that was pressed, and stays there.
    if (open !== null) {
      const { remembered } = open;
      const real = currentState();
      setView((current) => restoreView(remembered, current, real));
    }
    setPanel((before) => ({ ...before, open: false, review: null, fitted: null }));
  };

  const openReview = (id: Id) => {
    const found = suggestions.pending.find((item) => item.id === id);
    if (found === undefined || view === null) {
      return;
    }
    const next = opening(panel, found, view, state);
    setPanel(next.panel);
    setView(() => next.view);
  };

  const change = (review: Review) => {
    setPanel((before) =>
      before.review?.suggestion.id === review.suggestionId
        ? { ...before, review: { ...before.review, review } }
        : before,
    );
  };

  /**
   * Runs an accept or a reject with the preview held still, and lets it go again when the
   * request fails, so the review shows the server's message on the preview it was made from.
   */
  const decide = async <T>(
    target: Suggestion,
    request: () => Promise<{ ok: true; value: T } | { ok: false; error: { message: string } }>,
  ): Promise<{ ok: true; value: T } | { ok: false; message: string }> => {
    const held = previewState;
    setPanel((before) => freeze(before, target.id, held));
    const thaw = () => {
      setPanel((before) => freeze(before, target.id, null));
    };
    let result: Awaited<ReturnType<typeof request>>;
    try {
      result = await request();
    } catch (error) {
      thaw();
      throw error;
    }
    if (!result.ok) {
      thaw();
      return { ok: false, message: result.error.message };
    }
    return result;
  };

  /** Whether the review of `target` is still the one open, once a request has come back. */
  const stillOpen = (target: Suggestion) =>
    latest.current.panel.review?.suggestion.id === target.id;

  const accept = async (target: Suggestion, lines: number[]): Promise<ReviewActionResult> => {
    const result = await decide(target, () => store.acceptSuggestion(target.id, lines));
    if (!result.ok) {
      return result;
    }
    const message = acceptedText(lines.length, target.commands.length);
    if (!stillOpen(target)) {
      report(message, 'note');
      return { ok: true };
    }
    // The journey is real now, a new one too: show it at level 1, fitted to the canvas as it
    // will be without the banner.
    const before = latest.current.view;
    const remembered = latest.current.panel.review?.remembered;
    const landed =
      before === null || remembered === undefined
        ? null
        : journeyView(
            setViewport(before, remembered.view.viewport),
            currentState(),
            target.journeyId,
          );
    setPanel((current) => ({
      ...current,
      open: false,
      review: null,
      focus: focusOn(current, 'button'),
      fitted: landed,
    }));
    if (landed !== null) {
      setView(() => landed);
    }
    report(message, 'note');
    return { ok: true };
  };

  const reject = async (target: Suggestion): Promise<ReviewActionResult> => {
    const result = await decide(target, () => store.rejectSuggestion(target.id));
    if (!result.ok) {
      return result;
    }
    if (stillOpen(target)) {
      const remembered = latest.current.panel.review?.remembered;
      const real = currentState();
      setPanel((current) => ({
        ...current,
        review: null,
        focus: focusOn(current, 'inbox'),
        fitted: null,
      }));
      if (remembered !== undefined) {
        setView((current) => restoreView(remembered, current, real));
      }
    }
    report(REJECTED_TEXT, 'note');
    return { ok: true };
  };

  // --- The URL ---

  useUrlSync(
    view,
    setView,
    shownState,
    {
      suggestionId: open?.suggestion.id ?? null,
      leave: () => {
        // Back or Forward left the review: the view goes where the entry says, not back.
        setPanel((before) => ({
          ...before,
          review: null,
          linked: null,
          focus: focusOn(before, 'inbox'),
          fitted: null,
        }));
        return currentState();
      },
    },
    branchUrl,
    decisionUrl,
  );

  // --- Focus and fit, once a change is on screen ---

  const { focus } = panel;
  useEffect(() => {
    if (focus === null) {
      return;
    }
    if (focus.target === 'button') {
      button.current?.focus();
      return;
    }
    const holder = document.getElementById(panelId);
    const heading = holder === null ? null : holder.querySelector<HTMLElement>('h2');
    if (holder === null || heading === null) {
      return;
    }
    if (focus.target === 'inbox') {
      // Back in the inbox: only when focus went with the review, not from wherever it is now.
      const active = document.activeElement;
      if (active !== null && active !== document.body && !holder.contains(active)) {
        return;
      }
    }
    // A heading isn't a tab stop, but it can hold focus so the person starts reading there.
    heading.setAttribute('tabindex', '-1');
    heading.focus();
  }, [focus, panelId]);

  const { fitted } = panel;
  useLayoutEffect(() => {
    if (fitted === null || view !== fitted) {
      return;
    }
    const area = main.current;
    const canvas = area === null ? null : area.querySelector<HTMLElement>('.jm-canvas');
    if (canvas === null) {
      return;
    }
    const box = canvas.getBoundingClientRect();
    const size = { width: box.width, height: box.height };
    if (size.width === fitted.viewport.width && size.height === fitted.viewport.height) {
      return;
    }
    // The banner came or went: fit again to the canvas's new size, as goTo would have.
    setView((current) =>
      current === fitted ? goTo(setViewport(current, size), shown, current.level, {}) : current,
    );
  }, [fitted, view, main, setView, shown]);

  // --- What the shell draws ---

  let shownPanel: SuggestionPanel | null = null;
  if (open !== null) {
    shownPanel = {
      kind: 'review',
      props: {
        suggestion: open.suggestion,
        state: previewState,
        review: open.review,
        onChange: change,
        onBack: backToInbox,
        onAccept: (lines) => accept(open.suggestion, lines),
        onReject: () => reject(open.suggestion),
      },
    };
  } else if (panel.open) {
    shownPanel = {
      kind: 'inbox',
      props: { suggestions: suggestions.pending, state, onOpen: openReview },
    };
  }

  return {
    view,
    setView,
    start,
    shown,
    shownState,
    reviewing: open !== null,
    marks: open === null ? undefined : marks,
    panel: shownPanel,
    panelId,
    button,
    waiting: suggestions.pending.length,
    toggle,
    closePreview: backToInbox,
  };
}
