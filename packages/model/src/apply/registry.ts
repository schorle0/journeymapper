import { capitalize, describeEntity, fail, notFound } from '../errors.js';
import type { Failure } from '../errors.js';
import type { CommandOf } from '../schemas/commands.js';
import {
  canonical,
  deepEqual,
  duplicateIdFailure,
  elementsPicturing,
  elementsPlacing,
  findCastMember,
  findTouchpoint,
  touchpointNamed,
  withoutKeys,
} from '../snapshot.js';
import type {
  ApplyResult,
  CastMember,
  Command,
  Element,
  Id,
  JourneySnapshot,
  Touchpoint,
} from '../types.js';
import type { HandlerTable } from './index.js';

// The journey's touchpoint registry and its cast (M8, VISUAL-CONTRACT 2.2, B92). Both live on the
// snapshot as records keyed by id, absent when empty, so they version, branch and merge with the
// journey. Touchpoint names are unique ignoring case. A touchpoint a step places, or a cast member
// a picture names, can't be removed (IN_USE). Each command emits one event for the touchpoint or
// the cast member, as the purpose and hard limit commands do for theirs.

// --- Shared ------------------------------------------------------------------------------------

/** `"Arrive home"`, `"Arrive home" and "Call 111"`, `"A", "B" and "C"`: the steps by title. */
function stepList(elements: readonly Element[]): string {
  const titles = elements.map((element) => `"${element.title}"`);
  const last = titles.at(-1) ?? '';
  return titles.length <= 1 ? last : `${titles.slice(0, -1).join(', ')} and ${last}`;
}

/** The registry with `touchpoint` set, or the snapshot's own when nothing changes. */
function withTouchpoint(snapshot: JourneySnapshot, touchpoint: Touchpoint): JourneySnapshot {
  return {
    ...snapshot,
    touchpoints: { ...(snapshot.touchpoints ?? {}), [touchpoint.id]: touchpoint },
  };
}

function withMember(snapshot: JourneySnapshot, member: CastMember): JourneySnapshot {
  return { ...snapshot, cast: { ...(snapshot.cast ?? {}), [member.id]: member } };
}

/** The snapshot without the touchpoint; the registry goes when it empties. */
function withoutTouchpoint(snapshot: JourneySnapshot, id: Id): JourneySnapshot {
  const rest = withoutKeys(snapshot.touchpoints ?? {}, [id]);
  const copy: JourneySnapshot = { ...snapshot, touchpoints: rest };
  if (Object.keys(rest).length === 0) {
    delete copy.touchpoints;
  }
  return copy;
}

/** The snapshot without the cast member; the cast goes when it empties. */
function withoutMember(snapshot: JourneySnapshot, id: Id): JourneySnapshot {
  const rest = withoutKeys(snapshot.cast ?? {}, [id]);
  const copy: JourneySnapshot = { ...snapshot, cast: rest };
  if (Object.keys(rest).length === 0) {
    delete copy.cast;
  }
  return copy;
}

function touchpointName(touchpoint: Touchpoint): string {
  return describeEntity('touchpoint', touchpoint.id, touchpoint.name);
}

/** The DUPLICATE_NAME failure for a touchpoint name that `holder` already has, ignoring case. */
function nameTaken(holder: Touchpoint, wanted: string, renaming?: Touchpoint): Failure {
  const start =
    renaming === undefined
      ? `The journey already has ${touchpointName(holder)}`
      : `${capitalize(touchpointName(renaming))} can't be renamed "${wanted}": the journey already has ${touchpointName(holder)}`;
  return fail(
    'DUPLICATE_NAME',
    `${start}, and touchpoint names are compared ignoring case. ` +
      (renaming === undefined
        ? 'Place that touchpoint instead, or give this one another name.'
        : 'Choose another name.'),
  );
}

// --- Touchpoints -------------------------------------------------------------------------------

function addTouchpoint(snapshot: JourneySnapshot, cmd: CommandOf<'addTouchpoint'>): ApplyResult {
  const touchpoint: Touchpoint = canonical(cmd.touchpoint);
  const duplicate = duplicateIdFailure(snapshot, 'touchpoint', touchpoint.id, touchpoint.name);
  if (duplicate !== undefined) {
    return duplicate;
  }
  const holder = touchpointNamed(snapshot, touchpoint.name);
  if (holder !== undefined) {
    return nameTaken(holder, touchpoint.name);
  }
  return {
    ok: true,
    snapshot: withTouchpoint(snapshot, touchpoint),
    events: [{ type: 'added', entity: 'touchpoint', id: touchpoint.id }],
    inverse: [{ type: 'removeTouchpoint', touchpointId: touchpoint.id }],
  };
}

type TouchpointPatch = CommandOf<'updateTouchpoint'>['patch'];

