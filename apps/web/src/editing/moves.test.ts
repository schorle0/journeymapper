import { apply, checkInvariants } from '@journeymapper/model';
import type { Id, JourneySnapshot } from '@journeymapper/model';
import { fixedActor, fixtureId, smallJourneySnapshot } from '@journeymapper/model/testing';
import { seedId } from '@journeymapper/seed';
import { describe, expect, it } from 'vitest';

import { seedWorkspace } from '../test/seed-state';

import { moveElementBy } from './moves';
import type { Direction } from './navigation';

// --- The two journeys the tests read ------------------------------------------------------------

const frailty: JourneySnapshot = (() => {
  const journey = seedWorkspace().journeys[seedId('journey.frailty')];
  if (journey === undefined) {
    throw new Error('Expected the seed to hold the frailty journey.');
  }
  return journey.draft;
})();

function idOf<T extends { id: Id }>(
  record: Readonly<Record<Id, T>>,
  matches: (item: T) => boolean,
  what: string,
): Id {
  const found = Object.values(record).find(matches);
  if (found === undefined) {
    throw new Error(`Expected the journey to hold ${what}.`);
  }
  return found.id;
}

const elementIn = (snapshot: JourneySnapshot, title: string): Id =>
  idOf(snapshot.elements, (item) => item.title === title, `the element "${title}"`);
const stageIn = (snapshot: JourneySnapshot, name: string): Id =>
  idOf(snapshot.stages, (item) => item.name === name, `the stage "${name}"`);
const laneIn = (snapshot: JourneySnapshot, name: string): Id =>
  idOf(snapshot.lanes, (item) => item.name === name, `the lane "${name}"`);

/** A place in the grid, by the words on screen. */
interface Place {
  stage: string;
  lane: string;
  slot: number;
}

/** The titles in one cell, in slot order. */
function cellTitles(snapshot: JourneySnapshot, stage: string, lane: string): string[] {
  const stageId = stageIn(snapshot, stage);
  const laneId = laneIn(snapshot, lane);
  return Object.values(snapshot.elements)
    .filter((element) => element.stageId === stageId && element.laneId === laneId)
    .sort((a, b) => a.slot - b.slot)
    .map((element) => element.title);
}

/**
 * Moves an element by a direction, applies the command with the model, and returns the new
 * snapshot. Throws if there is no command or the model rejects it.
 */
function moveAndApply(
  snapshot: JourneySnapshot,
  title: string,
  direction: Direction,
): JourneySnapshot {
  const command = moveElementBy(snapshot, elementIn(snapshot, title), direction);
  if (command === null) {
    throw new Error(`Expected "${title}" to be able to move ${direction}.`);
  }
  const result = apply(snapshot, command, fixedActor);
  if (!result.ok) {
    throw new Error(`${result.error.code}. ${result.error.message}`);
  }
  expect(checkInvariants(result.snapshot)).toStrictEqual([]);
  return result.snapshot;
}

/** Checks that an element sits exactly at a place in the grid. */
function expectAt(snapshot: JourneySnapshot, title: string, place: Place): void {
  const element = snapshot.elements[elementIn(snapshot, title)];
  expect(element?.stageId).toBe(stageIn(snapshot, place.stage));
  expect(element?.laneId).toBe(laneIn(snapshot, place.lane));
  expect(element?.slot).toBe(place.slot);
}

// --- On the frailty journey ---------------------------------------------------------------------

