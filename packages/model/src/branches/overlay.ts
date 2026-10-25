import { diffSnapshots, isEmptyDiff } from '../diff.js';
import type { Changed, SnapshotDiff } from '../diff.js';
import { derivedId } from '../ids-derived.js';
import {
  cellElementIds,
  insertAt,
  pictureCastIds,
  renumberOrder,
  renumberSlots,
} from '../snapshot.js';
import type { DetailPage, Element, Id, JourneySnapshot, Link } from '../types.js';

// The branch overlay (BRANCH-CONTRACT 2.5, decision B51): the view model that draws a branch over
// its base version. `display` is the branch's state plus what it took away, put back where it was
// in the base, so the canvas draws it with its usual renderers; `marks` say what each item is.
//
// - Removed stages and lanes go back first, so every base cell exists again: walking the base
//   order, each goes in at min(its base order, the current count). Orders are then renumbered,
//   and the journey's `stageIds` and `laneIds` follow.
// - Removed elements go back into their base cell, keeping their own fields, `detailIds` included.
//   Their detail pages go back with them, so every element still lists exactly its pages.
// - A moved element stays at its new place, and a ghost stands at its base place. The ghost is
//   built from the base element: its title, type, stage, lane, owner role and freshness, with no
//   description, links, agent, detail pages or child journey. One exception: a ghost of an agent
//   task keeps its agent binding, because invariant 7 says an agent task always has one, and the
//   display must pass the invariants.
// - In each base cell, removed elements and ghosts go in by base slot ascending, each at min(its
//   base slot, the current count), after the branch's own elements in slot order. Slots are then
//   renumbered.
// - Removed links go back when both their ends are in the display.
// - M8: a removed touchpoint or cast member goes back when a removed element that goes back
//   places it or pictures them, so every element in the display still names only what exists,
//   and is marked removed. Like a returning link, a returning touchpoint may share a name with
//   one the branch added.
//
// Pure: no clock, no randomness, no I/O, and the inputs are never mutated. The display shares
// unchanged objects with `after` and `base`.

// --- Types -------------------------------------------------------------------------------------

/** What each item in an overlay's display is. */
export interface OverlayMarks {
  /** Stages, lanes, elements and links the branch adds. */
  added: ReadonlySet<Id>;
  /**
   * Stages, lanes, elements and links the branch removes, put back in the display, and the
   * touchpoints and cast members that go back with them (M8).
   */
  removed: ReadonlySet<Id>;
  /** Stages, lanes, elements and links with field changes, and the journey when anything changed. */
  changed: ReadonlySet<Id>;
  /** Elements at their new place, and stages and lanes that moved. */
  moved: ReadonlySet<Id>;
  /** Ghost id → the moved element it stands for. */
  ghosts: ReadonlyMap<Id, Id>;
}

/** A branch drawn over its base: the display, its marks, and the diff they come from. */
export interface Overlay {
  display: JourneySnapshot;
  marks: OverlayMarks;
  diff: SnapshotDiff;
}

// --- Public API --------------------------------------------------------------------------------

/** Draws `after` (a branch's state) over `base` (its version): `after` plus ghosts, with marks. */
export function branchOverlay(base: JourneySnapshot, after: JourneySnapshot): Overlay {
  const diff = diffSnapshots(base, after);

  // Stages and lanes first, so every base cell exists before elements go back into it.
  const stageIds = withReturning(
    after.journey.stageIds,
    diff.stages.removed,
    (stage) => stage.order,
  );
  const laneIds = withReturning(after.journey.laneIds, diff.lanes.removed, (lane) => lane.order);
  const stages = renumberOrder({ ...after.stages, ...byId(diff.stages.removed) }, stageIds);
  const lanes = renumberOrder({ ...after.lanes, ...byId(diff.lanes.removed) }, laneIds);

  const ghosts = diff.elements.moved.flatMap(({ id }) => {
    const element = base.elements[id];
    return element === undefined ? [] : [{ ghost: ghostOf(element), of: id }];
  });
  const returning = [...diff.elements.removed, ...ghosts.map(({ ghost }) => ghost)];
  const elements = placeInBaseCells(
    { ...after.elements, ...byId(returning) },
    after.elements,
    returning,
  );

  const links = diff.links.removed.filter(
    (link) => elements[link.from] !== undefined && elements[link.to] !== undefined,
  );
  const removedElementIds = new Set(diff.elements.removed.map((element) => element.id));
  const pages = diff.detailPages.removed.filter((page) => removedElementIds.has(page.elementId));

  const placed = new Set(diff.elements.removed.flatMap((element) => element.touchpointIds ?? []));
  const pictured = new Set(
    diff.elements.removed.flatMap((element) => pictureCastIds(element.picture)),
  );
  const touchpoints = diff.touchpoints.removed.filter((touchpoint) => placed.has(touchpoint.id));
  const cast = diff.cast.removed.filter((member) => pictured.has(member.id));

  const display: JourneySnapshot = {
    ...after,
    journey: { ...after.journey, stageIds, laneIds },
    stages,
    lanes,
    elements,
    links: { ...after.links, ...byId<Link>(links) },
    detailPages: { ...after.detailPages, ...byId<DetailPage>(pages) },
    ...(touchpoints.length === 0
      ? {}
      : { touchpoints: { ...after.touchpoints, ...byId(touchpoints) } }),
    ...(cast.length === 0 ? {} : { cast: { ...after.cast, ...byId(cast) } }),
  };

  const marks: OverlayMarks = {
    added: idSet([
      ...diff.stages.added,
      ...diff.lanes.added,
      ...diff.elements.added,
      ...diff.links.added,
    ]),
    removed: idSet([
      ...diff.stages.removed,
      ...diff.lanes.removed,
      ...diff.elements.removed,
      ...links,
      ...touchpoints,
      ...cast,
    ]),
    changed: idSet([
      ...(isEmptyDiff(diff) ? [] : [after.journey]),
      ...diff.stages.changed,
      ...diff.lanes.changed,
      ...diff.elements.changed.filter((change) => !onlyFreshness(change)),
      ...diff.links.changed,
    ]),
    moved: idSet([...diff.stages.moved, ...diff.lanes.moved, ...diff.elements.moved]),
    ghosts: new Map(ghosts.map(({ ghost, of }) => [ghost.id, of])),
  };

  return { display, marks, diff };
}

