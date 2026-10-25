import { describe, expect, it } from 'vitest';

import { checkInvariants } from '../invariants.js';
import {
  applyInverse,
  codeOf,
  entityAt,
  fixedActor,
  fixtureCast,
  fixtureId,
  fixtureTouchpoints,
  IDS,
  mustApply,
  smallJourneySnapshot,
  VISUAL_IDS,
  visualJourneySnapshot,
} from '../testing/index.js';
import type { CastMember, Command, JourneySnapshot, Touchpoint } from '../types.js';
import { apply } from './index.js';

// Unit tests for the journey's touchpoint registry and cast (VISUAL-CONTRACT 2.2, B92):
// addTouchpoint, updateTouchpoint, removeTouchpoint, addCastMember, updateCastMember and
// removeCastMember, with their checks, errors, effects, events and exact inverses.

const S = smallJourneySnapshot;
const V = visualJourneySnapshot;
const E = IDS.elements;
const T = VISUAL_IDS.touchpoints;
const CAST = VISUAL_IDS.cast;
const missing = fixtureId(999);

function failure(snapshot: JourneySnapshot, cmd: Command): { code: string; message: string } {
  const result = apply(snapshot, cmd, fixedActor);
  if (result.ok) {
    throw new Error(`${cmd.type} was expected to fail.`);
  }
  return result.error;
}

/** Applies the command, then its inverse: the snapshot must come back exactly, and stay sound. */
function expectRoundTrip(snapshot: JourneySnapshot, cmd: Command): JourneySnapshot {
  const result = mustApply(snapshot, cmd);
  expect(checkInvariants(result.snapshot)).toStrictEqual([]);
  expect(applyInverse(result.snapshot, result.inverse)).toStrictEqual(snapshot);
  return result.snapshot;
}

const gpLine: Touchpoint = { id: fixtureId(200), name: 'GP phone line', kind: 'channel' };
const sam: CastMember = {
  id: fixtureId(201),
  name: 'Sam',
  role: 'Link worker',
  look: { hair: 'red', build: 'tall' },
};

// --- Touchpoints -------------------------------------------------------------------------------

describe('addTouchpoint', () => {
  it('creates the registry with the first touchpoint, and takes it away on undo', () => {
    const result = mustApply(S, { type: 'addTouchpoint', touchpoint: gpLine });
    expect(result.snapshot).toStrictEqual({ ...S, touchpoints: { [gpLine.id]: gpLine } });
    expect(result.events).toStrictEqual([{ type: 'added', entity: 'touchpoint', id: gpLine.id }]);
    expect(result.inverse).toStrictEqual([{ type: 'removeTouchpoint', touchpointId: gpLine.id }]);
    const back = applyInverse(result.snapshot, result.inverse);
    expect(back).toStrictEqual(S);
    expect(Object.hasOwn(back, 'touchpoints')).toBe(false);
  });

  it('adds to a registry that has touchpoints, keeping the touchpoint as given', () => {
    const full: Touchpoint = {
      ...gpLine,
      description: '  The surgery line,\nfrom 8am. ',
      ownerRole: ' Receptionist ',
    };
    const after = expectRoundTrip(V, { type: 'addTouchpoint', touchpoint: full });
    expect(entityAt(after.touchpoints ?? {}, gpLine.id)).toStrictEqual(full);
    expect(Object.keys(after.touchpoints ?? {})).toHaveLength(5);
  });

  it('leaves out a description or owner sent as undefined', () => {
    const result = mustApply(S, {
      type: 'addTouchpoint',
      touchpoint: { ...gpLine, description: undefined, ownerRole: undefined },
    });
    expect(Object.keys(entityAt(result.snapshot.touchpoints ?? {}, gpLine.id))).toStrictEqual([
      'id',
      'name',
      'kind',
    ]);
    expect(checkInvariants(result.snapshot)).toStrictEqual([]);
  });

  it('rejects an id anything in the journey has with DUPLICATE_ID', () => {
    expect(
      failure(V, { type: 'addTouchpoint', touchpoint: { ...gpLine, id: E.leaveWard } }),
    ).toStrictEqual({
      code: 'DUPLICATE_ID',
      message:
        `The id ${E.leaveWard} is already used by the element "Leave the ward". Give the ` +
        'touchpoint "GP phone line" a new id.',
    });
    for (const taken of [T.home, CAST.grace, IDS.journey]) {
      expect(
        codeOf(
          apply(V, { type: 'addTouchpoint', touchpoint: { ...gpLine, id: taken } }, fixedActor),
        ),
      ).toBe('DUPLICATE_ID');
    }
  });

  it('rejects a name the registry has, ignoring case, with DUPLICATE_NAME', () => {
    expect(
      failure(V, { type: 'addTouchpoint', touchpoint: { ...gpLine, name: 'ward PHONE' } }),
    ).toStrictEqual({
      code: 'DUPLICATE_NAME',
      message:
        'The journey already has the touchpoint "Ward phone", and touchpoint names are compared ' +
        'ignoring case. Place that touchpoint instead, or give this one another name.',
    });
    // Only case is ignored: spaces and accents still tell names apart.
    expectRoundTrip(V, { type: 'addTouchpoint', touchpoint: { ...gpLine, name: 'Ward phone ' } });
    expectRoundTrip(V, { type: 'addTouchpoint', touchpoint: { ...gpLine, name: 'Wärd phone' } });
  });

  it('checks DUPLICATE_ID before DUPLICATE_NAME', () => {
    expect(
      codeOf(
        apply(
          V,
          { type: 'addTouchpoint', touchpoint: { ...gpLine, id: T.home, name: 'Home' } },
          fixedActor,
        ),
      ),
    ).toBe('DUPLICATE_ID');
  });
});

