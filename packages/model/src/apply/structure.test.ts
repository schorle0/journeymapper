import { describe, expect, it } from 'vitest';

import { checkInvariants } from '../invariants.js';
import {
  applyInverse,
  codeOf,
  detailedJourneySnapshot,
  entityAt,
  fixedActor,
  fixtureId,
  fixtureOutcome,
  fixturePages,
  IDS,
  mustApply,
  smallJourneySnapshot,
} from '../testing/index.js';
import type { Command, Element, JourneySnapshot, Lane, Stage } from '../types.js';
import { withoutDetailIds } from './elements.js';
import { apply, applyAll } from './index.js';

// Unit tests for the structure commands (contract section 3.1), and for the shared flow of
// `apply` and `applyAll` (section 2).

const S = smallJourneySnapshot;
const D = detailedJourneySnapshot;
const { arrive, assess, goHome } = IDS.stages;
const { patient, ward, agent } = IDS.lanes;
const E = IDS.elements;
const L = IDS.links;

function newStage(n: number, name: string, order: number): Stage {
  return { id: fixtureId(n), name, intendedOutcome: '', order };
}

function newLane(n: number, name: string, order: number, kind: Lane['kind'] = 'backstage'): Lane {
  return { id: fixtureId(n), kind, name, order };
}

/** Applies the command, then its inverse, and expects the exact starting snapshot back. */
function expectRoundTrip(snapshot: JourneySnapshot, cmd: Command): void {
  const result = mustApply(snapshot, cmd);
  const back = applyInverse(result.snapshot, result.inverse);
  expect(back).toStrictEqual(snapshot);
  expect(checkInvariants(back)).toStrictEqual([]);
}

describe('addStage', () => {
  it('inserts at its order, shifts later stages and updates stageIds', () => {
    const stage = newStage(100, 'Plan discharge', 1);
    const result = mustApply(S, { type: 'addStage', stage });
    expect(result.snapshot).toStrictEqual({
      ...S,
      journey: { ...S.journey, stageIds: [arrive, stage.id, assess, goHome] },
      stages: {
        [arrive]: entityAt(S.stages, arrive),
        [stage.id]: stage,
        [assess]: { ...entityAt(S.stages, assess), order: 2 },
        [goHome]: { ...entityAt(S.stages, goHome), order: 3 },
      },
    });
    expect(result.events).toStrictEqual([{ type: 'added', entity: 'stage', id: stage.id }]);
    expect(result.inverse).toStrictEqual([{ type: 'removeStage', stageId: stage.id }]);
  });

  it('appends at the end, where order equals the number of stages', () => {
    const stage = newStage(100, 'Follow up', 3);
    const result = mustApply(S, { type: 'addStage', stage });
    expect(result.snapshot.journey.stageIds).toStrictEqual([arrive, assess, goHome, stage.id]);
    expect(result.snapshot.stages[stage.id]).toStrictEqual(stage);
  });

  it('rejects an id used anywhere in the snapshot with DUPLICATE_ID', () => {
    const message = (id: string): string => {
      const result = apply(
        S,
        { type: 'addStage', stage: { ...newStage(0, 'Copy', 0), id } },
        fixedActor,
      );
      expect(codeOf(result)).toBe('DUPLICATE_ID');
      return result.ok ? '' : result.error.message;
    };
    expect(message(arrive)).toBe(
      `The id ${arrive} is already used by the stage "Arrive". Give the stage "Copy" a new id.`,
    );
    expect(message(ward)).toContain('the lane "Ward staff"');
    expect(message(IDS.journey)).toContain('the journey "Hospital discharge"');
    expect(message(L.checkToAssess)).toContain(`the link ${L.checkToAssess}`);
  });

  it('rejects an order past the end with INVALID_POSITION', () => {
    const result = apply(S, { type: 'addStage', stage: newStage(100, 'Later', 4) }, fixedActor);
    expect(result).toStrictEqual({
      ok: false,
      error: {
        code: 'INVALID_POSITION',
        message:
          'The stage "Later" can\'t go at position 4: the journey has 3 stages, so use a position from 0 to 3.',
      },
    });
  });

  it('checks DUPLICATE_ID before INVALID_POSITION', () => {
    const stage = { ...newStage(0, 'Both', 9), id: assess };
    expect(codeOf(apply(S, { type: 'addStage', stage }, fixedActor))).toBe('DUPLICATE_ID');
  });

  it('is undone exactly by its inverse', () => {
    expectRoundTrip(S, { type: 'addStage', stage: newStage(100, 'First', 0) });
  });
});

