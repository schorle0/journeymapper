import { describe, expect, it } from 'vitest';

import { checkInvariants } from '../invariants.js';
import { cellElementIds } from '../snapshot.js';
import {
  applyInverse,
  codeOf,
  detailedJourneySnapshot,
  entityAt,
  fixedActor,
  fixedFreshness,
  fixtureBinding,
  fixtureId,
  fixturePages,
  IDS,
  mustApply,
  smallJourneySnapshot,
} from '../testing/index.js';
import type { Command, Element, Id, JourneySnapshot, Link } from '../types.js';
import { withoutDetailIds } from './elements.js';
import { apply } from './index.js';

// Unit tests for the element commands (contract section 3.2).

const S = smallJourneySnapshot;
const D = detailedJourneySnapshot;
const { arrive, assess, goHome } = IDS.stages;
const { patient, ward, agent } = IDS.lanes;
const E = IDS.elements;
const L = IDS.links;

type NewElement = Omit<Element, 'detailIds'>;

function newElement(n: number, fields: Partial<NewElement> = {}): NewElement {
  return {
    id: fixtureId(n),
    stageId: assess,
    laneId: ward,
    slot: 0,
    type: 'action',
    title: `Element ${n}`,
    freshness: fixedFreshness,
    ...fields,
  };
}

/** The small journey with a third element in the Assess × Ward staff cell: slots 0, 1, 2. */
const pharmacy = newElement(101, { title: 'Pharmacy review', slot: 2 });
const T = mustApply(S, { type: 'addElement', element: pharmacy }).snapshot;

function slotsOf(snapshot: JourneySnapshot, stageId: Id, laneId: Id): Record<Id, number> {
  return Object.fromEntries(
    cellElementIds(snapshot.elements, stageId, laneId).map((id) => [
      id,
      entityAt(snapshot.elements, id).slot,
    ]),
  );
}

function expectRoundTrip(snapshot: JourneySnapshot, cmd: Command): void {
  const result = mustApply(snapshot, cmd);
  const back = applyInverse(result.snapshot, result.inverse);
  expect(back).toStrictEqual(snapshot);
  expect(checkInvariants(back)).toStrictEqual([]);
}

