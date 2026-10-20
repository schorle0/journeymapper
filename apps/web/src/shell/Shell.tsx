import { LOCAL_USER, newId } from '@journeymapper/model';
import type { Command, Id, LayoutEntity, WorkspaceState } from '@journeymapper/model';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import type { ApiResult, BranchResponse, WriteResponse } from '../api/types';
import { BranchesPanel } from '../branches';
import { Canvas, entityDomId, SideBySide } from '../canvas';
import type { CanvasSendResult } from '../canvas';
import { describeRemoval } from '../editing/removal';
import { loadFontCss } from '../export';
import { ConfirmDialog, panelJourneyId, SidePanel } from '../panel';
import type { PanelSendResult } from '../panel';
import type { WorkspaceStore, WorkspaceView } from '../state/workspace';
import { SuggestionInbox, SuggestionReview } from '../suggestions';
import { formatUrl, goTo, select } from '../view';
import type { Level } from '../view';
import { Announcer } from './Announcer';
import { AdjustBanner, OverlayBanner } from './BranchBanners';
import { focusCrumbs, focusJourneyName } from './crumbs';
import { errorMessage, exportJourney } from './export-journey';
import type { ExportFormat } from './export-journey';
import { ReviewBanner } from './ReviewBanner';
import type { Navigate } from './route';
import { StatusArea } from './StatusArea';
import type { StatusMessage } from './StatusArea';
import { TopBar } from './TopBar';
import { useBranches, useBranchModes } from './use-branches';
import { NO_HISTORY, useElementHistory } from './use-element-history';
import { useNow } from './use-now';
import { useReview } from './use-review';
import type { Report } from './use-review';
import { useUndoKeys } from './use-undo-keys';
import { APP_NAME, levelAnnouncement, NO_JOURNEY_TEXT, pageTitle } from './words';
import './Shell.css';

export interface ShellProps {
  store: WorkspaceStore;
  /** The store's current view, as `useWorkspace` gives it. */
  workspace: WorkspaceView;
  /** The workspace state, which the app only shows once it holds a service. */
  state: WorkspaceState;
  /** Goes to My step in place; without it, the top bar's link loads the page. */
  onNavigate?: Navigate;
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
 * BRANCH-CONTRACT 6.3 to 6.7): the top bar, the status area, the canvas and the side panel, wired
 * to the store, the view model, the URL, the confirmation dialog, history and export; the
 * Suggestions panel, which stands in the side panel's place, with review mode, which previews a
 * suggestion on the canvas; and the Branches panel, which stands there too, with the overlay,
 * side by side and adjusting, which show a branch on the grid. One of the two panels is open at a
 * time. It decides nothing about zoom, selection or layout itself: those come from the view
 * model, the canvas and the panel.
 */
