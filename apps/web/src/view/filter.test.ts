import type {
  Element,
  GridLayout,
  Id,
  JourneySnapshot,
  StepStatus,
  WorkspaceState,
} from '@journeymapper/model';
import { describe, expect, it } from 'vitest';

import { seedWorkspace } from '../test/seed-state';
import {
  goTo,
  hiddenStatuses,
  initialView,
  isHiddenBy,
  levelLayout,
  reconcile,
  select,
  setStatusFilter,
  shownSnapshot,
  STATUS_FILTER_HIDES,
  STATUS_FILTER_LABELS,
  STATUS_FILTERS,
} from './index';
import type { Level, StatusFilter, ViewState } from './index';
import { isHiddenElement } from './filter';

// The status filter (VISUAL-CONTRACT 5.3): which steps it hides, the layouts it gives, and how the
// view gives way when a step it hides was selected or focused.

const seed = seedWorkspace();
const service = Object.values(seed.services)[0];
const frailtyId = service?.journeyIds[0] ?? '';
const VIEWPORT = { width: 1280, height: 800 };

function titled(snapshot: JourneySnapshot, title: string): Element {
  const element = Object.values(snapshot.elements).find((candidate) => candidate.title === title);
  if (element === undefined) throw new Error(`Expected the step "${title}".`);
  return element;
}

/** The seed with these steps of the frailty journey given these statuses. */
function withStatuses(
  state: WorkspaceState,
  statuses: Readonly<Record<string, StepStatus>>,
): WorkspaceState {
  const journey = state.journeys[frailtyId];
  if (journey === undefined) throw new Error('Expected the frailty journey.');
  const elements = { ...journey.draft.elements };
  for (const [title, status] of Object.entries(statuses)) {
    const element = titled(journey.draft, title);
    elements[element.id] = { ...element, status };
  }
  return {
    ...state,
    journeys: {
      ...state.journeys,
      [frailtyId]: { ...journey, draft: { ...journey.draft, elements } },
    },
  };
}

const PLANNED = 'Check medicines at home';
const RETIRED = 'Book transport to the clinic';
const PROPOSED = 'Decide how urgent it is';
const BUILT = 'Take the first call';
// The seed's own planned step: the filter that hides planned steps hides it as well.
const SEED_PLANNED = 'One number to ring, day and night';
// "Open the shared care record" has a detail page, so it can be the focus at level 4.
const WITH_DETAIL = 'Open the shared care record';
const state = withStatuses(seed, {
  [PLANNED]: 'planned',
  [RETIRED]: 'retired',
  [PROPOSED]: 'proposed',
  [BUILT]: 'built',
});
const draft = state.journeys[frailtyId]?.draft as JourneySnapshot;
const idOf = (title: string): Id => titled(draft, title).id;

function viewAt(level: Level, elementTitle?: string, filter?: StatusFilter): ViewState {
  const element = elementTitle === undefined ? undefined : titled(draft, elementTitle);
  const view = initialView(
    state,
    {
      level,
      serviceId: service?.id ?? '',
      journeyId: frailtyId,
      ...(element === undefined ? {} : { stageId: element.stageId, elementId: element.id }),
    },
    VIEWPORT,
  );
  expect(view.level).toBe(level);
  return filter === undefined ? view : { ...view, filter };
}

function cardIds(layout: GridLayout): Id[] {
  return layout.cards.map((card) => card.elementId);
}
function gridOf(view: ViewState, filter?: StatusFilter): GridLayout {
  const layout = levelLayout(state, view.level, view.focus, filter);
  if (layout === null || !('layout' in layout) || !('cards' in layout.layout)) {
    throw new Error('Expected a grid layout.');
  }
  return layout.layout;
}

