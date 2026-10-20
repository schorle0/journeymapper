import { describe, expect, it } from 'vitest';

import { myStepBrief, rolesIn } from './mystep.js';
import type { MyStepBrief, MyStepFocus } from './mystep.js';
import {
  deepFreeze,
  emptyJourneySnapshot,
  fixedFreshness,
  fixtureId,
  IDS,
  mustApplyAll,
  richJourneySnapshot,
} from './testing/index.js';
import type { Command, Id, JourneySnapshot } from './types.js';

// Unit tests for My step (BRANCH-CONTRACT 2.7): the brief for a stage or a role, and the roles a
// journey names.

const { stages, lanes, elements } = IDS;

/** An outcome on Assess, with an id that sorts before the fixture's own outcome there. */
const OPERATIONS_OUTCOME = fixtureId(59);
/** A stage with no elements, and an outcome on it. */
const FOLLOW_UP = fixtureId(13);
const FOLLOW_UP_OUTCOME = fixtureId(58);
/** Two actions on Go home, in the Ward staff lane: added in the order A, B, but B takes slot 0. */
const HAND_OVER_MEDICINES = fixtureId(300);
const CHECK_HOME_READY = fixtureId(301);
/** Escalation links beside the fixture's own (id 42): one sorts before it, one after. */
const BOOKING_ESCALATES = fixtureId(38);
const LEAVING_ESCALATES = fixtureId(43);

/**
 * The rich journey with more to read in it: agents on "Admission check" (autonomous) and "Leave
 * the ward" (delegated), two more actions on Go home, two more escalation links, an operations
 * outcome on Assess and a last stage with no elements.
 *
 * Roles as written: Patient, Ward nurse, Ward sister, Geriatrician, Discharge coordinator,
 * Consultant, and "Ward doctor" written two ways ("  ward doctor " first, in Arrive).
 */
const brief: JourneySnapshot = deepFreeze(
  mustApplyAll(richJourneySnapshot, [
    {
      type: 'bindAgent',
      elementId: elements.admissionCheck,
      binding: {
        agentName: 'Admission scribe',
        authority: 'autonomous',
        escalatesTo: '  ward doctor ',
        accountableRole: 'Ward sister',
      },
    },
    {
      type: 'bindAgent',
      elementId: elements.leaveWard,
      binding: {
        agentName: 'Return-home reminder',
        authority: 'delegated',
        escalatesTo: 'Discharge coordinator',
        accountableRole: 'Ward nurse',
      },
    },
    {
      type: 'addElement',
      element: {
        id: HAND_OVER_MEDICINES,
        stageId: stages.goHome,
        laneId: lanes.ward,
        slot: 0,
        type: 'action',
        title: 'Hand over medicines',
        ownerRole: 'ward nurse',
        freshness: fixedFreshness,
      },
    },
    {
      type: 'addElement',
      element: {
        id: CHECK_HOME_READY,
        stageId: stages.goHome,
        laneId: lanes.ward,
        slot: 0,
        type: 'action',
        title: 'Check the home is ready',
        ownerRole: 'ward nurse',
        freshness: fixedFreshness,
      },
    },
    {
      type: 'linkElements',
      link: {
        id: BOOKING_ESCALATES,
        from: elements.bookTransport,
        to: elements.assessFrailty,
        kind: 'escalation',
      },
    },
    {
      type: 'linkElements',
      link: {
        id: LEAVING_ESCALATES,
        from: elements.leaveWard,
        to: elements.assessFrailty,
        kind: 'escalation',
      },
    },
    {
      type: 'addOutcome',
      outcome: {
        id: OPERATIONS_OUTCOME,
        stageId: stages.assess,
        level: 'operations',
        statement: 'Letters out within the hour.',
        metricIds: [],
      },
    },
    {
      type: 'addStage',
      stage: {
        id: FOLLOW_UP,
        name: 'Follow up',
        intendedOutcome: 'Checked on after a week',
        order: 3,
      },
    },
    {
      type: 'addOutcome',
      outcome: {
        id: FOLLOW_UP_OUTCOME,
        stageId: FOLLOW_UP,
        level: 'person',
        statement: 'Someone calls within two days.',
        metricIds: [],
      },
    },
  ]),
);

/** A deep copy of plain data, to compare with after a call. */
function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** The brief for a focus, or a thrown error when it fails. */
function mustBrief(snapshot: JourneySnapshot, focus: MyStepFocus): MyStepBrief {
  const result = myStepBrief(snapshot, focus);
  if (!result.ok) {
    throw new Error(`The brief failed: ${result.error.code}. ${result.error.message}`);
  }
  return result.brief;
}

