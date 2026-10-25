import type {
  Element,
  Id,
  JourneySnapshot,
  LayoutEntity,
  WorkspaceState,
} from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useLayoutEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import type { ExpandedCardHistory } from '../details';
import { SEED_NOW, bareSeedWorkspace } from '../test/seed-state';
import { goTo, initialView } from '../view';
import type { Camera, Level, ViewState } from '../view';
import { entityDomId } from './dom-ids';
import type { CanvasMarks, MarksContext } from './marks';
import { OFFICIAL_HEADING, PANE_ID_PREFIXES, SideBySide, STACKED_QUERY } from './SideBySide';
import type { SideBySidePane, SideBySideProps } from './SideBySide';

// Side by side (BRANCH-CONTRACT 6.5) on the frailty demo, with a branch built by hand: it adds a
// stage and an element, removes "Book transport to the clinic", moves "Open the shared care
// record" to the backstage, and changes "Decide how urgent it is". jsdom does no layout or CSS,
// so each canvas's box is mocked, and the tests read the markup, classes and transforms.

// --- The two states -----------------------------------------------------------------------------

const official = bareSeedWorkspace();
const FRAILTY = seedId('journey.frailty');
const SERVICE = Object.keys(official.services)[0] ?? '';
const frailty = official.journeys[FRAILTY];
if (frailty === undefined) {
  throw new Error('Expected the seed workspace to hold the frailty journey.');
}
const { draft } = frailty;

function elementTitled(title: string): Element {
  const found = Object.values(draft.elements).find((item) => item.title === title);
  if (found === undefined) throw new Error(`Expected the element ${title}.`);
  return found;
}
function stageNamed(name: string): Id {
  const found = Object.values(draft.stages).find((item) => item.name === name);
  if (found === undefined) throw new Error(`Expected the stage ${name}.`);
  return found.id;
}
function laneNamed(name: string): Id {
  const found = Object.values(draft.lanes).find((item) => item.name === name);
  if (found === undefined) throw new Error(`Expected the lane ${name}.`);
  return found.id;
}

const ACCESS_CARE = stageNamed('Access care');
const transport = elementTitled('Book transport to the clinic');
const urgent = elementTitled('Decide how urgent it is');
const record = elementTitled('Open the shared care record');
const firstCall = elementTitled('Take the first call');
const NEW_STAGE: Id = '0000000000NEWSTAGE00000001';
const NEW_ELEMENT: Id = '0000000000NEWE1EMENT000001';

const branchDraft: JourneySnapshot = {
  ...draft,
  journey: { ...draft.journey, stageIds: [...draft.journey.stageIds, NEW_STAGE] },
  stages: {
    ...draft.stages,
    [NEW_STAGE]: {
      id: NEW_STAGE,
      name: 'Check in after',
      intendedOutcome: 'Someone rings a week later.',
      order: draft.journey.stageIds.length,
    },
  },
  elements: {
    ...Object.fromEntries(Object.entries(draft.elements).filter(([id]) => id !== transport.id)),
    [record.id]: { ...record, laneId: laneNamed('Backstage'), slot: 1 },
    [urgent.id]: { ...urgent, title: 'Decide how soon to visit' },
    [NEW_ELEMENT]: {
      id: NEW_ELEMENT,
      stageId: ACCESS_CARE,
      laneId: laneNamed('Person'),
      slot: 1,
      type: 'action',
      title: 'Ring the family back',
      freshness: urgent.freshness,
    },
  },
  links: Object.fromEntries(
    Object.entries(draft.links).filter(
      ([, link]) => link.from !== transport.id && link.to !== transport.id,
    ),
  ),
};
const branch: WorkspaceState = {
  ...official,
  journeys: { ...official.journeys, [FRAILTY]: { ...frailty, draft: branchDraft } },
};

const officialMarks: CanvasMarks = {
  added: new Set(),
  changed: new Set([urgent.id]),
  hovered: new Set(),
  removed: new Set([transport.id]),
};
const branchMarks: CanvasMarks = {
  added: new Set([NEW_ELEMENT, NEW_STAGE]),
  changed: new Set([urgent.id]),
  hovered: new Set(),
  moved: new Set([record.id]),
};

// Tall enough that the width binds a level 1 fit, with the room the fit leaves at the foot for
// the canvas toolbar (VISUAL-CONTRACT 5.3).
const PANE = { width: 600, height: 500 };
const NO_HISTORY: ExpandedCardHistory = { entries: [], loading: false, error: null };
const BRANCH_HEADING = "Community nurse's branch";

