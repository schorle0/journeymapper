import type {
  CastMember,
  DetailPage,
  Element,
  HardLimit,
  Id,
  Journey,
  JourneySnapshot,
  Lane,
  Link,
  Outcome,
  Purpose,
  Stage,
  Touchpoint,
} from './types.js';

// The diff engine (contract section 7, decision B12). One engine compares two journey snapshots
// for branch previews, proposal impact and version compare.
//
// - Entities are matched by id. Values compare deeply and structurally: objects by their key set
//   and values, arrays by order. A field present on one side and absent on the other is a change.
// - Positions belong to moves, not to field changes: `order` for stages, lanes and hard limits;
//   `stageId`, `laneId` and `slot` for elements. The journey's `stageIds` and `laneIds` follow
//   from stage and lane order, so they aren't compared either.
// - A move is a change of rank among the items present in both snapshots (for elements: among
//   the elements in the same cell in both). An item that only shifts because something was added
//   or removed around it is not moved, so the overlay doesn't fill with ghosts.
// - Every list is sorted by id and every field list by field name, so the result is
//   deterministic. Strings sort by UTF-16 code unit, never by locale.
//
// Pure: no clock, no I/O, and the inputs are never mutated. The diff's entity values are the
// input objects themselves, not copies.

/** One field that differs. `before` or `after` is `undefined` when the field is absent there. */
export interface FieldChange {
  field: string;
  before: unknown;
  after: unknown;
}

/** An entity in both snapshots whose compared fields differ, with every differing field. */
export interface Changed<T> {
  id: Id;
  before: T;
  after: T;
  fields: FieldChange[];
}

/** A stage, lane or hard limit whose rank among the items in both snapshots changed. */
export interface Reordered {
  id: Id;
  fromIndex: number;
  toIndex: number;
}

/** Where an element sits on the grid. */
export interface Position {
  stageId: Id;
  laneId: Id;
  slot: number;
}

export interface SnapshotDiff {
  journey: Changed<Journey> | null;
  stages: { added: Stage[]; removed: Stage[]; changed: Changed<Stage>[]; moved: Reordered[] };
  lanes: { added: Lane[]; removed: Lane[]; changed: Changed<Lane>[]; moved: Reordered[] };
  elements: {
    added: Element[];
    removed: Element[];
    changed: Changed<Element>[];
    moved: { id: Id; from: Position; to: Position }[];
  };
  links: { added: Link[]; removed: Link[]; changed: Changed<Link>[] };
  outcomes: { added: Outcome[]; removed: Outcome[]; changed: Changed<Outcome>[] };
  detailPages: { added: DetailPage[]; removed: DetailPage[]; changed: Changed<DetailPage>[] };
  purpose: { added?: Purpose; removed?: Purpose; changed?: Changed<Purpose> };
  hardLimits: {
    added: HardLimit[];
    removed: HardLimit[];
    changed: Changed<HardLimit>[];
    moved: Reordered[];
  };
  /** M8: the journey's touchpoint registry. A registry has no order to move in. */
  touchpoints: { added: Touchpoint[]; removed: Touchpoint[]; changed: Changed<Touchpoint>[] };
  /** M8: the people in the journey's pictures. */
  cast: { added: CastMember[]; removed: CastMember[]; changed: Changed<CastMember>[] };
}

// --- Which fields each kind compares -----------------------------------------------------------

/** Stages, lanes and hard limits: `order` belongs to moves. Hard limits have none; harmless. */
const ORDER_FIELDS: ReadonlySet<string> = new Set(['order']);
/**
 * Elements: the cell and slot belong to moves. `detailIds`, `childJourneyId` and `sources` (D38)
 * are compared, sources deeply and in order, so any change to them, a new order included, makes
 * the element changed. So are M8's `picture`, `feeling`, `status`, `plannedFor` and
 * `touchpointIds`, deeply, a picture's recipe included.
 */