describe('updateTouchpoint', () => {
  const change = (patch: Extract<Command, { type: 'updateTouchpoint' }>['patch']): Command => ({
    type: 'updateTouchpoint',
    touchpointId: T.wardPhone,
    patch,
  });

  it('sets each field, with a changed event and the old values of the patched keys as the inverse', () => {
    const result = mustApply(
      V,
      change({ name: 'Ward line', kind: 'system', description: null, ownerRole: 'Sister' }),
    );
    expect(entityAt(result.snapshot.touchpoints ?? {}, T.wardPhone)).toStrictEqual({
      id: T.wardPhone,
      name: 'Ward line',
      kind: 'system',
      ownerRole: 'Sister',
    });
    expect(result.events).toStrictEqual([
      { type: 'changed', entity: 'touchpoint', id: T.wardPhone },
    ]);
    expect(result.inverse).toStrictEqual([
      change({
        name: 'Ward phone',
        kind: 'channel',
        description: "The ward's direct line, answered by the ward clerk.",
        ownerRole: 'Ward clerk',
      }),
    ]);
    expect(applyInverse(result.snapshot, result.inverse)).toStrictEqual(V);
  });

  it('adds a description or owner it lacked, and gives null back on undo', () => {
    const result = mustApply(V, {
      type: 'updateTouchpoint',
      touchpointId: T.letter,
      patch: { description: 'Sent home with the person.', ownerRole: 'Ward clerk' },
    });
    expect(result.inverse).toStrictEqual([
      {
        type: 'updateTouchpoint',
        touchpointId: T.letter,
        patch: { description: null, ownerRole: null },
      },
    ]);
    expect(applyInverse(result.snapshot, result.inverse)).toStrictEqual(V);
  });

  it('renames a touchpoint to its own name in another case', () => {
    const after = expectRoundTrip(V, change({ name: 'WARD PHONE' }));
    expect(entityAt(after.touchpoints ?? {}, T.wardPhone).name).toBe('WARD PHONE');
  });

  it("rejects another touchpoint's name, ignoring case, with DUPLICATE_NAME", () => {
    expect(failure(V, change({ name: 'home' }))).toStrictEqual({
      code: 'DUPLICATE_NAME',
      message:
        'The touchpoint "Ward phone" can\'t be renamed "home": the journey already has the ' +
        'touchpoint "Home", and touchpoint names are compared ignoring case. Choose another name.',
    });
  });

  it('rejects a missing touchpoint with NOT_FOUND', () => {
    expect(
      failure(V, { type: 'updateTouchpoint', touchpointId: missing, patch: { name: 'X' } }),
    ).toStrictEqual({
      code: 'NOT_FOUND',
      message: `There is no touchpoint with the id ${missing}. Check the id and send the command again.`,
    });
    expect(
      codeOf(
        apply(
          S,
          { type: 'updateTouchpoint', touchpointId: T.home, patch: { name: 'X' } },
          fixedActor,
        ),
      ),
    ).toBe('NOT_FOUND');
  });

  it('changes nothing for the values it has, and keeps the steps that place it as they are', () => {
    const touchpoint = fixtureTouchpoints.wardPhone;
    const result = mustApply(V, change({ name: touchpoint.name, kind: touchpoint.kind }));
    expect(result.snapshot).toBe(V);
    expect(result.events).toStrictEqual([]);
    const renamed = mustApply(V, change({ name: 'Ward line' })).snapshot;
    expect(renamed.elements).toBe(V.elements);
  });
});