describe('the filters', () => {
  it('lists three in the menu’s order, with their words', () => {
    expect(STATUS_FILTERS).toStrictEqual(['everything', 'todayAndPlanned', 'today']);
    expect(STATUS_FILTER_LABELS).toStrictEqual({
      everything: 'Everything',
      todayAndPlanned: 'Today and planned',
      today: 'Today',
    });
  });

  it('hides nothing, the retired steps, or everything not in use today', () => {
    expect(STATUS_FILTER_HIDES).toStrictEqual({
      everything: [],
      todayAndPlanned: ['retired'],
      today: ['proposed', 'planned', 'retired'],
    });
    expect(hiddenStatuses(undefined)).toBeUndefined();
    expect(hiddenStatuses('everything')).toBeUndefined();
    expect(hiddenStatuses('todayAndPlanned')).toStrictEqual(['retired']);
    expect(hiddenStatuses('today')).toStrictEqual(['proposed', 'planned', 'retired']);
  });

  it.each([
    ['live', [false, false, false]],
    ['built', [false, false, false]],
    ['atRisk', [false, false, false]],
    ['proposed', [false, false, true]],
    ['planned', [false, false, true]],
    ['retired', [false, true, true]],
  ] as const)('hides a %s step by each filter as it says', (status, hidden) => {
    expect(STATUS_FILTERS.map((filter) => isHiddenBy(filter, { status }))).toStrictEqual(hidden);
  });

  it('never hides a step without a status, which is live, nor one it doesn’t know', () => {
    for (const filter of [undefined, ...STATUS_FILTERS]) {
      expect(isHiddenBy(filter, {})).toBe(false);
      expect(isHiddenElement(draft, 'not-a-step', filter)).toBe(false);
    }
    expect(isHiddenElement(draft, idOf(RETIRED), 'todayAndPlanned')).toBe(true);
    expect(isHiddenElement(draft, idOf(RETIRED), undefined)).toBe(false);
  });
});

describe('shownSnapshot', () => {
  it('is the same snapshot when nothing is hidden', () => {
    expect(shownSnapshot(draft, undefined)).toBe(draft);
    expect(shownSnapshot(draft, 'everything')).toBe(draft);
    // The seed has a planned step but nothing retired, so 'today' hides it and the other filter
    // leaves the seed alone.
    const plain = seed.journeys[frailtyId]?.draft as JourneySnapshot;
    expect(shownSnapshot(plain, 'todayAndPlanned')).toBe(plain);
    expect(shownSnapshot(plain, 'today')).not.toBe(plain);
  });

  it('leaves out the hidden steps and the links that touch them, and changes nothing else', () => {
    const before = structuredClone(draft);
    const shown = shownSnapshot(draft, 'today');

    const gone = [PLANNED, RETIRED, PROPOSED, SEED_PLANNED].map(idOf);
    expect(Object.keys(shown.elements).toSorted()).toStrictEqual(
      Object.keys(draft.elements)
        .filter((id) => !gone.includes(id))
        .toSorted(),
    );
    const touching = Object.values(draft.links).filter(
      (link) => gone.includes(link.from) || gone.includes(link.to),
    );
    expect(touching.length).toBeGreaterThan(0);
    expect(Object.keys(shown.links)).toHaveLength(
      Object.keys(draft.links).length - touching.length,
    );
    expect(shown.stages).toBe(draft.stages);
    expect(shown.lanes).toBe(draft.lanes);
    expect(draft).toStrictEqual(before);
  });
});

describe('levelLayout with a filter', () => {
  it('leaves the hidden steps out of the grid at levels 1 to 3', () => {
    for (const level of [1, 2, 3] as const) {
      const view = viewAt(level, PLANNED);
      const all = cardIds(gridOf(view));
      const today = cardIds(gridOf(view, 'today'));
      expect(all).toContain(idOf(PLANNED));
      expect(today).not.toContain(idOf(PLANNED));
      if (level === 1) {
        expect(all).toContain(idOf(RETIRED));
        expect(cardIds(gridOf(view, 'todayAndPlanned'))).not.toContain(idOf(RETIRED));
        expect(cardIds(gridOf(view, 'todayAndPlanned'))).toContain(idOf(PLANNED));
        expect(today).toContain(idOf(BUILT));
      }
    }
  });

  it('caches by the filter, and gives everything’s layout for no filter', () => {
    const view = viewAt(1);
    const all = levelLayout(state, 1, view.focus);
    expect(levelLayout(state, 1, view.focus, 'everything')).toBe(all);
    expect(levelLayout(state, 1, view.focus, 'today')).toBe(
      levelLayout(state, 1, view.focus, 'today'),
    );
    expect(levelLayout(state, 1, view.focus, 'today')).not.toBe(all);
    expect(levelLayout(state, 1, view.focus, 'today')).not.toBe(
      levelLayout(state, 1, view.focus, 'todayAndPlanned'),
    );
  });

  it('shows everything at level 0 and in a step’s detail at level 4', () => {
    const service0 = viewAt(0);
    expect(levelLayout(state, 0, service0.focus, 'today')).toBe(
      levelLayout(state, 0, service0.focus),
    );
    const detail = viewAt(4, WITH_DETAIL);
    expect(levelLayout(state, 4, detail.focus, 'today')).toBe(levelLayout(state, 4, detail.focus));
  });
});

