import {
  dropIndicator,
  gridEntityRect,
  LOCAL_USER,
  newId,
  routeConnectors,
} from '@journeymapper/model';
import type {
  Command,
  DropTarget,
  Id,
  LayoutEntity,
  Point,
  WorkspaceState,
} from '@journeymapper/model';
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  CSSProperties,
  FocusEvent as ReactFocusEvent,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from 'react';

import { ExpandedCardBody } from '../details';
import type { ExpandedCardHistory } from '../details';
import { addElementCommand, insertionPoint } from '../editing/commands';
import { moveElementBy } from '../editing/moves';
import { moveJourneySelection, moveSelection } from '../editing/navigation';
import {
  endTransition,
  levelLayout,
  panBy,
  SCALE_RANGE,
  screenToWorld,
  select,
  setViewport,
  zoomAt,
  zoomInto,
  zoomOut,
} from '../view';
import type { Camera, LevelLayout, ViewState } from '../view';
import { AddInput } from './AddInput';
import { entityDomId, prefixedDomId, sameEntity } from './dom-ids';
import { dragFrame, dropCommand } from './drag';
import { useLevelFade, usePrefersReducedMotion } from './fade';
import { NO_COUNTS, NO_INVESTIGATIONS } from './flow';
import type { JourneyCounts } from './flow';
import { hitAt, keyZoomPoint, revealHovered, revealSelection } from './geometry';
import {
  deeperZoomFactor,
  distance,
  midpoint,
  movedPastThreshold,
  viewportPoint,
  wheelPixels,
  wheelZoomFactor,
} from './input';
import { canvasKeyAction } from './keys';
import { GridLevel, ServiceLevel } from './levels';
import { classNames } from './levels/roving';
import { NO_MARKS, sameIds } from './marks';
import type { CanvasMarks, MarksContext } from './marks';
import './Canvas.css';

export type { JourneyCounts } from './flow';
export type { CanvasMarks, MarksContext } from './marks';

/** What `send` tells the canvas: success, or the server's message. */
export type CanvasSendResult = { ok: true } | { ok: false; message: string };

export interface CanvasProps {
  state: WorkspaceState;
  view: ViewState;
  setView: (update: (view: ViewState) => ViewState) => void;
  now: string;
  /** Sends blueprint commands to the focus journey; resolves after the new state has arrived. */
  send: (journeyId: Id, commands: Command[]) => Promise<CanvasSendResult>;
  /** The shell asks for confirmation. */
  onRequestDelete: (entity: LayoutEntity) => void;
  /** The shell focuses the side panel's title field. */
  onRequestEdit: (elementId: Id) => void;
  /** Rejected moves and drags, for the shell's status area. */
  onError: (message: string) => void;
  /** The level 3 element's history, loaded by the shell. */
  expandedHistory: ExpandedCardHistory;
  /**
   * Nothing on the canvas can be changed (MCP contract 8.4): no adding, deleting, dragging or
   * Alt + arrow moves, and no editing at level 3, so `send`, `onRequestDelete` and
   * `onRequestEdit` are never called. Selecting, zooming and panning still work. False by default.
   */
  readOnly?: boolean;
  /**
   * What a suggestion's preview adds, changes and touches on its hovered line (MCP contract 8.4),
   * or what a branch adds, changes, removes and moves, with its ghosts (BRANCH-CONTRACT 6.4); a
   * proposal's preview and a compare of two versions mark the same way (DECISION-CONTRACT 6.6).
   * The canvas marks those items, and pans just enough to bring a hovered one on screen. None by
   * default.
   */
  marks?: CanvasMarks;
  /**
   * Whose marks they are, for the words they add to names. A suggestion's, by default, says
   * ", suggested" and ", changed by the suggestion"; a branch's says ", added in this branch" and
   * ", changed in this branch"; a proposal's says ", added by the proposal" and ", changed by the
   * proposal"; a compare of two versions says ", added in this version" and ", changed in this
   * version" (DECISION-CONTRACT 6.6).
   */
  marksContext?: MarksContext;
  /**
   * The elements with an open or reporting investigation (DECISION-CONTRACT 6.6). At levels 1 to 3
   * their cards carry a small "Investigating" marker, and their names end with ", under
   * investigation". Drawn only while `marks` has no mark of any kind (a preview, an overlay or a
   * compare has them; see `hasMarks`). None by default.
   */
  investigations?: ReadonlySet<Id>;
  /**
   * Each journey's open gaps and the proposals waiting on it, by journey id (DECISION-CONTRACT
   * 6.6). Level 0's summary says "Gaps: 3" and "Decisions waiting: 1", or "none" for 0; a journey
   * missing from the map, or no map, says "none" for both.
   */
  counts?: ReadonlyMap<Id, JourneyCounts>;
  /**
   * Put before every DOM id the canvas writes. Empty by default, so the ids are the contract's;
   * two canvases side by side each get their own (BRANCH-CONTRACT 6.5).
   */
  idPrefix?: string;
  /**
   * The canvas region's accessible name; "Blueprint canvas" by default. Two canvases side by side
   * each get their own, so no two regions on the page share a name (BRANCH-CONTRACT 6.5).
   */
  label?: string;
}

