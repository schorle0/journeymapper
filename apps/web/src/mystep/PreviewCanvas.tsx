import type { Id, WorkspaceState } from '@journeymapper/model';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';

import { Canvas } from '../canvas/index.js';
import type { CanvasMarks, CanvasSendResult } from '../canvas/index.js';
import type { ExpandedCardHistory } from '../details/index.js';
import { initialView, levelLayout, SCALE_RANGE } from '../view/index.js';
import type { ViewState } from '../view/index.js';

// The preview's canvas (BRANCH-CONTRACT 6.2 and 6.4): one stage at level 2 on a compact,
// read-only canvas, with the branch's overlay drawn by the canvas's usual renderers. It opens
// fitted to its width, so on a phone the whole stage shows, smaller; the person can still pan,
// pinch or zoom. Its DOM ids carry their own prefix, so they never clash with the page's.

/** The prefix of every DOM id the preview's canvas writes. */
export const PREVIEW_ID_PREFIX = 'mystep-';

/** The space left around the fitted stage: a phone has little to spare. */
const PREVIEW_MARGIN = 4;

/** The read-only canvas sends nothing; this is never called. */
function sendNothing(): Promise<CanvasSendResult> {
  return Promise.resolve({ ok: false, message: 'The preview is read-only.' });
}

function ignore(): void {
  // A read-only canvas asks for no deletes or edits, and reports no failed moves.
}

/** No element is expanded at level 2, so there is no history to show. */
const NO_HISTORY: ExpandedCardHistory = Object.freeze({
  entries: null,
  loading: false,
  error: null,
});

interface Size {
  width: number;
  height: number;
}

function sameSize(a: Size, b: Size): boolean {
  return a.width === b.width && a.height === b.height;
}

/**
 * The stage at level 2, fitted to the viewport's width: no larger than scale 1, no smaller than
 * the level allows, from the top. Before the viewport is measured, `initialView`'s own fit.
 */
export function fittedPreviewView(
  state: WorkspaceState,
  focus: { serviceId: Id; journeyId: Id; stageId: Id },
  viewport: Size,
): ViewState {
  const view = initialView(state, { level: 2, ...focus }, viewport);
  const layout = levelLayout(state, view.level, view.focus);
  if (layout === null || layout.level === 0 || viewport.width <= 0) {
    return view;
  }
  const { bounds } = layout.layout;
  const range = SCALE_RANGE[view.level];
  const room = Math.max(1, viewport.width - 2 * PREVIEW_MARGIN);
  const scale = Math.min(range.max, Math.max(range.min, Math.min(1, room / bounds.width)));
  const width = bounds.width * scale;
  const x =
    width <= room
      ? (viewport.width - width) / 2 - bounds.x * scale
      : PREVIEW_MARGIN - bounds.x * scale;
  const top = 2 * PREVIEW_MARGIN;
  return { ...view, camera: { scale, x, y: top - bounds.y * scale } };
}

export interface PreviewCanvasProps {
  /** The workspace with the branch's overlay as its journey's draft. */
  display: WorkspaceState;
  marks: CanvasMarks;
  serviceId: Id;
  journeyId: Id;
  stageId: Id;
  now: string;
}

/**
 * A compact read-only canvas on one stage of the overlay. It keeps where the person moved it
 * until the stage, the branch's display or the canvas's size changes; then it fits again.
 */
export function PreviewCanvas({
  display,
  marks,
  serviceId,
  journeyId,
  stageId,
  now,
}: PreviewCanvasProps) {
  const [viewport, setViewport] = useState<Size>({ width: 0, height: 0 });
  /** The view the person moved to, and what it was fitted for. */
  const [own, setOwn] = useState<{ display: WorkspaceState; stageId: Id; view: ViewState } | null>(
    null,
  );

  const fitted = useMemo(
    () => fittedPreviewView(display, { serviceId, journeyId, stageId }, viewport),
    [display, serviceId, journeyId, stageId, viewport],
  );
  const view =
    own !== null &&
    own.display === display &&
    own.stageId === stageId &&
    sameSize(own.view.viewport, viewport)
      ? own.view
      : fitted;

  // The view as drawn, so two changes in one event build on each other.
  const latest = useRef(view);
  useLayoutEffect(() => {
    latest.current = view;
  });

  const setView = (update: (current: ViewState) => ViewState): void => {
    const before = latest.current;
    const next = update(before);
    if (next === before) {
      return;
    }
    latest.current = next;
    if (!sameSize(next.viewport, before.viewport)) {
      // A new size fits the stage afresh.
      setViewport({ width: next.viewport.width, height: next.viewport.height });
      setOwn(null);
      return;
    }
    setOwn({ display, stageId, view: next });
  };

  return (
    <Canvas
      state={display}
      view={view}
      setView={setView}
      now={now}
      send={sendNothing}
      onRequestDelete={ignore}
      onRequestEdit={ignore}
      onError={ignore}
      expandedHistory={NO_HISTORY}
      readOnly
      marks={marks}
      marksContext="branch"
      idPrefix={PREVIEW_ID_PREFIX}
    />
  );
}
