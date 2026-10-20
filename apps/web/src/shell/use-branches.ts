import type { Branch, Command, GapView, Id, WorkspaceState } from '@journeymapper/model';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';

import {
  allGaps,
  branchDisplay,
  branchMarks,
  canAdjust,
  officialMarks,
  overlayMarks,
  sharedCount,
} from '../branches/index.js';
import type { BranchDisplay, BranchesPanelProps, BranchesTab } from '../branches/index.js';
import {
  ADJUST_FALLBACK_TEXT,
  branchName,
  DISCARDED_ELSEWHERE_TEXT,
  NOT_AVAILABLE_TEXT,
  OTHER_JOURNEY_TEXT,
  SAVED_TEXT,
  SHARE_CONFIRM_LABEL,
  SHARE_MESSAGE,
  SHARE_TITLE,
  SHARED_ELSEWHERE_TEXT,
  SHARED_TEXT,
  versionHeading,
} from '../branches/words.js';
import { entityDomId } from '../canvas/index.js';
import type { CanvasMarks, CanvasSendResult, SideBySidePane } from '../canvas/index.js';
import type { WorkspaceStore, WorkspaceView } from '../state/workspace.js';
import { goTo, parseUrl, reconcile, select, setViewport } from '../view/index.js';
import type { UrlView, ViewState } from '../view/index.js';
import { parseBranch, parseSuggestion } from '../view/url.js';
import type { BranchMode, UrlBranch } from '../view/url.js';
import type { AdjustBannerProps, OverlayBannerProps } from './BranchBanners.js';
import type { Report } from './use-review.js';
import type { UrlBranchSync } from './use-url-sync.js';
import type { SetView } from './use-view.js';

// Branches on the grid (BRANCH-CONTRACT 6.3 to 6.7): the Branches panel in the side panel's place,
// and the three ways a branch is shown. The overlay draws any visible branch over its version on a
// read-only canvas, with its marks and ghosts; side by side puts the version and the branch on two
// read-only canvases; adjusting lets the author change their own draft or private branch on the
// grid. Each is review mode's sibling (MCP contract 8.5): it remembers the view the person had and
// goes back to it on closing.
//
// The view runs against what the canvas shows, so the shell's view has to know the branch's
// workspace before it is made, and this has to know the view to move it. So it comes in two
// parts: `useBranchModes`, before the view, keeps what is open and works out what to draw;
// `useBranches`, after it, does what the person asks and keeps the view and focus in step.

/** The view the person had when a branch first came on the grid, and what was beside it. */
interface Remembered {
  view: ViewState;
  /** The workspace that view was made against. */
  state: WorkspaceState;
  /** Whether the Branches panel was open. */
  panelOpen: boolean;
}

/** A branch on the grid. */
interface OpenMode {
  branchId: Id;
  kind: BranchMode;
  remembered: Remembered;
  /**
   * What this tab is doing to the branch, so that its new status isn't taken for news from
   * elsewhere, and the banner's buttons wait.
   */
  acting: 'save' | 'share' | null;
}

/**
 * Where focus goes once the next change is on screen; a new `n` asks again. `panel` is the
 * panel's heading when the panel is open, else the selection on the canvas.
 */
interface FocusRequest {
  target: 'banner' | 'panel' | 'button';
  n: number;
  /** Only when focus was lost: on the page's body, gone with what held it, or in the panel. */
  ifLost: boolean;
}

/** A branch the page's link shows, with the level and focus the link names. */
interface Linked {
  branch: UrlBranch;
  url: UrlView;
}

/** What the Branches panel and the branch modes keep. */
export interface BranchesState {
  /** Whether the Branches panel stands in the side panel's place. */
  open: boolean;
  tab: BranchesTab;
  mode: OpenMode | null;
  linked: Linked | null;
  focus: FocusRequest | null;
  /**
   * The view just fitted for a branch. It is fitted again once the banner has come and the canvas
   * has its new size, unless the person has moved since.
   */
  fitted: ViewState | null;
  /** Whether the confirmation before sharing is open. */
  confirmingShare: boolean;
}

