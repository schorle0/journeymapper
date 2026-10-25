import { describe, expect, it } from 'vitest';

import { checkInvariants } from '../invariants.js';
import {
  applyInverse,
  codeOf,
  entityAt,
  FIXTURE_IMAGE_ID,
  fixedActor,
  fixedFreshness,
  fixtureFeelings,
  fixtureId,
  fixturePictures,
  IDS,
  mustApply,
  smallJourneySnapshot,
  VISUAL_IDS,
  visualJourneyCommands,
  visualJourneySnapshot,
} from '../testing/index.js';
import type { Command, Element, JourneySnapshot, Picture } from '../types.js';
import { apply } from './index.js';

// Unit tests for the M8 fields on a step (VISUAL-CONTRACT 2.2): a picture, a feeling, a status
// with plannedFor, and placed touchpoints, set and removed by updateElement, carried by
// addElement, and given back by removeElement's inverse.

const V = visualJourneySnapshot;
const S = smallJourneySnapshot;
const E = IDS.elements;
const T = VISUAL_IDS.touchpoints;
const CAST = VISUAL_IDS.cast;
const missing = fixtureId(999);

type ElementPatch = Extract<Command, { type: 'updateElement' }>['patch'];

function update(elementId: string, patch: ElementPatch): Command {
  return { type: 'updateElement', elementId, patch };
}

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
  const back = applyInverse(result.snapshot, result.inverse);
  expect(back).toStrictEqual(snapshot);
  return result.snapshot;
}

const step = (snapshot: JourneySnapshot, id: string): Element => entityAt(snapshot.elements, id);

const kitchen = (who: string): Picture => ({
  kind: 'scene',
  recipe: { v: 1, setting: { kind: 'kitchen' }, people: [{ who, at: 'table' }], props: [] },
  description: 'At the kitchen table.',
});

describe('the visual fixture', () => {
  it('is sound, and holds what its commands say', () => {
    expect(checkInvariants(V)).toStrictEqual([]);
    expect(step(V, E.leaveWard)).toMatchObject({
      picture: fixturePictures.leaving,
      feeling: fixtureFeelings.anxious,
      status: 'planned',
      plannedFor: 'Q1 2027',
      touchpointIds: [T.letter, T.wardPhone],
    });
    expect(Object.keys(V.touchpoints ?? {})).toHaveLength(4);
    expect(Object.keys(V.cast ?? {})).toHaveLength(3);
    expect(visualJourneyCommands).toHaveLength(12);
  });
});

