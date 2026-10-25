import { withoutDetailIds } from './apply/elements.js';
import { diffSnapshots } from './diff.js';
import type { Changed, SnapshotDiff } from './diff.js';
import { capitalize, describeEntity } from './errors.js';
import type { CommandOf } from './schemas/commands.js';
import {
  canonical,
  deepEqual,
  findById,
  findCastMember,
  findTouchpoint,
  foldName,
  orderedCast,
  orderedTouchpoints,
  pictureCastIds,
  sortById,
  sortByPosition,
} from './snapshot.js';
import type {
  CastMember,
  Command,
  DetailPage,
  Element,
  HardLimit,
  Id,
  Journey,
  JourneySnapshot,
  Lane,
  Outcome,
  Purpose,
  Source,
  Stage,
  Touchpoint,
} from './types.js';

// Diff to commands (contract section 8, decisions B8 and B12): the blueprint commands that turn
// `before` into `after`, so a branch can be rebuilt from its diff against its base.
//
// The list comes in an order where every command is valid at the point it's applied:
//
//  1. Removals, innermost first: links, detail pages, sources, outcomes, hard limits (or the
//     whole purpose), then elements. Things that must be re-created go here too: a link, outcome
//     or hard limit whose fields changed (none of them has an update command), and a page or a
//     source that moves to another element or out of order. Whatever goes with a removed element
//     (its links, pages and sources) gets no command of its own. Last, a touchpoint or cast
//     member that goes and whose id `after` uses for something else (M8): first the steps that
//     outlive this step and still use it let go of it, then it goes.
//  1b. The touchpoint registry and the cast (M8): touchpoints renamed and changed, then the new
//     ones added; cast members changed, then the new ones added. Names are unique ignoring case
//     at every point: a touchpoint that goes later steps aside under a name nothing else has if
//     a touchpoint of `after` takes its name, and a rename onto a name another touchpoint is
//     giving up goes through such a name too.
//  2. Stages and lanes in their target order, then stage names and intended outcomes.
//  3. Elements. An agent task that stops being one changes type first, so it may leave its agent
//     lane. Then every cell is filled in slot order with `addElement` (which brings the element's
//     sources with it, D38) or `moveElement`, and then each element gets its fields, freshness,
//     agent binding and child journey. A binding is set before an element becomes an agent task,
//     and removed only once it has stopped being one.
//  4. The stages and lanes that go, with `cascade: true`. They go this late so that elements
//     which outlive them (merging two stages, say) are moved out first, not re-created. What
//     goes with them (their other elements, those elements' links and pages, a stage's
//     outcomes) gets no command of its own.
//  5. The purpose's text, outcomes and their metric ids, detail pages, the sources of the
//     elements that stayed (D38), hard limits, the links, which need both their elements, and
//     last the touchpoints and cast members that go (M8), once no step uses them.
//
// One catch with step 4: until then, the ids it frees are still taken. If `after` uses such an
// id for a stage, lane, element, touchpoint or cast member (all added before step 4), the thing
// holding it goes in step 1 instead. For a removed stage or lane, that's the stage or lane with all it holds, and its
// elements that `after` still has are added back in step 3. Otherwise it's just that element,
// link, page or outcome. The same goes for a source on an element that goes in step 4 whose id
// an element added in step 3 carries: that source alone goes in step 1. This only happens when
// ids are reused, or a source moves to a new element.
//
// Putting a list in order (stages, lanes, a cell's elements, an element's pages, an outcome's
// metric ids, the hard limits) leaves a longest run of items that are already in the right
// relative order where they are, and places each of the others straight after its predecessor
// in the target order. Stages, lanes and elements have move commands. Pages, sources, metric ids
// and hard limits don't, so the ones out of order are removed in step 1 and added back at their
// index.
//
// Pure: no clock, no I/O, and the inputs are never mutated. Entity payloads are copies.

/**
 * The blueprint commands that rebuild `after` from `before`: whenever commands can reach
 * `after`, `applyAll(before, diffToCommands(before, after), actor)` succeeds and gives a snapshot
 * deep equal to `after`. Equal snapshots give an empty list.
 *
 * Throws an `Error` with a plain message when `after` differs in something no command can
 * change: the journey's id, service, name, gap threshold or official version, or a lane's name
 * or kind.
 */
export function diffToCommands(before: JourneySnapshot, after: JourneySnapshot): Command[] {
  const diff = diffSnapshots(before, after);
  assertExpressible(diff);

  const structure = planRemovedStructure(diff, after);
  const classified = classifyElements(before, after, structure);
  const registry = planRegistry(before, after, classified);
  const elements = planElements(before, after, classified, registry.stripped);
  const links = planLinks(before, after, elements.survivors);
  const pages = planPages(before, after, elements.survivors);
  const sources = planSources(before, after, elements);
  const outcomes = planOutcomes(before, after, structure);
  const purpose = planPurpose(before.purpose, after.purpose);

  return [
    // 1. Removals
    ...links.remove,
    ...pages.remove,
    ...sources.remove,
    ...outcomes.remove,
    ...purpose.remove,
    ...elements.remove,
    ...structure.early,
    ...registry.early,
    // 1b. The touchpoint registry and the cast
    ...registry.place,
    // 2. Stages and lanes
    ...placeStages(before, after, structure.earlyIds),
    ...placeLanes(before, after, structure.earlyIds),
    ...stageChanges(diff.stages.changed),
    // 3. Elements
    ...elements.retype,
    ...elements.place,
    ...elements.update,
    // 4. The stages and lanes that go
    ...structure.late,
    // 5. What hangs off stages and elements
    ...purpose.set,
    ...outcomes.add,
    ...pages.add,
    ...sources.add,
    ...purpose.add,
    ...links.add,
    ...registry.late,
  ];
}

