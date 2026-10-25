import { capitalize, describeEntity, fail, notFound, plural } from '../errors.js';
import type { CommandOf } from '../schemas/commands.js';
import {
  canonical,
  cellElementIds,
  deepEqual,
  describeIn,
  duplicateIdFailure,
  insertAt,
  linksTouching,
  renumberSlots,
  sortByPosition,
  withoutKeys,
} from '../snapshot.js';
import type {
  ApplyResult,
  Command,
  DomainEvent,
  Element,
  Id,
  JourneySnapshot,
  Lane,
} from '../types.js';
import type { HandlerTable } from './index.js';
import { sourceIdsFailure } from './sources.js';
import { visualFieldsFailure, withCanonicalStatus } from './visual.js';

// Element commands (contract section 3.2): add, update, move, remove, link and unlink.

// --- Shared with the structure commands --------------------------------------------------------

/** What removing a set of elements did: the new snapshot, its events and the exact inverse. */
export interface ElementRemoval {
  snapshot: JourneySnapshot;
  events: DomainEvent[];
  inverse: Command[];
}

/** A copy of the element without `detailIds`, the shape `addElement` takes. Sources stay (D38). */
export function withoutDetailIds(element: Element): Omit<Element, 'detailIds'> {
  const copy = { ...element };
  delete copy.detailIds;
  return copy;
}

/**
 * Removes elements with their links, detail pages and sources, and closes the gaps in their
 * cells. The inverse follows the contract: `addElement` for each element by stage order, lane
 * order, then slot, with its old slot, no `detailIds` and its sources as they were (D38); then
 * `addDetailPage` for each page, element by element, at its old index; then `linkElements` for
 * each removed link, sorted by id. Events follow the same order. Used by `removeElement`, and by
 * `removeStage` and `removeLane` when they cascade.
 */
export function removeElements(
  snapshot: JourneySnapshot,
  elementIds: ReadonlySet<Id>,
): ElementRemoval {
  const removed = sortByPosition(
    snapshot,
    Object.values(snapshot.elements).filter((element) => elementIds.has(element.id)),
  );
  const pages = removed.flatMap((element) =>
    (element.detailIds ?? []).flatMap((pageId, index) => {
      const page = snapshot.detailPages[pageId];
      return page === undefined ? [] : [{ page, index }];
    }),
  );
  const links = linksTouching(snapshot, elementIds);

  let elements = withoutKeys(snapshot.elements, elementIds);
  const cells = new Set(removed.map((element) => `${element.stageId}|${element.laneId}`));
  for (const element of removed) {
    const key = `${element.stageId}|${element.laneId}`;
    if (cells.delete(key)) {
      elements = renumberSlots(elements, cellElementIds(elements, element.stageId, element.laneId));
    }
  }

  return {
    snapshot: {
      ...snapshot,
      elements,
      links: withoutKeys(
        snapshot.links,
        links.map((link) => link.id),
      ),
      detailPages: withoutKeys(
        snapshot.detailPages,
        pages.map(({ page }) => page.id),
      ),
    },
    events: [
      ...removed.map((element): DomainEvent => ({
        type: 'removed',
        entity: 'element',
        id: element.id,
      })),
      ...pages.map(({ page }): DomainEvent => ({
        type: 'removed',
        entity: 'detailPage',
        id: page.id,
      })),
      ...links.map((link): DomainEvent => ({ type: 'removed', entity: 'link', id: link.id })),
    ],
    inverse: [
      ...removed.map((element): Command => ({
        type: 'addElement',
        element: withoutDetailIds(element),
      })),
      ...pages.map(({ page, index }): Command => ({ type: 'addDetailPage', page, index })),
      ...links.map((link): Command => ({ type: 'linkElements', link })),
    ],
  };
}

