import type { Id, JourneySnapshot, LayoutEntity } from '@journeymapper/model';
import {
  emptyJourneySnapshot,
  fixtureId,
  IDS,
  mustApplyAll,
  smallJourneySnapshot,
} from '@journeymapper/model/testing';
import { seedId } from '@journeymapper/seed';
import { describe, expect, it } from 'vitest';

import { seedWorkspace } from '../test/seed-state';

import { moveJourneySelection, moveSelection } from './navigation';
import type { Direction } from './navigation';

// --- The two journeys the tests read ------------------------------------------------------------

const DIRECTIONS: readonly Direction[] = ['up', 'down', 'left', 'right'];

/** The frailty journey from the seed: 5 stages, 6 lanes and 27 elements. */
const frailty: JourneySnapshot = (() => {
  const journey = seedWorkspace().journeys[seedId('journey.frailty')];
  if (journey === undefined) {
    throw new Error('Expected the seed to hold the frailty journey.');
  }
  return journey.draft;
})();

function find<T extends { id: Id }>(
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

/** Names entities by their words, so a test reads like the grid on screen. */
function namesFor(snapshot: JourneySnapshot) {
  const stageId = (name: string): Id =>
    find(snapshot.stages, (item) => item.name === name, `the stage "${name}"`);
  const laneId = (name: string): Id =>
    find(snapshot.lanes, (item) => item.name === name, `the lane "${name}"`);
  const elementId = (title: string): Id =>
    find(snapshot.elements, (item) => item.title === title, `the element "${title}"`);
  return {
    stage: (name: string): LayoutEntity => ({ kind: 'stage', stageId: stageId(name) }),
    lane: (name: string): LayoutEntity => ({ kind: 'lane', laneId: laneId(name) }),
    element: (title: string): LayoutEntity => ({ kind: 'element', elementId: elementId(title) }),
    cell: (stageName: string, laneName: string): LayoutEntity => ({
      kind: 'cell',
      stageId: stageId(stageName),
      laneId: laneId(laneName),
    }),
    stageId,
    laneId,
    elementId,
  };
}

const f = namesFor(frailty);
const small = namesFor(smallJourneySnapshot);

// --- moveSelection on the frailty journey -------------------------------------------------------
//
// Stage columns: Stay well, Access care, Cared for, Manage change, Return home. Lane rows:
// Person, Frontstage, Backstage, Support, Data, AI agents. "Cared for" has two cards in its
// Frontstage and Backstage cells, and "Stay well" has an empty Support cell.

describe('moveSelection on the frailty journey', () => {
  describe('nothing selected, or a selection that is gone', () => {
    it.each(DIRECTIONS)(
      'selects the first stage header on %s when nothing is selected',
      (direction) => {
        expect(moveSelection(frailty, null, direction)).toStrictEqual(f.stage('Stay well'));
      },
    );

    it.each(DIRECTIONS)(
      'selects the first stage header on %s when the element is gone',
      (direction) => {
        const gone: LayoutEntity = { kind: 'element', elementId: fixtureId(999) };
        expect(moveSelection(frailty, gone, direction)).toStrictEqual(f.stage('Stay well'));
      },
    );

    it('selects the first stage header when the stage, lane or cell is gone', () => {
      const missing = fixtureId(998);
      const stageGone: LayoutEntity = { kind: 'stage', stageId: missing };
      const laneGone: LayoutEntity = { kind: 'lane', laneId: missing };
      const cellStageGone: LayoutEntity = {
        kind: 'cell',
        stageId: missing,
        laneId: IDS.lanes.ward,
      };
      const cellLaneGone: LayoutEntity = {
        kind: 'cell',
        stageId: IDS.stages.arrive,
        laneId: missing,
      };
      for (const selection of [stageGone, laneGone, cellStageGone, cellLaneGone]) {
        expect(moveSelection(frailty, selection, 'down')).toStrictEqual(f.stage('Stay well'));
      }
    });

    it('selects the first stage header when an element was deleted after it was selected', () => {
      const selection = f.element('Keep up daily routines');
      const after = mustApplyAll(frailty, [
        { type: 'removeElement', elementId: f.elementId('Keep up daily routines') },
      ]);
      expect(moveSelection(after, selection, 'right')).toStrictEqual(f.stage('Stay well'));
    });

    it('treats a journey or a segment, which the grid does not show, as nothing selected', () => {
      const journey: LayoutEntity = { kind: 'journey', journeyId: frailty.journey.id };
      const segment: LayoutEntity = {
        kind: 'segment',
        journeyId: frailty.journey.id,
        stageId: f.stageId('Cared for'),
      };
      expect(moveSelection(frailty, journey, 'down')).toStrictEqual(f.stage('Stay well'));
      expect(moveSelection(frailty, segment, 'left')).toStrictEqual(f.stage('Stay well'));
    });
  });

  describe('up', () => {
    it('moves to the previous card in the cell', () => {
      expect(moveSelection(frailty, f.element('Visit at home each week'), 'up')).toStrictEqual(
        f.element('Check medicines at home'),
      );
    });

    it('moves from the first card to the last card of the cell above', () => {
      expect(moveSelection(frailty, f.element('Reconcile the medicines list'), 'up')).toStrictEqual(
        f.element('Visit at home each week'),
      );
    });

    it('moves from the last card of a cell to the one before it, not the first', () => {
      expect(
        moveSelection(frailty, f.element('Pass the plan to the community team'), 'up'),
      ).toStrictEqual(f.element('Reconcile the medicines list'));
    });

    it('moves into an empty cell above, which counts as one item', () => {
      expect(moveSelection(frailty, f.element('Update the frailty score'), 'up')).toStrictEqual(
        f.cell('Stay well', 'Support'),
      );
    });

    it('moves from an empty cell to the last card of the cell above', () => {
      expect(moveSelection(frailty, f.cell('Stay well', 'Support'), 'up')).toStrictEqual(
        f.element('Review who is at risk'),
      );
    });

    it('moves from the first lane to the stage header', () => {
      expect(moveSelection(frailty, f.element('Keep up daily routines'), 'up')).toStrictEqual(
        f.stage('Stay well'),
      );
      expect(moveSelection(frailty, f.cell('Cared for', 'Person'), 'up')).toStrictEqual(
        f.stage('Cared for'),
      );
    });
  });

  describe('down', () => {
    it('moves to the next card in the cell', () => {
      expect(moveSelection(frailty, f.element('Check medicines at home'), 'down')).toStrictEqual(
        f.element('Visit at home each week'),
      );
    });

    it('moves from the last card to the first card of the cell below', () => {
      expect(moveSelection(frailty, f.element('Visit at home each week'), 'down')).toStrictEqual(
        f.element('Reconcile the medicines list'),
      );
    });

    it('moves into an empty cell below', () => {
      expect(moveSelection(frailty, f.element('Review who is at risk'), 'down')).toStrictEqual(
        f.cell('Stay well', 'Support'),
      );
    });

    it('moves from an empty cell to the first card of the cell below', () => {
      expect(moveSelection(frailty, f.cell('Stay well', 'Support'), 'down')).toStrictEqual(
        f.element('Update the frailty score'),
      );
    });

    it('stays put on the last lane', () => {
      expect(moveSelection(frailty, f.element('Rank the review list'), 'down')).toBeNull();
      expect(moveSelection(frailty, f.cell('Stay well', 'AI agents'), 'down')).toBeNull();
    });
  });

  describe('left', () => {
    it('keeps the place in the cell when the previous stage has as many cards', () => {
      expect(moveSelection(frailty, f.element('Visit the same day'), 'left')).toStrictEqual(
        f.element('Visit at home each week'),
      );
      expect(moveSelection(frailty, f.element('Review the plan together'), 'left')).toStrictEqual(
        f.element('Check medicines at home'),
      );
    });

    it('moves to the last card when the previous stage has fewer', () => {
      expect(moveSelection(frailty, f.element('Hand over to home care'), 'left')).toStrictEqual(
        f.element('Hand over to the rapid response team'),
      );
    });

    it('moves into an empty cell in the previous stage', () => {
      expect(moveSelection(frailty, f.element('Offer support to the carer'), 'left')).toStrictEqual(
        f.cell('Cared for', 'Support'),
      );
    });

    it('moves from an empty cell to the previous stage', () => {
      expect(moveSelection(frailty, f.cell('Cared for', 'Support'), 'left')).toStrictEqual(
        f.element('Book transport to the clinic'),
      );
    });

    it('moves from the first stage to the lane header', () => {
      expect(moveSelection(frailty, f.element('Keep up daily routines'), 'left')).toStrictEqual(
        f.lane('Person'),
      );
      expect(moveSelection(frailty, f.element('Update the frailty score'), 'left')).toStrictEqual(
        f.lane('Data'),
      );
      expect(moveSelection(frailty, f.cell('Stay well', 'Support'), 'left')).toStrictEqual(
        f.lane('Support'),
      );
    });
  });

  describe('right', () => {
    it('keeps the place in the cell when the next stage has as many cards', () => {
      expect(moveSelection(frailty, f.element('Check medicines at home'), 'right')).toStrictEqual(
        f.element('Review the plan together'),
      );
      expect(moveSelection(frailty, f.element('Visit at home each week'), 'right')).toStrictEqual(
        f.element('Visit the same day'),
      );
    });

    it('moves to the last card when the next stage has fewer', () => {
      expect(
        moveSelection(frailty, f.element('Pass the plan to the community team'), 'right'),
      ).toStrictEqual(f.element('Hand over to the rapid response team'));
    });

    it('moves into an empty cell in the next stage', () => {
      expect(
        moveSelection(frailty, f.element('Open the shared care record'), 'right'),
      ).toStrictEqual(f.cell('Cared for', 'Data'));
    });

    it('moves from an empty cell to the next stage', () => {
      expect(moveSelection(frailty, f.cell('Stay well', 'Support'), 'right')).toStrictEqual(
        f.element('Book transport to the clinic'),
      );
    });

    it('stays put in the last stage', () => {
      expect(moveSelection(frailty, f.element('Settle back at home'), 'right')).toBeNull();
      expect(moveSelection(frailty, f.element('Start the home care visits'), 'right')).toBeNull();
      expect(moveSelection(frailty, f.cell('Return home', 'AI agents'), 'right')).toBeNull();
    });
  });

  describe('a cell that holds cards', () => {
    // Clicking a cell's padding selects the cell, though it holds cards. It sits just before its
    // first card.
    const holdsCards = f.cell('Cared for', 'Frontstage');

    it('moves down to its first card', () => {
      expect(moveSelection(frailty, holdsCards, 'down')).toStrictEqual(
        f.element('Check medicines at home'),
      );
    });

    it('moves up to the last item of the cell above', () => {
      expect(moveSelection(frailty, holdsCards, 'up')).toStrictEqual(
        f.element('Tell the team what matters'),
      );
    });

    it('moves sideways to the first card of the neighbouring stage', () => {
      expect(moveSelection(frailty, holdsCards, 'left')).toStrictEqual(
        f.element('Take the first call'),
      );
      expect(moveSelection(frailty, holdsCards, 'right')).toStrictEqual(
        f.element('Review the plan together'),
      );
    });
  });

  describe('stage headers', () => {
    it('moves down to the first item of the first lane', () => {
      expect(moveSelection(frailty, f.stage('Stay well'), 'down')).toStrictEqual(
        f.element('Keep up daily routines'),
      );
      expect(moveSelection(frailty, f.stage('Return home'), 'down')).toStrictEqual(
        f.element('Settle back at home'),
      );
    });

    it('moves left and right to the neighbouring stage header', () => {
      expect(moveSelection(frailty, f.stage('Cared for'), 'left')).toStrictEqual(
        f.stage('Access care'),
      );
      expect(moveSelection(frailty, f.stage('Cared for'), 'right')).toStrictEqual(
        f.stage('Manage change'),
      );
    });

    it('stays put on up, and at the first and last stage', () => {
      expect(moveSelection(frailty, f.stage('Cared for'), 'up')).toBeNull();
      expect(moveSelection(frailty, f.stage('Stay well'), 'left')).toBeNull();
      expect(moveSelection(frailty, f.stage('Return home'), 'right')).toBeNull();
    });
  });

  describe('lane headers', () => {
    it('moves up and down to the neighbouring lane header', () => {
      expect(moveSelection(frailty, f.lane('Backstage'), 'up')).toStrictEqual(f.lane('Frontstage'));
      expect(moveSelection(frailty, f.lane('Backstage'), 'down')).toStrictEqual(f.lane('Support'));
    });

    it('moves right to the first item of the first stage in that lane', () => {
      expect(moveSelection(frailty, f.lane('Person'), 'right')).toStrictEqual(
        f.element('Keep up daily routines'),
      );
      expect(moveSelection(frailty, f.lane('Support'), 'right')).toStrictEqual(
        f.cell('Stay well', 'Support'),
      );
    });

    it('stays put on left, and at the first and last lane', () => {
      expect(moveSelection(frailty, f.lane('Backstage'), 'left')).toBeNull();
      expect(moveSelection(frailty, f.lane('Person'), 'up')).toBeNull();
      expect(moveSelection(frailty, f.lane('AI agents'), 'down')).toBeNull();
    });
  });
});

// --- moveSelection on the small journey: every rule, every direction ----------------------------
//
// 3 stages (Arrive, Assess, Go home) by 3 lanes (Patient, Ward staff, Agents):
//
//              Arrive               Assess                     Go home
//   Patient    Arrive on the ward   (empty)                    Leave the ward
//   Ward staff Admission check      Ready to go home?          (empty)
//                                   Book transport
//   Agents     (empty)              Draft the discharge letter (empty)

describe('moveSelection on the small journey', () => {
  const empty = (stage: string, lane: string): LayoutEntity => small.cell(stage, lane);

  // Each row: the selection, then where up, down, left and right take it (null: stays put).
  const table: [string, LayoutEntity, (LayoutEntity | null)[]][] = [
    [
      'Arrive on the ward',
      small.element('Arrive on the ward'),
      [
        small.stage('Arrive'),
        small.element('Admission check'),
        small.lane('Patient'),
        empty('Assess', 'Patient'),
      ],
    ],
    [
      'Admission check',
      small.element('Admission check'),
      [
        small.element('Arrive on the ward'),
        empty('Arrive', 'Agents'),
        small.lane('Ward staff'),
        small.element('Ready to go home?'),
      ],
    ],
    [
      'the empty Arrive/Agents cell',
      empty('Arrive', 'Agents'),
      [
        small.element('Admission check'),
        null,
        small.lane('Agents'),
        small.element('Draft the discharge letter'),
      ],
    ],
    [
      'the empty Assess/Patient cell',
      empty('Assess', 'Patient'),
      [
        small.stage('Assess'),
        small.element('Ready to go home?'),
        small.element('Arrive on the ward'),
        small.element('Leave the ward'),
      ],
    ],
    [
      'Ready to go home?',
      small.element('Ready to go home?'),
      [
        empty('Assess', 'Patient'),
        small.element('Book transport'),
        small.element('Admission check'),
        empty('Go home', 'Ward staff'),
      ],
    ],
    [
      'Book transport',
      small.element('Book transport'),
      [
        small.element('Ready to go home?'),
        small.element('Draft the discharge letter'),
        small.element('Admission check'),
        empty('Go home', 'Ward staff'),
      ],
    ],
    [
      'Draft the discharge letter',
      small.element('Draft the discharge letter'),
      [
        small.element('Book transport'),
        null,
        empty('Arrive', 'Agents'),
        empty('Go home', 'Agents'),
      ],
    ],
    [
      'Leave the ward',
      small.element('Leave the ward'),
      [small.stage('Go home'), empty('Go home', 'Ward staff'), empty('Assess', 'Patient'), null],
    ],
    [
      'the empty Go home/Ward staff cell',
      empty('Go home', 'Ward staff'),
      [
        small.element('Leave the ward'),
        empty('Go home', 'Agents'),
        small.element('Ready to go home?'),
        null,
      ],
    ],
    [
      'the empty Go home/Agents cell',
      empty('Go home', 'Agents'),
      [empty('Go home', 'Ward staff'), null, small.element('Draft the discharge letter'), null],
    ],
    [
      'the Arrive stage header',
      small.stage('Arrive'),
      [null, small.element('Arrive on the ward'), null, small.stage('Assess')],
    ],
    [
      'the Assess stage header',
      small.stage('Assess'),
      [null, empty('Assess', 'Patient'), small.stage('Arrive'), small.stage('Go home')],
    ],
    [
      'the Go home stage header',
      small.stage('Go home'),
      [null, small.element('Leave the ward'), small.stage('Assess'), null],
    ],
    [
      'the Patient lane header',
      small.lane('Patient'),
      [null, small.lane('Ward staff'), null, small.element('Arrive on the ward')],
    ],
    [
      'the Ward staff lane header',
      small.lane('Ward staff'),
      [small.lane('Patient'), small.lane('Agents'), null, small.element('Admission check')],
    ],
    [
      'the Agents lane header',
      small.lane('Agents'),
      [small.lane('Ward staff'), null, null, empty('Arrive', 'Agents')],
    ],
  ];

  it.each(table)('%s', (_name, selection, [up, down, left, right]) => {
    expect(moveSelection(smallJourneySnapshot, selection, 'up')).toStrictEqual(up);
    expect(moveSelection(smallJourneySnapshot, selection, 'down')).toStrictEqual(down);
    expect(moveSelection(smallJourneySnapshot, selection, 'left')).toStrictEqual(left);
    expect(moveSelection(smallJourneySnapshot, selection, 'right')).toStrictEqual(right);
  });

  it('covers every card, cell, stage header and lane header of the journey', () => {
    // 6 cards, 4 empty cells, 3 stage headers and 3 lane headers.
    expect(table).toHaveLength(6 + 4 + 3 + 3);
  });
});

// --- Journeys with no stages or no lanes --------------------------------------------------------

describe('moveSelection when the journey has no stages or no lanes', () => {
  const lanesOnly = mustApplyAll(emptyJourneySnapshot, [
    { type: 'addLane', lane: { id: fixtureId(501), kind: 'person', name: 'Patient', order: 0 } },
    { type: 'addLane', lane: { id: fixtureId(502), kind: 'backstage', name: 'Staff', order: 1 } },
  ]);
  const stagesOnly = mustApplyAll(emptyJourneySnapshot, [
    {
      type: 'addStage',
      stage: { id: fixtureId(503), name: 'Start', intendedOutcome: '', order: 0 },
    },
    { type: 'addStage', stage: { id: fixtureId(504), name: 'End', intendedOutcome: '', order: 1 } },
  ]);
  const lanes = namesFor(lanesOnly);
  const stages = namesFor(stagesOnly);

  it.each(DIRECTIONS)('selects nothing on %s in a journey with neither', (direction) => {
    expect(moveSelection(emptyJourneySnapshot, null, direction)).toBeNull();
    expect(
      moveSelection(emptyJourneySnapshot, { kind: 'stage', stageId: fixtureId(3) }, direction),
    ).toBeNull();
  });

  it.each(DIRECTIONS)(
    'selects the first lane header on %s when there are no stages',
    (direction) => {
      expect(moveSelection(lanesOnly, null, direction)).toStrictEqual(lanes.lane('Patient'));
    },
  );

  it('moves between lane headers when there are no stages, and right goes nowhere', () => {
    expect(moveSelection(lanesOnly, lanes.lane('Patient'), 'down')).toStrictEqual(
      lanes.lane('Staff'),
    );
    expect(moveSelection(lanesOnly, lanes.lane('Staff'), 'up')).toStrictEqual(
      lanes.lane('Patient'),
    );
    expect(moveSelection(lanesOnly, lanes.lane('Patient'), 'right')).toBeNull();
    expect(moveSelection(lanesOnly, lanes.lane('Patient'), 'left')).toBeNull();
  });

  it('moves between stage headers when there are no lanes, and down goes nowhere', () => {
    expect(moveSelection(stagesOnly, null, 'up')).toStrictEqual(stages.stage('Start'));
    expect(moveSelection(stagesOnly, stages.stage('Start'), 'right')).toStrictEqual(
      stages.stage('End'),
    );
    expect(moveSelection(stagesOnly, stages.stage('End'), 'left')).toStrictEqual(
      stages.stage('Start'),
    );
    expect(moveSelection(stagesOnly, stages.stage('Start'), 'down')).toBeNull();
  });
});

// --- moveJourneySelection -----------------------------------------------------------------------

describe('moveJourneySelection', () => {
  const [first, second, third] = [fixtureId(1), fixtureId(2), fixtureId(3)];
  const journeyIds = [first, second, third];
  const row = (journeyId: Id): LayoutEntity => ({ kind: 'journey', journeyId });

  it.each(DIRECTIONS)('selects the first journey on %s when nothing is selected', (direction) => {
    expect(moveJourneySelection(journeyIds, null, direction)).toStrictEqual(row(first));
  });

  it('moves down to the next row and up to the previous one', () => {
    expect(moveJourneySelection(journeyIds, row(first), 'down')).toStrictEqual(row(second));
    expect(moveJourneySelection(journeyIds, row(second), 'down')).toStrictEqual(row(third));
    expect(moveJourneySelection(journeyIds, row(third), 'up')).toStrictEqual(row(second));
    expect(moveJourneySelection(journeyIds, row(second), 'up')).toStrictEqual(row(first));
  });

  it('stays put (null) above the first row and below the last', () => {
    expect(moveJourneySelection(journeyIds, row(first), 'up')).toBeNull();
    expect(moveJourneySelection(journeyIds, row(third), 'down')).toBeNull();
  });

  it('stays put (null) on left and right', () => {
    expect(moveJourneySelection(journeyIds, row(second), 'left')).toBeNull();
    expect(moveJourneySelection(journeyIds, row(second), 'right')).toBeNull();
  });

  it('treats a selected segment as its journey row', () => {
    const segment: LayoutEntity = { kind: 'segment', journeyId: second, stageId: fixtureId(10) };
    expect(moveJourneySelection(journeyIds, segment, 'down')).toStrictEqual(row(third));
    expect(moveJourneySelection(journeyIds, segment, 'up')).toStrictEqual(row(first));
    expect(moveJourneySelection(journeyIds, segment, 'left')).toBeNull();
  });

  it('selects the first journey when the selection is not one of the rows', () => {
    const gone = row(fixtureId(99));
    const stage: LayoutEntity = { kind: 'stage', stageId: first };
    for (const selection of [gone, stage]) {
      expect(moveJourneySelection(journeyIds, selection, 'down')).toStrictEqual(row(first));
    }
  });

  it('selects nothing when there are no journeys', () => {
    for (const direction of DIRECTIONS) {
      expect(moveJourneySelection([], null, direction)).toBeNull();
      expect(moveJourneySelection([], row(first), direction)).toBeNull();
    }
  });

  it('handles a single journey', () => {
    expect(moveJourneySelection([first], row(first), 'up')).toBeNull();
    expect(moveJourneySelection([first], row(first), 'down')).toBeNull();
  });
});