const stageFocus = (stageId: Id): MyStepFocus => ({ kind: 'stage', stageId });
const roleFocus = (role: string): MyStepFocus => ({ kind: 'role', role });

describe('myStepBrief for a stage', () => {
  it('gives the stage, its outcomes, its lanes and elements, its agents and its escalations', () => {
    const focus = stageFocus(stages.assess);
    expect(myStepBrief(brief, focus)).toStrictEqual({
      ok: true,
      brief: {
        focus,
        stages: [
          {
            id: stages.assess,
            name: 'Assess',
            intendedOutcome: 'Needs understood',
            outcomes: [
              { level: 'operations', statement: 'Letters out within the hour.' },
              { level: 'person', statement: 'The person and their family know the plan.' },
            ],
          },
        ],
        lanes: [
          {
            id: lanes.ward,
            name: 'Ward staff',
            kind: 'frontstage',
            elements: [
              {
                id: elements.assessFrailty,
                title: 'Ready to go home?',
                type: 'decision',
                ownerRole: 'Geriatrician',
                stageId: stages.assess,
              },
              {
                id: elements.bookTransport,
                title: 'Book transport',
                type: 'handoff',
                stageId: stages.assess,
              },
            ],
          },
          {
            id: lanes.agent,
            name: 'Agents',
            kind: 'agent',
            elements: [
              {
                id: elements.draftLetter,
                title: 'Draft the discharge letter',
                type: 'agentTask',
                ownerRole: 'Consultant',
                stageId: stages.assess,
              },
            ],
          },
        ],
        agents: [
          {
            elementId: elements.bookTransport,
            title: 'Book transport',
            agentName: 'Transport booker',
            authority: 'collaborative',
            escalatesTo: '',
            accountableRole: 'Discharge coordinator',
          },
          {
            elementId: elements.draftLetter,
            title: 'Draft the discharge letter',
            agentName: 'Discharge letter drafter',
            authority: 'assistive',
            escalatesTo: 'Ward doctor',
            accountableRole: 'Consultant',
          },
        ],
        escalations: [
          { fromTitle: 'Book transport', toTitle: 'Ready to go home?' },
          { fromTitle: 'Draft the discharge letter', toTitle: 'Ready to go home?' },
          { fromTitle: 'Leave the ward', toTitle: 'Ready to go home?' },
          { fromTitle: 'Draft the discharge letter', toTitle: 'Ward doctor' },
        ],
      },
    });
  });

  it('lists lanes in lane order and elements by slot, whatever order they were added in', () => {
    const result = mustBrief(brief, stageFocus(stages.goHome));
    expect(result.lanes.map((lane) => lane.name)).toStrictEqual(['Patient', 'Ward staff']);
    expect(result.lanes[1]?.elements.map((element) => element.title)).toStrictEqual([
      'Check the home is ready',
      'Hand over medicines',
    ]);
  });

  it('keeps only the lanes that hold an element of the stage', () => {
    const result = mustBrief(brief, stageFocus(stages.arrive));
    expect(result.lanes.map((lane) => lane.name)).toStrictEqual(['Patient', 'Ward staff']);
    expect(result.lanes.flatMap((lane) => lane.elements.map((e) => e.title))).toStrictEqual([
      'Arrive on the ward',
      'Admission check',
    ]);
    expect(result.stages.map((stage) => stage.name)).toStrictEqual(['Arrive']);
  });

  it('gives an empty lanes list, and keeps the outcomes, for a stage with no elements', () => {
    const focus = stageFocus(FOLLOW_UP);
    expect(myStepBrief(brief, focus)).toStrictEqual({
      ok: true,
      brief: {
        focus,
        stages: [
          {
            id: FOLLOW_UP,
            name: 'Follow up',
            intendedOutcome: 'Checked on after a week',
            outcomes: [{ level: 'person', statement: 'Someone calls within two days.' }],
          },
        ],
        lanes: [],
        agents: [],
        escalations: [],
      },
    });
  });

  it('gives a stage with no outcomes an empty outcomes list', () => {
    expect(mustBrief(brief, stageFocus(stages.arrive)).stages[0]?.outcomes).toStrictEqual([]);
  });

  it('fails with NOT_FOUND for a stage the journey does not have', () => {
    const missing = fixtureId(999);
    expect(myStepBrief(brief, stageFocus(missing))).toStrictEqual({
      ok: false,
      error: {
        code: 'NOT_FOUND',
        message: `"Hospital discharge" has no stage with the id ${missing}. Pick one of its stages.`,
      },
    });
  });

  it('works on a journey with nothing in it but the stage', () => {
    const lone = mustApplyAll(emptyJourneySnapshot, [
      {
        type: 'addStage',
        stage: { id: stages.arrive, name: 'Arrive', intendedOutcome: '', order: 0 },
      },
    ]);
    expect(mustBrief(lone, stageFocus(stages.arrive))).toStrictEqual({
      focus: stageFocus(stages.arrive),
      stages: [{ id: stages.arrive, name: 'Arrive', intendedOutcome: '', outcomes: [] }],
      lanes: [],
      agents: [],
      escalations: [],
    });
  });
});

