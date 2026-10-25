import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { apply } from '../apply/index.js';
import {
  arbIntents,
  childJourneyPoolId,
  deepFreeze,
  detailedJourneySnapshot,
  emptyJourneySnapshot,
  fixedActor,
  fixedFreshness,
  fixtureBinding,
  fixtureBusinessOutcome,
  fixtureHardLimits,
  fixtureId,
  fixtureOutcome,
  fixturePages,
  fixtureSources,
  IDS,
  metricPoolId,
  mustApply,
  RICH_IDS,
  richJourneySnapshot,
  runIntents,
  smallJourneySnapshot,
  sourcedJourneySnapshot,
  fixtureFeelings,
  fixturePictures,
  fixtureTouchpoints,
  VISUAL_IDS,
  visualJourneySnapshot,
} from '../testing/index.js';
import type { Intent } from '../testing/index.js';
import type {
  AgentBinding,
  Command,
  ElementType,
  HardLimit,
  Id,
  JourneySnapshot,
  LaneKind,
  Link,
  Outcome,
} from '../types.js';
import { describeCommand, describeCommands } from './describe.js';
import type { DescribeNames } from './describe.js';

// Tests for the summary lines (MCP-CONTRACT 3.4). Every command has at least one test with the
// exact line, and every variant of the table has one. The fixtures' names are:
//   stages  Arrive, Assess, Go home        lanes  Patient (person), Ward staff (frontstage),
//                                                 Agents (agent)
// and the small journey's six elements and three links, as `fixtures.ts` lists them.

const RUNS = 200;
const TIMEOUT_MS = 60_000;

/** A fixed id for something a test creates or points at; none of them is in any fixture. */
function newId(n: number): Id {
  return fixtureId(500 + n);
}

const ULID_IN_TEXT = /[0-7][0-9A-HJKMNP-TV-Z]{25}/u;

/** The line for one command, before which the snapshot is `base` (the small journey unless given). */
function line(
  command: Command,
  base: JourneySnapshot = smallJourneySnapshot,
  names?: DescribeNames,
): string {
  return describeCommand(base, command, names);
}

/** A snapshot after the commands, which must all succeed. */
function after(base: JourneySnapshot, ...commands: Command[]): JourneySnapshot {
  return commands.reduce((current, command) => mustApply(current, command).snapshot, base);
}

// --- Command builders --------------------------------------------------------------------------

function addStage(name: string, order: number, id: Id = newId(1)): Command {
  return { type: 'addStage', stage: { id, name, intendedOutcome: '', order } };
}

function addLane(kind: LaneKind, name: string, order: number, id: Id = newId(2)): Command {
  return { type: 'addLane', lane: { id, kind, name, order } };
}

function addElement(
  title: string,
  stageId: Id,
  laneId: Id,
  type: ElementType = 'action',
  id: Id = newId(3),
): Command {
  return {
    type: 'addElement',
    element: {
      id,
      stageId,
      laneId,
      slot: 0,
      type,
      title,
      freshness: fixedFreshness,
      ...(type === 'agentTask' ? { agent: fixtureBinding } : {}),
    },
  };
}

function addOutcome(
  level: Outcome['level'],
  stageId: Id,
  statement: string,
  id: Id = newId(4),
): Command {
  return { type: 'addOutcome', outcome: { id, stageId, level, statement, metricIds: [] } };
}

function addHardLimit(text: string, appliesTo: Id[], id: Id = newId(5)): Command {
  const hardLimit: HardLimit = { id, text, appliesTo };
  return { type: 'addHardLimit', hardLimit };
}

function link(kind: Link['kind'], from: Id, to: Id, id: Id = newId(6)): Command {
  return { type: 'linkElements', link: { id, from, to, kind } };
}

function renameStage(stageId: Id, name: string): Command {
  return { type: 'renameStage', stageId, name };
}

/** A snapshot with a stage called 'Follow up' (after the three stages) and nothing in it. */
const withFollowUp = after(smallJourneySnapshot, addStage('Follow up', 3, newId(10)));

// --- Structure ---------------------------------------------------------------------------------

describe('addStage', () => {
  it('has no position word when the journey has no stages', () => {
    expect(line(addStage('Assess', 0), emptyJourneySnapshot)).toBe("Add the stage 'Assess'");
  });

  it('says before the first stage at position 0', () => {
    expect(line(addStage('Intake', 0))).toBe("Add the stage 'Intake' before 'Arrive'");
  });

  it('says after the stage in front at a later position', () => {
    expect(line(addStage('Review', 1))).toBe("Add the stage 'Review' after 'Arrive'");
    expect(line(addStage('Review', 2))).toBe("Add the stage 'Review' after 'Assess'");
  });

  it('says after the last stage at the end', () => {
    expect(line(addStage('Follow up', 3))).toBe("Add the stage 'Follow up' after 'Go home'");
  });

  it('reads a position past the end as the end', () => {
    expect(line(addStage('Follow up', 9))).toBe("Add the stage 'Follow up' after 'Go home'");
  });
});

describe('renameStage', () => {
  it('names the stage as it is now and the new name', () => {
    expect(line(renameStage(IDS.stages.assess, 'Assess needs'))).toBe(
      "Rename the stage 'Assess' to 'Assess needs'",
    );
  });

  it('says a stage when the stage is not there', () => {
    expect(line(renameStage(newId(99), 'Assess needs'))).toBe("Rename a stage to 'Assess needs'");
  });
});

describe('moveStage', () => {
  it('counts positions from 1 out of the number of stages', () => {
    expect(line({ type: 'moveStage', stageId: IDS.stages.arrive, toIndex: 2 })).toBe(
      "Move the stage 'Arrive' to position 3 of 3",
    );
    expect(line({ type: 'moveStage', stageId: IDS.stages.goHome, toIndex: 0 })).toBe(
      "Move the stage 'Go home' to position 1 of 3",
    );
    expect(line({ type: 'moveStage', stageId: IDS.stages.assess, toIndex: 1 })).toBe(
      "Move the stage 'Assess' to position 2 of 3",
    );
  });

  it('holds a position past the end to the last one', () => {
    expect(line({ type: 'moveStage', stageId: IDS.stages.arrive, toIndex: 9 })).toBe(
      "Move the stage 'Arrive' to position 3 of 3",
    );
  });

  it('says a stage when the stage is not there', () => {
    expect(line({ type: 'moveStage', stageId: newId(99), toIndex: 1 })).toBe(
      'Move a stage to position 2 of 3',
    );
  });

  it('leaves out the position when there are no stages', () => {
    expect(line({ type: 'moveStage', stageId: newId(99), toIndex: 1 }, emptyJourneySnapshot)).toBe(
      'Move a stage',
    );
  });
});

describe('removeStage', () => {
  it('names the stage', () => {
    expect(line({ type: 'removeStage', stageId: IDS.stages.assess })).toBe(
      "Remove the stage 'Assess'",
    );
  });

  it('does not count content without cascade', () => {
    expect(line({ type: 'removeStage', stageId: IDS.stages.assess, cascade: false })).toBe(
      "Remove the stage 'Assess'",
    );
  });

  it('counts the elements and outcomes the stage holds with cascade', () => {
    expect(
      line(
        { type: 'removeStage', stageId: IDS.stages.assess, cascade: true },
        detailedJourneySnapshot,
      ),
    ).toBe("Remove the stage 'Assess' and the 3 elements and 1 outcome in it");
  });

  it('uses the singular for a count of one', () => {
    expect(
      line({ type: 'removeStage', stageId: IDS.stages.goHome, cascade: true }, richJourneySnapshot),
    ).toBe("Remove the stage 'Go home' and the 1 element and 1 outcome in it");
  });

  it('leaves out a zero part', () => {
    expect(line({ type: 'removeStage', stageId: IDS.stages.arrive, cascade: true })).toBe(
      "Remove the stage 'Arrive' and the 2 elements in it",
    );
    const outcomeOnly = after(withFollowUp, addOutcome('person', newId(10), 'Feels looked after'));
    expect(line({ type: 'removeStage', stageId: newId(10), cascade: true }, outcomeOnly)).toBe(
      "Remove the stage 'Follow up' and the 1 outcome in it",
    );
  });

  it('says nothing more for an empty stage', () => {
    expect(line({ type: 'removeStage', stageId: newId(10), cascade: true }, withFollowUp)).toBe(
      "Remove the stage 'Follow up'",
    );
  });

  it('says a stage when the stage is not there', () => {
    expect(line({ type: 'removeStage', stageId: newId(99), cascade: true })).toBe('Remove a stage');
  });
});

