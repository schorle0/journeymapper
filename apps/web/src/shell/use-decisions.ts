import { branchOverlay, journeyVersions, proposalReview } from '@journeymapper/model';
import type {
  Decision,
  GapView,
  Id,
  Investigation,
  JourneySnapshot,
  Overlay,
  Proposal,
  Version,
  WorkspaceState,
} from '@journeymapper/model';
import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';

import { branchMarks, officialMarks, overlayMarks, withDraft } from '../branches/index.js';
import { entityDomId } from '../canvas/index.js';
import type { CanvasMarks, SideBySidePane } from '../canvas/index.js';
import {
  DECLINED_DONE_TEXT,
  INVESTIGATION_OPENED_TEXT,
  releasedVersionText,
} from '../decisions/index.js';
import type {
  ActionResult,
  DecideInput,
  DecisionsPanelProps,
  DecisionsTab,
  DecisionViewProps,
  InvestigationInput,
  ProposalViewProps,
  ReleaseInput,
} from '../decisions/index.js';
import { lastDecisionOf } from '../decisions/proposal-model.js';
import type { WorkspaceStore, WorkspaceView } from '../state/workspace.js';
import { goTo, parseUrl, reconcile, setViewport } from '../view/index.js';
import type { UrlView, ViewState } from '../view/index.js';
import { DRAFT_KEY, parseBranch, parseDecisionMode, parseSuggestion } from '../view/url.js';
import type { CompareView, UrlDecisionMode } from '../view/url.js';
import type { DecisionBannerProps } from './DecisionBanners.js';
import type { Report } from './use-review.js';
import type { UrlDecisionSync } from './use-url-sync.js';
import type { SetView } from './use-view.js';
import { elementView, journeyView, stageView } from './view-targets.js';
import {
  COMPARE_MISSING_TEXT,
  compareBannerText,
  COMPARE_TOGGLE_LABEL,
  DECIDED_ELSEWHERE_TEXT,
  DECISION_MISSING_TEXT,
  PROPOSAL_DECIDED_TEXT,
  PROPOSAL_MISSING_TEXT,
  PROPOSAL_TOGGLE_LABEL,
  proposalBannerText,
  proposalPaneHeading,
  THE_DRAFT,
  versionName,
} from './words.js';

// The decision flow in the working grid (DECISION-CONTRACT 6.2 to 6.9): the Decisions panel in
// the side panel's place, and the three modes it puts the grid in. Proposal mode draws the next
// version as the proposal would make it, over the official version, while the panel shows the
// proposal and its decide form; decision mode shows a decision in the panel and, for a merge,
// compares the version it released with the one before; compare mode draws any two versions of a
// journey, or a version and the draft. Each draws on a read-only canvas, on its own or side by
// side, with the overlay the branch modes use (BRANCH-CONTRACT 2.5, 6.4, 6.5), and remembers the
// view the person had, going back to it on closing.
//
// Like the branch modes, it comes in two parts, because the view runs against what the canvas
// shows: `useDecisionModes`, before the view, keeps what is open and works out what to draw;
// `useDecisions`, after it, does what the person asks and keeps the view and focus in step.

/** The view the person had when a decision mode first came on the grid, and the panel beside it. */
interface Remembered {
  view: ViewState;
  /** The workspace that view was made against. */
  state: WorkspaceState;
  /** Whether the Decisions panel was open. */
  panelOpen: boolean;
}

/** A decision mode on the grid, as the URL names it, with the view to go back to. */
type OpenMode = UrlDecisionMode & { remembered: Remembered };

/**
 * Where focus goes once the next change is on screen; a new `n` asks again. `panel` is the
 * panel's heading when the panel is open, else the selection on the canvas; `release` is the
 * Waiting tab's form to propose releasing the draft.
 */
interface FocusRequest {
  target: 'banner' | 'panel' | 'button' | 'release';
  n: number;
  /** Only when focus was lost: on the page's body, gone with what held it, or in the panel. */
  ifLost: boolean;
}

/** A decision mode the page's link opens, with the level and focus the link names. */
interface Linked {
  mode: UrlDecisionMode;
  url: UrlView;
}

/** What the Decisions panel and the decision modes keep. */
export interface DecisionsState {
  /** Whether the Decisions panel stands in the side panel's place. */
  open: boolean;
  tab: DecisionsTab;
  mode: OpenMode | null;
  linked: Linked | null;
  focus: FocusRequest | null;
  /**
   * The view just fitted for a mode. It is fitted again once the banner has come or gone and the
   * canvas has its new size, unless the person has moved since.
   */
  fitted: ViewState | null;
  /**
   * While this tab decides on a proposal: the proposal and the workspace its review was made
   * from, held still so the grid and the panel don't redraw themselves as the refetches that come
   * with the answer arrive, and so the proposal closing isn't taken for news from elsewhere.
   */
  deciding: { proposal: Proposal; state: WorkspaceState } | null;
}

/** What a decision mode draws: the overlay on one canvas, or the two sides of it side by side. */
export interface ModeDisplay {
  journeyId: Id;
  overlay: Overlay;
  /**
   * The workspace with the overlay's display as the journey: what one canvas draws, and what
   * the view runs against on one canvas and side by side, since it holds every id of both.
   */
  overlayState: WorkspaceState;
  /** Side by side: the version before on the left, with its heading, and what comes after it. */
  before: { state: WorkspaceState; heading: string };
  after: { state: WorkspaceState; heading: string };
  /** The banner's words. */
  text: string;
  /** Whose marks they are, for the words they add to names. */
  marksContext: 'proposal' | 'version';
}