describe('myStepBrief for a role', () => {
  it('matches the owner role, and shows only the stages and lanes that hold a match', () => {
    const focus = roleFocus('Geriatrician');
    expect(myStepBrief(brief, focus)).toStrictEqual({
      ok: true,
      brief: {
        focus,
        stages: [
          {
            id: stages.assess,
            name: 'Assess',
            intendedOutcome: 'Needs understood',
            outcomes: [
              { level: 'operations', statement: 'Letters out within the hour.' },
              { level: 'person', statement: 'The person and their family know the plan.' },
            ],
          },
        ],
        lanes: [
          {
            id: lanes.ward,
            name: 'Ward staff',
            kind: 'frontstage',
            elements: [
              {
                id: elements.assessFrailty,
                title: 'Ready to go home?',
                type: 'decision',
                ownerRole: 'Geriatrician',
                stageId: stages.assess,
              },
            ],
          },
        ],
        agents: [],
        // Every escalation link with an end at "Ready to go home?", by link id.
        escalations: [
          { fromTitle: 'Book transport', toTitle: 'Ready to go home?' },
          { fromTitle: 'Draft the discharge letter', toTitle: 'Ready to go home?' },
          { fromTitle: 'Leave the ward', toTitle: 'Ready to go home?' },
        ],
      },
    });
  });

  it("matches a role that is only an agent's accountableRole", () => {
    const focus = roleFocus('Ward sister');
    expect(myStepBrief(brief, focus)).toStrictEqual({
      ok: true,
      brief: {
        focus,
        stages: [
          {
            id: stages.arrive,
            name: 'Arrive',
            intendedOutcome: 'Settled on the ward',
            outcomes: [],
          },
        ],
        lanes: [
          {
            id: lanes.ward,
            name: 'Ward staff',
            kind: 'frontstage',
            elements: [
              {
                id: elements.admissionCheck,
                title: 'Admission check',
                type: 'action',
                ownerRole: 'Ward nurse',
                stageId: stages.arrive,
              },
            ],
          },
        ],
        agents: [
          {
            elementId: elements.admissionCheck,
            title: 'Admission check',
            agentName: 'Admission scribe',
            authority: 'autonomous',
            escalatesTo: '  ward doctor ', // passed through as written
            accountableRole: 'Ward sister',
          },
        ],
        // The line for the agent names the role trimmed.
        escalations: [{ fromTitle: 'Admission check', toTitle: 'ward doctor' }],
      },
    });
  });

  it("matches a role that is only an agent's escalatesTo, across stages", () => {
    const result = mustBrief(brief, roleFocus('WARD DOCTOR'));
    expect(result.stages.map((stage) => stage.name)).toStrictEqual(['Arrive', 'Assess']);
    expect(
      result.lanes.map((lane) => [lane.name, lane.elements.map((e) => e.title)]),
    ).toStrictEqual([
      ['Ward staff', ['Admission check']],
      ['Agents', ['Draft the discharge letter']],
    ]);
    expect(result.agents.map((agent) => agent.agentName)).toStrictEqual([
      'Admission scribe',
      'Discharge letter drafter',
    ]);
  });

  it('ignores case and surrounding spaces in the role asked for and in the roles written', () => {
    const result = mustBrief(brief, roleFocus('  WARD NURSE  '));
    // "Ward nurse" owns Admission check; "ward nurse" owns the two actions on Go home; and it is
    // the accountable role of the reminder agent on "Leave the ward".
    expect(result.stages.map((stage) => stage.name)).toStrictEqual(['Arrive', 'Go home']);
    expect(
      result.lanes.map((lane) => [lane.name, lane.elements.map((e) => e.title)]),
    ).toStrictEqual([
      ['Patient', ['Leave the ward']],
      ['Ward staff', ['Admission check', 'Check the home is ready', 'Hand over medicines']],
    ]);
    // Agents follow the journey's reading order (stage, then lane, then slot), not the lane list.
    expect(result.agents.map((agent) => agent.agentName)).toStrictEqual([
      'Admission scribe',
      'Return-home reminder',
    ]);
  });

  it('puts a role name given in other case or with spaces on the brief as it was given', () => {
    const focus = roleFocus('  geriatrician ');
    expect(mustBrief(brief, focus).focus).toBe(focus);
  });

  it("orders each lane's elements by stage, then slot", () => {
    const result = mustBrief(brief, roleFocus('ward nurse'));
    const ward = result.lanes.find((lane) => lane.id === lanes.ward);
    expect(ward?.elements.map((element) => [element.title, element.stageId])).toStrictEqual([
      ['Admission check', stages.arrive],
      ['Check the home is ready', stages.goHome],
      ['Hand over medicines', stages.goHome],
    ]);
  });

  it('orders agents by position, and escalations as links by id and then agent lines', () => {
    const result = mustBrief(brief, roleFocus('Discharge coordinator'));
    // Matches "Book transport" (accountable) and "Leave the ward" (escalates to).
    expect(result.agents.map((agent) => agent.elementId)).toStrictEqual([
      elements.bookTransport,
      elements.leaveWard,
    ]);
    expect(result.escalations).toStrictEqual([
      { fromTitle: 'Book transport', toTitle: 'Ready to go home?' }, // link 38
      { fromTitle: 'Leave the ward', toTitle: 'Ready to go home?' }, // link 43
      { fromTitle: 'Leave the ward', toTitle: 'Discharge coordinator' }, // the agent's line
    ]);
  });

  it('fails with NOT_FOUND, naming the journey and the role, when nothing names the role', () => {
    expect(myStepBrief(brief, roleFocus('Porter'))).toStrictEqual({
      ok: false,
      error: {
        code: 'NOT_FOUND',
        message: 'No step in "Hospital discharge" names the role "Porter".',
      },
    });
  });

  it('fails with NOT_FOUND for a blank role, even though some roles are blank', () => {
    const withBlankOwner = mustApplyAll(emptyJourneySnapshot, [
      {
        type: 'addStage',
        stage: { id: stages.arrive, name: 'Arrive', intendedOutcome: '', order: 0 },
      },
      { type: 'addLane', lane: { id: lanes.patient, kind: 'person', name: 'Patient', order: 0 } },
      {
        type: 'addElement',
        element: {
          id: elements.arriveOnWard,
          stageId: stages.arrive,
          laneId: lanes.patient,
          slot: 0,
          type: 'action',
          title: 'Arrive',
          ownerRole: '   ',
          freshness: fixedFreshness,
        },
      },
    ]);
    for (const snapshot of [brief, withBlankOwner]) {
      for (const role of ['', '   ']) {
        const result = myStepBrief(snapshot, roleFocus(role));
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toStrictEqual({
            code: 'NOT_FOUND',
            message: `No step in "Hospital discharge" names the role "${role}".`,
          });
        }
      }
    }
  });
});