describe('removeTouchpoint', () => {
  it('removes a touchpoint no step places, and adds it back on undo', () => {
    const result = mustApply(V, { type: 'removeTouchpoint', touchpointId: T.home });
    expect(Object.hasOwn(result.snapshot.touchpoints ?? {}, T.home)).toBe(false);
    expect(result.events).toStrictEqual([{ type: 'removed', entity: 'touchpoint', id: T.home }]);
    expect(result.inverse).toStrictEqual([
      { type: 'addTouchpoint', touchpoint: fixtureTouchpoints.home },
    ]);
    expect(applyInverse(result.snapshot, result.inverse)).toStrictEqual(V);
  });

  it('takes the registry away with its last touchpoint', () => {
    const one = mustApply(S, { type: 'addTouchpoint', touchpoint: gpLine }).snapshot;
    const none = mustApply(one, { type: 'removeTouchpoint', touchpointId: gpLine.id }).snapshot;
    expect(none).toStrictEqual(S);
    expect(Object.hasOwn(none, 'touchpoints')).toBe(false);
  });

  it('rejects a touchpoint a step places with IN_USE, naming the steps in grid order', () => {
    expect(failure(V, { type: 'removeTouchpoint', touchpointId: T.wardPhone })).toStrictEqual({
      code: 'IN_USE',
      message:
        'The touchpoint "Ward phone" is placed on "Arrive on the ward" and "Leave the ward". ' +
        'Take it off those steps first, then remove it.',
    });
    expect(failure(V, { type: 'removeTouchpoint', touchpointId: T.record }).message).toBe(
      'The touchpoint "Shared care record" is placed on "Book transport". Take it off that step ' +
        'first, then remove it.',
    );
    // Once the steps let go of it, it can go.
    const freed = mustApply(V, {
      type: 'updateElement',
      elementId: E.bookTransport,
      patch: { touchpointIds: null },
    }).snapshot;
    expectRoundTrip(freed, { type: 'removeTouchpoint', touchpointId: T.record });
  });

  it('rejects a missing touchpoint with NOT_FOUND, before IN_USE', () => {
    expect(codeOf(apply(V, { type: 'removeTouchpoint', touchpointId: missing }, fixedActor))).toBe(
      'NOT_FOUND',
    );
  });
});

// --- The cast ----------------------------------------------------------------------------------

describe('addCastMember', () => {
  it('creates the cast with its first member, and takes it away on undo', () => {
    const result = mustApply(S, { type: 'addCastMember', member: sam });
    expect(result.snapshot).toStrictEqual({ ...S, cast: { [sam.id]: sam } });
    expect(result.events).toStrictEqual([{ type: 'added', entity: 'castMember', id: sam.id }]);
    expect(result.inverse).toStrictEqual([{ type: 'removeCastMember', memberId: sam.id }]);
    expect(applyInverse(result.snapshot, result.inverse)).toStrictEqual(S);
  });

  it("takes a name someone else in the cast has: names needn't be unique", () => {
    expectRoundTrip(V, { type: 'addCastMember', member: { ...sam, name: 'Grace' } });
  });

  it('rejects an id anything in the journey has with DUPLICATE_ID', () => {
    expect(failure(V, { type: 'addCastMember', member: { ...sam, id: T.home } })).toStrictEqual({
      code: 'DUPLICATE_ID',
      message: `The id ${T.home} is already used by the touchpoint "Home". Give the cast member "Sam" a new id.`,
    });
    expect(
      codeOf(apply(V, { type: 'addCastMember', member: { ...sam, id: CAST.femi } }, fixedActor)),
    ).toBe('DUPLICATE_ID');
  });

  it('keeps the look as given, and drops a look key sent as undefined', () => {
    const result = mustApply(S, {
      type: 'addCastMember',
      member: { ...sam, look: { hair: 'red', glasses: undefined } },
    });
    expect(entityAt(result.snapshot.cast ?? {}, sam.id).look).toStrictEqual({ hair: 'red' });
    expect(checkInvariants(result.snapshot)).toStrictEqual([]);
  });
});