/** `proposalReview`'s answer. */
type Reviewed = ReturnType<typeof proposalReview>;

/** A decision mode worked out from the workspace and the flow. */
export type BuiltMode =
  | {
      kind: 'proposal';
      proposal: Proposal | undefined;
      /** The open proposal's review; `null` for a proposal that is gone or decided. */
      review: Reviewed | null;
      display: ModeDisplay | null;
    }
  | {
      kind: 'decision';
      decision: Decision | undefined;
      proposal: Proposal | undefined;
      version: Version | undefined;
      investigation: Investigation | undefined;
      /** A merge's version against the one before; `null` for any other outcome. */
      display: ModeDisplay | null;
    }
  | { kind: 'compare'; display: ModeDisplay | null };

/** The decision flow as the store holds it. */
type Flow = WorkspaceView['flow'];

/** The entry stored under `id`, ignoring what a record inherits (an id could say `constructor`). */
function own<T>(record: Readonly<Record<Id, T>>, id: Id): T | undefined {
  return Object.hasOwn(record, id) ? record[id] : undefined;
}

/** The overlay of `before` and `after` on one journey, as both canvases and the banner draw it. */
function displayOf(
  state: WorkspaceState,
  journeyId: Id,
  overlay: Overlay,
  before: { snapshot: JourneySnapshot; heading: string },
  after: { snapshot: JourneySnapshot; heading: string },
  text: string,
  marksContext: ModeDisplay['marksContext'],
): ModeDisplay | null {
  const overlayState = withDraft(state, journeyId, overlay.display);
  const beforeState = withDraft(state, journeyId, before.snapshot);
  const afterState = withDraft(state, journeyId, after.snapshot);
  if (overlayState === null || beforeState === null || afterState === null) {
    return null;
  }
  return {
    journeyId,
    overlay,
    overlayState,
    before: { state: beforeState, heading: before.heading },
    after: { state: afterState, heading: after.heading },
    text,
    marksContext,
  };
}

/** The version before `version` in its journey, by number; `undefined` for version 1. */
function versionBefore(state: WorkspaceState, version: Version): Version | undefined {
  return journeyVersions(state, version.journeyId).find(
    (other) => other.number === version.number - 1,
  );
}

/**
 * Two versions of a journey compared (DECISION-CONTRACT 6.4): `from`'s snapshot against `to`'s,
 * or against the journey's draft. `null` when either version is gone, or they are of different
 * journeys.
 */
function compareDisplay(state: WorkspaceState, fromId: Id, to: Id): ModeDisplay | null {
  const from = own(state.versions, fromId);
  if (from === undefined) {
    return null;
  }
  const journeyId = from.journeyId;
  let after: { snapshot: JourneySnapshot; heading: string; number: number | null };
  if (to === DRAFT_KEY) {
    const draft = own(state.journeys, journeyId)?.draft;
    if (draft === undefined) {
      return null;
    }
    after = { snapshot: draft, heading: THE_DRAFT, number: null };
  } else {
    const version = own(state.versions, to);
    if (version?.journeyId !== journeyId) {
      return null;
    }
    after = {
      snapshot: version.snapshot,
      heading: versionName(version.number),
      number: version.number,
    };
  }
  return displayOf(
    state,
    journeyId,
    branchOverlay(from.snapshot, after.snapshot),
    { snapshot: from.snapshot, heading: versionName(from.number) },
    after,
    compareBannerText(from.number, after.number),
    'version',
  );
}

/**
 * What a decision mode shows, from the workspace and the flow (DECISION-CONTRACT 6.3, 6.4).
 *
 * - **Proposal:** `proposalReview(state, proposal, now)`, once, for both the panel and the grid:
 *   the review's `release` overlay, the official version on the left and the next version with
 *   the proposal on the right. Only an open proposal is reviewed.
 * - **Decision:** the decision, its proposal, and the version or investigation it made; a merge
 *   compares its version with the one before.
 * - **Compare:** `branchOverlay(from, to)`, `to` being a version or the draft.
 *
 * `held` is a proposal held as it was while it is being decided on, in place of the flow's.
 */
export function buildMode(
  state: WorkspaceState,
  flow: Pick<Flow, 'proposals' | 'decisions' | 'investigations'>,
  mode: UrlDecisionMode,
  now: string,
  held: Proposal | null = null,
): BuiltMode {
  switch (mode.kind) {
    case 'proposal': {
      const proposal =
        held?.id === mode.proposalId
          ? held
          : flow.proposals.find((item) => item.id === mode.proposalId);
      if (proposal?.status !== 'open') {
        return { kind: 'proposal', proposal, review: null, display: null };
      }
      const review = proposalReview(state, proposal, now);
      const display = review.ok
        ? displayOf(
            state,
            proposal.journeyId,
            review.review.release,
            {
              snapshot: review.review.official.snapshot,
              heading: versionName(review.review.official.number),
            },
            {
              snapshot: review.review.after,
              heading: proposalPaneHeading(review.review.nextVersion),
            },
            proposalBannerText(review.review.nextVersion),
            'proposal',
          )
        : null;
      return { kind: 'proposal', proposal, review, display };
    }
    case 'decision': {
      const decision = flow.decisions.find((item) => item.id === mode.decisionId);
      const proposal =
        decision === undefined
          ? undefined
          : flow.proposals.find((item) => item.id === decision.proposalId);
      const versionId = decision?.versionId;
      const version = versionId === undefined ? undefined : own(state.versions, versionId);
      const investigationId = decision?.investigationId;
      const investigation =
        investigationId === undefined
          ? undefined
          : flow.investigations.find((item) => item.id === investigationId);
      const before = version === undefined ? undefined : versionBefore(state, version);
      const display =
        decision?.outcome === 'merge' && version !== undefined && before !== undefined
          ? compareDisplay(state, before.id, version.id)
          : null;
      return { kind: 'decision', decision, proposal, version, investigation, display };
    }
    case 'compare':
      return { kind: 'compare', display: compareDisplay(state, mode.fromId, mode.to) };
  }
}