describe('addElement', () => {
  it('inserts into the cell at its slot and shifts the rest: slot 0 of 3 moves them to 1, 2, 3', () => {
    const element = newElement(102, { title: 'Ask the family', slot: 0, ownerRole: 'Nurse' });
    const result = mustApply(T, { type: 'addElement', element });
    expect(result.snapshot).toStrictEqual({
      ...T,
      elements: {
        ...T.elements,
        [element.id]: element,
        [E.assessFrailty]: { ...entityAt(T.elements, E.assessFrailty), slot: 1 },
        [E.bookTransport]: { ...entityAt(T.elements, E.bookTransport), slot: 2 },
        [pharmacy.id]: { ...pharmacy, slot: 3 },
      },
    });
    expect(slotsOf(result.snapshot, assess, ward)).toStrictEqual({
      [element.id]: 0,
      [E.assessFrailty]: 1,
      [E.bookTransport]: 2,
      [pharmacy.id]: 3,
    });
    expect(result.events).toStrictEqual([{ type: 'added', entity: 'element', id: element.id }]);
    expect(result.inverse).toStrictEqual([{ type: 'removeElement', elementId: element.id }]);
  });

  it('starts an empty cell at slot 0, and keeps an agent task with its binding in an agent lane', () => {
    const element = newElement(102, {
      stageId: goHome,
      laneId: agent,
      type: 'agentTask',
      agent: fixtureBinding,
      childJourneyId: fixtureId(900),
    });
    const result = mustApply(S, { type: 'addElement', element });
    expect(result.snapshot.elements[element.id]).toStrictEqual(element);
  });

  it('leaves out optional fields sent as undefined', () => {
    const element = { ...newElement(102), description: undefined, ownerRole: undefined };
    const result = mustApply(S, { type: 'addElement', element });
    expect(result.snapshot.elements[element.id]).toStrictEqual(newElement(102));
    expect(checkInvariants(result.snapshot)).toStrictEqual([]);
  });

  it('rejects detailIds in the payload through the schema', () => {
    const element = { ...newElement(102), detailIds: [fixtureId(103)] };
    // The type allows the extra key on a variable; the strict schema doesn't.
    expect(codeOf(apply(S, { type: 'addElement', element }, fixedActor))).toBe('INVALID_COMMAND');
  });

  it('rejects a taken id with DUPLICATE_ID', () => {
    const element = newElement(0, { id: E.leaveWard, title: 'Again' });
    const result = apply(S, { type: 'addElement', element }, fixedActor);
    expect(result.ok ? '' : result.error.message).toBe(
      `The id ${E.leaveWard} is already used by the element "Leave the ward". Give the element "Again" a new id.`,
    );
  });

  it('rejects a missing stage or lane with NOT_FOUND', () => {
    const noStage = newElement(102, { stageId: fixtureId(998) });
    const noLane = newElement(102, { laneId: fixtureId(999) });
    expect(codeOf(apply(S, { type: 'addElement', element: noStage }, fixedActor))).toBe(
      'NOT_FOUND',
    );
    expect(codeOf(apply(S, { type: 'addElement', element: noLane }, fixedActor))).toBe('NOT_FOUND');
  });

  it('rejects a slot past the end of the cell with INVALID_POSITION', () => {
    const element = newElement(102, { slot: 3, title: 'Far' });
    expect(apply(S, { type: 'addElement', element }, fixedActor)).toStrictEqual({
      ok: false,
      error: {
        code: 'INVALID_POSITION',
        message:
          'The element "Far" can\'t go in slot 3: the cell where the stage "Assess" meets the lane "Ward staff" holds 2 other elements, so use a slot from 0 to 2.',
      },
    });
  });

  it('rejects an agent task outside an agent lane with AGENT_LANE_REQUIRED', () => {
    const element = newElement(102, { type: 'agentTask', agent: fixtureBinding, title: 'Chase' });
    expect(apply(S, { type: 'addElement', element }, fixedActor)).toStrictEqual({
      ok: false,
      error: {
        code: 'AGENT_LANE_REQUIRED',
        message:
          'The element "Chase" is an agent task, so it must sit in an agent lane, and the lane "Ward staff" is a frontstage lane. Choose an agent lane, or change the element\'s type.',
      },
    });
    // The lane rule comes before the binding rule.
    const unbound = newElement(102, { type: 'agentTask' });
    expect(codeOf(apply(S, { type: 'addElement', element: unbound }, fixedActor))).toBe(
      'AGENT_LANE_REQUIRED',
    );
  });

  it('rejects an agent task without a binding with AGENT_BINDING_REQUIRED', () => {
    const element = newElement(102, { laneId: agent, type: 'agentTask' });
    expect(codeOf(apply(S, { type: 'addElement', element }, fixedActor))).toBe(
      'AGENT_BINDING_REQUIRED',
    );
  });

  it("rejects the journey's own id as child journey with CHILD_JOURNEY_SELF", () => {
    const element = newElement(102, { childJourneyId: IDS.journey });
    expect(codeOf(apply(S, { type: 'addElement', element }, fixedActor))).toBe(
      'CHILD_JOURNEY_SELF',
    );
  });

  it('is undone exactly by its inverse', () => {
    expectRoundTrip(T, { type: 'addElement', element: newElement(102, { slot: 1 }) });
  });
});

