import { describe, expect, it } from 'vitest';

import { lineDependencies } from '../suggestions/preview.js';
import {
  deepFreeze,
  fixedFreshness,
  fixtureId,
  fixturePurpose,
  IDS,
  richJourneySnapshot,
  smallJourneySnapshot,
} from '../testing/index.js';
import type { Command, Id } from '../types.js';
import { removeProposalLines } from './lines.js';

// Tests for removing lines from a proposal (DECISION-CONTRACT 2.4). The proposal is written
// against the small journey: 3 stages (Arrive, Assess, Go home), 3 lanes (Patient, Ward staff,
// Agents), 6 elements and 3 links, with no purpose. Every input is deep-frozen, so a function
// that changed one would throw.

const S = IDS.stages;
const L = IDS.lanes;
const E = IDS.elements;

const NEW_STAGE: Id = fixtureId(100);
const FIRST: Id = fixtureId(101); // an element in the new stage
const SECOND: Id = fixtureId(106); // an element in Assess, which needs nothing new

const addAction = (id: Id, stageId: Id, title: string): Command => ({
  type: 'addElement',
  element: {
    id,
    stageId,
    laneId: L.patient,
    slot: 0,
    type: 'action',
    title,
    freshness: fixedFreshness,
  },
});

/**
 * Eight lines. What each needs, directly:
 *
 *   0 adds a stage                          needs nothing
 *   1 adds FIRST in that stage              needs 0
 *   2 links FIRST to "Ready to go home?"    needs 1
 *   3 changes "Book transport"              needs nothing
 *   4 adds a page to FIRST                  needs 1
 *   5 renames FIRST                         needs 1
 *   6 adds SECOND in Assess                 needs nothing
 *   7 links SECOND to FIRST                 needs 1 and 6
 */
const COMMANDS: readonly Command[] = deepFreeze([
  {
    type: 'addStage',
    stage: { id: NEW_STAGE, name: 'Follow up', intendedOutcome: 'Checked on', order: 3 },
  },
  addAction(FIRST, NEW_STAGE, 'Phone the family'),
  {
    type: 'linkElements',
    link: { id: fixtureId(102), from: FIRST, to: E.assessFrailty, kind: 'flow' },
  },
  { type: 'updateElement', elementId: E.bookTransport, patch: { ownerRole: 'Porter' } },
  {
    type: 'addDetailPage',
    page: {
      id: fixtureId(104),
      elementId: FIRST,
      kind: 'note',
      title: 'What to say',
      body: '',
      audienceRoles: [],
      refs: [],
      freshness: fixedFreshness,
    },
  },
  { type: 'updateElement', elementId: FIRST, patch: { title: 'Phone the family the day before' } },
  addAction(SECOND, S.assess, 'Check the house'),
  {
    type: 'linkElements',
    link: { id: fixtureId(107), from: SECOND, to: FIRST, kind: 'handoff' },
  },
]);

/** Removes lines from COMMANDS on the small journey. */
function removing(...remove: number[]): { commands: Command[]; removed: number[] } {
  return removeProposalLines(smallJourneySnapshot, COMMANDS, deepFreeze(remove));
}

/** The lines of COMMANDS at these indexes, the very objects. */
function linesAt(...indexes: number[]): Command[] {
  return indexes.map((index) => COMMANDS[index] ?? expect.fail(`There is no line ${index}.`));
}