describe('updateElement with the M8 fields', () => {
  it('sets each field, with a changed event and the old values as the inverse', () => {
    const result = mustApply(
      S,
      update(E.leaveWard, {
        picture: { kind: 'image', imageId: FIXTURE_IMAGE_ID, description: 'The ward door.' },
        feeling: fixtureFeelings.welcomed,
        status: 'built',
      }),
    );
    expect(step(result.snapshot, E.leaveWard)).toStrictEqual({
      ...step(S, E.leaveWard),
      picture: { kind: 'image', imageId: FIXTURE_IMAGE_ID, description: 'The ward door.' },
      feeling: fixtureFeelings.welcomed,
      status: 'built',
    });
    expect(result.events).toStrictEqual([{ type: 'changed', entity: 'element', id: E.leaveWard }]);
    expect(result.inverse).toStrictEqual([
      update(E.leaveWard, { picture: null, feeling: null, status: null }),
    ]);
  });

  it('removes each field with null, and puts it back on undo', () => {
    for (const patch of [
      { picture: null },
      { feeling: null },
      { status: null },
      { plannedFor: null },
      { touchpointIds: null },
    ] as const) {
      const after = expectRoundTrip(V, update(E.leaveWard, patch));
      const [field] = Object.keys(patch);
      expect(Object.hasOwn(step(after, E.leaveWard), field ?? ''), field).toBe(false);
    }
  });

  it('treats a status of live as no status: it is never stored', () => {
    const result = mustApply(V, update(E.admissionCheck, { status: 'live' }));
    expect(Object.hasOwn(step(result.snapshot, E.admissionCheck), 'status')).toBe(false);
    expect(result.inverse).toStrictEqual([update(E.admissionCheck, { status: 'built' })]);
    // On a step that is live already, it changes nothing.
    const same = mustApply(S, update(E.leaveWard, { status: 'live' }));
    expect(same.snapshot).toBe(S);
    expect(same.events).toStrictEqual([]);
    expect(same.inverse).toStrictEqual([update(E.leaveWard, { status: null })]);
  });

  it('takes plannedFor away when the status stops being planned, and puts both back on undo', () => {
    for (const status of [null, 'live', 'built', 'atRisk'] as const) {
      const result = mustApply(V, update(E.leaveWard, { status }));
      const after = step(result.snapshot, E.leaveWard);
      expect(Object.hasOwn(after, 'plannedFor'), String(status)).toBe(false);
      expect(result.inverse).toStrictEqual([
        update(E.leaveWard, { status: 'planned', plannedFor: 'Q1 2027' }),
      ]);
      expect(applyInverse(result.snapshot, result.inverse)).toStrictEqual(V);
    }
  });

  it('keeps plannedFor when the status stays planned, and sets it with a status of planned', () => {
    const kept = mustApply(V, update(E.leaveWard, { status: 'planned' }));
    expect(kept.snapshot).toBe(V);
    const planned = expectRoundTrip(
      S,
      update(E.leaveWard, { status: 'planned', plannedFor: 'Q2 2027' }),
    );
    expect(step(planned, E.leaveWard)).toMatchObject({ status: 'planned', plannedFor: 'Q2 2027' });
    expectRoundTrip(V, update(E.leaveWard, { plannedFor: 'Q3 2027' }));
    // A planned step without a date is fine too.
    expectRoundTrip(S, update(E.leaveWard, { status: 'planned' }));
  });

  it('rejects plannedFor on a step that is not planned after the patch, with INVALID_VALUE', () => {
    expect(failure(V, update(E.admissionCheck, { plannedFor: 'Q2 2027' }))).toStrictEqual({
      code: 'INVALID_VALUE',
      message:
        'The element "Admission check" is built, so it can\'t be planned for "Q2 2027". Mark it ' +
        'as planned in the same change, or leave plannedFor out.',
    });
    expect(codeOf(apply(S, update(E.leaveWard, { plannedFor: 'Soon' }), fixedActor))).toBe(
      'INVALID_VALUE',
    );
    expect(
      failure(V, update(E.leaveWard, { status: 'retired', plannedFor: 'Q4 2027' })).message,
    ).toContain('is retired, so');
    // Removing plannedFor is never refused.
    expectRoundTrip(S, update(E.leaveWard, { plannedFor: null }));
  });

  it('places touchpoints in the order given, and changes the order on a new patch', () => {
    const placed = expectRoundTrip(
      V,
      update(E.admissionCheck, { touchpointIds: [T.home, T.letter] }),
    );
    expect(step(placed, E.admissionCheck).touchpointIds).toStrictEqual([T.home, T.letter]);
    const reordered = expectRoundTrip(
      V,
      update(E.leaveWard, { touchpointIds: [T.wardPhone, T.letter] }),
    );
    expect(step(reordered, E.leaveWard).touchpointIds).toStrictEqual([T.wardPhone, T.letter]);
  });

  it('rejects an unknown touchpoint with NOT_FOUND, and a repeated one with INVALID_VALUE', () => {
    expect(failure(V, update(E.leaveWard, { touchpointIds: [T.home, missing] }))).toStrictEqual({
      code: 'NOT_FOUND',
      message:
        `There is no touchpoint with the id ${missing}. Check the id, or add the touchpoint ` +
        'with addTouchpoint before placing it on the element "Leave the ward".',
    });
    expect(
      failure(V, update(E.leaveWard, { touchpointIds: [T.home, T.letter, T.home] })),
    ).toStrictEqual({
      code: 'INVALID_VALUE',
      message:
        'The element "Leave the ward" would place the touchpoint "Home" twice. Place each ' +
        'touchpoint on a step once.',
    });
    // A repeat is found first, even of an id that doesn't exist.
    expect(failure(S, update(E.leaveWard, { touchpointIds: [missing, missing] })).code).toBe(
      'INVALID_VALUE',
    );
  });

  it('rejects a picture naming someone not in the cast with NOT_FOUND', () => {
    expect(failure(V, update(E.leaveWard, { picture: kitchen(missing) }))).toStrictEqual({
      code: 'NOT_FOUND',
      message:
        `There is no cast member with the id ${missing}. The picture for the element "Leave ` +
        'the ward" names them: check the id, or add them to the cast with addCastMember first.',
    });
    expect(failure(S, update(E.leaveWard, { picture: kitchen(CAST.grace) })).code).toBe(
      'NOT_FOUND',
    );
    expectRoundTrip(V, update(E.leaveWard, { picture: kitchen(CAST.amara) }));
  });

  it('takes an image without a cast, and a scene with nobody in it', () => {
    expectRoundTrip(S, update(E.leaveWard, { picture: fixturePictures.leaving }));
    expectRoundTrip(
      S,
      update(E.leaveWard, {
        picture: {
          kind: 'scene',
          recipe: { v: 1, setting: { kind: 'hallway' }, people: [], props: [] },
          description: 'An empty hallway.',
        },
      }),
    );
  });

  it('takes a feeling on a step in any lane (B95)', () => {
    const onAgent = expectRoundTrip(V, update(E.draftLetter, { feeling: fixtureFeelings.unsure }));
    expect(step(onAgent, E.draftLetter).feeling).toStrictEqual(fixtureFeelings.unsure);
  });

  it('leaves a recipe key sent as undefined out, as the canonical form does everywhere', () => {
    const result = mustApply(
      S,
      update(E.leaveWard, {
        picture: {
          kind: 'scene',
          recipe: { v: 1, setting: { kind: 'ward', light: undefined }, people: [], props: [] },
          description: 'The ward.',
        },
      }),
    );
    const { picture } = step(result.snapshot, E.leaveWard);
    expect(picture?.kind === 'scene' && Object.keys(picture.recipe.setting)).toStrictEqual([
      'kind',
    ]);
    expect(checkInvariants(result.snapshot)).toStrictEqual([]);
  });

  it('checks NOT_FOUND for the element, then the touchpoints, the cast, plannedFor, then agents', () => {
    expect(
      failure(V, update(missing, { touchpointIds: [missing], plannedFor: 'x' })).message,
    ).toContain('There is no element with the id');
    expect(
      failure(V, update(E.admissionCheck, { touchpointIds: [missing], picture: kitchen(missing) }))
        .message,
    ).toContain('There is no touchpoint');
    expect(
      failure(V, update(E.admissionCheck, { picture: kitchen(missing), plannedFor: 'Q1' })).message,
    ).toContain('There is no cast member');
    expect(failure(V, update(E.admissionCheck, { plannedFor: 'Q1', type: 'agentTask' })).code).toBe(
      'INVALID_VALUE',
    );
    expect(
      failure(V, update(E.admissionCheck, { feeling: fixtureFeelings.unsure, type: 'agentTask' }))
        .code,
    ).toBe('AGENT_LANE_REQUIRED');
  });

  it('changes nothing for a patch that sets the values the step has', () => {
    const before = step(V, E.leaveWard);
    const result = mustApply(
      V,
      update(E.leaveWard, {
        picture: before.picture,
        feeling: before.feeling,
        status: before.status,
        plannedFor: before.plannedFor,
        touchpointIds: before.touchpointIds,
      }),
    );
    expect(result.snapshot).toBe(V);
    expect(result.events).toStrictEqual([]);
    expect(applyInverse(result.snapshot, result.inverse)).toStrictEqual(V);
  });
});