describe('addLane', () => {
  it('has no position word when the journey has no lanes', () => {
    expect(line(addLane('agent', 'AI agents', 0), emptyJourneySnapshot)).toBe(
      "Add the agent lane 'AI agents'",
    );
  });

  it('says before the first lane at position 0', () => {
    expect(line(addLane('support', 'Pharmacy', 0))).toBe(
      "Add the support lane 'Pharmacy' before 'Patient'",
    );
  });

  it('says after the lane in front at a later position, or at the end', () => {
    expect(line(addLane('data', 'Records', 2))).toBe(
      "Add the data lane 'Records' after 'Ward staff'",
    );
    expect(line(addLane('backstage', 'Wards', 3))).toBe(
      "Add the backstage lane 'Wards' after 'Agents'",
    );
    expect(line(addLane('backstage', 'Wards', 9))).toBe(
      "Add the backstage lane 'Wards' after 'Agents'",
    );
  });

  it.each<[LaneKind, string]>([
    ['person', "Add the person lane 'L'"],
    ['frontstage', "Add the frontstage lane 'L'"],
    ['backstage', "Add the backstage lane 'L'"],
    ['support', "Add the support lane 'L'"],
    ['data', "Add the data lane 'L'"],
    ['agent', "Add the agent lane 'L'"],
  ])('uses the word %s for that kind', (kind, expected) => {
    expect(line(addLane(kind, 'L', 0), emptyJourneySnapshot)).toBe(expected);
  });
});

describe('moveLane', () => {
  it('counts positions from 1 out of the number of lanes', () => {
    expect(line({ type: 'moveLane', laneId: IDS.lanes.agent, toIndex: 0 })).toBe(
      "Move the lane 'Agents' to position 1 of 3",
    );
    expect(line({ type: 'moveLane', laneId: IDS.lanes.patient, toIndex: 2 })).toBe(
      "Move the lane 'Patient' to position 3 of 3",
    );
  });

  it('says a lane when the lane is not there', () => {
    expect(line({ type: 'moveLane', laneId: newId(99), toIndex: 1 })).toBe(
      'Move a lane to position 2 of 3',
    );
  });
});

describe('removeLane', () => {
  it('names the lane, and counts nothing without cascade', () => {
    expect(line({ type: 'removeLane', laneId: IDS.lanes.ward })).toBe(
      "Remove the lane 'Ward staff'",
    );
  });

  it('counts the elements the lane holds with cascade', () => {
    expect(line({ type: 'removeLane', laneId: IDS.lanes.ward, cascade: true })).toBe(
      "Remove the lane 'Ward staff' and the 3 elements in it",
    );
    expect(line({ type: 'removeLane', laneId: IDS.lanes.agent, cascade: true })).toBe(
      "Remove the lane 'Agents' and the 1 element in it",
    );
  });

  it('says nothing more for an empty lane', () => {
    const withLane = after(smallJourneySnapshot, addLane('data', 'Records', 3, newId(11)));
    expect(line({ type: 'removeLane', laneId: newId(11), cascade: true }, withLane)).toBe(
      "Remove the lane 'Records'",
    );
  });

  it('says a lane when the lane is not there', () => {
    expect(line({ type: 'removeLane', laneId: newId(99), cascade: true })).toBe('Remove a lane');
  });
});

// --- Elements ----------------------------------------------------------------------------------

describe('addElement', () => {
  it('names an action by its title alone', () => {
    expect(line(addElement('Call the family', IDS.stages.goHome, IDS.lanes.ward))).toBe(
      "Add 'Call the family' in Ward staff, Go home",
    );
  });

  it.each<[ElementType, Id, string]>([
    ['decision', IDS.lanes.ward, "Add the decision 'T' in Ward staff, Go home"],
    ['touchpoint', IDS.lanes.patient, "Add the touchpoint 'T' in Patient, Go home"],
    ['handoff', IDS.lanes.ward, "Add the handoff 'T' in Ward staff, Go home"],
    ['system', IDS.lanes.ward, "Add the system 'T' in Ward staff, Go home"],
    ['agentTask', IDS.lanes.agent, "Add the agent task 'T' in Agents, Go home"],
  ])('names a %s by its type', (type, laneId, expected) => {
    expect(line(addElement('T', IDS.stages.goHome, laneId, type))).toBe(expected);
  });

  it('says a lane or a stage when it is not there', () => {
    expect(line(addElement('T', newId(98), IDS.lanes.ward))).toBe("Add 'T' in Ward staff, a stage");
    expect(line(addElement('T', IDS.stages.goHome, newId(99)))).toBe("Add 'T' in a lane, Go home");
    expect(line(addElement('T', newId(98), newId(99)))).toBe("Add 'T' in a lane, a stage");
  });
});

describe('updateElement', () => {
  const target = IDS.elements.admissionCheck;
  const change = (patch: Extract<Command, { type: 'updateElement' }>['patch']): string =>
    line({ type: 'updateElement', elementId: target, patch });

  it('says what a rename does', () => {
    expect(change({ title: 'Intake check' })).toBe(
      "Change 'Admission check': rename it 'Intake check'",
    );
  });

  it.each<[ElementType, string]>([
    ['action', 'make it an action'],
    ['touchpoint', 'make it a touchpoint'],
    ['handoff', 'make it a handoff'],
    ['decision', 'make it a decision'],
    ['system', 'make it a system'],
    ['agentTask', 'make it an agent task'],
  ])('says what a change to %s does', (type, words) => {
    expect(change({ type })).toBe(`Change 'Admission check': ${words}`);
  });

  it('says whether the description is set or removed, quoting the new text', () => {
    expect(change({ description: 'Check medicines.' })).toBe(
      "Change 'Admission check': set the description to 'Check medicines.'",
    );
    expect(change({ description: '  ' })).toBe(
      "Change 'Admission check': set an empty description",
    );
    expect(change({ description: null })).toBe("Change 'Admission check': remove the description");
  });

  it('says whether the owner role is set or removed', () => {
    expect(change({ ownerRole: 'Ward nurse' })).toBe(
      "Change 'Admission check': set the owner role to 'Ward nurse'",
    );
    expect(change({ ownerRole: null })).toBe("Change 'Admission check': remove the owner role");
  });

  it('joins several changes with a semicolon, in the contract order', () => {
    expect(
      change({ ownerRole: 'Ward nurse', description: null, type: 'decision', title: 'Intake' }),
    ).toBe(
      "Change 'Admission check': rename it 'Intake'; make it a decision; " +
        "remove the description; set the owner role to 'Ward nurse'",
    );
  });

  it('ignores keys that hold undefined', () => {
    expect(change({ title: 'Intake', description: undefined, ownerRole: undefined })).toBe(
      "Change 'Admission check': rename it 'Intake'",
    );
  });

  it('names the element as it is now, not by the new title', () => {
    expect(change({ title: 'Intake' })).toContain("'Admission check'");
  });

  it('says an element when the element is not there', () => {
    expect(line({ type: 'updateElement', elementId: newId(99), patch: { ownerRole: null } })).toBe(
      'Change an element: remove the owner role',
    );
  });

  it('gives a line even for an empty patch, which would fail', () => {
    expect(change({})).toBe("Change 'Admission check'");
  });
});