function viewAt(level: Level, selection: LayoutEntity | null = null): ViewState {
  const view = initialView(
    official,
    {
      level,
      serviceId: SERVICE,
      journeyId: FRAILTY,
      stageId: ACCESS_CARE,
      elementId: urgent.id,
    },
    { width: 1000, height: 800 },
  );
  return selection === null ? view : { ...view, selection };
}

/** The camera a pane is fitted at: its own size and content, at the shared level and focus. */
function fittedCamera(view: ViewState, state: WorkspaceState): Camera {
  return goTo({ ...view, viewport: PANE, transition: null }, state, view.level, view.focus).camera;
}

// --- The harness: the parent, which owns the view -----------------------------------------------

interface Live {
  view: ViewState;
  setView: (update: (view: ViewState) => ViewState) => void;
}

function Harness({
  initial,
  officialHeading,
  marksContext,
  onLive,
}: {
  initial: ViewState;
  officialHeading?: string;
  marksContext?: MarksContext;
  onLive: (live: Live) => void;
}) {
  const [view, setView] = useState(initial);
  useLayoutEffect(() => {
    onLive({ view, setView });
  }, [onLive, view]);
  const officialPane: SideBySideProps['official'] = { state: official, marks: officialMarks };
  return (
    <SideBySide
      official={
        officialHeading === undefined ? officialPane : { ...officialPane, heading: officialHeading }
      }
      branch={{ state: branch, marks: branchMarks, heading: BRANCH_HEADING }}
      view={view}
      setView={setView}
      now={SEED_NOW}
      expandedHistory={NO_HISTORY}
      {...(marksContext === undefined ? {} : { marksContext })}
    />
  );
}

function setup(initial: ViewState, officialHeading?: string, marksContext?: MarksContext) {
  let live: Live | undefined;
  const result = render(
    <Harness
      initial={initial}
      onLive={(next) => {
        live = next;
      }}
      {...(officialHeading === undefined ? {} : { officialHeading })}
      {...(marksContext === undefined ? {} : { marksContext })}
    />,
  );
  const current = (): Live => {
    if (live === undefined) throw new Error('Expected the harness to have rendered.');
    return live;
  };
  return {
    ...result,
    live: current,
    officialPane: () => screen.getByRole('region', { name: officialHeading ?? OFFICIAL_HEADING }),
    branchPane: () => screen.getByRole('region', { name: BRANCH_HEADING }),
  };
}

function canvasIn(pane: HTMLElement): HTMLElement {
  const found = pane.querySelector<HTMLElement>('.jm-canvas');
  if (found === null) throw new Error('Expected a canvas in the pane.');
  return found;
}
function layerIn(pane: HTMLElement): HTMLElement {
  const found = pane.querySelector<HTMLElement>('.jm-canvas__layer--current');
  if (found === null) throw new Error('Expected a drawn level in the pane.');
  return found;
}
/** The node a pane draws for an entity, under that pane's prefix. */
function nodeIn(pane: HTMLElement, entity: LayoutEntity): HTMLElement {
  const ids = Object.values(PANE_ID_PREFIXES).map((prefix) => entityDomId(entity, prefix));
  const found = [...pane.querySelectorAll<HTMLElement>('[id]')].find((node) =>
    ids.includes(node.id),
  );
  if (found === undefined) throw new Error(`Expected the pane to draw ${entityDomId(entity)}.`);
  return found;
}
function transformOf(camera: Camera): string {
  return `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`;
}
function press(key: string): void {
  fireEvent.keyDown(document.activeElement ?? document.body, { key });
}
function focusOn(node: HTMLElement): void {
  act(() => {
    node.focus();
  });
}

// --- The screen's width -------------------------------------------------------------------------

let narrow = false;
const mediaListeners = new Set<() => void>();
/** The page's `matchMedia`, answering the stacking query from `narrow`. */
const matchMedia = vi.fn((query: string) => ({
  media: query,
  matches: query === STACKED_QUERY && narrow,
  addEventListener: (_type: string, listener: () => void) => {
    mediaListeners.add(listener);
  },
  removeEventListener: (_type: string, listener: () => void) => {
    mediaListeners.delete(listener);
  },
}));
function stubMatchMedia(): void {
  matchMedia.mockClear();
  vi.stubGlobal('matchMedia', matchMedia);
}
function resizeScreen(isNarrow: boolean): void {
  narrow = isNarrow;
  act(() => {
    for (const listener of mediaListeners) {
      listener();
    }
  });
}