/** The canvas region's name when the parent gives none. */
export const CANVAS_LABEL = 'Blueprint canvas';

/** What the canvas says when Enter is pressed on a blank new-element title (8.4). */
const BLANK_TITLE = 'Give the element a title.';

/** The canvas's description for keyboard and screen reader users (8.1). */
const HELP = {
  editable:
    'Arrow keys move the selection. Enter zooms in and Escape zooms out; plus and minus zoom ' +
    'too. Alt with an arrow key moves the selected element. N adds an element and Delete ' +
    'deletes the selection.',
  readOnly:
    'Arrow keys move the selection. Enter zooms in and Escape zooms out; plus and minus zoom ' +
    'too. The canvas is read-only, so nothing can be added, moved, edited or deleted here.',
} as const;

/** The fading layer's history when it shows another element than the one the shell loaded. */
const NO_HISTORY: ExpandedCardHistory = Object.freeze({
  entries: null,
  loading: false,
  error: null,
});

/** The scrolling body of the level 3 card, which keeps the wheel and arrow keys for itself. */
const CARD_BODY = '.jm-card__body';

type DropLine = { x: number; y: number; width: number } | null;

// --- Gestures ----------------------------------------------------------------------------------

/** A card under a press at levels 1 and 2: it becomes a drag once the press moves. */
interface PressedCard {
  elementId: Id;
  /** Where the press is inside the card, in world pixels, so the ghost keeps the grab point. */
  grab: Point;
  size: { width: number; height: number };
}

/** What the pointer is doing (8.6). Kept in a ref: it changes on every move and draws nothing. */
type Gesture =
  /** Down, not yet moved 4px: a click if it comes back up here. */
  | { kind: 'press'; pointerId: number; start: Point; card: PressedCard | null; native: boolean }
  /** Moving empty canvas, or anything that isn't a card that can be dragged. */
  | { kind: 'pan'; pointerId: number; last: Point }
  /** Moving a card; `DragState` draws it. */
  | { kind: 'drag'; pointerId: number; elementId: Id; journeyId: Id }
  /** Two fingers. */
  | { kind: 'pinch'; ids: readonly [number, number]; distance: number; mid: Point }
  /** A press inside the expanded card's body that moved: text selection or its scroll bar. */
  | { kind: 'native'; pointerId: number };

/** The dragged card as drawn: the ghost under the pointer and the line where it would land. */
interface DragState {
  elementId: Id;
  journeyId: Id;
  title: string;
  grab: Point;
  size: { width: number; height: number };
  /** The pointer, in screen pixels. */
  pointer: Point;
  indicator: DropLine;
}

/** The open new-element input (8.4), tied to the level, journey and stage it was opened at. */
interface AddState {
  token: number;
  journeyId: Id;
  level: 1 | 2;
  stageId: Id | null;
  target: DropTarget;
  error: string | null;
  busy: boolean;
}

/** A selection to make, and the view to bring it into, once a sent change has arrived. */
interface Pending {
  since: WorkspaceState;
  select: LayoutEntity | null;
}

// --- Small helpers -----------------------------------------------------------------------------

