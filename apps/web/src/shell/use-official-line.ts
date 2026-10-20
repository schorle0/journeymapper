import { diffSnapshots, diffToCommands, isEmptyDiff, officialVersion } from '@journeymapper/model';
import type { Id, Version, WorkspaceState } from '@journeymapper/model';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

import type { ConfirmDialogProps } from '../panel/index.js';
import type { WorkspaceStore } from '../state/workspace.js';
import { goTo, setViewport } from '../view/index.js';
import type { ViewState } from '../view/index.js';
import type { OfficialLineProps } from './OfficialLine.js';
import type { Report } from './use-review.js';
import type { SetView } from './use-view.js';
import { RELEASE_FIRST_LABEL, releasedFirstText, releaseFirstQuestion } from './words.js';

// The official line above the grid (DECISION-CONTRACT 6.7): which version of the focus journey is
// official, and what its draft holds that isn't released yet, with the buttons that act on it.
// The line takes room from the canvas when it comes and gives it back when it goes, so a view
// that was fitted to the canvas is fitted again to its new size.

/** A journey's official version, and how many changes its draft holds that the version doesn't. */
export interface DraftChanges {
  official: Version | undefined;
  /**
   * The draft's changes since the official version, counted as `proposalReview` lists them under
   * `Released with it` (DECISION-CONTRACT 2.3): one per command `diffToCommands` gives, or one
   * when no single change describes the difference. 0 when the draft matches the version, or
   * there is no version.
   */
  count: number;
}

/** The entry stored under `id`, ignoring what a record inherits (an id could say `constructor`). */
function own<T>(record: Readonly<Record<Id, T>>, id: Id): T | undefined {
  return Object.hasOwn(record, id) ? record[id] : undefined;
}

/** The official version of a journey and the draft's unreleased changes; none without a journey. */
export function draftChanges(state: WorkspaceState, journeyId: Id | null): DraftChanges {
  if (journeyId === null) {
    return { official: undefined, count: 0 };
  }
  const official = officialVersion(state, journeyId);
  const draft = own(state.journeys, journeyId)?.draft;
  if (official === undefined || draft === undefined) {
    return { official, count: 0 };
  }
  if (isEmptyDiff(diffSnapshots(official.snapshot, draft))) {
    return { official, count: 0 };
  }
  try {
    return { official, count: Math.max(1, diffToCommands(official.snapshot, draft).length) };
  } catch {
    return { official, count: 1 };
  }
}

export interface OfficialLineOptions {
  store: WorkspaceStore;
  /** The workspace as the server holds it. */
  state: WorkspaceState;
  /** The focus journey, whose line it is; `null` at level 0. */
  journeyId: Id | null;
  /** Its changes, as `draftChanges` gives them. */
  changes: DraftChanges;
  /** Whether the line shows: at levels 1 to 3 of the plain grid, with no mode on it. */
  shown: boolean;
  report: Report;
  onShowChanges: (officialId: Id) => void;
  onProposeRelease: () => void;
}

export interface OfficialLineHandle {
  /** The line to draw above the grid; `null` when it hides. */
  line: OfficialLineProps | null;
  /** The confirmation before releasing version 1, for the shell's dialog. */
  dialog: ConfirmDialogProps;
}

/**
 * The official line and releasing version 1 from it: `Release version 1` asks first, in My
 * step's words, and says `Released version 1 of "<journey>".` once it is out, or the server's
 * message when it isn't.
 */
export function useOfficialLine({
  store,
  state,
  journeyId,
  changes,
  shown,
  report,
  onShowChanges,
  onProposeRelease,
}: OfficialLineOptions): OfficialLineHandle {
  const [confirming, setConfirming] = useState<Id | null>(null);
  const [releasing, setReleasing] = useState<Id | null>(null);
  // After a release the button that was pressed is gone: focus goes to the line's words.
  const [focusLine, setFocusLine] = useState(0);

  useEffect(() => {
    if (focusLine === 0) {
      return;
    }
    const active = document.activeElement;
    if (active !== null && active !== document.body && active.isConnected) {
      return;
    }
    const text = document.querySelector<HTMLElement>('.jm-official-line__text');
    if (text !== null) {
      text.setAttribute('tabindex', '-1');
      text.focus();
    }
  }, [focusLine]);

  const name = (id: Id): string => own(state.journeys, id)?.draft.journey.name ?? '';

  const release = async (id: Id): Promise<void> => {
    setConfirming(null);
    setReleasing(id);
    const result = await store.releaseVersion(id);
    setReleasing(null);
    if (!result.ok) {
      report(result.error.message);
      return;
    }
    report(releasedFirstText(name(id)), 'note');
    setFocusLine((count) => count + 1);
  };

  const { official, count } = changes;
  const line: OfficialLineProps | null =
    shown && journeyId !== null
      ? {
          official:
            official === undefined
              ? null
              : { number: official.number, releasedAt: official.releasedAt },
          unreleased: count,
          onShowChanges: () => {
            if (official !== undefined) {
              onShowChanges(official.id);
            }
          },
          onProposeRelease,
          onRelease: () => {
            if (releasing === null) {
              setConfirming(journeyId);
            }
          },
          releasing: releasing === journeyId,
        }
      : null;

  return {
    line,
    dialog: {
      open: confirming !== null,
      title: RELEASE_FIRST_LABEL,
      message: confirming === null ? '' : releaseFirstQuestion(name(confirming)),
      confirmLabel: RELEASE_FIRST_LABEL,
      onConfirm: () => {
        if (confirming !== null) {
          void release(confirming);
        }
      },
      onCancel: () => {
        setConfirming(null);
      },
    },
  };
}

