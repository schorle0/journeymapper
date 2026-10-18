import type { LayoutEntity } from '@journeymapper/model';

/** The DOM id of the element that shows an entity; unique on the page. */
export function entityDomId(entity: LayoutEntity): string {
  switch (entity.kind) {
    case 'journey':
      return `jm-journey-${entity.journeyId}`;
    case 'segment':
      return `jm-segment-${entity.journeyId}-${entity.stageId}`;
    case 'stage':
      return `jm-stage-${entity.stageId}`;
    case 'lane':
      return `jm-lane-${entity.laneId}`;
    case 'cell':
      return `jm-cell-${entity.stageId}-${entity.laneId}`;
    case 'element':
      return `jm-element-${entity.elementId}`;
  }
}

/**
 * Whether two entities are the same: the same kind with the same ids, or both `null`. It compares
 * the ids field by field rather than the DOM ids, so ids that contain a hyphen can't make two
 * different cells look alike.
 */
export function sameEntity(a: LayoutEntity | null, b: LayoutEntity | null): boolean {
  if (a === null || b === null) {
    return a === b;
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