/**
 * Whether `after` uses the id for a stage, lane, element, touchpoint or cast member: something
 * added before the late removals of step 4, so the id must be free by then.
 */
function onGrid(after: JourneySnapshot, id: Id): boolean {
  return (
    after.stages[id] !== undefined ||
    after.lanes[id] !== undefined ||
    after.elements[id] !== undefined ||
    findTouchpoint(after, id) !== undefined ||
    findCastMember(after, id) !== undefined
  );
}

// --- Stages and lanes that go ------------------------------------------------------------------

interface RemovedStructure {
  /** `removeStage` and `removeLane` in step 1: their id is on the grid of `after`. */
  early: Command[];
  /** `removeStage` and `removeLane` in step 4. */
  late: Command[];
  earlyIds: ReadonlySet<Id>;
  lateIds: ReadonlySet<Id>;
}

function planRemovedStructure(diff: SnapshotDiff, after: JourneySnapshot): RemovedStructure {
  const plan = {
    early: [] as Command[],
    late: [] as Command[],
    earlyIds: new Set<Id>(),
    lateIds: new Set<Id>(),
  };
  const add = (id: Id, command: Command): void => {
    const early = onGrid(after, id);
    (early ? plan.early : plan.late).push(command);
    (early ? plan.earlyIds : plan.lateIds).add(id);
  };
  for (const stage of diff.stages.removed) {
    add(stage.id, { type: 'removeStage', stageId: stage.id, cascade: true });
  }
  for (const lane of diff.lanes.removed) {
    add(lane.id, { type: 'removeLane', laneId: lane.id, cascade: true });
  }
  return plan;
}

/** Whether the element sits in a stage or lane that goes in step 1, or in step 4. */
function goesWith(element: Element, ids: ReadonlySet<Id>): boolean {
  return ids.has(element.stageId) || ids.has(element.laneId);
}

// --- What no command can express ---------------------------------------------------------------

/** Throws when `after` differs from `before` in a field that no blueprint command changes. */
function assertExpressible(diff: SnapshotDiff): void {
  if (diff.journey !== null) {
    throw new Error(journeyMessage(diff.journey));
  }
  const lane = diff.lanes.changed[0];
  if (lane !== undefined) {
    throw new Error(laneMessage(lane));
  }
}

const CANT_TURN = "so the change can't be turned into commands.";

function journeyMessage({ before, after, fields }: Changed<Journey>): string {
  const changed = new Set(fields.map((change) => change.field));
  const journey = capitalize(describeEntity('journey', before.id, before.name));
  if (changed.has('id')) {
    return (
      `The snapshots belong to two different journeys (${before.id} and ${after.id}). ` +
      `Commands change one journey, ${CANT_TURN}`
    );
  }
  if (changed.has('serviceId')) {
    return (
      `${journey} belongs to the service ${before.serviceId} before and ${after.serviceId} after. ` +
      `No command moves a journey to another service, ${CANT_TURN}`
    );
  }
  if (changed.has('name')) {
    return (
      `The journey is called "${before.name}" before and "${after.name}" after. ` +
      `No command renames a journey, ${CANT_TURN}`
    );
  }
  if (changed.has('gapThreshold')) {
    return (
      `${journey} has a gap threshold of ${before.gapThreshold} before and ${after.gapThreshold} after. ` +
      `No command changes the gap threshold, ${CANT_TURN}`
    );
  }
  if (changed.has('officialVersionId')) {
    return (
      `${journey} has a different official version after the change. Releasing a version sets it, ` +
      `not a blueprint command, ${CANT_TURN}`
    );
  }
  return `${journey} differs in ${[...changed].join(', ')}, which no command changes, ${CANT_TURN}`;
}

function laneMessage({ before, after }: Changed<Lane>): string {
  const lane = capitalize(describeEntity('lane', before.id, before.name));
  if (before.name !== after.name) {
    return `${lane} is called "${after.name}" after the change. No command renames a lane, ${CANT_TURN}`;
  }
  return (
    `${lane} is a ${before.kind} lane before and a ${after.kind} lane after. ` +
    `No command changes a lane's kind, ${CANT_TURN}`
  );
}

// --- Putting lists in order --------------------------------------------------------------------

/** One item to put in place: its insertion point at the time its command is applied. */
interface Placement {
  id: Id;
  index: number;
}

/**
 * Plans how `list` becomes `target`. `list` holds, in their current order, the target's items
 * that are already there, and maybe items that will leave it. A longest run of items already in
 * target order stays put; every other target item is taken out of wherever it is (`takeOut`)
 * and inserted straight after its predecessor in `target`, or first. Its index is where it goes
 * in the list without it, which is what `moveStage`, `moveLane`, `moveElement` and every add
 * command take. `list` is updated as it goes.
 *
 * Why it works: a placed item sits right after its predecessor, and no later step comes between
 * the two, so every item ends up after its predecessor and the list ends up as `target`.
 */
