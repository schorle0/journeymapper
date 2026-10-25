import {
  applyToWorkspace,
  dropIndicator,
  emptyWorkspace,
  isId,
  LOCAL_USER,
  routeConnectors,
} from '@journeymapper/model';
import type {
  Command,
  DetailPage,
  Id,
  LayoutEntity,
  Point,
  Rect,
  WorkspaceState,
} from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import type { ExpandedCardHistory } from '../details';
import { moveElementTo } from '../editing/commands';
import { moveElementBy } from '../editing/moves';
import { SEED_NOW, bareSeedWorkspace } from '../test/seed-state';
import {
  endTransition,
  goTo,
  initialView,
  levelLayout,
  panBy,
  reconcile,
  select,
  setViewport,
  worldRectToScreen,
  zoomAt,
  zoomInto,
  zoomOut,
} from '../view';
import type { Level, ViewState } from '../view';
import { Canvas } from './Canvas';
import type { CanvasMarks, CanvasProps, CanvasSendResult, MarksContext } from './Canvas';
import { entityDomId } from './dom-ids';
import { entityRect } from './geometry';
import { centreOf } from './input';
import * as canvas from './index';
import { dressed, RECORD, STEPS, stepTitled } from './levels/visual-fixture';

// The interactive canvas on the frailty demo (contract 7, 8 and 11). jsdom does no layout, so
// the viewport's box is mocked and every point is worked out from the computed layout; jsdom
// also loads no CSS, so these tests read the markup, the inline transforms and the view.

// The view model's functions, spied on so the tests can see what the canvas asks of them. They
// still do the real work.
vi.mock('../view', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../view')>();
  return {
    ...actual,
    endTransition: vi.fn(actual.endTransition),
    goTo: vi.fn(actual.goTo),
    panBy: vi.fn(actual.panBy),
    select: vi.fn(actual.select),
    setViewport: vi.fn(actual.setViewport),
    zoomAt: vi.fn(actual.zoomAt),
    zoomInto: vi.fn(actual.zoomInto),
    zoomOut: vi.fn(actual.zoomOut),
  };
});

// --- The seed --------------------------------------------------------------------------------

const workspace = bareSeedWorkspace();
const SERVICE = Object.keys(workspace.services)[0] ?? '';
const FRAILTY = seedId('journey.frailty');
const MEDICINES = seedId('journey.medicines');
const frailty = workspace.journeys[FRAILTY];
if (frailty === undefined) {
  throw new Error('Expected the seed workspace to hold the frailty journey.');
}
const { draft } = frailty;
const VIEWPORT = { width: 1000, height: 800 };
const NO_HISTORY: ExpandedCardHistory = { entries: [], loading: false, error: null };

function stageId(name: string): Id {
  const found = Object.values(draft.stages).find((item) => item.name === name);
  if (found === undefined) throw new Error(`Expected the stage ${name}.`);
  return found.id;
}
function laneId(name: string): Id {
  const found = Object.values(draft.lanes).find((item) => item.name === name);
  if (found === undefined) throw new Error(`Expected the lane ${name}.`);
  return found.id;
}
function elementId(title: string): Id {
  const found = Object.values(draft.elements).find((item) => item.title === title);
  if (found === undefined) throw new Error(`Expected the element ${title}.`);
  return found.id;
}
function element(title: string): LayoutEntity {
  return { kind: 'element', elementId: elementId(title) };
}
function stage(name: string): LayoutEntity {
  return { kind: 'stage', stageId: stageId(name) };
}
function lane(name: string): LayoutEntity {
  return { kind: 'lane', laneId: laneId(name) };
}
function cell(stageName: string, laneName: string): LayoutEntity {
  return { kind: 'cell', stageId: stageId(stageName), laneId: laneId(laneName) };
}

const ACCESS_CARE = stageId('Access care');
const firstCall = element('Take the first call');
const urgent = element('Decide how urgent it is');
const transport = element('Book transport to the clinic');
const emptyCell = cell('Stay well', 'Support');

/** The fitted view of a level of the frailty journey, as opening the app on its URL gives. */
function viewAt(level: Level, selection: LayoutEntity | null = null): ViewState {
  const view = initialView(
    workspace,
    {
      level,
      serviceId: SERVICE,
      journeyId: FRAILTY,
      stageId: ACCESS_CARE,
      elementId: urgent.kind === 'element' ? urgent.elementId : '',
    },
    VIEWPORT,
  );
  return selection === null ? view : { ...view, selection };
}

// --- The harness: the shell's part, in miniature --------------------------------------------

interface Live {
  view: ViewState;
  state: WorkspaceState;
  setView: Dispatch<SetStateAction<ViewState>>;
  /** A new workspace, reconciled into the view as the shell does. */
  setState: (next: WorkspaceState) => void;
}

/** Answers a send; `apply` applies the commands to the harness's workspace, as the server would. */
type SendImpl = (apply: () => CanvasSendResult) => Promise<CanvasSendResult>;

interface Spies {
  send: ReturnType<typeof vi.fn<CanvasProps['send']>>;
  setView: ReturnType<typeof vi.fn<CanvasProps['setView']>>;
  onRequestDelete: ReturnType<typeof vi.fn<CanvasProps['onRequestDelete']>>;
  onRequestEdit: ReturnType<typeof vi.fn<CanvasProps['onRequestEdit']>>;
  onError: ReturnType<typeof vi.fn<CanvasProps['onError']>>;
}

interface HarnessProps {
  initialState: WorkspaceState;
  initialView: ViewState;
  sendImpl: SendImpl;
  spies: Spies;
  history: ExpandedCardHistory;
  onLive: (live: Live) => void;
  /** The preview of a suggestion (MCP contract 8.4); the shell passes these as props. */
  preview: Preview;
}

/**
 * What the shell passes while it previews a suggestion, a branch, a proposal or a compare, and
 * what the decision flow adds to the plain grid; left out, the canvas is as in M1.
 */
interface Preview {
  readOnly?: boolean;
  marks?: CanvasMarks;
  marksContext?: MarksContext;
  investigations?: ReadonlySet<Id>;
  counts?: ReadonlyMap<Id, { gaps: number; waiting: number }>;
  /** The chosen touchpoint, and what choosing one does (VISUAL-CONTRACT 5.2). */
  touchpointId?: Id | null;
  onChooseTouchpoint?: (touchpointId: Id | null) => void;
  /** The toolbar's `Add › Step`: each new count opens the new step's input. */
  addRequest?: number;
}

function Harness({
  initialState,
  initialView: first,
  sendImpl,
  spies,
  history,
  onLive,
  preview,
}: HarnessProps) {
  const [state, setStateNow] = useState(initialState);
  const [view, setView] = useState(first);
  const latestState = useRef(initialState);
  const setState = useCallback((next: WorkspaceState) => {
    const previous = latestState.current;
    latestState.current = next;
    setStateNow(next);
    setView((current) => reconcile(current, next, previous));
  }, []);
  useLayoutEffect(() => {
    onLive({ view, state, setView, setState });
  }, [onLive, view, state, setState]);
  return (
    <Canvas
      state={state}
      view={view}
      setView={(update) => {
        spies.setView(update);
        setView(update);
      }}
      now={SEED_NOW}
      send={(journeyId, commands) => {
        void spies.send(journeyId, commands);
        return sendImpl(() => {
          const result = applyToWorkspace(latestState.current, journeyId, commands, LOCAL_USER);
          if (!result.ok) {
            return { ok: false, message: result.error.message };
          }
          setState(result.state);
          return { ok: true };
        });
      }}
      onRequestDelete={spies.onRequestDelete}
      onRequestEdit={spies.onRequestEdit}
      onError={spies.onError}
      expandedHistory={history}
      {...preview}
    />
  );
}

const applyNow: SendImpl = (apply) => Promise.resolve(apply());

function setup(
  view: ViewState,
  options: {
    state?: WorkspaceState;
    sendImpl?: SendImpl;
    history?: ExpandedCardHistory;
    preview?: Preview;
  } = {},
) {
  const spies: Spies = {
    send: vi.fn<CanvasProps['send']>(),
    setView: vi.fn<CanvasProps['setView']>(),
    onRequestDelete: vi.fn<CanvasProps['onRequestDelete']>(),
    onRequestEdit: vi.fn<CanvasProps['onRequestEdit']>(),
    onError: vi.fn<CanvasProps['onError']>(),
  };
  let live: Live | undefined;
  const harness = (preview: Preview) => (
    <Harness
      initialState={options.state ?? workspace}
      initialView={view}
      sendImpl={options.sendImpl ?? applyNow}
      spies={spies}
      history={options.history ?? NO_HISTORY}
      onLive={(next) => {
        live = next;
      }}
      preview={preview}
    />
  );
  const result = render(harness(options.preview ?? {}));
  /** The shell passes new preview props: the harness keeps its state, as the shell would. */
  const setPreview = (preview: Preview): void => {
    result.rerender(harness(preview));
  };
  const viewport = result.container.querySelector<HTMLElement>('.jm-canvas');
  if (viewport === null) throw new Error('Expected the canvas viewport.');
  const current = (): Live => {
    if (live === undefined) throw new Error('Expected the harness to have rendered.');
    return live;
  };
  return {
    ...result,
    spies,
    viewport,
    setPreview,
    live: current,
    view: () => current().view,
  };
}

// --- DOM and pointer helpers ----------------------------------------------------------------

let viewportBox = { left: 0, top: 0, width: VIEWPORT.width, height: VIEWPORT.height };

class FakeResizeObserver {
  static latest: FakeResizeObserver | null = null;
  readonly callback: ResizeObserverCallback;
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    FakeResizeObserver.latest = this;
  }
  observe(): void {
    // Nothing to watch: tests call `resize`.
  }
  unobserve(): void {
    // As above.
  }
  disconnect(): void {
    // As above.
  }
  resize(): void {
    this.callback([], this);
  }
}

function byEntity(entity: LayoutEntity, suffix = ''): HTMLElement {
  const found = document.getElementById(entityDomId(entity) + suffix);
  if (found === null) throw new Error(`Expected the node ${entityDomId(entity)}${suffix}.`);
  return found;
}

/** The world rect of an entity in the view's own level, on screen. */
function screenRect(view: ViewState, entity: LayoutEntity, state = workspace): Rect {
  const layout = levelLayout(state, view.level, view.focus);
  const rect = layout === null ? null : entityRect(layout, entity);
  if (rect === null) throw new Error(`Expected the level to show ${entityDomId(entity)}.`);
  return worldRectToScreen(view.camera, rect);
}
function screenCentre(view: ViewState, entity: LayoutEntity, state = workspace): Point {
  return centreOf(screenRect(view, entity, state));
}

/** A point over nothing at all: left of the grid's lane headers, above the service rows. */
const NOWHERE: Point = { x: 2, y: 2 };

type PointerKind = 'pointerDown' | 'pointerMove' | 'pointerUp';
function pointer(
  type: PointerKind,
  target: Element,
  point: Point,
  init: { pointerId?: number; pointerType?: string } = {},
): boolean {
  return fireEvent[type](target, {
    clientX: point.x + viewportBox.left,
    clientY: point.y + viewportBox.top,
    pointerId: init.pointerId ?? 1,
    pointerType: init.pointerType ?? 'mouse',
    button: 0,
    buttons: type === 'pointerUp' ? 0 : 1,
    isPrimary: (init.pointerId ?? 1) === 1,
  });
}
/** Presses and releases at a point without moving: a click. */
function click(target: Element, point: Point): void {
  pointer('pointerDown', target, point);
  pointer('pointerUp', target, point);
}
function doubleClick(target: Element, point: Point): boolean {
  click(target, point);
  click(target, point);
  return fireEvent.doubleClick(target, {
    clientX: point.x + viewportBox.left,
    clientY: point.y + viewportBox.top,
  });
}

/** Presses a key where focus is; false when the canvas cancelled it. */
function press(
  key: string,
  modifiers: Partial<Record<'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey', boolean>> = {},
): boolean {
  const target = document.activeElement ?? document.body;
  return fireEvent.keyDown(target, { key, ...modifiers });
}
function focusOn(node: HTMLElement): void {
  act(() => {
    node.focus();
  });
}

/** Lets sends resolve and the work after them run. */
async function flush(): Promise<void> {
  await act(async () => {
    for (let step = 0; step < 10; step += 1) {
      await Promise.resolve();
    }
  });
}

function stubReducedMotion(matches: boolean): void {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
}