describe('removeProposalLines', () => {
  it('works from the dependencies these tests assume', () => {
    expect(lineDependencies(smallJourneySnapshot, COMMANDS)).toStrictEqual([
      [],
      [0],
      [1],
      [],
      [1],
      [1],
      [],
      [1, 6],
    ]);
  });

  it('removes a line and every line that needs it, directly or through others', () => {
    // 1 needs 0; 2, 4 and 5 need 1; 7 needs 1.
    expect(removing(0)).toStrictEqual({ commands: linesAt(3, 6), removed: [0, 1, 2, 4, 5, 7] });
  });

  it('keeps the lines that need nothing it removes, in their order', () => {
    const result = removing(6);
    expect(result.removed).toStrictEqual([6, 7]);
    expect(result.commands).toStrictEqual(linesAt(0, 1, 2, 3, 4, 5));
    // The very same command objects, not copies.
    result.commands.forEach((command, position) => {
      expect(command).toBe(COMMANDS[position]);
    });
  });

  it('removes only the line itself when nothing needs it', () => {
    expect(removing(5)).toStrictEqual({ commands: linesAt(0, 1, 2, 3, 4, 6, 7), removed: [5] });
    expect(removing(3)).toStrictEqual({ commands: linesAt(0, 1, 2, 4, 5, 6, 7), removed: [3] });
  });

  it('lists what it removed in ascending order, whatever the order asked for', () => {
    expect(removing(7, 3)).toStrictEqual({ commands: linesAt(0, 1, 2, 4, 5, 6), removed: [3, 7] });
  });

  it('removes each line once when the lines asked for need each other', () => {
    expect(removing(2, 1)).toStrictEqual({ commands: linesAt(0, 3, 6), removed: [1, 2, 4, 5, 7] });
  });

  it('can remove every line', () => {
    expect(removing(0, 3, 6)).toStrictEqual({
      commands: [],
      removed: [0, 1, 2, 3, 4, 5, 6, 7],
    });
  });

  it('removes the hard limits with the line that sets the purpose the base lacks', () => {
    const commands: readonly Command[] = deepFreeze([
      { type: 'setPurpose', purpose: fixturePurpose },
      {
        type: 'addHardLimit',
        hardLimit: { id: fixtureId(110), text: 'Medicines are checked twice.', appliesTo: [] },
      },
      { type: 'updateElement', elementId: E.leaveWard, patch: { title: 'Leave hospital' } },
    ]);
    expect(removeProposalLines(smallJourneySnapshot, commands, [0])).toStrictEqual({
      commands: [commands[2]],
      removed: [0, 1],
    });
    // On a base that has a purpose, the hard limit doesn't need the line that changes it.
    expect(removeProposalLines(richJourneySnapshot, commands, [0])).toStrictEqual({
      commands: [commands[1], commands[2]],
      removed: [0],
    });
  });

  it('never changes its inputs', () => {
    const remove = deepFreeze([1]);
    const first = removeProposalLines(smallJourneySnapshot, COMMANDS, remove);
    const second = removeProposalLines(smallJourneySnapshot, COMMANDS, remove);
    expect(second).toStrictEqual(first);
    expect(COMMANDS).toHaveLength(8);
    expect(remove).toStrictEqual([1]);
  });
});

describe('removeProposalLines rejects', () => {
  const throwsRange = (remove: number[], message: string, commands = COMMANDS): void => {
    expect(() => removeProposalLines(smallJourneySnapshot, commands, remove)).toThrow(
      new RangeError(message),
    );
    expect(() => removeProposalLines(smallJourneySnapshot, commands, remove)).toThrow(RangeError);
  };

  it('an empty list of lines', () => {
    throwsRange([], 'Say which lines to remove: the list of lines is empty.');
  });

  it('an index past the end, or below 0', () => {
    throwsRange([8], 'There is no line 8 to remove: the proposal has 8 lines, numbered 0 to 7.');
    throwsRange(
      [2, -1],
      'There is no line -1 to remove: the proposal has 8 lines, numbered 0 to 7.',
    );
  });

  it('an index that is not a whole number', () => {
    throwsRange(
      [1.5],
      'There is no line 1.5 to remove: the proposal has 8 lines, numbered 0 to 7.',
    );
    throwsRange(
      [Number.NaN],
      'There is no line NaN to remove: the proposal has 8 lines, numbered 0 to 7.',
    );
  });

  it('any index of a proposal with one line or none but 0', () => {
    throwsRange(
      [1],
      'There is no line 1 to remove: the proposal has 1 line, numbered 0.',
      linesAt(3),
    );
    throwsRange([0], 'There is no line 0 to remove: the proposal has no lines.', []);
  });

  it('an index listed twice', () => {
    throwsRange([4, 2, 4], 'Line 4 is listed twice. List each line to remove once.');
  });
});