function planOrder(list: Id[], target: readonly Id[], takeOut: (id: Id) => void): Placement[] {
  const rank = indexes(target);
  const staying = longestIncreasing(
    list.filter((id) => rank.has(id)),
    rank,
  );
  const placements: Placement[] = [];
  target.forEach((id, position) => {
    if (staying.has(id)) {
      return;
    }
    takeOut(id);
    const previous = position > 0 ? target[position - 1] : undefined;
    const index = previous === undefined ? 0 : list.indexOf(previous) + 1;
    list.splice(index, 0, id);
    placements.push({ id, index });
  });
  return placements;
}

/**
 * The ids in a longest subsequence of `ids` whose ranks strictly increase: the most items that
 * can stay where they are while the others move around them. Patience sorting, O(n log n).
 */
function longestIncreasing(ids: readonly Id[], rank: ReadonlyMap<Id, number>): Set<Id> {
  // ends[k]: the item that ends an increasing run of length k + 1 with the lowest last rank.
  const ends: { at: number; rank: number }[] = [];
  // previous[at]: the item before `at` in the best run that ends at `at`, or -1.
  const previous: number[] = [];
  ids.forEach((id, at) => {
    const value = rank.get(id) ?? 0;
    let low = 0;
    let high = ends.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if ((ends[middle]?.rank ?? Infinity) < value) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    previous.push(ends[low - 1]?.at ?? -1);
    ends[low] = { at, rank: value };
  });

  const staying = new Set<Id>();
  for (let at = ends.at(-1)?.at ?? -1; at >= 0; at = previous[at] ?? -1) {
    const id = ids[at];
    if (id !== undefined) {
      staying.add(id);
    }
  }
  return staying;
}

/** Each id's position in the list. */
function indexes(ids: readonly Id[]): Map<Id, number> {
  return new Map(ids.map((id, index) => [id, index]));
}

/** Takes `id` out of `list`, if it's there. */
function takeOut(list: Id[], id: Id): void {
  const index = list.indexOf(id);
  if (index >= 0) {
    list.splice(index, 1);
  }
}

// --- Stages and lanes --------------------------------------------------------------------------

/**
 * Adds and moves stages into the target order. The stages that go in step 1 are gone already;
 * the ones that go in step 4 are still there, and the placement works around them.
 */
function placeStages(
  before: JourneySnapshot,
  after: JourneySnapshot,
  removedEarly: ReadonlySet<Id>,
): Command[] {
  const current = before.journey.stageIds.filter((id) => !removedEarly.has(id));
  const existing = new Set(current);
  return planOrder(current, after.journey.stageIds, (id) => {
    takeOut(current, id);
  }).flatMap(({ id, index }): Command[] => {
    if (existing.has(id)) {
      return [{ type: 'moveStage', stageId: id, toIndex: index }];
    }
    const stage = after.stages[id];
    return stage === undefined
      ? []
      : [{ type: 'addStage', stage: { ...canonical(stage), order: index } }];
  });
}

/** Adds and moves lanes into the target order, like `placeStages`. */
function placeLanes(
  before: JourneySnapshot,
  after: JourneySnapshot,
  removedEarly: ReadonlySet<Id>,
): Command[] {
  const current = before.journey.laneIds.filter((id) => !removedEarly.has(id));
  const existing = new Set(current);
  return planOrder(current, after.journey.laneIds, (id) => {
    takeOut(current, id);
  }).flatMap(({ id, index }): Command[] => {
    if (existing.has(id)) {
      return [{ type: 'moveLane', laneId: id, toIndex: index }];
    }
    const lane = after.lanes[id];
    return lane === undefined
      ? []
      : [{ type: 'addLane', lane: { ...canonical(lane), order: index } }];
  });
}

/** Renames and new intended outcomes for the stages in both snapshots. */
function stageChanges(changed: readonly Changed<Stage>[]): Command[] {
  const commands: Command[] = [];
  for (const { id, before, after } of changed) {
    if (before.name !== after.name) {
      commands.push({ type: 'renameStage', stageId: id, name: after.name });
    }
    if (before.intendedOutcome !== after.intendedOutcome) {
      commands.push({
        type: 'setIntendedOutcome',
        stageId: id,
        intendedOutcome: after.intendedOutcome,
      });
    }
  }
  return commands;
}

// --- Elements ----------------------------------------------------------------------------------

/** Which elements of `before` live through the removals, which go in step 4, and which go now. */
interface ClassifiedElements {
  /**
   * The elements in both snapshots that live through the removals: moved and updated, never
   * re-added. Every element both have, unless its stage or lane goes in step 1.
   */
  survivors: ReadonlySet<Id>;
  /** The elements that go with their stage or lane in step 4. */
  goingLate: ReadonlySet<Id>;
  /** `removeElement` for the elements that go, unless their stage or lane takes them. */
  remove: Command[];
}

interface ElementPlan extends ClassifiedElements {
  /** Agent tasks that stop being one, changed before anything moves. */
  retype: Command[];
  /** `addElement` and `moveElement`, cell by cell, in slot order. */
  place: Command[];
  /** Fields, agent bindings, freshness and child journeys of the survivors. */
  update: Command[];
}