/** The branch on the grid, worked out from what is open and the branch list. */
export interface BranchModes {
  panel: BranchesState;
  setPanel: Dispatch<SetStateAction<BranchesState>>;
  /** The open branch as the list holds it now; `undefined` with none open, or once it has gone. */
  branch: Branch | undefined;
  /** How the open branch is drawn, or why it can't be; `null` with none open or found. */
  built: { ok: true; display: BranchDisplay } | { ok: false; message: string } | null;
  /** What the view runs against while a branch is on the grid; `null` otherwise. */
  shown: WorkspaceState | null;
  /** The branch for the URL. */
  url: UrlBranchSync;
}

/** A new focus request, one on from the panel's last. */
function focusOn(
  panel: BranchesState,
  target: FocusRequest['target'],
  ifLost = false,
): FocusRequest {
  return { target, n: (panel.focus?.n ?? 0) + 1, ifLost };
}

/** The workspace a mode's view runs against: the branch's own state while adjusting. */
function modeState(display: BranchDisplay, kind: BranchMode): WorkspaceState {
  return kind === 'adjust' ? display.branchState : display.overlayState;
}

/**
 * The view the person had before the branch came on the grid, if what it shows still exists in
 * `state`; otherwise reconciled against it (APP-CONTRACT 7.4). The current transition is kept,
 * so transition ids only ever move on.
 */
function restoreView(remembered: Remembered, current: ViewState, state: WorkspaceState): ViewState {
  return reconcile({ ...remembered.view, transition: current.transition }, state, remembered.state);
}

/** The panel with no branch on the grid, as it was before the branch came. */
function closed(panel: BranchesState, mode: OpenMode, focus: FocusRequest | null): BranchesState {
  return {
    ...panel,
    mode: null,
    open: mode.kind === 'adjust' ? panel.open : mode.remembered.panelOpen,
    fitted: null,
    confirmingShare: false,
    focus,
  };
}

/** The page's link to a branch, unless it also opens a suggestion's review, which wins. */
function linkedFrom(search: string): Linked | null {
  const branch = parseSuggestion(search) === null ? parseBranch(search) : null;
  return branch === null ? null : { branch, url: parseUrl(search) };
}

/**
 * The first part: what is open, and what to draw for it. `state` is the workspace as the server
 * holds it; `branches` the store's branch list.
 */
export function useBranchModes({
  store,
  state,
  branches,
}: {
  store: WorkspaceStore;
  state: WorkspaceState;
  branches: WorkspaceView['branches'];
}): BranchModes {
  const [panel, setPanel] = useState<BranchesState>(() => ({
    open: false,
    tab: 'branches',
    mode: null,
    linked: linkedFrom(window.location.search),
    focus: null,
    fitted: null,
    confirmingShare: false,
  }));

  const { mode } = panel;
  const branchId = mode?.branchId ?? null;
  const branch = branchId === null ? undefined : branches.list.find((item) => item.id === branchId);
  // Worked out again only when the workspace or the branch changes, so the view's workspace
  // stays the same object between renders.
  const built = useMemo(
    () => (branch === undefined ? null : branchDisplay(state, branch)),
    [state, branch],
  );
  const kind = mode?.kind ?? null;
  const shown = built?.ok === true && kind !== null ? modeState(built.display, kind) : null;

  const url: UrlBranchSync = {
    branch:
      built?.ok === true && mode !== null ? { branchId: mode.branchId, mode: mode.kind } : null,
    follow: (entry) => {
      const real = store.get().state ?? state;
      if (mode !== null && entry?.branchId === mode.branchId && branch !== undefined) {
        // The same branch, shown another way: follow it, as an overlay if it can't be adjusted.
        const next: BranchMode =
          entry.mode === 'adjust' && !canAdjust(branch) ? 'overlay' : entry.mode;
        const followed = branchDisplay(real, branch);
        if (followed.ok) {
          setPanel((before) =>
            before.mode?.branchId === mode.branchId
              ? {
                  ...before,
                  mode: { ...before.mode, kind: next },
                  open: next === 'adjust' ? before.open : true,
                  fitted: null,
                }
              : before,
          );
          return {
            branch: { branchId: mode.branchId, mode: next },
            state: modeState(followed.display, next),
          };
        }
      }
      // Another branch, or none: the branch leaves the grid, and the view goes where the entry
      // says, not back.
      if (mode !== null) {
        setPanel((before) => (before.mode === null ? before : closed(before, before.mode, null)));
      }
      return { branch: null, state: real };
    },
  };

  return { panel, setPanel, branch, built, shown, url };
}