let consoleError: MockInstance<typeof console.error>;
beforeEach(() => {
  viewportBox = { left: 0, top: 0, width: VIEWPORT.width, height: VIEWPORT.height };
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const box = this.classList.contains('jm-canvas')
      ? viewportBox
      : { left: 0, top: 0, width: 0, height: 0 };
    return {
      x: box.left,
      y: box.top,
      left: box.left,
      top: box.top,
      width: box.width,
      height: box.height,
      right: box.left + box.width,
      bottom: box.top + box.height,
      toJSON: () => box,
    };
  });
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.clearAllMocks();
});
afterEach(() => {
  // React reports bad props, keys, nesting and updates outside act through console.error.
  expect(consoleError).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// --- The tests ------------------------------------------------------------------------------

describe('the public API', () => {
  it('exports the canvas, side by side and its DOM ids', () => {
    expect(Object.keys(canvas).sort()).toStrictEqual([
      'Canvas',
      'SideBySide',
      'entityDomId',
      'sameEntity',
    ]);
  });

  it('has the props of the brief', () => {
    expectTypeOf<CanvasSendResult>().toEqualTypeOf<{ ok: true } | { ok: false; message: string }>();
    expectTypeOf<CanvasProps>().toEqualTypeOf<{
      state: WorkspaceState;
      view: ViewState;
      setView: (update: (view: ViewState) => ViewState) => void;
      now: string;
      send: (journeyId: Id, commands: Command[]) => Promise<CanvasSendResult>;
      onRequestDelete: (entity: LayoutEntity) => void;
      onRequestEdit: (elementId: Id) => void;
      onError: (message: string) => void;
      expandedHistory: ExpandedCardHistory;
      // MCP contract 8.4: the preview of a suggestion.
      readOnly?: boolean;
      marks?: CanvasMarks;
      // BRANCH-CONTRACT 6.4 and 6.5: a branch's overlay, and two canvases side by side, each
      // with a region name of its own.
      marksContext?: MarksContext;
      idPrefix?: string;
      label?: string;
      // DECISION-CONTRACT 6.6: the investigation markers, and level 0's counts.
      investigations?: ReadonlySet<Id>;
      counts?: ReadonlyMap<Id, { gaps: number; waiting: number }>;
      // VISUAL-CONTRACT 5.2 and 5.3: the chosen touchpoint, and the toolbar's Add › Step.
      touchpointId?: Id | null;
      onChooseTouchpoint?: (touchpointId: Id | null) => void;
      addRequest?: number;
    }>();
    expectTypeOf<CanvasMarks>().toEqualTypeOf<{
      added: ReadonlySet<Id>;
      changed: ReadonlySet<Id>;
      hovered: ReadonlySet<Id>;
      removed?: ReadonlySet<Id>;
      moved?: ReadonlySet<Id>;
      ghosts?: ReadonlyMap<Id, Id>;
    }>();
    expectTypeOf<MarksContext>().toEqualTypeOf<'suggestion' | 'branch' | 'proposal' | 'version'>();
    expectTypeOf<canvas.JourneyCounts>().toEqualTypeOf<{ gaps: number; waiting: number }>();
    expectTypeOf<canvas.CanvasMarks>().toEqualTypeOf<CanvasMarks>();
  });
});

describe('the viewport', () => {
  it('is a labelled region outside the tab order that clips and owns touch', () => {
    const { viewport } = setup(viewAt(1));
    expect(viewport).toHaveAttribute('role', 'region');
    expect(viewport).toHaveAccessibleName('Blueprint canvas');
    expect(viewport).toHaveAttribute('tabindex', '-1');
    expect(viewport).toHaveAccessibleDescription(/Arrow keys move the selection/);
  });

  it('measures itself on mount and on every resize', () => {
    const h = setup({ ...viewAt(1), viewport: { width: 0, height: 0 } });
    expect(setViewport).toHaveBeenCalled();
    expect(h.view().viewport).toStrictEqual(VIEWPORT);

    viewportBox = { ...viewportBox, width: 640, height: 480 };
    act(() => {
      FakeResizeObserver.latest?.resize();
    });
    expect(h.view().viewport).toStrictEqual({ width: 640, height: 480 });
  });

  it('draws nothing when there is nothing to show', () => {
    const empty = emptyWorkspace();
    const { viewport } = setup(initialView(empty, { level: 0 }, VIEWPORT), { state: empty });
    expect(viewport).toBeEmptyDOMElement();
  });
});

describe('the world layer', () => {
  function transformOf(camera: { scale: number; x: number; y: number }): string {
    return `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`;
  }

  it('follows the camera, from the top left corner', () => {
    const h = setup(viewAt(1));
    const layer = h.container.querySelector<HTMLElement>('.jm-canvas__layer--current');
    expect(layer?.style.transform).toBe(transformOf(h.view().camera));
    expect(layer?.style.transformOrigin).toBe('0 0');

    act(() => {
      h.live().setView((v) => panBy(v, 40, -15));
    });
    expect(layer?.style.transform).toBe(transformOf(h.view().camera));
    expect(h.view().camera.x).toBeCloseTo(viewAt(1).camera.x + 40, 9);
  });

  it('draws the service at level 0', () => {
    const { container } = setup(viewAt(0));
    const layer = container.querySelector('.jm-canvas__layer--current');
    expect(layer?.querySelector('.jm-level--0')).not.toBeNull();
    expect(byEntity({ kind: 'journey', journeyId: FRAILTY })).toHaveAttribute('role', 'button');
    expect(byEntity({ kind: 'journey', journeyId: MEDICINES })).toBeInTheDocument();
  });

  it('draws the whole journey with its connectors at level 1', () => {
    const { container } = setup(viewAt(1));
    expect(container.querySelector('.jm-level--1')).not.toBeNull();
    const layout = levelLayout(workspace, 1, viewAt(1).focus);
    if (layout === null || layout.level === 0 || layout.level === 4)
      throw new Error('Expected a grid.');
    const expected = routeConnectors(layout.layout, Object.values(draft.links));
    expect(expected.length).toBeGreaterThan(0);
    expect(container.querySelectorAll('.jm-connector')).toHaveLength(expected.length);
    expect(container.querySelectorAll('[data-entity="element"]')).toHaveLength(27);
  });

  it('draws the focus stage at level 2', () => {
    const { container } = setup(viewAt(2));
    expect(container.querySelector('.jm-level--2')).not.toBeNull();
    expect(container.querySelectorAll('[data-entity="stage"]')).toHaveLength(1);
    expect(byEntity(stage('Access care'))).toBeInTheDocument();
  });

  it('draws the focus element expanded at level 3, with the history the shell loaded', () => {
    const { container } = setup(viewAt(3), {
      history: { entries: null, loading: true, error: null },
    });
    expect(container.querySelector('.jm-level--3')).not.toBeNull();
    const card = byEntity(urgent);
    expect(card).toHaveClass('jm-card--expanded');
    expect(card).toHaveTextContent('Loading history…');
  });
});

describe('the cross-fade', () => {
  it('fades the old level out under the new one, then ends the transition', () => {
    vi.useFakeTimers();
    const h = setup(viewAt(1, stage('Access care')));
    focusOn(byEntity(stage('Access care')));

    press('Enter');

    const view = h.view();
    expect(view.level).toBe(2);
    const transition = view.transition;
    if (transition === null) throw new Error('Expected a transition.');
    const leaving = h.container.querySelector<HTMLElement>('.jm-canvas__layer--leaving');
    if (leaving === null) throw new Error('Expected the fading layer.');
    expect(leaving).toHaveAttribute('inert');
    expect(leaving).toHaveAttribute('aria-hidden', 'true');
    expect(leaving.style.transform).toBe(
      `translate(${transition.from.camera.x}px, ${transition.from.camera.y}px) scale(${transition.from.camera.scale})`,
    );
    // The old level's ids carry the suffix, so the new level's stay unique.
    expect(leaving.querySelector('.jm-level--1')).not.toBeNull();
    expect(leaving.querySelector(`#${entityDomId(stage('Stay well'))}-out`)).not.toBeNull();
    expect(leaving.querySelector('[id]:not([id$="-out"])')).toBeNull();
    const current = h.container.querySelector('.jm-canvas__layer--current');
    expect(current).toHaveClass('jm-canvas__layer--entering-odd');
    expect(current?.querySelector('.jm-level--2')).not.toBeNull();
    expect(byEntity(stage('Access care')).closest('.jm-canvas__layer--current')).toBe(current);

    act(() => {
      vi.advanceTimersByTime(159);
    });
    expect(h.container.querySelector('.jm-canvas__layer--leaving')).not.toBeNull();
    expect(endTransition).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(endTransition).toHaveBeenCalledWith(expect.anything(), transition.id);
    expect(h.view().transition).toBeNull();
    expect(h.container.querySelector('.jm-canvas__layer--leaving')).toBeNull();
    expect(current).not.toHaveClass('jm-canvas__layer--entering-odd');
  });

  it('ends at once and animates nothing with reduced motion', () => {
    stubReducedMotion(true);
    const h = setup(viewAt(1, stage('Access care')));
    focusOn(byEntity(stage('Access care')));

    press('Enter');

    expect(h.view().level).toBe(2);
    expect(endTransition).toHaveBeenCalledTimes(1);
    expect(h.view().transition).toBeNull();
    expect(h.container.querySelector('.jm-canvas__layer--leaving')).toBeNull();
    expect(h.container.querySelector('[class*="entering"]')).toBeNull();
  });
});

describe('the wheel', () => {
  it('zooms at the pointer with Ctrl, by exp(−deltaY × 0.002), and cancels the page zoom', () => {
    const h = setup(viewAt(1));
    const before = h.view();

    const notCancelled = fireEvent.wheel(h.viewport, {
      deltaY: 100,
      ctrlKey: true,
      clientX: 300,
      clientY: 200,
    });

    expect(notCancelled).toBe(false);
    expect(zoomAt).toHaveBeenCalledWith(before, workspace, Math.exp(-100 * 0.002), {
      x: 300,
      y: 200,
    });
    expect(h.view().camera.scale).toBeCloseTo(before.camera.scale * Math.exp(-0.2), 12);
  });

  it('zooms with Cmd too, measuring the pointer from the viewport corner', () => {
    viewportBox = { ...viewportBox, left: 100, top: 50 };
    const h = setup(viewAt(1));
    const before = h.view();

    fireEvent.wheel(h.viewport, { deltaY: -50, metaKey: true, clientX: 400, clientY: 250 });

    expect(zoomAt).toHaveBeenCalledWith(before, workspace, Math.exp(50 * 0.002), {
      x: 300,
      y: 200,
    });
  });

  it('pans without a modifier, and cancels the page scroll', () => {
    const h = setup(viewAt(1));
    const before = h.view().camera;

    const notCancelled = fireEvent.wheel(h.viewport, { deltaX: 10, deltaY: 30 });

    expect(notCancelled).toBe(false);
    expect(zoomAt).not.toHaveBeenCalled();
    expect(panBy).toHaveBeenCalledWith(expect.anything(), -10, -30);
    expect(h.view().camera).toStrictEqual({ ...before, x: before.x - 10, y: before.y - 30 });
  });

  it('zooms from level 0 to level 3 over a segment, then a card', () => {
    const h = setup(viewAt(0));
    // Within a level the point stays over the same world point, so it stays over the entity.
    const zoomIn = (point: Point) => {
      const level = h.view().level;
      for (let step = 0; step < 40 && h.view().level === level; step += 1) {
        fireEvent.wheel(h.viewport, {
          deltaY: -100,
          ctrlKey: true,
          clientX: point.x,
          clientY: point.y,
        });
      }
    };
    const segment: LayoutEntity = { kind: 'segment', journeyId: FRAILTY, stageId: ACCESS_CARE };
    zoomIn(screenCentre(h.view(), segment));
    expect(h.view().level).toBe(1);
    zoomIn(screenCentre(h.view(), urgent));
    expect(h.view().level).toBe(2);
    zoomIn(screenCentre(h.view(), urgent));
    expect(h.view().level).toBe(3);
    expect(h.view().focus.elementId).toBe(urgent.kind === 'element' ? urgent.elementId : '');
  });
});

describe('clicking', () => {
  it('selects what hit testing finds under the pointer, not the DOM target', () => {
    const h = setup(viewAt(1));
    // Dispatched on the viewport itself, so only the coordinates can say which card it is.
    click(h.viewport, screenCentre(h.view(), firstCall));
    expect(h.view().selection).toStrictEqual(firstCall);
    expect(select).toHaveBeenCalledWith(expect.anything(), workspace, firstCall);
    expect(document.activeElement).toBe(byEntity(firstCall));
  });

  it('selects a cell by its padding', () => {
    const h = setup(viewAt(1));
    const rect = screenRect(h.view(), cell('Access care', 'Frontstage'));
    click(h.viewport, { x: rect.x + 2, y: rect.y + 2 });
    expect(h.view().selection).toStrictEqual(cell('Access care', 'Frontstage'));
  });

  it('selects nothing on empty space, and keeps focus in the canvas', () => {
    const h = setup(viewAt(1, firstCall));
    click(h.viewport, NOWHERE);
    expect(h.view().selection).toBeNull();
    expect(document.activeElement).toBe(h.viewport);
  });

  it('selects the journey of a segment at level 0', () => {
    const h = setup(viewAt(0));
    const medicinesStage = Object.values(workspace.journeys[MEDICINES]?.draft.stages ?? {})[0];
    if (medicinesStage === undefined) throw new Error('Expected a stage.');
    const segment: LayoutEntity = {
      kind: 'segment',
      journeyId: MEDICINES,
      stageId: medicinesStage.id,
    };
    click(h.viewport, screenCentre(h.view(), segment));
    expect(h.view().selection).toStrictEqual({ kind: 'journey', journeyId: MEDICINES });
    expect(document.activeElement).toBe(byEntity({ kind: 'journey', journeyId: MEDICINES }));
  });

  it('moves focus in from outside, because the change came from a click in the canvas', () => {
    const outside = document.createElement('button');
    document.body.append(outside);
    const h = setup(viewAt(1));
    focusOn(outside);

    click(h.viewport, screenCentre(h.view(), urgent));

    expect(document.activeElement).toBe(byEntity(urgent));
    outside.remove();
  });

  it('pans when a press on empty canvas moves, and then selects nothing', () => {
    const h = setup(viewAt(1, firstCall));
    const before = h.view().camera;
    pointer('pointerDown', h.viewport, NOWHERE);
    pointer('pointerMove', h.viewport, { x: NOWHERE.x + 2, y: NOWHERE.y + 1 });
    expect(h.view().camera).toStrictEqual(before);
    pointer('pointerMove', h.viewport, { x: NOWHERE.x + 10, y: NOWHERE.y + 5 });
    expect(h.view().camera).toStrictEqual({ ...before, x: before.x + 10, y: before.y + 5 });
    pointer('pointerMove', h.viewport, { x: NOWHERE.x + 30, y: NOWHERE.y + 5 });
    pointer('pointerUp', h.viewport, { x: NOWHERE.x + 30, y: NOWHERE.y + 5 });
    expect(h.view().camera).toStrictEqual({ ...before, x: before.x + 30, y: before.y + 5 });
    expect(h.view().selection).toStrictEqual(firstCall);
  });

  it('pinches with two fingers: zooms around their midpoint by the ratio of their spread', () => {
    const h = setup(viewAt(1));
    const touch = { pointerType: 'touch' };
    pointer('pointerDown', h.viewport, { x: 400, y: 400 }, { ...touch, pointerId: 1 });
    pointer('pointerDown', h.viewport, { x: 500, y: 400 }, { ...touch, pointerId: 2 });
    pointer('pointerMove', h.viewport, { x: 600, y: 400 }, { ...touch, pointerId: 2 });

    expect(zoomAt).toHaveBeenCalledWith(expect.anything(), workspace, 2, { x: 500, y: 400 });
    expect(h.view().camera.scale).toBeCloseTo(viewAt(1).camera.scale * 2, 9);

    pointer('pointerUp', h.viewport, { x: 600, y: 400 }, { ...touch, pointerId: 2 });
    pointer('pointerUp', h.viewport, { x: 400, y: 400 }, { ...touch, pointerId: 1 });
    // No click: the pinch selected nothing.
    expect(h.view().selection).toBeNull();
  });
});

describe('double-clicking', () => {
  it('zooms one level deeper at the pointer, just past the top scale', () => {
    const h = setup(viewAt(1));
    const point = screenCentre(h.view(), firstCall);

    const notCancelled = doubleClick(h.viewport, point);

    expect(notCancelled).toBe(true);
    const scale = viewAt(1).camera.scale;
    expect(zoomAt).toHaveBeenCalledWith(
      expect.objectContaining({ level: 1 }),
      workspace,
      (2 / scale) * 1.0001,
      point,
    );
    expect(h.view().level).toBe(2);
    expect(h.view().focus.stageId).toBe(ACCESS_CARE);
  });

  it('edits the expanded card at level 3', () => {
    const h = setup(viewAt(3));
    doubleClick(h.viewport, screenCentre(h.view(), urgent));
    expect(h.spies.onRequestEdit).toHaveBeenCalledWith(
      urgent.kind === 'element' ? urgent.elementId : '',
    );
    expect(zoomAt).not.toHaveBeenCalled();
    expect(h.view().level).toBe(3);
  });

  it('only clamps elsewhere at level 3', () => {
    const h = setup(viewAt(3));
    doubleClick(h.viewport, NOWHERE);
    expect(h.spies.onRequestEdit).not.toHaveBeenCalled();
    expect(zoomAt).toHaveBeenCalled();
    expect(h.view().level).toBe(3);
  });

  it('does nothing after a press that panned', () => {
    const h = setup(viewAt(1));
    pointer('pointerDown', h.viewport, NOWHERE);
    pointer('pointerMove', h.viewport, { x: 40, y: 40 });
    pointer('pointerUp', h.viewport, { x: 40, y: 40 });
    fireEvent.doubleClick(h.viewport, { clientX: 40, clientY: 40 });
    expect(zoomAt).not.toHaveBeenCalled();
  });
});

describe('arrow keys', () => {
  it('move between journeys at level 0, with focus', () => {
    const h = setup(viewAt(0, { kind: 'journey', journeyId: FRAILTY }));
    focusOn(byEntity({ kind: 'journey', journeyId: FRAILTY }));

    expect(press('ArrowDown')).toBe(false);
    expect(h.view().selection).toStrictEqual({ kind: 'journey', journeyId: MEDICINES });
    expect(document.activeElement).toBe(byEntity({ kind: 'journey', journeyId: MEDICINES }));

    // Left and right are no change, but still the canvas's keys.
    expect(press('ArrowLeft')).toBe(false);
    expect(h.view().selection).toStrictEqual({ kind: 'journey', journeyId: MEDICINES });
  });

  it('move the selection through the grid at level 1, with focus', () => {
    const h = setup(viewAt(1, firstCall));
    focusOn(byEntity(firstCall));

    expect(press('ArrowDown')).toBe(false);
    expect(h.view().selection).toStrictEqual(urgent);
    expect(document.activeElement).toBe(byEntity(urgent));

    press('ArrowUp');
    press('ArrowUp');
    expect(h.view().selection).toStrictEqual(element('Ask for help'));
    press('ArrowUp');
    expect(h.view().selection).toStrictEqual(stage('Access care'));
    expect(document.activeElement).toBe(byEntity(stage('Access care')));
  });

  it('select the first stage header from the viewport with nothing selected', () => {
    const h = setup(viewAt(1));
    focusOn(h.viewport);
    press('ArrowRight');
    expect(h.view().selection).toStrictEqual(stage('Stay well'));
    expect(document.activeElement).toBe(byEntity(stage('Stay well')));
  });

  it('change the focus stage at level 2', () => {
    const h = setup(viewAt(2, firstCall));
    focusOn(byEntity(firstCall));

    press('ArrowRight');

    expect(h.view().level).toBe(2);
    expect(h.view().focus.stageId).toBe(stageId('Cared for'));
    expect(h.view().selection).toStrictEqual(element('Check medicines at home'));
    expect(document.activeElement).toBe(byEntity(element('Check medicines at home')));
  });

  it('change the expanded element at level 3', () => {
    const h = setup(viewAt(3));
    focusOn(byEntity(urgent));

    press('ArrowDown');

    expect(h.view().level).toBe(3);
    expect(h.view().focus.elementId).toBe(transport.kind === 'element' ? transport.elementId : '');
    expect(byEntity(transport)).toHaveClass('jm-card--expanded');
    expect(document.activeElement).toBe(byEntity(transport));
  });

  it('pan the least that brings an off-screen selection back with a 24px margin', () => {
    const view: ViewState = {
      ...viewAt(1, element('Tell the team what matters')),
      camera: { scale: 1, x: 0, y: 0 },
    };
    const h = setup(view);
    focusOn(byEntity(element('Tell the team what matters')));
    const target = element('Say when things get harder');
    expect(screenRect(view, target).x + screenRect(view, target).width).toBeGreaterThan(976);

    press('ArrowRight');

    expect(h.view().selection).toStrictEqual(target);
    const after = screenRect(h.view(), target);
    expect(after.x + after.width).toBeCloseTo(VIEWPORT.width - 24, 9);
    expect(h.view().camera.y).toBe(0);
  });

  it('are left alone with Ctrl, and inside the expanded card body', () => {
    const h = setup(viewAt(3));
    focusOn(byEntity(urgent));
    expect(press('ArrowDown', { ctrlKey: true })).toBe(true);

    const body = byEntity(urgent).querySelector<HTMLElement>('.jm-card__body');
    if (body === null) throw new Error('Expected the card body.');
    focusOn(body);
    expect(press('ArrowDown')).toBe(true);
    expect(h.view().selection).toStrictEqual(urgent);
  });
});

describe('Alt + arrow keys', () => {
  it('send the move of the selected element', async () => {
    const h = setup(viewAt(1, firstCall));
    focusOn(byEntity(firstCall));

    expect(press('ArrowDown', { altKey: true })).toBe(false);

    const id = firstCall.kind === 'element' ? firstCall.elementId : '';
    expect(h.spies.send).toHaveBeenCalledWith(FRAILTY, [moveElementBy(draft, id, 'down')]);
    await flush();
    const moved = h.live().state.journeys[FRAILTY]?.draft.elements[id];
    expect(moved?.laneId).toBe(laneId('Backstage'));
    expect(h.view().selection).toStrictEqual(firstCall);
    expect(document.activeElement).toBe(byEntity(firstCall));
    expect(h.spies.onError).not.toHaveBeenCalled();
  });

  it('pass a rejection to onError', async () => {
    const h = setup(viewAt(1, firstCall), {
      sendImpl: () => Promise.resolve({ ok: false, message: 'That lane is for agents only.' }),
    });
    focusOn(byEntity(firstCall));

    press('ArrowRight', { altKey: true });
    await flush();

    expect(h.spies.onError).toHaveBeenCalledWith('That lane is for agents only.');
  });

  it('send nothing at the edge or without an element, but still keep the key', () => {
    const h = setup(viewAt(1, element('Ask for help')));
    focusOn(byEntity(element('Ask for help')));
    // The first lane: nowhere to go up.
    expect(press('ArrowUp', { altKey: true })).toBe(false);
    act(() => {
      h.live().setView((v) => ({ ...v, selection: stage('Access care') }));
    });
    expect(press('ArrowDown', { altKey: true })).toBe(false);
    expect(h.spies.send).not.toHaveBeenCalled();
  });
});

describe('Enter and Esc', () => {
  it('Enter zooms into the selection at levels 0 to 2', () => {
    const h = setup(viewAt(0, { kind: 'journey', journeyId: FRAILTY }));
    focusOn(byEntity({ kind: 'journey', journeyId: FRAILTY }));

    expect(press('Enter')).toBe(false);
    expect(zoomInto).toHaveBeenCalled();
    expect(h.view().level).toBe(1);

    act(() => {
      h.live().setView((v) => ({ ...v, selection: firstCall }));
    });
    press('Enter');
    // A card goes straight to level 3.
    expect(h.view().level).toBe(3);
    expect(document.activeElement).toBe(byEntity(firstCall));
  });

  it('Enter edits at level 3 with the expanded element selected', () => {
    const h = setup(viewAt(3));
    focusOn(byEntity(urgent));
    expect(press('Enter')).toBe(false);
    expect(h.spies.onRequestEdit).toHaveBeenCalledWith(
      urgent.kind === 'element' ? urgent.elementId : '',
    );
    expect(zoomInto).not.toHaveBeenCalled();
  });

  it('Esc zooms out one level, keeping focus on the selection', () => {
    const h = setup(viewAt(3));
    focusOn(byEntity(urgent));

    expect(press('Escape')).toBe(false);
    expect(zoomOut).toHaveBeenCalled();
    expect(h.view().level).toBe(2);
    expect(h.view().selection).toStrictEqual(urgent);
    expect(document.activeElement).toBe(byEntity(urgent));

    press('Escape');
    expect(h.view().level).toBe(1);
    press('Escape');
    expect(h.view().level).toBe(0);
    expect(document.activeElement).toBe(byEntity({ kind: 'journey', journeyId: FRAILTY }));
    expect(press('Escape')).toBe(false);
    expect(h.view().level).toBe(0);
  });
});

describe('+ and -', () => {
  it('zoom by 1.25 around the selection when it is on screen', () => {
    const h = setup(viewAt(1, firstCall));
    focusOn(byEntity(firstCall));
    const before = h.view();

    expect(press('+')).toBe(false);
    expect(zoomAt).toHaveBeenCalledWith(before, workspace, 1.25, screenCentre(before, firstCall));

    const next = h.view();
    press('=');
    expect(zoomAt).toHaveBeenLastCalledWith(next, workspace, 1.25, screenCentre(next, firstCall));
  });

  it('zoom by 0.8 around the viewport centre with nothing selected', () => {
    const h = setup(viewAt(1));
    focusOn(h.viewport);
    const before = h.view();

    expect(press('-')).toBe(false);
    expect(zoomAt).toHaveBeenCalledWith(before, workspace, 0.8, { x: 500, y: 400 });
  });
});

describe('Delete and Backspace', () => {
  it.each([
    ['an element', firstCall],
    ['a stage', stage('Access care')],
    ['a lane', lane('Support')],
  ])('ask the shell to delete %s', (_, entity) => {
    const h = setup(viewAt(1, entity));
    focusOn(byEntity(entity));
    expect(press('Delete')).toBe(false);
    expect(h.spies.onRequestDelete).toHaveBeenCalledWith(entity);
    expect(press('Backspace')).toBe(false);
    expect(h.spies.onRequestDelete).toHaveBeenCalledTimes(2);
  });

  it('do nothing for a cell or a journey', () => {
    const h = setup(viewAt(1, cell('Access care', 'Frontstage')));
    focusOn(byEntity(cell('Access care', 'Frontstage')));
    press('Delete');
    expect(h.spies.onRequestDelete).not.toHaveBeenCalled();
  });
});

describe('keys that are not the canvas’s', () => {
  it('leaves Ctrl + Z and Ctrl + Y to the shell', () => {
    const h = setup(viewAt(1, firstCall));
    focusOn(byEntity(firstCall));
    h.spies.setView.mockClear();
    expect(press('z', { ctrlKey: true })).toBe(true);
    expect(press('y', { ctrlKey: true })).toBe(true);
    expect(press('Z', { metaKey: true, shiftKey: true })).toBe(true);
    expect(h.spies.setView).not.toHaveBeenCalled();
    expect(h.spies.send).not.toHaveBeenCalled();
    expect(h.view().selection).toStrictEqual(firstCall);
  });
});

describe('adding with N', () => {
  function openInput(selection: LayoutEntity = firstCall, level: 1 | 2 = 1) {
    const h = setup(viewAt(level, selection));
    focusOn(byEntity(selection));
    expect(press('n')).toBe(false);
    return { ...h, input: screen.getByLabelText('New element title') };
  }

  it('opens a labelled, focused input at the insertion point', () => {
    const h = openInput();
    expect(h.input).toHaveFocus();
    const layout = levelLayout(workspace, 1, h.view().focus);
    if (layout === null || layout.level === 0 || layout.level === 4)
      throw new Error('Expected a grid.');
    const line = dropIndicator(
      layout.layout,
      { stageId: ACCESS_CARE, laneId: laneId('Frontstage'), slot: 1 },
      '',
    );
    const box = h.input.closest<HTMLElement>('.jm-canvas-add');
    expect(box?.closest('.jm-canvas__layer--current')).not.toBeNull();
    expect(box?.style.left).toBe(`${line?.x}px`);
    expect(box?.style.top).toBe(`${line?.y}px`);
    expect(box?.style.width).toBe(`${line?.width}px`);
    // The insertion line shows too.
    expect(h.container.querySelector('.jm-drop-indicator')).not.toBeNull();
  });

  it('keeps the input open with a message for a blank title', async () => {
    const user = userEvent.setup();
    const h = openInput();
    await user.type(h.input, '   {Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent('Give the element a title.');
    expect(h.input).toBeInTheDocument();
    expect(h.input).toHaveAttribute('aria-invalid', 'true');
    expect(h.input).toHaveAccessibleDescription('Give the element a title.');
    expect(h.spies.send).not.toHaveBeenCalled();
  });

  it('sends the new element on Enter, then selects and focuses it', async () => {
    const user = userEvent.setup();
    const h = openInput();
    await user.type(h.input, ' Call back the next day {Enter}');
    await flush();

    expect(h.spies.send).toHaveBeenCalledTimes(1);
    const [journeyId, commands] = h.spies.send.mock.calls[0] ?? [];
    expect(journeyId).toBe(FRAILTY);
    const command = commands?.[0];
    if (command?.type !== 'addElement') throw new Error('Expected an addElement command.');
    expect(command.element).toMatchObject({
      stageId: ACCESS_CARE,
      laneId: laneId('Frontstage'),
      slot: 1,
      type: 'action',
      title: 'Call back the next day',
      freshness: { verifiedBy: LOCAL_USER },
    });
    expect(isId(command.element.id)).toBe(true);
    expect(Number.isNaN(Date.parse(command.element.freshness.verifiedAt))).toBe(false);

    expect(screen.queryByLabelText('New element title')).toBeNull();
    const added: LayoutEntity = { kind: 'element', elementId: command.element.id };
    expect(h.view().selection).toStrictEqual(added);
    expect(document.activeElement).toBe(byEntity(added));
  });

  it('adds at the end of a selected cell', async () => {
    const user = userEvent.setup();
    const h = openInput(emptyCell);
    await user.type(h.input, 'Join a walking group{Enter}');
    const command = h.spies.send.mock.calls[0]?.[1][0];
    expect(command).toMatchObject({
      type: 'addElement',
      element: { stageId: stageId('Stay well'), laneId: laneId('Support'), slot: 0 },
    });
    await flush();
  });

  it('shows a rejection next to the input and keeps it open', async () => {
    const user = userEvent.setup();
    const h = setup(viewAt(2, firstCall), {
      sendImpl: () => Promise.resolve({ ok: false, message: 'The server said no.' }),
    });
    focusOn(byEntity(firstCall));
    press('n');
    const input = screen.getByLabelText('New element title');
    await user.type(input, 'Ring back{Enter}');
    await flush();

    expect(screen.getByRole('alert')).toHaveTextContent('The server said no.');
    expect(input).toHaveValue('Ring back');
    expect(input).toHaveFocus();
    expect(h.spies.onError).not.toHaveBeenCalled();
  });

  it('closes on Esc with nothing sent, and focus back on the selection', async () => {
    const user = userEvent.setup();
    const h = openInput();
    await user.type(h.input, 'Never mind{Escape}');
    expect(screen.queryByLabelText('New element title')).toBeNull();
    expect(h.spies.send).not.toHaveBeenCalled();
    expect(h.view().level).toBe(1);
    expect(document.activeElement).toBe(byEntity(firstCall));
  });

  it('closes when focus leaves it', () => {
    const outside = document.createElement('button');
    document.body.append(outside);
    const h = openInput();
    focusOn(outside);
    expect(screen.queryByLabelText('New element title')).toBeNull();
    expect(h.spies.send).not.toHaveBeenCalled();
    outside.remove();
  });

  it('keeps the canvas’s keys out of the input', async () => {
    const user = userEvent.setup();
    const h = openInput();
    await user.type(h.input, 'a-b+c{ArrowLeft}');
    expect(h.input).toHaveValue('a-b+c');
    expect(zoomAt).not.toHaveBeenCalled();
    expect(h.view().selection).toStrictEqual(firstCall);
  });

  it('is not there at levels 0 and 3, or without an insertion point', () => {
    const h = setup(viewAt(3));
    focusOn(byEntity(urgent));
    expect(press('n')).toBe(true);
    expect(screen.queryByLabelText('New element title')).toBeNull();

    act(() => {
      h.live().setView((v) => ({ ...v, level: 1, selection: stage('Access care') }));
    });
    focusOn(byEntity(stage('Access care')));
    press('n');
    expect(screen.queryByLabelText('New element title')).toBeNull();
  });
});

describe('focus', () => {
  it('stays outside when the selection changes from outside', () => {
    const outside = document.createElement('button');
    document.body.append(outside);
    const h = setup(viewAt(1, firstCall));
    focusOn(outside);

    act(() => {
      h.live().setView((v) => select(v, workspace, urgent));
    });

    expect(h.view().selection).toStrictEqual(urgent);
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });

  it('follows a selection changed from outside while the canvas has it', () => {
    const h = setup(viewAt(1, firstCall));
    focusOn(byEntity(firstCall));

    act(() => {
      h.live().setView((v) => select(v, workspace, urgent));
    });

    expect(document.activeElement).toBe(byEntity(urgent));
  });

  it('lands on what the selection becomes when a live update removes the focused card', () => {
    const h = setup(viewAt(1, firstCall));
    focusOn(byEntity(firstCall));
    const id = firstCall.kind === 'element' ? firstCall.elementId : '';
    const result = applyToWorkspace(
      workspace,
      FRAILTY,
      [{ type: 'removeElement', elementId: id }],
      LOCAL_USER,
    );
    if (!result.ok) throw new Error(result.error.message);

    act(() => {
      h.live().setState(result.state);
    });

    expect(h.view().selection).toStrictEqual(cell('Access care', 'Frontstage'));
    expect(document.activeElement).toBe(byEntity(cell('Access care', 'Frontstage')));
  });

  it('puts exactly one item of the level in the tab order', () => {
    const h = setup(viewAt(1, urgent));
    const stops = h.container.querySelectorAll('.jm-canvas__layer--current [tabindex="0"]');
    expect([...stops]).toStrictEqual([byEntity(urgent)]);
  });
});

describe('dragging a card', () => {
  const id = firstCall.kind === 'element' ? firstCall.elementId : '';

  function startDrag(view: ViewState = viewAt(1)) {
    const h = setup(view);
    const from = screenCentre(view, firstCall);
    pointer('pointerDown', h.viewport, from);
    return { ...h, from };
  }

  it('is still a click before 4px of movement', () => {
    const h = startDrag();
    pointer('pointerMove', h.viewport, { x: h.from.x + 3, y: h.from.y });
    expect(h.container.querySelector('.jm-canvas__ghost')).toBeNull();
    pointer('pointerUp', h.viewport, { x: h.from.x + 3, y: h.from.y });
    expect(h.view().selection).toStrictEqual(firstCall);
    expect(h.spies.send).not.toHaveBeenCalled();
  });

  it('shows a ghost and the drop line, and sends the move to the cell it lands in', async () => {
    const h = startDrag();
    const to = screenCentre(h.view(), emptyCell);
    pointer('pointerMove', h.viewport, { x: h.from.x + 6, y: h.from.y });
    pointer('pointerMove', h.viewport, to);

    const ghost = h.container.querySelector<HTMLElement>('.jm-canvas__ghost');
    expect(ghost).toHaveAttribute('aria-hidden', 'true');
    expect(ghost).toHaveTextContent('Take the first call');
    expect(byEntity(firstCall)).toHaveClass('jm-card--dragging');
    const line = h.container.querySelector<HTMLElement>(
      '.jm-canvas__layer--current .jm-drop-indicator',
    );
    const layout = levelLayout(workspace, 1, h.view().focus);
    if (layout === null || layout.level === 0 || layout.level === 4)
      throw new Error('Expected a grid.');
    const expectedLine = dropIndicator(
      layout.layout,
      { stageId: stageId('Stay well'), laneId: laneId('Support'), slot: 0 },
      id,
    );
    expect(line?.style.left).toBe(`${expectedLine?.x}px`);
    expect(line?.style.width).toBe(`${expectedLine?.width}px`);

    pointer('pointerUp', h.viewport, to);

    const target = { stageId: stageId('Stay well'), laneId: laneId('Support'), slot: 0 };
    expect(h.spies.send).toHaveBeenCalledWith(FRAILTY, [moveElementTo(draft, id, target)]);
    expect(h.container.querySelector('.jm-canvas__ghost')).toBeNull();
    await flush();
    expect(h.live().state.journeys[FRAILTY]?.draft.elements[id]?.stageId).toBe(
      stageId('Stay well'),
    );
    expect(h.spies.onError).not.toHaveBeenCalled();
  });

  it('sends nothing when dropped outside every cell', () => {
    const h = startDrag();
    pointer('pointerMove', h.viewport, screenCentre(h.view(), emptyCell));
    pointer('pointerMove', h.viewport, NOWHERE);
    expect(h.container.querySelector('.jm-canvas__ghost')).not.toBeNull();
    expect(h.container.querySelector('.jm-drop-indicator')).toBeNull();
    pointer('pointerUp', h.viewport, NOWHERE);
    expect(h.spies.send).not.toHaveBeenCalled();
    expect(h.container.querySelector('.jm-canvas__ghost')).toBeNull();
  });

  it('sends nothing when dropped back where it was', () => {
    const h = startDrag();
    pointer('pointerMove', h.viewport, { x: h.from.x + 10, y: h.from.y });
    pointer('pointerUp', h.viewport, { x: h.from.x + 10, y: h.from.y });
    expect(h.spies.send).not.toHaveBeenCalled();
  });

  it('is cancelled by Esc, which then does nothing else', () => {
    const h = startDrag();
    const to = screenCentre(h.view(), emptyCell);
    pointer('pointerMove', h.viewport, to);
    expect(h.container.querySelector('.jm-canvas__ghost')).not.toBeNull();

    expect(fireEvent.keyDown(h.viewport, { key: 'Escape' })).toBe(false);

    expect(h.container.querySelector('.jm-canvas__ghost')).toBeNull();
    pointer('pointerUp', h.viewport, to);
    expect(h.spies.send).not.toHaveBeenCalled();
    expect(h.view().level).toBe(1);
    expect(zoomOut).not.toHaveBeenCalled();
  });

  it('is cancelled when the card goes away in a live update', () => {
    const h = startDrag();
    const to = screenCentre(h.view(), emptyCell);
    pointer('pointerMove', h.viewport, to);
    const result = applyToWorkspace(
      workspace,
      FRAILTY,
      [{ type: 'removeElement', elementId: id }],
      LOCAL_USER,
    );
    if (!result.ok) throw new Error(result.error.message);

    act(() => {
      h.live().setState(result.state);
    });

    expect(h.container.querySelector('.jm-canvas__ghost')).toBeNull();
    pointer('pointerMove', h.viewport, { x: to.x + 5, y: to.y });
    pointer('pointerUp', h.viewport, to);
    expect(h.spies.send).not.toHaveBeenCalled();
  });

  it('passes a rejected drop to onError', async () => {
    const h = setup(viewAt(1), {
      sendImpl: () => Promise.resolve({ ok: false, message: 'Not there.' }),
    });
    const from = screenCentre(h.view(), firstCall);
    const to = screenCentre(h.view(), emptyCell);
    pointer('pointerDown', h.viewport, from);
    pointer('pointerMove', h.viewport, to);
    pointer('pointerUp', h.viewport, to);
    await flush();
    expect(h.spies.onError).toHaveBeenCalledWith('Not there.');
  });

  it('works at level 2, between the lanes of the stage', async () => {
    const h = startDrag(viewAt(2));
    const rect = screenRect(h.view(), transport);
    // Below the middle of the Support cell's only card: slot 1.
    const to = { x: rect.x + rect.width / 2, y: rect.y + rect.height - 2 };
    pointer('pointerMove', h.viewport, to);
    pointer('pointerUp', h.viewport, to);
    const target = { stageId: ACCESS_CARE, laneId: laneId('Support'), slot: 1 };
    expect(h.spies.send).toHaveBeenCalledWith(FRAILTY, [moveElementTo(draft, id, target)]);
    await flush();
  });

  it('is not a drag at level 3, where a moving press pans', () => {
    const view = viewAt(3);
    const h = setup(view);
    const from = screenCentre(view, firstCall);
    pointer('pointerDown', h.viewport, from);
    pointer('pointerMove', h.viewport, { x: from.x + 20, y: from.y });
    expect(h.container.querySelector('.jm-canvas__ghost')).toBeNull();
    expect(h.view().camera.x).toBeCloseTo(view.camera.x + 20, 9);
    pointer('pointerUp', h.viewport, { x: from.x + 20, y: from.y });
    expect(h.spies.send).not.toHaveBeenCalled();
  });
});

// --- A suggestion's preview (MCP contract 8.4) ------------------------------------------------

/** Whether the canvas asked for any change: a send, a delete or an edit. */
function expectNothingAsked(spies: Spies): void {
  expect(spies.send).not.toHaveBeenCalled();
  expect(spies.onRequestDelete).not.toHaveBeenCalled();
  expect(spies.onRequestEdit).not.toHaveBeenCalled();
}

const READ_ONLY: Preview = { readOnly: true };

describe('read-only', () => {
  it('says so on the root, on the grid and in the description, and only when read-only', () => {
    const h = setup(viewAt(1), { preview: READ_ONLY });
    expect(h.viewport).toHaveAttribute('data-readonly', 'true');
    // A region can't carry aria-readonly (axe: aria-allowed-attr); the grid can.
    expect(h.viewport).not.toHaveAttribute('aria-readonly');
    expect(screen.getByRole('grid')).toHaveAttribute('aria-readonly', 'true');
    expect(h.viewport).toHaveAccessibleDescription(/^Arrow keys move the selection\./);
    expect(h.viewport).toHaveAccessibleDescription(/The canvas is read-only/);
    expect(h.viewport).not.toHaveAccessibleDescription(/N adds an element/);

    h.setPreview({});
    expect(h.viewport).not.toHaveAttribute('data-readonly');
    expect(screen.getByRole('grid')).not.toHaveAttribute('aria-readonly');
    expect(h.viewport).toHaveAccessibleDescription(/N adds an element and Delete deletes/);
  });

  it('keeps N, Delete, Backspace and Alt + arrows as its keys, and does nothing with them', async () => {
    const h = setup(viewAt(1, firstCall), { preview: READ_ONLY });
    focusOn(byEntity(firstCall));

    expect(press('n')).toBe(false);
    expect(press('N', { shiftKey: true })).toBe(false);
    expect(screen.queryByLabelText('New element title')).toBeNull();
    expect(press('Delete')).toBe(false);
    expect(press('Backspace')).toBe(false);
    for (const key of ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight']) {
      expect(press(key, { altKey: true })).toBe(false);
    }
    await flush();

    expectNothingAsked(h.spies);
    expect(h.live().state).toBe(workspace);
    expect(h.view().selection).toStrictEqual(firstCall);
    expect(document.activeElement).toBe(byEntity(firstCall));
  });

  it.each([
    ['a stage', stage('Access care')],
    ['a lane', lane('Support')],
  ])('asks nothing on Delete with %s selected', (_, entity) => {
    const h = setup(viewAt(1, entity), { preview: READ_ONLY });
    focusOn(byEntity(entity));
    expect(press('Delete')).toBe(false);
    expect(press('Backspace')).toBe(false);
    expectNothingAsked(h.spies);
  });

  it('opens no input with N at level 2 either', () => {
    const h = setup(viewAt(2, firstCall), { preview: READ_ONLY });
    focusOn(byEntity(firstCall));
    expect(press('n')).toBe(false);
    expect(screen.queryByLabelText('New element title')).toBeNull();
    expectNothingAsked(h.spies);
  });

  it.each([1, 2] as const)(
    'pans instead of dragging a card at level %i, and a click on it still selects',
    async (level) => {
      const view = viewAt(level);
      const h = setup(view, { preview: READ_ONLY });
      const from = screenCentre(view, firstCall);
      // Over another cell, where a drag would have landed.
      const to = screenCentre(view, element('Book transport to the clinic'));

      pointer('pointerDown', h.viewport, from);
      pointer('pointerMove', h.viewport, { x: from.x + 20, y: from.y });
      expect(h.container.querySelector('.jm-canvas__ghost')).toBeNull();
      expect(h.container.querySelector('.jm-card--dragging')).toBeNull();
      expect(h.container.querySelector('.jm-drop-indicator')).toBeNull();
      expect(h.view().camera.x).toBeCloseTo(view.camera.x + 20, 9);
      pointer('pointerMove', h.viewport, to);
      pointer('pointerUp', h.viewport, to);
      await flush();

      expectNothingAsked(h.spies);
      expect(h.live().state).toBe(workspace);
      // The pan selected nothing; a click without moving selects as ever.
      expect(h.view().selection).toBeNull();
      click(h.viewport, screenCentre(h.view(), firstCall));
      expect(h.view().selection).toStrictEqual(firstCall);
    },
  );

  it('does not edit on Enter at level 3, where Enter zooms as anywhere else', () => {
    const h = setup(viewAt(3), { preview: READ_ONLY });
    focusOn(byEntity(urgent));
    const before = h.view();

    expect(press('Enter')).toBe(false);

    expectNothingAsked(h.spies);
    expect(zoomInto).toHaveBeenCalled();
    // zoomInto changes nothing at level 3.
    expect(h.view()).toBe(before);
  });

  it('does not edit on a double-click on the expanded card, which zooms instead', () => {
    const h = setup(viewAt(3), { preview: READ_ONLY });
    doubleClick(h.viewport, screenCentre(h.view(), urgent));
    expectNothingAsked(h.spies);
    expect(zoomAt).toHaveBeenCalled();
    expect(h.view().level).toBe(3);
  });

  it('still selects, moves with the arrows, zooms, pans and goes out with Esc', () => {
    const h = setup(viewAt(1), { preview: READ_ONLY });

    click(h.viewport, screenCentre(h.view(), firstCall));
    expect(h.view().selection).toStrictEqual(firstCall);
    expect(document.activeElement).toBe(byEntity(firstCall));
    expect(press('ArrowDown')).toBe(false);
    expect(h.view().selection).toStrictEqual(urgent);
    expect(document.activeElement).toBe(byEntity(urgent));

    const before = h.view();
    expect(press('+')).toBe(false);
    expect(zoomAt).toHaveBeenLastCalledWith(before, workspace, 1.25, screenCentre(before, urgent));
    expect(press('-')).toBe(false);
    expect(zoomAt).toHaveBeenLastCalledWith(expect.anything(), workspace, 0.8, expect.anything());

    const camera = h.view().camera;
    fireEvent.wheel(h.viewport, { deltaX: 10, deltaY: 30 });
    expect(h.view().camera).toStrictEqual({ ...camera, x: camera.x - 10, y: camera.y - 30 });

    // Enter zooms into the card; Esc comes back out, and out again to the service.
    expect(press('Enter')).toBe(false);
    expect(h.view().level).toBe(3);
    expect(press('Escape')).toBe(false);
    expect(h.view().level).toBe(2);
    press('Escape');
    press('Escape');
    expect(h.view().level).toBe(0);
    expectNothingAsked(h.spies);
  });

  it('still zooms one level deeper on a double-click', () => {
    const h = setup(viewAt(1), { preview: READ_ONLY });
    doubleClick(h.viewport, screenCentre(h.view(), firstCall));
    expect(h.view().level).toBe(2);
    expect(h.view().focus.stageId).toBe(ACCESS_CARE);
    expectNothingAsked(h.spies);
  });

  it('closes a new-element input when it turns on, and the input stays closed after', async () => {
    const user = userEvent.setup();
    const h = setup(viewAt(1, firstCall));
    focusOn(byEntity(firstCall));
    press('n');
    const input = screen.getByLabelText('New element title');
    await user.type(input, 'Half typed');

    h.setPreview(READ_ONLY);
    expect(screen.queryByLabelText('New element title')).toBeNull();
    expect(h.container.querySelector('.jm-drop-indicator')).toBeNull();

    h.setPreview({});
    expect(screen.queryByLabelText('New element title')).toBeNull();
    expectNothingAsked(h.spies);
  });

  it('ends a drag when it turns on, and the drop then sends nothing', async () => {
    const h = setup(viewAt(1));
    const from = screenCentre(h.view(), firstCall);
    const to = screenCentre(h.view(), emptyCell);
    pointer('pointerDown', h.viewport, from);
    pointer('pointerMove', h.viewport, to);
    expect(h.container.querySelector('.jm-canvas__ghost')).not.toBeNull();

    h.setPreview(READ_ONLY);
    expect(h.container.querySelector('.jm-canvas__ghost')).toBeNull();
    pointer('pointerMove', h.viewport, { x: to.x + 5, y: to.y });
    pointer('pointerUp', h.viewport, to);
    await flush();

    h.setPreview({});
    expect(h.container.querySelector('.jm-canvas__ghost')).toBeNull();
    expectNothingAsked(h.spies);
  });
});

describe('marks', () => {
  const FIRST_CALL = firstCall.kind === 'element' ? firstCall.elementId : '';
  const URGENT = urgent.kind === 'element' ? urgent.elementId : '';
  const inStage = Object.values(draft.links).find(
    (link) =>
      draft.elements[link.from]?.stageId === ACCESS_CARE &&
      draft.elements[link.to]?.stageId === ACCESS_CARE,
  );
  if (inStage === undefined) throw new Error('Expected a link inside Access care.');
  const marks: CanvasMarks = {
    added: new Set([FRAILTY, FIRST_CALL, ACCESS_CARE, laneId('Support'), inStage.id]),
    changed: new Set([MEDICINES, URGENT, laneId('Frontstage')]),
    hovered: new Set([URGENT]),
  };

  /** The journey's row at level 0: the list item that holds its button. */
  function rowOf(journeyId: Id, suffix = ''): HTMLElement | null {
    return byEntity({ kind: 'journey', journeyId }, suffix).parentElement;
  }

  it('marks the journey rows at level 0', () => {
    setup(viewAt(0), { preview: { readOnly: true, marks } });
    expect(rowOf(FRAILTY)).toHaveAttribute('data-mark', 'added');
    expect(rowOf(MEDICINES)).toHaveAttribute('data-mark', 'changed');
    expect(byEntity({ kind: 'journey', journeyId: FRAILTY })).toHaveAccessibleName(/, suggested$/);
  });

  it.each([1, 2, 3] as const)('marks cards, headers and connectors at level %i', (level) => {
    const { container } = setup(viewAt(level), { preview: { readOnly: true, marks } });
    expect(byEntity(firstCall)).toHaveAttribute('data-mark', 'added');
    expect(byEntity(urgent)).toHaveAttribute('data-mark', 'changed');
    expect(byEntity(urgent)).toHaveAttribute('data-hovered', 'true');
    expect(byEntity(stage('Access care'))).toHaveAttribute('data-mark', 'added');
    expect(byEntity(stage('Access care'))).toHaveAccessibleName('Access care, suggested');
    expect(byEntity(lane('Support'))).toHaveAttribute('data-mark', 'added');
    expect(byEntity(lane('Frontstage'))).toHaveAttribute('data-mark', 'changed');
    expect(container.querySelectorAll('path.jm-connector[data-mark="added"]')).toHaveLength(1);
  });

  it('marks the fading layer of a cross-fade too', () => {
    vi.useFakeTimers();
    const h = setup(viewAt(1, stage('Access care')), { preview: { readOnly: true, marks } });
    focusOn(byEntity(stage('Access care')));

    press('Enter');

    const leaving = h.container.querySelector('.jm-canvas__layer--leaving');
    expect(leaving).not.toBeNull();
    expect(leaving?.querySelector(`#${entityDomId(firstCall)}-out`)).toHaveAttribute(
      'data-mark',
      'added',
    );
    expect(leaving?.querySelector(`#${entityDomId(urgent)}-out`)).toHaveAttribute(
      'data-hovered',
      'true',
    );
    expect(leaving?.querySelector('path.jm-connector[data-mark="added"]')).not.toBeNull();
    // The current layer is marked as well.
    expect(byEntity(firstCall)).toHaveAttribute('data-mark', 'added');
    act(() => {
      vi.advanceTimersByTime(160);
    });
  });

  it.each([0, 1, 2, 3] as const)('moves no box at level %i', (level) => {
    const boxes = (root: HTMLElement): [string, string | null][] =>
      [
        ...root.querySelectorAll<HTMLElement>(
          '.jm-canvas__layer, .jm-level, .jm-grid, [data-entity], .jm-service-row',
        ),
      ].map((item) => [item.id || item.className, item.getAttribute('style')]);
    const h = setup(viewAt(level, firstCall));
    const before = boxes(h.container);

    // Nothing hovered, so nothing pans: only the marks could move a box.
    h.setPreview({ readOnly: true, marks: { ...marks, hovered: new Set<Id>() } });

    expect(h.container.querySelector('[data-mark]')).not.toBeNull();
    expect(before.length).toBeGreaterThan(5);
    expect(boxes(h.container)).toStrictEqual(before);
  });
});

// What the decision flow adds to the plain grid (DECISION-CONTRACT 6.6): the investigation
// markers, level 0's counts, and the proposal's and the compare's words.
describe('investigations, counts and the proposal and version words', () => {
  const FIRST_CALL = firstCall.kind === 'element' ? firstCall.elementId : '';
  const URGENT = urgent.kind === 'element' ? urgent.elementId : '';
  const TRANSPORT = transport.kind === 'element' ? transport.elementId : '';
  const investigations: ReadonlySet<Id> = new Set([URGENT, TRANSPORT]);
  const counts = new Map([
    [FRAILTY, { gaps: 3, waiting: 1 }],
    [MEDICINES, { gaps: 0, waiting: 0 }],
  ]);
  const marks: CanvasMarks = {
    added: new Set([FIRST_CALL]),
    changed: new Set([URGENT]),
    hovered: new Set(),
  };

  /** The lines of a journey's summary at level 0. */
  function summaryLines(journeyId: Id, suffix = ''): (string | null)[] {
    const summary = byEntity({ kind: 'journey', journeyId }, suffix).parentElement?.querySelector(
      '.jm-service-summary',
    );
    return [...(summary?.querySelectorAll('.jm-service-summary__line') ?? [])].map(
      (line) => line.textContent,
    );
  }
  // The cards marked as under investigation. A collapsed card carries no tag for it, only its
  // class and its name (VISUAL-CONTRACT 5.2); the expanded card at level 3 carries the tag.
  const markersIn = (root: ParentNode): number =>
    root.querySelectorAll('.jm-card--investigating').length;

  it('says "none" at level 0 when the canvas has no counts', () => {
    setup(viewAt(0));
    for (const journeyId of [FRAILTY, MEDICINES]) {
      expect(summaryLines(journeyId)).toStrictEqual(['Gaps: none', 'Decisions waiting: none']);
    }
  });

  it('writes each journey’s counts at level 0, and "none" for 0', () => {
    setup(viewAt(0), { preview: { counts } });
    expect(summaryLines(FRAILTY)).toStrictEqual(['Gaps: 3', 'Decisions waiting: 1']);
    expect(summaryLines(MEDICINES)).toStrictEqual(['Gaps: none', 'Decisions waiting: none']);
  });

  it('says "none" for a journey the counts leave out', () => {
    setup(viewAt(0), { preview: { counts: new Map([[FRAILTY, { gaps: 2, waiting: 5 }]]) } });
    expect(summaryLines(FRAILTY)).toStrictEqual(['Gaps: 2', 'Decisions waiting: 5']);
    expect(summaryLines(MEDICINES)).toStrictEqual(['Gaps: none', 'Decisions waiting: none']);
  });

  it('follows new counts without a reload', () => {
    const h = setup(viewAt(0), { preview: { counts } });
    h.setPreview({ counts: new Map([[FRAILTY, { gaps: 4, waiting: 0 }]]) });
    expect(summaryLines(FRAILTY)).toStrictEqual(['Gaps: 4', 'Decisions waiting: none']);
  });

  it.each([1, 2, 3] as const)('marks the cards under investigation at level %i', (level) => {
    const { container } = setup(viewAt(level), { preview: { investigations } });

    expect(markersIn(container)).toBe(2);
    expect(byEntity(urgent)).toHaveClass('jm-card--investigating');
    expect(byEntity(transport)).toHaveClass('jm-card--investigating');
    expect(byEntity(firstCall)).not.toHaveClass('jm-card--investigating');
    // Only level 3's expanded card, the urgent decision, draws the tag: its ring and its word.
    const tags = container.querySelectorAll('.jm-investigation-tag');
    if (level === 3) {
      expect(tags).toHaveLength(1);
      expect(byEntity(urgent).querySelector('.jm-investigation-tag__ring')).not.toBeNull();
      expect(byEntity(urgent).querySelector('.jm-investigation-tag__word')).toHaveAttribute(
        'data-word',
        'Investigating',
      );
    } else {
      expect(tags).toHaveLength(0);
    }
    expect(byEntity(urgent)).toHaveAccessibleName(/, under investigation$/);
    expect(byEntity(transport)).toHaveAccessibleName(/, under investigation$/);
    expect(byEntity(firstCall)).not.toHaveAccessibleName(/under investigation/);
  });

  it('draws no marker by default', () => {
    const { container } = setup(viewAt(1));
    expect(markersIn(container)).toBe(0);
    expect(byEntity(urgent)).toHaveAccessibleName('Decision: Decide how urgent it is, Duty nurse');
  });

  it.each([0, 1, 2, 3] as const)(
    'draws no marker while the canvas has marks, at level %i',
    (level) => {
      const { container } = setup(viewAt(level), {
        preview: { readOnly: true, marks, investigations, counts },
      });

      expect(markersIn(container)).toBe(0);
      if (level > 0) {
        expect(byEntity(urgent)).toHaveAccessibleName(/, changed by the suggestion$/);
      }
    },
  );

  it('draws the markers when the marks are empty, and takes them away as marks arrive', () => {
    const empty: CanvasMarks = { added: new Set(), changed: new Set(), hovered: new Set() };
    const h = setup(viewAt(1), { preview: { marks: empty, investigations } });
    expect(markersIn(h.container)).toBe(2);

    h.setPreview({ readOnly: true, marks, investigations });
    expect(markersIn(h.container)).toBe(0);

    h.setPreview({ investigations });
    expect(markersIn(h.container)).toBe(2);
  });

  it('marks the fading layer of a cross-fade too, cards and counts alike', () => {
    vi.useFakeTimers();
    const cards = setup(viewAt(1, stage('Access care')), { preview: { investigations } });
    focusOn(byEntity(stage('Access care')));

    press('Enter');

    const leaving = cards.container.querySelector('.jm-canvas__layer--leaving');
    expect(leaving?.querySelector(`#${entityDomId(urgent)}-out`)).toHaveClass(
      'jm-card--investigating',
    );
    expect(markersIn(cards.container)).toBeGreaterThanOrEqual(2);
    act(() => {
      vi.advanceTimersByTime(160);
    });
    cards.unmount();

    const rows = setup(viewAt(0, { kind: 'journey', journeyId: FRAILTY }), { preview: { counts } });
    focusOn(byEntity({ kind: 'journey', journeyId: FRAILTY }));

    press('Enter');

    expect(rows.container.querySelector('.jm-canvas__layer--leaving')).not.toBeNull();
    expect(summaryLines(FRAILTY, '-out')).toStrictEqual(['Gaps: 3', 'Decisions waiting: 1']);
    act(() => {
      vi.advanceTimersByTime(160);
    });
  });

  it.each([0, 1, 2, 3] as const)('moves no box at level %i', (level) => {
    const boxes = (root: HTMLElement): [string, string | null][] =>
      [
        ...root.querySelectorAll<HTMLElement>(
          '.jm-canvas__layer, .jm-level, .jm-grid, [data-entity], .jm-service-row',
        ),
      ].map((item) => [item.id || item.className, item.getAttribute('style')]);
    const h = setup(viewAt(level, firstCall));
    const before = boxes(h.container);

    h.setPreview({ investigations, counts });

    // Something did change: the counts at level 0, the markers on the grid.
    if (level === 0) {
      expect(summaryLines(FRAILTY)).toStrictEqual(['Gaps: 3', 'Decisions waiting: 1']);
    } else {
      expect(markersIn(h.container)).toBe(2);
    }
    expect(before.length).toBeGreaterThan(5);
    expect(boxes(h.container)).toStrictEqual(before);
  });

  it.each([
    ['proposal', ', added by the proposal', ', changed by the proposal'],
    ['version', ', added in this version', ', changed in this version'],
  ] as const)(
    'names added and changed items in the words of a %s',
    (marksContext, added, changed) => {
      setup(viewAt(1), { preview: { readOnly: true, marks, marksContext } });

      expect(byEntity(firstCall)).toHaveAccessibleName(
        `Touchpoint: Take the first call, Care navigator${added}`,
      );
      expect(byEntity(urgent)).toHaveAccessibleName(
        `Decision: Decide how urgent it is, Duty nurse${changed}`,
      );
    },
  );

  it.each(['proposal', 'version'] as const)(
    'names the journey rows at level 0 in the words of a %s',
    (marksContext) => {
      setup(viewAt(0), {
        preview: {
          readOnly: true,
          marksContext,
          marks: { added: new Set([FRAILTY]), changed: new Set([MEDICINES]), hovered: new Set() },
        },
      });

      const word = marksContext === 'proposal' ? 'the proposal' : 'this version';
      const by = marksContext === 'proposal' ? 'by' : 'in';
      expect(byEntity({ kind: 'journey', journeyId: FRAILTY })).toHaveAccessibleName(
        new RegExp(`, added ${by} ${word}$`),
      );
      expect(byEntity({ kind: 'journey', journeyId: MEDICINES })).toHaveAccessibleName(
        new RegExp(`, changed ${by} ${word}$`),
      );
    },
  );
});

describe('bringing the hovered item into view', () => {
  const offRight = element('Say when things get harder');
  const idOf = (entity: LayoutEntity): Id => (entity.kind === 'element' ? entity.elementId : '');
  const hover = (...ids: Id[]): Preview => ({
    readOnly: true,
    marks: { added: new Set(), changed: new Set(), hovered: new Set(ids) },
  });
  /** Level 1 at scale 1 from the grid's corner: the last stages are off the right edge. */
  const unfitted = (): ViewState => ({ ...viewAt(1), camera: { scale: 1, x: 0, y: 0 } });

  it('pans the least that brings an off-screen hovered card in with 24px to spare', () => {
    const view = unfitted();
    const h = setup(view, { preview: hover() });
    const rect = screenRect(view, offRight);
    expect(rect.x + rect.width).toBeGreaterThan(VIEWPORT.width);
    h.spies.setView.mockClear();

    h.setPreview(hover(idOf(offRight)));

    const dx = VIEWPORT.width - 24 - (rect.x + rect.width);
    expect(panBy).toHaveBeenCalledTimes(1);
    expect(panBy).toHaveBeenCalledWith(view, dx, 0);
    // setView's result is that pan and nothing else.
    expect(h.spies.setView).toHaveBeenCalledTimes(1);
    const update = h.spies.setView.mock.calls[0]?.[0];
    expect(update?.(view)).toStrictEqual({ ...view, camera: { scale: 1, x: dx, y: 0 } });
    expect(h.view()).toStrictEqual({ ...view, camera: { scale: 1, x: dx, y: 0 } });
    const after = screenRect(h.view(), offRight);
    expect(after.x + after.width).toBeCloseTo(VIEWPORT.width - 24, 9);
  });

  it('pans on mount too, when the first hovered set already holds an off-screen card', () => {
    const view = unfitted();
    const h = setup(view, { preview: hover(idOf(offRight)) });
    const after = screenRect(h.view(), offRight);
    expect(after.x + after.width).toBeCloseTo(VIEWPORT.width - 24, 9);
    expect(h.view().camera.scale).toBe(1);
  });

  it('does not pan for a hovered card already wholly on screen', () => {
    const view = viewAt(1);
    const h = setup(view, { preview: hover() });

    h.setPreview(hover(idOf(firstCall), idOf(urgent)));

    expect(panBy).not.toHaveBeenCalled();
    expect(h.view()).toBe(view);
  });

  it('does not pan again for the same ids, even in a new set, nor for an empty set', () => {
    const h = setup(unfitted(), { preview: hover() });
    h.setPreview(hover(idOf(offRight)));
    expect(panBy).toHaveBeenCalledTimes(1);

    // The person pans the card back off screen; the same line stays hovered, through a new set
    // with the same ids.
    act(() => {
      h.live().setView((v) => ({ ...v, camera: { ...v.camera, x: v.camera.x + 600 } }));
    });
    const moved = h.view();
    expect(screenRect(moved, offRight).x).toBeGreaterThan(VIEWPORT.width);
    h.setPreview(hover(idOf(offRight)));
    h.setPreview({ ...hover(idOf(offRight)), readOnly: true });
    expect(panBy).toHaveBeenCalledTimes(1);
    expect(h.view()).toBe(moved);

    // Hovering nothing doesn't pan; hovering the line again does.
    h.setPreview(hover());
    expect(panBy).toHaveBeenCalledTimes(1);
    expect(h.view()).toBe(moved);
    h.setPreview(hover(idOf(offRight)));
    expect(panBy).toHaveBeenCalledTimes(2);
    const after = screenRect(h.view(), offRight);
    expect(after.x + after.width).toBeCloseTo(VIEWPORT.width - 24, 9);
  });

  it('brings a hovered stage header in when no hovered card is drawn', () => {
    // Level 2 shows Access care only: the hovered card of another stage has no box there.
    const base = viewAt(2);
    const view: ViewState = { ...base, camera: { ...base.camera, x: -3000 } };
    const h = setup(view, { preview: hover() });

    h.setPreview(hover(idOf(element('Keep up daily routines')), ACCESS_CARE));

    const layout = levelLayout(workspace, 2, view.focus);
    if (layout === null || layout.level === 0 || layout.level === 4)
      throw new Error('Expected a grid.');
    const header = layout.layout.stages.find((column) => column.stageId === ACCESS_CARE)?.header;
    if (header === undefined) throw new Error('Expected the stage header.');
    const after = worldRectToScreen(h.view().camera, header);
    expect(after.x).toBeCloseTo(24, 9);
    expect(h.view().camera.y).toBe(view.camera.y);
  });

  it('never changes the level, the focus or the scale, and does nothing at level 0', () => {
    const service = viewAt(0);
    const away: ViewState = { ...service, camera: { ...service.camera, x: -5000 } };
    const h = setup(away, { preview: hover() });

    h.setPreview(hover(FRAILTY, idOf(firstCall), ACCESS_CARE));

    expect(panBy).not.toHaveBeenCalled();
    expect(h.view()).toBe(away);

    // At level 1, off screen: a pan, and nothing but a pan.
    act(() => {
      h.live().setView(() => unfitted());
    });
    const before = h.view();
    h.setPreview(hover(idOf(offRight)));
    expect(h.view().level).toBe(before.level);
    expect(h.view().focus).toStrictEqual(before.focus);
    expect(h.view().camera.scale).toBe(before.camera.scale);
    expect(h.view().transition).toBe(before.transition);
    for (const zoom of [zoomAt, zoomInto, zoomOut, select]) {
      expect(zoom).not.toHaveBeenCalled();
    }
  });
});

// --- Level 4: a step's detail (DEPTH-CONTRACT 6) ----------------------------------------------

describe('level 4: a step’s detail', () => {
  const record = element('Open the shared care record');
  const reconcile = element('Reconcile the medicines list');
  const idOf = (entity: LayoutEntity): Id => (entity.kind === 'element' ? entity.elementId : '');
  const medicinesName = workspace.journeys[MEDICINES]?.draft.journey.name ?? '';

  /** The fitted view of a level for one step of the frailty journey, as its URL opens it. */
  function stepView(level: Level, step: LayoutEntity, state: WorkspaceState = workspace) {
    const found = state.journeys[FRAILTY]?.draft.elements[idOf(step)];
    if (found === undefined) throw new Error('Expected the step.');
    return initialView(
      state,
      {
        level,
        serviceId: SERVICE,
        journeyId: FRAILTY,
        stageId: found.stageId,
        elementId: found.id,
      },
      VIEWPORT,
    );
  }

  /** The workspace with one element of the frailty draft changed, and pages added to its draft. */
  function withStep(
    step: LayoutEntity,
    patch: { childJourneyId?: Id; pages?: DetailPage[] },
    state: WorkspaceState = workspace,
  ): WorkspaceState {
    const journey = state.journeys[FRAILTY];
    const found = journey?.draft.elements[idOf(step)];
    if (journey === undefined || found === undefined) throw new Error('Expected the step.');
    const pages = patch.pages ?? [];
    const changed = {
      ...found,
      ...(patch.childJourneyId === undefined ? {} : { childJourneyId: patch.childJourneyId }),
      ...(pages.length === 0
        ? {}
        : { detailIds: [...(found.detailIds ?? []), ...pages.map((page) => page.id)] }),
    };
    const draftWith = {
      ...journey.draft,
      elements: { ...journey.draft.elements, [found.id]: changed },
      detailPages: {
        ...journey.draft.detailPages,
        ...Object.fromEntries(pages.map((page) => [page.id, page])),
      },
    };
    return {
      ...state,
      journeys: { ...state.journeys, [FRAILTY]: { ...journey, draft: draftWith } },
    };
  }

  /** The workspace with no detail anywhere: no pages and no child journeys. */
  function withoutDetail(state: WorkspaceState): WorkspaceState {
    const journeys = Object.fromEntries(
      Object.entries(state.journeys).map(([id, journey]) => [
        id,
        {
          ...journey,
          draft: {
            ...journey.draft,
            detailPages: {},
            elements: Object.fromEntries(
              Object.entries(journey.draft.elements).map(([elementId, item]) => {
                const rest = { ...item };
                delete rest.detailIds;
                delete rest.childJourneyId;
                return [elementId, rest];
              }),
            ),
          },
        },
      ]),
    );
    return { ...state, journeys };
  }

  const technicalPage = Object.values(draft.detailPages)[0];
  if (technicalPage === undefined) throw new Error('Expected the seed’s technical page.');
  const secondPage: DetailPage = {
    ...technicalPage,
    id: '0000000000PAGE000000000002',
    kind: 'manual',
    title: 'How to read the record',
    refs: [],
    body: 'Open it from the call screen.',
  };

  /** Every DOM id the canvas writes, in document order. */
  const idsIn = (root: ParentNode): string[] =>
    [...root.querySelectorAll('[id]')].map((node) => node.id);
  function expectUniqueIds(root: ParentNode): void {
    const ids = idsIn(root);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toStrictEqual([]);
  }

  /** Every box the canvas draws, as the inline styles say. */
  const boxes = (root: HTMLElement): [string, string | null][] =>
    [
      ...root.querySelectorAll<HTMLElement>(
        '.jm-canvas__layer, .jm-level, .jm-grid, [data-entity]',
      ),
    ].map((item) => [item.id || item.className, item.getAttribute('style')]);

  describe('drawing', () => {
    it('draws the step’s header and pages at level 4, and says what the keys do there', () => {
      const h = setup(stepView(4, record));

      expect(h.view().level).toBe(4);
      const layer = h.container.querySelector('.jm-canvas__layer--current');
      expect(layer).toHaveAttribute('data-level', '4');
      expect(layer?.querySelector('.jm-level--4')).not.toBeNull();
      expect(byEntity(record)).toHaveAccessibleName('System: Open the shared care record');
      expect(byEntity(record)).toHaveAttribute('tabindex', '0');
      expect(
        screen.getByRole('article', { name: 'How the shared care record connects' }),
      ).toBeInTheDocument();
      expect(screen.getByText('For: Digital lead and Integration engineer')).toBeInTheDocument();
      expect(h.viewport).toHaveAccessibleDescription(
        /^This is the step's detail, which is read-only/,
      );
      expect(h.viewport).not.toHaveAccessibleDescription(/N adds an element/);
    });

    it('draws the child journey read-only for “Reconcile the medicines list”', () => {
      const h = setup(stepView(4, reconcile));

      expect(
        screen.getByRole('heading', { name: `Blueprinted in detail: ${medicinesName}` }),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Open this journey' })).toBeInTheDocument();
      const grid = screen.getByRole('grid', { name: `${medicinesName} blueprint` });
      expect(grid).toHaveAttribute('aria-readonly', 'true');
      expect(grid.querySelectorAll('[data-entity="element"]').length).toBeGreaterThan(3);
      // Nothing in it takes focus: the level's tab stops are the header and the button.
      expect(h.container.querySelector('.jm-detail-child__grid [tabindex]')).toBeNull();
    });

    it('writes no DOM id twice at level 4', () => {
      for (const step of [record, reconcile]) {
        const h = setup(stepView(4, step));
        expectUniqueIds(h.container);
        h.unmount();
      }
      const both = withStep(record, { childJourneyId: MEDICINES, pages: [secondPage] });
      const h = setup(stepView(4, record, both), { state: both });
      expect(h.container.querySelectorAll('article')).toHaveLength(2);
      expect(h.container.querySelector('.jm-detail-child__grid')).not.toBeNull();
      expectUniqueIds(h.container);
    });

    it('writes no DOM id twice through the cross-fades into, out of and on from level 4', () => {
      vi.useFakeTimers();
      const h = setup(stepView(3, reconcile));
      const fade = () => {
        act(() => {
          vi.advanceTimersByTime(160);
        });
      };

      // In: the expanded card fades out under the detail, with the child journey's grid.
      fireEvent.click(screen.getByRole('button', { name: 'Open detail: a child journey' }));
      expect(h.view().level).toBe(4);
      expect(h.container.querySelector('.jm-canvas__layer--leaving .jm-level--3')).not.toBeNull();
      expectUniqueIds(h.container);
      fade();

      // On: the detail fades out under the child journey's level 1, whose cards carry the plain
      // ids the detail's copy of them does not.
      fireEvent.click(screen.getByRole('button', { name: 'Open this journey' }));
      expect(h.view().level).toBe(1);
      expect(h.container.querySelector('.jm-canvas__layer--leaving .jm-level--4')).not.toBeNull();
      expectUniqueIds(h.container);
      fade();

      // Out: back at level 4 by its URL, then Esc.
      act(() => {
        h.live().setView((v) =>
          goTo(v, workspace, 4, {
            serviceId: SERVICE,
            journeyId: FRAILTY,
            stageId: stepView(3, reconcile).focus.stageId,
            elementId: idOf(reconcile),
          }),
        );
      });
      fade();
      focusOn(byEntity(reconcile));
      press('Escape');
      expect(h.view().level).toBe(3);
      expect(h.container.querySelector('.jm-canvas__layer--leaving .jm-level--4')).not.toBeNull();
      expectUniqueIds(h.container);
      fade();
    });
  });

  describe('the way in: Open detail', () => {
    it.each([
      ['the shared care record step', 'Open detail: 1 page', record],
      ['“Reconcile the medicines list”', 'Open detail: a child journey', reconcile],
    ])('is on the expanded card of %s, saying "%s"', (_name, label, step) => {
      setup(stepView(3, step));

      const button = within(byEntity(step)).getByRole('button', { name: label });
      expect(button.closest('.jm-card__body')).not.toBeNull();
    });

    it.each([
      ['1 page and a child journey', { childJourneyId: MEDICINES }],
      ['2 pages', { pages: [secondPage] }],
      ['2 pages and a child journey', { childJourneyId: MEDICINES, pages: [secondPage] }],
    ])('says "Open detail: %s" for what the step has', (words, patch) => {
      const state = withStep(record, patch);
      setup(stepView(3, record, state), { state });

      expect(
        within(byEntity(record)).getByRole('button', { name: `Open detail: ${words}` }),
      ).toBeInTheDocument();
    });

    it('is not there for a step without detail', () => {
      setup(viewAt(3));
      expect(screen.queryByRole('button', { name: /^Open detail/ })).toBeNull();
    });

    it('zooms into the step through zoomInto when clicked, and focus lands on its header', async () => {
      const user = userEvent.setup();
      const h = setup(stepView(3, record));
      const before = h.view();

      await user.click(screen.getByRole('button', { name: 'Open detail: 1 page' }));

      expect(zoomInto).toHaveBeenCalledWith(before, workspace, record);
      expect(h.view().level).toBe(4);
      expect(h.view().focus.elementId).toBe(idOf(record));
      expect(h.view().selection).toStrictEqual(record);
      expect(document.activeElement).toBe(byEntity(record));
      expect(document.activeElement?.closest('.jm-level--4')).not.toBeNull();
      expectNothingAsked(h.spies);
    });

    it.each(['{Enter}', ' '])('zooms in with %s on the button, which never edits', async (key) => {
      const user = userEvent.setup();
      const h = setup(stepView(3, reconcile));
      const button = screen.getByRole('button', { name: 'Open detail: a child journey' });
      focusOn(button);

      await user.keyboard(key);

      expect(zoomInto).toHaveBeenCalledWith(expect.anything(), workspace, reconcile);
      expect(h.view().level).toBe(4);
      expectNothingAsked(h.spies);
    });

    it('leaves a press on the button to the button: nothing is selected or panned', () => {
      const h = setup(stepView(3, record));
      const button = screen.getByRole('button', { name: 'Open detail: 1 page' });
      const before = h.view();
      const at = screenCentre(before, record);

      pointer('pointerDown', button, at);
      pointer('pointerMove', button, { x: at.x + 30, y: at.y });
      pointer('pointerUp', button, { x: at.x + 30, y: at.y });

      expect(select).not.toHaveBeenCalled();
      expect(panBy).not.toHaveBeenCalled();
      expect(h.view()).toBe(before);
    });

    it('still edits with Enter on the expanded card itself (B25)', () => {
      const h = setup(stepView(3, record));
      focusOn(byEntity(record));

      expect(press('Enter')).toBe(false);

      expect(h.spies.onRequestEdit).toHaveBeenCalledWith(idOf(record));
      expect(h.view().level).toBe(3);
    });

    it('zooms into the detail with Enter when the canvas is read-only', () => {
      const h = setup(stepView(3, record), { preview: READ_ONLY });
      focusOn(byEntity(record));

      press('Enter');

      expect(h.view().level).toBe(4);
      expectNothingAsked(h.spies);
    });
  });

  describe('the keys', () => {
    it('Esc goes back to level 3 with the step selected and its card focused', () => {
      const h = setup(stepView(4, record));
      focusOn(byEntity(record));

      expect(press('Escape')).toBe(false);

      expect(zoomOut).toHaveBeenCalled();
      expect(h.view().level).toBe(3);
      expect(h.view().focus.elementId).toBe(idOf(record));
      expect(h.view().selection).toStrictEqual(record);
      expect(byEntity(record)).toHaveClass('jm-card--expanded');
      expect(document.activeElement).toBe(byEntity(record));
    });

    it('Esc goes back from inside a page’s text too', () => {
      const h = setup(stepView(4, record));
      focusOn(screen.getByRole('region', { name: 'Text of How the shared care record connects' }));

      press('Escape');

      expect(h.view().level).toBe(3);
    });

    it('zooming past the bottom of the range goes back to level 3', () => {
      const h = setup(stepView(4, record));

      fireEvent.wheel(h.viewport, { deltaY: 400, ctrlKey: true, clientX: 300, clientY: 100 });

      expect(h.view().level).toBe(3);
      expect(h.view().selection).toStrictEqual(record);
    });

    it('keeps Alt + arrows, Delete, Backspace and Enter, and does nothing with them', async () => {
      const h = setup(stepView(4, record));
      focusOn(byEntity(record));
      const before = h.view();

      for (const key of ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight']) {
        expect(press(key, { altKey: true })).toBe(false);
        expect(press(key)).toBe(false);
      }
      expect(press('Delete')).toBe(false);
      expect(press('Backspace')).toBe(false);
      expect(press('Enter')).toBe(false);
      await flush();

      expectNothingAsked(h.spies);
      expect(zoomInto).not.toHaveBeenCalled();
      expect(h.live().state).toBe(workspace);
      expect(h.view()).toBe(before);
      expect(document.activeElement).toBe(byEntity(record));
    });

    it('moves nothing with the arrows, even on a frame taller than the window', () => {
      const tall = withStep(record, { childJourneyId: MEDICINES, pages: [secondPage] });
      const h = setup(stepView(4, record, tall), { state: tall });
      focusOn(byEntity(record));
      const before = h.view();
      const layout = levelLayout(tall, 4, before.focus);
      if (layout?.level !== 4) throw new Error('Expected level 4.');
      expect(layout.layout.bounds.height).toBeGreaterThan(VIEWPORT.height);

      for (const key of ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight']) {
        expect(press(key)).toBe(false);
      }

      expect(select).not.toHaveBeenCalled();
      expect(h.view()).toBe(before);
    });

    it('leaves N and typing alone: no input opens', () => {
      const h = setup(stepView(4, record));
      focusOn(byEntity(record));
      const before = h.view();

      for (const key of ['n', 'N', 'a', 'x']) {
        expect(press(key)).toBe(true);
      }

      expect(screen.queryByLabelText('New element title')).toBeNull();
      expectNothingAsked(h.spies);
      expect(h.view()).toBe(before);
    });

    it('leaves the arrows to a page’s text, which scrolls', () => {
      const h = setup(stepView(4, record));
      focusOn(screen.getByRole('region', { name: 'Text of How the shared care record connects' }));
      const before = h.view();

      expect(press('ArrowDown')).toBe(true);
      expect(press('ArrowUp')).toBe(true);
      expect(h.view()).toBe(before);
    });

    it('does not zoom on a double-click in a page’s text, where it selects a word', () => {
      const h = setup(stepView(4, record));
      const text = screen.getByRole('region', {
        name: 'Text of How the shared care record connects',
      });
      const before = h.view();

      fireEvent.doubleClick(text, { clientX: 300, clientY: 400 });

      expect(zoomAt).not.toHaveBeenCalled();
      expect(h.view().camera).toBe(before.camera);
    });

    it('keeps focus in a page’s text after a click there, so its keys scroll it', () => {
      setup(stepView(4, record));
      const text = screen.getByRole('region', {
        name: 'Text of How the shared care record connects',
      });
      focusOn(text);

      click(text, { x: 300, y: 400 });

      expect(document.activeElement).toBe(text);
    });
  });

  describe('Open this journey', () => {
    it('goes to the child journey’s level 1 through goTo', async () => {
      const user = userEvent.setup();
      const h = setup(stepView(4, reconcile));
      const before = h.view();

      await user.click(screen.getByRole('button', { name: 'Open this journey' }));

      expect(goTo).toHaveBeenCalledWith(before, workspace, 1, {
        serviceId: SERVICE,
        journeyId: MEDICINES,
      });
      expect(h.view().level).toBe(1);
      expect(h.view().focus).toStrictEqual({
        serviceId: SERVICE,
        journeyId: MEDICINES,
        stageId: null,
        elementId: null,
      });
      expect(h.container.querySelector('.jm-canvas__layer--current .jm-level--1')).not.toBeNull();
      expectNothingAsked(h.spies);
    });

    it('goes there with Enter on the button too', async () => {
      const user = userEvent.setup();
      const h = setup(stepView(4, reconcile));
      focusOn(screen.getByRole('button', { name: 'Open this journey' }));

      await user.keyboard('{Enter}');

      expect(h.view().level).toBe(1);
      expect(h.view().focus.journeyId).toBe(MEDICINES);
    });
  });

  describe('bringing a part into view when Tab reaches it', () => {
    const both = withStep(record, { childJourneyId: MEDICINES, pages: [secondPage] });
    const rectOf = (view: ViewState, box: Rect): Rect => worldRectToScreen(view.camera, box);
    const detailOf = (view: ViewState) => {
      const layout = levelLayout(both, 4, view.focus);
      if (layout?.level !== 4) throw new Error('Expected level 4.');
      return layout.layout;
    };

    it('pans the least that brings an off-screen page on screen with 24px to spare', () => {
      const h = setup(stepView(4, record, both), { state: both });
      const second = detailOf(h.view()).pages[1]?.rect;
      if (second === undefined) throw new Error('Expected the second page.');
      // The window shows the header and the first page; the second runs off its bottom edge.
      const start = rectOf(h.view(), second);
      expect(start.y + start.height).toBeGreaterThan(VIEWPORT.height);
      const text = screen.getByRole('region', { name: 'Text of How to read the record' });

      focusOn(text);
      fireEvent.keyUp(text, { key: 'Tab' });

      const shown = rectOf(h.view(), second);
      expect(shown.y + shown.height).toBeCloseTo(VIEWPORT.height - 24, 9);
      expect(h.view().camera.x).toBe(stepView(4, record, both).camera.x);
      expect(h.view().level).toBe(4);
    });

    it('brings the child journey’s button on screen', () => {
      const h = setup(stepView(4, record, both), { state: both });
      const band = detailOf(h.view()).child?.heading;
      if (band === undefined) throw new Error('Expected the child journey’s heading.');
      const button = screen.getByRole('button', { name: 'Open this journey' });

      focusOn(button);
      fireEvent.keyUp(button, { key: 'Tab' });

      const shown = rectOf(h.view(), band);
      expect(shown.y).toBeGreaterThanOrEqual(24);
      expect(shown.y + shown.height).toBeLessThanOrEqual(VIEWPORT.height - 24);
    });

    it('moves nothing for a part already on screen, for other keys, or without Tab', () => {
      const h = setup(stepView(4, record, both), { state: both });
      const before = h.view();
      const text = screen.getByRole('region', { name: 'Text of How to read the record' });

      fireEvent.keyUp(byEntity(record), { key: 'Tab' });
      focusOn(text);
      fireEvent.keyUp(text, { key: 'a' });

      expect(h.view()).toBe(before);
    });
  });

  describe('markers at levels 1 to 3', () => {
    const views: [string, () => ViewState, LayoutEntity[]][] = [
      ['1', () => viewAt(1), [record, reconcile]],
      ['2', () => stepView(2, record), [record]],
      ['3, on a dimmed card', () => viewAt(3), [record]],
      ['3, on the expanded card', () => stepView(3, record), [record]],
    ];

    it.each(views)('marks exactly the steps with detail at level %s', (name, view, marked) => {
      const { container } = setup(view());

      expect(container.querySelectorAll('.jm-card--has-detail')).toHaveLength(marked.length);
      // The tag is the expanded card's alone: a collapsed card says it in its name (5.2).
      expect(container.querySelectorAll('.jm-detail-tag')).toHaveLength(
        name === '3, on the expanded card' ? 1 : 0,
      );
      for (const step of marked) {
        expect(byEntity(step)).toHaveClass('jm-card--has-detail');
        expect(byEntity(step)).toHaveAccessibleName(/, has detail$/);
      }
      expect(byEntity(urgent)).not.toHaveClass('jm-card--has-detail');
      expect(byEntity(urgent)).not.toHaveAccessibleName(/has detail/);
    });

    it.each(views)('moves no box at level %s, with detail or without', (_name, view) => {
      const plain = setup(view(), { state: withoutDetail(workspace) });
      expect(plain.container.querySelector('.jm-card--has-detail')).toBeNull();
      const before = boxes(plain.container);
      plain.unmount();

      const marked = setup(view());

      expect(marked.container.querySelector('.jm-card--has-detail')).not.toBeNull();
      expect(before.length).toBeGreaterThan(5);
      expect(boxes(marked.container)).toStrictEqual(before);
    });

    it('ends the name with it after the investigation words', () => {
      setup(viewAt(1), { preview: { investigations: new Set([idOf(record)]) } });

      expect(byEntity(record)).toHaveAccessibleName(
        'System: Open the shared care record, Digital lead, under investigation, has detail',
      );
    });
  });
});

// The feeling row, the touchpoint row, the status filter and the toolbar's requests on the canvas
// (VISUAL-CONTRACT 5.2, 5.3), on the frailty journey dressed with M8's fields.
describe('the redesigned grid’s rows, filter and requests', () => {
  const dressedState = dressed(workspace, FRAILTY);
  const stepOf = (title: string): LayoutEntity => ({
    kind: 'element',
    elementId: stepTitled(dressedState, FRAILTY, title).id,
  });
  const currentLayer = (container: HTMLElement): HTMLElement => {
    const layer = container.querySelector<HTMLElement>('.jm-canvas__layer--current');
    if (layer === null) throw new Error('Expected the current layer.');
    return layer;
  };

  it('selects a face’s step and focuses its card', () => {
    const h = setup(viewAt(1), { state: dressedState });
    const row = within(currentLayer(h.container)).getByRole('toolbar', { name: 'Feeling' });

    fireEvent.click(within(row).getByRole('button', { name: `Anxious, at ${STEPS.ask}` }));

    expect(h.view().selection).toStrictEqual(stepOf(STEPS.ask));
    expect(document.activeElement).toBe(byEntity(stepOf(STEPS.ask)));
  });

  it('passes a chip’s choice on, and outlines the steps of the chosen touchpoint', () => {
    const onChooseTouchpoint = vi.fn();
    const h = setup(viewAt(1), { state: dressedState, preview: { onChooseTouchpoint } });
    const row = within(currentLayer(h.container)).getByRole('toolbar', { name: 'Touchpoints' });

    fireEvent.click(within(row).getAllByRole('button', { name: RECORD.name })[0] as HTMLElement);
    expect(onChooseTouchpoint).toHaveBeenCalledExactlyOnceWith(RECORD.id);

    h.setPreview({ onChooseTouchpoint, touchpointId: RECORD.id });
    expect(byEntity(stepOf(STEPS.firstCall))).toHaveClass('jm-card--uses-touchpoint');
    expect(byEntity(stepOf(STEPS.routines))).not.toHaveClass('jm-card--uses-touchpoint');
  });

  it('draws the chips without a way to choose them when no one listens', () => {
    const h = setup(viewAt(1), { state: dressedState });
    expect(within(h.container).queryByRole('toolbar', { name: 'Touchpoints' })).toBeNull();
    expect(h.container.querySelector('.jm-touchpoint-row')).toHaveAttribute('aria-hidden', 'true');
  });

  it('lets a chosen touchpoint go on Esc before it zooms out', () => {
    const onChooseTouchpoint = vi.fn();
    const h = setup(viewAt(2, stepOf(STEPS.firstCall)), {
      state: dressedState,
      preview: { onChooseTouchpoint, touchpointId: RECORD.id },
    });
    focusOn(byEntity(stepOf(STEPS.firstCall)));

    expect(press('Escape')).toBe(false);
    expect(onChooseTouchpoint).toHaveBeenCalledExactlyOnceWith(null);
    expect(h.view().level).toBe(2);
    expect(zoomOut).not.toHaveBeenCalled();

    h.setPreview({ onChooseTouchpoint, touchpointId: null });
    press('Escape');
    expect(h.view().level).toBe(1);
  });

  it('keeps the rows’ arrows in the rows, away from the grid', () => {
    const h = setup(viewAt(1, stepOf(STEPS.routines)), {
      state: dressedState,
      preview: { onChooseTouchpoint: vi.fn() },
    });
    const layer = currentLayer(h.container);
    const before = h.view();
    for (const name of ['Feeling', 'Touchpoints']) {
      const [first] = within(within(layer).getByRole('toolbar', { name })).getAllByRole('button');
      if (first === undefined) throw new Error(`Expected a button in the ${name} row.`);
      focusOn(first);
      press('ArrowDown');
      press('ArrowUp');
      press('ArrowRight');
      expect(h.view()).toBe(before);
    }
  });

  it('moves with the arrows over the steps the filter shows, and keeps the filter', () => {
    const hidden = [STEPS.medicines, STEPS.rank, STEPS.transport].map(
      (title) => (stepOf(title) as { elementId: Id }).elementId,
    );
    const h = setup({ ...viewAt(1), filter: 'today' }, { state: dressedState });
    const stages = dressedState.journeys[FRAILTY]?.draft.journey.stageIds ?? [];
    let visited = 0;
    for (const stageId of stages) {
      act(() => {
        h.live().setView((v) => ({ ...v, selection: { kind: 'stage', stageId } }));
      });
      focusOn(byEntity({ kind: 'stage', stageId }));
      for (let step = 0; step < 14; step += 1) {
        press('ArrowDown');
        const selection = h.view().selection;
        if (selection?.kind === 'element') {
          visited += 1;
          expect(hidden).not.toContain(selection.elementId);
        }
        expect(h.view().filter).toBe('today');
      }
    }
    expect(visited).toBeGreaterThan(10);
  });

  it('opens the new step’s input for each new Add › Step request, as N does', () => {
    const h = setup(viewAt(1, firstCall));
    expect(screen.queryByLabelText('New element title')).toBeNull();

    h.setPreview({ addRequest: 1 });
    const input = screen.getByLabelText('New element title');
    expect(input).toHaveFocus();
    expect(input.closest('.jm-canvas__layer--current')).not.toBeNull();

    // The same request again opens nothing; a new one does.
    press('Escape');
    expect(screen.queryByLabelText('New element title')).toBeNull();
    h.setPreview({ addRequest: 1 });
    expect(screen.queryByLabelText('New element title')).toBeNull();
    h.setPreview({ addRequest: 2 });
    expect(screen.getByLabelText('New element title')).toHaveFocus();
  });

  it('opens nothing for the first request it is drawn with', () => {
    setup(viewAt(1, firstCall), { preview: { addRequest: 3 } });
    expect(screen.queryByLabelText('New element title')).toBeNull();
  });
});
