import { describeEntity, fail, kindWord } from './errors.js';
import type { Failure } from './errors.js';
import type {
  CastMember,
  Element,
  EntityKind,
  Id,
  Journey,
  JourneyRecords,
  JourneySnapshot,
  Lane,
  Link,
  Picture,
  Source,
  Stage,
  Touchpoint,
} from './types.js';

// Snapshot construction and the shared helpers that command handlers, invariants and later
// tasks (meaning, detail, diff to commands, impact) build on. Every function here is pure and
// never mutates its inputs; results share unchanged parts with the input.

// --- Construction ------------------------------------------------------------------------------

/** A snapshot holding only the journey: no stages, lanes, elements, links, outcomes, purpose or pages. */
export function emptySnapshot(journey: Journey): JourneySnapshot {
  return {
    journey: canonical({ ...journey, stageIds: [], laneIds: [] }),
    stages: {},
    lanes: {},
    elements: {},
    links: {},
    outcomes: {},
    detailPages: {},
  };
}

/** Records with no evidence and no metrics. */
export function emptyRecords(): JourneyRecords {
  return { evidence: {}, metrics: {} };
}

// --- Canonical form and equality ---------------------------------------------------------------

/** Returns a copy with every object key whose value is `undefined` dropped, at every depth. */
export function canonical<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item: unknown) => canonical(item)) as T;
  }
  if (value !== null && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (item !== undefined) {
        result[key] = canonical(item);
      }
    }
    return result as T;
  }
  return value;
}

/** Deep equality for plain data: same own keys (a key holding `undefined` counts), same values. */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true;
  }
  if (typeof a === 'number' && typeof b === 'number') {
    return Number.isNaN(a) && Number.isNaN(b);
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    return a.every((item: unknown, index) => deepEqual(item, b[index]));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const leftKeys = Object.keys(left);
  if (leftKeys.length !== Object.keys(right).length) {
    return false;
  }
  return leftKeys.every((key) => Object.hasOwn(right, key) && deepEqual(left[key], right[key]));
}

// --- Ordered lists -----------------------------------------------------------------------------

/** Returns a copy of `list` with `item` inserted at `index` (0 to length); later items shift down. */
export function insertAt<T>(list: readonly T[], index: number, item: T): T[] {
  return [...list.slice(0, index), item, ...list.slice(index)];
}

/** Returns a copy of `list` without the item at `index`; later items close the gap. */
export function removeAt<T>(list: readonly T[], index: number): T[] {
  return [...list.slice(0, index), ...list.slice(index + 1)];
}

/** Returns a copy of `list` with the item at `from` taken out and inserted at `to`. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const item = list[from];
  if (item === undefined) {
    return [...list];
  }
  return insertAt(removeAt(list, from), to, item);
}

/** Sets each listed entity's `order` to its position in `orderedIds`; others are untouched. */
export function renumberOrder<T extends { order: number }>(
  record: Readonly<Record<Id, T>>,
  orderedIds: readonly Id[],
): Record<Id, T> {
  const result = { ...record };
  orderedIds.forEach((id, index) => {
    const item = result[id];
    if (item !== undefined && item.order !== index) {
      result[id] = { ...item, order: index };
    }
  });
  return result;
}

/** Sets each listed element's `slot` to its position in `orderedIds`; others are untouched. */
export function renumberSlots(
  elements: Readonly<Record<Id, Element>>,
  orderedIds: readonly Id[],
): Record<Id, Element> {
  const result = { ...elements };
  orderedIds.forEach((id, index) => {
    const element = result[id];
    if (element !== undefined && element.slot !== index) {
      result[id] = { ...element, slot: index };
    }
  });
  return result;
}

/** Returns a copy of `record` without the given keys. */
export function withoutKeys<T>(record: Readonly<Record<Id, T>>, ids: Iterable<Id>): Record<Id, T> {
  const result = { ...record };
  for (const id of ids) {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- the copy is ours to change
    delete result[id];
  }
  return result;
}

/** Sorts entities by id, the deterministic order used for links and outcomes. */
export function sortById<T extends { id: Id }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

// --- Stages, lanes and cells -------------------------------------------------------------------

/** The stages in journey order (follows `journey.stageIds`). */
export function orderedStages(snapshot: JourneySnapshot): Stage[] {
  return snapshot.journey.stageIds.flatMap((id) => {
    const stage = snapshot.stages[id];
    return stage === undefined ? [] : [stage];
  });
}

/** The lanes in journey order (follows `journey.laneIds`). */
export function orderedLanes(snapshot: JourneySnapshot): Lane[] {
  return snapshot.journey.laneIds.flatMap((id) => {
    const lane = snapshot.lanes[id];
    return lane === undefined ? [] : [lane];
  });
}

/** The elements of one cell (stage × lane), in slot order. */
export function cellElements(
  elements: Readonly<Record<Id, Element>>,
  stageId: Id,
  laneId: Id,
): Element[] {
  return Object.values(elements)
    .filter((element) => element.stageId === stageId && element.laneId === laneId)
    .sort((a, b) => a.slot - b.slot);
}