/** The view with its camera, and the camera of any fade it is in, moved up by `shift` pixels. */
function shiftedUp(view: ViewState, shift: number): ViewState {
  if (shift === 0) {
    return view;
  }
  const up = (camera: ViewState['camera']) => ({ ...camera, y: camera.y - shift });
  const { transition } = view;
  return {
    ...view,
    camera: up(view.camera),
    transition:
      transition === null
        ? null
        : { ...transition, from: { ...transition.from, camera: up(transition.from.camera) } },
  };
}

/** Whether `current` is still `view`, give or take the size the canvas has measured for itself. */
function unmoved(current: ViewState, view: ViewState): boolean {
  return (
    current.camera === view.camera && current.level === view.level && current.focus === view.focus
  );
}

/**
 * Keeps the grid where it belongs as the official line comes and goes. The line takes its room
 * from the canvas, which then keeps its camera (APP-CONTRACT 7.4), so on its own a fitted level
 * would lose its bottom edge under the line, or gain a strip below, and the steps under the
 * pointer would jump by the line's height as a zoom crosses between level 0 and level 1.
 *
 * - When the line comes or goes (or with the first view) and the view is as `goTo` fits it, it is
 *   fitted again to the canvas's new size.
 * - Otherwise, when the line came or went as the plain grid moved between level 0 and a deeper
 *   level, the camera moves by as much as the canvas did, so everything stays where it was on the
 *   page and a zoom keeps its anchor (APP-CONTRACT 7.3).
 * - A view a mode put on the grid, or put back on closing, was made for the canvas it has now,
 *   and stays as it is.
 *
 * This runs before the canvas measures itself after a change, so the person never sees the view
 * that didn't fit; a canvas that has just mounted has already measured itself, and that view
 * counts as the same one. Not side by side, whose canvases fit themselves; `state` is what the
 * view runs against, and `plain` says whether the grid shows the workspace as it is.
 */
export function useLineFit({
  view,
  setView,
  state,
  main,
  lineShown,
  plain,
  enabled,
}: {
  view: ViewState | null;
  setView: SetView;
  state: WorkspaceState;
  main: RefObject<HTMLElement | null>;
  lineShown: boolean;
  plain: boolean;
  enabled: boolean;
}): void {
  /** The line, the grid and the canvas as the last commit left them. */
  const before = useRef<{
    shown: boolean;
    plain: boolean;
    canvas: HTMLElement;
    top: number;
  } | null>(null);
  useLayoutEffect(() => {
    if (view === null) {
      return;
    }
    const canvas = main.current?.querySelector<HTMLElement>('.jm-canvas') ?? null;
    const was = before.current;
    if (canvas === null || !enabled) {
      before.current = null;
      return;
    }
    const box = canvas.getBoundingClientRect();
    before.current = { shown: lineShown, plain, canvas, top: box.top };
    if (was !== null && was.shown === lineShown) {
      return;
    }
    const size = { width: box.width, height: box.height };
    const sized = size.width === view.viewport.width && size.height === view.viewport.height;
    const { camera } = goTo(view, state, view.level, {});
    if (
      camera.scale === view.camera.scale &&
      camera.x === view.camera.x &&
      camera.y === view.camera.y
    ) {
      if (!sized) {
        setView((current) =>
          unmoved(current, view)
            ? goTo(setViewport(current, size), state, current.level, {})
            : current,
        );
      }
      return;
    }
    const shift =
      was !== null && was.plain && plain && was.canvas === canvas ? box.top - was.top : 0;
    if (shift !== 0) {
      setView((current) =>
        unmoved(current, view) ? shiftedUp(setViewport(current, size), shift) : current,
      );
    }
  }, [view, setView, state, main, lineShown, plain, enabled]);
}