describe('moveElement', () => {
  it('names the lane and stage it goes to', () => {
    expect(
      line({
        type: 'moveElement',
        elementId: IDS.elements.assessFrailty,
        stageId: IDS.stages.goHome,
        laneId: IDS.lanes.patient,
        slot: 0,
      }),
    ).toBe("Move 'Ready to go home?' to Patient, Go home");
  });

  it('names the destination when only the lane or only the stage changes', () => {
    expect(
      line({
        type: 'moveElement',
        elementId: IDS.elements.assessFrailty,
        stageId: IDS.stages.assess,
        laneId: IDS.lanes.patient,
        slot: 0,
      }),
    ).toBe("Move 'Ready to go home?' to Patient, Assess");
    expect(
      line({
        type: 'moveElement',
        elementId: IDS.elements.assessFrailty,
        stageId: IDS.stages.goHome,
        laneId: IDS.lanes.ward,
        slot: 0,
      }),
    ).toBe("Move 'Ready to go home?' to Ward staff, Go home");
  });

  it('counts the position from 1 within its own cell', () => {
    const inCell = (slot: number): string =>
      line({
        type: 'moveElement',
        elementId: IDS.elements.bookTransport,
        stageId: IDS.stages.assess,
        laneId: IDS.lanes.ward,
        slot,
      });
    expect(inCell(0)).toBe("Move 'Book transport' to position 1 in its cell");
    expect(inCell(1)).toBe("Move 'Book transport' to position 2 in its cell");
    // The cell holds two elements, so the last position is 2.
    expect(inCell(9)).toBe("Move 'Book transport' to position 2 in its cell");
  });

  it('says an element when the element is not there', () => {
    expect(
      line({
        type: 'moveElement',
        elementId: newId(99),
        stageId: IDS.stages.goHome,
        laneId: IDS.lanes.patient,
        slot: 0,
      }),
    ).toBe('Move an element to Patient, Go home');
  });
});

describe('removeElement', () => {
  it('names the cell the element is in', () => {
    expect(line({ type: 'removeElement', elementId: IDS.elements.arriveOnWard })).toBe(
      "Remove 'Arrive on the ward' from Patient, Arrive",
    );
  });

  it('counts the links that touch the element', () => {
    expect(line({ type: 'removeElement', elementId: IDS.elements.assessFrailty })).toBe(
      "Remove 'Ready to go home?' from Ward staff, Assess and its 2 links",
    );
    expect(line({ type: 'removeElement', elementId: IDS.elements.admissionCheck })).toBe(
      "Remove 'Admission check' from Ward staff, Arrive and its 1 link",
    );
  });

  it('says an element when the element is not there', () => {
    expect(line({ type: 'removeElement', elementId: newId(99) })).toBe('Remove an element');
  });
});

describe('linkElements', () => {
  const from = IDS.elements.admissionCheck;
  const to = IDS.elements.bookTransport;

  it('says link for a flow', () => {
    expect(line(link('flow', from, to))).toBe("Link 'Admission check' to 'Book transport'");
  });

  it('says a handoff', () => {
    expect(line(link('handoff', from, to))).toBe(
      "Add a handoff from 'Admission check' to 'Book transport'",
    );
  });

  it('says an escalation', () => {
    expect(line(link('escalation', from, to))).toBe(
      "Add an escalation from 'Admission check' to 'Book transport'",
    );
  });

  it('says an element for an end that is not there', () => {
    expect(line(link('flow', newId(98), to))).toBe("Link an element to 'Book transport'");
    expect(line(link('handoff', from, newId(99)))).toBe(
      "Add a handoff from 'Admission check' to an element",
    );
    expect(line(link('escalation', newId(98), newId(99)))).toBe(
      'Add an escalation from an element to an element',
    );
  });
});

describe('unlinkElements', () => {
  it('names the two elements the link joins', () => {
    expect(line({ type: 'unlinkElements', linkId: IDS.links.checkToAssess })).toBe(
      "Remove the link from 'Admission check' to 'Ready to go home?'",
    );
  });

  it('says a link when the link is not there', () => {
    expect(line({ type: 'unlinkElements', linkId: newId(99) })).toBe('Remove a link');
  });
});

// --- Meaning and purpose -----------------------------------------------------------------------

describe('setIntendedOutcome', () => {
  it('sets the text', () => {
    expect(
      line({
        type: 'setIntendedOutcome',
        stageId: IDS.stages.assess,
        intendedOutcome: 'Needs written down',
      }),
    ).toBe("Set the intended outcome of 'Assess' to 'Needs written down'");
  });

  it('clears an empty intended outcome', () => {
    expect(
      line({ type: 'setIntendedOutcome', stageId: IDS.stages.assess, intendedOutcome: '' }),
    ).toBe("Clear the intended outcome of 'Assess'");
    expect(
      line({ type: 'setIntendedOutcome', stageId: IDS.stages.assess, intendedOutcome: '  ' }),
    ).toBe("Clear the intended outcome of 'Assess'");
  });

  it('says a stage when the stage is not there', () => {
    expect(line({ type: 'setIntendedOutcome', stageId: newId(99), intendedOutcome: 'Calm' })).toBe(
      "Set the intended outcome of a stage to 'Calm'",
    );
    expect(line({ type: 'setIntendedOutcome', stageId: newId(99), intendedOutcome: '' })).toBe(
      'Clear the intended outcome of a stage',
    );
  });
});

describe('addOutcome', () => {
  it.each<[Outcome['level'], string]>([
    ['person', "Add a person outcome to 'Assess': 'Knows the plan'"],
    ['business', "Add a business outcome to 'Assess': 'Knows the plan'"],
    ['operations', "Add an operations outcome to 'Assess': 'Knows the plan'"],
  ])('says the %s level', (level, expected) => {
    expect(line(addOutcome(level, IDS.stages.assess, 'Knows the plan'))).toBe(expected);
  });

  it('says a stage when the stage is not there', () => {
    expect(line(addOutcome('person', newId(99), 'Knows the plan'))).toBe(
      "Add a person outcome to a stage: 'Knows the plan'",
    );
  });
});

describe('removeOutcome', () => {
  it('names the outcome by its statement and its stage', () => {
    expect(
      line({ type: 'removeOutcome', outcomeId: fixtureOutcome.id }, detailedJourneySnapshot),
    ).toBe("Remove the outcome 'The person and their family know the plan.' from 'Assess'");
  });

  it('says an outcome when the outcome is not there', () => {
    expect(line({ type: 'removeOutcome', outcomeId: newId(99) })).toBe('Remove an outcome');
  });
});