// --- Ghosts ------------------------------------------------------------------------------------

/**
 * The ghost of a moved element, at its base place: the base element's title, type, stage, lane,
 * slot, owner role and freshness. No description, links, detail pages or child journey, and no
 * agent unless it's an agent task (invariant 7).
 */
function ghostOf(element: Element): Element {
  return {
    id: derivedId(`ghost:${element.id}`),
    stageId: element.stageId,
    laneId: element.laneId,
    slot: element.slot,
    type: element.type,
    title: element.title,
    ...(element.ownerRole === undefined ? {} : { ownerRole: element.ownerRole }),
    freshness: element.freshness,
    ...(element.type === 'agentTask' && element.agent !== undefined
      ? { agent: element.agent }
      : {}),
  };
}

// --- Putting things back -----------------------------------------------------------------------

/**
 * `afterIds` with each returning item inserted at min(its base position, the current count),
 * walking the returning items by base position (then id, which a valid base never needs).
 */
function withReturning<T extends { id: Id }>(
  afterIds: readonly Id[],
  returning: readonly T[],
  basePosition: (item: T) => number,
): Id[] {
  let ids = [...afterIds];
  const walk = [...returning].sort(
    (a, b) => basePosition(a) - basePosition(b) || compareStrings(a.id, b.id),
  );
  for (const item of walk) {
    ids = insertAt(ids, Math.min(basePosition(item), ids.length), item.id);
  }
  return ids;
}

/**
 * Puts removed elements and ghosts (`returning`, which carry their base cell and slot) into their
 * cells: in each cell, the branch's own elements in slot order, then each returning element by
 * base slot ascending. Slots in those cells are renumbered; other cells are left as they are.
 */
function placeInBaseCells(
  elements: Readonly<Record<Id, Element>>,
  afterElements: Readonly<Record<Id, Element>>,
  returning: readonly Element[],
): Record<Id, Element> {
  const byCell = new Map<string, Element[]>();
  for (const element of returning) {
    const key = cellKey(element);
    const cell = byCell.get(key);
    if (cell === undefined) {
      byCell.set(key, [element]);
    } else {
      cell.push(element);
    }
  }

  let result = { ...elements };
  for (const cell of byCell.values()) {
    const first = cell[0];
    if (first === undefined) {
      continue;
    }
    const ordered = withReturning(
      cellElementIds(afterElements, first.stageId, first.laneId),
      cell,
      (element) => element.slot,
    );
    result = renumberSlots(result, ordered);
  }
  return result;
}

// --- Helpers -----------------------------------------------------------------------------------

/** True when an element change touches only `freshness`: verifying isn't a difference to mark. */
function onlyFreshness(change: Changed<Element>): boolean {
  return change.fields.every(({ field }) => field === 'freshness');
}

function byId<T extends { id: Id }>(items: readonly T[]): Record<Id, T> {
  return Object.fromEntries(items.map((item) => [item.id, item]));
}

function idSet(items: readonly { id: Id }[]): Set<Id> {
  return new Set(items.map(({ id }) => id));
}

function cellKey(element: Element): string {
  return JSON.stringify([element.stageId, element.laneId]);
}

/** Code-unit order, so the result never depends on the locale. */
function compareStrings(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
}
