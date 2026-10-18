import type { Id, JourneySnapshot, LayoutEntity } from '@journeymapper/model';

import type { Focus } from './levels';

// Small, pure questions about layout entities and focuses that the view modules share. Not part
// of the view's public API.

/** Whether two entities are the same, field by field. */
export function sameEntity(a: LayoutEntity | null, b: LayoutEntity | null): boolean {
  if (a === b) {
    return true;
  }
  if (a === null || b === null || a.kind !== b.kind) {
    return false;
  }
  switch (a.kind) {
    case 'journey':
      return b.kind === 'journey' && a.journeyId === b.journeyId;
    case 'segment':
      return b.kind === 'segment' && a.journeyId === b.journeyId && a.stageId === b.stageId;
    case 'stage':
      return b.kind === 'stage' && a.stageId === b.stageId;
    case 'lane':
      return b.kind === 'lane' && a.laneId === b.laneId;
    case 'cell':
      return b.kind === 'cell' && a.stageId === b.stageId && a.laneId === b.laneId;
    case 'element':
      return b.kind === 'element' && a.elementId === b.elementId;
  }
}

/** Whether two focuses name the same things. */
export function sameFocus(a: Focus, b: Focus): boolean {
  return (
    a.serviceId === b.serviceId &&
    a.journeyId === b.journeyId &&
    a.stageId === b.stageId &&
    a.elementId === b.elementId
  );
}

/** The stage an entity belongs to in a journey, or `null` for a lane, the journey, or a missing element. */
export function entityStageId(snapshot: JourneySnapshot, entity: LayoutEntity): Id | null {
  switch (entity.kind) {
    case 'element':
      return snapshot.elements[entity.elementId]?.stageId ?? null;
    case 'cell':
    case 'stage':
    case 'segment':
      return entity.stageId;
    case 'lane':
    case 'journey':
      return null;
  }
}

/** Whether an entity exists in a journey's snapshot. A segment counts as its stage. */
export function entityExists(snapshot: JourneySnapshot, entity: LayoutEntity): boolean {
  switch (entity.kind) {
    case 'element':
      return snapshot.elements[entity.elementId] !== undefined;
    case 'cell':
      return (
        snapshot.stages[entity.stageId] !== undefined && snapshot.lanes[entity.laneId] !== undefined
      );
    case 'stage':
      return snapshot.stages[entity.stageId] !== undefined;
    case 'lane':
      return snapshot.lanes[entity.laneId] !== undefined;
    case 'journey':
      return entity.journeyId === snapshot.journey.id;
    case 'segment':
      return (
        entity.journeyId === snapshot.journey.id && snapshot.stages[entity.stageId] !== undefined
      );
  }
}