describe('attachMetric and detachMetric', () => {
  const names: DescribeNames = {
    metrics: {
      [RICH_IDS.metrics.delays]: 'Discharge delays',
      [RICH_IDS.metrics.readmissions]: 'Readmissions',
    },
  };

  it('measures an outcome with the named metric', () => {
    expect(
      line(
        { type: 'attachMetric', outcomeId: fixtureOutcome.id, metricId: RICH_IDS.metrics.delays },
        richJourneySnapshot,
        names,
      ),
    ).toBe("Measure 'The person and their family know the plan.' with 'Discharge delays'");
  });

  it('keeps an index out of the line', () => {
    expect(
      line(
        {
          type: 'attachMetric',
          outcomeId: fixtureBusinessOutcome.id,
          metricId: RICH_IDS.metrics.delays,
          index: 0,
        },
        richJourneySnapshot,
        names,
      ),
    ).toBe("Measure 'Fewer readmissions within 30 days.' with 'Discharge delays'");
  });

  it('stops measuring with the named metric', () => {
    expect(
      line(
        {
          type: 'detachMetric',
          outcomeId: fixtureBusinessOutcome.id,
          metricId: RICH_IDS.metrics.readmissions,
        },
        richJourneySnapshot,
        names,
      ),
    ).toBe("Stop measuring 'Fewer readmissions within 30 days.' with 'Readmissions'");
  });

  it('says a metric when its name is not given', () => {
    const attach: Command = {
      type: 'attachMetric',
      outcomeId: fixtureOutcome.id,
      metricId: RICH_IDS.metrics.delays,
    };
    const expected = "Measure 'The person and their family know the plan.' with a metric";
    expect(line(attach, richJourneySnapshot)).toBe(expected);
    expect(line(attach, richJourneySnapshot, {})).toBe(expected);
    expect(line(attach, richJourneySnapshot, { metrics: {} })).toBe(expected);
    expect(line(attach, richJourneySnapshot, { metrics: { [newId(99)]: 'Other' } })).toBe(expected);
    expect(
      line(
        { type: 'detachMetric', outcomeId: fixtureOutcome.id, metricId: RICH_IDS.metrics.delays },
        richJourneySnapshot,
      ),
    ).toBe("Stop measuring 'The person and their family know the plan.' with a metric");
  });

  it('says an outcome when the outcome is not there', () => {
    expect(
      line(
        { type: 'attachMetric', outcomeId: newId(99), metricId: RICH_IDS.metrics.delays },
        richJourneySnapshot,
        names,
      ),
    ).toBe("Measure an outcome with 'Discharge delays'");
    expect(
      line(
        { type: 'detachMetric', outcomeId: newId(99), metricId: newId(98) },
        richJourneySnapshot,
      ),
    ).toBe('Stop measuring an outcome with a metric');
  });

  it('does not read inherited keys as names or records', () => {
    expect(
      line(
        { type: 'detachMetric', outcomeId: 'toString', metricId: 'constructor' },
        richJourneySnapshot,
        { metrics: {} },
      ),
    ).toBe('Stop measuring an outcome with a metric');
  });
});

describe('verifyElement', () => {
  it('names the element', () => {
    expect(
      line({
        type: 'verifyElement',
        elementId: IDS.elements.admissionCheck,
        freshness: fixedFreshness,
      }),
    ).toBe("Mark 'Admission check' as verified");
  });

  it('says an element when the element is not there', () => {
    expect(line({ type: 'verifyElement', elementId: newId(99), freshness: fixedFreshness })).toBe(
      'Mark an element as verified',
    );
  });
});

describe('bindAgent', () => {
  it.each<AgentBinding['authority']>(['assistive', 'collaborative', 'delegated', 'autonomous'])(
    'gives the %s authority in brackets',
    (authority) => {
      expect(
        line({
          type: 'bindAgent',
          elementId: IDS.elements.bookTransport,
          binding: { ...fixtureBinding, agentName: 'Transport booker', authority },
        }),
      ).toBe(`Bind the agent 'Transport booker' (${authority}) to 'Book transport'`);
    },
  );

  it('says an element when the element is not there', () => {
    expect(line({ type: 'bindAgent', elementId: newId(99), binding: fixtureBinding })).toBe(
      "Bind the agent 'Discharge letter drafter' (assistive) to an element",
    );
  });
});

describe('unbindAgent', () => {
  it('names the agent bound to the element now', () => {
    expect(
      line({ type: 'unbindAgent', elementId: IDS.elements.bookTransport }, richJourneySnapshot),
    ).toBe("Unbind the agent 'Transport booker' from 'Book transport'");
    expect(line({ type: 'unbindAgent', elementId: IDS.elements.draftLetter })).toBe(
      "Unbind the agent 'Discharge letter drafter' from 'Draft the discharge letter'",
    );
  });

  it('leaves out the agent name when the element has no agent', () => {
    expect(line({ type: 'unbindAgent', elementId: IDS.elements.admissionCheck })).toBe(
      "Unbind the agent from 'Admission check'",
    );
  });

  it('says an element when the element is not there', () => {
    expect(line({ type: 'unbindAgent', elementId: newId(99) })).toBe(
      'Unbind the agent from an element',
    );
  });
});

describe('setPurpose', () => {
  const purpose = { id: RICH_IDS.purpose, identity: 'I', intent: 'N', operations: 'O' };

  it('sets the purpose when there is none', () => {
    expect(line({ type: 'setPurpose', purpose })).toBe("Set the journey's purpose");
  });

  it('changes the purpose when there is one', () => {
    expect(line({ type: 'setPurpose', purpose }, richJourneySnapshot)).toBe(
      "Change the journey's purpose",
    );
  });
});

describe('clearPurpose', () => {
  const clear: Command = { type: 'clearPurpose' };
  const withPurpose = after(smallJourneySnapshot, {
    type: 'setPurpose',
    purpose: { id: RICH_IDS.purpose, identity: 'I', intent: 'N', operations: 'O' },
  });

  it('counts the hard limits', () => {
    expect(line(clear, richJourneySnapshot)).toBe(
      "Clear the journey's purpose and its 2 hard limits",
    );
    const three = after(richJourneySnapshot, addHardLimit('A third limit', []));
    expect(line(clear, three)).toBe("Clear the journey's purpose and its 3 hard limits");
  });

  it('uses the singular for one hard limit', () => {
    const one = after(richJourneySnapshot, {
      type: 'removeHardLimit',
      hardLimitId: RICH_IDS.hardLimits.carer,
    });
    expect(line(clear, one)).toBe("Clear the journey's purpose and its 1 hard limit");
  });

  it('says nothing about hard limits when there are none', () => {
    expect(line(clear, withPurpose)).toBe("Clear the journey's purpose");
  });

  it('still gives a line when there is no purpose', () => {
    expect(line(clear)).toBe("Clear the journey's purpose");
  });
});

describe('addHardLimit', () => {
  const text = 'Nobody goes home alone';
  const hardLimit = (appliesTo: Id[]): string =>
    line(addHardLimit(text, appliesTo), richJourneySnapshot);

  it('names nothing for a hard limit that applies to nothing', () => {
    expect(hardLimit([])).toBe("Add the hard limit 'Nobody goes home alone'");
  });

  it('names nothing when none of what it applies to can be found', () => {
    expect(hardLimit([newId(98), newId(99)])).toBe("Add the hard limit 'Nobody goes home alone'");
  });

  it('names one target', () => {
    expect(hardLimit([IDS.stages.goHome])).toBe(
      "Add the hard limit 'Nobody goes home alone' for 'Go home'",
    );
    expect(hardLimit([IDS.elements.leaveWard])).toBe(
      "Add the hard limit 'Nobody goes home alone' for 'Leave the ward'",
    );
  });

  it('joins two targets with and', () => {
    expect(hardLimit([IDS.elements.leaveWard, IDS.stages.goHome])).toBe(
      "Add the hard limit 'Nobody goes home alone' for 'Leave the ward' and 'Go home'",
    );
  });

  it('joins three targets with commas and and', () => {
    expect(hardLimit([IDS.elements.leaveWard, IDS.stages.goHome, IDS.elements.bookTransport])).toBe(
      "Add the hard limit 'Nobody goes home alone' for 'Leave the ward', 'Go home' and 'Book transport'",
    );
  });

  it('skips what it cannot find and names the rest', () => {
    expect(hardLimit([newId(98), IDS.elements.leaveWard, newId(99), IDS.stages.assess])).toBe(
      "Add the hard limit 'Nobody goes home alone' for 'Leave the ward' and 'Assess'",
    );
  });

  it('keeps an index out of the line', () => {
    expect(
      line(
        {
          type: 'addHardLimit',
          hardLimit: { id: newId(5), text, appliesTo: [IDS.stages.goHome] },
          index: 0,
        },
        richJourneySnapshot,
      ),
    ).toBe("Add the hard limit 'Nobody goes home alone' for 'Go home'");
  });
});