describe('updateCastMember', () => {
  it('sets the name, role and look, with the old values as the inverse', () => {
    const result = mustApply(V, {
      type: 'updateCastMember',
      memberId: CAST.grace,
      patch: { name: 'Grace H.', role: 'Older person, at home', look: { hair: 'white' } },
    });
    expect(entityAt(result.snapshot.cast ?? {}, CAST.grace)).toStrictEqual({
      id: CAST.grace,
      name: 'Grace H.',
      role: 'Older person, at home',
      look: { hair: 'white' },
    });
    expect(result.events).toStrictEqual([
      { type: 'changed', entity: 'castMember', id: CAST.grace },
    ]);
    expect(result.inverse).toStrictEqual([
      {
        type: 'updateCastMember',
        memberId: CAST.grace,
        patch: {
          name: 'Grace',
          role: 'Older person',
          look: { skin: 'tone-4', hair: 'grey bun', glasses: true, build: 'slight' },
        },
      },
    ]);
    expect(applyInverse(result.snapshot, result.inverse)).toStrictEqual(V);
  });

  it('replaces the look whole rather than merging it', () => {
    const after = expectRoundTrip(V, {
      type: 'updateCastMember',
      memberId: CAST.femi,
      patch: { look: { glasses: true } },
    });
    expect(entityAt(after.cast ?? {}, CAST.femi).look).toStrictEqual({ glasses: true });
  });

  it('changes nothing for the values they have, and rejects a missing member with NOT_FOUND', () => {
    const same = mustApply(V, {
      type: 'updateCastMember',
      memberId: CAST.femi,
      patch: { look: fixtureCast.femi.look },
    });
    expect(same.snapshot).toBe(V);
    expect(same.events).toStrictEqual([]);
    expect(
      failure(V, { type: 'updateCastMember', memberId: missing, patch: { name: 'X' } }),
    ).toStrictEqual({
      code: 'NOT_FOUND',
      message: `There is no cast member with the id ${missing}. Check the id and send the command again.`,
    });
  });
});

describe('removeCastMember', () => {
  it('removes someone in no picture, and adds them back on undo', () => {
    const result = mustApply(V, { type: 'removeCastMember', memberId: CAST.amara });
    expect(Object.hasOwn(result.snapshot.cast ?? {}, CAST.amara)).toBe(false);
    expect(result.events).toStrictEqual([
      { type: 'removed', entity: 'castMember', id: CAST.amara },
    ]);
    expect(result.inverse).toStrictEqual([{ type: 'addCastMember', member: fixtureCast.amara }]);
    expect(applyInverse(result.snapshot, result.inverse)).toStrictEqual(V);
  });

  it('takes the cast away with its last member', () => {
    const one = mustApply(S, { type: 'addCastMember', member: sam }).snapshot;
    const none = mustApply(one, { type: 'removeCastMember', memberId: sam.id }).snapshot;
    expect(none).toStrictEqual(S);
    expect(Object.hasOwn(none, 'cast')).toBe(false);
  });

  it('rejects someone a picture names with IN_USE, naming the steps', () => {
    expect(failure(V, { type: 'removeCastMember', memberId: CAST.femi })).toStrictEqual({
      code: 'IN_USE',
      message:
        'The cast member "Femi" is in the pictures for "Arrive on the ward" and "Ready to go ' +
        'home?". Take them out of those pictures first, then remove them from the cast.',
    });
    expect(failure(V, { type: 'removeCastMember', memberId: CAST.grace }).message).toBe(
      'The cast member "Grace" is in the picture for "Arrive on the ward". Take them out of that ' +
        'picture first, then remove them from the cast.',
    );
  });

  it("frees someone once the picture that names them goes, even with the step's other fields kept", () => {
    const freed = mustApply(V, {
      type: 'updateElement',
      elementId: E.arriveOnWard,
      patch: { picture: null },
    }).snapshot;
    expectRoundTrip(freed, { type: 'removeCastMember', memberId: CAST.grace });
  });

  it('rejects a missing member with NOT_FOUND', () => {
    expect(codeOf(apply(V, { type: 'removeCastMember', memberId: missing }, fixedActor))).toBe(
      'NOT_FOUND',
    );
  });
});