describe('renameStage', () => {
  it('sets the name', () => {
    const result = mustApply(S, { type: 'renameStage', stageId: assess, name: 'Assess needs' });
    expect(result.snapshot).toStrictEqual({
      ...S,
      stages: { ...S.stages, [assess]: { ...entityAt(S.stages, assess), name: 'Assess needs' } },
    });
    expect(result.events).toStrictEqual([{ type: 'changed', entity: 'stage', id: assess }]);
    expect(result.inverse).toStrictEqual([
      { type: 'renameStage', stageId: assess, name: 'Assess' },
    ]);
  });

  it('succeeds with no events when the name is the same', () => {
    const result = mustApply(S, { type: 'renameStage', stageId: assess, name: 'Assess' });
    expect(result.snapshot).toStrictEqual(S);
    expect(result.events).toStrictEqual([]);
  });

  it('rejects a missing stage with NOT_FOUND', () => {
    const missing = fixtureId(999);
    expect(
      apply(S, { type: 'renameStage', stageId: missing, name: 'X' }, fixedActor),
    ).toStrictEqual({
      ok: false,
      error: {
        code: 'NOT_FOUND',
        message: `There is no stage with the id ${missing}. Check the id and send the command again.`,
      },
    });
  });

  it('is undone exactly by its inverse', () => {
    expectRoundTrip(S, { type: 'renameStage', stageId: goHome, name: 'Home' });
  });
});

describe('moveStage', () => {
  it('takes the stage out, inserts it at toIndex and renumbers', () => {
    const result = mustApply(S, { type: 'moveStage', stageId: arrive, toIndex: 2 });
    expect(result.snapshot).toStrictEqual({
      ...S,
      journey: { ...S.journey, stageIds: [assess, goHome, arrive] },
      stages: {
        [arrive]: { ...entityAt(S.stages, arrive), order: 2 },
        [assess]: { ...entityAt(S.stages, assess), order: 0 },
        [goHome]: { ...entityAt(S.stages, goHome), order: 1 },
      },
    });
    expect(result.events).toStrictEqual([{ type: 'moved', entity: 'stage', id: arrive }]);
    expect(result.inverse).toStrictEqual([{ type: 'moveStage', stageId: arrive, toIndex: 0 }]);
  });

  it('moves towards the front too', () => {
    const result = mustApply(S, { type: 'moveStage', stageId: goHome, toIndex: 0 });
    expect(result.snapshot.journey.stageIds).toStrictEqual([goHome, arrive, assess]);
    expect(result.inverse).toStrictEqual([{ type: 'moveStage', stageId: goHome, toIndex: 2 }]);
  });

  it('succeeds with no events when the stage is already there', () => {
    const result = mustApply(S, { type: 'moveStage', stageId: assess, toIndex: 1 });
    expect(result.snapshot).toStrictEqual(S);
    expect(result.events).toStrictEqual([]);
    expect(result.inverse).toStrictEqual([{ type: 'moveStage', stageId: assess, toIndex: 1 }]);
  });

  it('rejects a missing stage with NOT_FOUND', () => {
    const cmd: Command = { type: 'moveStage', stageId: fixtureId(999), toIndex: 0 };
    expect(codeOf(apply(S, cmd, fixedActor))).toBe('NOT_FOUND');
  });

  it('rejects toIndex past the last stage with INVALID_POSITION', () => {
    const result = apply(S, { type: 'moveStage', stageId: arrive, toIndex: 3 }, fixedActor);
    expect(codeOf(result)).toBe('INVALID_POSITION');
    expect(result.ok ? '' : result.error.message).toBe(
      'The stage "Arrive" can\'t go at position 3: the journey has 3 stages, so use a position from 0 to 2.',
    );
  });

  it('is undone exactly by its inverse, in both directions', () => {
    expectRoundTrip(S, { type: 'moveStage', stageId: arrive, toIndex: 2 });
    expectRoundTrip(S, { type: 'moveStage', stageId: goHome, toIndex: 0 });
  });
});