/** The world layer's transform for a camera: `screen = world × scale + (x, y)`. */
function cameraStyle(camera: Camera): CSSProperties {
  return {
    transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`,
    transformOrigin: '0 0',
  };
}

function isTextField(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.matches('input, textarea, select'))
  );
}

function inCardBody(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(CARD_BODY) !== null;
}

function sameLine(a: DropLine, b: DropLine): boolean {
  return a === b || (a !== null && b !== null && a.x === b.x && a.y === b.y && a.width === b.width);
}

/**
 * Lets the wheel scroll the expanded card's body when it can move that way, instead of panning.
 * The canvas has already cancelled the event, so it scrolls the body itself.
 */
function scrollCardBody(target: EventTarget | null, delta: Point): boolean {
  const body = target instanceof Element ? target.closest<HTMLElement>(CARD_BODY) : null;
  if (body === null) {
    return false;
  }
  const down = delta.y > 0 && body.scrollTop + body.clientHeight < body.scrollHeight;
  const up = delta.y < 0 && body.scrollTop > 0;
  if (!down && !up) {
    return false;
  }
  body.scrollTop += delta.y;
  return true;
}

/**
 * Starts pointer capture so a gesture keeps its moves outside the viewport. jsdom has no
 * pointer capture, and an id that isn't active throws; the gesture still works without it.
 */
function capturePointer(element: Element, pointerId: number): void {
  try {
    element.setPointerCapture(pointerId);
  } catch {
    // See above: capture is a nicety.
  }
}

/** Moves DOM focus to the selection's node in the current layer, else to the viewport itself. */
function focusSelection(
  viewport: HTMLElement,
  selection: LayoutEntity | null,
  idPrefix: string,
): void {
  const node =
    selection === null ? null : document.getElementById(entityDomId(selection, idPrefix));
  const target = node !== null && viewport.contains(node) ? node : viewport;
  if (document.activeElement !== target) {
    // The canvas places everything itself, so focusing must not scroll it.
    target.focus({ preventScroll: true });
  }
}

/** The view once a sent change has arrived: the pending selection made, and brought on screen. */
function settledView(view: ViewState, state: WorkspaceState, pending: Pending): ViewState {
  const selected = pending.select === null ? view : select(view, state, pending.select);
  return revealSelection(selected, state);
}

// --- One level ---------------------------------------------------------------------------------

interface LevelContentProps {
  state: WorkspaceState;
  layout: LevelLayout;
  focusElementId: Id | null;
  selection: LayoutEntity | null;
  now: string;
  history: ExpandedCardHistory;
  dropLine: DropLine;
  draggingElementId: Id | null;
  idSuffix: string;
  idPrefix: string;
  marks: CanvasMarks;
  marksContext: MarksContext;
  investigations: ReadonlySet<Id>;
  counts: ReadonlyMap<Id, JourneyCounts>;
  readOnly: boolean;
}

/**
 * The renderer for one level's layout. Memoised, and the camera isn't one of its props, so
 * panning and zooming within a level redraw nothing but the layer's transform; the connectors
 * are routed again only when the layout or the links change.
 */
const LevelContent = memo(function LevelContent({
  state,
  layout,
  focusElementId,
  selection,
  now,
  history,
  dropLine,
  draggingElementId,
  idSuffix,
  idPrefix,
  marks,
  marksContext,
  investigations,
  counts,
  readOnly,
}: LevelContentProps) {
  const grid = layout.level === 0 || layout.level === 4 ? null : layout.layout;
  const journey = layout.level === 0 ? undefined : state.journeys[layout.journeyId];
  const links = journey?.draft.links;
  const connectors = useMemo(
    () => (grid === null || links === undefined ? [] : routeConnectors(grid, Object.values(links))),
    [grid, links],
  );

  if (layout.level === 0) {
    return (
      <ServiceLevel
        layout={layout.layout}
        state={state}
        serviceId={layout.serviceId}
        selection={selection}
        idSuffix={idSuffix}
        idPrefix={idPrefix}
        marks={marks}
        marksContext={marksContext}
        counts={counts}
      />
    );
  }
  // Level 4 has its own renderer (DEPTH-CONTRACT 6.2), still to come: until then it draws nothing.
  if (layout.level === 4 || journey === undefined) {
    return null;
  }
  const { draft, records } = journey;
  const expanded =
    layout.level === 3 && focusElementId !== null ? draft.elements[focusElementId] : undefined;
  return (
    <GridLevel
      level={layout.level}
      layout={layout.layout}
      snapshot={draft}
      records={records}
      connectors={connectors}
      selection={selection}
      now={now}
      expandedBody={
        expanded === undefined ? undefined : (
          <ExpandedCardBody
            element={expanded}
            snapshot={draft}
            records={records}
            history={history}
            now={now}
          />
        )
      }
      dropIndicator={dropLine}
      draggingElementId={draggingElementId}
      idSuffix={idSuffix}
      idPrefix={idPrefix}
      marks={marks}
      marksContext={marksContext}
      investigations={investigations}
      readOnly={readOnly}
    />
  );
});

// --- The canvas --------------------------------------------------------------------------------

/**
 * The interactive canvas (contract 7 and 8): the current zoom level drawn through the view
 * model, with continuous zoom (Ctrl or Cmd + wheel, pinch, `+` and `-`), panning, the cross-fade
 * between levels, click and double-click, the keyboard map, a roving focus that follows the
 * selection, drag and drop that only ever lands in a cell, and the inline input for a new
 * element. Every zoom, anchor and level decision is the view model's; the canvas feeds it input.
 * The shell owns the view and the workspace and passes them in.
 *
 * While a suggestion is previewed (MCP contract 8.4) the shell makes it read-only and passes the
 * suggestion's marks: the canvas draws them on every level, and brings the first item of the
 * hovered line on screen by panning, never by zooming. A branch's overlay comes the same way, with
 * `marksContext` set to `branch` (BRANCH-CONTRACT 6.4); its ghosts can be selected with a pointer
 * but are never in the tab order. A proposal's preview and a compare of two versions do too, with
 * `proposal` and `version` (DECISION-CONTRACT 6.6).
 *
 * The plain grid also shows what the decision flow knows (DECISION-CONTRACT 6.6): `investigations`
 * puts a marker on the cards under investigation, and `counts` gives level 0's rows their gaps and
 * waiting proposals. Neither changes any box.
 */
export function Canvas({
  state,
  view,
  setView,
  now,
  send,
  onRequestDelete,
  onRequestEdit,
  onError,
  expandedHistory,
  readOnly = false,
  marks = NO_MARKS,
  marksContext = 'suggestion',
  investigations = NO_INVESTIGATIONS,
  counts = NO_COUNTS,
  idPrefix = '',
  label = CANVAS_LABEL,
}: CanvasProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const helpId = prefixedDomId(idPrefix, useId());
  const reducedMotion = usePrefersReducedMotion();

  const layout = levelLayout(state, view.level, view.focus);
  const grid = layout === null || layout.level === 0 || layout.level === 4 ? null : layout.layout;
  const journeyId = view.level === 0 ? null : view.focus.journeyId;
  const snapshot = journeyId === null ? undefined : state.journeys[journeyId]?.draft;

  const [drag, setDrag] = useState<DragState | null>(null);
  const [adding, setAdding] = useState<AddState | null>(null);

  // Turning read-only ends a drag or a new-element input in progress, so neither comes back when
  // the canvas can be changed again.
  const [wasReadOnly, setWasReadOnly] = useState(readOnly);
  if (wasReadOnly !== readOnly) {
    setWasReadOnly(readOnly);
    if (readOnly) {
      setDrag(null);
      setAdding(null);
    }
  }

  // The latest props and state, for listeners added once and for work that finishes later.
  const latest = useRef({ state, view, setView, adding });
  useLayoutEffect(() => {
    latest.current = { state, view, setView, adding };
  });

  const gesture = useRef<Gesture | null>(null);
  const touches = useRef(new Map<number, Point>());
  /** Whether the latest press moved, so the double-click that follows it isn't a zoom. */
  const pressMoved = useRef(false);
  /** Set by a click that changes the view: focus follows the selection even from outside. */
  const focusOnChange = useRef(false);
  /** Whether focus is inside the canvas, or was until the node holding it went away. */
  const hadFocus = useRef(false);
  /** Sends in flight from Alt + arrows and drags; the next move waits for the last one. */
  const sending = useRef(0);
  const pending = useRef<Pending | null>(null);
  const addTokens = useRef(0);
  const seenView = useRef<ViewState | null>(null);

  // A drag or an input from another level, journey or stage, or for a card that went away in a
  // live update, is over.
  const dragging =
    !readOnly &&
    drag !== null &&
    grid !== null &&
    journeyId === drag.journeyId &&
    grid.cards.some((card) => card.elementId === drag.elementId)
      ? drag
      : null;
  const addTarget =
    !readOnly &&
    adding !== null &&
    adding.level === view.level &&
    adding.journeyId === journeyId &&
    (adding.level === 1 || adding.stageId === view.focus.stageId)
      ? adding.target
      : null;
  const addLine = useMemo(
    () => (grid === null || addTarget === null ? null : dropIndicator(grid, addTarget, '')),
    [grid, addTarget],
  );
  const addOpen = adding !== null && addLine !== null ? adding : null;

  // --- Viewport size, wheel and the cross-fade ---

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (viewport === null) {
      return undefined;
    }
    const measure = () => {
      const rect = viewport.getBoundingClientRect();
      const size = { width: rect.width, height: rect.height };
      latest.current.setView((current) => setViewport(current, size));
    };
    measure();
    const { ResizeObserver: Observer } = window as Partial<typeof window>;
    if (Observer === undefined) {
      window.addEventListener('resize', measure);
      return () => {
        window.removeEventListener('resize', measure);
      };
    }
    const observer = new Observer(measure);
    observer.observe(viewport);
    return () => {
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (viewport === null) {
      return undefined;
    }
    // Not passive, so the page itself never scrolls or zooms under the canvas.
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const { state: current, setView: update } = latest.current;
      const point = viewportPoint(event, viewport.getBoundingClientRect());
      const delta = wheelPixels(event, {
        width: viewport.clientWidth,
        height: viewport.clientHeight,
      });
      if (event.ctrlKey || event.metaKey) {
        const factor = wheelZoomFactor(delta.y);
        update((v) => zoomAt(v, current, factor, point));
        return;
      }
      if (scrollCardBody(event.target, delta)) {
        return;
      }
      update((v) => panBy(v, -delta.x, -delta.y));
    };
    viewport.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      viewport.removeEventListener('wheel', onWheel);
    };
  }, []);

  const { transition } = view;
  const fading = transition !== null && !reducedMotion;
  useLevelFade(
    transition?.id ?? null,
    reducedMotion,
    (id) => {
      setView((v) => endTransition(v, id));
    },
    viewportRef,
  );

  // --- Focus follows the selection (8.1) ---

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const previous = seenView.current;
    seenView.current = view;
    if (viewport === null) {
      return;
    }
    const changed = previous !== view;
    const moved =
      previous === null ||
      previous.level !== view.level ||
      !sameEntity(previous.selection, view.selection);
    const fromClick = changed && focusOnChange.current;
    if (changed) {
      focusOnChange.current = false;
    }
    const active = document.activeElement;
    const inside = active !== null && viewport.contains(active);
    // The focused node was replaced in this render (a card that moved cell, a level change).
    const lost = hadFocus.current && !inside;
    if (fromClick || lost || (changed && moved && inside && !isTextField(active))) {
      focusSelection(viewport, view.selection, idPrefix);
    }
  });

  // --- The hovered line comes into view (MCP contract 8.4) ---

  const hovered = marks.hovered;
  /** The hovered ids the canvas last brought into view, kept as a copy of the set. */
  const seenHovered = useRef<ReadonlySet<Id>>(NO_MARKS.hovered);
  useLayoutEffect(() => {
    // Only a new set of ids pans: a set with the same ids, even a new object, leaves the camera
    // where the person put it.
    if (sameIds(seenHovered.current, hovered)) {
      return;
    }
    const target: ReadonlySet<Id> = new Set(hovered);
    seenHovered.current = target;
    if (target.size > 0) {
      setView((v) => revealHovered(v, state, target));
    }
  });

  // --- Work that finishes once a sent change has arrived ---

  useLayoutEffect(() => {
    const waiting = pending.current;
    if (waiting === null || waiting.since === state) {
      return;
    }
    pending.current = null;
    latest.current.setView((v) => settledView(v, state, waiting));
  }, [state]);

  /** Selects and reveals once the change sent from `since` is in the state the canvas shows. */
  const settle = (since: WorkspaceState, entity: LayoutEntity | null) => {
    const waiting: Pending = { since, select: entity };
    const current = latest.current.state;
    if (current === since) {
      pending.current = waiting;
      return;
    }
    latest.current.setView((v) => settledView(v, current, waiting));
  };

  /** Sends commands to a journey; a rejection goes to the shell's status area. */
  const sendCommands = async (target: Id, commands: Command[]): Promise<boolean> => {
    sending.current += 1;
    try {
      const result = await send(target, commands);
      if (!result.ok) {
        onError(result.message);
      }
      return result.ok;
    } finally {
      sending.current -= 1;
    }
  };

  // --- Dragging (8.6) ---

  const cancelDrag = () => {
    if (gesture.current?.kind === 'drag') {
      gesture.current = null;
    }
    setDrag(null);
  };

  const isDragging = dragging !== null;
  useEffect(() => {
    if (!isDragging) {
      return undefined;
    }
    // Esc cancels a drag wherever focus is, and does nothing else.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (gesture.current?.kind === 'drag') {
        gesture.current = null;
      }
      setDrag(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [isDragging]);

  /** Whether an element can still be dragged here: levels 1 and 2 show its card. */
  const draggable = (elementId: Id, dragJourneyId: Id): boolean =>
    !readOnly &&
    grid !== null &&
    journeyId === dragJourneyId &&
    grid.cards.some((card) => card.elementId === elementId);

  const beginDrag = (pointerId: number, card: PressedCard, point: Point) => {
    const element = snapshot?.elements[card.elementId];
    if (grid === null || journeyId === null || element === undefined) {
      gesture.current = null;
      return;
    }
    gesture.current = { kind: 'drag', pointerId, elementId: card.elementId, journeyId };
    setDrag({
      elementId: card.elementId,
      journeyId,
      title: element.title,
      grab: card.grab,
      size: card.size,
      pointer: point,
      indicator: dragFrame(grid, view.camera, card.elementId, point).indicator,
    });
  };

  const moveDrag = (elementId: Id, dragJourneyId: Id, point: Point) => {
    if (grid === null || !draggable(elementId, dragJourneyId)) {
      cancelDrag();
      return;
    }
    const { indicator } = dragFrame(grid, view.camera, elementId, point);
    setDrag((current) =>
      current === null
        ? null
        : {
            ...current,
            pointer: point,
            indicator: sameLine(current.indicator, indicator) ? current.indicator : indicator,
          },
    );
  };

  const drop = (elementId: Id, dragJourneyId: Id, point: Point) => {
    gesture.current = null;
    setDrag(null);
    if (grid === null || snapshot === undefined || !draggable(elementId, dragJourneyId)) {
      return;
    }
    // Outside every cell, or back where it was: nothing to send.
    const command = dropCommand(snapshot, grid, view.camera, elementId, point);
    if (command !== null) {
      void sendCommands(dragJourneyId, [command]);
    }
  };

  // --- Adding (8.4) ---

  const closeAdd = (restoreFocus: boolean) => {
    const viewport = viewportRef.current;
    if (restoreFocus && viewport !== null) {
      focusSelection(viewport, latest.current.view.selection, idPrefix);
    }
    setAdding(null);
  };

  const openAdd = () => {
    if (
      readOnly ||
      (view.level !== 1 && view.level !== 2) ||
      journeyId === null ||
      snapshot === undefined
    ) {
      return;
    }
    const target = insertionPoint(snapshot, view.selection);
    if (target === null) {
      return;
    }
    addTokens.current += 1;
    setAdding({
      token: addTokens.current,
      journeyId,
      level: view.level,
      stageId: view.focus.stageId,
      target,
      error: null,
      busy: false,
    });
  };

  const submitAdd = (title: string) => {
    const current = addOpen;
    if (current === null || current.busy) {
      return;
    }
    if (title.trim() === '') {
      setAdding({ ...current, error: BLANK_TITLE });
      return;
    }
    const id = newId();
    const command = addElementCommand({
      ...current.target,
      title,
      id,
      now: new Date().toISOString(),
      actor: LOCAL_USER,
    });
    setAdding({ ...current, busy: true, error: null });
    const since = state;
    void send(current.journeyId, [command]).then((result) => {
      const stillOpen = latest.current.adding?.token === current.token;
      if (result.ok) {
        if (stillOpen) {
          closeAdd(true);
        }
        settle(since, { kind: 'element', elementId: id });
      } else if (stillOpen) {
        setAdding((open) =>
          open?.token === current.token ? { ...open, busy: false, error: result.message } : open,
        );
      } else {
        // The input closed while the element was on its way: say it where moves say it.
        onError(result.message);
      }
    });
  };

  // --- Pointer (8.6) ---

  const pointOf = (event: { clientX: number; clientY: number }): Point => {
    const viewport = viewportRef.current;
    return viewport === null
      ? { x: event.clientX, y: event.clientY }
      : viewportPoint(event, viewport.getBoundingClientRect());
  };

  /** The view with what is under a screen point selected, or nothing over empty space. */
  const selectAt = (current: ViewState, point: Point): ViewState => {
    const here = levelLayout(state, current.level, current.focus);
    return select(current, state, here === null ? null : hitAt(here, current.camera, point));
  };

  const clickAt = (point: Point) => {
    if (selectAt(view, point) === view) {
      // Nothing changes, so no render will move focus: put it on the selection now.
      const viewport = viewportRef.current;
      if (viewport !== null) {
        focusSelection(viewport, view.selection, idPrefix);
      }
      return;
    }
    focusOnChange.current = true;
    setView((v) => selectAt(v, point));
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if ((event.pointerType === 'mouse' && event.button !== 0) || isTextField(event.target)) {
      return;
    }
    const point = pointOf(event);
    if (event.pointerType === 'touch') {
      touches.current.set(event.pointerId, point);
      const fingers = [...touches.current.entries()];
      const [first, second] = fingers;
      if (fingers.length === 2 && first !== undefined && second !== undefined) {
        // A second finger turns whatever the first was doing into a pinch.
        cancelDrag();
        pressMoved.current = true;
        gesture.current = {
          kind: 'pinch',
          ids: [first[0], second[0]],
          distance: distance(first[1], second[1]),
          mid: midpoint(first[1], second[1]),
        };
        capturePointer(event.currentTarget, event.pointerId);
        return;
      }
    }
    if (gesture.current !== null || layout === null) {
      return;
    }
    pressMoved.current = false;
    const native = inCardBody(event.target);
    let card: PressedCard | null = null;
    const hit = hitAt(layout, view.camera, point);
    // Read-only cards don't drag: a press on one pans or clicks, as at level 3.
    if (!readOnly && !native && grid !== null && view.level !== 3 && hit?.kind === 'element') {
      const rect = gridEntityRect(grid, hit);
      if (rect !== null) {
        const world = screenToWorld(view.camera, point);
        card = {
          elementId: hit.elementId,
          grab: { x: world.x - rect.x, y: world.y - rect.y },
          size: { width: rect.width, height: rect.height },
        };
      }
    }
    gesture.current = { kind: 'press', pointerId: event.pointerId, start: point, card, native };
    if (!native) {
      capturePointer(event.currentTarget, event.pointerId);
    }
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = gesture.current;
    if (current === null) {
      return;
    }
    const point = pointOf(event);
    if (touches.current.has(event.pointerId)) {
      touches.current.set(event.pointerId, point);
    }
    switch (current.kind) {
      case 'pinch': {
        const [a, b] = current.ids;
        const pa = touches.current.get(a);
        const pb = touches.current.get(b);
        if (!current.ids.includes(event.pointerId) || pa === undefined || pb === undefined) {
          return;
        }
        const nextDistance = distance(pa, pb);
        const mid = midpoint(pa, pb);
        if (current.distance > 0 && nextDistance > 0) {
          const factor = nextDistance / current.distance;
          const dx = mid.x - current.mid.x;
          const dy = mid.y - current.mid.y;
          // The fingers' midpoint pans, and the change in their spread zooms around it.
          setView((v) => zoomAt(panBy(v, dx, dy), state, factor, mid));
        }
        gesture.current = { ...current, distance: nextDistance, mid };
        return;
      }
      case 'press': {
        if (event.pointerId !== current.pointerId || !movedPastThreshold(current.start, point)) {
          return;
        }
        pressMoved.current = true;
        if (current.native) {
          gesture.current = { kind: 'native', pointerId: current.pointerId };
        } else if (current.card !== null) {
          beginDrag(current.pointerId, current.card, point);
        } else {
          gesture.current = { kind: 'pan', pointerId: current.pointerId, last: point };
          const dx = point.x - current.start.x;
          const dy = point.y - current.start.y;
          setView((v) => panBy(v, dx, dy));
        }
        return;
      }
      case 'pan': {
        if (event.pointerId !== current.pointerId) {
          return;
        }
        const dx = point.x - current.last.x;
        const dy = point.y - current.last.y;
        gesture.current = { ...current, last: point };
        setView((v) => panBy(v, dx, dy));
        return;
      }
      case 'drag': {
        if (event.pointerId === current.pointerId) {
          moveDrag(current.elementId, current.journeyId, point);
        }
        return;
      }
      case 'native':
        return;
    }
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    touches.current.delete(event.pointerId);
    const current = gesture.current;
    if (current === null) {
      return;
    }
    if (current.kind === 'pinch') {
      // The finger left behind does nothing until it is lifted too.
      if (current.ids.includes(event.pointerId)) {
        gesture.current = null;
      }
      return;
    }
    if (event.pointerId !== current.pointerId) {
      return;
    }
    gesture.current = null;
    if (current.kind === 'press') {
      clickAt(pointOf(event));
    } else if (current.kind === 'drag') {
      drop(current.elementId, current.journeyId, pointOf(event));
    }
  };

  /** The browser took the pointer away: nothing is clicked, dropped or sent. */
  const onPointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    touches.current.delete(event.pointerId);
    const current = gesture.current;
    if (current === null) {
      return;
    }
    const mine =
      current.kind === 'pinch'
        ? current.ids.includes(event.pointerId)
        : current.pointerId === event.pointerId;
    if (mine) {
      gesture.current = null;
      setDrag(null);
    }
  };

  const onDoubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (pressMoved.current || isTextField(event.target) || layout === null) {
      return;
    }
    const point = pointOf(event);
    // Read-only, the expanded card doesn't edit: the double-click zooms, as anywhere else.
    if (view.level === 3 && !readOnly) {
      const hit = hitAt(layout, view.camera, point);
      if (hit?.kind === 'element' && hit.elementId === view.focus.elementId) {
        onRequestEdit(hit.elementId);
        return;
      }
    }
    setView((v) =>
      zoomAt(v, state, deeperZoomFactor(SCALE_RANGE[v.level].max, v.camera.scale), point),
    );
  };

  // --- Keyboard (8.1) ---

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    // A text field (the new-element input) handles its own keys.
    if (event.defaultPrevented || event.nativeEvent.isComposing || isTextField(event.target)) {
      return;
    }
    const action = canvasKeyAction(event, view.level);
    if (action === null) {
      return;
    }
    // Inside the expanded card's body the plain arrows scroll it, as in any scrolling region.
    if (action.kind === 'select' && inCardBody(event.target)) {
      return;
    }
    event.preventDefault();
    const { selection } = view;

    switch (action.kind) {
      case 'select': {
        let next: LayoutEntity | null = null;
        if (view.level === 0) {
          const service =
            view.focus.serviceId === null ? undefined : state.services[view.focus.serviceId];
          next =
            service === undefined
              ? null
              : moveJourneySelection(service.journeyIds, selection, action.direction);
        } else if (snapshot !== undefined) {
          next = moveSelection(snapshot, selection, action.direction);
        }
        if (next !== null) {
          const entity = next;
          setView((v) => revealSelection(select(v, state, entity), state));
        }
        return;
      }
      case 'move': {
        // One move at a time: the next is worked out from the state the last one leaves.
        if (
          readOnly ||
          journeyId === null ||
          snapshot === undefined ||
          selection?.kind !== 'element' ||
          sending.current > 0
        ) {
          return;
        }
        const command = moveElementBy(snapshot, selection.elementId, action.direction);
        if (command === null) {
          return;
        }
        const since = state;
        void sendCommands(journeyId, [command]).then((ok) => {
          if (ok) {
            settle(since, null);
          }
        });
        return;
      }
      case 'enter': {
        if (
          !readOnly &&
          view.level === 3 &&
          selection?.kind === 'element' &&
          selection.elementId === view.focus.elementId
        ) {
          onRequestEdit(selection.elementId);
          return;
        }
        // Read-only, Enter at level 3 is a zoom like any other, which changes nothing there.
        setView((v) => zoomInto(v, state));
        return;
      }
      case 'escape': {
        if (dragging !== null) {
          cancelDrag();
        } else if (addOpen !== null) {
          closeAdd(true);
        } else {
          setView((v) => zoomOut(v, state));
        }
        return;
      }
      case 'zoom': {
        const { factor } = action;
        setView((v) => zoomAt(v, state, factor, keyZoomPoint(v, state)));
        return;
      }
      case 'add': {
        openAdd();
        return;
      }
      case 'delete': {
        // Read-only, the key is still the canvas's, so it does nothing else either.
        if (readOnly) {
          return;
        }
        if (
          selection?.kind === 'element' ||
          selection?.kind === 'stage' ||
          selection?.kind === 'lane'
        ) {
          onRequestDelete(selection);
        }
        return;
      }
    }
  };

  // --- Drawing ---

  const fromLayout =
    transition === null || !fading
      ? null
      : levelLayout(state, transition.from.level, transition.from.focus);
  const fromElementId = transition?.from.focus.elementId ?? null;
  const ghost =
    dragging === null
      ? null
      : {
          transform:
            `translate(${dragging.pointer.x - dragging.grab.x * view.camera.scale}px, ` +
            `${dragging.pointer.y - dragging.grab.y * view.camera.scale}px) ` +
            `scale(${view.camera.scale})`,
          width: dragging.size.width,
          height: dragging.size.height,
        };

  return (
    <div
      ref={viewportRef}
      className="jm-canvas"
      role="region"
      aria-label={label}
      aria-describedby={layout === null ? undefined : helpId}
      // A region can't carry aria-readonly, so the grid does (levels 1 to 3), and the description
      // says it in words at every level.
      data-readonly={readOnly ? 'true' : undefined}
      // Focusable by script and by clicking empty canvas, but not a tab stop of its own: the
      // roving tabindex puts exactly one item of the level in the tab order.
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onLostPointerCapture={onPointerCancel}
      onDoubleClick={onDoubleClick}
      onFocus={() => {
        hadFocus.current = true;
      }}
      onBlur={(event: ReactFocusEvent<HTMLDivElement>) => {
        const next = event.relatedTarget;
        hadFocus.current = next instanceof Node && event.currentTarget.contains(next);
      }}
    >
      {layout !== null && (
        <>
          <p id={helpId} className="jm-visually-hidden">
            {readOnly ? HELP.readOnly : HELP.editable}
          </p>
          {fromLayout !== null && transition !== null && (
            <div
              key={`out-${transition.id}`}
              className="jm-canvas__layer jm-canvas__layer--leaving"
              style={cameraStyle(transition.from.camera)}
              inert
              aria-hidden="true"
            >
              <LevelContent
                state={state}
                layout={fromLayout}
                focusElementId={fromElementId}
                selection={view.selection}
                now={now}
                history={fromElementId === view.focus.elementId ? expandedHistory : NO_HISTORY}
                dropLine={null}
                draggingElementId={null}
                idSuffix="-out"
                idPrefix={idPrefix}
                marks={marks}
                marksContext={marksContext}
                investigations={investigations}
                counts={counts}
                readOnly={readOnly}
              />
            </div>
          )}
          <div
            key="current"
            className={classNames(
              'jm-canvas__layer',
              'jm-canvas__layer--current',
              // Two names for the same fade, so a transition right after another restarts it.
              fading && `jm-canvas__layer--entering-${transition.id % 2 === 0 ? 'even' : 'odd'}`,
            )}
            style={cameraStyle(view.camera)}
            data-level={view.level}
          >
            <LevelContent
              state={state}
              layout={layout}
              focusElementId={view.focus.elementId}
              selection={view.selection}
              now={now}
              history={expandedHistory}
              dropLine={dragging?.indicator ?? addLine}
              draggingElementId={dragging?.elementId ?? null}
              idSuffix=""
              idPrefix={idPrefix}
              marks={marks}
              marksContext={marksContext}
              investigations={investigations}
              counts={counts}
              readOnly={readOnly}
            />
            {addOpen !== null && addLine !== null && (
              <AddInput
                key={addOpen.token}
                box={addLine}
                idPrefix={idPrefix}
                error={addOpen.error}
                busy={addOpen.busy}
                onSubmit={submitAdd}
                onCancel={() => {
                  closeAdd(true);
                }}
                onLeave={() => {
                  closeAdd(false);
                }}
              />
            )}
          </div>
          {dragging !== null && ghost !== null && (
            <div className="jm-canvas__ghost" aria-hidden="true" style={ghost}>
              <span className="jm-canvas__ghost-title jm-clamp-2">{dragging.title}</span>
            </div>
          )}
        </>
      )}
    </div>
  );
}