export function Shell({ store, workspace, state, onNavigate }: ShellProps) {
  const main = useRef<HTMLElement>(null);
  const now = useNow();

  /** The freshest state, for work that runs after a send has brought a newer one. */
  const currentState = useCallback(() => store.get().state ?? state, [store, state]);

  // --- Messages for the status area (8.7) ---

  // A plain state update, with no ref, so review mode can report while the shell renders.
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

  // --- The view, the URL, suggestions under review (MCP contract 8.5) and branches on the grid
  // (BRANCH-CONTRACT 6.6). What a branch shows is known before the view, which runs against it.

  const modes = useBranchModes({ store, state, branches: workspace.branches });
  const review = useReview({
    store,
    state,
    suggestions: workspace.suggestions,
    report,
    main,
    alternate: modes.shown,
    branchUrl: modes.url,
  });
  const { view, setView, start, shown, reviewing } = review;
  const branches = useBranches(modes, {
    store,
    state,
    branches: workspace.branches,
    view,
    setView,
    report,
    main,
  });
  const adjusting = branches.adjusting;
  // The overlay and side by side are read-only, like a preview.
  const overlaying = branches.kind === 'overlay' || branches.kind === 'side';

  // The view is made once the canvas area has a size, before the first paint, so it opens fitted.
  useLayoutEffect(() => {
    const area = main.current;
    if (view === null && area !== null) {
      const box = area.getBoundingClientRect();
      start({ width: box.width, height: box.height });
    }
  }, [view, start]);

  // --- The focus journey, undo and redo (8.1) ---

  const focusJourneyId = view !== null && view.level > 0 ? view.focus.journeyId : null;
  // A preview has nothing to undo: what it shows isn't written yet. Nor has a branch on the grid
  // anything in the draft's undo: adjusting undoes the branch's last change, and has no redo.
  const undoJourneyId = reviewing || overlaying || adjusting !== null ? null : focusJourneyId;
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
    if (view === null || reviewing || overlaying) {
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

  useUndoKeys({
    enabled: !dialogOpen && !reviewing && !overlaying && !branches.shareDialog.open,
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

  // Export saves what the canvas shows, so while reviewing it saves the preview; with a branch on
  // the grid it saves the branch as it is, without the overlay's ghosts.
  const runExport = (format: ExportFormat) => {
    const source = branches.exportState ?? review.shownState();
    const draft = focusJourneyId === null ? undefined : source.journeys[focusJourneyId]?.draft;
    if (draft === undefined || exportingNow.current) {
      return;
    }
    exportingNow.current = true;
    setExporting(true);
    void exportJourney(draft, format, fontCss)
      .catch((error: unknown) => {
        report(errorMessage(error));
      })
      .finally(() => {
        exportingNow.current = false;
        setExporting(false);
      });
  };

  // --- Sending, selecting and editing ---

  const draftSend = useCallback(
    (journeyId: Id, commands: Command[]) => store.send(journeyId, commands).then(sendResult),
    [store],
  );
  // While adjusting, the canvas and the side panel change the branch, not the draft.
  const canvasSend = adjusting === null ? draftSend : branches.send;
  const panelJourney = view === null ? null : panelJourneyId(view.selection, view.focus.journeyId);
  const panelSend = (commands: Command[]): Promise<PanelSendResult> =>
    panelJourney === null
      ? Promise.resolve({ ok: false, message: NO_JOURNEY_TEXT })
      : canvasSend(panelJourney, commands);
  const onSelect = (entity: LayoutEntity) => {
    setView((current) => select(current, review.shownState(), entity));
  };
  const [editRequest, setEditRequest] = useState(0);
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
  // history of its own, so nothing is fetched while reviewing, nor while a branch is on the grid.
  const firstId = expandedElementId ?? selectedElementId;
  const firstJourney = expandedElementId === null ? panelJourney : (view?.focus.journeyId ?? null);
  const secondId = selectedElementId === firstId ? null : selectedElementId;
  const noHistory = reviewing || branches.kind !== null;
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

  const { panel } = review;
  const { banner, side } = branches;
  const branchesPanel = branches.panel;
  // A branch's own journey can change while it is adjusted; the canvas reads anything else.
  const readOnly =
    reviewing ||
    overlaying ||
    (adjusting !== null &&
      view !== null &&
      view.level > 0 &&
      focusJourneyId !== adjusting.journeyId);

  /** One panel in the side panel's place at a time: opening one closes the other. */
  const toggleSuggestions = () => {
    if (panel === null) {
      branches.closeAll();
    }
    review.toggle();
  };
  const toggleBranches = () => {
    if (panel !== null) {
      review.toggle();
    }
    branches.toggle();
  };

  return (
    <div className="jm-app">
      <TopBar
        crumbs={crumbs}
        onGo={(level: Level) => {
          setView((current) => goTo(current, review.shownState(), level, {}));
        }}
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
        suggestions={{
          waiting: review.waiting,
          open: panel !== null,
          panelId: review.panelId,
          onToggle: toggleSuggestions,
          ref: review.button,
        }}
        branches={{
          shared: branches.shared,
          open: branchesPanel !== null,
          panelId: branches.panelId,
          onToggle: toggleBranches,
          ref: branches.button,
        }}
        onNavigate={onNavigate}
        live={workspace.live}
      />
      <StatusArea messages={statusMessages} />
      <div className="jm-app__body">
        <main
          ref={main}
          className={
            reviewing || banner !== null ? 'jm-app__main jm-app__main--reviewing' : 'jm-app__main'
          }
        >
          {reviewing && <ReviewBanner onClose={review.closePreview} />}
          {banner?.kind === 'overlay' && <OverlayBanner {...banner.props} />}
          {banner?.kind === 'adjust' && <AdjustBanner {...banner.props} />}
          {view !== null && side !== null && (
            <SideBySide
              official={side.official}
              branch={side.branch}
              view={view}
              setView={setView}
              now={now}
              expandedHistory={expandedHistory}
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
              marks={review.marks ?? branches.marks}
              marksContext={branches.kind === null ? 'suggestion' : 'branch'}
            />
          )}
        </main>
        {/* There from the first render, so the canvas area is measured beside it. The
            Suggestions panel or the Branches panel takes its place, at the same width, while it
            is open. */}
        {panel !== null && (
          <div id={review.panelId} className="jm-app__suggestions">
            {panel.kind === 'inbox' ? (
              <SuggestionInbox {...panel.props} />
            ) : (
              // A review of another suggestion starts afresh: no message or busy state carries over.
              <SuggestionReview key={panel.props.suggestion.id} {...panel.props} />
            )}
          </div>
        )}
        {panel === null && branchesPanel !== null && (
          <div id={branches.panelId} className="jm-app__suggestions">
            <BranchesPanel {...branchesPanel} />
          </div>
        )}
        {panel === null && branchesPanel === null && (
          // While a branch is adjusted, the panel shows and changes the branch's state.
          <SidePanel
            state={adjusting === null ? state : shown}
            journeyId={view?.focus.journeyId ?? null}
            selection={selection}
            now={now}
            history={selectedHistory}
            send={panelSend}
            onRequestDelete={requestDelete}
            onSelect={onSelect}
            editRequest={editRequest}
            newId={newId}
            actor={LOCAL_USER}
            gaps={
              view?.level === 3 && adjusting === null
                ? {
                    gaps: branches.gapsFor(view.focus.journeyId),
                    onOpenBranch: branches.openAtElement,
                  }
                : undefined
            }
          />
        )}
      </div>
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
    </div>
  );
}