describe('removeStage', () => {
  const extra = newStage(100, 'Spare', 3);
  const withSpare = mustApply(S, { type: 'addStage', stage: extra }).snapshot;

  it('removes an empty stage without cascade', () => {
    const result = mustApply(withSpare, { type: 'removeStage', stageId: extra.id });
    expect(result.snapshot).toStrictEqual(S);
    expect(result.events).toStrictEqual([{ type: 'removed', entity: 'stage', id: extra.id }]);
    expect(result.inverse).toStrictEqual([{ type: 'addStage', stage: extra }]);
  });

  it('renumbers the stages after the removed one', () => {
    const result = mustApply(S, { type: 'removeStage', stageId: arrive, cascade: true });
    expect(result.snapshot.journey.stageIds).toStrictEqual([assess, goHome]);
    expect(result.snapshot.stages[assess]?.order).toBe(0);
    expect(result.snapshot.stages[goHome]?.order).toBe(1);
  });

  it('rejects a missing stage with NOT_FOUND', () => {
    const cmd: Command = { type: 'removeStage', stageId: fixtureId(999), cascade: true };
    expect(codeOf(apply(S, cmd, fixedActor))).toBe('NOT_FOUND');
  });

  it('rejects a stage holding elements or outcomes with STAGE_NOT_EMPTY unless cascade is true', () => {
    expect(apply(D, { type: 'removeStage', stageId: assess }, fixedActor)).toStrictEqual({
      ok: false,
      error: {
        code: 'STAGE_NOT_EMPTY',
        message:
          'The stage "Assess" still holds 3 elements and 1 outcome. Remove them first, or send removeStage again with cascade: true.',
      },
    });
    const cmd: Command = { type: 'removeStage', stageId: goHome, cascade: false };
    expect(codeOf(apply(S, cmd, fixedActor))).toBe('STAGE_NOT_EMPTY');

    const outcomeOnly: JourneySnapshot = {
      ...withSpare,
      outcomes: { [fixtureOutcome.id]: { ...fixtureOutcome, stageId: extra.id } },
    };
    const result = apply(outcomeOnly, { type: 'removeStage', stageId: extra.id }, fixedActor);
    expect(result.ok ? '' : result.error.message).toBe(
      'The stage "Spare" still holds 1 outcome. Remove it first, or send removeStage again with cascade: true.',
    );
  });

  it('cascades to its outcomes, elements, their links and their detail pages', () => {
    const result = mustApply(D, { type: 'removeStage', stageId: assess, cascade: true });
    expect(result.snapshot).toStrictEqual({
      ...D,
      journey: { ...D.journey, stageIds: [arrive, goHome] },
      stages: {
        [arrive]: entityAt(D.stages, arrive),
        [goHome]: { ...entityAt(D.stages, goHome), order: 1 },
      },
      elements: {
        [E.arriveOnWard]: entityAt(D.elements, E.arriveOnWard),
        [E.admissionCheck]: entityAt(D.elements, E.admissionCheck),
        [E.leaveWard]: entityAt(D.elements, E.leaveWard),
      },
      links: {},
      outcomes: {},
      detailPages: {},
    });
    expect(result.events).toStrictEqual([
      { type: 'removed', entity: 'stage', id: assess },
      { type: 'removed', entity: 'outcome', id: fixtureOutcome.id },
      { type: 'removed', entity: 'element', id: E.assessFrailty },
      { type: 'removed', entity: 'element', id: E.bookTransport },
      { type: 'removed', entity: 'element', id: E.draftLetter },
      { type: 'removed', entity: 'detailPage', id: fixturePages.howToAssess.id },
      { type: 'removed', entity: 'detailPage', id: fixturePages.frailtyData.id },
      { type: 'removed', entity: 'link', id: L.checkToAssess },
      { type: 'removed', entity: 'link', id: L.transportToLeave },
      { type: 'removed', entity: 'link', id: L.letterToAssess },
    ]);
  });

  it('has the ordered inverse of a cascading remove', () => {
    const result = mustApply(D, { type: 'removeStage', stageId: assess, cascade: true });
    const element = (id: string): Omit<Element, 'detailIds'> =>
      withoutDetailIds(entityAt(D.elements, id));
    expect(result.inverse).toStrictEqual([
      { type: 'addStage', stage: entityAt(D.stages, assess) },
      { type: 'addOutcome', outcome: fixtureOutcome },
      // Stage order, then lane order (ward before agent), then slot; no detailIds.
      { type: 'addElement', element: element(E.assessFrailty) },
      { type: 'addElement', element: element(E.bookTransport) },
      { type: 'addElement', element: element(E.draftLetter) },
      { type: 'addDetailPage', page: fixturePages.howToAssess, index: 0 },
      { type: 'addDetailPage', page: fixturePages.frailtyData, index: 1 },
      { type: 'linkElements', link: entityAt(D.links, L.checkToAssess) },
      { type: 'linkElements', link: entityAt(D.links, L.transportToLeave) },
      { type: 'linkElements', link: entityAt(D.links, L.letterToAssess) },
    ]);
    expect(result.inverse[2]).not.toHaveProperty('element.detailIds');
  });

  it('is undone exactly, including links to other stages and detail pages', () => {
    expectRoundTrip(D, { type: 'removeStage', stageId: assess, cascade: true });
    expectRoundTrip(D, { type: 'removeStage', stageId: arrive, cascade: true });
    expectRoundTrip(D, { type: 'removeStage', stageId: goHome, cascade: true });
    expectRoundTrip(withSpare, { type: 'removeStage', stageId: extra.id });
  });
});