describe('setStatusFilter', () => {
  it('is the same view for the filter it already has', () => {
    const view = viewAt(1);
    expect(setStatusFilter(view, state, 'everything')).toBe(view);
    const today = setStatusFilter(view, state, 'today');
    expect(setStatusFilter(today, state, 'today')).toBe(today);
  });

  it('keeps the filter in the view, with no key for everything, and the camera where it was', () => {
    const view = viewAt(1);
    const today = setStatusFilter(view, state, 'today');
    expect(today.filter).toBe('today');
    expect(today.camera).toStrictEqual(view.camera);
    expect(today.level).toBe(1);
    const back = setStatusFilter(today, state, 'everything');
    expect('filter' in back).toBe(false);
    expect(back.camera).toStrictEqual(view.camera);
  });

  it('keeps a selected step it shows', () => {
    const view = { ...viewAt(1), selection: { kind: 'element' as const, elementId: idOf(BUILT) } };
    expect(setStatusFilter(view, state, 'today').selection).toStrictEqual(view.selection);
  });

  it('gives way to its cell for a selected step it hides', () => {
    const planned = titled(draft, PLANNED);
    const view = {
      ...viewAt(1),
      selection: { kind: 'element' as const, elementId: planned.id },
    };
    expect(setStatusFilter(view, state, 'todayAndPlanned').selection).toStrictEqual(view.selection);
    expect(setStatusFilter(view, state, 'today').selection).toStrictEqual({
      kind: 'cell',
      stageId: planned.stageId,
      laneId: planned.laneId,
    });
  });

  it.each([3, 4] as const)(
    'shows the stage at level 2, the step’s cell selected, for a focus step it hides at level %i',
    (level) => {
      const statuses = withStatuses(state, { [WITH_DETAIL]: 'planned' });
      const element = titled(statuses.journeys[frailtyId]?.draft as JourneySnapshot, WITH_DETAIL);
      const view = initialView(
        statuses,
        {
          level,
          serviceId: service?.id ?? '',
          journeyId: frailtyId,
          stageId: element.stageId,
          elementId: element.id,
        },
        VIEWPORT,
      );
      expect(view.level).toBe(level);

      const today = setStatusFilter(view, statuses, 'today');

      expect(today.level).toBe(2);
      expect(today.focus.stageId).toBe(element.stageId);
      expect(today.selection).toStrictEqual({
        kind: 'cell',
        stageId: element.stageId,
        laneId: element.laneId,
      });
      expect(today.filter).toBe('today');
    },
  );
});

describe('going to and selecting a step the filter hides', () => {
  it('shows everything again to go to it, and keeps the filter for one it shows', () => {
    const view = setStatusFilter(viewAt(1), state, 'today');

    const hidden = goTo(view, state, 3, {
      stageId: titled(draft, PLANNED).stageId,
      elementId: idOf(PLANNED),
    });
    expect(hidden.level).toBe(3);
    expect(hidden.focus.elementId).toBe(idOf(PLANNED));
    expect('filter' in hidden).toBe(false);

    const shown = goTo(view, state, 3, {
      stageId: titled(draft, BUILT).stageId,
      elementId: idOf(BUILT),
    });
    expect(shown.focus.elementId).toBe(idOf(BUILT));
    expect(shown.filter).toBe('today');
    // A level with no step to focus keeps it too.
    expect(goTo(view, state, 0, {}).filter).toBe('today');
  });

  it('shows everything again to select it, and keeps the filter for one it shows', () => {
    const view = setStatusFilter(viewAt(1), state, 'today');

    const hidden = select(view, state, { kind: 'element', elementId: idOf(RETIRED) });
    expect(hidden.selection).toStrictEqual({ kind: 'element', elementId: idOf(RETIRED) });
    expect('filter' in hidden).toBe(false);

    const shown = select(view, state, { kind: 'element', elementId: idOf(BUILT) });
    expect(shown.selection).toStrictEqual({ kind: 'element', elementId: idOf(BUILT) });
    expect(shown.filter).toBe('today');
  });
});

describe('reconcile with a filter', () => {
  it('gives way to the cell of a selected step whose new status the filter hides', () => {
    const built = titled(draft, BUILT);
    const view = {
      ...setStatusFilter(viewAt(1), state, 'today'),
      selection: { kind: 'element' as const, elementId: built.id },
    };
    const next = withStatuses(state, { [BUILT]: 'proposed' });

    const reconciled = reconcile(view, next, state);

    expect(reconciled.selection).toStrictEqual({
      kind: 'cell',
      stageId: built.stageId,
      laneId: built.laneId,
    });
    expect(reconciled.filter).toBe('today');
  });

  it('keeps the selection of a step it hides once the filter shows everything', () => {
    const planned = titled(draft, PLANNED);
    const view = { ...viewAt(1), selection: { kind: 'element' as const, elementId: planned.id } };
    expect(reconcile(view, state, state).selection).toStrictEqual(view.selection);
  });
});