const ELEMENT_POSITION_FIELDS: ReadonlySet<string> = new Set(['stageId', 'laneId', 'slot']);
/** The journey: stage and lane order are covered by the stage and lane moves. */
const JOURNEY_ORDER_FIELDS: ReadonlySet<string> = new Set(['stageIds', 'laneIds']);
/** Links, outcomes, detail pages, touchpoints and cast members compare every field. */
const NO_FIELDS: ReadonlySet<string> = new Set();
/** Purpose compares only these; its hard limits are diffed on their own. */
const PURPOSE_FIELDS: ReadonlySet<string> = new Set(['id', 'identity', 'intent', 'operations']);

// --- Public API --------------------------------------------------------------------------------

/** Compares two snapshots by id: what was added, removed, changed field by field, and moved. */
export function diffSnapshots(before: JourneySnapshot, after: JourneySnapshot): SnapshotDiff {
  const journeyFields = fieldChanges(
    before.journey,
    after.journey,
    (field) => !JOURNEY_ORDER_FIELDS.has(field),
  );

  const beforeStages = recordToMap(before.stages);
  const afterStages = recordToMap(after.stages);
  const beforeLanes = recordToMap(before.lanes);
  const afterLanes = recordToMap(after.lanes);
  const beforeElements = recordToMap(before.elements);
  const afterElements = recordToMap(after.elements);
  const beforeHardLimits = hardLimitsById(before.purpose);
  const afterHardLimits = hardLimitsById(after.purpose);

  return {
    journey:
      journeyFields.length === 0
        ? null
        : {
            id: before.journey.id,
            before: before.journey,
            after: after.journey,
            fields: journeyFields,
          },
    stages: {
      ...diffEntities(beforeStages, afterStages, ORDER_FIELDS),
      moved: rankMoves(orderIndexes(beforeStages), orderIndexes(afterStages)),
    },
    lanes: {
      ...diffEntities(beforeLanes, afterLanes, ORDER_FIELDS),
      moved: rankMoves(orderIndexes(beforeLanes), orderIndexes(afterLanes)),
    },
    elements: {
      ...diffEntities(beforeElements, afterElements, ELEMENT_POSITION_FIELDS),
      moved: elementMoves(beforeElements, afterElements),
    },
    links: diffEntities(recordToMap(before.links), recordToMap(after.links), NO_FIELDS),
    outcomes: diffEntities(recordToMap(before.outcomes), recordToMap(after.outcomes), NO_FIELDS),
    detailPages: diffEntities(
      recordToMap(before.detailPages),
      recordToMap(after.detailPages),
      NO_FIELDS,
    ),
    purpose: diffPurpose(before.purpose, after.purpose),
    hardLimits: {
      ...diffEntities(itemsOf(beforeHardLimits), itemsOf(afterHardLimits), ORDER_FIELDS),
      moved: rankMoves(indexesOf(beforeHardLimits), indexesOf(afterHardLimits)),
    },
    touchpoints: diffEntities(
      recordToMap(before.touchpoints ?? {}),
      recordToMap(after.touchpoints ?? {}),
      NO_FIELDS,
    ),
    cast: diffEntities(recordToMap(before.cast ?? {}), recordToMap(after.cast ?? {}), NO_FIELDS),
  };
}

/** True when the diff reports nothing at all. */
export function isEmptyDiff(diff: SnapshotDiff): boolean {
  const lists: readonly (readonly unknown[])[] = [
    diff.stages.added,
    diff.stages.removed,
    diff.stages.changed,
    diff.stages.moved,
    diff.lanes.added,
    diff.lanes.removed,
    diff.lanes.changed,
    diff.lanes.moved,
    diff.elements.added,
    diff.elements.removed,
    diff.elements.changed,
    diff.elements.moved,
    diff.links.added,
    diff.links.removed,
    diff.links.changed,
    diff.outcomes.added,
    diff.outcomes.removed,
    diff.outcomes.changed,
    diff.detailPages.added,
    diff.detailPages.removed,
    diff.detailPages.changed,
    diff.hardLimits.added,
    diff.hardLimits.removed,
    diff.hardLimits.changed,
    diff.hardLimits.moved,
    diff.touchpoints.added,
    diff.touchpoints.removed,
    diff.touchpoints.changed,
    diff.cast.added,
    diff.cast.removed,
    diff.cast.changed,
  ];
  return (
    diff.journey === null &&
    diff.purpose.added === undefined &&
    diff.purpose.removed === undefined &&
    diff.purpose.changed === undefined &&
    lists.every((list) => list.length === 0)
  );
}