function classifyElements(
  before: JourneySnapshot,
  after: JourneySnapshot,
  structure: RemovedStructure,
): ClassifiedElements {
  const survivors = new Set<Id>();
  const goingLate = new Set<Id>();
  const remove: Command[] = [];
  for (const element of sortByPosition(before, Object.values(before.elements))) {
    if (goesWith(element, structure.earlyIds)) {
      continue; // goes in step 1 with its stage or lane; if `after` has it, it's added back
    }
    if (after.elements[element.id] !== undefined) {
      survivors.add(element.id);
    } else if (!goesWith(element, structure.lateIds) || onGrid(after, element.id)) {
      remove.push({ type: 'removeElement', elementId: element.id });
    } else {
      goingLate.add(element.id);
    }
  }
  return { survivors, goingLate, remove };
}

/**
 * The element commands of step 3. A survivor's changes are worked out from the element as step 1
 * leaves it (`stripped`), which differs from `before` only when it let go of a touchpoint or cast
 * member that goes early.
 */
function planElements(
  before: JourneySnapshot,
  after: JourneySnapshot,
  classified: ClassifiedElements,
  stripped: ReadonlyMap<Id, Element>,
): ElementPlan {
  const { survivors } = classified;
  const retype: Command[] = [];
  const update: Command[] = [];
  for (const element of sortByPosition(after, Object.values(after.elements))) {
    const old = stripped.get(element.id) ?? before.elements[element.id];
    if (old !== undefined && survivors.has(element.id)) {
      const changes = elementChanges(old, element);
      retype.push(...changes.retype);
      update.push(...changes.update);
    }
  }

  return {
    ...classified,
    retype,
    place: placeElements(before, after, survivors),
    update,
  };
}

/**
 * Fills every cell of `after` in slot order. The survivors start in their cells in `before`;
 * a cell's elements that already sit in the right order stay, and the rest are moved or added
 * straight after their predecessor in the cell.
 */
function placeElements(
  before: JourneySnapshot,
  after: JourneySnapshot,
  survivors: ReadonlySet<Id>,
): Command[] {
  const cells = new Map<string, Id[]>();
  const cellOf = new Map<Id, string>();
  for (const element of sortByPosition(before, Object.values(before.elements))) {
    if (survivors.has(element.id)) {
      const key = cellKey(element);
      listAt(cells, key).push(element.id);
      cellOf.set(element.id, key);
    }
  }
  const takeOutOfCell = (id: Id): void => {
    const key = cellOf.get(id);
    if (key !== undefined) {
      takeOut(listAt(cells, key), id);
    }
  };

  const commands: Command[] = [];
  for (const [key, target] of cellsOf(sortByPosition(after, Object.values(after.elements)))) {
    const placements = planOrder(
      listAt(cells, key),
      target.map((element) => element.id),
      takeOutOfCell,
    );
    for (const { id, index } of placements) {
      cellOf.set(id, key);
      const element = after.elements[id];
      if (element === undefined) {
        continue;
      }
      commands.push(
        survivors.has(id)
          ? {
              type: 'moveElement',
              elementId: id,
              stageId: element.stageId,
              laneId: element.laneId,
              slot: index,
            }
          : {
              type: 'addElement',
              element: { ...canonical(withoutDetailIds(element)), slot: index },
            },
      );
    }
  }
  return commands;
}

type ElementPatch = CommandOf<'updateElement'>['patch'];

/** The commands that change a surviving element's fields, binding, freshness and child journey. */
function elementChanges(old: Element, next: Element): { retype: Command[]; update: Command[] } {
  const patch = elementPatch(old, next);
  const patchCommands: Command[] =
    patch === undefined ? [] : [{ type: 'updateElement', elementId: next.id, patch }];
  // An agent task can't leave its agent lane or lose its binding, so it stops being one first.
  const retypeFirst = old.type === 'agentTask' && next.type !== 'agentTask';

  const update: Command[] = [];
  // The binding comes before the patch: an element can only become an agent task with one.
  if (next.agent !== undefined && !deepEqual(old.agent, next.agent)) {
    update.push({ type: 'bindAgent', elementId: next.id, binding: canonical(next.agent) });
  }
  if (!retypeFirst) {
    update.push(...patchCommands);
  }
  if (next.agent === undefined && old.agent !== undefined) {
    update.push({ type: 'unbindAgent', elementId: next.id });
  }
  if (!deepEqual(old.freshness, next.freshness)) {
    update.push({
      type: 'verifyElement',
      elementId: next.id,
      freshness: canonical(next.freshness),
    });
  }
  if (old.childJourneyId !== next.childJourneyId) {
    update.push(
      next.childJourneyId === undefined
        ? { type: 'detachChildJourney', elementId: next.id }
        : { type: 'attachChildJourney', elementId: next.id, childJourneyId: next.childJourneyId },
    );
  }
  return { retype: retypeFirst ? patchCommands : [], update };
}

/** The `updateElement` patch from `old` to `next`, or `undefined` when nothing in it changed. */
function elementPatch(old: Element, next: Element): ElementPatch | undefined {
  const patch: ElementPatch = {};
  if (old.type !== next.type) {
    patch.type = next.type;
  }
  if (old.title !== next.title) {
    patch.title = next.title;
  }
  if (old.description !== next.description) {
    patch.description = next.description ?? null;
  }
  if (old.ownerRole !== next.ownerRole) {
    patch.ownerRole = next.ownerRole ?? null;
  }
  // M8: compared deeply, a picture's recipe included. A status that isn't planned and the
  // removal of plannedFor travel in the same patch, so it always applies.
  if (!deepEqual(old.picture, next.picture)) {
    patch.picture = next.picture === undefined ? null : canonical(next.picture);
  }
  if (!deepEqual(old.feeling, next.feeling)) {
    patch.feeling = next.feeling === undefined ? null : canonical(next.feeling);
  }
  if (old.status !== next.status) {
    patch.status = next.status ?? null;
  }
  if (old.plannedFor !== next.plannedFor) {
    patch.plannedFor = next.plannedFor ?? null;
  }
  if (!deepEqual(old.touchpointIds, next.touchpointIds)) {
    patch.touchpointIds = next.touchpointIds === undefined ? null : [...next.touchpointIds];
  }
  return Object.keys(patch).length === 0 ? undefined : patch;
}

