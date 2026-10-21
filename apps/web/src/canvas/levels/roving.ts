import type { GridLayout, LayoutEntity, ServiceLayout } from '@journeymapper/model';

import { entityDomId, sameEntity } from '../dom-ids';

// The roving tabindex (contract 8.1): of all the items a level can focus, exactly one is in the
// tab order, and it is the selection when the selection is on this level. These are the pure
// rules for which one; the renderers only apply them.

/** Whether the grid has an item to focus for this entity. */
function gridHasItem(layout: GridLayout, entity: LayoutEntity): boolean {
  switch (entity.kind) {
    case 'stage':
      return layout.stages.some((column) => column.stageId === entity.stageId);
    case 'lane':
      return layout.lanes.some((row) => row.laneId === entity.laneId);
    case 'cell':
      return layout.cells.some(
        (cell) => cell.stageId === entity.stageId && cell.laneId === entity.laneId,
      );
    case 'element':
      return layout.cards.some((card) => card.elementId === entity.elementId);
    case 'journey':
    case 'segment':
      return false;
  }
}

/**
 * The item of a grid level that is in the tab order: the selection when it has an item here, else
 * the first stage header, else (a grid with no stages) the first lane header, else nothing.
 */
export function gridTabStop(
  layout: GridLayout,
  selection: LayoutEntity | null,
): LayoutEntity | null {
  if (selection !== null && gridHasItem(layout, selection)) {
    return selection;
  }
  const firstStage = layout.stages[0];
  if (firstStage !== undefined) {
    return { kind: 'stage', stageId: firstStage.stageId };
  }
  const firstLane = layout.lanes[0];
  return firstLane === undefined ? null : { kind: 'lane', laneId: firstLane.laneId };
}

/**
 * The journey row of the service level that is in the tab order: the selected journey's, or the
 * row of the journey whose segment is selected (segments take no focus themselves), else the
 * first row.
 */
export function serviceTabStop(
  layout: ServiceLayout,
  selection: LayoutEntity | null,
): LayoutEntity | null {
  if (selection?.kind === 'journey' || selection?.kind === 'segment') {
    const { journeyId } = selection;
    if (layout.rows.some((row) => row.journeyId === journeyId)) {
      return { kind: 'journey', journeyId };
    }
  }
  const first = layout.rows[0];
  return first === undefined ? null : { kind: 'journey', journeyId: first.journeyId };
}

/** The attributes every focusable item carries (contract 6.3 and 8.1). */
export interface ItemAttributes {
  id: string;
  'data-entity': LayoutEntity['kind'];
  /** Left out only for an item drawn to be seen, which takes no focus at all (`staticMarks`). */
  tabIndex?: 0 | -1;
  'aria-current'?: 'true';
}

/** What a renderer needs to mark one item: the attributes to spread, and whether it is selected. */
export interface ItemMarks {
  attributes: ItemAttributes;
  /** Whether the item is the selection, for the `jm-selected` class. */
  selected: boolean;
}

/**
 * The marks of a focusable item: the id (with the canvas's prefix and the layer's suffix), the
 * kind, the tab order.
 */
export function focusableMarks(
  entity: LayoutEntity,
  tabStop: LayoutEntity | null,
  selection: LayoutEntity | null,
  idSuffix: string,
  idPrefix = '',
): ItemMarks {
  const selected = sameEntity(entity, selection);
  return {
    attributes: {
      id: entityDomId(entity, idPrefix) + idSuffix,
      'data-entity': entity.kind,
      tabIndex: sameEntity(entity, tabStop) ? 0 : -1,
      ...(selected ? { 'aria-current': 'true' as const } : {}),
    },
    selected,
  };
}

/**
 * The marks of an item drawn only to be seen: the child journey's grid at level 4 (DEPTH-CONTRACT
 * 6.2). It keeps its id and kind, but has no tabindex, so neither Tab nor a click focuses it, and it
 * is never the selection.
 */
export function staticMarks(entity: LayoutEntity, idSuffix: string, idPrefix = ''): ItemMarks {
  return {
    attributes: { id: entityDomId(entity, idPrefix) + idSuffix, 'data-entity': entity.kind },
    selected: false,
  };
}

/** Joins class names, skipping the ones that are false. */
export function classNames(...names: (string | false | undefined)[]): string {
  return names.filter((name): name is string => typeof name === 'string' && name !== '').join(' ');
}