// --- Added, removed and changed ----------------------------------------------------------------

interface EntityDiff<T> {
  added: T[];
  removed: T[];
  changed: Changed<T>[];
}

function diffEntities<T extends object>(
  before: ReadonlyMap<Id, T>,
  after: ReadonlyMap<Id, T>,
  excluded: ReadonlySet<string>,
): EntityDiff<T> {
  const added: T[] = [];
  const removed: T[] = [];
  const changed: Changed<T>[] = [];

  for (const [id, beforeEntity] of sortedById(before)) {
    const afterEntity = after.get(id);
    if (afterEntity === undefined) {
      removed.push(beforeEntity);
      continue;
    }
    const fields = fieldChanges(beforeEntity, afterEntity, (field) => !excluded.has(field));
    if (fields.length > 0) {
      changed.push({ id, before: beforeEntity, after: afterEntity, fields });
    }
  }
  for (const [id, afterEntity] of sortedById(after)) {
    if (!before.has(id)) {
      added.push(afterEntity);
    }
  }

  return { added, removed, changed };
}

/** Purpose is one per snapshot, so it's compared directly rather than matched by id. */
function diffPurpose(
  before: Purpose | undefined,
  after: Purpose | undefined,
): SnapshotDiff['purpose'] {
  if (before === undefined) {
    return after === undefined ? {} : { added: after };
  }
  if (after === undefined) {
    return { removed: before };
  }
  const fields = fieldChanges(before, after, (field) => PURPOSE_FIELDS.has(field));
  return fields.length === 0 ? {} : { changed: { id: before.id, before, after, fields } };
}

/** Every compared field that differs, sorted by field name. */
function fieldChanges(
  before: object,
  after: object,
  isCompared: (field: string) => boolean,
): FieldChange[] {
  const beforeFields = new Map<string, unknown>(Object.entries(before));
  const afterFields = new Map<string, unknown>(Object.entries(after));
  const names = [...new Set([...beforeFields.keys(), ...afterFields.keys()])]
    .filter(isCompared)
    .sort(compareStrings);

  const changes: FieldChange[] = [];
  for (const field of names) {
    const beforeValue = beforeFields.get(field);
    const afterValue = afterFields.get(field);
    const sameShape = beforeFields.has(field) === afterFields.has(field);
    if (!sameShape || !deepEqual(beforeValue, afterValue)) {
      changes.push({ field, before: beforeValue, after: afterValue });
    }
  }
  return changes;
}

// --- Moves -------------------------------------------------------------------------------------

/** An item in both snapshots, with its position before and after. */
interface Placed {
  id: Id;
  from: number;
  to: number;
}

/**
 * Items whose rank among the items in both snapshots changed, sorted by id. `fromIndex` and
 * `toIndex` are the actual positions, not the ranks.
 */
function rankMoves(before: ReadonlyMap<Id, number>, after: ReadonlyMap<Id, number>): Reordered[] {
  const common: Placed[] = [];
  for (const [id, from] of before) {
    const to = after.get(id);
    if (to !== undefined) {
      common.push({ id, from, to });
    }
  }
  return rankChanged(common)
    .sort((a, b) => compareStrings(a.id, b.id))
    .map(({ id, from, to }) => ({ id, fromIndex: from, toIndex: to }));
}

/**
 * Elements in both snapshots that changed cell, or stayed in their cell but changed rank among
 * the elements in that same cell in both snapshots. Sorted by id.
 */