describe('removeHardLimit', () => {
  it('names the hard limit by its text', () => {
    expect(
      line(
        { type: 'removeHardLimit', hardLimitId: RICH_IDS.hardLimits.signOff },
        richJourneySnapshot,
      ),
    ).toBe("Remove the hard limit 'The agent drafts the letter; a clinician signs it.'");
  });

  it('cuts a long text', () => {
    expect(
      line(
        { type: 'removeHardLimit', hardLimitId: RICH_IDS.hardLimits.carer },
        richJourneySnapshot,
      ),
    ).toBe("Remove the hard limit 'Nobody leaves without a named carer or a confirmed alternat…'");
    expect(fixtureHardLimits.carer.text.length).toBeGreaterThan(60);
  });

  it('says a hard limit when it is not there, or there is no purpose', () => {
    expect(line({ type: 'removeHardLimit', hardLimitId: newId(99) }, richJourneySnapshot)).toBe(
      'Remove a hard limit',
    );
    expect(line({ type: 'removeHardLimit', hardLimitId: RICH_IDS.hardLimits.carer })).toBe(
      'Remove a hard limit',
    );
  });
});

// --- Detail ------------------------------------------------------------------------------------

describe('addDetailPage', () => {
  const addPage = (kind: 'technical' | 'manual' | 'note', elementId: Id): Command => ({
    type: 'addDetailPage',
    page: {
      id: newId(7),
      elementId,
      kind,
      title: 'Pharmacy rota',
      body: '',
      audienceRoles: [],
      refs: [],
      freshness: fixedFreshness,
    },
  });

  it.each<['technical' | 'manual' | 'note', string]>([
    ['technical', "Add the technical page 'Pharmacy rota' to 'Admission check'"],
    ['manual', "Add the manual page 'Pharmacy rota' to 'Admission check'"],
    ['note', "Add the note page 'Pharmacy rota' to 'Admission check'"],
  ])('says the %s kind of page', (kind, expected) => {
    expect(line(addPage(kind, IDS.elements.admissionCheck))).toBe(expected);
  });

  it('says an element when the element is not there', () => {
    expect(line(addPage('manual', newId(99)))).toBe(
      "Add the manual page 'Pharmacy rota' to an element",
    );
  });
});

describe('updateDetailPage', () => {
  it('names the page by its title now', () => {
    expect(
      line(
        { type: 'updateDetailPage', pageId: fixturePages.howToAssess.id, patch: { title: 'New' } },
        detailedJourneySnapshot,
      ),
    ).toBe("Change the page 'How to assess frailty'");
  });

  it('says a page when the page is not there', () => {
    expect(
      line(
        { type: 'updateDetailPage', pageId: newId(99), patch: { body: 'x' } },
        detailedJourneySnapshot,
      ),
    ).toBe('Change a page');
  });
});

describe('removeDetailPage', () => {
  it('names the page and its element', () => {
    expect(
      line(
        { type: 'removeDetailPage', pageId: fixturePages.frailtyData.id },
        detailedJourneySnapshot,
      ),
    ).toBe("Remove the page 'Where the score is stored' from 'Ready to go home?'");
  });

  it('says a page when the page is not there', () => {
    expect(line({ type: 'removeDetailPage', pageId: newId(99) }, detailedJourneySnapshot)).toBe(
      'Remove a page',
    );
  });
});

describe('attachChildJourney', () => {
  const attach = (elementId: Id): Command => ({
    type: 'attachChildJourney',
    elementId,
    childJourneyId: RICH_IDS.childJourney,
  });

  it('names the journey from the names it is given', () => {
    expect(
      line(attach(IDS.elements.admissionCheck), smallJourneySnapshot, {
        journeys: { [RICH_IDS.childJourney]: 'Hospital pharmacy' },
      }),
    ).toBe("Blueprint 'Admission check' with the journey 'Hospital pharmacy'");
  });

  it('says another journey when its name is not given', () => {
    expect(line(attach(IDS.elements.admissionCheck))).toBe(
      "Blueprint 'Admission check' with another journey",
    );
    expect(
      line(attach(IDS.elements.admissionCheck), smallJourneySnapshot, {
        journeys: { [newId(99)]: 'Elsewhere' },
      }),
    ).toBe("Blueprint 'Admission check' with another journey");
  });

  it('says an element when the element is not there', () => {
    expect(line(attach(newId(99)))).toBe('Blueprint an element with another journey');
  });
});

describe('detachChildJourney', () => {
  it('names the element', () => {
    expect(
      line(
        { type: 'detachChildJourney', elementId: IDS.elements.admissionCheck },
        richJourneySnapshot,
      ),
    ).toBe("Detach the child journey from 'Admission check'");
  });

  it('says an element when the element is not there', () => {
    expect(line({ type: 'detachChildJourney', elementId: newId(99) })).toBe(
      'Detach the child journey from an element',
    );
  });
});

// --- Sources (D38, CONTEXT-CONTRACT 2.2) --------------------------------------------------------

describe('sources', () => {
  const SRC = sourcedJourneySnapshot;
  const { dischargePolicy, sharingAgreement, medicinesSop } = fixtureSources;
  const checked = { verifiedAt: '2026-11-01T09:30:00.000Z', verifiedBy: fixedActor };
  const update = (
    sourceId: Id,
    patch: Extract<Command, { type: 'updateSource' }>['patch'],
  ): Command => ({ type: 'updateSource', sourceId, patch });

  describe('addSource', () => {
    it('names the source and the step it goes on', () => {
      const source = { id: newId(70), label: 'Discharge policy', freshness: fixedFreshness };
      expect(line({ type: 'addSource', elementId: IDS.elements.leaveWard, source })).toBe(
        "Add the source 'Discharge policy' to 'Leave the ward'",
      );
      expect(line({ type: 'addSource', elementId: IDS.elements.leaveWard, source, index: 0 })).toBe(
        "Add the source 'Discharge policy' to 'Leave the ward'",
      );
    });

    it('says an element when the step is not there', () => {
      const source = { id: newId(70), label: 'Policy', freshness: fixedFreshness };
      expect(line({ type: 'addSource', elementId: newId(99), source })).toBe(
        "Add the source 'Policy' to an element",
      );
    });
  });

  describe('updateSource', () => {
    it('names the source as it is now and its step', () => {
      expect(line(update(dischargePolicy.id, { label: 'Discharge policy v4' }), SRC)).toBe(
        "Change the source 'Discharge policy' on 'Ready to go home?'",
      );
      expect(line(update(medicinesSop.id, { url: null, system: 'Q-Pulse' }), SRC)).toBe(
        "Change the source 'Medicines reconciliation procedure' on 'Admission check'",
      );
    });

    it('says the source is checked when only its freshness changes', () => {
      expect(line(update(sharingAgreement.id, { freshness: checked }), SRC)).toBe(
        "Mark the source 'Information-sharing agreement' on 'Leave the ward' as checked",
      );
      // Other keys that keep the values the source has still only check it.
      const { label, url } = sharingAgreement;
      expect(
        line(
          update(sharingAgreement.id, {
            label,
            url: url ?? null,
            system: null,
            freshness: checked,
          }),
          SRC,
        ),
      ).toBe("Mark the source 'Information-sharing agreement' on 'Leave the ward' as checked");
    });

    it('says change when a new freshness comes with another change', () => {
      expect(
        line(update(sharingAgreement.id, { label: 'Agreement v4', freshness: checked }), SRC),
      ).toBe("Change the source 'Information-sharing agreement' on 'Leave the ward'");
      expect(line(update(sharingAgreement.id, { url: null, freshness: checked }), SRC)).toBe(
        "Change the source 'Information-sharing agreement' on 'Leave the ward'",
      );
    });

    it('says a source when the source is not there', () => {
      expect(line(update(newId(99), { label: 'x' }), SRC)).toBe('Change a source');
      expect(line(update(newId(99), { freshness: checked }), SRC)).toBe('Mark a source as checked');
      expect(line(update(newId(99), { label: 'x', freshness: checked }), SRC)).toBe(
        'Change a source',
      );
    });
  });

  describe('removeSource', () => {
    it('names the source and the step it comes off', () => {
      expect(line({ type: 'removeSource', sourceId: dischargePolicy.id }, SRC)).toBe(
        "Remove the source 'Discharge policy' from 'Ready to go home?'",
      );
    });

    it('says a source when the source is not there', () => {
      expect(line({ type: 'removeSource', sourceId: newId(99) }, SRC)).toBe('Remove a source');
    });
  });

  it('cuts a long label like any other text', () => {
    const long = 'c'.repeat(70);
    const source = { id: newId(70), label: long, freshness: fixedFreshness };
    expect(line({ type: 'addSource', elementId: IDS.elements.leaveWard, source })).toBe(
      `Add the source '${'c'.repeat(59)}…' to 'Leave the ward'`,
    );
  });

  it('names each source as it is just before its command', () => {
    const source = { id: newId(70), label: 'Ward policy', freshness: fixedFreshness };
    expect(
      describeCommands(smallJourneySnapshot, [
        { type: 'addSource', elementId: IDS.elements.leaveWard, source },
        update(newId(70), { label: 'Ward policy v2' }),
        update(newId(70), { freshness: checked }),
        { type: 'removeElement', elementId: IDS.elements.leaveWard },
        { type: 'removeSource', sourceId: newId(70) },
      ]),
    ).toStrictEqual([
      "Add the source 'Ward policy' to 'Leave the ward'",
      "Change the source 'Ward policy' on 'Leave the ward'",
      "Mark the source 'Ward policy v2' on 'Leave the ward' as checked",
      "Remove 'Leave the ward' from Patient, Go home and its 1 link",
      'Remove a source',
    ]);
  });
});