describe('addLane', () => {
  it('inserts at its order, shifts later lanes and updates laneIds', () => {
    const lane = newLane(100, 'Pharmacy', 0, 'support');
    const result = mustApply(S, { type: 'addLane', lane });
    expect(result.snapshot).toStrictEqual({
      ...S,
      journey: { ...S.journey, laneIds: [lane.id, patient, ward, agent] },
      lanes: {
        [lane.id]: lane,
        [patient]: { ...entityAt(S.lanes, patient), order: 1 },
        [ward]: { ...entityAt(S.lanes, ward), order: 2 },
        [agent]: { ...entityAt(S.lanes, agent), order: 3 },
      },
    });
    expect(result.events).toStrictEqual([{ type: 'added', entity: 'lane', id: lane.id }]);
    expect(result.inverse).toStrictEqual([{ type: 'removeLane', laneId: lane.id }]);
  });

  it('rejects a taken id with DUPLICATE_ID', () => {
    const lane = { ...newLane(0, 'Copy', 0), id: E.leaveWard };
    expect(codeOf(apply(S, { type: 'addLane', lane }, fixedActor))).toBe('DUPLICATE_ID');
  });

  it('rejects an order past the end with INVALID_POSITION', () => {
    const lane = newLane(100, 'Far', 4);
    expect(codeOf(apply(S, { type: 'addLane', lane }, fixedActor))).toBe('INVALID_POSITION');
  });

  it('is undone exactly by its inverse', () => {
    expectRoundTrip(S, { type: 'addLane', lane: newLane(100, 'Data', 2, 'data') });
  });
});

describe('moveLane', () => {
  it('takes the lane out, inserts it at toIndex and renumbers', () => {
    const result = mustApply(S, { type: 'moveLane', laneId: agent, toIndex: 0 });
    expect(result.snapshot).toStrictEqual({
      ...S,
      journey: { ...S.journey, laneIds: [agent, patient, ward] },
      lanes: {
        [patient]: { ...entityAt(S.lanes, patient), order: 1 },
        [ward]: { ...entityAt(S.lanes, ward), order: 2 },
        [agent]: { ...entityAt(S.lanes, agent), order: 0 },
      },
    });
    expect(result.events).toStrictEqual([{ type: 'moved', entity: 'lane', id: agent }]);
    expect(result.inverse).toStrictEqual([{ type: 'moveLane', laneId: agent, toIndex: 2 }]);
  });

  it('succeeds with no events when the lane is already there', () => {
    const result = mustApply(S, { type: 'moveLane', laneId: ward, toIndex: 1 });
    expect(result.snapshot).toStrictEqual(S);
    expect(result.events).toStrictEqual([]);
  });

  it('rejects a missing lane with NOT_FOUND', () => {
    const cmd: Command = { type: 'moveLane', laneId: fixtureId(999), toIndex: 0 };
    expect(codeOf(apply(S, cmd, fixedActor))).toBe('NOT_FOUND');
  });

  it('rejects toIndex past the last lane with INVALID_POSITION', () => {
    const cmd: Command = { type: 'moveLane', laneId: patient, toIndex: 3 };
    expect(codeOf(apply(S, cmd, fixedActor))).toBe('INVALID_POSITION');
  });

  it('is undone exactly by its inverse, in both directions', () => {
    expectRoundTrip(S, { type: 'moveLane', laneId: agent, toIndex: 0 });
    expectRoundTrip(S, { type: 'moveLane', laneId: patient, toIndex: 2 });
  });
});

