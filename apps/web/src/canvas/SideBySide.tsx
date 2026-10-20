import type { WorkspaceState } from '@journeymapper/model';
import { useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import type { ExpandedCardHistory } from '../details';
import { endTransition, goTo } from '../view';
import type { Camera, Focus, Level, ViewState } from '../view';
import { Canvas, CANVAS_LABEL } from './Canvas';
import type { CanvasSendResult } from './Canvas';
import { prefixedDomId, sameEntity } from './dom-ids';
import { classNames } from './levels/roving';
import type { CanvasMarks, MarksContext } from './marks';
import './SideBySide.css';

// Side by side (docs/BRANCH-CONTRACT.md 6.5): the official version and a branch on two read-only
// canvases next to each other, stacked on a narrow screen. Both follow the one view the parent
// owns, its level, focus and selection, and each is fitted to its own content and size.

/** The left pane's heading when the parent gives none. */
export const OFFICIAL_HEADING = 'Version 1';

/** Below 900px wide the panes stack, the official version above the branch. */
export const STACKED_QUERY = '(max-width: 899.98px)';

/**
 * The prefix of every DOM id in each pane. Both canvases draw the same entities, and without
 * these they would write the same ids.
 */
export const PANE_ID_PREFIXES = { official: 'official-', branch: 'branch-' } as const;

/** One pane: what it draws, its marks, and its heading, which also names its region. */
export interface SideBySidePane {
  state: WorkspaceState;
  marks: CanvasMarks;
  heading: string;
}

export interface SideBySideProps {
  /**
   * The official version, on the left (on top when stacked), with the branch's `removed` and
   * `changed` marks. Headed "Version 1" unless the parent passes another heading.
   */
  official: Omit<SideBySidePane, 'heading'> & { heading?: string };
  /** The branch, on the right (below when stacked), with `added`, `changed` and `moved` marks, headed "<role>'s branch". */
  branch: SideBySidePane;
  /** The one view both panes follow: its level, focus and selection. */
  view: ViewState;
  setView: (update: (view: ViewState) => ViewState) => void;
  now: string;
  /** The level 3 element's history, loaded by the parent. */
  expandedHistory: ExpandedCardHistory;
  /**
   * Whose marks they are, for the words they add to names in both panes: a branch's by default
   * (", added in this branch"); a proposal's preview says ", added by the proposal" and a compare
   * of two versions ", added in this version" (DECISION-CONTRACT 6.6).
   */
  marksContext?: MarksContext;
}

type PaneKey = 'official' | 'branch';

interface Size {
  width: number;
  height: number;
}

/** Where the person has moved a pane's camera to, and the level, focus and size it belongs to. */
interface OwnCamera {
  level: Level;
  focus: Focus;
  viewport: Size;
  camera: Camera;
}

/** What a pane keeps of its own: its measured size, and a camera the person moved, if any. */
interface PaneState {
  viewport: Size;
  /** `null` while the pane is fitted. */
  own: OwnCamera | null;
}

const UNMEASURED: PaneState = Object.freeze({ viewport: { width: 0, height: 0 }, own: null });

function sameSize(a: Size, b: Size): boolean {
  return a.width === b.width && a.height === b.height;
}

function sameFocus(a: Focus, b: Focus): boolean {
  return (
    a.serviceId === b.serviceId &&
    a.journeyId === b.journeyId &&
    a.stageId === b.stageId &&
    a.elementId === b.elementId
  );
}

/**
 * The view a pane draws: the shared level and focus as far as they exist in the pane's state
 * (a stage or element only the other pane has falls back a level, as the view model does),
 * fitted to the pane's own size, with the shared selection. Once the person pans or zooms the
 * pane, its own camera is kept until the level, the focus or the size changes, and then the pane
 * is fitted again. A pane never cross-fades: both switch levels together, each fitted.
 */
function paneView(shared: ViewState, state: WorkspaceState, pane: PaneState): ViewState {
  const base: ViewState = { ...shared, viewport: pane.viewport, transition: null };
  const fitted = goTo(base, state, shared.level, shared.focus);
  const view: ViewState = { ...fitted, selection: shared.selection, transition: null };
  const { own } = pane;
  return own !== null &&
    own.level === view.level &&
    sameFocus(own.focus, view.focus) &&
    sameSize(own.viewport, view.viewport)
    ? { ...view, camera: own.camera }
    : view;
}

/**
 * The shared view after a pane changed its level, focus or selection: the same level and focus,
 * fitted to the parent's own viewport (so the parent's canvas opens sensibly afterwards), and the
 * same selection. The same view when nothing differs.
 */
function followPane(view: ViewState, state: WorkspaceState, pane: ViewState): ViewState {
  const moved =
    pane.level === view.level && sameFocus(pane.focus, view.focus)
      ? view
      : goTo(view, state, pane.level, pane.focus);
  return sameEntity(moved.selection, pane.selection)
    ? moved
    : { ...moved, selection: pane.selection };
}

// --- Stacking ------------------------------------------------------------------------------------

/** The page's query for a narrow screen, or `undefined` where there is no `matchMedia` (jsdom). */
function stackedQuery(): MediaQueryList | undefined {
  const { matchMedia } = window as Partial<Window>;
  return matchMedia === undefined ? undefined : window.matchMedia(STACKED_QUERY);
}

function subscribeStacked(onChange: () => void): () => void {
  const query = stackedQuery();
  query?.addEventListener('change', onChange);
  return () => {
    query?.removeEventListener('change', onChange);
  };
}

function isStacked(): boolean {
  return stackedQuery()?.matches ?? false;
}

/** Whether the screen is narrower than 900px, kept up to date as it changes. */
function useStacked(): boolean {
  return useSyncExternalStore(subscribeStacked, isStacked, () => false);
}

// --- One pane ------------------------------------------------------------------------------------

/** Never called: both canvases are read-only, so nothing is ever sent. */
function sendNothing(): Promise<CanvasSendResult> {
  return Promise.resolve({ ok: false, message: 'Side by side is read-only.' });
}

function ignore(): void {
  // Read-only canvases ask for no deletes or edits, and report no failed moves.
}

interface PaneProps {
  heading: string;
  idPrefix: string;
  state: WorkspaceState;
  marks: CanvasMarks;
  view: ViewState;
  setView: (update: (view: ViewState) => ViewState) => void;
  now: string;
  expandedHistory: ExpandedCardHistory;
  marksContext: MarksContext;
}

/**
 * A region named by its heading, holding a read-only canvas with the branch's marks. Every DOM id
 * in it starts with the pane's prefix, and the canvas's own region is named after the heading too
 * ("Blueprint canvas, Version 1"), so the two canvases' regions don't share a name.
 */
function Pane({
  heading,
  idPrefix,
  state,
  marks,
  view,
  setView,
  now,
  expandedHistory,
  marksContext,
}: PaneProps) {
  const headingId = prefixedDomId(idPrefix, useId());
  return (
    <section className="jm-side-by-side__pane" aria-labelledby={headingId}>
      <h2 id={headingId} className="jm-side-by-side__heading">
        {heading}
      </h2>
      <div className="jm-side-by-side__canvas">
        <Canvas
          state={state}
          view={view}
          setView={setView}
          now={now}
          send={sendNothing}
          onRequestDelete={ignore}
          onRequestEdit={ignore}
          onError={ignore}
          expandedHistory={expandedHistory}
          readOnly
          marks={marks}
          marksContext={marksContext}
          idPrefix={idPrefix}
          label={`${CANVAS_LABEL}, ${heading}`}
        />
      </div>
    </section>
  );
}

// --- Side by side --------------------------------------------------------------------------------

/**
 * The official version and a branch side by side (BRANCH-CONTRACT 6.5), each in a region named by
 * its heading, on a read-only canvas with the branch's marks in its words (", added in this
 * branch"). Below 900px wide the panes stack. The same two panes show a proposal's preview and a
 * compare of two versions, when the parent sets `marksContext` to `proposal` or `version`
 * (DECISION-CONTRACT 6.6).
 *
 * The parent owns the view. Both panes show its level and focus, each fitted to its own content
 * and size, and both mark its selection. Selecting, zooming in or out, or moving between stages in
 * either pane changes the parent's view, so the other pane follows; panning and zooming within a
 * level stay in the pane where they happen. The parent's own transitions are ended at once, since
 * neither pane draws them.
 */
export function SideBySide({
  official,
  branch,
  view,
  setView,
  now,
  expandedHistory,
  marksContext = 'branch',
}: SideBySideProps) {
  const stacked = useStacked();
  const [panes, setPanes] = useState<Record<PaneKey, PaneState>>({
    official: UNMEASURED,
    branch: UNMEASURED,
  });

  const officialView = useMemo(
    () => paneView(view, official.state, panes.official),
    [view, official.state, panes.official],
  );
  const branchView = useMemo(
    () => paneView(view, branch.state, panes.branch),
    [view, branch.state, panes.branch],
  );

  // The views as drawn, for changes that arrive from a canvas. A change is written here at once,
  // so a second one in the same event builds on the first.
  const latest = useRef<Record<PaneKey, ViewState>>({ official: officialView, branch: branchView });
  useLayoutEffect(() => {
    latest.current = { official: officialView, branch: branchView };
  });

  // Neither pane draws the parent's transitions, so they end at once.
  const sharedTransition = view.transition?.id ?? null;
  useLayoutEffect(() => {
    if (sharedTransition !== null) {
      setView((current) => endTransition(current, sharedTransition));
    }
  }, [sharedTransition, setView]);

  /** Applies a change one canvas asks for to its pane, and to the shared view where it must. */
  const changePane = (
    key: PaneKey,
    state: WorkspaceState,
    change: (view: ViewState) => ViewState,
  ): void => {
    const before = latest.current[key];
    const next = change(before);
    if (next === before) {
      return;
    }
    latest.current = { ...latest.current, [key]: next };
    // A new size fits the pane afresh; anything else keeps the camera where the person put it.
    const resized = !sameSize(before.viewport, next.viewport);
    setPanes((current) => ({
      ...current,
      [key]: {
        viewport: next.viewport,
        own: resized
          ? null
          : { level: next.level, focus: next.focus, viewport: next.viewport, camera: next.camera },
      },
    }));
    if (
      next.level !== before.level ||
      !sameFocus(next.focus, before.focus) ||
      !sameEntity(next.selection, before.selection)
    ) {
      setView((current) => followPane(current, state, next));
    }
  };

  return (
    <div
      className={classNames('jm-side-by-side', stacked && 'jm-side-by-side--stacked')}
      data-layout={stacked ? 'stacked' : 'side-by-side'}
    >
      <Pane
        heading={official.heading ?? OFFICIAL_HEADING}
        idPrefix={PANE_ID_PREFIXES.official}
        state={official.state}
        marks={official.marks}
        view={officialView}
        setView={(change) => {
          changePane('official', official.state, change);
        }}
        now={now}
        expandedHistory={expandedHistory}
        marksContext={marksContext}
      />
      <Pane
        heading={branch.heading}
        idPrefix={PANE_ID_PREFIXES.branch}
        state={branch.state}
        marks={branch.marks}
        view={branchView}
        setView={(change) => {
          changePane('branch', branch.state, change);
        }}
        now={now}
        expandedHistory={expandedHistory}
        marksContext={marksContext}
      />
    </div>
  );
}