/** The journey a mode is about, for where the grid goes; `null` when nothing names one. */
function journeyOf(built: BuiltMode): Id | null {
  switch (built.kind) {
    case 'proposal':
      return built.proposal?.journeyId ?? null;
    case 'decision':
      return built.proposal?.journeyId ?? built.version?.journeyId ?? null;
    case 'compare':
      return built.display?.journeyId ?? null;
  }
}

/** Whether two modes are the same proposal, decision or compare, however each is shown. */
function sameMode(a: UrlDecisionMode, b: UrlDecisionMode): boolean {
  switch (a.kind) {
    case 'proposal':
      return b.kind === 'proposal' && b.proposalId === a.proposalId;
    case 'decision':
      return b.kind === 'decision' && b.decisionId === a.decisionId;
    case 'compare':
      return b.kind === 'compare' && b.fromId === a.fromId && b.to === a.to;
  }
}

/** A mode as the URL names it, without what the shell keeps beside it. */
function urlModeOf(mode: OpenMode): UrlDecisionMode {
  switch (mode.kind) {
    case 'proposal':
      return { kind: 'proposal', proposalId: mode.proposalId, shown: mode.shown };
    case 'decision':
      return { kind: 'decision', decisionId: mode.decisionId, shown: mode.shown };
    case 'compare':
      return { kind: 'compare', fromId: mode.fromId, to: mode.to, shown: mode.shown };
  }
}

/** A new focus request, one on from the panel's last. */
function focusOn(
  panel: DecisionsState,
  target: FocusRequest['target'],
  ifLost = false,
): FocusRequest {
  return { target, n: (panel.focus?.n ?? 0) + 1, ifLost };
}

/**
 * The view the person had before the mode came on the grid, if what it shows still exists in
 * `state`; otherwise reconciled against it (APP-CONTRACT 7.4). The current transition is kept,
 * so transition ids only ever move on.
 */
function restoreView(remembered: Remembered, current: ViewState, state: WorkspaceState): ViewState {
  return reconcile({ ...remembered.view, transition: current.transition }, state, remembered.state);
}

/**
 * The panel with no mode on the grid. A proposal or a decision goes back to the panel's list; a
 * compare leaves the panel open or closed as it was before the compare came.
 */
function closed(panel: DecisionsState, mode: OpenMode, focus: FocusRequest | null): DecisionsState {
  return {
    ...panel,
    mode: null,
    open: mode.kind === 'compare' ? mode.remembered.panelOpen : true,
    fitted: null,
    deciding: null,
    focus,
  };
}

/**
 * The page's link to a decision mode, unless it also opens a suggestion's review or a branch,
 * which win: one mode at a time, in the URL's order (DECISION-CONTRACT 6.9).
 */
function linkedFrom(search: string): Linked | null {
  if (parseSuggestion(search) !== null || parseBranch(search) !== null) {
    return null;
  }
  const mode = parseDecisionMode(search);
  return mode === null ? null : { mode, url: parseUrl(search) };
}

/** What the open mode's id and `to` are, as plain values a memo can follow. */
function modeKeys(mode: OpenMode | null): { id: Id | null; to: Id | null } {
  if (mode === null) {
    return { id: null, to: null };
  }
  switch (mode.kind) {
    case 'proposal':
      return { id: mode.proposalId, to: null };
    case 'decision':
      return { id: mode.decisionId, to: null };
    case 'compare':
      return { id: mode.fromId, to: mode.to };
  }
}

/** The mode a kind, an id and a `to` name, shown on one canvas. */
function modeFrom(kind: UrlDecisionMode['kind'], id: Id, to: Id | null): UrlDecisionMode {
  switch (kind) {
    case 'proposal':
      return { kind, proposalId: id, shown: 'overlay' };
    case 'decision':
      return { kind, decisionId: id, shown: 'overlay' };
    case 'compare':
      return { kind, fromId: id, to: to ?? DRAFT_KEY, shown: 'overlay' };
  }
}

/** The decision modes, worked out from what is open, the workspace and the flow. */
export interface DecisionModes {
  panel: DecisionsState;
  setPanel: Dispatch<SetStateAction<DecisionsState>>;
  /** The open mode, worked out; `null` with none. */
  built: BuiltMode | null;
  /** What the view runs against while a mode draws on the grid; `null` otherwise. */
  shown: WorkspaceState | null;
  /** The mode for the URL. */
  url: UrlDecisionSync;
}