describe('updateElement', () => {
  const check = entityAt(S.elements, E.admissionCheck);

  it('sets fields, and null removes an optional field', () => {
    const cmd: Command = {
      type: 'updateElement',
      elementId: check.id,
      patch: { title: 'Admission checks', description: null, ownerRole: 'Charge nurse' },
    };
    const result = mustApply(S, cmd);
    const updated: Element = {
      id: check.id,
      stageId: arrive,
      laneId: ward,
      slot: 0,
      type: 'action',
      title: 'Admission checks',
      ownerRole: 'Charge nurse',
      freshness: fixedFreshness,
    };
    expect(result.snapshot).toStrictEqual({
      ...S,
      elements: { ...S.elements, [check.id]: updated },
    });
    expect(result.events).toStrictEqual([{ type: 'changed', entity: 'element', id: check.id }]);
    expect(result.inverse).toStrictEqual([
      {
        type: 'updateElement',
        elementId: check.id,
        patch: {
          title: 'Admission check',
          description: 'Check medicines, mobility and who is at home.',
          ownerRole: 'Ward nurse',
        },
      },
    ]);
  });

  it('inverts an added optional field with null', () => {
    const cmd: Command = {
      type: 'updateElement',
      elementId: E.bookTransport,
      patch: { description: 'Two days ahead', type: 'action' },
    };
    const result = mustApply(S, cmd);
    expect(result.inverse).toStrictEqual([
      {
        type: 'updateElement',
        elementId: E.bookTransport,
        patch: { type: 'handoff', description: null },
      },
    ]);
  });

  it('turns an element in an agent lane with a binding into an agent task', () => {
    const helper = newElement(102, { laneId: agent, type: 'system', agent: fixtureBinding });
    const withHelper = mustApply(S, { type: 'addElement', element: helper }).snapshot;
    const cmd: Command = {
      type: 'updateElement',
      elementId: helper.id,
      patch: { type: 'agentTask' },
    };
    expect(mustApply(withHelper, cmd).snapshot.elements[helper.id]?.type).toBe('agentTask');
  });

  it('succeeds with no events when nothing changes', () => {
    const cmd: Command = {
      type: 'updateElement',
      elementId: check.id,
      patch: { title: check.title },
    };
    const result = mustApply(S, cmd);
    expect(result.snapshot).toStrictEqual(S);
    expect(result.events).toStrictEqual([]);
  });

  it('rejects a missing element with NOT_FOUND', () => {
    const cmd: Command = {
      type: 'updateElement',
      elementId: fixtureId(999),
      patch: { title: 'X' },
    };
    expect(codeOf(apply(S, cmd, fixedActor))).toBe('NOT_FOUND');
  });

  it('rejects an empty patch with INVALID_COMMAND', () => {
    const cmd: Command = { type: 'updateElement', elementId: check.id, patch: {} };
    expect(codeOf(apply(S, cmd, fixedActor))).toBe('INVALID_COMMAND');
  });

  it('rejects an agent task outside an agent lane with AGENT_LANE_REQUIRED', () => {
    const cmd: Command = {
      type: 'updateElement',
      elementId: check.id,
      patch: { type: 'agentTask' },
    };
    expect(codeOf(apply(S, cmd, fixedActor))).toBe('AGENT_LANE_REQUIRED');
  });

  it('rejects an agent task without a binding with AGENT_BINDING_REQUIRED', () => {
    const helper = newElement(102, { laneId: agent, type: 'system' });
    const withHelper = mustApply(S, { type: 'addElement', element: helper }).snapshot;
    const cmd: Command = {
      type: 'updateElement',
      elementId: helper.id,
      patch: { type: 'agentTask' },
    };
    expect(codeOf(apply(withHelper, cmd, fixedActor))).toBe('AGENT_BINDING_REQUIRED');
  });

  it('is undone exactly by its inverse', () => {
    expectRoundTrip(S, {
      type: 'updateElement',
      elementId: check.id,
      patch: { type: 'system', title: 'Check', description: null, ownerRole: null },
    });
    expectRoundTrip(S, {
      type: 'updateElement',
      elementId: E.leaveWard,
      patch: { description: '', ownerRole: 'Porter' },
    });
  });
});