let consoleError: MockInstance<typeof console.error>;
beforeEach(() => {
  narrow = false;
  mediaListeners.clear();
  stubMatchMedia();
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const box = this.classList.contains('jm-canvas')
      ? { left: 0, top: 0, ...PANE }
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
});
afterEach(() => {
  // React reports bad props, keys, nesting and updates outside act through console.error.
  expect(consoleError).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// --- The tests ----------------------------------------------------------------------------------

describe('SideBySide props', () => {
  it('take the two panes and what a canvas needs once, and nothing to send with', () => {
    expectTypeOf<SideBySidePane>().toEqualTypeOf<{
      state: WorkspaceState;
      marks: CanvasMarks;
      heading: string;
    }>();
    expectTypeOf<SideBySideProps>().toEqualTypeOf<{
      official: { state: WorkspaceState; marks: CanvasMarks } & { heading?: string };
      branch: SideBySidePane;
      view: ViewState;
      setView: (update: (view: ViewState) => ViewState) => void;
      now: string;
      expandedHistory: ExpandedCardHistory;
      // DECISION-CONTRACT 6.6: a proposal's preview and a compare use the same two panes.
      marksContext?: MarksContext;
    }>();
    expectTypeOf<SideBySideProps>().not.toHaveProperty('send');
    expect(OFFICIAL_HEADING).toBe('Version 1');
  });
});

describe('SideBySide panes', () => {
  it('are two regions, each named by its heading and holding one canvas', () => {
    const h = setup(viewAt(1));

    const regions = [h.officialPane(), h.branchPane()];
    for (const region of regions) {
      expect(region.tagName).toBe('SECTION');
      expect(region.querySelectorAll('.jm-canvas')).toHaveLength(1);
    }
    expect(within(h.officialPane()).getByRole('heading', { level: 2 })).toHaveTextContent(
      /^Version 1$/,
    );
    expect(within(h.branchPane()).getByRole('heading', { level: 2 })).toHaveTextContent(
      /^Community nurse's branch$/,
    );
    // The official version comes first: on the left, or on top when stacked.
    expect(regions[0]?.compareDocumentPosition(regions[1] as Node)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it('heads the official version with what the parent passes', () => {
    const h = setup(viewAt(1), 'Version 2');
    expect(h.officialPane()).toHaveAccessibleName('Version 2');
    expect(screen.queryByRole('region', { name: 'Version 1' })).toBeNull();
  });

  it('are both read-only, in the grid and on the canvas', () => {
    const h = setup(viewAt(1));
    for (const pane of [h.officialPane(), h.branchPane()]) {
      expect(canvasIn(pane)).toHaveAttribute('data-readonly', 'true');
      expect(within(pane).getByRole('grid')).toHaveAttribute('aria-readonly', 'true');
      expect(canvasIn(pane)).toHaveAccessibleDescription(/read-only/);
    }
  });

  it('offer no way to change anything: N, Delete and Alt + arrows do nothing', () => {
    const h = setup(viewAt(1));
    const card = nodeIn(h.branchPane(), { kind: 'element', elementId: firstCall.id });
    focusOn(card);
    const before = h.live().view;

    press('n');
    fireEvent.keyDown(card, { key: 'ArrowRight', altKey: true });
    press('Delete');

    expect(document.querySelector('.jm-canvas-add__input')).toBeNull();
    expect(h.live().view).toBe(before);
    expect(card).not.toHaveClass('jm-card--dragging');
  });

  it('draw each pane’s marks in the branch’s words', () => {
    const h = setup(viewAt(1));
    const officialCard = (id: Id) => nodeIn(h.officialPane(), { kind: 'element', elementId: id });
    const branchCard = (id: Id) => nodeIn(h.branchPane(), { kind: 'element', elementId: id });

    expect(officialCard(transport.id)).toHaveAttribute('data-mark', 'removed');
    expect(officialCard(transport.id)).toHaveAccessibleName(/, removed$/);
    expect(officialCard(urgent.id)).toHaveAccessibleName(
      'Decision: Decide how urgent it is, Duty nurse, changed in this branch',
    );
    expect(branchCard(NEW_ELEMENT)).toHaveAccessibleName(
      'Action: Ring the family back, 1 finding, added in this branch',
    );
    // The step has a detail page, so its name ends with that, after the mark (DEPTH-CONTRACT 6.3).
    expect(branchCard(record.id)).toHaveAccessibleName(
      'System: Open the shared care record, Digital lead, moved, has detail',
    );
    expect(nodeIn(h.branchPane(), { kind: 'stage', stageId: NEW_STAGE })).toHaveAccessibleName(
      'Check in after, added in this branch',
    );
    expect(h.branchPane().querySelector('[data-mark="removed"]')).toBeNull();
  });
});

describe('SideBySide marksContext (DECISION-CONTRACT 6.6)', () => {
  const officialCard = (h: ReturnType<typeof setup>, id: Id) =>
    nodeIn(h.officialPane(), { kind: 'element', elementId: id });
  const branchCard = (h: ReturnType<typeof setup>, id: Id) =>
    nodeIn(h.branchPane(), { kind: 'element', elementId: id });

  it.each([
    ['proposal', ', changed by the proposal', ', added by the proposal'],
    ['version', ', changed in this version', ', added in this version'],
  ] as const)('puts a %s’s words in the names of both panes', (context, changed, added) => {
    const h = setup(viewAt(1), undefined, context);

    // Both panes mark "Decide how urgent it is" as changed; only the right pane adds an element.
    expect(officialCard(h, urgent.id)).toHaveAccessibleName(
      `Decision: Decide how urgent it is, Duty nurse${changed}`,
    );
    expect(branchCard(h, urgent.id)).toHaveAccessibleName(
      `Decision: Decide how soon to visit, Duty nurse${changed}`,
    );
    expect(branchCard(h, NEW_ELEMENT)).toHaveAccessibleName(
      `Action: Ring the family back, 1 finding${added}`,
    );
    expect(nodeIn(h.branchPane(), { kind: 'stage', stageId: NEW_STAGE })).toHaveAccessibleName(
      `Check in after${added}`,
    );
    // Removed and moved read the same as for a branch.
    expect(officialCard(h, transport.id)).toHaveAccessibleName(/, removed$/);
    expect(branchCard(h, record.id)).toHaveAccessibleName(/, moved, has detail$/);
    expect(document.body).not.toHaveTextContent('in this branch');
    expect(document.querySelector('[aria-label*="this branch"]')).toBeNull();
  });

  it('keeps a branch’s words by default and when asked', () => {
    for (const context of [undefined, 'branch' as const]) {
      const h = setup(viewAt(1), undefined, context);
      expect(branchCard(h, NEW_ELEMENT)).toHaveAccessibleName(
        'Action: Ring the family back, 1 finding, added in this branch',
      );
      expect(officialCard(h, urgent.id)).toHaveAccessibleName(
        'Decision: Decide how urgent it is, Duty nurse, changed in this branch',
      );
      h.unmount();
    }
  });
});

describe('SideBySide and the decision flow', () => {
  // Both panes carry marks, and SideBySide passes the canvases no investigations or counts
  // (DECISION-CONTRACT 6.6): no marker is drawn, and level 0 says "none".
  it.each([1, 2, 3] as const)(
    'draws no investigation marker in either pane at level %i',
    (level) => {
      setup(viewAt(level));

      expect(document.querySelectorAll('.jm-canvas')).toHaveLength(2);
      expect(document.querySelector('.jm-investigation-tag')).toBeNull();
      expect(document.querySelector('.jm-card--investigating')).toBeNull();
    },
  );

  it('says "none" for gaps and waiting decisions at level 0 in both panes', () => {
    setup(viewAt(0));

    const lines = [...document.querySelectorAll('.jm-service-summary__line')].map(
      (line) => line.textContent,
    );
    expect(lines.length).toBeGreaterThan(0);
    expect(new Set(lines)).toStrictEqual(new Set(['Gaps: none', 'Decisions waiting: none']));
  });
});

describe('SideBySide layout', () => {
  it('puts the panes next to each other on a wide screen', () => {
    const { container } = setup(viewAt(1));
    const root = container.querySelector('.jm-side-by-side');
    expect(root).not.toHaveClass('jm-side-by-side--stacked');
    expect(root).toHaveAttribute('data-layout', 'side-by-side');
    expect(matchMedia).toHaveBeenCalledWith('(max-width: 899.98px)');
  });

  it('stacks them below 900px, and follows the screen as it changes', () => {
    narrow = true;
    const { container } = setup(viewAt(1));
    const root = container.querySelector('.jm-side-by-side');
    expect(root).toHaveClass('jm-side-by-side--stacked');
    expect(root).toHaveAttribute('data-layout', 'stacked');

    resizeScreen(false);
    expect(root).not.toHaveClass('jm-side-by-side--stacked');
    resizeScreen(true);
    expect(root).toHaveClass('jm-side-by-side--stacked');
  });

  it('sits side by side where there is no matchMedia', () => {
    vi.stubGlobal('matchMedia', undefined);
    const { container } = setup(viewAt(1));
    expect(container.querySelector('.jm-side-by-side')).toHaveAttribute(
      'data-layout',
      'side-by-side',
    );
  });
});

describe('SideBySide and the view', () => {
  it('shows the shared level in both panes, each fitted to its own content', () => {
    const h = setup(viewAt(1));
    const view = h.live().view;

    expect(layerIn(h.officialPane())).toHaveAttribute('data-level', '1');
    expect(layerIn(h.branchPane())).toHaveAttribute('data-level', '1');
    const officialCamera = fittedCamera(view, official);
    const branchCamera = fittedCamera(view, branch);
    expect(layerIn(h.officialPane()).style.transform).toBe(transformOf(officialCamera));
    expect(layerIn(h.branchPane()).style.transform).toBe(transformOf(branchCamera));
    // The branch has a stage more, so it fits at another scale.
    expect(branchCamera.scale).not.toBe(officialCamera.scale);
  });

  it('follows a level and focus the parent changes, each pane fitted again', () => {
    const h = setup(viewAt(1));

    act(() => {
      h.live().setView((v) => goTo(v, official, 2, { stageId: ACCESS_CARE }));
    });

    const view = h.live().view;
    expect(view.level).toBe(2);
    for (const [pane, state] of [
      [h.officialPane(), official],
      [h.branchPane(), branch],
    ] as const) {
      expect(layerIn(pane)).toHaveAttribute('data-level', '2');
      expect(layerIn(pane).style.transform).toBe(transformOf(fittedCamera(view, state)));
      expect(nodeIn(pane, { kind: 'stage', stageId: ACCESS_CARE })).toBeInTheDocument();
    }
    // Neither pane draws the parent's transition, so it is over at once.
    expect(view.transition).toBeNull();
    expect(document.querySelector('.jm-canvas__layer--leaving')).toBeNull();
  });

  it('sends a zoom in one pane to the parent, and the other pane follows', () => {
    const h = setup(viewAt(1, { kind: 'stage', stageId: ACCESS_CARE }));
    focusOn(nodeIn(h.branchPane(), { kind: 'stage', stageId: ACCESS_CARE }));

    press('Enter');

    const view = h.live().view;
    expect(view.level).toBe(2);
    expect(view.focus.stageId).toBe(ACCESS_CARE);
    expect(view.selection).toStrictEqual({ kind: 'stage', stageId: ACCESS_CARE });
    expect(view.transition).toBeNull();
    expect(layerIn(h.officialPane())).toHaveAttribute('data-level', '2');
    expect(layerIn(h.branchPane())).toHaveAttribute('data-level', '2');
    expect(layerIn(h.officialPane()).style.transform).toBe(
      transformOf(fittedCamera(view, official)),
    );
  });

  it('marks the selection made in one pane in the other, and keeps focus in its own pane', () => {
    const h = setup(viewAt(1, { kind: 'element', elementId: firstCall.id }));
    const from = nodeIn(h.branchPane(), { kind: 'element', elementId: firstCall.id });
    focusOn(from);

    press('ArrowDown');

    const selection = h.live().view.selection;
    expect(selection).toStrictEqual({ kind: 'element', elementId: urgent.id });
    const inBranch = nodeIn(h.branchPane(), { kind: 'element', elementId: urgent.id });
    const inOfficial = nodeIn(h.officialPane(), { kind: 'element', elementId: urgent.id });
    expect(inBranch).toHaveAttribute('aria-current', 'true');
    expect(inOfficial).toHaveAttribute('aria-current', 'true');
    // The two canvases draw the same ids; focus lands on the branch pane's own node.
    expect(document.activeElement).toBe(inBranch);
  });

  it('pans only the pane the wheel is over, without changing the shared view', () => {
    const h = setup(viewAt(1));
    const before = h.live().view;
    const officialBefore = layerIn(h.officialPane()).style.transform;
    const branchBefore = layerIn(h.branchPane()).style.transform;

    fireEvent.wheel(canvasIn(h.branchPane()), { deltaX: 0, deltaY: 50 });

    expect(layerIn(h.branchPane()).style.transform).not.toBe(branchBefore);
    expect(layerIn(h.officialPane()).style.transform).toBe(officialBefore);
    expect(h.live().view).toBe(before);
  });

  it('shows a focus only the branch has at the nearest level the official version has', () => {
    const h = setup(viewAt(2));

    act(() => {
      h.live().setView((v) => goTo(v, branch, 3, { stageId: ACCESS_CARE, elementId: NEW_ELEMENT }));
    });

    expect(h.live().view.level).toBe(3);
    expect(layerIn(h.branchPane())).toHaveAttribute('data-level', '3');
    expect(nodeIn(h.branchPane(), { kind: 'element', elementId: NEW_ELEMENT })).toHaveClass(
      'jm-card--expanded',
    );
    expect(layerIn(h.officialPane())).toHaveAttribute('data-level', '2');
    expect(nodeIn(h.officialPane(), { kind: 'stage', stageId: ACCESS_CARE })).toBeInTheDocument();
  });
});

// Both canvases draw the same entities, so each pane puts its own prefix before every id, and
// every reference by id stays inside its pane.
describe('SideBySide ids', () => {
  const REFERENCES = [
    'aria-labelledby',
    'aria-describedby',
    'aria-controls',
    'aria-activedescendant',
  ];

  it('uses one prefix per pane', () => {
    expect(PANE_ID_PREFIXES).toStrictEqual({ official: 'official-', branch: 'branch-' });
  });

  it.each([0, 1, 2, 3] as const)(
    'has no id twice anywhere in the document at level %i',
    (level) => {
      setup(viewAt(level));

      const ids = [...document.querySelectorAll('[id]')].map((item) => item.id);
      expect(ids.length).toBeGreaterThan(5);
      const repeated = ids.filter((id, index) => ids.indexOf(id) !== index);
      expect(repeated).toStrictEqual([]);
    },
  );

  it.each([0, 1, 2, 3] as const)(
    'starts every id in a pane with that pane’s prefix at level %i',
    (level) => {
      const h = setup(viewAt(level));

      for (const [pane, prefix] of [
        [h.officialPane(), PANE_ID_PREFIXES.official],
        [h.branchPane(), PANE_ID_PREFIXES.branch],
      ] as const) {
        const ids = [pane, ...pane.querySelectorAll('[id]')]
          .map((item) => item.id)
          .filter((id) => id !== '');
        expect(ids.length).toBeGreaterThan(2);
        for (const id of ids) {
          expect(id.startsWith(prefix)).toBe(true);
        }
      }
    },
  );

  it.each([0, 1, 2, 3] as const)(
    'resolves every reference by id inside the same pane at level %i',
    (level) => {
      const h = setup(viewAt(level));

      for (const pane of [h.officialPane(), h.branchPane()]) {
        const holders = [pane, ...pane.querySelectorAll('*')];
        const references: string[] = [];
        for (const holder of holders) {
          for (const attribute of REFERENCES) {
            const value = holder.getAttribute(attribute);
            if (value !== null) {
              references.push(...value.split(/\s+/).filter((id) => id !== ''));
            }
          }
          // The connectors' arrowheads, referenced as url(#id).
          const marker = /^url\(#(.+)\)$/.exec(holder.getAttribute('marker-end') ?? '');
          if (marker?.[1] !== undefined) {
            references.push(marker[1]);
          }
        }
        // The pane's name and the canvas's description at least; arrowheads at levels 1 to 3.
        expect(references.length).toBeGreaterThanOrEqual(level === 0 ? 2 : 3);
        for (const id of references) {
          const target = document.getElementById(id);
          expect(target, `${id} resolves`).not.toBeNull();
          expect(pane.contains(target), `${id} is inside its pane`).toBe(true);
        }
      }
    },
  );

  it('keeps the single canvas’s ids as they were', () => {
    const h = setup(viewAt(1));
    // The same stage in each pane, under each pane's prefix, and nowhere without one.
    expect(document.getElementById(`official-jm-stage-${ACCESS_CARE}`)).not.toBeNull();
    expect(document.getElementById(`branch-jm-stage-${ACCESS_CARE}`)).not.toBeNull();
    expect(document.getElementById(`jm-stage-${ACCESS_CARE}`)).toBeNull();
    expect(nodeIn(h.officialPane(), { kind: 'stage', stageId: ACCESS_CARE }).id).toBe(
      `official-jm-stage-${ACCESS_CARE}`,
    );
    expect(entityDomId({ kind: 'stage', stageId: ACCESS_CARE })).toBe(`jm-stage-${ACCESS_CARE}`);
  });
});
