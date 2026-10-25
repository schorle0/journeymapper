import { LOCAL_USER, newId } from '@journeymapper/model';
import type { Command, GapExtras, Id, LayoutEntity, WorkspaceState } from '@journeymapper/model';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import type { ApiResult, BranchResponse, WriteResponse } from '../api/types';
import { AUDIT_LABEL, AuditPanel, OpenAuditContext } from '../audit';
import { BranchesPanel } from '../branches';
import { BRANCHES_LABEL } from '../branches/words';
import { Canvas, entityDomId, sameEntity, SideBySide } from '../canvas';
import type { CanvasSendResult, JourneyCounts } from '../canvas';
import { DecisionsPanel, DecisionView, ProposalView } from '../decisions';
import { describeRemoval } from '../editing/removal';
import { loadFontCss } from '../export';
import { ConfirmDialog, panelJourneyId, SidePanel } from '../panel';
import type { PanelSendResult } from '../panel';
import { PanelSheet, PhoneView, usePhone } from '../phone';
import type { WorkspaceStore, WorkspaceView } from '../state/workspace';
import { SuggestionInbox, SuggestionReview } from '../suggestions';
import { formatUrl, goTo, select } from '../view';
import type { Focus, Level } from '../view';
import { DRAFT_KEY } from '../view/url';
import { Announcer } from './Announcer';
import { AdjustBanner, OverlayBanner } from './BranchBanners';
import { focusCrumbs, focusJourneyName } from './crumbs';
import { DecisionBanner } from './DecisionBanners';
import { errorMessage, exportBackup, exportJourney } from './export-journey';
import type { ExportFormat } from './export-journey';
import { ReviewBanner } from './ReviewBanner';
import { boardHref } from './route';
import type { Navigate } from './route';
import { StatusArea } from './StatusArea';
import type { StatusMessage } from './StatusArea';
import { CanvasToolbar } from './Toolbar';
import { pressInPanel } from './toolbar-model';
import type { PanelRequest } from './toolbar-model';
import { TopBar } from './TopBar';
import { useAudit } from './use-audit';
import { useBranches, useBranchModes } from './use-branches';
import { useDecisionModes, useDecisions } from './use-decisions';
import { NO_HISTORY, useElementHistory } from './use-element-history';
import { useNow } from './use-now';
import { draftChanges, useLineFit, useOfficialLine } from './use-official-line';
import { useReview } from './use-review';
import type { Report } from './use-review';
import { useUndoKeys } from './use-undo-keys';
import {
  APP_NAME,
  DECISIONS_BUTTON_LABEL,
  levelAnnouncement,
  NO_JOURNEY_TEXT,
  pageTitle,
  SUGGESTIONS_LABEL,
} from './words';
import './Shell.css';

export interface ShellProps {
  store: WorkspaceStore;
  /** The store's current view, as `useWorkspace` gives it. */
  workspace: WorkspaceView;
  /** The workspace state, which the app only shows once it holds a service. */
  state: WorkspaceState;
  /** Goes to My step or the board in place; without it, the top bar's links load the page. */
  onNavigate?: Navigate;
  /** The clock: the time now as an ISO date and time. The system's by default; tests fix it. */
  now?: () => string;
}

/** A deletion waiting for the person to confirm it (8.5). */
interface DeleteRequest {
  journeyId: Id;
  entity: LayoutEntity;
  /** The branch it deletes from while one is adjusted; `null` for the journey's draft. */
  branchId: Id | null;
  busy: boolean;
  error: string | null;
}

/** The status area's messages, and the id the next one gets. */
interface Messages {
  next: number;
  list: readonly { id: number; text: string; tone: 'error' | 'note' }[];
}

/** What a write's result tells the canvas and the side panel: done, or the server's message. */
function sendResult(
  result: ApiResult<WriteResponse> | ApiResult<BranchResponse>,
): CanvasSendResult {
  return result.ok ? { ok: true } : { ok: false, message: result.error.message };
}

/** Moves focus to the selection's node in the canvas, or to the canvas itself. */
function focusSelection(area: HTMLElement | null, selection: LayoutEntity | null): void {
  if (area === null) {
    return;
  }
  const node = selection === null ? null : document.getElementById(entityDomId(selection));
  const target =
    node !== null && area.contains(node) ? node : area.querySelector<HTMLElement>('.jm-canvas');
  target?.focus({ preventScroll: true });
}