describe('moveElement', () => {
  it('takes the element out of its cell and inserts it into the target cell', () => {
    const cmd: Command = {
      type: 'moveElement',
      elementId: E.bookTransport,
      stageId: arrive,
      laneId: ward,
      slot: 0,
    };
    const result = mustApply(T, cmd);
    expect(result.snapshot).toStrictEqual({
      ...T,
      elements: {
        ...T.elements,
        [E.bookTransport]: { ...entityAt(T.elements, E.bookTransport), stageId: arrive, slot: 0 },
        [E.admissionCheck]: { ...entityAt(T.elements, E.admissionCheck), slot: 1 },
        [pharmacy.id]: { ...pharmacy, slot: 1 },
      },
    });
    expect(result.events).toStrictEqual([
      { type: 'moved', entity: 'element', id: E.bookTransport },
    ]);
    expect(result.inverse).toStrictEqual([
      { type: 'moveElement', elementId: E.bookTransport, stageId: assess, laneId: ward, slot: 1 },
    ]);
  });

  it('moves within a cell towards the end', () => {
    const cmd: Command = {
      type: 'moveElement',
      elementId: E.assessFrailty,
      stageId: assess,
      laneId: ward,
      slot: 2,
    };
    const result = mustApply(T, cmd);
    expect(slotsOf(result.snapshot, assess, ward)).toStrictEqual({
      [E.bookTransport]: 0,
      [pharmacy.id]: 1,
      [E.assessFrailty]: 2,
    });
    expect(result.inverse).toStrictEqual([
      { type: 'moveElement', elementId: E.assessFrailty, stageId: assess, laneId: ward, slot: 0 },
    ]);
  });

  it('moves within a cell towards the front', () => {
    const cmd: Command = {
      type: 'moveElement',
      elementId: pharmacy.id,
      stageId: assess,
      laneId: ward,
      slot: 0,
    };
    const result = mustApply(T, cmd);
    expect(slotsOf(result.snapshot, assess, ward)).toStrictEqual({
      [pharmacy.id]: 0,
      [E.assessFrailty]: 1,
      [E.bookTransport]: 2,
    });
    expect(result.events).toStrictEqual([{ type: 'moved', entity: 'element', id: pharmacy.id }]);
  });

  it('succeeds with no events when the element is already there', () => {
    const cmd: Command = {
      type: 'moveElement',
      elementId: E.bookTransport,
      stageId: assess,
      laneId: ward,
      slot: 1,
    };
    const result = mustApply(T, cmd);
    expect(result.snapshot).toStrictEqual(T);
    expect(result.events).toStrictEqual([]);
  });

  it('rejects a missing element, stage or lane with NOT_FOUND', () => {
    const base = {
      type: 'moveElement',
      elementId: E.bookTransport,
      stageId: arrive,
      laneId: ward,
      slot: 0,
    } as const;
    expect(codeOf(apply(T, { ...base, elementId: fixtureId(997) }, fixedActor))).toBe('NOT_FOUND');
    expect(codeOf(apply(T, { ...base, stageId: fixtureId(998) }, fixedActor))).toBe('NOT_FOUND');
    expect(codeOf(apply(T, { ...base, laneId: fixtureId(999) }, fixedActor))).toBe('NOT_FOUND');
  });

  it('rejects a slot past the target cell, not counting the element, with INVALID_POSITION', () => {
    const sameCell: Command = {
      type: 'moveElement',
      elementId: E.assessFrailty,
      stageId: assess,
      laneId: ward,
      slot: 3,
    };
    expect(codeOf(apply(T, sameCell, fixedActor))).toBe('INVALID_POSITION');
    const otherCell: Command = { ...sameCell, stageId: arrive, slot: 2 };
    expect(codeOf(apply(T, otherCell, fixedActor))).toBe('INVALID_POSITION');
    expect(codeOf(apply(T, { ...otherCell, slot: 1 }, fixedActor))).toBe('OK');
  });

  it('rejects an agent task moving out of an agent lane with AGENT_LANE_REQUIRED', () => {
    const cmd: Command = {
      type: 'moveElement',
      elementId: E.draftLetter,
      stageId: assess,
      laneId: ward,
      slot: 0,
    };
    expect(codeOf(apply(S, cmd, fixedActor))).toBe('AGENT_LANE_REQUIRED');
  });

  it('is undone exactly by its inverse, across cells and within a cell both ways', () => {
    expectRoundTrip(T, {
      type: 'moveElement',
      elementId: E.bookTransport,
      stageId: goHome,
      laneId: patient,
      slot: 1,
    });
    expectRoundTrip(T, {
      type: 'moveElement',
      elementId: E.assessFrailty,
      stageId: assess,
      laneId: ward,
      slot: 2,
    });
    expectRoundTrip(T, {
      type: 'moveElement',
      elementId: pharmacy.id,
      stageId: assess,
      laneId: ward,
      slot: 0,
    });
    expectRoundTrip(D, {
      type: 'moveElement',
      elementId: E.assessFrailty,
      stageId: goHome,
      laneId: ward,
      slot: 0,
    });
  });
});