/**
 * The first part: what is open, and what to draw for it. `state` is the workspace as the server
 * holds it; `flow` the store's decision flow; `now` the time a proposal is reviewed at.
 */
export function useDecisionModes({
  store,
  state,
  flow,
  now,
}: {
  store: WorkspaceStore;
  state: WorkspaceState;
  flow: Flow;
  now: string;
}): DecisionModes {
  const [panel, setPanel] = useState<DecisionsState>(() => ({
    open: false,
    tab: 'waiting',
    mode: null,
    linked: linkedFrom(window.location.search),
    focus: null,
    fitted: null,
    deciding: null,
  }));

  const { mode } = panel;
  const kind = mode?.kind ?? null;
  const { id, to } = modeKeys(mode);
  const source = panel.deciding?.state ?? state;
  const held = panel.deciding?.proposal ?? null;
  // Only a proposal's review depends on the time, so nothing else is worked out again each minute.
  const reviewNow = kind === 'proposal' ? now : '';
  // Worked out again only when the workspace, the flow or the mode changes, so the view's
  // workspace stays the same object between renders.
  const built = useMemo(
    () =>
      kind === null || id === null
        ? null
        : buildMode(source, flow, modeFrom(kind, id, to), reviewNow, held),
    [source, flow, kind, id, to, reviewNow, held],
  );
  const shown = built?.display?.overlayState ?? null;

  const shownView: CompareView | null = mode?.shown ?? null;
  // The same object while the mode is the same, so the URL follows only a new one.
  const urlMode = useMemo((): UrlDecisionMode | null => {
    if (kind === null || id === null || shownView === null) {
      return null;
    }
    return { ...modeFrom(kind, id, to), shown: shownView };
  }, [kind, id, to, shownView]);

  const url: UrlDecisionSync = {
    mode: urlMode,
    follow: (entry) => {
      const real = store.get().state ?? state;
      if (mode !== null && entry !== null && sameMode(entry, mode)) {
        // The same mode, shown another way: follow it.
        setPanel((before) =>
          before.mode !== null && sameMode(before.mode, entry)
            ? { ...before, mode: { ...before.mode, shown: entry.shown }, fitted: null }
            : before,
        );
        return { mode: { ...urlModeOf(mode), shown: entry.shown }, state: shown ?? real };
      }
      // Another mode, or none: the mode closes, and the view goes where the entry says, not back.
      if (mode !== null) {
        setPanel((before) => (before.mode === null ? before : closed(before, before.mode, null)));
      }
      return { mode: null, state: real };
    },
  };

  return { panel, setPanel, built, shown, url };
}

// --- The second part -------------------------------------------------------------------------------

export interface DecisionsOptions {
  store: WorkspaceStore;
  /** The workspace as the server holds it. */
  state: WorkspaceState;
  flow: Flow;
  /** The branches the person can see: the roles behind a proposal. */
  branches: WorkspaceView['branches'];
  view: ViewState | null;
  setView: SetView;
  /** Adds a message to the status area. */
  report: Report;
  /** The canvas area, measured to fit a mode once the banner is in place. */
  main: RefObject<HTMLElement | null>;
  now: string;
  /** Every journey's gaps with their proposals and labels: an investigation's gap, by id. */
  gaps: readonly GapView[];
  /** The journey on the grid, whose versions and release form the panel shows. */
  focusJourneyId: Id | null;
  /** Whether the focus journey's draft has changes its official version doesn't have. */
  hasUnreleased: boolean;
}

/** What the Decisions panel shows in the side panel's place. */
export type DecisionsPanelView =
  | { kind: 'list'; props: DecisionsPanelProps }
  | { kind: 'proposal'; props: ProposalViewProps }
  | { kind: 'decision'; props: DecisionViewProps };

export interface DecisionsHandle {
  /** The mode on the grid; `null` with none. */
  kind: UrlDecisionMode['kind'] | null;
  /**
   * Whether the mode draws on the grid in place of the workspace: the canvas is read-only, undo
   * waits, and the official line hides. A decline's or an investigation's decision draws nothing.
   */
  displayed: boolean;
  /** The overlay's marks on one canvas; none without a display. */
  marks: CanvasMarks | undefined;
  /** Whose marks they are; `null` without a display. */
  marksContext: ModeDisplay['marksContext'] | null;
  /** Side by side's two panes, while side by side. */
  side: { official: SideBySidePane; branch: SideBySidePane } | null;
  /** What export saves while a mode draws: what comes after, without the overlay's ghosts. */
  exportState: WorkspaceState | null;
  banner: DecisionBannerProps | null;
  /** The panel to draw in the side panel's place; `null` when it is closed. */
  panel: DecisionsPanelView | null;
  /** The id of the element that holds the Decisions panel. */
  panelId: string;
  /** The top bar's Decisions button, which takes focus when the panel closes from inside. */
  button: RefObject<HTMLButtonElement | null>;
  /** How many proposals are open: the button's badge. */
  waiting: number;
  /** Opens the panel, or closes it with any mode. */
  toggle: () => void;
  /** Closes the panel and takes any mode off the grid, for another panel to open. */
  closeAll: () => void;
  /** Opens the panel on a tab, with focus on its heading or on the form to propose a release. */
  openTab: (tab: DecisionsTab, focus: 'panel' | 'release') => void;
  /**
   * Opens a proposal. `base` is the view to go back to when it was opened from another mode
   * that has just closed, such as a branch's overlay.
   */
  openProposal: (id: Id, base?: { view: ViewState; state: WorkspaceState } | null) => void;
  /** Compares a version with another version or with the draft (`'draft'`). */
  compare: (fromId: Id, to: Id) => void;
  /** Goes to an investigation's element at level 3, or its gap's element or stage. */
  selectInvestigation: (investigation: Investigation) => void;
  setInvestigationStatus: (id: Id, status: Investigation['status']) => Promise<ActionResult>;
  openInvestigation: (input: InvestigationInput) => Promise<ActionResult>;
}