describe('addElement with the M8 fields', () => {
  const base = {
    id: fixtureId(160),
    stageId: IDS.stages.goHome,
    laneId: IDS.lanes.patient,
    slot: 1,
    type: 'action',
    title: 'Settle at home',
    freshness: fixedFreshness,
  } as const;
  const add = (fields: Partial<Element>): Command => ({
    type: 'addElement',
    element: { ...base, ...fields },
  });

  it('carries a picture, a feeling, a status, plannedFor and touchpoints', () => {
    const fields: Partial<Element> = {
      picture: kitchen(CAST.grace),
      feeling: fixtureFeelings.welcomed,
      status: 'planned',
      plannedFor: 'Q1 2027',
      touchpointIds: [T.home, T.wardPhone],
    };
    const after = expectRoundTrip(V, add(fields));
    expect(step(after, base.id)).toStrictEqual({ ...base, ...fields });
  });

  it('leaves a status of live out', () => {
    const result = mustApply(S, add({ status: 'live' }));
    expect(step(result.snapshot, base.id)).toStrictEqual(base);
  });

  it('checks the fields as updateElement does', () => {
    expect(codeOf(apply(V, add({ touchpointIds: [missing] }), fixedActor))).toBe('NOT_FOUND');
    expect(codeOf(apply(V, add({ touchpointIds: [T.home, T.home] }), fixedActor))).toBe(
      'INVALID_VALUE',
    );
    expect(codeOf(apply(V, add({ picture: kitchen(missing) }), fixedActor))).toBe('NOT_FOUND');
    expect(codeOf(apply(V, add({ plannedFor: 'Q1 2027' }), fixedActor))).toBe('INVALID_VALUE');
    expect(codeOf(apply(V, add({ status: 'built', plannedFor: 'Q1 2027' }), fixedActor))).toBe(
      'INVALID_VALUE',
    );
    expect(codeOf(apply(V, add({ touchpointIds: [] }), fixedActor))).toBe('INVALID_COMMAND');
  });

  it('checks DUPLICATE_ID, the stage and lane, the slot and agents before the M8 fields', () => {
    const bad = { touchpointIds: [missing] };
    expect(codeOf(apply(V, add({ ...bad, id: E.leaveWard }), fixedActor))).toBe('DUPLICATE_ID');
    expect(codeOf(apply(V, add({ ...bad, slot: 5 }), fixedActor))).toBe('INVALID_POSITION');
    expect(codeOf(apply(V, add({ ...bad, type: 'agentTask' }), fixedActor))).toBe(
      'AGENT_LANE_REQUIRED',
    );
  });
});

