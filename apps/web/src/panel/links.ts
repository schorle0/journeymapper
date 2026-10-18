import type {
  Element as BlueprintElement,
  Id,
  JourneySnapshot,
  Link,
  Stage,
} from '@journeymapper/model';

import { orderedLanes, orderedStages } from '../editing/navigation';

// Which links an element has and which elements it could link to (contract 9.6). Pure.

/** A link of an element, seen from that element. */
export interface ElementLink {
  link: Link;
  /** `out` when the element is where the link starts, `in` when it is where the link ends. */
  direction: 'out' | 'in';
  /** The element at the other end. */
  other: BlueprintElement;
  /** The stage of the other element. */
  stage: Stage;
}

/** The elements in grid order: stage by stage, then lane by lane, then by slot. */
function gridOrder(snapshot: JourneySnapshot): BlueprintElement[] {
  const stageIndex = new Map(orderedStages(snapshot).map((stage, index) => [stage.id, index]));
  const laneIndex = new Map(orderedLanes(snapshot).map((lane, index) => [lane.id, index]));
  const placeOf = (element: BlueprintElement) => ({
    stage: stageIndex.get(element.stageId) ?? -1,
    lane: laneIndex.get(element.laneId) ?? -1,
    slot: element.slot,
  });
  return Object.values(snapshot.elements).toSorted((a, b) => {
    const left = placeOf(a);
    const right = placeOf(b);
    return left.stage - right.stage || left.lane - right.lane || left.slot - right.slot;
  });
}

/**
 * The links out of an element, then the links into it, each group in the grid order of the
 * element at the other end (a link id breaks a tie). A link whose other end is gone is left out:
 * the model never leaves one, but a stale snapshot shouldn't crash the panel.
 */
export function elementLinks(snapshot: JourneySnapshot, element: BlueprintElement): ElementLink[] {
  const rank = new Map<Id, number>(gridOrder(snapshot).map((other, index) => [other.id, index]));
  const found: ElementLink[] = [];
  for (const link of Object.values(snapshot.links)) {
    if (link.from !== element.id && link.to !== element.id) {
      continue;
    }
    const direction = link.from === element.id ? 'out' : 'in';
    const other = snapshot.elements[direction === 'out' ? link.to : link.from];
    const stage = other === undefined ? undefined : snapshot.stages[other.stageId];
    if (other !== undefined && stage !== undefined) {
      found.push({ link, direction, other, stage });
    }
  }
  const rankOf = (item: ElementLink): number => rank.get(item.other.id) ?? 0;
  const sorted = found.toSorted((a, b) => {
    if (rankOf(a) !== rankOf(b)) {
      return rankOf(a) - rankOf(b);
    }
    return a.link.id < b.link.id ? -1 : 1;
  });
  return [
    ...sorted.filter((item) => item.direction === 'out'),
    ...sorted.filter((item) => item.direction === 'in'),
  ];
}

/** The elements of one stage that an element could link to. */
export interface LinkTargetGroup {
  stage: Stage;
  targets: BlueprintElement[];
  /** The label of each target, "<title> (<lane name>)", by element id. */
  labels: Record<Id, string>;
}

/**
 * Every other element of the journey, grouped by stage in journey order and by lane then slot
 * inside a stage. Stages with nothing to link to are left out.
 */
export function linkTargetGroups(
  snapshot: JourneySnapshot,
  element: BlueprintElement,
): LinkTargetGroup[] {
  const ordered = gridOrder(snapshot).filter((other) => other.id !== element.id);
  return orderedStages(snapshot).flatMap((stage) => {
    const targets = ordered.filter((other) => other.stageId === stage.id);
    if (targets.length === 0) {
      return [];
    }
    const labels: Record<Id, string> = {};
    for (const target of targets) {
      const lane = snapshot.lanes[target.laneId];
      labels[target.id] = lane === undefined ? target.title : `${target.title} (${lane.name})`;
    }
    return [{ stage, targets, labels }];
  });
}