describe('myStepBrief details', () => {
  it('passes every authority value through as it is, never as words', () => {
    const authorities = [stages.arrive, stages.assess, stages.goHome].flatMap((stageId) =>
      mustBrief(brief, stageFocus(stageId)).agents.map((agent) => agent.authority),
    );
    expect(authorities).toStrictEqual(['autonomous', 'collaborative', 'assistive', 'delegated']);
  });

  it('leaves ownerRole off an element that has none', () => {
    const transport = mustBrief(brief, stageFocus(stages.assess)).lanes[0]?.elements[1];
    expect(transport).toStrictEqual({
      id: elements.bookTransport,
      title: 'Book transport',
      type: 'handoff',
      stageId: stages.assess,
    });
    expect(transport !== undefined && 'ownerRole' in transport).toBe(false);
  });

  it('leaves out escalation links whose ends are both outside the elements, and other link kinds', () => {
    // "Arrive on the ward" has no link at all; "Admission check" has only a flow link.
    expect(mustBrief(brief, roleFocus('Patient')).escalations).toStrictEqual([]);
  });

  it('changes nothing it is given, and gives the same brief twice', () => {
    const before = clone(brief);
    const focus = roleFocus('ward nurse');
    const first = myStepBrief(brief, focus); // `brief` is deep-frozen, so any write would throw
    expect(myStepBrief(brief, focus)).toStrictEqual(first);
    expect(myStepBrief(brief, stageFocus(fixtureId(999))).ok).toBe(false);
    expect(brief).toStrictEqual(before);
  });
});