function cellKey(element: Element): string {
  return `${element.stageId} ${element.laneId}`;
}

/** Elements in position order, grouped by cell: cells come by stage order, then lane order. */
function cellsOf(elements: readonly Element[]): Map<string, Element[]> {
  const cells = new Map<string, Element[]>();
  for (const element of elements) {
    listAt(cells, cellKey(element)).push(element);
  }
  return cells;
}

function listAt<T>(lists: Map<string, T[]>, key: string): T[] {
  let list = lists.get(key);
  if (list === undefined) {
    list = [];
    lists.set(key, list);
  }
  return list;
}

// --- Links -------------------------------------------------------------------------------------

/**
 * Links can't be edited, so a link whose fields changed is removed and added again. A link that
 * touches an element that goes goes with it. Every link `after` has that isn't kept is added at
 * the end, when nothing that could clash with it is left: no DUPLICATE_LINK.
 */
function planLinks(
  before: JourneySnapshot,
  after: JourneySnapshot,
  survivors: ReadonlySet<Id>,
): { remove: Command[]; add: Command[] } {
  const remove: Command[] = [];
  const kept = new Set<Id>();
  for (const link of sortById(Object.values(before.links))) {
    const withElement = !survivors.has(link.from) || !survivors.has(link.to);
    if (!withElement && deepEqual(link, after.links[link.id])) {
      kept.add(link.id);
    } else if (!withElement || onGrid(after, link.id)) {
      remove.push({ type: 'unlinkElements', linkId: link.id });
    }
  }
  const add = sortById(Object.values(after.links))
    .filter((link) => !kept.has(link.id))
    .map((link): Command => ({ type: 'linkElements', link: canonical(link) }));
  return { remove, add };
}

// --- Detail pages ------------------------------------------------------------------------------

type PagePatch = CommandOf<'updateDetailPage'>['patch'];

/**
 * On each surviving element, the pages that stay on it in the right relative order are kept and
 * updated; the others are removed. Then every page `after` has that isn't kept is added at its
 * index, element by element in page order.
 */
function planPages(
  before: JourneySnapshot,
  after: JourneySnapshot,
  survivors: ReadonlySet<Id>,
): { remove: Command[]; add: Command[] } {
  const remove: Command[] = [];
  const kept = new Set<Id>();
  for (const element of sortByPosition(before, Object.values(before.elements))) {
    if (!survivors.has(element.id)) {
      // Its pages go with it, unless one's id must be free before the element goes.
      for (const pageId of element.detailIds ?? []) {
        if (onGrid(after, pageId)) {
          remove.push({ type: 'removeDetailPage', pageId });
        }
      }
      continue;
    }
    const listed = element.detailIds ?? [];
    const rank = indexes(after.elements[element.id]?.detailIds ?? []);
    const staying = longestIncreasing(
      listed.filter((id) => rank.has(id)),
      rank,
    );
    for (const pageId of listed) {
      if (staying.has(pageId)) {
        kept.add(pageId);
      } else {
        remove.push({ type: 'removeDetailPage', pageId });
      }
    }
  }

  const add: Command[] = [];
  for (const element of sortByPosition(after, Object.values(after.elements))) {
    (element.detailIds ?? []).forEach((pageId, index) => {
      const page = after.detailPages[pageId];
      const old = before.detailPages[pageId];
      if (page === undefined) {
        return;
      }
      if (!kept.has(pageId) || old === undefined) {
        add.push({ type: 'addDetailPage', page: canonical(page), index });
        return;
      }
      const patch = pagePatch(old, page);
      if (patch !== undefined) {
        add.push({ type: 'updateDetailPage', pageId, patch });
      }
    });
  }
  return { remove, add };
}

/** The `updateDetailPage` patch from `old` to `next`, or `undefined` when nothing changed. */
function pagePatch(old: DetailPage, next: DetailPage): PagePatch | undefined {
  const patch: PagePatch = {};
  if (old.kind !== next.kind) {
    patch.kind = next.kind;
  }
  if (old.title !== next.title) {
    patch.title = next.title;
  }
  if (old.body !== next.body) {
    patch.body = next.body;
  }
  if (!deepEqual(old.audienceRoles, next.audienceRoles)) {
    patch.audienceRoles = canonical(next.audienceRoles);
  }
  if (!deepEqual(old.refs, next.refs)) {
    patch.refs = canonical(next.refs);
  }
  if (!deepEqual(old.freshness, next.freshness)) {
    patch.freshness = canonical(next.freshness);
  }
  return Object.keys(patch).length === 0 ? undefined : patch;
}

// --- Sources (D38) -----------------------------------------------------------------------------

type SourcePatch = CommandOf<'updateSource'>['patch'];