// --- Text --------------------------------------------------------------------------------------

// --- M8: pictures, feelings, status, touchpoints and the cast (VISUAL-CONTRACT 2.2) -------------

describe('the M8 fields of updateElement', () => {
  const S = smallJourneySnapshot;
  const V = visualJourneySnapshot;
  const T = VISUAL_IDS.touchpoints;
  const change = (patch: Extract<Command, { type: 'updateElement' }>['patch']): Command => ({
    type: 'updateElement',
    elementId: IDS.elements.leaveWard,
    patch,
  });

  it('draws a scene, adds an image, or removes the picture', () => {
    expect(line(change({ picture: fixturePictures.arrival }), V)).toBe(
      "Draw a picture for 'Leave the ward': Grace sits on her bed while a nurse greets her.",
    );
    expect(line(change({ picture: fixturePictures.leaving }), V)).toBe(
      "Add an image to 'Leave the ward': A car waits outside the ward entrance.",
    );
    expect(line(change({ picture: null }), V)).toBe("Remove the picture from 'Leave the ward'");
  });

  it('cuts a long description and keeps it on one line, as other text is cut', () => {
    const long = { ...fixturePictures.leaving, description: `${'Ward '.repeat(20)}\nentrance` };
    expect(line(change({ picture: long }), V)).toBe(
      `Add an image to 'Leave the ward': ${'Ward '.repeat(11)}Ward…`,
    );
  });

  it('records a feeling with its word in quotes and its score signed, or removes it', () => {
    expect(line(change({ feeling: fixtureFeelings.anxious }), V)).toBe(
      "Record that the person feels 'Anxious' (-2) at 'Leave the ward'",
    );
    const scores: [-2 | -1 | 0 | 1 | 2, string][] = [
      [-2, '-2'],
      [-1, '-1'],
      [0, '0'],
      [1, '+1'],
      [2, '+2'],
    ];
    for (const [score, text] of scores) {
      expect(line(change({ feeling: { score, word: 'Calm', basis: 'tested' } }), V)).toBe(
        `Record that the person feels 'Calm' (${text}) at 'Leave the ward'`,
      );
    }
    expect(line(change({ feeling: null }), V)).toBe("Remove the feeling from 'Leave the ward'");
  });

  it('marks each status in plain words, with the date when planned', () => {
    const words: [Parameters<typeof change>[0]['status'], string][] = [
      ['proposed', 'proposed'],
      ['built', 'built'],
      ['live', 'live'],
      [null, 'live'],
      ['atRisk', 'at risk'],
      ['retired', 'retired'],
      ['planned', 'planned'],
    ];
    for (const [status, word] of words) {
      expect(line(change({ status }), V)).toBe(`Mark 'Leave the ward' as ${word}`);
    }
    expect(line(change({ status: 'planned', plannedFor: 'Q1 2027' }), S)).toBe(
      "Mark 'Leave the ward' as planned for Q1 2027",
    );
    // A date with another status would be refused, and the line says only the status.
    expect(line(change({ status: 'built', plannedFor: null }), V)).toBe(
      "Mark 'Leave the ward' as built",
    );
  });

  it('says a new date on its own as planned for it, and its removal plainly', () => {
    expect(line(change({ plannedFor: 'Q2 2027' }), V)).toBe(
      "Mark 'Leave the ward' as planned for Q2 2027",
    );
    expect(line(change({ plannedFor: null }), V)).toBe(
      "Remove the planned date from 'Leave the ward'",
    );
  });

  it('places touchpoints by name, in order, or removes them all', () => {
    expect(line(change({ touchpointIds: [T.home, T.wardPhone] }), V)).toBe(
      "Place 'Home', 'Ward phone' on 'Leave the ward'",
    );
    expect(line(change({ touchpointIds: [T.record] }), V)).toBe(
      "Place 'Shared care record' on 'Leave the ward'",
    );
    expect(line(change({ touchpointIds: [T.home, newId(99)] }), V)).toBe(
      "Place 'Home', a touchpoint on 'Leave the ward'",
    );
    expect(line(change({ touchpointIds: null }), V)).toBe(
      "Remove the touchpoints from 'Leave the ward'",
    );
  });

  it('gives one part per field in one line, the older fields first', () => {
    expect(
      line(
        change({
          title: 'Go home',
          picture: null,
          feeling: fixtureFeelings.welcomed,
          status: 'live',
          touchpointIds: [T.home],
        }),
        V,
      ),
    ).toBe(
      "Change 'Leave the ward': rename it 'Go home'; remove the picture from 'Leave the ward'; " +
        "record that the person feels 'Welcomed' (+1) at 'Leave the ward'; mark 'Leave the ward' " +
        "as live; place 'Home' on 'Leave the ward'",
    );
    expect(line(change({ feeling: null, status: 'atRisk' }), V)).toBe(
      "Remove the feeling from 'Leave the ward'; mark 'Leave the ward' as at risk",
    );
  });

  it('says an element when the element is not there', () => {
    expect(
      line({ type: 'updateElement', elementId: newId(99), patch: { status: 'built' } }, V),
    ).toBe('Mark an element as built');
  });
});