/** The reason an agent task can't sit in a lane, or `undefined` if the lane is an agent lane. */
function agentLaneFailure(title: string, id: Id, lane: Lane): ApplyResult | undefined {
  if (lane.kind === 'agent') {
    return undefined;
  }
  return fail(
    'AGENT_LANE_REQUIRED',
    `${capitalize(describeEntity('element', id, title))} is an agent task, so it must sit in an agent lane, ` +
      `and ${describeEntity('lane', lane.id, lane.name)} is a ${lane.kind} lane. Choose an agent lane, or change the element's type.`,
  );
}

function agentBindingFailure(title: string, id: Id): ApplyResult {
  return fail(
    'AGENT_BINDING_REQUIRED',
    `${capitalize(describeEntity('element', id, title))} is an agent task, so it needs an agent binding ` +
      `with an accountable role. Add the binding, or change the element's type.`,
  );
}

function slotFailure(
  snapshot: JourneySnapshot,
  title: string,
  id: Id,
  stageId: Id,
  laneId: Id,
  slot: number,
  count: number,
): ApplyResult {
  return fail(
    'INVALID_POSITION',
    `${capitalize(describeEntity('element', id, title))} can't go in slot ${slot}: the cell where ` +
      `${describeIn(snapshot, 'stage', stageId)} meets ${describeIn(snapshot, 'lane', laneId)} holds ` +
      `${plural(count, 'other element')}, so use a slot from 0 to ${count}.`,
  );
}

// --- Handlers ----------------------------------------------------------------------------------

function addElement(snapshot: JourneySnapshot, cmd: CommandOf<'addElement'>): ApplyResult {
  const element: Element = withCanonicalStatus(canonical(cmd.element));
  const duplicate =
    duplicateIdFailure(snapshot, 'element', element.id, element.title) ??
    sourceIdsFailure(snapshot, element, element.sources ?? []); // D38: as addSource checks them
  if (duplicate !== undefined) {
    return duplicate;
  }
  const stage = snapshot.stages[element.stageId];
  if (stage === undefined) {
    return notFound('stage', element.stageId);
  }
  const lane = snapshot.lanes[element.laneId];
  if (lane === undefined) {
    return notFound('lane', element.laneId);
  }
  const cellIds = cellElementIds(snapshot.elements, stage.id, lane.id);
  if (element.slot > cellIds.length) {
    return slotFailure(
      snapshot,
      element.title,
      element.id,
      stage.id,
      lane.id,
      element.slot,
      cellIds.length,
    );
  }
  if (element.type === 'agentTask') {
    const laneFailure = agentLaneFailure(element.title, element.id, lane);
    if (laneFailure !== undefined) {
      return laneFailure;
    }
    if (element.agent === undefined) {
      return agentBindingFailure(element.title, element.id);
    }
  }
  if (element.childJourneyId === snapshot.journey.id) {
    return fail(
      'CHILD_JOURNEY_SELF',
      `${capitalize(describeEntity('element', element.id, element.title))} can't open its own journey ` +
        `as a child journey. Choose another journey, or leave childJourneyId out.`,
    );
  }
  // M8: checked as updateElement checks them.
  const visual = visualFieldsFailure(snapshot, element);
  if (visual !== undefined) {
    return visual;
  }

  const ids = insertAt(cellIds, element.slot, element.id);
  return {
    ok: true,
    snapshot: {
      ...snapshot,
      elements: renumberSlots({ ...snapshot.elements, [element.id]: element }, ids),
    },
    events: [{ type: 'added', entity: 'element', id: element.id }],
    inverse: [{ type: 'removeElement', elementId: element.id }],
  };
}

type ElementPatch = CommandOf<'updateElement'>['patch'];