/**
 * An element that `addElement` adds in step 3 brings its sources with it. On each surviving
 * element, the sources that stay on it in the right relative order are kept and updated; the
 * others are removed in step 1. Then every source of a surviving element that isn't kept is added
 * at its index, element by element in source order, when every source that goes is gone. A source
 * on an element that goes in step 4 is removed in step 1 when an element added in step 3 carries
 * its id, which must be free by then.
 */
function planSources(
  before: JourneySnapshot,
  after: JourneySnapshot,
  elements: Pick<ElementPlan, 'survivors' | 'goingLate'>,
): { remove: Command[]; add: Command[] } {
  const { survivors, goingLate } = elements;
  const carriedIn = new Set(
    Object.values(after.elements)
      .filter((element) => !survivors.has(element.id))
      .flatMap((element) => (element.sources ?? []).map((source) => source.id)),
  );

  const remove: Command[] = [];
  const kept = new Set<Id>();
  for (const element of sortByPosition(before, Object.values(before.elements))) {
    const listed = element.sources ?? [];
    if (!survivors.has(element.id)) {
      // Its sources go with it, unless one's id must be free before the element goes.
      if (goingLate.has(element.id)) {
        for (const source of listed) {
          if (carriedIn.has(source.id)) {
            remove.push({ type: 'removeSource', sourceId: source.id });
          }
        }
      }
      continue;
    }
    const rank = indexes((after.elements[element.id]?.sources ?? []).map((source) => source.id));
    const staying = longestIncreasing(
      listed.map((source) => source.id).filter((id) => rank.has(id)),
      rank,
    );
    for (const source of listed) {
      if (staying.has(source.id)) {
        kept.add(source.id);
      } else {
        remove.push({ type: 'removeSource', sourceId: source.id });
      }
    }
  }

  const add: Command[] = [];
  for (const element of sortByPosition(after, Object.values(after.elements))) {
    if (!survivors.has(element.id)) {
      continue; // added in step 3 with its sources
    }
    const old = new Map(
      (before.elements[element.id]?.sources ?? []).map((source) => [source.id, source]),
    );
    (element.sources ?? []).forEach((source, index) => {
      const previous = old.get(source.id);
      if (!kept.has(source.id) || previous === undefined) {
        add.push({ type: 'addSource', elementId: element.id, source: canonical(source), index });
        return;
      }
      const patch = sourcePatch(previous, source);
      if (patch !== undefined) {
        add.push({ type: 'updateSource', sourceId: source.id, patch });
      }
    });
  }
  return { remove, add };
}

/** The `updateSource` patch from `old` to `next`, or `undefined` when nothing changed. */
function sourcePatch(old: Source, next: Source): SourcePatch | undefined {
  const patch: SourcePatch = {};
  if (old.label !== next.label) {
    patch.label = next.label;
  }
  if (old.url !== next.url) {
    patch.url = next.url ?? null;
  }
  if (old.system !== next.system) {
    patch.system = next.system ?? null;
  }
  if (!deepEqual(old.freshness, next.freshness)) {
    patch.freshness = canonical(next.freshness);
  }
  return Object.keys(patch).length === 0 ? undefined : patch;
}

// --- Outcomes ----------------------------------------------------------------------------------

/**
 * Outcomes have no update command: one whose stage, level or statement changed is removed and
 * added again. An outcome that only differs in its metric ids keeps its place, and the metric
 * ids out of order are detached and attached again at their index.
 */
function planOutcomes(
  before: JourneySnapshot,
  after: JourneySnapshot,
  structure: RemovedStructure,
): { remove: Command[]; add: Command[] } {
  const remove: Command[] = [];
  const kept = new Set<Id>();
  for (const old of sortById(Object.values(before.outcomes))) {
    const withStage = structure.earlyIds.has(old.stageId) || structure.lateIds.has(old.stageId);
    const next = after.outcomes[old.id];
    if (!withStage && next !== undefined && sameApartFromMetrics(old, next)) {
      kept.add(old.id);
    } else if (!withStage || onGrid(after, old.id)) {
      remove.push({ type: 'removeOutcome', outcomeId: old.id });
    }
  }

  const add: Command[] = [];
  for (const next of sortById(Object.values(after.outcomes))) {
    const old = before.outcomes[next.id];
    if (kept.has(next.id) && old !== undefined) {
      add.push(...metricCommands(old, next));
    } else {
      add.push({ type: 'addOutcome', outcome: canonical(next) });
    }
  }
  return { remove, add };
}

function sameApartFromMetrics(old: Outcome, next: Outcome): boolean {
  return (
    old.stageId === next.stageId && old.level === next.level && old.statement === next.statement
  );
}

/** Detaches the metric ids that go or are out of order, then attaches the rest at their index. */
function metricCommands(old: Outcome, next: Outcome): Command[] {
  const rank = indexes(next.metricIds);
  const staying = longestIncreasing(
    old.metricIds.filter((id) => rank.has(id)),
    rank,
  );
  return [
    ...old.metricIds
      .filter((metricId) => !staying.has(metricId))
      .map((metricId): Command => ({ type: 'detachMetric', outcomeId: old.id, metricId })),
    ...next.metricIds.flatMap((metricId, index): Command[] =>
      staying.has(metricId) ? [] : [{ type: 'attachMetric', outcomeId: next.id, metricId, index }],
    ),
  ];
}

// --- Purpose and hard limits -------------------------------------------------------------------

