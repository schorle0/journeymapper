import type { Element, Id, JourneySnapshot, Stage } from '@journeymapper/model';

// The model's orders, as an export reads them. The model keeps these helpers to itself, so they
// are written out here with the same rules; every export lists things in these orders, and none
// depends on the order of keys in a record.

/** Compares ids as text, the model's last tie-break everywhere. */
export function compareIds(a: Id, b: Id): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The stages in journey order (follows `journey.stageIds`). */
export function orderedStages(snapshot: JourneySnapshot): Stage[] {
  return snapshot.journey.stageIds.flatMap((id) => {
    const stage = snapshot.stages[id];
    return stage === undefined ? [] : [stage];
  });
}

/** Every element, in position order: stage order, then lane order, then slot, then id. */
export function elementsInOrder(snapshot: JourneySnapshot): Element[] {
  const stageIndex = (id: Id): number => snapshot.stages[id]?.order ?? Number.MAX_SAFE_INTEGER;
  const laneIndex = (id: Id): number => snapshot.lanes[id]?.order ?? Number.MAX_SAFE_INTEGER;
  return Object.values(snapshot.elements).sort(
    (a, b) =>
      stageIndex(a.stageId) - stageIndex(b.stageId) ||
      laneIndex(a.laneId) - laneIndex(b.laneId) ||
      a.slot - b.slot ||
      compareIds(a.id, b.id),
  );
}
