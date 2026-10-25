import {
  detailEntityRect,
  gridEntityRect,
  hitTestDetail,
  hitTestGrid,
  hitTestService,
  layoutDetail,
  layoutGrid,
  layoutService,
  LEVEL_METRICS,
  serviceEntityRect,
} from '@journeymapper/model';
import type {
  DetailLayout,
  GridLayout,
  GridLayoutOptions,
  Id,
  JourneySnapshot,
  LayoutEntity,
  Point,
  Rect,
  ServiceLayout,
  WorkspaceState,
} from '@journeymapper/model';

import { hiddenStatuses } from './filter';
import type { StatusFilter } from './filter';

// The zoom levels and their layouts (docs/APP-CONTRACT.md section 7.1): level 0 is the service,
// level 1 the whole journey, level 2 the focus stage, level 3 the focus stage with the focus
// element's card expanded, and level 4 that element's detail (docs/DEPTH-CONTRACT.md section
// 6.1). Pure, apart from a small cache of layouts.

/** 0 service, 1 journey, 2 stage, 3 element, 4 the element's detail. */
export type Level = 0 | 1 | 2 | 3 | 4;

/**
 * What a level is about. Level 0 needs `serviceId`, level 1 adds `journeyId`, level 2 `stageId`
 * and level 3 `elementId`; level 4 uses level 3's fields. The fields a level doesn't use are
 * `null`.
 */
export interface Focus {
  serviceId: Id | null;
  journeyId: Id | null;
  stageId: Id | null;
  elementId: Id | null;
}

/** The scales each level's camera may take, ends included. */
export const SCALE_RANGE: Record<Level, { min: number; max: number }> = Object.freeze({
  0: Object.freeze({ min: 0.5, max: 2 }),
  1: Object.freeze({ min: 0.4, max: 2 }),
  2: Object.freeze({ min: 0.5, max: 2 }),
  3: Object.freeze({ min: 0.5, max: 2 }),
  4: Object.freeze({ min: 0.5, max: 2 }),
});

/**
 * A level's layout: the service's at level 0, the focus journey's grid at levels 1 to 3, and the
 * focus element's detail at level 4.
 */
export type LevelLayout =
  | { level: 0; serviceId: Id; layout: ServiceLayout }
  | { level: 1 | 2 | 3; journeyId: Id; layout: GridLayout }
  | { level: 4; journeyId: Id; elementId: Id; layout: DetailLayout };

// --- The cache ---------------------------------------------------------------------------------

// The canvas asks for the same layout on every render, so recent layouts are kept. An entry
// matches only when its key matches and every input it was built from is the very same object,
// so a new snapshot (or service) always gets a new layout and never an older one. Level 4 keeps
// `null` too, for an element without detail: the view asks that whenever it might zoom in.

const CACHE_SIZE = 16;

interface CacheEntry {
  key: string;
  inputs: readonly unknown[];
  value: LevelLayout | null;
}

/** Most recently used first. */
const cache: CacheEntry[] = [];