interface PurposePlan {
  /** `clearPurpose`, or `removeHardLimit` for the hard limits that go or are out of order. */
  remove: Command[];
  /** `setPurpose`, when the purpose is new or its text changed. */
  set: Command[];
  /** `addHardLimit` at each limit's index. */
  add: Command[];
}

function planPurpose(old: Purpose | undefined, next: Purpose | undefined): PurposePlan {
  const clear: Command[] = old === undefined ? [] : [{ type: 'clearPurpose' }];
  if (next === undefined) {
    return { remove: clear, set: [], add: [] };
  }
  if (old?.id !== next.id) {
    // A new purpose, or one with another id: clear the old one and start again.
    return {
      remove: clear,
      set: [{ type: 'setPurpose', purpose: purposeText(next) }],
      add: next.hardLimits.map((hardLimit, index) => addHardLimit(hardLimit, index)),
    };
  }

  // Hard limits have no update command: one whose text or targets changed is re-created.
  const targets = new Map(next.hardLimits.map((limit) => [limit.id, limit]));
  const staying = longestIncreasing(
    old.hardLimits
      .filter((limit) => deepEqual(limit, targets.get(limit.id)))
      .map((limit) => limit.id),
    indexes(next.hardLimits.map((limit) => limit.id)),
  );
  const sameText =
    old.identity === next.identity &&
    old.intent === next.intent &&
    old.operations === next.operations;
  return {
    remove: old.hardLimits
      .filter((limit) => !staying.has(limit.id))
      .map((limit): Command => ({ type: 'removeHardLimit', hardLimitId: limit.id })),
    set: sameText ? [] : [{ type: 'setPurpose', purpose: purposeText(next) }],
    add: next.hardLimits.flatMap((hardLimit, index) =>
      staying.has(hardLimit.id) ? [] : [addHardLimit(hardLimit, index)],
    ),
  };
}

function purposeText(purpose: Purpose): CommandOf<'setPurpose'>['purpose'] {
  const { id, identity, intent, operations } = purpose;
  return { id, identity, intent, operations };
}

function addHardLimit(hardLimit: HardLimit, index: number): Command {
  return { type: 'addHardLimit', hardLimit: canonical(hardLimit), index };
}

// --- The touchpoint registry and the cast (M8) -------------------------------------------------

interface RegistryPlan {
  /**
   * Step 1, last: the steps that outlive it let go of the touchpoints and cast members that go
   * early, which then go.
   */
  early: Command[];
  /** Step 1b: touchpoints renamed, changed and added; cast members changed and added. */
  place: Command[];
  /** Step 5: the other touchpoints and cast members that go. */
  late: Command[];
  /** The survivors that let go of something in step 1, as step 1 leaves them. */
  stripped: ReadonlyMap<Id, Element>;
}

type TouchpointPatch = CommandOf<'updateTouchpoint'>['patch'];
type MemberPatch = CommandOf<'updateCastMember'>['patch'];

/**
 * A touchpoint or cast member that goes waits until step 5, when no step uses it any more. One
 * whose id `after` uses for something else goes early instead, since that id must be free when
 * the other thing is added: the elements that are still there in step 1 (the survivors, and those
 * that go with their stage or lane in step 4) let go of it first, a survivor to be brought to
 * its `after` state in step 3 from there.
 */
function planRegistry(
  before: JourneySnapshot,
  after: JourneySnapshot,
  elements: ClassifiedElements,
): RegistryPlan {
  const goneTouchpoints = orderedTouchpoints(before).filter(
    (touchpoint) => findTouchpoint(after, touchpoint.id) === undefined,
  );
  const goneCast = orderedCast(before).filter(
    (member) => findCastMember(after, member.id) === undefined,
  );
  const reused = (id: Id): boolean => findById(after, id) !== undefined;
  const earlyTouchpoints = new Set(goneTouchpoints.map(({ id }) => id).filter(reused));
  const earlyCast = new Set(goneCast.map(({ id }) => id).filter(reused));

  const early: Command[] = [];
  const stripped = new Map<Id, Element>();
  if (earlyTouchpoints.size > 0 || earlyCast.size > 0) {
    for (const element of sortByPosition(before, Object.values(before.elements))) {
      const survives = elements.survivors.has(element.id);
      if (!survives && !elements.goingLate.has(element.id)) {
        continue; // gone in step 1 already
      }
      const patch: CommandOf<'updateElement'>['patch'] = {};
      const next: Element = { ...element };
      const placed = element.touchpointIds ?? [];
      const kept = placed.filter((id) => !earlyTouchpoints.has(id));
      if (kept.length < placed.length) {
        patch.touchpointIds = kept.length === 0 ? null : kept;
        if (kept.length === 0) {
          delete next.touchpointIds;
        } else {
          next.touchpointIds = kept;
        }
      }
      if (pictureCastIds(element.picture).some((id) => earlyCast.has(id))) {
        patch.picture = null;
        delete next.picture;
      }
      if (Object.keys(patch).length > 0) {
        early.push({ type: 'updateElement', elementId: element.id, patch });
        if (survives) {
          stripped.set(element.id, next);
        }
      }
    }
    for (const touchpointId of earlyTouchpoints) {
      early.push({ type: 'removeTouchpoint', touchpointId });
    }
    for (const memberId of earlyCast) {
      early.push({ type: 'removeCastMember', memberId });
    }
  }

  return {
    early,
    place: [
      ...placeTouchpoints(before, after, goneTouchpoints, earlyTouchpoints),
      ...placeCast(before, after),
    ],
    late: [
      ...goneTouchpoints
        .filter(({ id }) => !earlyTouchpoints.has(id))
        .map((touchpoint): Command => ({ type: 'removeTouchpoint', touchpointId: touchpoint.id })),
      ...goneCast
        .filter(({ id }) => !earlyCast.has(id))
        .map((member): Command => ({ type: 'removeCastMember', memberId: member.id })),
    ],
    stripped,
  };
}