describe('removeLane', () => {
  it('removes an empty lane without cascade', () => {
    const lane = newLane(100, 'Empty', 1);
    const withLane = mustApply(S, { type: 'addLane', lane }).snapshot;
    const result = mustApply(withLane, { type: 'removeLane', laneId: lane.id });
    expect(result.snapshot).toStrictEqual(S);
    expect(result.events).toStrictEqual([{ type: 'removed', entity: 'lane', id: lane.id }]);
    expect(result.inverse).toStrictEqual([{ type: 'addLane', lane }]);
  });

  it('rejects a missing lane with NOT_FOUND', () => {
    const cmd: Command = { type: 'removeLane', laneId: fixtureId(999) };
    expect(codeOf(apply(S, cmd, fixedActor))).toBe('NOT_FOUND');
  });

  it('rejects a lane holding elements with LANE_NOT_EMPTY unless cascade is true', () => {
    expect(apply(S, { type: 'removeLane', laneId: ward }, fixedActor)).toStrictEqual({
      ok: false,
      error: {
        code: 'LANE_NOT_EMPTY',
        message:
          'The lane "Ward staff" still holds 3 elements. Remove them first, or send removeLane again with cascade: true.',
      },
    });
    const cmd: Command = { type: 'removeLane', laneId: agent, cascade: false };
    expect(codeOf(apply(S, cmd, fixedActor))).toBe('LANE_NOT_EMPTY');
  });

  it('cascades to its elements, their links and their detail pages, and renumbers', () => {
    const result = mustApply(D, { type: 'removeLane', laneId: ward, cascade: true });
    expect(result.snapshot).toStrictEqual({
      ...D,
      journey: { ...D.journey, laneIds: [patient, agent] },
      lanes: {
        [patient]: entityAt(D.lanes, patient),
        [agent]: { ...entityAt(D.lanes, agent), order: 1 },
      },
      elements: {
        [E.arriveOnWard]: entityAt(D.elements, E.arriveOnWard),
        [E.draftLetter]: entityAt(D.elements, E.draftLetter),
        [E.leaveWard]: entityAt(D.elements, E.leaveWard),
      },
      links: {},
      detailPages: {},
    });
    expect(result.events).toStrictEqual([
      { type: 'removed', entity: 'lane', id: ward },
      { type: 'removed', entity: 'element', id: E.admissionCheck },
      { type: 'removed', entity: 'element', id: E.assessFrailty },
      { type: 'removed', entity: 'element', id: E.bookTransport },
      { type: 'removed', entity: 'detailPage', id: fixturePages.howToAssess.id },
      { type: 'removed', entity: 'detailPage', id: fixturePages.frailtyData.id },
      { type: 'removed', entity: 'link', id: L.checkToAssess },
      { type: 'removed', entity: 'link', id: L.transportToLeave },
      { type: 'removed', entity: 'link', id: L.letterToAssess },
    ]);
    expect(result.inverse).toStrictEqual([
      { type: 'addLane', lane: entityAt(D.lanes, ward) },
      { type: 'addElement', element: withoutDetailIds(entityAt(D.elements, E.admissionCheck)) },
      { type: 'addElement', element: withoutDetailIds(entityAt(D.elements, E.assessFrailty)) },
      { type: 'addElement', element: withoutDetailIds(entityAt(D.elements, E.bookTransport)) },
      { type: 'addDetailPage', page: fixturePages.howToAssess, index: 0 },
      { type: 'addDetailPage', page: fixturePages.frailtyData, index: 1 },
      { type: 'linkElements', link: entityAt(D.links, L.checkToAssess) },
      { type: 'linkElements', link: entityAt(D.links, L.transportToLeave) },
      { type: 'linkElements', link: entityAt(D.links, L.letterToAssess) },
    ]);
  });

  it('is undone exactly, including links to other lanes and detail pages', () => {
    expectRoundTrip(D, { type: 'removeLane', laneId: ward, cascade: true });
    expectRoundTrip(D, { type: 'removeLane', laneId: patient, cascade: true });
    expectRoundTrip(D, { type: 'removeLane', laneId: agent, cascade: true });
  });
});