/**
 * The working app once the workspace has loaded (docs/APP-CONTRACT.md 9.1, MCP contract 8.5,
 * BRANCH-CONTRACT 6.3 to 6.7, DECISION-CONTRACT 6.2 to 6.9): the top bar, the status area, the
 * canvas and the side panel, wired to the store, the view model, the URL, the confirmation
 * dialog, history and export; the Suggestions panel, which stands in the side panel's place, with
 * review mode, which previews a suggestion on the canvas; the Branches panel, which stands there
 * too, with the overlay, side by side and adjusting, which show a branch on the grid; and the
 * Decisions panel, with proposal, decision and compare modes, which show a next version or two
 * versions on the grid, and the official line above the plain grid; and the Audit panel
 * (CONTEXT-CONTRACT 3.4), which lists the journey's findings and goes to each one's step. One of
 * the four panels is open at a time, and one mode is on the grid. It decides nothing about zoom,
 * selection or layout itself: those come from the view model, the canvas and the panel.
 *
 * Below 768 px the grid gives way to the phone's reading view (VISUAL-CONTRACT 7): the same view
 * state, a stage at a time, with the top bar's panels, Export, My step and Board in a menu, and
 * each panel opening over the view as a full-width sheet. Nothing on a phone edits the journey, so
 * the undo keys are off there.
 */