function sameInputs(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

function cached(
  key: string,
  inputs: readonly unknown[],
  build: () => LevelLayout | null,
): LevelLayout | null {
  const index = cache.findIndex((entry) => entry.key === key && sameInputs(entry.inputs, inputs));
  const hit = index === -1 ? undefined : cache[index];
  if (hit !== undefined) {
    if (index > 0) {
      cache.splice(index, 1);
      cache.unshift(hit);
    }
    return hit.value;
  }
  const value = build();
  // An entry with the same key was built from older inputs; drop it rather than keep it alive.
  const stale = cache.findIndex((entry) => entry.key === key);
  if (stale !== -1) {
    cache.splice(stale, 1);
  }
  cache.unshift({ key, inputs, value });
  if (cache.length > CACHE_SIZE) {
    cache.pop();
  }
  return value;
}

// --- Layouts -----------------------------------------------------------------------------------

/** The draft of the focus journey, when there is one. */
export function focusSnapshot(state: WorkspaceState, focus: Focus): JourneySnapshot | undefined {
  return focus.journeyId === null ? undefined : state.journeys[focus.journeyId]?.draft;
}

/**
 * The layout of a level for a focus, with `LEVEL_METRICS`: level 0 lays out the focus service's
 * journeys, level 1 the whole focus journey, level 2 the focus stage only, level 3 the focus
 * stage with the focus element expanded, and level 4 the focus element's detail, with its child
 * journey's draft when it has one that exists. `null` when the focus doesn't name what the level
 * needs in `state`: a service, a journey, a stage of that journey, or an element of that stage;
 * and at level 4 when the element has neither detail pages nor a child journey. Cached by the
 * snapshots' identity, the level, the focus and the filter.
 *
 * `filter` (VISUAL-CONTRACT 5.3) leaves the steps it hides out of the grid at levels 1 to 3; the
 * service at level 0 and a step's detail at level 4 show everything. No filter is `everything`.
 */
export function levelLayout(
  state: WorkspaceState,
  level: Level,
  focus: Focus,
  filter?: StatusFilter,
): LevelLayout | null {
  if (level === 0) {
    const serviceId = focus.serviceId;
    const service = serviceId === null ? undefined : state.services[serviceId];
    if (serviceId === null || service === undefined) {
      return null;
    }
    const drafts = service.journeyIds.flatMap((journeyId) => {
      const journey = state.journeys[journeyId];
      return journey === undefined ? [] : [journey.draft];
    });
    return cached(`0|${serviceId}`, [service, ...drafts], () => ({
      level: 0,
      serviceId,
      layout: layoutService(
        drafts.map((draft) => draft.journey),
        LEVEL_METRICS[0],
      ),
    }));
  }

  const journeyId = focus.journeyId;
  const snapshot = focusSnapshot(state, focus);
  if (journeyId === null || snapshot === undefined) {
    return null;
  }
  // The filter's statuses, for the grid levels' options and their cache keys.
  const hide = hiddenStatuses(filter);
  const hidden: Pick<GridLayoutOptions, 'hide'> = hide === undefined ? {} : { hide: [...hide] };
  const hideKey = hide === undefined ? '' : `|${hide.join(',')}`;
  if (level === 1) {
    return cached(`1|${journeyId}${hideKey}`, [snapshot], () => ({
      level: 1,
      journeyId,
      layout: layoutGrid(snapshot, { metrics: LEVEL_METRICS[1], ...hidden }),
    }));
  }

  const stageId = focus.stageId;
  if (stageId === null || snapshot.stages[stageId] === undefined) {
    return null;
  }
  if (level === 2) {
    return cached(`2|${journeyId}|${stageId}${hideKey}`, [snapshot], () => ({
      level: 2,
      journeyId,
      layout: layoutGrid(snapshot, { metrics: LEVEL_METRICS[2], stageIds: [stageId], ...hidden }),
    }));
  }

  const elementId = focus.elementId;
  const element = elementId === null ? undefined : snapshot.elements[elementId];
  if (elementId === null || element?.stageId !== stageId) {
    return null;
  }
  if (level === 3) {
    return cached(`3|${journeyId}|${stageId}|${elementId}${hideKey}`, [snapshot], () => ({
      level: 3,
      journeyId,
      layout: layoutGrid(snapshot, {
        metrics: LEVEL_METRICS[3],
        stageIds: [stageId],
        expandedElementId: elementId,
        ...hidden,
      }),
    }));
  }

  const childId = element.childJourneyId;
  const child = childId === undefined ? undefined : state.journeys[childId]?.draft;
  return cached(`4|${journeyId}|${stageId}|${elementId}`, [snapshot, child], () => {
    const layout = layoutDetail(snapshot, elementId, child);
    return layout === null ? null : { level: 4, journeyId, elementId, layout };
  });
}

// --- Internal helpers for the view modules ----------------------------------------------------

/**
 * The world rect of an entity in a level's layout, or `null` when the level doesn't show it. At
 * level 4 only the focus element is shown, and its rect is the whole detail's bounds.
 */
export function levelEntityRect(layout: LevelLayout, entity: LayoutEntity): Rect | null {
  switch (layout.level) {
    case 0:
      return serviceEntityRect(layout.layout, entity);
    case 4:
      return detailEntityRect(layout.layout, entity);
    default:
      return gridEntityRect(layout.layout, entity);
  }
}

/**
 * The deepest entity at a world point of a level's layout, or `null` over nothing. At level 4 it
 * is the focus element anywhere inside the detail's bounds.
 */
export function levelHitTest(layout: LevelLayout, point: Point): LayoutEntity | null {
  switch (layout.level) {
    case 0:
      return hitTestService(layout.layout, point);
    case 4:
      return hitTestDetail(layout.layout, point);
    default:
      return hitTestGrid(layout.layout, point);
  }
}