describe('moveElementBy on the frailty journey', () => {
  describe('up', () => {
    it('moves one slot up in the cell', () => {
      const after = moveAndApply(frailty, 'Visit at home each week', 'up');
      expectAt(after, 'Visit at home each week', {
        stage: 'Cared for',
        lane: 'Frontstage',
        slot: 0,
      });
      expect(cellTitles(after, 'Cared for', 'Frontstage')).toStrictEqual([
        'Visit at home each week',
        'Check medicines at home',
      ]);
    });

    it('moves from slot 0 to the end of the cell in the lane above', () => {
      const after = moveAndApply(frailty, 'Reconcile the medicines list', 'up');
      expectAt(after, 'Reconcile the medicines list', {
        stage: 'Cared for',
        lane: 'Frontstage',
        slot: 2,
      });
      expect(cellTitles(after, 'Cared for', 'Frontstage')).toStrictEqual([
        'Check medicines at home',
        'Visit at home each week',
        'Reconcile the medicines list',
      ]);
    });

    it('moves from slot 0 into an empty cell above', () => {
      const after = moveAndApply(frailty, 'Update the frailty score', 'up');
      expectAt(after, 'Update the frailty score', { stage: 'Stay well', lane: 'Support', slot: 0 });
    });

    it('returns null from slot 0 in the first lane', () => {
      expect(moveElementBy(frailty, elementIn(frailty, 'Keep up daily routines'), 'up')).toBeNull();
      expect(
        moveElementBy(frailty, elementIn(frailty, 'Tell the team what matters'), 'up'),
      ).toBeNull();
    });
  });

  describe('down', () => {
    it('moves one slot down in the cell', () => {
      const after = moveAndApply(frailty, 'Check medicines at home', 'down');
      expectAt(after, 'Check medicines at home', {
        stage: 'Cared for',
        lane: 'Frontstage',
        slot: 1,
      });
      expect(cellTitles(after, 'Cared for', 'Frontstage')).toStrictEqual([
        'Visit at home each week',
        'Check medicines at home',
      ]);
    });

    it('moves from the last slot to slot 0 of the cell in the lane below', () => {
      const after = moveAndApply(frailty, 'Visit at home each week', 'down');
      expectAt(after, 'Visit at home each week', {
        stage: 'Cared for',
        lane: 'Backstage',
        slot: 0,
      });
      expect(cellTitles(after, 'Cared for', 'Backstage')).toStrictEqual([
        'Visit at home each week',
        'Reconcile the medicines list',
        'Pass the plan to the community team',
      ]);
    });

    it('moves a card that is alone in its cell to slot 0 of the cell below', () => {
      const after = moveAndApply(frailty, 'Review who is at risk', 'down');
      expectAt(after, 'Review who is at risk', { stage: 'Stay well', lane: 'Support', slot: 0 });
    });

    it('moves into the agent lane, which only agent tasks are bound to leave', () => {
      const after = moveAndApply(frailty, 'Open the shared care record', 'down');
      expectAt(after, 'Open the shared care record', {
        stage: 'Access care',
        lane: 'AI agents',
        slot: 0,
      });
    });

    it('returns null from the last slot in the last lane', () => {
      expect(moveElementBy(frailty, elementIn(frailty, 'Rank the review list'), 'down')).toBeNull();
      expect(
        moveElementBy(frailty, elementIn(frailty, 'Draft the call summary'), 'down'),
      ).toBeNull();
    });
  });

  describe('left', () => {
    it('keeps its slot when the previous stage has room for it', () => {
      const after = moveAndApply(frailty, 'Visit the same day', 'left');
      expectAt(after, 'Visit the same day', { stage: 'Cared for', lane: 'Frontstage', slot: 1 });
      expect(cellTitles(after, 'Cared for', 'Frontstage')).toStrictEqual([
        'Check medicines at home',
        'Visit the same day',
        'Visit at home each week',
      ]);
    });

    it('goes to the end of the cell when the previous stage has fewer cards', () => {
      const after = moveAndApply(frailty, 'Hand over to home care', 'left');
      expectAt(after, 'Hand over to home care', {
        stage: 'Manage change',
        lane: 'Backstage',
        slot: 1,
      });
      expect(cellTitles(after, 'Manage change', 'Backstage')).toStrictEqual([
        'Hand over to the rapid response team',
        'Hand over to home care',
      ]);
    });

    it('moves into an empty cell', () => {
      const after = moveAndApply(frailty, 'Offer support to the carer', 'left');
      expectAt(after, 'Offer support to the carer', {
        stage: 'Cared for',
        lane: 'Support',
        slot: 0,
      });
    });

    it('returns null in the first stage', () => {
      expect(
        moveElementBy(frailty, elementIn(frailty, 'Keep up daily routines'), 'left'),
      ).toBeNull();
    });
  });

  describe('right', () => {
    it('keeps its slot when the next stage has room for it', () => {
      const after = moveAndApply(frailty, 'Check medicines at home', 'right');
      expectAt(after, 'Check medicines at home', {
        stage: 'Manage change',
        lane: 'Frontstage',
        slot: 0,
      });
      expect(cellTitles(after, 'Manage change', 'Frontstage')).toStrictEqual([
        'Check medicines at home',
        'Review the plan together',
        'Visit the same day',
      ]);
    });

    it('goes to the end of the cell when the next stage has fewer cards', () => {
      const after = moveAndApply(frailty, 'Pass the plan to the community team', 'right');
      expectAt(after, 'Pass the plan to the community team', {
        stage: 'Manage change',
        lane: 'Backstage',
        slot: 1,
      });
    });

    it('moves into an empty cell', () => {
      const after = moveAndApply(frailty, 'Open the shared care record', 'right');
      expectAt(after, 'Open the shared care record', { stage: 'Cared for', lane: 'Data', slot: 0 });
    });

    it('returns null in the last stage', () => {
      expect(moveElementBy(frailty, elementIn(frailty, 'Settle back at home'), 'right')).toBeNull();
      expect(
        moveElementBy(frailty, elementIn(frailty, 'Start the home care visits'), 'right'),
      ).toBeNull();
    });
  });

  it('does not pre-check the agent lane rule: the model rejects an agent task leaving its lane', () => {
    const command = moveElementBy(frailty, elementIn(frailty, 'Draft the call summary'), 'up');
    expect(command).toStrictEqual({
      type: 'moveElement',
      elementId: elementIn(frailty, 'Draft the call summary'),
      stageId: stageIn(frailty, 'Access care'),
      laneId: laneIn(frailty, 'Data'),
      slot: 1,
    });
    if (command === null) {
      throw new Error('Expected a command.');
    }
    const result = apply(frailty, command, fixedActor);
    expect(result.ok ? 'OK' : result.error.code).toBe('AGENT_LANE_REQUIRED');
  });

  it('moves an agent task sideways within the agent lane', () => {
    const after = moveAndApply(frailty, 'Draft the call summary', 'right');
    expectAt(after, 'Draft the call summary', { stage: 'Cared for', lane: 'AI agents', slot: 0 });
  });

  it('returns null for an element that is not in the journey', () => {
    for (const direction of ['up', 'down', 'left', 'right'] as const) {
      expect(moveElementBy(frailty, fixtureId(999), direction)).toBeNull();
    }
  });

  it('does not change the snapshot', () => {
    const before = structuredClone(frailty);
    moveElementBy(frailty, elementIn(frailty, 'Visit at home each week'), 'down');
    expect(frailty).toStrictEqual(before);
  });
});