function updateElement(snapshot: JourneySnapshot, cmd: CommandOf<'updateElement'>): ApplyResult {
  const old = snapshot.elements[cmd.elementId];
  if (old === undefined) {
    return notFound('element', cmd.elementId);
  }
  const { patch } = cmd;
  const next: Element = { ...old };
  const undo: ElementPatch = {};
  if (patch.type !== undefined) {
    undo.type = old.type;
    next.type = patch.type;
  }
  if (patch.title !== undefined) {
    undo.title = old.title;
    next.title = patch.title;
  }
  if (patch.description !== undefined) {
    undo.description = old.description ?? null;
    if (patch.description === null) {
      delete next.description;
    } else {
      next.description = patch.description;
    }
  }
  if (patch.ownerRole !== undefined) {
    undo.ownerRole = old.ownerRole ?? null;
    if (patch.ownerRole === null) {
      delete next.ownerRole;
    } else {
      next.ownerRole = patch.ownerRole;
    }
  }
  setVisualFields(old, next, canonical(patch), undo);
  const visual = visualFieldsFailure(snapshot, next);
  if (visual !== undefined) {
    return visual;
  }
  if (next.type === 'agentTask') {
    const lane = snapshot.lanes[next.laneId];
    const laneFailure =
      lane === undefined ? undefined : agentLaneFailure(next.title, next.id, lane);
    if (laneFailure !== undefined) {
      return laneFailure;
    }
    if (next.agent === undefined) {
      return agentBindingFailure(next.title, next.id);
    }
  }

  const changed = !deepEqual(old, next);
  return {
    ok: true,
    snapshot: changed
      ? { ...snapshot, elements: { ...snapshot.elements, [next.id]: next } }
      : snapshot,
    events: changed ? [{ type: 'changed', entity: 'element', id: next.id }] : [],
    inverse: [{ type: 'updateElement', elementId: next.id, patch: undo }],
  };
}

/**
 * Sets the M8 fields the patch holds on `next`, and their old values on `undo` (`null` where the
 * field was absent). `null` removes a field; a status of `null` or `live` leaves the status out,
 * since a step without one is live. A status other than `planned` takes `plannedFor` with it
 * unless the patch sets `plannedFor` itself, and the inverse puts it back.
 */
function setVisualFields(
  old: Element,
  next: Element,
  patch: ElementPatch,
  undo: ElementPatch,
): void {
  if (patch.picture !== undefined) {
    undo.picture = old.picture ?? null;
    if (patch.picture === null) {
      delete next.picture;
    } else {
      next.picture = patch.picture;
    }
  }
  if (patch.feeling !== undefined) {
    undo.feeling = old.feeling ?? null;
    if (patch.feeling === null) {
      delete next.feeling;
    } else {
      next.feeling = patch.feeling;
    }
  }
  if (patch.status !== undefined) {
    undo.status = old.status ?? null;
    if (patch.status === null || patch.status === 'live') {
      delete next.status;
    } else {
      next.status = patch.status;
    }
  }
  if (patch.plannedFor !== undefined) {
    undo.plannedFor = old.plannedFor ?? null;
    if (patch.plannedFor === null) {
      delete next.plannedFor;
    } else {
      next.plannedFor = patch.plannedFor;
    }
  } else if (
    patch.status !== undefined &&
    next.status !== 'planned' &&
    old.plannedFor !== undefined
  ) {
    undo.plannedFor = old.plannedFor;
    delete next.plannedFor;
  }
  if (patch.touchpointIds !== undefined) {
    undo.touchpointIds = old.touchpointIds ?? null;
    if (patch.touchpointIds === null) {
      delete next.touchpointIds;
    } else {
      next.touchpointIds = patch.touchpointIds;
    }
  }
}

