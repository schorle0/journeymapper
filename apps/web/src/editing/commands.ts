import type {
  Actor,
  Command,
  DropTarget,
  Element,
  ElementType,
  Id,
  JourneySnapshot,
  LaneKind,
  Link,
  LayoutEntity,
} from '@journeymapper/model';

import { cellElements } from './navigation';

// Command builders for every edit the app makes (docs/APP-CONTRACT.md 8.3). Pure: the caller
// passes ids, times and the actor, so a builder never makes an id or reads the clock. Each
// command is what the model's schemas accept: optional keys that have no value are left out,
// never set to `undefined`.

/** The changes `updateElement` can make. */
type ElementPatch = Extract<Command, { type: 'updateElement' }>['patch'];

// --- Elements ----------------------------------------------------------------------------------

/**
 * Adds an element at a slot of a cell. The type is `action` unless given, the title is trimmed,
 * and the element starts out verified by the actor at `now`.
 */
export function addElementCommand(input: {
  stageId: Id;
  laneId: Id;
  slot: number;
  title: string;
  type?: ElementType;
  id: Id;
  now: string;
  actor: Actor;
}): Command {
  return {
    type: 'addElement',
    element: {
      id: input.id,
      stageId: input.stageId,
      laneId: input.laneId,
      slot: input.slot,
      type: input.type ?? 'action',
      title: input.title.trim(),
      freshness: { verifiedAt: input.now, verifiedBy: input.actor },
    },
  };
}

/**
 * The change to an optional text field: `undefined` for none, `null` to remove the field, else
 * the new text. A blank text removes the field, but only when the element has one.
 */
function textChange(
  next: string | undefined,
  current: string | undefined,
): string | null | undefined {
  if (next === undefined) {
    return undefined;
  }
  if (next.trim() === '') {
    return current === undefined ? undefined : null;
  }
  return next === current ? undefined : next;
}

/**
 * Edits an element's title, type, description or owner role. The command holds only the keys
 * that differ from the element, with the title trimmed and a blank description or owner role
 * as `null` (which removes it). `null` when nothing differs, so there is nothing to send.
 */
export function updateElementCommand(
  element: Element,
  patch: { title?: string; type?: ElementType; description?: string; ownerRole?: string },
): Command | null {
  const changes: ElementPatch = {};
  if (patch.title !== undefined) {
    const title = patch.title.trim();
    if (title !== element.title) {
      changes.title = title;
    }
  }
  if (patch.type !== undefined && patch.type !== element.type) {
    changes.type = patch.type;
  }
  const description = textChange(patch.description, element.description);
  if (description !== undefined) {
    changes.description = description;
  }
  const ownerRole = textChange(patch.ownerRole, element.ownerRole);
  if (ownerRole !== undefined) {
    changes.ownerRole = ownerRole;
  }
  if (Object.keys(changes).length === 0) {
    return null;
  }
  return { type: 'updateElement', elementId: element.id, patch: changes };
}

/** Moves an element to a cell and slot (a drop target). */
export function moveElementCommand(elementId: Id, target: DropTarget): Command {
  return {
    type: 'moveElement',
    elementId,
    stageId: target.stageId,
    laneId: target.laneId,
    slot: target.slot,
  };
}

/**
 * Moves an element to a drop target, or `null` when it is already there: the same stage and
 * lane at the same slot. A drop target's slot counts the cell without the dragged element, so
 * the slot an element already has is its own place.
 */
export function moveElementTo(
  snapshot: JourneySnapshot,
  elementId: Id,
  target: DropTarget,
): Command | null {
  const element = snapshot.elements[elementId];
  if (
    element !== undefined &&
    element.stageId === target.stageId &&
    element.laneId === target.laneId &&
    element.slot === target.slot
  ) {
    return null;
  }
  return moveElementCommand(elementId, target);
}

/** Removes an element, with its links and detail pages. */
export function removeElementCommand(elementId: Id): Command {
  return { type: 'removeElement', elementId };
}

/** Marks an element as verified by the actor at `now`. */
export function verifyCommand(elementId: Id, now: string, actor: Actor): Command {
  return {
    type: 'verifyElement',
    elementId,
    freshness: { verifiedAt: now, verifiedBy: actor },
  };
}

// --- Links -------------------------------------------------------------------------------------

/** Links one element to another. */
export function linkCommand(input: { from: Id; to: Id; kind: Link['kind']; id: Id }): Command {
  return {
    type: 'linkElements',
    link: { id: input.id, from: input.from, to: input.to, kind: input.kind },
  };
}

/** Removes a link. */
export function unlinkCommand(linkId: Id): Command {
  return { type: 'unlinkElements', linkId };
}

// --- Stages and lanes --------------------------------------------------------------------------
// Names go as given (the contract trims only an element's title). The model rejects a blank one.

/** Adds a stage at an insertion point (0 to the number of stages), with no intended outcome yet. */
export function addStageCommand(input: { name: string; index: number; id: Id }): Command {
  return {
    type: 'addStage',
    stage: { id: input.id, name: input.name, intendedOutcome: '', order: input.index },
  };
}

/** Renames a stage. */
export function renameStageCommand(stageId: Id, name: string): Command {
  return { type: 'renameStage', stageId, name };
}

/** Sets what a stage is meant to achieve. Empty text clears it. */
export function setIntendedOutcomeCommand(stageId: Id, text: string): Command {
  return { type: 'setIntendedOutcome', stageId, intendedOutcome: text };
}

/** Moves a stage to a new position in the journey (0 to the number of stages less one). */
export function moveStageCommand(stageId: Id, toIndex: number): Command {
  return { type: 'moveStage', stageId, toIndex };
}

/** Adds a lane at an insertion point (0 to the number of lanes). */
export function addLaneCommand(input: {
  kind: LaneKind;
  name: string;
  index: number;
  id: Id;
}): Command {
  return {
    type: 'addLane',
    lane: { id: input.id, kind: input.kind, name: input.name, order: input.index },
  };
}

/** Moves a lane to a new position in the journey (0 to the number of lanes less one). */
export function moveLaneCommand(laneId: Id, toIndex: number): Command {
  return { type: 'moveLane', laneId, toIndex };
}

// --- Adding ------------------------------------------------------------------------------------

/**
 * Where a new element goes for the current selection (8.4): after the selected element in its
 * cell, or at the end of the selected cell. `null` for anything else, and for a selection that
 * isn't in the snapshot.
 */
export function insertionPoint(
  snapshot: JourneySnapshot,
  selection: LayoutEntity | null,
): DropTarget | null {
  switch (selection?.kind) {
    case 'element': {
      const element = snapshot.elements[selection.elementId];
      if (element === undefined) {
        return null;
      }
      return { stageId: element.stageId, laneId: element.laneId, slot: element.slot + 1 };
    }
    case 'cell': {
      if (
        snapshot.stages[selection.stageId] === undefined ||
        snapshot.lanes[selection.laneId] === undefined
      ) {
        return null;
      }
      return {
        stageId: selection.stageId,
        laneId: selection.laneId,
        slot: cellElements(snapshot, selection.stageId, selection.laneId).length,
      };
    }
    default:
      return null;
  }
}