// --- The second part -------------------------------------------------------------------------------

export interface BranchesOptions {
  store: WorkspaceStore;
  /** The workspace as the server holds it. */
  state: WorkspaceState;
  branches: WorkspaceView['branches'];
  view: ViewState | null;
  setView: SetView;
  /** Adds a message to the status area; a plain state update, so it may run while rendering. */
  report: Report;
  /** The canvas area, measured to fit a branch once the banner is in place. */
  main: RefObject<HTMLElement | null>;
}

/** The banner above the canvas while a branch is on the grid. */
export type BranchBanner =
  { kind: 'overlay'; props: OverlayBannerProps } | { kind: 'adjust'; props: AdjustBannerProps };

/** The confirmation before sharing, for the shell's dialog. */
export interface ShareDialog {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export interface BranchesHandle {
  /** How the branch on the grid is shown, once it can be drawn; `null` with none. */
  kind: BranchMode | null;
  /** The marks on the single canvas: the overlay's, or the branch's own while adjusting. */
  marks: CanvasMarks | undefined;
  /** Side by side's two panes, while side by side. */
  side: { official: SideBySidePane; branch: SideBySidePane } | null;
  /** The branch being adjusted, whose journey the canvas and the side panel change. */
  adjusting: Branch | null;
  /** What export saves: the branch's own state while a branch is on the grid. */
  exportState: WorkspaceState | null;
  banner: BranchBanner | null;
  /** The Branches panel to draw in the side panel's place; `null` when it is closed. */
  panel: BranchesPanelProps | null;
  /** The id of the element that holds the Branches panel. */
  panelId: string;
  /** The top bar's Branches button, which takes focus when the panel closes from inside. */
  button: RefObject<HTMLButtonElement | null>;
  /** How many branches are shared: the button's badge. */
  shared: number;
  /** Opens the panel, or closes it with any overlay. */
  toggle: () => void;
  /** Closes the panel and takes any branch off the grid, for the Suggestions panel to open. */
  closeAll: () => void;
  /** The gaps on a journey's official version, for level 3's side panel. */
  gapsFor: (journeyId: Id | null) => GapView[];
  /** Shows a branch over its version at level 3 on an element, from level 3's side panel. */
  openAtElement: (branchId: Id, elementId: Id) => void;
  /** While adjusting: sends to the branch, takes its last change off, and whether there is one. */
  send: (journeyId: Id, commands: Command[]) => Promise<CanvasSendResult>;
  canUndo: boolean;
  undo: () => void;
  shareDialog: ShareDialog;
}

/** The view at a journey's level 1, fitted (`goTo`), in `state`; the view as it is otherwise. */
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

/** The view at an element at level 3, selected, in `state`. */
function elementView(
  view: ViewState,
  state: WorkspaceState,
  journeyId: Id,
  elementId: Id,
): ViewState {
  const snapshot = state.journeys[journeyId]?.draft;
  const element = snapshot?.elements[elementId];
  if (snapshot === undefined || element === undefined) {
    return journeyView(view, state, journeyId);
  }
  const next = goTo(view, state, 3, {
    serviceId: snapshot.journey.serviceId,
    journeyId,
    stageId: element.stageId,
    elementId,
  });
  return select(next, state, { kind: 'element', elementId });
}

/** The view at a stage at level 2, the stage selected, in `state`. */
function stageView(view: ViewState, state: WorkspaceState, journeyId: Id, stageId: Id): ViewState {
  const snapshot = state.journeys[journeyId]?.draft;
  if (snapshot?.stages[stageId] === undefined) {
    return journeyView(view, state, journeyId);
  }
  const next = goTo(view, state, 2, {
    serviceId: snapshot.journey.serviceId,
    journeyId,
    stageId,
    elementId: null,
  });
  return select(next, state, { kind: 'stage', stageId });
}

/** Where a branch opens: its journey at level 1, an element at level 3, or a stage at level 2. */
type Target =
  | { kind: 'journey' }
  | { kind: 'element'; elementId: Id }
  | { kind: 'stage'; stageId: Id }
  | { kind: 'url'; url: UrlView };

/** The view a branch opens on, in the workspace its mode runs against. */
function targetView(
  view: ViewState,
  state: WorkspaceState,
  branch: Branch,
  target: Target,
): ViewState {
  switch (target.kind) {
    case 'journey':
      return journeyView(view, state, branch.journeyId);
    case 'element':
      return elementView(view, state, branch.journeyId, target.elementId);
    case 'stage':
      return stageView(view, state, branch.journeyId, target.stageId);
    case 'url': {
      // A link to another journey than the branch's opens the branch's journey.
      if (target.url.journeyId !== branch.journeyId) {
        return journeyView(view, state, branch.journeyId);
      }
      return goTo(view, state, target.url.level, {
        serviceId: target.url.serviceId ?? null,
        journeyId: branch.journeyId,
        stageId: target.url.stageId ?? null,
        elementId: target.url.elementId ?? null,
      });
    }
  }
}

/** What a send while adjusting answers: done, or the server's message. */
function sendResult(
  result: { ok: true } | { ok: false; error: { message: string } },
): CanvasSendResult {
  return result.ok ? { ok: true } : { ok: false, message: result.error.message };
}

/**
 * The second part: the Branches panel and the branch modes, with the view and focus.
 *
 * - The Branches button opens the panel in the side panel's place, with focus on its heading;
 *   pressing it again, or Escape inside the panel, closes it, with any overlay.
 * - Opening a branch from the panel shows it over its version at its journey's level 1, fitted;
 *   a gap shows its first branch at its element at level 3 (an extra step's stage at level 2);
 *   level 3's side panel shows a branch at that element. The view the person had is remembered,
 *   the panel opens beside the overlay, and focus goes to the banner's words.
 * - Closing an overlay, or Done while adjusting, goes back to the remembered view (reconciled if
 *   what it showed has gone) and the panel as it was.
 * - A branch that leaves the list (discarded, or no longer visible) closes its mode and says so;
 *   so does a branch being adjusted that was shared from somewhere else.
 * - A page opened on a link with `branch=` shows that branch once the branches have loaded, at
 *   the level and focus the link names; a branch the person can't see, or a mode that doesn't fit
 *   it, falls back with a message.
 */
export function useBranches(modes: BranchModes, options: BranchesOptions): BranchesHandle {
  const { store, state, branches, view, setView, report, main } = options;
  const { panel, setPanel, branch, built } = modes;
  const panelId = useId();
  const bannerId = useId();
  const button = useRef<HTMLButtonElement>(null);

  const { mode } = panel;
  const display = built?.ok === true ? built.display : null;
  const kind = display === null ? null : (mode?.kind ?? null);
  const gaps = useMemo(() => allGaps(state, branches.list), [state, branches.list]);

  /** The freshest workspace the server holds, for work that runs after a request. */
  const currentState = (): WorkspaceState => store.get().state ?? state;

  // The latest panel, for work that finishes after a request.
  const latest = useRef(panel);
  useLayoutEffect(() => {
    latest.current = panel;
  });

  // --- Opening ---

  /**
   * Shows `found` in `want` mode at `target`: the view moves there in the mode's workspace, the
   * view the person had is remembered (opening one branch from another keeps the first's), and
   * focus goes to the banner. `null` when the branch can't be drawn, with the reason reported.
   */
  const opening = (
    from: BranchesState,
    found: Branch,
    want: BranchMode,
    at: ViewState,
    target: Target,
  ): { panel: BranchesState; view: ViewState } | null => {
    const made = branchDisplay(state, found);
    if (!made.ok) {
      report(made.message);
      return null;
    }
    const next = targetView(at, modeState(made.display, want), found, target);
    return {
      panel: {
        ...from,
        open: want === 'adjust' ? from.open : true,
        mode: {
          branchId: found.id,
          kind: want,
          remembered: from.mode?.remembered ?? { view: at, state, panelOpen: from.open },
          acting: null,
        },
        linked: null,
        focus: focusOn(from, 'banner'),
        fitted: next,
        confirmingShare: false,
      },
      view: next,
    };
  };

  const open = (id: Id, target: Target) => {
    const found = branches.list.find((item) => item.id === id);
    if (found === undefined || view === null) {
      return;
    }
    const next = opening(panel, found, 'overlay', view, target);
    if (next !== null) {
      setPanel(next.panel);
      setView(() => next.view);
    }
  };

  // --- Changes that follow from the branch list, made while rendering ---

  // A link to a branch shows it once the list is there to find it in.
  if (panel.linked !== null && view !== null && branches.status === 'ready') {
    const { branch: wanted, url } = panel.linked;
    const found = branches.list.find((item) => item.id === wanted.branchId);
    if (found === undefined) {
      setPanel({ ...panel, linked: null });
      report(NOT_AVAILABLE_TEXT, 'note');
    } else {
      let want = wanted.mode;
      if (want === 'adjust' && !canAdjust(found)) {
        want = 'overlay';
        report(ADJUST_FALLBACK_TEXT, 'note');
      }
      const next = opening(panel, found, want, view, { kind: 'url', url });
      if (next === null) {
        setPanel({ ...panel, linked: null });
      } else {
        setPanel(next.panel);
        setView(() => next.view);
      }
    }
  }

  // The branch on the grid left the list, was shared from elsewhere while being adjusted, or
  // can't be drawn any more.
  if (mode !== null && branches.status === 'ready') {
    let message: { text: string; tone: 'error' | 'note' } | null = null;
    if (branch === undefined) {
      message = { text: DISCARDED_ELSEWHERE_TEXT, tone: 'note' };
    } else if (mode.kind === 'adjust' && !canAdjust(branch) && mode.acting !== 'share') {
      message = { text: SHARED_ELSEWHERE_TEXT, tone: 'note' };
    } else if (built?.ok === false) {
      message = { text: built.message, tone: 'error' };
    }
    if (message !== null) {
      const { remembered } = mode;
      setPanel(closed(panel, mode, focusOn(panel, 'panel', true)));
      setView((current) => restoreView(remembered, current, state));
      report(message.text, message.tone);
    }
  }

  // --- Closing ---

  /** Takes the branch off the grid: back to the remembered view and the panel as it was. */
  const leave = (focus: FocusRequest['target'] | null) => {
    if (mode === null) {
      return;
    }
    const { remembered } = mode;
    const real = currentState();
    setPanel((before) =>
      before.mode === null
        ? before
        : closed(before, before.mode, focus === null ? null : focusOn(before, focus, true)),
    );
    setView((current) => restoreView(remembered, current, real));
  };

  /** Closes the panel; an overlay goes with it, as a review goes with the Suggestions panel. */
  const closePanel = (focus: FocusRequest['target'] | null) => {
    if (mode !== null && mode.kind !== 'adjust') {
      const { remembered } = mode;
      const real = currentState();
      setView((current) => restoreView(remembered, current, real));
    }
    setPanel((before) => ({
      ...before,
      open: false,
      mode: before.mode?.kind === 'adjust' ? before.mode : null,
      fitted: null,
      focus: focus === null ? before.focus : focusOn(before, focus),
    }));
  };

  const toggle = () => {
    if (panel.open) {
      // Focus is on the button that was pressed, and stays there.
      closePanel(null);
      return;
    }
    setPanel((before) => ({ ...before, open: true, focus: focusOn(before, 'panel') }));
  };

  const closeAll = () => {
    if (mode !== null) {
      const { remembered } = mode;
      const real = currentState();
      setView((current) => restoreView(remembered, current, real));
    }
    setPanel((before) => ({
      ...before,
      open: false,
      mode: null,
      fitted: null,
      confirmingShare: false,
    }));
  };

  // --- Side by side ---

  const setCompare = (next: 'overlay' | 'side') => {
    if (mode === null || mode.kind === 'adjust' || mode.kind === next || view === null) {
      return;
    }
    // Back on one canvas, the view is fitted to it again once it has measured itself.
    const refit =
      next === 'overlay' && display !== null
        ? goTo(view, display.overlayState, view.level, {})
        : null;
    setPanel((before) =>
      before.mode === null
        ? before
        : { ...before, mode: { ...before.mode, kind: next }, fitted: refit },
    );
    if (refit !== null) {
      setView(() => refit);
    }
  };

  /**
   * From the overlay or side by side of the person's own draft or private branch: adjusts it.
   * The URL gains `mode=adjust` as a new history entry, so Back returns to the overlay, and focus
   * goes to the adjust banner. Back on one canvas from side by side, the view is fitted again.
   */
  const startAdjusting = () => {
    if (mode === null || mode.kind === 'adjust' || display === null || view === null) {
      return;
    }
    if (!canAdjust(display.branch)) {
      return;
    }
    const refit = mode.kind === 'side' ? goTo(view, display.branchState, view.level, {}) : null;
    setPanel((before) =>
      before.mode === null
        ? before
        : {
            ...before,
            mode: { ...before.mode, kind: 'adjust', acting: null },
            focus: focusOn(before, 'banner'),
            fitted: refit,
          },
    );
    if (refit !== null) {
      setView(() => refit);
    }
  };

  // --- Adjusting ---

  const adjusting = kind === 'adjust' && branch !== undefined ? branch : null;

  /** Marks what this tab is doing to the branch, or that it has finished. */
  const act = (id: Id, acting: OpenMode['acting']) => {
    setPanel((before) =>
      before.mode?.branchId === id ? { ...before, mode: { ...before.mode, acting } } : before,
    );
  };

  /** Sends the canvas's and the side panel's changes to the branch being adjusted. */
  const send = (journeyId: Id, commands: Command[]): Promise<CanvasSendResult> => {
    if (adjusting === null || journeyId !== adjusting.journeyId) {
      return Promise.resolve({ ok: false, message: OTHER_JOURNEY_TEXT });
    }
    return store.appendBranchCommands(adjusting.id, commands).then(sendResult);
  };

  const undo = () => {
    if (adjusting === null || adjusting.commands.length === 0) {
      return;
    }
    void store.undoBranch(adjusting.id).then((result) => {
      if (!result.ok) {
        report(result.error.message);
      }
    });
  };

  const save = () => {
    if (adjusting === null || (mode?.acting ?? null) !== null) {
      return;
    }
    const id = adjusting.id;
    act(id, 'save');
    void store.saveBranch(id).then((result) => {
      act(id, null);
      report(result.ok ? SAVED_TEXT : result.error.message, result.ok ? 'note' : 'error');
    });
  };

  const confirmShare = () => {
    setPanel((before) => ({ ...before, confirmingShare: false }));
    if (adjusting === null || (mode?.acting ?? null) !== null) {
      return;
    }
    const id = adjusting.id;
    act(id, 'share');
    void store.shareBranch(id).then((result) => {
      if (!result.ok) {
        act(id, null);
        report(result.error.message);
        return;
      }
      // Shared, it can't change any more: adjusting ends, back to the view the person had.
      const now = latest.current.mode;
      if (now?.branchId === id) {
        const { remembered } = now;
        const real = currentState();
        setPanel((before) =>
          before.mode?.branchId === id
            ? closed(before, before.mode, focusOn(before, 'panel', true))
            : before,
        );
        setView((current) => restoreView(remembered, current, real));
      }
      report(SHARED_TEXT, 'note');
    });
  };

  // --- Focus and fit, once a change is on screen ---

  // The latest view, for focus that follows a change.
  const latestView = useRef(view);
  useLayoutEffect(() => {
    latestView.current = view;
  });

  const { focus } = panel;
  useEffect(() => {
    if (focus === null) {
      return;
    }
    const active = document.activeElement;
    const holder = document.getElementById(panelId);
    const lost =
      active === null ||
      active === document.body ||
      !active.isConnected ||
      (holder !== null && holder.contains(active));
    if (focus.ifLost && !lost) {
      return;
    }
    if (focus.target === 'button') {
      button.current?.focus();
      return;
    }
    if (focus.target === 'banner') {
      document.getElementById(bannerId)?.focus();
      return;
    }
    const heading = holder === null ? null : holder.querySelector<HTMLElement>('h2');
    if (heading !== null) {
      // A heading isn't a tab stop, but it can hold focus so the person starts reading there.
      heading.setAttribute('tabindex', '-1');
      heading.focus();
      return;
    }
    // No panel: the selection on the canvas, or the canvas itself.
    const area = main.current;
    const selection = latestView.current?.selection ?? null;
    const node = selection === null ? null : document.getElementById(entityDomId(selection));
    const target =
      area !== null && node !== null && area.contains(node)
        ? node
        : (area?.querySelector<HTMLElement>('.jm-canvas') ?? null);
    target?.focus({ preventScroll: true });
  }, [focus, panelId, bannerId, main]);

  const { fitted } = panel;
  const fitState = modes.shown;
  useLayoutEffect(() => {
    if (fitted === null || view !== fitted || kind === 'side' || fitState === null) {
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
    // The banner came: fit again to the canvas's new size, as goTo would have.
    setView((current) =>
      current === fitted ? goTo(setViewport(current, size), fitState, current.level, {}) : current,
    );
  }, [fitted, view, main, setView, fitState, kind]);

  // --- What the shell draws ---

  let marks: CanvasMarks | undefined;
  let side: BranchesHandle['side'] = null;
  let banner: BranchBanner | null = null;
  if (display !== null && mode !== null && kind !== null) {
    const role = display.branch.authorRole;
    if (kind === 'adjust') {
      marks = branchMarks(display.overlay);
      const draft = display.branch.status === 'draft';
      banner = {
        kind: 'adjust',
        props: {
          textId: bannerId,
          canSave: draft,
          busy: mode.acting !== null,
          onSave: save,
          onShare: () => {
            setPanel((before) => ({ ...before, confirmingShare: true }));
          },
          onDone: () => {
            leave('panel');
          },
        },
      };
    } else {
      marks = overlayMarks(display.overlay);
      if (kind === 'side') {
        side = {
          official: {
            state: display.officialState,
            marks: officialMarks(display.overlay),
            heading: versionHeading(display.version.number),
          },
          branch: {
            state: display.branchState,
            marks: branchMarks(display.overlay),
            heading: branchName(role),
          },
        };
      }
      banner = {
        kind: 'overlay',
        props: {
          textId: bannerId,
          role,
          versionNumber: display.version.number,
          mode: kind,
          onMode: setCompare,
          ...(canAdjust(display.branch) ? { onAdjust: startAdjusting } : {}),
          onClose: () => {
            leave('panel');
          },
        },
      };
    }
  }

  const panelProps: BranchesPanelProps | null = panel.open
    ? {
        state,
        status: branches.status,
        branches: branches.list,
        gaps,
        tab: panel.tab,
        onTab: (tab) => {
          setPanel((before) => ({ ...before, tab }));
        },
        shownBranchId: kind === null ? null : (mode?.branchId ?? null),
        onOpenBranch: (id) => {
          open(id, { kind: 'journey' });
        },
        onOpenGap: (gapView) => {
          const first = gapView.gap.branchIds[0];
          if (first === undefined) {
            return;
          }
          const { elementId, stageId } = gapView.gap;
          open(
            first,
            gapView.gap.kind === 'extra' || elementId === undefined
              ? { kind: 'stage', stageId }
              : { kind: 'element', elementId },
          );
        },
        onClose: () => {
          closePanel('button');
        },
      }
    : null;

  return {
    kind,
    marks,
    side,
    adjusting,
    exportState: display === null ? null : display.branchState,
    banner,
    panel: panelProps,
    panelId,
    button,
    shared: sharedCount(branches.list),
    toggle,
    closeAll,
    gapsFor: (journeyId) => gaps.find((entry) => entry.journeyId === journeyId)?.views ?? [],
    openAtElement: (id, elementId) => {
      open(id, { kind: 'element', elementId });
    },
    send,
    canUndo: adjusting !== null && adjusting.commands.length > 0,
    undo,
    shareDialog: {
      open: panel.confirmingShare && adjusting !== null,
      title: SHARE_TITLE,
      message: SHARE_MESSAGE,
      confirmLabel: SHARE_CONFIRM_LABEL,
      onConfirm: confirmShare,
      onCancel: () => {
        setPanel((before) => ({ ...before, confirmingShare: false }));
      },
    },
  };
}