describe('rolesIn', () => {
  /** A journey whose steps carry the given roles, one step each. */
  function journeyWithRoles(
    specs: { owner?: string; accountable?: string; escalatesTo?: string }[],
  ): JourneySnapshot {
    const commands: Command[] = [
      {
        type: 'addStage',
        stage: { id: stages.arrive, name: 'Arrive', intendedOutcome: '', order: 0 },
      },
      { type: 'addLane', lane: { id: lanes.ward, kind: 'frontstage', name: 'Ward', order: 0 } },
      ...specs.flatMap((spec, index): Command[] => {
        const id = fixtureId(700 + index);
        return [
          {
            type: 'addElement',
            element: {
              id,
              stageId: stages.arrive,
              laneId: lanes.ward,
              slot: index,
              type: 'action',
              title: `Step ${index + 1}`,
              ...(spec.owner === undefined ? {} : { ownerRole: spec.owner }),
              freshness: fixedFreshness,
            },
          },
          ...(spec.accountable === undefined
            ? []
            : [
                {
                  type: 'bindAgent',
                  elementId: id,
                  binding: {
                    agentName: 'Helper',
                    authority: 'assistive',
                    escalatesTo: spec.escalatesTo ?? '',
                    accountableRole: spec.accountable,
                  },
                } satisfies Command,
              ]),
        ];
      }),
    ];
    return deepFreeze(mustApplyAll(emptyJourneySnapshot, commands));
  }

  it('lists the owner, accountable and escalation roles of the fixture, each once, sorted', () => {
    expect(rolesIn(brief)).toStrictEqual([
      'Consultant',
      'Discharge coordinator',
      'Geriatrician',
      'Patient',
      'ward doctor', // the first spelling found wins, trimmed; the sort ignores case
      'Ward nurse',
      'Ward sister',
    ]);
  });

  it('is empty for a journey with no elements', () => {
    expect(rolesIn(emptyJourneySnapshot)).toStrictEqual([]);
  });

  it('keeps one spelling of roles that differ only in case or surrounding spaces', () => {
    const snapshot = journeyWithRoles([
      { owner: ' Ward Nurse ' },
      { owner: 'ward nurse' },
      { owner: 'WARD NURSE', accountable: 'Ward  Nurse', escalatesTo: 'ward nurse  ' },
    ]);
    // "Ward  Nurse" has two spaces inside, so it is another role.
    expect(rolesIn(snapshot)).toStrictEqual(['Ward  Nurse', 'Ward Nurse']);
  });

  it('keeps the spelling found first, scanning owner, accountable role, then escalation', () => {
    const snapshot = journeyWithRoles([
      { owner: 'Sister', accountable: 'SISTER', escalatesTo: 'sister' },
      { owner: 'sister' },
    ]);
    expect(rolesIn(snapshot)).toStrictEqual(['Sister']);
    const reversed = journeyWithRoles([
      { owner: 'Matron', accountable: 'Sister', escalatesTo: 'SISTER' },
    ]);
    expect(rolesIn(reversed)).toStrictEqual(['Matron', 'Sister']);
  });

  it('ignores blank roles and elements with no role', () => {
    const snapshot = journeyWithRoles([
      { owner: '' },
      { owner: '   ' },
      {},
      { accountable: 'Porter', escalatesTo: '' },
      { owner: ' Cleaner ', accountable: 'Porter', escalatesTo: '  ' },
    ]);
    expect(rolesIn(snapshot)).toStrictEqual(['Cleaner', 'Porter']);
  });

  it('sorts with English base sensitivity: ignoring case and accents, unlike code order', () => {
    const snapshot = journeyWithRoles([
      { owner: 'Zoe' },
      { owner: 'alice' },
      { owner: 'Émile' },
      { owner: 'Bob' },
    ]);
    expect(rolesIn(snapshot)).toStrictEqual(['alice', 'Bob', 'Émile', 'Zoe']);
  });

  it('breaks ties that base sensitivity leaves by code order, whatever order they were found in', () => {
    const forwards = journeyWithRoles([{ owner: 'Café' }, { owner: 'Cafe' }]);
    const backwards = journeyWithRoles([{ owner: 'Cafe' }, { owner: 'Café' }]);
    expect(rolesIn(forwards)).toStrictEqual(['Cafe', 'Café']);
    expect(rolesIn(backwards)).toStrictEqual(['Cafe', 'Café']);
  });

  it('changes nothing it is given', () => {
    const before = clone(brief);
    rolesIn(brief); // `brief` is deep-frozen, so any write would throw
    expect(brief).toStrictEqual(before);
  });
});