function moveElement(snapshot: JourneySnapshot, cmd: CommandOf<'moveElement'>): ApplyResult {
  const element = snapshot.elements[cmd.elementId];
  if (element === undefined) {
    return notFound('element', cmd.elementId);
  }
  const stage = snapshot.stages[cmd.stageId];
  if (stage === undefined) {
    return notFound('stage', cmd.stageId);
  }
  const lane = snapshot.lanes[cmd.laneId];
  if (lane === undefined) {
    return notFound('lane', cmd.laneId);
  }
  const sameCell = element.stageId === stage.id && element.laneId === lane.id;
  const sourceIds = cellElementIds(snapshot.elements, element.stageId, element.laneId).filter(
    (id) => id !== element.id,
  );
  const targetIds = sameCell ? sourceIds : cellElementIds(snapshot.elements, stage.id, lane.id);
  if (cmd.slot > targetIds.length) {
    return slotFailure(
      snapshot,
      element.title,
      element.id,
      stage.id,
      lane.id,
      cmd.slot,
      targetIds.length,
    );
  }
  if (element.type === 'agentTask') {
    const laneFailure = agentLaneFailure(element.title, element.id, lane);
    if (laneFailure !== undefined) {
      return laneFailure;
    }
  }

  const inverse: Command[] = [
    {
      type: 'moveElement',
      elementId: element.id,
      stageId: element.stageId,
      laneId: element.laneId,
      slot: element.slot,
    },
  ];
  if (sameCell && cmd.slot === element.slot) {
    return { ok: true, snapshot, events: [], inverse };
  }

  let elements: Record<Id, Element> = {
    ...snapshot.elements,
    [element.id]: { ...element, stageId: stage.id, laneId: lane.id, slot: cmd.slot },
  };
  elements = renumberSlots(elements, insertAt(targetIds, cmd.slot, element.id));
  if (!sameCell) {
    elements = renumberSlots(elements, sourceIds);
  }
  return {
    ok: true,
    snapshot: { ...snapshot, elements },
    events: [{ type: 'moved', entity: 'element', id: element.id }],
    inverse,
  };
}

function removeElement(snapshot: JourneySnapshot, cmd: CommandOf<'removeElement'>): ApplyResult {
  if (snapshot.elements[cmd.elementId] === undefined) {
    return notFound('element', cmd.elementId);
  }
  return { ok: true, ...removeElements(snapshot, new Set([cmd.elementId])) };
}

function linkElements(snapshot: JourneySnapshot, cmd: CommandOf<'linkElements'>): ApplyResult {
  const link = canonical(cmd.link);
  const duplicate = duplicateIdFailure(snapshot, 'link', link.id);
  if (duplicate !== undefined) {
    return duplicate;
  }
  const from = snapshot.elements[link.from];
  if (from === undefined) {
    return notFound('element', link.from);
  }
  const to = snapshot.elements[link.to];
  if (to === undefined) {
    return notFound('element', link.to);
  }
  if (from.id === to.id) {
    return fail(
      'SELF_LINK',
      `A link can't join ${describeEntity('element', from.id, from.title)} to itself. Choose two different elements.`,
    );
  }
  const existing = Object.values(snapshot.links).find(
    (other) => other.from === link.from && other.to === link.to && other.kind === link.kind,
  );
  if (existing !== undefined) {
    return fail(
      'DUPLICATE_LINK',
      `${capitalize(describeEntity('element', from.id, from.title))} already has a ${link.kind} link to ` +
        `${describeEntity('element', to.id, to.title)} (${existing.id}). Keep that one, or use another kind.`,
    );
  }
  return {
    ok: true,
    snapshot: { ...snapshot, links: { ...snapshot.links, [link.id]: link } },
    events: [{ type: 'added', entity: 'link', id: link.id }],
    inverse: [{ type: 'unlinkElements', linkId: link.id }],
  };
}

function unlinkElements(snapshot: JourneySnapshot, cmd: CommandOf<'unlinkElements'>): ApplyResult {
  const link = snapshot.links[cmd.linkId];
  if (link === undefined) {
    return notFound('link', cmd.linkId);
  }
  return {
    ok: true,
    snapshot: { ...snapshot, links: withoutKeys(snapshot.links, [link.id]) },
    events: [{ type: 'removed', entity: 'link', id: link.id }],
    inverse: [{ type: 'linkElements', link }],
  };
}

export const elementHandlers = {
  addElement,
  updateElement,
  moveElement,
  removeElement,
  linkElements,
  unlinkElements,
} satisfies HandlerTable;