/** Where a mode opens: its journey at level 1, or the level and focus a link names. */
type Target = { kind: 'journey' } | { kind: 'url'; url: UrlView };

/** The view a mode opens on, in the workspace it runs against. */
function targetView(
  view: ViewState,
  state: WorkspaceState,
  journeyId: Id | null,
  target: Target,
): ViewState {
  if (journeyId === null) {
    return view;
  }
  // A link to another journey than the mode's opens the mode's journey.
  if (target.kind === 'url' && target.url.journeyId === journeyId) {
    return goTo(view, state, target.url.level, {
      serviceId: target.url.serviceId ?? null,
      journeyId,
      stageId: target.url.stageId ?? null,
      elementId: target.url.elementId ?? null,
    });
  }
  return journeyView(view, state, journeyId);
}

/** What an action's answer tells the panel: done, or the server's message. */
function actionResult(
  result: { ok: true } | { ok: false; error: { message: string } },
): ActionResult {
  return result.ok ? { ok: true } : { ok: false, message: result.error.message };
}

/**
 * The second part: the Decisions panel and the decision modes, with the view and focus.
 *
 * - The Decisions button opens the panel in the side panel's place, with focus on its heading;
 *   pressing it again, or Escape inside the panel, closes it with any mode.
 * - Opening a proposal or a decision shows it in the panel, puts the grid in its mode at its
 *   journey's level 1 (fitted), and remembers the view the person had; `Back to decisions`, or
 *   the banner's `Close`, goes back to it and to the panel's list. A compare does the same with
 *   the Versions tab beside it, as a branch's overlay has the Branches panel beside it, so the
 *   side panel never offers to edit what the read-only grid shows; closing it leaves the panel
 *   open or closed as it was before.
 * - Deciding: a merge closes the proposal and the panel and shows the journey at level 1 with
 *   `Released version 3.`; a decline goes back to Waiting with `Declined the proposal.`; an
 *   investigation keeps the proposal open with `Opened an investigation.`
 * - A proposal decided elsewhere while it is open moves to its decision, saying so; a decision or
 *   a compare that can no longer be shown closes, saying why.
 * - A page opened on a link with `proposal=`, `decision=` or `from=` and `to=` opens that mode
 *   once the flow has loaded, at the level and focus the link names; a decided proposal opens its
 *   last decision, and one that doesn't exist opens the Waiting tab, each with a message.
 */