describe('the touchpoint and cast commands', () => {
  const S = smallJourneySnapshot;
  const V = visualJourneySnapshot;
  const T = VISUAL_IDS.touchpoints;
  const CAST = VISUAL_IDS.cast;

  it('adds, changes and removes a touchpoint by name, with its kind when added', () => {
    expect(
      line(
        { type: 'addTouchpoint', touchpoint: { id: newId(1), name: 'GP line', kind: 'channel' } },
        V,
      ),
    ).toBe("Add the touchpoint 'GP line' (channel)");
    expect(
      line(
        { type: 'updateTouchpoint', touchpointId: T.wardPhone, patch: { name: 'Ward line' } },
        V,
      ),
    ).toBe("Change the touchpoint 'Ward phone'");
    expect(line({ type: 'removeTouchpoint', touchpointId: T.home }, V)).toBe(
      "Remove the touchpoint 'Home'",
    );
    expect(fixtureTouchpoints.home.name).toBe('Home');
  });

  it('says a touchpoint when it is not there', () => {
    expect(
      line({ type: 'updateTouchpoint', touchpointId: newId(99), patch: { kind: 'place' } }, V),
    ).toBe('Change a touchpoint');
    expect(line({ type: 'removeTouchpoint', touchpointId: newId(99) }, S)).toBe(
      'Remove a touchpoint',
    );
  });

  it('adds, changes and removes someone in the cast by name, with their role when added', () => {
    expect(
      line(
        {
          type: 'addCastMember',
          member: { id: newId(2), name: 'Sam', role: 'Community link worker', look: {} },
        },
        V,
      ),
    ).toBe("Add 'Sam' (Community link worker) to the cast");
    expect(
      line({ type: 'updateCastMember', memberId: CAST.grace, patch: { role: 'Carer' } }, V),
    ).toBe("Change 'Grace' in the cast");
    expect(line({ type: 'removeCastMember', memberId: CAST.amara }, V)).toBe(
      "Remove 'Amara' from the cast",
    );
  });

  it('says someone when the cast member is not there', () => {
    expect(line({ type: 'updateCastMember', memberId: newId(99), patch: { name: 'X' } }, V)).toBe(
      'Change someone in the cast',
    );
    expect(line({ type: 'removeCastMember', memberId: newId(99) }, S)).toBe(
      'Remove someone from the cast',
    );
  });

  it('names a touchpoint and a cast member that earlier commands added', () => {
    const lines = describeCommands(S, [
      { type: 'addTouchpoint', touchpoint: { id: newId(1), name: '111', kind: 'channel' } },
      {
        type: 'addCastMember',
        member: { id: newId(2), name: 'Grace', role: 'Older person', look: {} },
      },
      {
        type: 'updateElement',
        elementId: IDS.elements.leaveWard,
        patch: { touchpointIds: [newId(1)] },
      },
      { type: 'removeCastMember', memberId: newId(2) },
    ]);
    expect(lines).toStrictEqual([
      "Add the touchpoint '111' (channel)",
      "Add 'Grace' (Older person) to the cast",
      "Place '111' on 'Leave the ward'",
      "Remove 'Grace' from the cast",
    ]);
  });
});

describe('long and untidy text', () => {
  const rename = (name: string): string => line(renameStage(IDS.stages.assess, name));

  it('keeps text of exactly 60 characters', () => {
    const sixty = 'a'.repeat(60);
    expect(rename(sixty)).toBe(`Rename the stage 'Assess' to '${sixty}'`);
  });

  it('cuts text of 61 characters to 59 and an ellipsis', () => {
    expect(rename('a'.repeat(61))).toBe(`Rename the stage 'Assess' to '${'a'.repeat(59)}…'`);
  });

  it('cuts every kind of text the same way', () => {
    const long = 'b'.repeat(70);
    const cut = `${'b'.repeat(59)}…`;
    // A title, a statement and a hard limit's text, each in quotes.
    expect(line(addElement(long, IDS.stages.goHome, IDS.lanes.ward))).toBe(
      `Add '${cut}' in Ward staff, Go home`,
    );
    expect(line(addOutcome('person', IDS.stages.assess, long))).toBe(
      `Add a person outcome to 'Assess': '${cut}'`,
    );
    expect(line(addHardLimit(long, []))).toBe(`Add the hard limit '${cut}'`);
    // The names of a lane and a stage, which have no quotes.
    const withLongNames = after(
      smallJourneySnapshot,
      addStage(long, 3, newId(12)),
      addLane('data', long, 3, newId(13)),
    );
    expect(line(addElement('T', newId(12), newId(13)), withLongNames)).toBe(
      `Add 'T' in ${cut}, ${cut}`,
    );
  });

  it('cuts by characters, not by the halves of an emoji', () => {
    expect(rename('😀'.repeat(61))).toBe(`Rename the stage 'Assess' to '${'😀'.repeat(59)}…'`);
    expect(rename('😀'.repeat(60))).toBe(`Rename the stage 'Assess' to '${'😀'.repeat(60)}'`);
  });

  it('keeps a line on one line', () => {
    expect(rename('Two\n  lines\tof   text ')).toBe(
      "Rename the stage 'Assess' to 'Two lines of text'",
    );
  });
});

// --- Walking the commands ----------------------------------------------------------------------

describe('describeCommands', () => {
  it('gives no lines for no commands', () => {
    expect(describeCommands(smallJourneySnapshot, [])).toStrictEqual([]);
  });

  it('names a stage that an earlier command added', () => {
    const stageId = newId(20);
    expect(
      describeCommands(smallJourneySnapshot, [
        addStage('Follow up', 3, stageId),
        addElement('Phone the patient', stageId, IDS.lanes.ward),
      ]),
    ).toStrictEqual([
      "Add the stage 'Follow up' after 'Go home'",
      "Add 'Phone the patient' in Ward staff, Follow up",
    ]);
  });

  it('names a lane and an element that earlier commands added', () => {
    const laneId = newId(21);
    const elementId = newId(22);
    expect(
      describeCommands(smallJourneySnapshot, [
        addLane('support', 'Pharmacy', 1, laneId),
        addElement('Dispense', IDS.stages.assess, laneId, 'action', elementId),
        link('handoff', elementId, IDS.elements.bookTransport),
        { type: 'removeLane', laneId, cascade: true },
      ]),
    ).toStrictEqual([
      "Add the support lane 'Pharmacy' after 'Patient'",
      "Add 'Dispense' in Pharmacy, Assess",
      "Add a handoff from 'Dispense' to 'Book transport'",
      "Remove the lane 'Pharmacy' and the 1 element in it",
    ]);
  });

  it('names things by their new name after a rename', () => {
    expect(
      describeCommands(smallJourneySnapshot, [
        renameStage(IDS.stages.assess, 'Assess needs'),
        addElement('Ask about stairs', IDS.stages.assess, IDS.lanes.ward),
        renameStage(IDS.stages.assess, 'Assess needs and risks'),
      ]),
    ).toStrictEqual([
      "Rename the stage 'Assess' to 'Assess needs'",
      "Add 'Ask about stairs' in Ward staff, Assess needs",
      "Rename the stage 'Assess needs' to 'Assess needs and risks'",
    ]);
  });

  it('counts and positions from the snapshot just before each command', () => {
    expect(
      describeCommands(smallJourneySnapshot, [
        addElement('Call the family', IDS.stages.goHome, IDS.lanes.ward),
        { type: 'removeStage', stageId: IDS.stages.goHome, cascade: true },
        { type: 'moveStage', stageId: IDS.stages.arrive, toIndex: 1 },
        addStage('Follow up', 9),
      ]),
    ).toStrictEqual([
      "Add 'Call the family' in Ward staff, Go home",
      "Remove the stage 'Go home' and the 2 elements in it",
      "Move the stage 'Arrive' to position 2 of 2",
      "Add the stage 'Follow up' after 'Arrive'",
    ]);
  });

  it('says an element for one that an earlier command removed', () => {
    expect(
      describeCommands(smallJourneySnapshot, [
        { type: 'removeElement', elementId: IDS.elements.arriveOnWard },
        { type: 'updateElement', elementId: IDS.elements.arriveOnWard, patch: { ownerRole: null } },
      ]),
    ).toStrictEqual([
      "Remove 'Arrive on the ward' from Patient, Arrive",
      'Change an element: remove the owner role',
    ]);
  });

  it('uses the names it is given', () => {
    const names: DescribeNames = {
      metrics: { [RICH_IDS.metrics.delays]: 'Discharge delays' },
      journeys: { [RICH_IDS.childJourney]: 'Hospital pharmacy' },
    };
    expect(
      describeCommands(
        richJourneySnapshot,
        [
          { type: 'detachChildJourney', elementId: IDS.elements.admissionCheck },
          {
            type: 'attachChildJourney',
            elementId: IDS.elements.admissionCheck,
            childJourneyId: RICH_IDS.childJourney,
          },
          { type: 'detachMetric', outcomeId: fixtureOutcome.id, metricId: RICH_IDS.metrics.delays },
        ],
        names,
      ),
    ).toStrictEqual([
      "Detach the child journey from 'Admission check'",
      "Blueprint 'Admission check' with the journey 'Hospital pharmacy'",
      "Stop measuring 'The person and their family know the plan.' with 'Discharge delays'",
    ]);
  });

  describe('when a command fails', () => {
    const ghost = addElement('Ghost', newId(98), IDS.lanes.ward, 'action', newId(30));

    it('still gives a line, from what is known', () => {
      expect(apply(smallJourneySnapshot, ghost, fixedActor).ok).toBe(false);
      expect(describeCommands(smallJourneySnapshot, [ghost])).toStrictEqual([
        "Add 'Ghost' in Ward staff, a stage",
      ]);
    });

    it('does not change what the later lines see', () => {
      // Fails: the stage still holds elements.
      const removeAssess: Command = { type: 'removeStage', stageId: IDS.stages.assess };
      const commands: Command[] = [
        ghost,
        // Names the element the failed command would have made.
        { type: 'updateElement', elementId: newId(30), patch: { title: 'Ghost 2' } },
        removeAssess,
        renameStage(IDS.stages.assess, 'Assess needs'),
        addElement('Real', IDS.stages.assess, IDS.lanes.ward, 'action', newId(31)),
      ];
      expect(apply(smallJourneySnapshot, removeAssess, fixedActor).ok).toBe(false);
      expect(describeCommands(smallJourneySnapshot, commands)).toStrictEqual([
        "Add 'Ghost' in Ward staff, a stage",
        "Change an element: rename it 'Ghost 2'",
        "Remove the stage 'Assess'",
        "Rename the stage 'Assess' to 'Assess needs'",
        "Add 'Real' in Ward staff, Assess needs",
      ]);
    });

    it('gives the same lines as the commands that succeed alone', () => {
      const good = [renameStage(IDS.stages.assess, 'Assess needs'), addStage('Review', 1)];
      const failing: Command = { type: 'moveLane', laneId: newId(99), toIndex: 0 };
      expect(describeCommands(smallJourneySnapshot, [failing, ...good]).slice(1)).toStrictEqual(
        describeCommands(smallJourneySnapshot, good),
      );
    });
  });

  it('is pure: it changes nothing it is given and gives the same lines twice', () => {
    const commands: Command[] = deepFreeze([
      addStage('Follow up', 3, newId(40)),
      addElement('Phone', newId(40), IDS.lanes.ward, 'action', newId(41)),
      { type: 'removeStage', stageId: IDS.stages.goHome, cascade: true },
      { type: 'removeElement', elementId: newId(99) },
    ]);
    const names = deepFreeze<DescribeNames>({
      metrics: { [RICH_IDS.metrics.delays]: 'Discharge delays' },
    });
    const base = deepFreeze(JSON.parse(JSON.stringify(richJourneySnapshot)) as JourneySnapshot);
    const before = JSON.stringify([base, commands, names]);
    const first = describeCommands(base, commands, names);
    expect(describeCommands(base, commands, names)).toStrictEqual(first);
    expect(JSON.stringify([base, commands, names])).toBe(before);
  });
});