/**
 * Renames, changes and adds touchpoints so that no two ever share a name, ignoring case. `gone`
 * are the touchpoints that go, `goneEarly` the ids of those already gone in step 1; the others go
 * in step 5, so until then their names are taken.
 *
 * 1. A touchpoint that goes in step 5 and whose name a touchpoint of `after` takes steps aside
 *    under a name nothing else has.
 * 2. Each touchpoint in both is changed, by id. A rename onto a name another touchpoint still
 *    holds (a swap, or a longer cycle) goes to a name nothing has first, and is finished in a
 *    second round, once every other rename is done: by then only a touchpoint that ends with
 *    that name could hold it, and two can't.
 * 3. The new touchpoints are added, by id: every name they take is free by then.
 */
function placeTouchpoints(
  before: JourneySnapshot,
  after: JourneySnapshot,
  gone: readonly Touchpoint[],
  goneEarly: ReadonlySet<Id>,
): Command[] {
  const targets = orderedTouchpoints(after);
  const targetNames = new Set(targets.map((touchpoint) => foldName(touchpoint.name)));
  const taken = new Set([
    ...targetNames,
    ...orderedTouchpoints(before).map((touchpoint) => foldName(touchpoint.name)),
  ]);
  // The registry's names as the commands go, by id.
  const current = new Map<Id, string>(
    orderedTouchpoints(before)
      .filter((touchpoint) => !goneEarly.has(touchpoint.id))
      .map((touchpoint) => [touchpoint.id, touchpoint.name]),
  );
  const heldByAnother = (name: string, id: Id): boolean =>
    [...current].some(([other, held]) => other !== id && foldName(held) === foldName(name));
  const asideName = (id: Id): string => {
    let name = `Renaming ${id}`;
    while (taken.has(foldName(name))) {
      name = `${name}~`;
    }
    taken.add(foldName(name));
    return name;
  };

  const commands: Command[] = [];
  const update = (touchpointId: Id, patch: TouchpointPatch): void => {
    commands.push({ type: 'updateTouchpoint', touchpointId, patch });
    if (patch.name !== undefined) {
      current.set(touchpointId, patch.name);
    }
  };
  for (const touchpoint of gone) {
    if (!goneEarly.has(touchpoint.id) && targetNames.has(foldName(touchpoint.name))) {
      update(touchpoint.id, { name: asideName(touchpoint.id) });
    }
  }
  const secondRound: { id: Id; patch: TouchpointPatch }[] = [];
  for (const next of targets) {
    const old = findTouchpoint(before, next.id);
    const patch = old === undefined ? undefined : touchpointPatch(old, next);
    if (patch === undefined) {
      continue;
    }
    if (patch.name !== undefined && heldByAnother(patch.name, next.id)) {
      update(next.id, { name: asideName(next.id) });
      secondRound.push({ id: next.id, patch });
    } else {
      update(next.id, patch);
    }
  }
  for (const { id, patch } of secondRound) {
    update(id, patch);
  }
  for (const next of targets) {
    if (findTouchpoint(before, next.id) === undefined) {
      commands.push({ type: 'addTouchpoint', touchpoint: canonical(next) });
    }
  }
  return commands;
}

/** The `updateTouchpoint` patch from `old` to `next`, or `undefined` when nothing changed. */
function touchpointPatch(old: Touchpoint, next: Touchpoint): TouchpointPatch | undefined {
  const patch: TouchpointPatch = {};
  if (old.name !== next.name) {
    patch.name = next.name;
  }
  if (old.kind !== next.kind) {
    patch.kind = next.kind;
  }
  if (old.description !== next.description) {
    patch.description = next.description ?? null;
  }
  if (old.ownerRole !== next.ownerRole) {
    patch.ownerRole = next.ownerRole ?? null;
  }
  return Object.keys(patch).length === 0 ? undefined : patch;
}

/** The cast members in both, changed by id, then the new ones, added by id. */
function placeCast(before: JourneySnapshot, after: JourneySnapshot): Command[] {
  const members = orderedCast(after);
  const changes = members.flatMap((next): Command[] => {
    const old = findCastMember(before, next.id);
    const patch = old === undefined ? undefined : memberPatch(old, next);
    return patch === undefined ? [] : [{ type: 'updateCastMember', memberId: next.id, patch }];
  });
  const additions = members
    .filter((next) => findCastMember(before, next.id) === undefined)
    .map((member): Command => ({ type: 'addCastMember', member: canonical(member) }));
  return [...changes, ...additions];
}

/** The `updateCastMember` patch from `old` to `next`, or `undefined` when nothing changed. */
function memberPatch(old: CastMember, next: CastMember): MemberPatch | undefined {
  const patch: MemberPatch = {};
  if (old.name !== next.name) {
    patch.name = next.name;
  }
  if (old.role !== next.role) {
    patch.role = next.role;
  }
  if (!deepEqual(old.look, next.look)) {
    patch.look = canonical(next.look);
  }
  return Object.keys(patch).length === 0 ? undefined : patch;
}