describe('removeElement with the M8 fields', () => {
  it('gives the step back with its picture, feeling, status, plannedFor and touchpoints', () => {
    const result = mustApply(V, { type: 'removeElement', elementId: E.leaveWard });
    const [addBack] = result.inverse;
    expect(addBack?.type === 'addElement' && addBack.element).toMatchObject({
      picture: fixturePictures.leaving,
      feeling: fixtureFeelings.anxious,
      status: 'planned',
      plannedFor: 'Q1 2027',
      touchpointIds: [T.letter, T.wardPhone],
    });
    expect(applyInverse(result.snapshot, result.inverse)).toStrictEqual(V);
  });

  it('gives back every step a cascade takes, with its fields', () => {
    for (const cmd of [
      { type: 'removeStage', stageId: IDS.stages.assess, cascade: true },
      { type: 'removeLane', laneId: IDS.lanes.ward, cascade: true },
      { type: 'removeLane', laneId: IDS.lanes.patient, cascade: true },
    ] as const) {
      expectRoundTrip(V, cmd);
    }
  });

  it('leaves the touchpoints and the cast in place: only the step goes', () => {
    const result = mustApply(V, { type: 'removeElement', elementId: E.arriveOnWard });
    expect(result.snapshot.touchpoints).toBe(V.touchpoints);
    expect(result.snapshot.cast).toBe(V.cast);
  });
});