/** The ids of one cell's elements, in slot order. */
export function cellElementIds(
  elements: Readonly<Record<Id, Element>>,
  stageId: Id,
  laneId: Id,
): Id[] {
  return cellElements(elements, stageId, laneId).map((element) => element.id);
}

/** Compares elements by stage order, then lane order, then slot, then id. */
export function comparePositions(snapshot: JourneySnapshot): (a: Element, b: Element) => number {
  const stageIndex = (id: Id): number => snapshot.stages[id]?.order ?? Number.MAX_SAFE_INTEGER;
  const laneIndex = (id: Id): number => snapshot.lanes[id]?.order ?? Number.MAX_SAFE_INTEGER;
  return (a, b) =>
    stageIndex(a.stageId) - stageIndex(b.stageId) ||
    laneIndex(a.laneId) - laneIndex(b.laneId) ||
    a.slot - b.slot ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** Returns the elements sorted by stage order, then lane order, then slot. */
export function sortByPosition(snapshot: JourneySnapshot, elements: readonly Element[]): Element[] {
  return [...elements].sort(comparePositions(snapshot));
}

/** The links that start or end at any of the given elements, sorted by id. */
export function linksTouching(snapshot: JourneySnapshot, elementIds: ReadonlySet<Id>): Link[] {
  return sortById(
    Object.values(snapshot.links).filter(
      (link) => elementIds.has(link.from) || elementIds.has(link.to),
    ),
  );
}

// --- Ids ---------------------------------------------------------------------------------------

/** What an id in a snapshot belongs to, with the entity's name or title when it has one. */
export interface IdOwner {
  kind: EntityKind;
  id: Id;
  label?: string;
}

/**
 * Every id that ids must be unique across (contract section 3): the journey, stages, lanes,
 * elements, links, outcomes, detail pages, purpose and hard limits, and the touchpoints and cast
 * members of M8, with repeats kept.
 */
export function snapshotIds(snapshot: JourneySnapshot): Id[] {
  return [
    snapshot.journey.id,
    ...Object.values(snapshot.stages).map((stage) => stage.id),
    ...Object.values(snapshot.lanes).map((lane) => lane.id),
    ...Object.values(snapshot.elements).map((element) => element.id),
    ...Object.values(snapshot.links).map((link) => link.id),
    ...Object.values(snapshot.outcomes).map((outcome) => outcome.id),
    ...Object.values(snapshot.detailPages).map((page) => page.id),
    ...(snapshot.purpose === undefined
      ? []
      : [snapshot.purpose.id, ...snapshot.purpose.hardLimits.map((limit) => limit.id)]),
    ...Object.values(snapshot.touchpoints ?? {}).map((touchpoint) => touchpoint.id),
    ...Object.values(snapshot.cast ?? {}).map((member) => member.id),
  ];
}

/** Finds what uses an id anywhere in the snapshot, or `undefined` if nothing does. */
export function findById(snapshot: JourneySnapshot, id: Id): IdOwner | undefined {
  if (snapshot.journey.id === id) {
    return { kind: 'journey', id, label: snapshot.journey.name };
  }
  const stage = snapshot.stages[id];
  if (stage !== undefined) {
    return { kind: 'stage', id, label: stage.name };
  }
  const lane = snapshot.lanes[id];
  if (lane !== undefined) {
    return { kind: 'lane', id, label: lane.name };
  }
  const element = snapshot.elements[id];
  if (element !== undefined) {
    return { kind: 'element', id, label: element.title };
  }
  if (snapshot.links[id] !== undefined) {
    return { kind: 'link', id };
  }
  if (snapshot.outcomes[id] !== undefined) {
    return { kind: 'outcome', id };
  }
  const page = snapshot.detailPages[id];
  if (page !== undefined) {
    return { kind: 'detailPage', id, label: page.title };
  }
  if (snapshot.purpose?.id === id) {
    return { kind: 'purpose', id };
  }
  if (snapshot.purpose?.hardLimits.some((limit) => limit.id === id) === true) {
    return { kind: 'hardLimit', id };
  }
  const touchpoint = ownEntry(snapshot.touchpoints, id);
  if (touchpoint !== undefined) {
    return { kind: 'touchpoint', id, label: touchpoint.name };
  }
  const member = ownEntry(snapshot.cast, id);
  if (member !== undefined) {
    return { kind: 'castMember', id, label: member.name };
  }
  return undefined;
}

/** `record[id]` for a key the record owns, so an id like `constructor` finds nothing. */
function ownEntry<T>(record: Readonly<Record<Id, T>> | undefined, id: Id): T | undefined {
  return record !== undefined && Object.hasOwn(record, id) ? record[id] : undefined;
}

/** Whether any entity in the snapshot already uses the id. */
export function hasId(snapshot: JourneySnapshot, id: Id): boolean {
  return findById(snapshot, id) !== undefined;
}

/**
 * The DUPLICATE_ID failure for a new entity whose id is already taken, or `undefined` when the
 * id is free. `kind` and `label` describe the new entity.
 */
export function duplicateIdFailure(
  snapshot: JourneySnapshot,
  kind: EntityKind,
  id: Id,
  label?: string,
): Failure | undefined {
  const owner = findById(snapshot, id);
  if (owner === undefined) {
    return undefined;
  }
  const newcomer =
    label !== undefined && label.trim() !== ''
      ? describeEntity(kind, id, label)
      : `the new ${kindWord(kind)}`;
  return fail(
    'DUPLICATE_ID',
    `The id ${id} is already used by ${describeEntity(owner.kind, owner.id, owner.label)}. ` +
      `Give ${newcomer} a new id.`,
  );
}

// --- Sources (D38) -----------------------------------------------------------------------------

/** A source with the element that holds it and its index in the element's `sources`. */
export interface SourceAt {
  element: Element;
  index: number;
  source: Source;
}

/**
 * Every source in the snapshot with where it sits, element by element in position order, each
 * element's sources in their own order. Source ids are unique across the snapshot.
 */
export function sourcesIn(snapshot: JourneySnapshot): SourceAt[] {
  return sortByPosition(snapshot, Object.values(snapshot.elements)).flatMap((element) =>
    (element.sources ?? []).map((source, index) => ({ element, index, source })),
  );
}

/** Finds a source anywhere in the snapshot by its id, or `undefined` if no element has it. */
export function findSource(snapshot: JourneySnapshot, sourceId: Id): SourceAt | undefined {
  for (const element of Object.values(snapshot.elements)) {
    const index = (element.sources ?? []).findIndex((source) => source.id === sourceId);
    const source = element.sources?.[index];
    if (source !== undefined) {
      return { element, index, source };
    }
  }
  return undefined;
}

/** Names a source for a message: `the source "Discharge policy"`. Its label is never blank. */
export function describeSource(source: Source): string {
  return `the source "${source.label}"`;
}

// --- Touchpoints and the cast (M8) -------------------------------------------------------------

/** A name as touchpoint names are compared: ignoring case (VISUAL-CONTRACT 2.1). */
export function foldName(name: string): string {
  return name.toLowerCase();
}

/** The touchpoint with this id, or `undefined`. */
export function findTouchpoint(snapshot: JourneySnapshot, id: Id): Touchpoint | undefined {
  return ownEntry(snapshot.touchpoints, id);
}

/** The cast member with this id, or `undefined`. */
export function findCastMember(snapshot: JourneySnapshot, id: Id): CastMember | undefined {
  return ownEntry(snapshot.cast, id);
}

/** The registry's touchpoints in registry order: by id, which is the order they were made in. */
export function orderedTouchpoints(snapshot: JourneySnapshot): Touchpoint[] {
  return sortById(Object.values(snapshot.touchpoints ?? {}));
}

/** The cast in order: by id, which is the order they were added in. */
export function orderedCast(snapshot: JourneySnapshot): CastMember[] {
  return sortById(Object.values(snapshot.cast ?? {}));
}

/**
 * The touchpoint whose name is `name` ignoring case, other than the one with `exceptId`, or
 * `undefined` when the name is free.
 */
export function touchpointNamed(
  snapshot: JourneySnapshot,
  name: string,
  exceptId?: Id,
): Touchpoint | undefined {
  const folded = foldName(name);
  return orderedTouchpoints(snapshot).find(
    (touchpoint) => touchpoint.id !== exceptId && foldName(touchpoint.name) === folded,
  );
}

/** The cast ids a picture names: each `who` of a scene's people, in order, repeats kept. */
export function pictureCastIds(picture: Picture | undefined): Id[] {
  return picture?.kind === 'scene' ? picture.recipe.people.map((person) => person.who) : [];
}

/** The steps that place the touchpoint, in position order. */
export function elementsPlacing(snapshot: JourneySnapshot, touchpointId: Id): Element[] {
  return sortByPosition(
    snapshot,
    Object.values(snapshot.elements).filter(
      (element) => element.touchpointIds?.includes(touchpointId) === true,
    ),
  );
}

/** The steps whose picture names the cast member, in position order. */
export function elementsPicturing(snapshot: JourneySnapshot, memberId: Id): Element[] {
  return sortByPosition(
    snapshot,
    Object.values(snapshot.elements).filter((element) =>
      pictureCastIds(element.picture).includes(memberId),
    ),
  );
}

/** Names an entity that exists in the snapshot by its name or title, or by its id otherwise. */
export function describeIn(snapshot: JourneySnapshot, kind: EntityKind, id: Id): string {
  const owner = findById(snapshot, id);
  return describeEntity(kind, id, owner?.kind === kind ? owner.label : undefined);
}