describe('ids', () => {
  it('never appear in a line, whatever is not found', () => {
    const missing = newId(99);
    const commands: Command[] = [
      renameStage(missing, 'X'),
      { type: 'moveStage', stageId: missing, toIndex: 1 },
      { type: 'removeStage', stageId: missing, cascade: true },
      { type: 'moveLane', laneId: missing, toIndex: 1 },
      { type: 'removeLane', laneId: missing },
      addElement('T', missing, missing),
      { type: 'updateElement', elementId: missing, patch: { type: 'system' } },
      { type: 'moveElement', elementId: missing, stageId: missing, laneId: missing, slot: 0 },
      { type: 'removeElement', elementId: missing },
      link('flow', missing, missing),
      { type: 'unlinkElements', linkId: missing },
      { type: 'setIntendedOutcome', stageId: missing, intendedOutcome: 'x' },
      addOutcome('business', missing, 'S'),
      { type: 'removeOutcome', outcomeId: missing },
      { type: 'attachMetric', outcomeId: missing, metricId: missing },
      { type: 'detachMetric', outcomeId: missing, metricId: missing },
      { type: 'verifyElement', elementId: missing, freshness: fixedFreshness },
      { type: 'bindAgent', elementId: missing, binding: fixtureBinding },
      { type: 'unbindAgent', elementId: missing },
      addHardLimit('H', [missing]),
      { type: 'removeHardLimit', hardLimitId: missing },
      { type: 'updateDetailPage', pageId: missing, patch: { body: 'x' } },
      { type: 'removeDetailPage', pageId: missing },
      { type: 'attachChildJourney', elementId: missing, childJourneyId: missing },
      { type: 'detachChildJourney', elementId: missing },
      {
        type: 'addSource',
        elementId: missing,
        source: { id: missing, label: 'S', freshness: fixedFreshness },
      },
      { type: 'updateSource', sourceId: missing, patch: { freshness: fixedFreshness } },
      { type: 'removeSource', sourceId: missing },
      { type: 'updateElement', elementId: missing, patch: { touchpointIds: [missing] } },
      { type: 'updateTouchpoint', touchpointId: missing, patch: { kind: 'place' } },
      { type: 'removeTouchpoint', touchpointId: missing },
      { type: 'updateCastMember', memberId: missing, patch: { role: 'R' } },
      { type: 'removeCastMember', memberId: missing },
    ];
    for (const text of describeCommands(richJourneySnapshot, commands)) {
      expect(text).not.toMatch(ULID_IN_TEXT);
      expect(text.length).toBeGreaterThan(0);
    }
  });
});

// --- Properties --------------------------------------------------------------------------------

describe('describeCommands, as a property', () => {
  /** Names for some of the metric and journey ids the generator uses, and not for the rest. */
  const names: DescribeNames = {
    metrics: {
      [RICH_IDS.metrics.readmissions]: 'Readmissions',
      [RICH_IDS.metrics.satisfaction]: 'Satisfaction',
      [metricPoolId(0)]: 'Pool metric 0',
      [metricPoolId(1)]: 'Pool metric 1',
    },
    journeys: {
      [RICH_IDS.childJourney]: 'Hospital pharmacy',
      [childJourneyPoolId(0)]: 'Pool journey 0',
    },
  };

  function expectOneLinePerCommand(start: JourneySnapshot, intents: readonly Intent[]): void {
    const steps = runIntents(start, intents, fixedActor);
    const lines = describeCommands(
      start,
      steps.map((step) => step.command),
      names,
    );

    expect(lines).toHaveLength(steps.length);
    steps.forEach((step, index) => {
      const text = lines[index] ?? '';
      expect(text.trim(), `line ${index} is empty`).not.toBe('');
      expect(text, `line ${index} has an id`).not.toMatch(ULID_IN_TEXT);
      expect(text, `line ${index} runs over more than one line`).not.toMatch(/[\r\n]/u);
      // The walk gives each command the snapshot that `apply` left before it.
      expect(text).toBe(describeCommand(step.before, step.command, names));
    });
  }

  it(
    'gives exactly one non-empty line per random command, and never an id, on the rich journey',
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(arbIntents({ maxLength: 40 }), (intents) => {
          expectOneLinePerCommand(richJourneySnapshot, intents);
        }),
        { numRuns: RUNS },
      );
    },
  );

  it(
    'does the same from the empty, small, detailed and visual journeys',
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(
          fc.constantFrom(
            emptyJourneySnapshot,
            smallJourneySnapshot,
            detailedJourneySnapshot,
            visualJourneySnapshot,
          ),
          arbIntents({ maxLength: 40 }),
          (start, intents) => {
            expectOneLinePerCommand(start, intents);
          },
        ),
        { numRuns: RUNS },
      );
    },
  );
});
