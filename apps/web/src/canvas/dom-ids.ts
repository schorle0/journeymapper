import type { LayoutEntity } from '@journeymapper/model';

// The DOM ids a canvas writes (contract 6.3 and 8.1). Every one of them starts with the canvas's
// `idPrefix`: empty for the one canvas of the grid, so its ids are exactly the contract's, and
// different for each canvas side by side (BRANCH-CONTRACT 6.5), which draw the same entities and
// would otherwise write the same ids.

/** Any id a canvas writes, with its prefix in front. */
export function prefixedDomId(prefix: string, id: string): string {
  return prefix + id;
}

/** The DOM id of the element that shows an entity; unique on the page for each prefix. */
export function entityDomId(entity: LayoutEntity, prefix = ''): string {
  switch (entity.kind) {
    case 'journey':
      return prefixedDomId(prefix, `jm-journey-${entity.journeyId}`);
    case 'segment':
      return prefixedDomId(prefix, `jm-segment-${entity.journeyId}-${entity.stageId}`);
    case 'stage':
      return prefixedDomId(prefix, `jm-stage-${entity.stageId}`);
    case 'lane':
      return prefixedDomId(prefix, `jm-lane-${entity.laneId}`);
    case 'cell':
      return prefixedDomId(prefix, `jm-cell-${entity.stageId}-${entity.laneId}`);
    case 'element':
      return prefixedDomId(prefix, `jm-element-${entity.elementId}`);
  }
}

/**
 * The id of a part of a step's detail at level 4 (DEPTH-CONTRACT 6.2), `jm-detail-<name>`, such as
 * `jm-detail-page-<page id>`, with the canvas's prefix in front.
 */
export function detailDomId(name: string, prefix = ''): string {
  return prefixedDomId(prefix, `jm-detail-${name}`);
}

/**
 * The prefix of the child journey's grid at level 4: the canvas's own, then `jm-child-`. So none of
 * the grid's ids repeats one the canvas writes, and looking the selection up by `entityDomId`
 * never finds a card of the child journey (DEPTH-CONTRACT 6.2).
 */
export function childGridPrefix(prefix = ''): string {
  return prefixedDomId(prefix, 'jm-child-');
}

/**
 * The id of a connector layer's arrowhead marker, grey or accent: `jm-connector-arrow` and
 * `jm-connector-arrow-accent`, with the canvas's prefix in front and the layer's suffix after (the
 * fading layer of a cross-fade has its own).
 */
export function arrowheadDomId(accent: boolean, prefix = '', suffix = ''): string {
  return prefixedDomId(prefix, `jm-connector-arrow${accent ? '-accent' : ''}${suffix}`);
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