function updateTouchpoint(
  snapshot: JourneySnapshot,
  cmd: CommandOf<'updateTouchpoint'>,
): ApplyResult {
  const old = findTouchpoint(snapshot, cmd.touchpointId);
  if (old === undefined) {
    return notFound('touchpoint', cmd.touchpointId);
  }
  // Only the keys that hold a value are set; the inverse restores exactly those keys, with null
  // for a description or an owner the touchpoint didn't have.
  const patch = canonical(cmd.patch);
  const next: Touchpoint = { ...old };
  const undo: TouchpointPatch = {};
  if (patch.name !== undefined) {
    const holder = touchpointNamed(snapshot, patch.name, old.id);
    if (holder !== undefined) {
      return nameTaken(holder, patch.name, old);
    }
    undo.name = old.name;
    next.name = patch.name;
  }
  if (patch.kind !== undefined) {
    undo.kind = old.kind;
    next.kind = patch.kind;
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
  const inverse: Command[] = [{ type: 'updateTouchpoint', touchpointId: old.id, patch: undo }];
  if (deepEqual(old, next)) {
    return { ok: true, snapshot, events: [], inverse };
  }
  return {
    ok: true,
    snapshot: withTouchpoint(snapshot, next),
    events: [{ type: 'changed', entity: 'touchpoint', id: old.id }],
    inverse,
  };
}

function removeTouchpoint(
  snapshot: JourneySnapshot,
  cmd: CommandOf<'removeTouchpoint'>,
): ApplyResult {
  const touchpoint = findTouchpoint(snapshot, cmd.touchpointId);
  if (touchpoint === undefined) {
    return notFound('touchpoint', cmd.touchpointId);
  }
  const placing = elementsPlacing(snapshot, touchpoint.id);
  if (placing.length > 0) {
    return fail(
      'IN_USE',
      `${capitalize(touchpointName(touchpoint))} is placed on ${stepList(placing)}. ` +
        `Take it off ${placing.length === 1 ? 'that step' : 'those steps'} first, then remove it.`,
    );
  }
  return {
    ok: true,
    snapshot: withoutTouchpoint(snapshot, touchpoint.id),
    events: [{ type: 'removed', entity: 'touchpoint', id: touchpoint.id }],
    inverse: [{ type: 'addTouchpoint', touchpoint }],
  };
}

// --- The cast ----------------------------------------------------------------------------------

function addCastMember(snapshot: JourneySnapshot, cmd: CommandOf<'addCastMember'>): ApplyResult {
  const member: CastMember = canonical(cmd.member);
  const duplicate = duplicateIdFailure(snapshot, 'castMember', member.id, member.name);
  if (duplicate !== undefined) {
    return duplicate;
  }
  return {
    ok: true,
    snapshot: withMember(snapshot, member),
    events: [{ type: 'added', entity: 'castMember', id: member.id }],
    inverse: [{ type: 'removeCastMember', memberId: member.id }],
  };
}

type MemberPatch = CommandOf<'updateCastMember'>['patch'];

function updateCastMember(
  snapshot: JourneySnapshot,
  cmd: CommandOf<'updateCastMember'>,
): ApplyResult {
  const old = findCastMember(snapshot, cmd.memberId);
  if (old === undefined) {
    return notFound('castMember', cmd.memberId);
  }
  const patch = canonical(cmd.patch);
  const next: CastMember = { ...old };
  const undo: MemberPatch = {};
  if (patch.name !== undefined) {
    undo.name = old.name;
    next.name = patch.name;
  }
  if (patch.role !== undefined) {
    undo.role = old.role;
    next.role = patch.role;
  }
  if (patch.look !== undefined) {
    undo.look = old.look;
    next.look = patch.look;
  }
  const inverse: Command[] = [{ type: 'updateCastMember', memberId: old.id, patch: undo }];
  if (deepEqual(old, next)) {
    return { ok: true, snapshot, events: [], inverse };
  }
  return {
    ok: true,
    snapshot: withMember(snapshot, next),
    events: [{ type: 'changed', entity: 'castMember', id: old.id }],
    inverse,
  };
}

function removeCastMember(
  snapshot: JourneySnapshot,
  cmd: CommandOf<'removeCastMember'>,
): ApplyResult {
  const member = findCastMember(snapshot, cmd.memberId);
  if (member === undefined) {
    return notFound('castMember', cmd.memberId);
  }
  const picturing = elementsPicturing(snapshot, member.id);
  if (picturing.length > 0) {
    return fail(
      'IN_USE',
      `${capitalize(describeEntity('castMember', member.id, member.name))} is in the ` +
        `${picturing.length === 1 ? 'picture' : 'pictures'} for ${stepList(picturing)}. ` +
        `Take them out of ${picturing.length === 1 ? 'that picture' : 'those pictures'} first, ` +
        `then remove them from the cast.`,
    );
  }
  return {
    ok: true,
    snapshot: withoutMember(snapshot, member.id),
    events: [{ type: 'removed', entity: 'castMember', id: member.id }],
    inverse: [{ type: 'addCastMember', member }],
  };
}

export const registryHandlers = {
  addTouchpoint,
  updateTouchpoint,
  removeTouchpoint,
  addCastMember,
  updateCastMember,
  removeCastMember,
} satisfies HandlerTable;