export function useDecisions(modes: DecisionModes, options: DecisionsOptions): DecisionsHandle {
  const {
    store,
    state,
    flow,
    branches,
    view,
    setView,
    report,
    main,
    now,
    gaps,
    focusJourneyId,
    hasUnreleased,
  } = options;
  const { panel, setPanel, built } = modes;
  const panelId = useId();
  const bannerId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const { mode } = panel;
  const display = built?.display ?? null;

  /** The freshest workspace and flow the server holds, for work that runs after a request. */
  const currentState = (): WorkspaceState => store.get().state ?? state;
  const currentFlow = (): Flow => store.get().flow;

  // The latest panel and view, for work that finishes after a request.
  const latest = useRef({ panel, view });
  useLayoutEffect(() => {
    latest.current = { panel, view };
  });

  // --- Opening ---

  /**
   * Opens `wanted` from the panel as it is (`from`) with the view at `at`: the view moves to the
   * mode's journey in the workspace it runs against, the view the person had is remembered
   * (opening one mode from another keeps the first's), the panel opens beside it (on the Versions
   * tab for a compare), and focus goes to the panel, or to the banner for a compare. `null` when
   * a compare can't be drawn.
   */
  const opening = (
    from: DecisionsState,
    wanted: UrlDecisionMode,
    at: ViewState,
    target: Target,
    base?: { view: ViewState; state: WorkspaceState } | null,
  ): { panel: DecisionsState; view: ViewState } | null => {
    const real = currentState();
    const made = buildMode(real, currentFlow(), wanted, now);
    if (made.kind === 'compare' && made.display === null) {
      return null;
    }
    const remembered: Remembered =
      from.mode?.remembered ??
      (base === undefined || base === null
        ? { view: at, state: real, panelOpen: from.open }
        : { ...base, panelOpen: from.open });
    const start =
      from.mode === null && base !== undefined && base !== null
        ? { ...base.view, transition: at.transition }
        : at;
    const next = targetView(start, made.display?.overlayState ?? real, journeyOf(made), target);
    return {
      panel: {
        ...from,
        open: true,
        tab: wanted.kind === 'compare' ? 'versions' : from.tab,
        mode: { ...wanted, remembered },
        linked: null,
        focus: focusOn(from, wanted.kind === 'compare' ? 'banner' : 'panel'),
        fitted: next,
        deciding: null,
      },
      view: next,
    };
  };

  /** Opens a mode from what the panel and the view are now. */
  const open = (
    wanted: UrlDecisionMode,
    base?: { view: ViewState; state: WorkspaceState } | null,
  ) => {
    const { panel: from, view: at } = latest.current;
    if (at === null) {
      return;
    }
    const next = opening(from, wanted, at, { kind: 'journey' }, base);
    if (next === null) {
      report(COMPARE_MISSING_TEXT);
      return;
    }
    setPanel(next.panel);
    setView(() => next.view);
  };

  const openProposal = (id: Id, base?: { view: ViewState; state: WorkspaceState } | null) => {
    open({ kind: 'proposal', proposalId: id, shown: 'overlay' }, base);
  };
  const openDecision = (id: Id) => {
    open({ kind: 'decision', decisionId: id, shown: 'overlay' });
  };
  const compare = (fromId: Id, to: Id) => {
    open({ kind: 'compare', fromId, to, shown: 'overlay' });
  };

  // --- Changes that follow from the flow, once a render is committed ---

  // These run in a layout effect, before the page is painted, and never while rendering (M4-21):
  // a view change made while rendering can be lost, as `useReview` explains, while the panel keeps
  // its own, and a link's mode would open over a grid left where it was. Each check clears what
  // triggers it, so it runs once.
  const followFlow = useEffectEvent(() => {
    // A link to a mode opens it once the flow is there to find it in.
    if (panel.linked !== null && view !== null && flow.status === 'ready') {
      const { mode: wanted, url } = panel.linked;
      const unlinked: DecisionsState = { ...panel, linked: null };
      let next: { panel: DecisionsState; view: ViewState } | null = null;
      let message: string | null = null;
      let fallback: DecisionsTab | null = null;
      if (wanted.kind === 'proposal') {
        const found = flow.proposals.find((item) => item.id === wanted.proposalId);
        const last = found === undefined ? undefined : lastDecisionOf(found.id, flow.decisions);
        if (found === undefined) {
          message = PROPOSAL_MISSING_TEXT;
          fallback = 'waiting';
        } else if (found.status === 'decided') {
          // A decided proposal opens its last decision instead.
          message = PROPOSAL_DECIDED_TEXT;
          if (last === undefined) {
            fallback = 'decided';
          } else {
            next = opening(
              unlinked,
              { kind: 'decision', decisionId: last.id, shown: wanted.shown },
              view,
              { kind: 'url', url },
            );
          }
        } else {
          next = opening(unlinked, wanted, view, { kind: 'url', url });
        }
      } else if (wanted.kind === 'decision') {
        if (flow.decisions.some((item) => item.id === wanted.decisionId)) {
          next = opening(unlinked, wanted, view, { kind: 'url', url });
        } else {
          message = DECISION_MISSING_TEXT;
          fallback = 'decided';
        }
      } else {
        next = opening(unlinked, wanted, view, { kind: 'url', url });
        if (next === null) {
          message = COMPARE_MISSING_TEXT;
          fallback = 'versions';
        }
      }
      if (next !== null) {
        setPanel(next.panel);
        setView(() => next.view);
      } else {
        setPanel(
          fallback === null
            ? unlinked
            : { ...unlinked, open: true, tab: fallback, focus: focusOn(unlinked, 'panel') },
        );
      }
      if (message !== null) {
        report(message, 'note');
      }
    }

    // The mode on the grid can't be shown any more: its proposal was decided elsewhere, or what it
    // shows has gone. While this tab decides, the proposal is held as it was (`deciding`), so its
    // own decision is never taken for one made elsewhere.
    if (mode !== null && built !== null) {
      const { remembered } = mode;
      if (built.kind === 'proposal' && flow.status === 'ready') {
        const proposal = built.proposal;
        const last =
          proposal?.status === 'decided' ? lastDecisionOf(proposal.id, flow.decisions) : undefined;
        if (proposal === undefined) {
          setPanel(closed(panel, mode, focusOn(panel, 'panel', true)));
          setView((current) => restoreView(remembered, current, state));
          report(PROPOSAL_MISSING_TEXT, 'note');
        } else if (proposal.status === 'decided') {
          if (last === undefined) {
            setPanel(closed(panel, mode, focusOn(panel, 'panel', true)));
            setView((current) => restoreView(remembered, current, state));
          } else {
            // Its decision takes its place in the panel, and a merge's compare on the grid.
            const moved = buildMode(
              state,
              flow,
              { kind: 'decision', decisionId: last.id, shown: mode.shown },
              now,
            );
            const at = view;
            setPanel({
              ...panel,
              mode: { kind: 'decision', decisionId: last.id, shown: mode.shown, remembered },
              focus: focusOn(panel, 'panel', true),
              fitted: null,
            });
            if (at !== null && moved.display !== null) {
              const target = journeyView(at, moved.display.overlayState, moved.display.journeyId);
              setView(() => target);
            }
          }
          report(DECIDED_ELSEWHERE_TEXT, 'note');
        }
      } else if (
        built.kind === 'decision' &&
        flow.status === 'ready' &&
        (built.decision === undefined || built.proposal === undefined)
      ) {
        setPanel(closed(panel, mode, focusOn(panel, 'panel', true)));
        setView((current) => restoreView(remembered, current, state));
        report(DECISION_MISSING_TEXT, 'note');
      } else if (built.kind === 'compare' && built.display === null) {
        setPanel(closed(panel, mode, focusOn(panel, 'panel', true)));
        setView((current) => restoreView(remembered, current, state));
        report(COMPARE_MISSING_TEXT, 'note');
      }
    }
  });
  useLayoutEffect(() => {
    followFlow();
  });

  // --- Closing ---

  /** Takes the mode off the grid: back to the remembered view, and the panel's list. */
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

  /** Closes the panel, and any mode with it: a proposal's or a decision's lives in the panel. */
  const closePanel = (focus: FocusRequest['target'] | null) => {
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
      deciding: null,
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
    closePanel(null);
  };

  const openTab = (tab: DecisionsTab, focus: 'panel' | 'release') => {
    // A proposal or a decision in the panel gives way to the list, with the view it had before.
    if (mode !== null && mode.kind !== 'compare') {
      const { remembered } = mode;
      const real = currentState();
      setView((current) => restoreView(remembered, current, real));
    }
    setPanel((before) => ({
      ...before,
      open: true,
      tab,
      mode: before.mode?.kind === 'compare' ? before.mode : null,
      fitted: null,
      deciding: null,
      focus: focusOn(before, focus),
    }));
  };

  // --- Overlay or side by side ---

  const setShown = (next: CompareView) => {
    if (mode === null || mode.shown === next || view === null) {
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
        : { ...before, mode: { ...before.mode, shown: next }, fitted: refit },
    );
    if (refit !== null) {
      setView(() => refit);
    }
  };

  // --- Proposals: editing and deciding ---

  /** Lets the held review go again, for the proposal `id`. */
  const thaw = (id: Id) => {
    setPanel((before) =>
      before.deciding?.proposal.id === id ? { ...before, deciding: null } : before,
    );
  };

  /** Whether the proposal `id` is still the one open, once a request has come back. */
  const stillOpen = (id: Id) => {
    const open = latest.current.panel.mode;
    return open?.kind === 'proposal' && open.proposalId === id;
  };

  const decide = async (proposal: Proposal, input: DecideInput): Promise<ActionResult> => {
    const held = { proposal, state: panel.deciding?.state ?? state };
    setPanel((before) => ({ ...before, deciding: held }));
    let result: Awaited<ReturnType<WorkspaceStore['decideProposal']>>;
    try {
      result = await store.decideProposal(proposal.id, input);
    } catch (error) {
      thaw(proposal.id);
      throw error;
    }
    if (!result.ok) {
      thaw(proposal.id);
      return { ok: false, message: result.error.message };
    }
    const still = stillOpen(proposal.id);
    const remembered = latest.current.panel.mode?.remembered;
    if (input.outcome === 'merge') {
      // The proposal is closed and the version released: show the journey at level 1, fitted to
      // the canvas as it will be without the banner.
      const before = latest.current.view;
      const landed =
        !still || before === null || remembered === undefined
          ? null
          : journeyView(
              setViewport(before, remembered.view.viewport),
              currentState(),
              proposal.journeyId,
            );
      if (still) {
        setPanel((current) => ({
          ...current,
          open: false,
          mode: null,
          deciding: null,
          focus: focusOn(current, 'button'),
          fitted: landed,
        }));
        if (landed !== null) {
          setView(() => landed);
        }
      } else {
        thaw(proposal.id);
      }
      const number = result.value.version?.number;
      if (number !== undefined) {
        report(releasedVersionText(number), 'note');
      }
      return { ok: true };
    }
    if (input.outcome === 'decline') {
      if (still && remembered !== undefined) {
        // Back to Waiting, with the view from before the proposal.
        const real = currentState();
        setPanel((current) => ({
          ...current,
          open: true,
          tab: 'waiting',
          mode: null,
          deciding: null,
          fitted: null,
          focus: focusOn(current, 'panel'),
        }));
        setView((current) => restoreView(remembered, current, real));
      } else {
        thaw(proposal.id);
      }
      report(DECLINED_DONE_TEXT, 'note');
      return { ok: true };
    }
    // An investigation keeps the proposal open for a later decision (D34).
    thaw(proposal.id);
    report(INVESTIGATION_OPENED_TEXT, 'note');
    return { ok: true };
  };

  const fileRelease = async (input: ReleaseInput): Promise<ActionResult> => {
    const result = await store.fileReleaseProposal(input);
    if (!result.ok) {
      return actionResult(result);
    }
    // The new proposal opens at once: the flow already holds it.
    openProposal(result.value.proposal.id);
    return { ok: true };
  };

  // --- Investigations ---

  const selectInvestigation = (investigation: Investigation) => {
    const real = currentState();
    const { journeyId, elementId, gapId } = investigation;
    const draft = own(real.journeys, journeyId)?.draft;
    const gap = gapId === undefined ? undefined : gaps.find((item) => item.gap.id === gapId)?.gap;
    // A mode on the grid gives way to the plain grid, where the element is.
    if (mode !== null && display !== null) {
      setPanel((before) =>
        before.mode === null ? before : { ...closed(before, before.mode, null), open: before.open },
      );
    }
    setView((current) => {
      if (elementId !== undefined && draft?.elements[elementId] !== undefined) {
        return elementView(current, real, journeyId, elementId);
      }
      if (gap?.elementId !== undefined && draft?.elements[gap.elementId] !== undefined) {
        return elementView(current, real, journeyId, gap.elementId);
      }
      if (gap !== undefined) {
        return stageView(current, real, journeyId, gap.stageId);
      }
      return journeyView(current, real, journeyId);
    });
  };

  const setInvestigationStatus = (id: Id, status: Investigation['status']): Promise<ActionResult> =>
    store.setInvestigationStatus(id, status).then(actionResult);

  const openInvestigation = (input: InvestigationInput): Promise<ActionResult> =>
    store.openInvestigation(input).then(actionResult);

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
    const heading =
      holder === null
        ? null
        : focus.target === 'release'
          ? (holder.querySelector<HTMLElement>('.jm-release-form h3') ??
            holder.querySelector<HTMLElement>('h2'))
          : holder.querySelector<HTMLElement>('h2');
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
  // After a merge no mode is left, and the view runs against the workspace itself.
  const fitState = modes.shown ?? state;
  const side = mode?.shown === 'side' && display !== null;
  useLayoutEffect(() => {
    if (fitted === null || view !== fitted || side) {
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
      current === fitted ? goTo(setViewport(current, size), fitState, current.level, {}) : current,
    );
  }, [fitted, view, main, setView, fitState, side]);

  // --- What the shell draws ---

  let marks: CanvasMarks | undefined;
  let sides: DecisionsHandle['side'] = null;
  let banner: DecisionBannerProps | null = null;
  if (display !== null && mode !== null) {
    marks = overlayMarks(display.overlay);
    if (mode.shown === 'side') {
      sides = {
        official: {
          state: display.before.state,
          marks: officialMarks(display.overlay),
          heading: display.before.heading,
        },
        branch: {
          state: display.after.state,
          marks: branchMarks(display.overlay),
          heading: display.after.heading,
        },
      };
    }
    banner = {
      textId: bannerId,
      text: display.text,
      toggleLabel: mode.kind === 'proposal' ? PROPOSAL_TOGGLE_LABEL : COMPARE_TOGGLE_LABEL,
      mode: mode.shown,
      onMode: setShown,
      onClose: () => {
        leave('panel');
      },
    };
  }

  const visible = branches.list;
  let shownPanel: DecisionsPanelView | null = null;
  if (panel.open && built?.kind === 'proposal' && built.proposal !== undefined) {
    const proposal = built.proposal;
    const review = built.review;
    shownPanel = {
      kind: 'proposal',
      props: {
        state: panel.deciding?.state ?? state,
        proposal,
        review: review?.ok === true ? review.review : null,
        ...(review?.ok === false ? { reviewError: review.error.message } : {}),
        branches: visible,
        decisions: flow.decisions,
        investigations: flow.investigations,
        now,
        onBack: () => {
          leave('panel');
        },
        onEdit: (patch) => store.editProposal(proposal.id, patch).then(actionResult),
        onRemoveLines: (lines) =>
          store.editProposal(proposal.id, { removeLines: lines }).then(actionResult),
        onDecide: (input) => decide(proposal, input),
        onOpenDecision: openDecision,
      },
    };
  } else if (
    panel.open &&
    built?.kind === 'decision' &&
    built.decision !== undefined &&
    built.proposal !== undefined
  ) {
    const { decision, proposal, version, investigation } = built;
    shownPanel = {
      kind: 'decision',
      props: {
        decision,
        proposal,
        ...(version === undefined ? {} : { version }),
        ...(investigation === undefined ? {} : { investigation }),
        onBack: () => {
          leave('panel');
        },
        // The version's changes: compared with the one before, with the Versions tab behind it.
        onOpenVersion: (versionId) => {
          const opened = own(state.versions, versionId);
          const previous = opened === undefined ? undefined : versionBefore(state, opened);
          if (previous !== undefined) {
            open({ kind: 'compare', fromId: previous.id, to: versionId, shown: 'overlay' });
          }
        },
        // Only an open proposal has anything left to do: one waiting after an investigation.
        ...(proposal.status === 'open'
          ? {
              onOpenProposal: (id: Id) => {
                openProposal(id);
              },
            }
          : {}),
      },
    };
  } else if (panel.open) {
    shownPanel = {
      kind: 'list',
      props: {
        state,
        flow,
        status: flow.status,
        branches: visible,
        focusJourneyId,
        now,
        tab: panel.tab,
        onTabChange: (tab) => {
          setPanel((before) => ({ ...before, tab }));
        },
        onOpenProposal: (id) => {
          openProposal(id);
        },
        onOpenDecision: openDecision,
        hasUnreleased,
        onFileRelease: fileRelease,
        onCompare: compare,
        onSetInvestigationStatus: setInvestigationStatus,
        onSelectInvestigation: selectInvestigation,
        gaps,
        onClose: () => {
          closePanel('button');
        },
      },
    };
  }

  return {
    kind: mode?.kind ?? null,
    displayed: display !== null,
    marks,
    marksContext: display?.marksContext ?? null,
    side: sides,
    exportState: display?.after.state ?? null,
    banner,
    panel: shownPanel,
    panelId,
    button,
    waiting: flow.proposals.filter((proposal) => proposal.status === 'open').length,
    toggle,
    closeAll,
    openTab,
    openProposal,
    compare,
    selectInvestigation,
    setInvestigationStatus,
    openInvestigation,
  };
}