function elementMoves(
  before: ReadonlyMap<Id, Element>,
  after: ReadonlyMap<Id, Element>,
): SnapshotDiff['elements']['moved'] {
  const movedIds = new Set<Id>();
  const stayedByCell = new Map<string, Placed[]>();

  for (const [id, beforeElement] of before) {
    const afterElement = after.get(id);
    if (afterElement === undefined) {
      continue;
    }
    if (
      beforeElement.stageId !== afterElement.stageId ||
      beforeElement.laneId !== afterElement.laneId
    ) {
      movedIds.add(id);
      continue;
    }
    const cell = cellKey(beforeElement);
    const stayed = stayedByCell.get(cell) ?? [];
    stayed.push({ id, from: beforeElement.slot, to: afterElement.slot });
    stayedByCell.set(cell, stayed);
  }
  for (const stayed of stayedByCell.values()) {
    for (const { id } of rankChanged(stayed)) {
      movedIds.add(id);
    }
  }

  const moved: SnapshotDiff['elements']['moved'] = [];
  for (const id of [...movedIds].sort(compareStrings)) {
    const beforeElement = before.get(id);
    const afterElement = after.get(id);
    if (beforeElement !== undefined && afterElement !== undefined) {
      moved.push({ id, from: positionOf(beforeElement), to: positionOf(afterElement) });
    }
  }
  return moved;
}

/**
 * The items whose rank by `from` differs from their rank by `to`. Ties (which a valid snapshot
 * never has) break by id, so the answer is still deterministic.
 */
function rankChanged(items: readonly Placed[]): Placed[] {
  const byFrom = [...items].sort((a, b) => a.from - b.from || compareStrings(a.id, b.id));
  const byTo = [...items].sort((a, b) => a.to - b.to || compareStrings(a.id, b.id));
  return byFrom.filter((item, rank) => byTo[rank]?.id !== item.id);
}

function positionOf(element: Element): Position {
  return { stageId: element.stageId, laneId: element.laneId, slot: element.slot };
}

function cellKey(element: Element): string {
  return JSON.stringify([element.stageId, element.laneId]);
}

// --- Collections -------------------------------------------------------------------------------

function recordToMap<T>(record: Readonly<Record<Id, T>>): Map<Id, T> {
  return new Map(Object.entries(record));
}

function orderIndexes(items: ReadonlyMap<Id, { order: number }>): Map<Id, number> {
  return new Map([...items].map(([id, item]) => [id, item.order]));
}

interface IndexedHardLimit {
  item: HardLimit;
  index: number;
}

/** A hard limit's position is its index in `purpose.hardLimits`. The first of a repeated id wins. */
function hardLimitsById(purpose: Purpose | undefined): Map<Id, IndexedHardLimit> {
  const byId = new Map<Id, IndexedHardLimit>();
  (purpose?.hardLimits ?? []).forEach((item, index) => {
    if (!byId.has(item.id)) {
      byId.set(item.id, { item, index });
    }
  });
  return byId;
}

function itemsOf(indexed: ReadonlyMap<Id, IndexedHardLimit>): Map<Id, HardLimit> {
  return new Map([...indexed].map(([id, { item }]) => [id, item]));
}

function indexesOf(indexed: ReadonlyMap<Id, IndexedHardLimit>): Map<Id, number> {
  return new Map([...indexed].map(([id, { index }]) => [id, index]));
}

function sortedById<T>(items: ReadonlyMap<Id, T>): [Id, T][] {
  return [...items].sort(([a], [b]) => compareStrings(a, b));
}

/** Code-unit order, so the result never depends on the locale. */
function compareStrings(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
}

// --- Deep equality -----------------------------------------------------------------------------

/**
 * Structural equality for snapshot values: primitives by value (NaN equals NaN), arrays by
 * length and order, objects by their own key set and values. Snapshot values are plain data, so
 * there are no cycles, dates, maps or class instances to handle.
 */
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true;
  }
  if (typeof a === 'number' && typeof b === 'number') {
    return Number.isNaN(a) && Number.isNaN(b);
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return false;
  }
  if (Array.isArray(a)) {
    return Array.isArray(b) && arraysEqual(a, b);
  }
  if (Array.isArray(b)) {
    return false;
  }
  return objectsEqual(a, b);
}

function arraysEqual(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((value, index) => deepEqual(value, b[index]));
}

function objectsEqual(a: object, b: object): boolean {
  const left = new Map<string, unknown>(Object.entries(a));
  const right = new Map<string, unknown>(Object.entries(b));
  if (left.size !== right.size) {
    return false;
  }
  for (const [key, value] of left) {
    if (!right.has(key) || !deepEqual(value, right.get(key))) {
      return false;
    }
  }
  return true;
}