describe('removeElement', () => {
  it('closes the gap when the middle element of a cell goes', () => {
    const result = mustApply(T, { type: 'removeElement', elementId: E.bookTransport });
    const { [E.bookTransport]: _gone, ...rest } = T.elements;
    expect(_gone).toBeDefined();
    expect(result.snapshot).toStrictEqual({
      ...T,
      elements: { ...rest, [pharmacy.id]: { ...pharmacy, slot: 1 } },
      links: {
        [L.checkToAssess]: entityAt(T.links, L.checkToAssess),
        [L.letterToAssess]: entityAt(T.links, L.letterToAssess),
      },
    });
    expect(slotsOf(result.snapshot, assess, ward)).toStrictEqual({
      [E.assessFrailty]: 0,
      [pharmacy.id]: 1,
    });
  });

  it('removes its links and detail pages, with the ordered inverse', () => {
    const result = mustApply(D, { type: 'removeElement', elementId: E.assessFrailty });
    const { [E.assessFrailty]: _gone, ...rest } = D.elements;
    expect(_gone).toBeDefined();
    expect(result.snapshot).toStrictEqual({
      ...D,
      elements: {
        ...rest,
        [E.bookTransport]: { ...entityAt(D.elements, E.bookTransport), slot: 0 },
      },
      links: { [L.transportToLeave]: entityAt(D.links, L.transportToLeave) },
      detailPages: {},
    });
    expect(result.events).toStrictEqual([
      { type: 'removed', entity: 'element', id: E.assessFrailty },
      { type: 'removed', entity: 'detailPage', id: fixturePages.howToAssess.id },
      { type: 'removed', entity: 'detailPage', id: fixturePages.frailtyData.id },
      { type: 'removed', entity: 'link', id: L.checkToAssess },
      { type: 'removed', entity: 'link', id: L.letterToAssess },
    ]);
    expect(result.inverse).toStrictEqual([
      { type: 'addElement', element: withoutDetailIds(entityAt(D.elements, E.assessFrailty)) },
      { type: 'addDetailPage', page: fixturePages.howToAssess, index: 0 },
      { type: 'addDetailPage', page: fixturePages.frailtyData, index: 1 },
      { type: 'linkElements', link: entityAt(D.links, L.checkToAssess) },
      { type: 'linkElements', link: entityAt(D.links, L.letterToAssess) },
    ]);
  });

  it('rejects a missing element with NOT_FOUND', () => {
    const cmd: Command = { type: 'removeElement', elementId: fixtureId(999) };
    expect(codeOf(apply(S, cmd, fixedActor))).toBe('NOT_FOUND');
  });

  it('is undone exactly by its inverse, with links and detail pages', () => {
    expectRoundTrip(T, { type: 'removeElement', elementId: E.bookTransport });
    expectRoundTrip(D, { type: 'removeElement', elementId: E.assessFrailty });
    expectRoundTrip(D, { type: 'removeElement', elementId: E.draftLetter });
  });
});