describe('apply', () => {
  it('rejects a command that fails its schema with INVALID_COMMAND, listing each issue by path', () => {
    const cmd = {
      type: 'addStage',
      stage: { id: 'not-an-id', name: '  ', intendedOutcome: '', order: -1 },
    } as Command;
    const result = apply(S, cmd, fixedActor);
    expect(codeOf(result)).toBe('INVALID_COMMAND');
    const message = result.ok ? '' : result.error.message;
    expect(message).toMatch(/^The command isn't valid\. /);
    expect(message).toContain('stage.id: must be a 26-character ULID');
    expect(message).toContain('stage.name: must not be blank');
    expect(message).toContain('stage.order: ');
  });

  it('rejects unknown keys and unknown types with INVALID_COMMAND', () => {
    const extraKey = { type: 'renameStage', stageId: arrive, name: 'X', colour: 'red' } as Command;
    expect(codeOf(apply(S, extraKey, fixedActor))).toBe('INVALID_COMMAND');
    const unknown = { type: 'teleport' } as unknown as Command;
    expect(codeOf(apply(S, unknown, fixedActor))).toBe('INVALID_COMMAND');
    expect(codeOf(apply(S, null as unknown as Command, fixedActor))).toBe('INVALID_COMMAND');
  });

  it('sends a meaning command to its handler', () => {
    const cmd: Command = { type: 'setIntendedOutcome', stageId: arrive, intendedOutcome: 'Calm' };
    const result = apply(S, cmd, fixedActor);
    expect(result).toStrictEqual({
      ok: true,
      snapshot: {
        ...S,
        stages: {
          ...S.stages,
          [arrive]: { ...entityAt(S.stages, arrive), intendedOutcome: 'Calm' },
        },
      },
      events: [{ type: 'changed', entity: 'stage', id: arrive }],
      inverse: [
        { type: 'setIntendedOutcome', stageId: arrive, intendedOutcome: 'Settled on the ward' },
      ],
    });
  });

  it('returns INVARIANT_VIOLATION and no snapshot when the result breaks an invariant', () => {
    // A snapshot that is already broken stays broken whatever the command does.
    const broken: JourneySnapshot = {
      ...S,
      stages: { ...S.stages, [arrive]: { ...entityAt(S.stages, arrive), order: 5 } },
    };
    const result = apply(
      broken,
      { type: 'renameStage', stageId: assess, name: 'Check' },
      fixedActor,
    );
    expect(codeOf(result)).toBe('INVARIANT_VIOLATION');
    expect(result).not.toHaveProperty('snapshot');
    expect(result.ok ? '' : result.error.message).toContain('STAGE_ORDER: ');
  });

  it('leaves the actor out of the result', () => {
    const cmd: Command = { type: 'renameStage', stageId: arrive, name: 'Come in' };
    const other = apply(S, cmd, { kind: 'assistant', client: 'claude-code' });
    expect(other).toStrictEqual(apply(S, cmd, fixedActor));
  });
});

describe('applyAll', () => {
  it('applies in order and inverts the whole list, last command first', () => {
    const stage = newStage(100, 'Plan', 1);
    const cmds: Command[] = [
      { type: 'addStage', stage },
      { type: 'renameStage', stageId: stage.id, name: 'Plan the day' },
      { type: 'moveStage', stageId: stage.id, toIndex: 3 },
    ];
    const result = applyAll(S, cmds, fixedActor);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.snapshot.journey.stageIds).toStrictEqual([arrive, assess, goHome, stage.id]);
    expect(result.events).toStrictEqual([
      { type: 'added', entity: 'stage', id: stage.id },
      { type: 'changed', entity: 'stage', id: stage.id },
      { type: 'moved', entity: 'stage', id: stage.id },
    ]);
    expect(result.inverse).toStrictEqual([
      { type: 'moveStage', stageId: stage.id, toIndex: 1 },
      { type: 'renameStage', stageId: stage.id, name: 'Plan' },
      { type: 'removeStage', stageId: stage.id },
    ]);
    expect(applyInverse(result.snapshot, result.inverse)).toStrictEqual(S);
  });

  it('is all or nothing, and reports the index of the failing command', () => {
    const cmds: Command[] = [
      { type: 'renameStage', stageId: arrive, name: 'Arrival' },
      { type: 'moveStage', stageId: assess, toIndex: 0 },
      { type: 'removeStage', stageId: goHome },
    ];
    expect(applyAll(S, cmds, fixedActor)).toStrictEqual({
      ok: false,
      error: {
        code: 'STAGE_NOT_EMPTY',
        message:
          'The stage "Go home" still holds 1 element. Remove it first, or send removeStage again with cascade: true.',
      },
      index: 2,
    });
  });

  it('succeeds on an empty list with no change', () => {
    expect(applyAll(S, [], fixedActor)).toStrictEqual({
      ok: true,
      snapshot: S,
      events: [],
      inverse: [],
    });
  });
});