// --- On the small journey: every element, every direction ---------------------------------------
//
// 3 stages (Arrive, Assess, Go home) by 3 lanes (Patient, Ward staff, Agents):
//
//              Arrive               Assess                     Go home
//   Patient    Arrive on the ward   (empty)                    Leave the ward
//   Ward staff Admission check      Ready to go home?          (empty)
//                                   Book transport
//   Agents     (empty)              Draft the discharge letter (empty)

describe('moveElementBy on the small journey', () => {
  const at = (stage: string, lane: string, slot: number): Place => ({ stage, lane, slot });

  // Each row: the element, then where up, down, left and right put it (null: no move).
  const table: [string, (Place | null)[]][] = [
    ['Arrive on the ward', [null, at('Arrive', 'Ward staff', 0), null, at('Assess', 'Patient', 0)]],
    [
      'Admission check',
      [at('Arrive', 'Patient', 1), at('Arrive', 'Agents', 0), null, at('Assess', 'Ward staff', 0)],
    ],
    [
      'Ready to go home?',
      [
        at('Assess', 'Patient', 0),
        at('Assess', 'Ward staff', 1),
        at('Arrive', 'Ward staff', 0),
        at('Go home', 'Ward staff', 0),
      ],
    ],
    [
      'Book transport',
      [
        at('Assess', 'Ward staff', 0),
        at('Assess', 'Agents', 0),
        at('Arrive', 'Ward staff', 1),
        at('Go home', 'Ward staff', 0),
      ],
    ],
    [
      'Draft the discharge letter',
      // Up leaves the agent lane, which the model rejects.
      [at('Assess', 'Ward staff', 2), null, at('Arrive', 'Agents', 0), at('Go home', 'Agents', 0)],
    ],
    ['Leave the ward', [null, at('Go home', 'Ward staff', 0), at('Assess', 'Patient', 0), null]],
  ];

  const directions: Direction[] = ['up', 'down', 'left', 'right'];

  it.each(table)('%s', (title, expected) => {
    directions.forEach((direction, index) => {
      const place = expected[index] ?? null;
      const command = moveElementBy(
        smallJourneySnapshot,
        elementIn(smallJourneySnapshot, title),
        direction,
      );
      if (place === null) {
        expect(command, `${title} ${direction}`).toBeNull();
        return;
      }
      expect(command, `${title} ${direction}`).toStrictEqual({
        type: 'moveElement',
        elementId: elementIn(smallJourneySnapshot, title),
        stageId: stageIn(smallJourneySnapshot, place.stage),
        laneId: laneIn(smallJourneySnapshot, place.lane),
        slot: place.slot,
      });
      if (command === null) {
        return;
      }
      const result = apply(smallJourneySnapshot, command, fixedActor);
      if (title === 'Draft the discharge letter' && direction === 'up') {
        expect(result.ok ? 'OK' : result.error.code).toBe('AGENT_LANE_REQUIRED');
        return;
      }
      if (!result.ok) {
        throw new Error(`${title} ${direction}: ${result.error.code}. ${result.error.message}`);
      }
      expectAt(result.snapshot, title, place);
      expect(checkInvariants(result.snapshot)).toStrictEqual([]);
    });
  });

  it('covers every element', () => {
    expect(table).toHaveLength(Object.keys(smallJourneySnapshot.elements).length);
  });
});
