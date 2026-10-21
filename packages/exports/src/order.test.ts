import { describe, expect, it } from 'vitest';

import { compareIds, elementsInOrder, orderedStages } from './order.js';
import { journeyOf } from './test-kit.js';

// The model's orders, as the exports read them.

const snapshot = journeyOf({
  stages: [{ name: 'First' }, { name: 'Second' }],
  steps: [
    // Written out of order, so the result can only be right if it sorts.
    { n: 1, stage: 1, lane: 0, title: 'Second stage, person' },
    {
      n: 2,
      stage: 0,
      lane: 2,
      title: 'First stage, agent',
      type: 'agentTask',
      agent: {
        agentName: 'Bot',
        authority: 'assistive',
        escalatesTo: '',
        accountableRole: 'Clerk',
      },
    },
    { n: 3, stage: 0, lane: 1, title: 'First stage, ward, slot 0' },
    { n: 4, stage: 0, lane: 1, title: 'First stage, ward, slot 1' },
    { n: 5, stage: 0, lane: 0, title: 'First stage, person' },
  ],
});

describe('compareIds', () => {
  it('orders ids as text', () => {
    expect(compareIds('a', 'b')).toBe(-1);
    expect(compareIds('b', 'a')).toBe(1);
    expect(compareIds('a', 'a')).toBe(0);
  });
});

describe('orderedStages', () => {
  it('follows the journey, not the keys of the record', () => {
    expect(orderedStages(snapshot).map((stage) => stage.name)).toStrictEqual(['First', 'Second']);
    const reversed = {
      ...snapshot,
      stages: Object.fromEntries(Object.entries(snapshot.stages).reverse()),
    };
    expect(orderedStages(reversed).map((stage) => stage.name)).toStrictEqual(['First', 'Second']);
  });

  it('skips an id that has no stage', () => {
    const broken = { ...snapshot, journey: { ...snapshot.journey, stageIds: ['missing'] } };
    expect(orderedStages(broken)).toStrictEqual([]);
  });
});

describe('elementsInOrder', () => {
  it('sorts by stage, then lane, then slot', () => {
    expect(elementsInOrder(snapshot).map((element) => element.title)).toStrictEqual([
      'First stage, person',
      'First stage, ward, slot 0',
      'First stage, ward, slot 1',
      'First stage, agent',
      'Second stage, person',
    ]);
  });

  it('gives the same order whatever the order of the keys', () => {
    const reversed = {
      ...snapshot,
      elements: Object.fromEntries(Object.entries(snapshot.elements).reverse()),
    };
    expect(elementsInOrder(reversed)).toStrictEqual(elementsInOrder(snapshot));
  });

  it('puts a lower slot first even when its id is the higher one', () => {
    const [, slotZero, slotOne] = elementsInOrder(snapshot);
    if (slotZero === undefined || slotOne === undefined) {
      throw new Error('Expected two elements in one cell.');
    }
    // Both in the cell of "slot 0", the later id first.
    const [low, high] = [slotZero, slotOne].sort((a, b) => compareIds(a.id, b.id));
    if (low === undefined || high === undefined) {
      throw new Error('Expected two ids.');
    }
    const swapped = {
      ...snapshot,
      elements: {
        [high.id]: { ...high, slot: 0 },
        [low.id]: { ...low, slot: 1, stageId: high.stageId, laneId: high.laneId },
      },
    };
    expect(elementsInOrder(swapped).map((element) => element.id)).toStrictEqual([high.id, low.id]);
  });

  it('breaks a tie by id', () => {
    const [, one, two] = elementsInOrder(snapshot);
    if (one === undefined || two === undefined) {
      throw new Error('Expected two elements.');
    }
    const [low, high] = [one, two].sort((a, b) => compareIds(a.id, b.id));
    if (low === undefined || high === undefined) {
      throw new Error('Expected two ids.');
    }
    // Two elements in the same cell and slot, which the model's invariants don't allow, written
    // with the higher id first.
    const tied = {
      ...snapshot,
      elements: {
        [high.id]: { ...high, stageId: low.stageId, laneId: low.laneId, slot: low.slot },
        [low.id]: low,
      },
    };
    expect(elementsInOrder(tied).map((element) => element.id)).toStrictEqual([low.id, high.id]);
  });
});