export function Shell({ store, workspace, state, onNavigate, now: clock }: ShellProps) {
  const main = useRef<HTMLElement>(null);
  const phone = usePhone();
  const systemNow = useNow();
  const now = clock?.() ?? systemNow;
  const { flow } = workspace;

  /** The freshest state, for work that runs after a send has brought a newer one. */
  const currentState = useCallback(() => store.get().state ?? state, [store, state]);

  // --- Messages for the status area (8.7) ---

  // A plain state update, with no ref, so the hooks below can report from effects and answers.
  const [messages, setMessages] = useState<Messages>({ next: 1, list: [] });
  const report = useCallback<Report>((text, tone = 'error') => {
    setMessages(({ next, list }) => ({
      next: next + 1,
      // The same message again moves to the end as a new item, so it is read out again.
      list: [...list.filter((item) => item.text !== text), { id: next, text, tone }],
    }));
  }, []);
  const dismiss = useCallback((id: number) => {
    setMessages((before) => ({ ...before, list: before.list.filter((item) => item.id !== id) }));
  }, []);

  // --- The view, the URL, suggestions under review (MCP contract 8.5), branches on the grid
  // (BRANCH-CONTRACT 6.6) and the decision flow's modes (DECISION-CONTRACT 6.9). What a branch or
  // a decision mode shows is known before the view, which runs against it.

  const modes = useBranchModes({ store, state, branches: workspace.branches });
  const decisionModes = useDecisionModes({ store, state, flow, now });
  const review = useReview({
    store,
    state,
    suggestions: workspace.suggestions,
    report,
    main,
    alternate: modes.shown ?? decisionModes.shown,
    branchUrl: modes.url,
    decisionUrl: decisionModes.url,
  });
  const { view, setView, start, shown, reviewing } = review;
  // Each gap says which open proposal it is in and how it is labelled (DECISION-CONTRACT 2.6).
  const extras = useMemo<GapExtras>(
    () => ({ proposals: flow.proposals, labels: flow.gapLabels }),
    [flow.proposals, flow.gapLabels],
  );
  const branches = useBranches(modes, {
    store,
    state,
    branches: workspace.branches,
    view,
    setView,
    report,
    main,
    extras,
  });
  const adjusting = branches.adjusting;
  // The overlay and side by side are read-only, like a preview.
  const overlaying = branches.kind === 'overlay' || branches.kind === 'side';

  const focusJourneyId = view !== null && view.level > 0 ? view.focus.journeyId : null;
  // The focus journey's official version and what its draft holds beyond it (DECISION-CONTRACT
  // 6.7), from the workspace itself whatever the grid shows.
  const changes = useMemo(() => draftChanges(state, focusJourneyId), [state, focusJourneyId]);
  const gapViews = useMemo(() => branches.gaps.flatMap((entry) => entry.views), [branches.gaps]);
  const decisions = useDecisions(decisionModes, {
    store,
    state,
    flow,
    branches: workspace.branches,
    view,
    setView,
    report,
    main,
    now,
    gaps: gapViews,
    focusJourneyId,
    hasUnreleased: changes.count > 0,
  });
  // A proposal's next version, a decision's version and a compare are read-only, like a preview.
  const comparing = decisions.displayed;
  // The plain grid: the workspace as it is, with no mode drawing over it.
  const plain = !reviewing && branches.kind === null && !comparing;
  // The journey the side panel shows and sends to: the focus journey, or at level 0 the selected
  // one. The Audit panel audits the same journey.
  const panelJourney = view === null ? null : panelJourneyId(view.selection, view.focus.journeyId);
  const audit = useAudit({
    state,
    journeyId: panelJourney,
    now,
    setView,
    othersOpen: review.panel !== null || branches.panel !== null || decisions.panel !== null,
  });

  // The view is made once the canvas area has a size, before the first paint, so it opens fitted.
  useLayoutEffect(() => {
    const area = main.current;
    if (view === null && area !== null) {
      const box = area.getBoundingClientRect();
      start({ width: box.width, height: box.height });
    }
  }, [view, start]);

  // A window widened past a phone's brings the grid back fitted to its canvas, at the level and
  // focus the phone left, as a reload there would open it (VISUAL-CONTRACT 7). This runs after the
  // canvas has measured itself, so the fit is to its new size.
  const { shownState } = review;
  const wasPhone = useRef(phone);
  useLayoutEffect(() => {
    const before = wasPhone.current;
    wasPhone.current = phone;
    if (before && !phone) {
      setView((current) => goTo(current, shownState(), current.level, {}));
    }
  }, [phone, setView, shownState]);

  // --- The focus journey, undo and redo (8.1) ---

  // A preview has nothing to undo: what it shows isn't written yet. Nor has a branch on the grid
  // anything in the draft's undo: adjusting undoes the branch's last change, and has no redo. A
  // proposal or a compare shows versions, which never change.
  const undoJourneyId =
    reviewing || overlaying || comparing || adjusting !== null ? null : focusJourneyId;
  useEffect(() => {
    if (undoJourneyId !== null) {
      void store.loadUndoState(undoJourneyId);
    }
  }, [store, undoJourneyId]);
  const undoState = undoJourneyId === null ? undefined : workspace.undo[undoJourneyId];
  const canUndo = adjusting === null ? undoState?.canUndo === true : branches.canUndo;
  const canRedo = undoState?.canRedo === true;

  const undoOrRedo = (kind: 'undo' | 'redo') => {
    if (adjusting !== null) {
      if (kind === 'undo') {
        branches.undo();
      }
      return;
    }
    if (undoJourneyId === null || !(kind === 'undo' ? canUndo : canRedo)) {
      return;
    }
    const request = kind === 'undo' ? store.undo(undoJourneyId) : store.redo(undoJourneyId);
    void request.then((result) => {
      // Redo can fail with its button enabled (8.7); the server's message says why.
      if (!result.ok) {
        report(result.error.message);
      }
    });
  };

  // --- Deleting (8.5) ---

  const [deleting, setDeleting] = useState<DeleteRequest | null>(null);
  // A deletion from a branch is worked out from the branch's state, which the canvas shows.
  const deleteDraft =
    deleting === null
      ? undefined
      : (deleting.branchId === null ? state : shown).journeys[deleting.journeyId]?.draft;
  // Worked out from the state on screen, so the words and commands follow changes made meanwhile.
  const removal =
    deleting === null || deleteDraft === undefined
      ? null
      : describeRemoval(deleteDraft, deleting.entity);
  if (deleting !== null && removal === null && !deleting.busy) {
    // What was to be deleted has gone from elsewhere; there is nothing left to confirm.
    setDeleting(null);
  }
  const dialogOpen = deleting !== null && removal !== null;
  /** The seq of a confirmed deletion whose state must arrive before focus moves to the selection. */
  const focusAfterSeq = useRef<number | null>(null);

  const requestDelete = (entity: LayoutEntity) => {
    if (view === null || reviewing || overlaying || comparing) {
      return;
    }
    const journeyId = panelJourneyId(view.selection, view.focus.journeyId);
    // While adjusting, only the branch's journey can change, and the deletion goes to the branch.
    if (adjusting !== null && journeyId !== adjusting.journeyId) {
      return;
    }
    const source = adjusting === null ? currentState() : review.shownState();
    const draft = journeyId === null ? undefined : source.journeys[journeyId]?.draft;
    if (journeyId === null || draft === undefined || describeRemoval(draft, entity) === null) {
      return;
    }
    const branchId = adjusting === null ? null : adjusting.id;
    setDeleting({ journeyId, entity, branchId, busy: false, error: null });
  };

  const confirmDelete = () => {
    if (deleting === null || removal === null || deleting.busy) {
      return;
    }
    const { journeyId, branchId } = deleting;
    setDeleting({ ...deleting, busy: true, error: null });
    if (branchId !== null) {
      void store.appendBranchCommands(branchId, removal.commands).then((result) => {
        if (result.ok) {
          // The branch's new state is already fetched, so focus can follow at once.
          focusAfterSeq.current = 0;
          setDeleting(null);
          return;
        }
        setDeleting((current) =>
          current === null ? null : { ...current, busy: false, error: result.error.message },
        );
      });
      return;
    }
    void store.send(journeyId, removal.commands).then((result) => {
      if (result.ok) {
        focusAfterSeq.current = result.value.seq;
        setDeleting(null);
        return;
      }
      setDeleting((current) =>
        current === null ? null : { ...current, busy: false, error: result.error.message },
      );
    });
  };

  const cancelDelete = useCallback(() => {
    setDeleting(null);
  }, []);

  // After a confirmed deletion, focus goes to whatever `reconcile` selected in its place. This
  // runs after the dialog has put focus back where it was, so it has the last word.
  useEffect(() => {
    const seq = focusAfterSeq.current;
    if (seq === null || deleting !== null || view === null || workspace.seq < seq) {
      return;
    }
    focusAfterSeq.current = null;
    focusSelection(main.current, view.selection);
  });

  // --- One panel in the side panel's place, and one mode on the grid, at a time ---

  const { panel } = review;
  /** Closes the panels other than `keep`, with any mode they hold on the grid. */
  const closeOthers = (keep: 'suggestions' | 'branches' | 'decisions' | 'audit') => {
    if (keep !== 'suggestions' && panel !== null) {
      review.toggle();
    }
    if (keep !== 'branches') {
      branches.closeAll();
    }
    if (keep !== 'decisions') {
      decisions.closeAll();
    }
    if (keep !== 'audit') {
      audit.closeAll();
    }
  };
  const toggleSuggestions = () => {
    if (panel === null) {
      closeOthers('suggestions');
    }
    review.toggle();
  };
  const toggleBranches = () => {
    if (panel !== null) {
      review.toggle();
    }
    if (branches.panel === null) {
      decisions.closeAll();
      audit.closeAll();
    }
    branches.toggle();
  };
  const toggleDecisions = () => {
    if (decisions.panel === null) {
      closeOthers('decisions');
    }
    decisions.toggle();
  };
  // The Audit panel opens as Decisions does: any other panel closes, with the mode it holds on
  // the grid, so the audit is always beside the plain grid and the draft it lists.
  const toggleAudit = () => {
    if (!audit.open) {
      closeOthers('audit');
    }
    audit.toggle();
  };
  /** The journey panel's `Audit: <n> findings` line: opens the panel, as the button does. */
  const showAudit = () => {
    closeOthers('audit');
    audit.show();
  };
  /** A proposal opened from a gap in the Branches panel: it takes the panel's place and the grid. */
  const openProposalFromBranches = (id: Id) => {
    const base = branches.remembered;
    branches.closeAll();
    decisions.openProposal(id, base);
  };

  // --- The chosen touchpoint (VISUAL-CONTRACT 5.2, 5.5) ---

  /** A touchpoint chosen from its chip, with the journey and the selection it was chosen with. */
  const [chosen, setChosen] = useState<{
    id: Id;
    journeyId: Id;
    selection: LayoutEntity | null;
  } | null>(null);
  // It holds while the canvas shows the same journey at levels 1 to 3 with the same selection, and
  // the journey still has it: a new selection, another journey or level 0 lets it go. It is the
  // shell's, not the view's: choosing a chip changes nothing a layout or a URL knows about.
  const touchpointId =
    chosen !== null &&
    view !== null &&
    view.level >= 1 &&
    view.level <= 3 &&
    view.focus.journeyId === chosen.journeyId &&
    sameEntity(view.selection, chosen.selection) &&
    shown.journeys[chosen.journeyId]?.draft.touchpoints?.[chosen.id] !== undefined
      ? chosen.id
      : null;
  /** After Esc lets the touchpoint go from inside its panel, focus goes back to its chip. */
  const refocusChip = useRef<Id | null>(null);
  const chooseTouchpoint = (id: Id | null) => {
    if (id === null || view === null || focusJourneyId === null) {
      setChosen(null);
      return;
    }
    // On the plain grid the side panel shows it, so any other panel gives way; a mode's panel
    // stays, and the grid still outlines the steps that place it.
    if (plain) {
      if (panel !== null) {
        review.toggle();
      }
      branches.closeAll();
      decisions.closeAll();
      audit.closeAll();
    }
    setChosen({ id, journeyId: focusJourneyId, selection: view.selection });
  };
  // Esc lets it go wherever focus is, unless something nearer has used the key: the canvas does,
  // and so do menus, forms and dialogs.
  useEffect(() => {
    if (touchpointId === null || dialogOpen) {
      return undefined;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) {
        return;
      }
      event.preventDefault();
      const active = document.activeElement;
      if (active instanceof Element && active.closest('.jm-panel') !== null) {
        refocusChip.current = touchpointId;
      }
      setChosen(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [touchpointId, dialogOpen]);
  useEffect(() => {
    const id = refocusChip.current;
    if (id === null) {
      return;
    }
    refocusChip.current = null;
    const chip = main.current?.querySelector<HTMLElement>(
      `.jm-canvas__layer--current button[data-touchpoint-id="${CSS.escape(id)}"]`,
    );
    chip?.focus({ preventScroll: true });
  });

  // --- The official line (DECISION-CONTRACT 6.7) ---

  const official = useOfficialLine({
    store,
    state,
    journeyId: focusJourneyId,
    changes,
    // Levels 1 to 3: at level 0 no journey is in focus, and there is no line.
    shown: plain,
    report,
    onShowChanges: (officialId) => {
      closeOthers('decisions');
      decisions.compare(officialId, DRAFT_KEY);
    },
    onProposeRelease: () => {
      closeOthers('decisions');
      decisions.openTab('waiting', 'release');
    },
  });
  const side = branches.side ?? decisions.side;
  useLineFit({
    view,
    setView,
    state: shown,
    main,
    lineShown: official.line !== null,
    plain,
    enabled: side === null,
  });

  useUndoKeys({
    enabled:
      !phone &&
      !dialogOpen &&
      !reviewing &&
      !overlaying &&
      !comparing &&
      !branches.shareDialog.open &&
      !official.dialog.open,
    onUndo: () => {
      undoOrRedo('undo');
    },
    onRedo: () => {
      undoOrRedo('redo');
    },
  });

  // --- Export (10) ---

  const fonts = useRef<Promise<string> | null>(null);
  /** The fonts' CSS, loaded on the first export and kept; a failed load is tried again next time. */
  const fontCss = useCallback(() => {
    if (fonts.current === null) {
      const loading = loadFontCss();
      fonts.current = loading;
      void loading.catch(() => {
        if (fonts.current === loading) {
          fonts.current = null;
        }
      });
    }
    return fonts.current;
  }, []);
  const [exporting, setExporting] = useState(false);
  const exportingNow = useRef(false);
  const [backingUp, setBackingUp] = useState(false);
  const backingUpNow = useRef(false);

  // Export saves what the canvas shows, so while reviewing it saves the preview; with a branch on
  // the grid it saves the branch as it is, without the overlay's ghosts; with a proposal or a
  // compare, the version that comes after, also without them.
  const runExport = (format: ExportFormat) => {
    const source = branches.exportState ?? decisions.exportState ?? review.shownState();
    const journey = focusJourneyId === null ? undefined : source.journeys[focusJourneyId];
    if (journey === undefined || exportingNow.current) {
      return;
    }
    exportingNow.current = true;
    setExporting(true);
    void exportJourney(journey.draft, format, fontCss, { records: journey.records, now })
      .catch((error: unknown) => {
        report(errorMessage(error));
      })
      .finally(() => {
        exportingNow.current = false;
        setExporting(false);
      });
  };

  // The backup is the whole database from the server, whatever is on the canvas and with no
  // journey in focus. While it is on its way the button is unavailable, and a second press, from
  // the button or from a key, does nothing, so one press makes one request and one file.
  const runBackup = () => {
    if (backingUpNow.current) {
      return;
    }
    backingUpNow.current = true;
    setBackingUp(true);
    void exportBackup()
      .catch((error: unknown) => {
        report(errorMessage(error));
      })
      .finally(() => {
        backingUpNow.current = false;
        setBackingUp(false);
      });
  };

  // --- Sending, selecting and editing ---

  const draftSend = useCallback(
    (journeyId: Id, commands: Command[]) => store.send(journeyId, commands).then(sendResult),
    [store],
  );
  // While adjusting, the canvas and the side panel change the branch, not the draft.
  const canvasSend = adjusting === null ? draftSend : branches.send;
  const panelSend = (commands: Command[]): Promise<PanelSendResult> =>
    panelJourney === null
      ? Promise.resolve({ ok: false, message: NO_JOURNEY_TEXT })
      : canvasSend(panelJourney, commands);
  const onSelect = (entity: LayoutEntity) => {
    setView((current) => select(current, review.shownState(), entity));
  };
  // The side panel selects through this. While a touchpoint is chosen the panel is the
  // touchpoint's, and a step chosen in its list leads to that step (VISUAL-CONTRACT 5.5): the
  // touchpoint goes even when the step was already the selection, which alone would leave it.
  const onSelectFromPanel = (entity: LayoutEntity) => {
    if (touchpointId !== null) {
      setChosen(null);
    }
    onSelect(entity);
  };
  const [editRequest, setEditRequest] = useState(0);
  // The toolbar's `Add › Step`, which the canvas opens as N does.
  const [addRequest, setAddRequest] = useState(0);
  // The toolbar's `Add › Stage`, `Add › Lane` and `Link` press the side panel's own controls once
  // it shows what they belong to: after the selection they made has been drawn.
  const pendingPanel = useRef<PanelRequest | null>(null);
  const [panelTick, setPanelTick] = useState(0);
  const requestPanel = useCallback((request: PanelRequest) => {
    pendingPanel.current = request;
    setPanelTick((count) => count + 1);
  }, []);
  const requestAddStep = useCallback(() => {
    setAddRequest((count) => count + 1);
  }, []);
  useEffect(() => {
    const request = pendingPanel.current;
    if (request === null) {
      return;
    }
    pendingPanel.current = null;
    pressInPanel(request);
  }, [panelTick, view]);
  const requestEdit = useCallback(() => {
    setEditRequest((count) => count + 1);
  }, []);

  // --- History (9.5, 9.6): the selected element's and the level 3 element's, once if the same ---

  const selection = view?.selection ?? null;
  const selectedElementId = selection?.kind === 'element' ? selection.elementId : null;
  const expandedElementId = view?.level === 3 ? view.focus.elementId : null;
  // The first slot holds the level 3 element, else the selected one; the second only a selected
  // element that differs. So zooming into the selected card, or selecting around the open card,
  // keeps each element in the slot it was in, and nothing is fetched twice. A preview has no
  // history of its own, so nothing is fetched while reviewing, nor while a branch, a proposal or
  // a compare is on the grid.
  const firstId = expandedElementId ?? selectedElementId;
  const firstJourney = expandedElementId === null ? panelJourney : (view?.focus.journeyId ?? null);
  const secondId = selectedElementId === firstId ? null : selectedElementId;
  const noHistory = reviewing || branches.kind !== null || comparing;
  const firstHistory = useElementHistory(noHistory ? null : firstJourney, firstId, workspace.seq);
  const secondHistory = useElementHistory(noHistory ? null : panelJourney, secondId, workspace.seq);
  const expandedHistory = expandedElementId === null ? NO_HISTORY : firstHistory;
  const selectedHistory =
    selectedElementId === null
      ? NO_HISTORY
      : selectedElementId === firstId
        ? firstHistory
        : secondHistory;

  // --- Words: the breadcrumb, the announcer and the page title ---

  const crumbs = view === null ? [] : focusCrumbs(shown, view);
  // The level and focus as one string: a new one is a level change worth announcing.
  const levelKey = view === null ? null : formatUrl(view);
  const [announced, setAnnounced] = useState<{ key: string | null; text: string }>({
    key: null,
    text: '',
  });
  if (levelKey !== announced.key) {
    const deepest = crumbs.at(-1);
    // Nothing is read out when the app opens: only the moves after that.
    const text =
      announced.key === null || deepest === undefined
        ? ''
        : levelAnnouncement(deepest.level, deepest.name);
    setAnnounced({ key: levelKey, text });
  }

  const journeyName = view === null ? null : focusJourneyName(shown, view);
  useEffect(() => {
    document.title = pageTitle(journeyName);
  }, [journeyName]);
  useEffect(
    () => () => {
      document.title = APP_NAME;
    },
    [],
  );

  // --- The status area's messages, with the store's error while the live stream is down ---

  const statusMessages: StatusMessage[] = messages.list.map((item) => ({
    key: `message-${item.id}`,
    text: item.text,
    tone: item.tone,
    onDismiss: () => {
      dismiss(item.id);
    },
  }));
  const liveError = workspace.live === 'open' ? null : workspace.lastError;
  if (liveError !== null) {
    statusMessages.push({
      key: 'live-error',
      text: liveError.message,
      onDismiss: () => {
        store.clearError();
      },
    });
  }

  const { banner } = branches;
  const branchesPanel = branches.panel;
  const decisionsPanel = decisions.panel;
  const auditPanel = audit.panel;
  const decisionBanner = decisions.banner;
  const line = official.line;
  // A branch's own journey can change while it is adjusted; the canvas reads anything else.
  const readOnly =
    reviewing ||
    overlaying ||
    comparing ||
    (adjusting !== null &&
      view !== null &&
      view.level > 0 &&
      focusJourneyId !== adjusting.journeyId);

  // --- What the decision flow puts on the plain grid (DECISION-CONTRACT 6.6, 6.9) ---

  // The elements with an open or reporting investigation, marked on the plain grid only.
  const investigated = useMemo(() => {
    const ids = new Set<Id>();
    for (const investigation of flow.investigations) {
      if (investigation.status !== 'closed' && investigation.elementId !== undefined) {
        ids.add(investigation.elementId);
      }
    }
    return ids;
  }, [flow.investigations]);
  // Level 0's counts: each journey's gaps and the proposals waiting on it.
  const counts = useMemo(() => {
    const found = new Map<Id, JourneyCounts>();
    for (const journeyId of Object.keys(state.journeys)) {
      found.set(journeyId, {
        gaps: branches.gaps.find((entry) => entry.journeyId === journeyId)?.views.length ?? 0,
        waiting: flow.proposals.filter(
          (proposal) => proposal.status === 'open' && proposal.journeyId === journeyId,
        ).length,
      });
    }
    return found;
  }, [state.journeys, branches.gaps, flow.proposals]);

  // --- The canvas toolbar (VISUAL-CONTRACT 5.3) ---

  // The side panel holds the forms for a stage, a lane and a link; it shows when no other panel
  // stands in its place.
  const detailsShown =
    panel === null && branchesPanel === null && decisionsPanel === null && auditPanel === null;

  // --- What the grid and the phone share: the top bar's panels, the banners and the dialogs ---

  const goUp = (level: Level) => {
    setView((current) => goTo(current, review.shownState(), level, {}));
  };
  const suggestionsButton = {
    waiting: review.waiting,
    open: panel !== null,
    panelId: review.panelId,
    onToggle: toggleSuggestions,
    ref: review.button,
  };
  const branchesButton = {
    shared: branches.shared,
    open: branchesPanel !== null,
    panelId: branches.panelId,
    onToggle: toggleBranches,
    ref: branches.button,
  };
  const decisionsButton = {
    waiting: decisions.waiting,
    open: decisionsPanel !== null,
    panelId: decisions.panelId,
    onToggle: toggleDecisions,
    ref: decisions.button,
  };
  const auditButton = {
    first: audit.first,
    open: auditPanel !== null,
    panelId: audit.panelId,
    onToggle: toggleAudit,
    ref: audit.button,
  };

  const banners = (
    <>
      {reviewing && <ReviewBanner onClose={review.closePreview} />}
      {banner?.kind === 'overlay' && <OverlayBanner {...banner.props} />}
      {banner?.kind === 'adjust' && <AdjustBanner {...banner.props} />}
      {decisionBanner !== null && <DecisionBanner {...decisionBanner} />}
    </>
  );

  // The Suggestions, Branches, Decisions or Audit panel, whichever is open, with its name and the
  // way its button closes it. Beside the grid it stands in the side panel's place; on a phone it
  // covers the view as a sheet.
  const openPanel =
    panel !== null
      ? {
          label: SUGGESTIONS_LABEL,
          close: toggleSuggestions,
          holder: (
            <div key="suggestions" id={review.panelId} className="jm-app__suggestions">
              {panel.kind === 'inbox' ? (
                <SuggestionInbox {...panel.props} />
              ) : (
                // A review of another suggestion starts afresh: no message or busy state carries
                // over.
                <SuggestionReview key={panel.props.suggestion.id} {...panel.props} />
              )}
            </div>
          ),
        }
      : branchesPanel !== null
        ? {
            label: BRANCHES_LABEL,
            close: toggleBranches,
            holder: (
              <div key="branches" id={branches.panelId} className="jm-app__suggestions">
                <BranchesPanel
                  {...branchesPanel}
                  onOpenProposal={openProposalFromBranches}
                  onOpenInvestigation={decisions.openInvestigation}
                />
              </div>
            ),
          }
        : decisionsPanel !== null
          ? {
              label: DECISIONS_BUTTON_LABEL,
              close: toggleDecisions,
              holder: (
                <div key="decisions" id={decisions.panelId} className="jm-app__suggestions">
                  {decisionsPanel.kind === 'list' && <DecisionsPanel {...decisionsPanel.props} />}
                  {/* Another proposal or decision starts afresh: no form or message carries over. */}
                  {decisionsPanel.kind === 'proposal' && (
                    <ProposalView
                      key={decisionsPanel.props.proposal.id}
                      {...decisionsPanel.props}
                    />
                  )}
                  {decisionsPanel.kind === 'decision' && (
                    <DecisionView
                      key={decisionsPanel.props.decision.id}
                      {...decisionsPanel.props}
                    />
                  )}
                </div>
              ),
            }
          : auditPanel !== null
            ? {
                label: AUDIT_LABEL,
                close: toggleAudit,
                holder: (
                  <div key="audit" id={audit.panelId} className="jm-app__suggestions">
                    <AuditPanel {...auditPanel} />
                  </div>
                ),
              }
            : null;

  const dialogs = (
    <>
      <Announcer text={announced.text} />
      <ConfirmDialog
        open={dialogOpen}
        title={removal?.title ?? ''}
        message={removal?.message ?? ''}
        confirmLabel={removal?.confirmLabel ?? ''}
        busy={deleting?.busy ?? false}
        error={deleting?.error ?? null}
        onConfirm={confirmDelete}
        onCancel={cancelDelete}
      />
      <ConfirmDialog {...branches.shareDialog} />
      <ConfirmDialog {...official.dialog} />
    </>
  );

  // --- On a phone (VISUAL-CONTRACT 7) ---

  if (phone) {
    return (
      <div className="jm-app jm-app--phone">
        <PhoneView
          state={shown}
          view={view}
          now={now}
          crumbs={crumbs}
          onGo={goUp}
          onGoTo={(level: Level, focus: Partial<Focus>) => {
            setView((current) => goTo(current, review.shownState(), level, focus));
          }}
          menu={{
            suggestions: suggestionsButton,
            branches: branchesButton,
            decisions: decisionsButton,
            audit: auditButton,
            exportMenu: {
              canExport: focusJourneyId !== null,
              exporting,
              onExport: runExport,
              backingUp,
              onBackup: runBackup,
            },
            boardHref: boardHref(focusJourneyId),
            onNavigate,
          }}
          history={expandedHistory}
          covered={openPanel !== null}
          mainRef={main}
          status={<StatusArea messages={statusMessages} />}
          banners={banners}
        />
        {openPanel !== null && (
          <PanelSheet label={openPanel.label} onClose={openPanel.close}>
            {openPanel.holder}
          </PanelSheet>
        )}
        {dialogs}
      </div>
    );
  }

  return (
    <div className="jm-app">
      <TopBar
        crumbs={crumbs}
        onGo={goUp}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={() => {
          undoOrRedo('undo');
        }}
        onRedo={() => {
          undoOrRedo('redo');
        }}
        canExport={focusJourneyId !== null}
        exporting={exporting}
        onExport={runExport}
        backingUp={backingUp}
        onBackup={runBackup}
        suggestions={suggestionsButton}
        branches={branchesButton}
        decisions={decisionsButton}
        audit={auditButton}
        boardHref={boardHref(focusJourneyId)}
        onNavigate={onNavigate}
        live={workspace.live}
        line={line}
      />
      <StatusArea messages={statusMessages} />
      <div className="jm-app__body">
        <main
          ref={main}
          className={
            reviewing || banner !== null || decisionBanner !== null
              ? 'jm-app__main jm-app__main--reviewing'
              : 'jm-app__main'
          }
        >
          {banners}
          {view !== null && side !== null && (
            <SideBySide
              official={side.official}
              branch={side.branch}
              view={view}
              setView={setView}
              now={now}
              expandedHistory={expandedHistory}
              marksContext={
                branches.side === null ? (decisions.marksContext ?? 'branch') : 'branch'
              }
            />
          )}
          {view !== null && side === null && (
            <Canvas
              state={shown}
              view={view}
              setView={setView}
              now={now}
              send={canvasSend}
              onRequestDelete={requestDelete}
              onRequestEdit={requestEdit}
              onError={report}
              expandedHistory={expandedHistory}
              readOnly={readOnly}
              marks={review.marks ?? branches.marks ?? decisions.marks}
              marksContext={
                branches.kind === null ? (decisions.marksContext ?? 'suggestion') : 'branch'
              }
              investigations={plain ? investigated : undefined}
              counts={counts}
              touchpointId={touchpointId}
              onChooseTouchpoint={chooseTouchpoint}
              addRequest={addRequest}
            />
          )}
          {view !== null && side === null && (
            <CanvasToolbar
              view={view}
              state={shown}
              readOnly={readOnly}
              detailsShown={detailsShown}
              setView={setView}
              shownState={review.shownState}
              onAddStep={requestAddStep}
              onPanel={requestPanel}
            />
          )}
        </main>
        {/* There from the first render, so the canvas area is measured beside it. The
            Suggestions, Branches, Decisions or Audit panel takes its place, at the same width,
            while it is open. */}
        {openPanel !== null
          ? openPanel.holder
          : // While a branch is adjusted, the panel shows and changes the branch's state. The
            // journey panel's `Audit: <n> findings` line opens the Audit panel in its place.
            detailsShown && (
              <OpenAuditContext value={showAudit}>
                <SidePanel
                  state={adjusting === null ? state : shown}
                  journeyId={view?.focus.journeyId ?? null}
                  selection={selection}
                  now={now}
                  history={selectedHistory}
                  send={panelSend}
                  onRequestDelete={requestDelete}
                  onSelect={onSelectFromPanel}
                  editRequest={editRequest}
                  newId={newId}
                  actor={LOCAL_USER}
                  gaps={
                    view?.level === 3 && plain
                      ? {
                          gaps: branches.gapsFor(view.focus.journeyId),
                          onOpenBranch: branches.openAtElement,
                        }
                      : undefined
                  }
                  {...(view?.level === 3 && plain
                    ? {
                        investigations: flow.investigations,
                        onSetInvestigationStatus: decisions.setInvestigationStatus,
                        onSelectInvestigation: decisions.selectInvestigation,
                      }
                    : {})}
                  touchpointId={touchpointId}
                />
              </OpenAuditContext>
            )}
      </div>
      {dialogs}
    </div>
  );
}