describe('linkElements', () => {
  const link: Link = {
    id: fixtureId(110),
    from: E.arriveOnWard,
    to: E.admissionCheck,
    kind: 'flow',
  };

  it('adds the link', () => {
    const result = mustApply(S, { type: 'linkElements', link });
    expect(result.snapshot).toStrictEqual({ ...S, links: { ...S.links, [link.id]: link } });
    expect(result.events).toStrictEqual([{ type: 'added', entity: 'link', id: link.id }]);
    expect(result.inverse).toStrictEqual([{ type: 'unlinkElements', linkId: link.id }]);
  });

  it('allows the same two elements to be linked with another kind', () => {
    const other: Link = {
      ...entityAt(S.links, L.checkToAssess),
      id: fixtureId(111),
      kind: 'handoff',
    };
    expect(codeOf(apply(S, { type: 'linkElements', link: other }, fixedActor))).toBe('OK');
  });

  it('rejects a taken id with DUPLICATE_ID', () => {
    const cmd: Command = { type: 'linkElements', link: { ...link, id: assess } };
    expect(codeOf(apply(S, cmd, fixedActor))).toBe('DUPLICATE_ID');
  });

  it('rejects a missing from or to with NOT_FOUND', () => {
    const noFrom: Command = { type: 'linkElements', link: { ...link, from: fixtureId(998) } };
    const noTo: Command = { type: 'linkElements', link: { ...link, to: fixtureId(999) } };
    expect(codeOf(apply(S, noFrom, fixedActor))).toBe('NOT_FOUND');
    expect(codeOf(apply(S, noTo, fixedActor))).toBe('NOT_FOUND');
  });

  it('rejects a link from an element to itself with SELF_LINK', () => {
    const cmd: Command = { type: 'linkElements', link: { ...link, to: link.from } };
    expect(apply(S, cmd, fixedActor)).toStrictEqual({
      ok: false,
      error: {
        code: 'SELF_LINK',
        message:
          'A link can\'t join the element "Arrive on the ward" to itself. Choose two different elements.',
      },
    });
  });

  it('rejects a second link with the same from, to and kind with DUPLICATE_LINK', () => {
    const copy: Link = { ...entityAt(S.links, L.checkToAssess), id: fixtureId(111) };
    expect(codeOf(apply(S, { type: 'linkElements', link: copy }, fixedActor))).toBe(
      'DUPLICATE_LINK',
    );
  });

  it('is undone exactly by its inverse', () => {
    expectRoundTrip(S, { type: 'linkElements', link });
  });
});

describe('unlinkElements', () => {
  it('removes the link', () => {
    const result = mustApply(S, { type: 'unlinkElements', linkId: L.transportToLeave });
    expect(result.snapshot).toStrictEqual({
      ...S,
      links: {
        [L.checkToAssess]: entityAt(S.links, L.checkToAssess),
        [L.letterToAssess]: entityAt(S.links, L.letterToAssess),
      },
    });
    expect(result.events).toStrictEqual([
      { type: 'removed', entity: 'link', id: L.transportToLeave },
    ]);
    expect(result.inverse).toStrictEqual([
      { type: 'linkElements', link: entityAt(S.links, L.transportToLeave) },
    ]);
  });

  it('rejects a missing link with NOT_FOUND', () => {
    const cmd: Command = { type: 'unlinkElements', linkId: fixtureId(999) };
    expect(codeOf(apply(S, cmd, fixedActor))).toBe('NOT_FOUND');
  });

  it('is undone exactly by its inverse', () => {
    expectRoundTrip(S, { type: 'unlinkElements', linkId: L.letterToAssess });
  });
});
