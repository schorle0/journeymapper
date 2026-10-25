import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { apply } from './apply/index.js';
import { diffSnapshots, isEmptyDiff } from './diff.js';
import {
  castChanges,
  computeImpact,
  feelingChanges,
  sourceChanges,
  touchpointChanges,
} from './impact.js';
import type { ImpactResult } from './impact.js';
import { lint } from './lint.js';
import { cellElementIds } from './snapshot.js';
import {
  arbIntents,
  deepFreeze,
  detailedJourneySnapshot,
  fixedActor,
  fixedFreshness,
  fixtureId,
  fixtureOutcome,
  fixturePages,
  fixtureSources,
  IDS,
  mustApply,
  mustApplyAll,
  runIntents,
  smallJourneySnapshot,
  sourcedJourneySnapshot,
  fixtureCast,
  fixtureFeelings,
  fixtureTouchpoints,
  VISUAL_IDS,
  visualJourneySnapshot,
} from './testing/index.js';
import type { Intent, IntentStep } from './testing/index.js';
import type {
  Command,
  Conflict,
  Evidence,
  Id,
  ImpactSummary,
  JourneySnapshot,
  Picture,
} from './types.js';

// Tests for `computeImpact` (contract section 9, decisions B10 and B12). The fixtures are the
// model's named journeys: the small one (3 stages, 3 lanes, 6 elements, 3 links) and the detailed
// one (the small one plus two detail pages on "Ready to go home?" and an outcome on Assess).
// Commands are the structure and element ones; the property tests draw random lists of them.

const NOW = '2026-10-17T12:00:00.000Z';
const NO_EVIDENCE: Record<Id, Evidence> = {};

const S = IDS.stages;
const L = IDS.lanes;
const E = IDS.elements;
const OUTCOME_ID = fixtureOutcome.id; // the one outcome of the detailed journey, on Assess

/** Runs `computeImpact` with no evidence and a fixed clock. */
function impact(
  draft: JourneySnapshot,
  commands: Command[],
  base?: JourneySnapshot,
  evidence: Record<Id, Evidence> = NO_EVIDENCE,
): ImpactResult {
  return computeImpact({
    draft,
    ...(base === undefined ? {} : { base }),
    commands,
    evidence,
    now: NOW,
  });
}

/** A deep copy of plain data (the tests compile without the Node or DOM libraries). */
function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** The five touched lists, to assert on together. */
function touched(summary: ImpactSummary): Omit<ImpactSummary, 'lintAfter' | 'conflicts'> {
  return {
    stagesTouched: summary.stagesTouched,
    elementsTouched: summary.elementsTouched,
    rolesTouched: summary.rolesTouched,
    agentsTouched: summary.agentsTouched,
    outcomesTouched: summary.outcomesTouched,
  };
}

const NOTHING_TOUCHED = {
  stagesTouched: [],
  elementsTouched: [],
  rolesTouched: [],
  agentsTouched: [],
  outcomesTouched: [],
};

/** Ids in the order the model sorts them: by UTF-16 code unit. */
function sorted(...ids: Id[]): Id[] {
  return [...ids].sort();
}

/** An `addElement` command for a plain action. New ids come from `n`. */
function addAction(
  n: number,
  stageId: Id,
  laneId: Id,
  slot: number,
  title = `New step ${n}`,
): Command {
  return {
    type: 'addElement',
    element: {
      id: fixtureId(100 + n),
      stageId,
      laneId,
      slot,
      type: 'action',
      title,
      freshness: fixedFreshness,
    },
  };
}

function conflictsOf(result: ImpactResult): Conflict[] {
  return result.summary.conflicts;
}

// --- No commands -------------------------------------------------------------------------------

describe('computeImpact with no commands', () => {
  it('touches nothing, finds no conflicts and leaves the draft as it was', () => {
    const draft = detailedJourneySnapshot;
    const result = impact(draft, []);

    expect(touched(result.summary)).toStrictEqual(NOTHING_TOUCHED);
    expect(result.summary.conflicts).toStrictEqual([]);
    expect(result.after).toStrictEqual(draft);
    expect(isEmptyDiff(result.diff)).toBe(true);
    expect(result.diff).toStrictEqual(diffSnapshots(draft, draft));
  });

  it('gives the lint results of the draft itself', () => {
    const draft = detailedJourneySnapshot;
    const result = impact(draft, [], draft);

    expect(result.summary.lintAfter).toStrictEqual(
      lint(draft, { evidence: NO_EVIDENCE, now: NOW }),
    );
    expect(result.summary.lintAfter.length).toBeGreaterThan(0);
  });
});

// --- What each touched list takes in -----------------------------------------------------------

describe('what a proposal touches', () => {
  it('an element edit touches its stage, its owner role, its agent and its stage outcomes', () => {
    const result = impact(detailedJourneySnapshot, [
      { type: 'updateElement', elementId: E.draftLetter, patch: { title: 'Write the letter' } },
    ]);

    expect(touched(result.summary)).toStrictEqual({
      stagesTouched: [S.assess],
      elementsTouched: [E.draftLetter],
      // Owner role, accountable role and escalation role of the agent task.
      rolesTouched: ['Consultant', 'Ward doctor'],
      agentsTouched: ['Discharge letter drafter'],
      outcomesTouched: [OUTCOME_ID],
    });
    expect(result.summary.conflicts).toStrictEqual([]);
    expect(result.diff.elements.changed.map((change) => change.id)).toStrictEqual([E.draftLetter]);
  });

  it('counts an owner role before and after the edit', () => {
    const changed = impact(smallJourneySnapshot, [
      { type: 'updateElement', elementId: E.arriveOnWard, patch: { ownerRole: 'Visitor' } },
    ]);
    const cleared = impact(smallJourneySnapshot, [
      { type: 'updateElement', elementId: E.arriveOnWard, patch: { ownerRole: null } },
    ]);

    expect(touched(changed.summary)).toStrictEqual({
      stagesTouched: [S.arrive],
      elementsTouched: [E.arriveOnWard],
      rolesTouched: ['Patient', 'Visitor'],
      agentsTouched: [],
      outcomesTouched: [],
    });
    expect(cleared.summary.rolesTouched).toStrictEqual(['Patient']);
  });

  it('an element added or removed touches the element, its stage and its roles', () => {
    const added = impact(smallJourneySnapshot, [
      {
        type: 'addElement',
        element: {
          id: fixtureId(100),
          stageId: S.goHome,
          laneId: L.ward,
          slot: 0,
          type: 'action',
          title: 'Arrange a follow-up call',
          ownerRole: 'Community nurse',
          freshness: fixedFreshness,
        },
      },
    ]);
    const removed = impact(smallJourneySnapshot, [
      { type: 'removeElement', elementId: E.arriveOnWard },
    ]);

    expect(touched(added.summary)).toStrictEqual({
      stagesTouched: [S.goHome],
      elementsTouched: [fixtureId(100)],
      rolesTouched: ['Community nurse'],
      agentsTouched: [],
      outcomesTouched: [],
    });
    expect(touched(removed.summary)).toStrictEqual({
      stagesTouched: [S.arrive],
      elementsTouched: [E.arriveOnWard],
      rolesTouched: ['Patient'],
      agentsTouched: [],
      outcomesTouched: [],
    });
  });

  it('an element moved to another stage touches both stages', () => {
    const result = impact(detailedJourneySnapshot, [
      {
        type: 'moveElement',
        elementId: E.bookTransport,
        stageId: S.goHome,
        laneId: L.ward,
        slot: 0,
      },
    ]);

    expect(result.summary.elementsTouched).toStrictEqual([E.bookTransport]);
    // Where it came from and where it went; the outcome on Assess is touched with its stage.
    expect(result.summary.stagesTouched).toStrictEqual(sorted(S.assess, S.goHome));
    expect(result.summary.outcomesTouched).toStrictEqual([OUTCOME_ID]);
  });

  it('a link added touches both ends', () => {
    const result = impact(detailedJourneySnapshot, [
      {
        type: 'linkElements',
        link: { id: fixtureId(100), from: E.arriveOnWard, to: E.leaveWard, kind: 'flow' },
      },
    ]);

    expect(touched(result.summary)).toStrictEqual({
      stagesTouched: sorted(S.arrive, S.goHome),
      elementsTouched: sorted(E.arriveOnWard, E.leaveWard),
      rolesTouched: ['Patient'],
      agentsTouched: [],
      outcomesTouched: [], // the only outcome is on Assess
    });
    expect(result.diff.links.added.map((link) => link.id)).toStrictEqual([fixtureId(100)]);
  });

  it('a link removed touches both ends', () => {
    const result = impact(detailedJourneySnapshot, [
      { type: 'unlinkElements', linkId: IDS.links.letterToAssess },
    ]);

    expect(touched(result.summary)).toStrictEqual({
      stagesTouched: [S.assess],
      elementsTouched: sorted(E.draftLetter, E.assessFrailty),
      rolesTouched: ['Consultant', 'Geriatrician', 'Ward doctor'],
      agentsTouched: ['Discharge letter drafter'],
      outcomesTouched: [OUTCOME_ID],
    });
  });

  it('a detail page removed touches its element and its audience roles', () => {
    // The first page is for a role no element has, written with stray spaces and a blank entry.
    const page = fixturePages.howToAssess;
    const draft = deepFreeze({
      ...detailedJourneySnapshot,
      detailPages: {
        ...detailedJourneySnapshot.detailPages,
        [page.id]: { ...page, audienceRoles: ['  Discharge coordinator  ', '   '] },
      },
    });
    const result = impact(draft, [{ type: 'removeElement', elementId: E.assessFrailty }]);

    expect(result.diff.detailPages.removed.map((removed) => removed.id)).toStrictEqual(
      sorted(fixturePages.howToAssess.id, fixturePages.frailtyData.id),
    );
    expect(result.summary.elementsTouched).toContain(E.assessFrailty);
    expect(result.summary.rolesTouched).toContain('Discharge coordinator');
    expect(result.summary.rolesTouched).not.toContain('');
    expect(result.summary.rolesTouched).not.toContain('  Discharge coordinator  ');
    // The element's own role, its link partners' roles, and the page's audience, each once.
    expect(result.summary.rolesTouched).toStrictEqual([
      'Consultant',
      'Discharge coordinator',
      'Geriatrician',
      'Ward doctor',
      'Ward nurse',
    ]);
  });

  it('an outcome added touches its stage, and the outcomes already there', () => {
    const outcome = (n: number, stageId: Id): Command => ({
      type: 'addOutcome',
      outcome: {
        id: fixtureId(300 + n),
        stageId,
        level: 'business',
        statement: 'Fewer readmissions within a month.',
        metricIds: [],
      },
    });
    const onGoHome = impact(detailedJourneySnapshot, [outcome(1, S.goHome)]);
    const onAssess = impact(detailedJourneySnapshot, [outcome(2, S.assess)]);

    expect(touched(onGoHome.summary)).toStrictEqual({
      stagesTouched: [S.goHome],
      elementsTouched: [],
      rolesTouched: [],
      agentsTouched: [],
      outcomesTouched: [fixtureId(301)],
    });
    // Assess already has an outcome, and a touched stage touches all of its outcomes.
    expect(onAssess.summary.stagesTouched).toStrictEqual([S.assess]);
    expect(onAssess.summary.outcomesTouched).toStrictEqual(sorted(OUTCOME_ID, fixtureId(302)));
  });

  it('an outcome removed or changed touches its stage and itself', () => {
    const removed = impact(detailedJourneySnapshot, [
      { type: 'removeOutcome', outcomeId: OUTCOME_ID },
    ]);
    const changed = impact(detailedJourneySnapshot, [
      { type: 'attachMetric', outcomeId: OUTCOME_ID, metricId: fixtureId(400) },
    ]);

    for (const result of [removed, changed]) {
      expect(touched(result.summary)).toStrictEqual({
        stagesTouched: [S.assess],
        elementsTouched: [],
        rolesTouched: [],
        agentsTouched: [],
        outcomesTouched: [OUTCOME_ID],
      });
    }
    expect(removed.diff.outcomes.removed.map((outcome) => outcome.id)).toStrictEqual([OUTCOME_ID]);
    expect(changed.diff.outcomes.changed.map((change) => change.id)).toStrictEqual([OUTCOME_ID]);
  });

  it('an intended outcome changed touches the stage and its outcomes', () => {
    const result = impact(detailedJourneySnapshot, [
      { type: 'setIntendedOutcome', stageId: S.goHome, intendedOutcome: 'Home, and safe there' },
    ]);

    expect(touched(result.summary)).toStrictEqual({
      ...NOTHING_TOUCHED,
      stagesTouched: [S.goHome],
    });
  });

  it('a detail page changed touches its element and the audience roles before and after', () => {
    const result = impact(detailedJourneySnapshot, [
      {
        type: 'updateDetailPage',
        pageId: fixturePages.howToAssess.id,
        patch: { audienceRoles: ['Discharge coordinator'] },
      },
    ]);

    expect(touched(result.summary)).toStrictEqual({
      stagesTouched: [S.assess],
      elementsTouched: [E.assessFrailty],
      // The element's owner, the page's audience as it was, and as it is now.
      rolesTouched: ['Discharge coordinator', 'Geriatrician', 'Ward nurse'],
      agentsTouched: [],
      outcomesTouched: [OUTCOME_ID],
    });
    expect(result.diff.detailPages.changed.map((change) => change.id)).toStrictEqual([
      fixturePages.howToAssess.id,
    ]);
  });

  it('a detail page added touches its element and its audience roles', () => {
    const result = impact(smallJourneySnapshot, [
      {
        type: 'addDetailPage',
        page: {
          id: fixtureId(500),
          elementId: E.bookTransport,
          kind: 'manual',
          title: 'How to book transport',
          body: 'Ring the transport desk.',
          audienceRoles: [' Ward clerk ', 'Ward clerk'],
          refs: [],
          freshness: fixedFreshness,
        },
      },
    ]);

    expect(touched(result.summary)).toStrictEqual({
      stagesTouched: [S.assess],
      elementsTouched: [E.bookTransport],
      rolesTouched: ['Ward clerk'],
      agentsTouched: [],
      outcomesTouched: [],
    });
    // Adding a page also puts its id in the element's detailIds.
    expect(result.diff.elements.changed.map((change) => change.id)).toStrictEqual([
      E.bookTransport,
    ]);
  });

  it('an agent bound touches the element, the agent and the roles it names', () => {
    const result = impact(smallJourneySnapshot, [
      {
        type: 'bindAgent',
        elementId: E.bookTransport,
        binding: {
          agentName: 'Transport booker',
          authority: 'collaborative',
          escalatesTo: 'Transport desk lead',
          accountableRole: 'Ward manager',
        },
      },
    ]);

    expect(touched(result.summary)).toStrictEqual({
      stagesTouched: [S.assess],
      elementsTouched: [E.bookTransport],
      rolesTouched: ['Transport desk lead', 'Ward manager'],
      agentsTouched: ['Transport booker'],
      outcomesTouched: [],
    });
  });

  it('an agent replaced counts the agent it was and the agent it is', () => {
    const bound = deepFreeze(
      mustApply(smallJourneySnapshot, {
        type: 'bindAgent',
        elementId: E.bookTransport,
        binding: {
          agentName: 'Transport booker',
          authority: 'collaborative',
          escalatesTo: 'Transport desk lead',
          accountableRole: 'Ward manager',
        },
      }).snapshot,
    );
    const result = impact(bound, [
      {
        type: 'bindAgent',
        elementId: E.bookTransport,
        binding: {
          agentName: 'Transport planner',
          authority: 'assistive',
          escalatesTo: 'Bed manager',
          accountableRole: 'Ward manager',
        },
      },
    ]);

    expect(result.summary.agentsTouched).toStrictEqual(['Transport booker', 'Transport planner']);
    expect(result.summary.rolesTouched).toStrictEqual([
      'Bed manager',
      'Transport desk lead',
      'Ward manager',
    ]);
  });

  it('purpose and hard limits touch nothing in the lists, but show up in lint', () => {
    const result = impact(smallJourneySnapshot, [
      {
        type: 'setPurpose',
        purpose: {
          id: fixtureId(600),
          identity: 'A ward that sends people home well',
          intent: 'Nobody goes home unready',
          operations: 'Assess, plan, hand over',
        },
      },
      {
        type: 'addHardLimit',
        hardLimit: { id: fixtureId(601), text: 'Never discharge at night', appliesTo: [] },
      },
    ]);

    expect(touched(result.summary)).toStrictEqual(NOTHING_TOUCHED);
    expect(result.diff.purpose.added?.id).toBe(fixtureId(600));
    expect(
      result.summary.lintAfter.some(
        (issue) => issue.rule === 'hard-limit-unattached' && issue.targetId === fixtureId(601),
      ),
    ).toBe(true);
  });

  it('a stage rename touches the stage and its outcomes, not its elements', () => {
    const result = impact(detailedJourneySnapshot, [
      { type: 'renameStage', stageId: S.assess, name: 'Assess and plan' },
    ]);

    expect(touched(result.summary)).toStrictEqual({
      stagesTouched: [S.assess],
      elementsTouched: [],
      rolesTouched: [],
      agentsTouched: [],
      outcomesTouched: [OUTCOME_ID],
    });
    expect(result.diff.stages.changed.map((change) => change.id)).toStrictEqual([S.assess]);
  });

  it('a stage moved touches every stage whose place changed, with their outcomes', () => {
    const result = impact(detailedJourneySnapshot, [
      { type: 'moveStage', stageId: S.goHome, toIndex: 0 },
    ]);

    expect(result.summary.stagesTouched).toStrictEqual(sorted(S.arrive, S.assess, S.goHome));
    expect(result.summary.outcomesTouched).toStrictEqual([OUTCOME_ID]);
    expect(result.summary.elementsTouched).toStrictEqual([]);
  });

  it('removing a stage with its contents touches the stage, its outcomes, its elements and their link partners', () => {
    const result = impact(detailedJourneySnapshot, [
      { type: 'removeStage', stageId: S.assess, cascade: true },
    ]);

    expect(result.summary.stagesTouched).toStrictEqual(sorted(S.arrive, S.assess, S.goHome));
    expect(result.summary.outcomesTouched).toStrictEqual([OUTCOME_ID]);
    // Three elements in the stage, and the partners of the three links that went with them.
    expect(result.summary.elementsTouched).toStrictEqual(
      sorted(E.admissionCheck, E.assessFrailty, E.bookTransport, E.draftLetter, E.leaveWard),
    );
    expect(result.summary.elementsTouched).not.toContain(E.arriveOnWard);
    expect(result.summary.agentsTouched).toStrictEqual(['Discharge letter drafter']);
  });

  it('merges roles that differ only in spacing, drops blank ones and sorts the rest', () => {
    const result = impact(smallJourneySnapshot, [
      { type: 'updateElement', elementId: E.arriveOnWard, patch: { ownerRole: 'Zebra keeper' } },
      {
        type: 'updateElement',
        elementId: E.admissionCheck,
        patch: { ownerRole: '  Ward nurse  ' },
      },
      { type: 'updateElement', elementId: E.bookTransport, patch: { ownerRole: '   ' } },
    ]);

    expect(result.summary.rolesTouched).toStrictEqual(['Patient', 'Ward nurse', 'Zebra keeper']);
  });

  it('keeps every list sorted and free of repeats when many things change', () => {
    const result = impact(detailedJourneySnapshot, [
      { type: 'updateElement', elementId: E.leaveWard, patch: { title: 'Go home' } },
      { type: 'updateElement', elementId: E.arriveOnWard, patch: { title: 'Arrive' } },
      { type: 'updateElement', elementId: E.arriveOnWard, patch: { description: 'Welcome' } },
      { type: 'renameStage', stageId: S.assess, name: 'Assess again' },
      { type: 'removeElement', elementId: E.draftLetter },
      { type: 'removeElement', elementId: E.bookTransport },
    ]);
    const { stagesTouched, elementsTouched, rolesTouched, agentsTouched, outcomesTouched } =
      result.summary;

    for (const list of [
      stagesTouched,
      elementsTouched,
      rolesTouched,
      agentsTouched,
      outcomesTouched,
    ]) {
      expect(list).toStrictEqual([...new Set(list)].sort());
    }
    expect(elementsTouched).toStrictEqual(
      sorted(E.arriveOnWard, E.bookTransport, E.draftLetter, E.leaveWard, E.assessFrailty),
    );
  });

  it('gives the lint results of the draft after the commands, using the evidence', () => {
    const evidence: Record<Id, Evidence> = {
      [fixtureId(200)]: {
        id: fixtureId(200),
        attachedTo: E.assessFrailty,
        strength: 'tested',
        summary: 'Trial on two wards',
        source: 'Ward audit',
        addedBy: fixedActor,
        addedAt: NOW,
      },
    };
    const commands: Command[] = [
      { type: 'updateElement', elementId: E.arriveOnWard, patch: { ownerRole: null } },
    ];
    const withEvidence = impact(detailedJourneySnapshot, commands, undefined, evidence);
    const without = impact(detailedJourneySnapshot, commands);

    expect(withEvidence.summary.lintAfter).toStrictEqual(
      lint(withEvidence.after, { evidence, now: NOW }),
    );
    // Taking away the owner makes a warning that the draft didn't have.
    expect(
      withEvidence.summary.lintAfter.some(
        (issue) => issue.rule === 'element-without-owner' && issue.targetId === E.arriveOnWard,
      ),
    ).toBe(true);
    expect(
      lint(detailedJourneySnapshot, { evidence, now: NOW }).some(
        (issue) => issue.rule === 'element-without-owner' && issue.targetId === E.arriveOnWard,
      ),
    ).toBe(false);
    // The decision is backed by tested evidence in one run and by nothing in the other.
    const weak = (summary: ImpactSummary): boolean =>
      summary.lintAfter.some((issue) => issue.rule === 'decision-on-weak-evidence');
    expect(weak(withEvidence.summary)).toBe(false);
    expect(weak(without.summary)).toBe(true);
  });
});

// --- Conflicts ---------------------------------------------------------------------------------

describe('missing targets', () => {
  const withoutTransport = deepFreeze(
    mustApply(smallJourneySnapshot, { type: 'removeElement', elementId: E.bookTransport }).snapshot,
  );

  it('flags a command on an element the draft no longer has, and replays the rest', () => {
    const commands: Command[] = [
      { type: 'updateElement', elementId: E.bookTransport, patch: { title: 'Arrange transport' } },
      { type: 'updateElement', elementId: E.arriveOnWard, patch: { title: 'Arrive at the ward' } },
    ];
    for (const base of [smallJourneySnapshot, undefined]) {
      const result = impact(withoutTransport, commands, base);

      expect(conflictsOf(result)).toHaveLength(1);
      const [conflict] = conflictsOf(result);
      expect(conflict?.commandIndex).toBe(0);
      expect(conflict?.kind).toBe('missing-target');
      expect(conflict?.targetId).toBe(E.bookTransport);
      // The later command went through.
      expect(result.after.elements[E.arriveOnWard]?.title).toBe('Arrive at the ward');
      expect(result.summary.elementsTouched).toStrictEqual([E.arriveOnWard]);
    }
  });

  it('names the missing element by its title when the base still has it', () => {
    const result = impact(
      withoutTransport,
      [
        {
          type: 'updateElement',
          elementId: E.bookTransport,
          patch: { title: 'Arrange transport' },
        },
      ],
      smallJourneySnapshot,
    );

    expect(conflictsOf(result)[0]?.message).toContain('"Book transport"');
    expect(conflictsOf(result)[0]?.message).toContain('change an element');
  });

  it('names the first thing that is missing when a command points at several', () => {
    const commands: Command[] = [
      // The link's `from` is there, its `to` is not.
      {
        type: 'linkElements',
        link: { id: fixtureId(100), from: E.arriveOnWard, to: E.bookTransport, kind: 'flow' },
      },
      // The element is there, the stage it should move to is not.
      {
        type: 'moveElement',
        elementId: E.arriveOnWard,
        stageId: fixtureId(901),
        laneId: L.patient,
        slot: 0,
      },
      // The element is there, the lane it should move to is not.
      {
        type: 'moveElement',
        elementId: E.arriveOnWard,
        stageId: S.arrive,
        laneId: fixtureId(902),
        slot: 0,
      },
      // A new element for a stage that doesn't exist.
      addAction(1, fixtureId(903), L.patient, 0),
      // Element, stage and lane are all missing: the element comes first.
      {
        type: 'moveElement',
        elementId: E.bookTransport,
        stageId: fixtureId(901),
        laneId: fixtureId(902),
        slot: 0,
      },
      { type: 'unlinkElements', linkId: IDS.links.transportToLeave },
    ];
    const result = impact(withoutTransport, commands);

    expect(
      conflictsOf(result).map((conflict) => [conflict.commandIndex, conflict.kind]),
    ).toStrictEqual(commands.map((_, index) => [index, 'missing-target']));
    expect(conflictsOf(result).map((conflict) => conflict.targetId)).toStrictEqual([
      E.bookTransport,
      fixtureId(901),
      fixtureId(902),
      fixtureId(903),
      E.bookTransport,
      IDS.links.transportToLeave,
    ]);
    expect(result.after).toStrictEqual(withoutTransport);
  });

  it('flags commands on a stage, a lane and a link that are gone', () => {
    const draft = deepFreeze(
      mustApplyAll(smallJourneySnapshot, [
        { type: 'removeStage', stageId: S.goHome, cascade: true },
        { type: 'removeLane', laneId: L.agent, cascade: true },
      ]),
    );
    const commands: Command[] = [
      { type: 'renameStage', stageId: S.goHome, name: 'Back home' },
      { type: 'moveLane', laneId: L.agent, toIndex: 0 },
      { type: 'unlinkElements', linkId: IDS.links.letterToAssess },
      { type: 'removeStage', stageId: S.goHome, cascade: true },
    ];
    const result = impact(draft, commands, smallJourneySnapshot);

    expect(conflictsOf(result).map((conflict) => conflict.targetId)).toStrictEqual([
      S.goHome,
      L.agent,
      IDS.links.letterToAssess,
      S.goHome,
    ]);
    expect(conflictsOf(result).every((conflict) => conflict.kind === 'missing-target')).toBe(true);
  });

  it('names the missing target of every kind of command', () => {
    // A journey with a purpose and a hard limit, then a draft that has lost the Assess stage
    // (with its elements, pages and outcome) and the hard limit.
    const withLimit = deepFreeze(
      mustApplyAll(detailedJourneySnapshot, [
        {
          type: 'setPurpose',
          purpose: { id: fixtureId(600), identity: 'Home', intent: 'Safe', operations: 'Plan' },
        },
        {
          type: 'addHardLimit',
          hardLimit: { id: fixtureId(601), text: 'Never at night', appliesTo: [] },
        },
      ]),
    );
    const draft = deepFreeze(
      mustApplyAll(withLimit, [
        { type: 'removeHardLimit', hardLimitId: fixtureId(601) },
        { type: 'removeStage', stageId: S.assess, cascade: true },
      ]),
    );
    const gone = fixtureId(900); // a lane the draft never had
    const newOutcome = {
      id: fixtureId(301),
      stageId: S.assess,
      level: 'person' as const,
      statement: 'Known',
      metricIds: [],
    };
    const table: [Command, Id][] = [
      [{ type: 'renameStage', stageId: S.assess, name: 'Review' }, S.assess],
      [{ type: 'moveStage', stageId: S.assess, toIndex: 0 }, S.assess],
      [{ type: 'removeStage', stageId: S.assess }, S.assess],
      [{ type: 'setIntendedOutcome', stageId: S.assess, intendedOutcome: 'Known' }, S.assess],
      [{ type: 'moveLane', laneId: gone, toIndex: 0 }, gone],
      [{ type: 'removeLane', laneId: gone }, gone],
      [addAction(1, S.assess, L.ward, 0), S.assess],
      [
        { type: 'updateElement', elementId: E.bookTransport, patch: { title: 'Transport' } },
        E.bookTransport,
      ],
      [{ type: 'removeElement', elementId: E.assessFrailty }, E.assessFrailty],
      [
        { type: 'verifyElement', elementId: E.assessFrailty, freshness: fixedFreshness },
        E.assessFrailty,
      ],
      [{ type: 'unbindAgent', elementId: E.draftLetter }, E.draftLetter],
      [
        { type: 'attachChildJourney', elementId: E.draftLetter, childJourneyId: fixtureId(2000) },
        E.draftLetter,
      ],
      [{ type: 'detachChildJourney', elementId: E.draftLetter }, E.draftLetter],
      [{ type: 'unlinkElements', linkId: IDS.links.checkToAssess }, IDS.links.checkToAssess],
      [{ type: 'removeOutcome', outcomeId: OUTCOME_ID }, OUTCOME_ID],
      [{ type: 'attachMetric', outcomeId: OUTCOME_ID, metricId: fixtureId(400) }, OUTCOME_ID],
      [{ type: 'detachMetric', outcomeId: OUTCOME_ID, metricId: fixtureId(400) }, OUTCOME_ID],
      [{ type: 'addOutcome', outcome: newOutcome }, S.assess],
      [{ type: 'removeHardLimit', hardLimitId: fixtureId(601) }, fixtureId(601)],
      [
        { type: 'addDetailPage', page: { ...fixturePages.howToAssess, id: fixtureId(500) } },
        E.assessFrailty,
      ],
      [
        { type: 'updateDetailPage', pageId: fixturePages.howToAssess.id, patch: { title: 'How' } },
        fixturePages.howToAssess.id,
      ],
      [
        { type: 'removeDetailPage', pageId: fixturePages.frailtyData.id },
        fixturePages.frailtyData.id,
      ],
    ];

    for (const [command, targetId] of table) {
      const result = impact(draft, [command]);

      expect(
        conflictsOf(result).map((conflict) => [conflict.kind, conflict.targetId]),
        command.type,
      ).toStrictEqual([['missing-target', targetId]]);
    }
  });

  it('sees entities that earlier commands in the list created', () => {
    const newStage = fixtureId(110);
    const result = impact(smallJourneySnapshot, [
      {
        type: 'addStage',
        stage: { id: newStage, name: 'Follow up', intendedOutcome: 'Checked', order: 3 },
      },
      addAction(1, newStage, L.patient, 0),
    ]);

    expect(conflictsOf(result)).toStrictEqual([]);
    expect(result.after.elements[fixtureId(101)]?.stageId).toBe(newStage);
  });
});

// --- Sources (D38, CONTEXT-CONTRACT 2.3) --------------------------------------------------------

describe('sources', () => {
  const SRC = sourcedJourneySnapshot;
  const { dischargePolicy, frailtyGuidance, sharingAgreement, medicinesSop } = fixtureSources;
  const checked = { verifiedAt: '2026-11-01T09:30:00.000Z', verifiedBy: fixedActor };
  const newSource = (n: number, label: string) => ({
    id: fixtureId(700 + n),
    label,
    freshness: fixedFreshness,
  });

  it('a source added, changed or removed touches its element, its stage and their roles', () => {
    const result = impact(SRC, [
      { type: 'addSource', elementId: E.leaveWard, source: newSource(1, 'Transport leaflet') },
      { type: 'updateSource', sourceId: medicinesSop.id, patch: { freshness: checked } },
    ]);
    expect(result.summary.elementsTouched).toStrictEqual(sorted(E.leaveWard, E.admissionCheck));
    expect(result.summary.stagesTouched).toStrictEqual(sorted(S.goHome, S.arrive));
    expect(result.summary.rolesTouched).toStrictEqual(['Ward nurse']);
    expect(result.summary.conflicts).toStrictEqual([]);
  });

  it('flags a source command whose element or source the draft no longer has', () => {
    const draft = deepFreeze(
      mustApplyAll(SRC, [
        { type: 'removeElement', elementId: E.assessFrailty },
        { type: 'removeSource', sourceId: sharingAgreement.id },
      ]),
    );
    const commands: Command[] = [
      { type: 'addSource', elementId: E.assessFrailty, source: newSource(1, 'New') },
      { type: 'updateSource', sourceId: dischargePolicy.id, patch: { label: 'Policy v4' } },
      { type: 'removeSource', sourceId: sharingAgreement.id },
      { type: 'removeSource', sourceId: frailtyGuidance.id },
    ];
    const result = impact(draft, commands, SRC);
    expect(
      conflictsOf(result).map(({ commandIndex, kind, targetId }) => [commandIndex, kind, targetId]),
    ).toStrictEqual([
      [0, 'missing-target', E.assessFrailty],
      [1, 'missing-target', dischargePolicy.id],
      [2, 'missing-target', sharingAgreement.id],
      [3, 'missing-target', frailtyGuidance.id],
    ]);
    // The base still has them, so the messages name them by label and step.
    expect(conflictsOf(result)[1]?.message).toBe(
      'Couldn\'t change a source: the source "Discharge policy" on the element "Ready to go home?" ' +
        "can't be found in the current draft. It may have been removed or replaced since this " +
        'change was written. Check the draft, then make the change by hand if it still matters.',
    );
    expect(conflictsOf(result)[2]?.message).toContain(
      'Couldn\'t remove a source: the source "Information-sharing agreement" on the element "Leave the ward"',
    );
    // Without the base there is nothing to name it by but its id.
    expect(conflictsOf(impact(draft, [commands[1] as Command]))[0]?.message).toContain(
      `Couldn't change a source: the source ${dischargePolicy.id} can't be found`,
    );
  });

  it('flags a source id that is taken in the draft as rejected', () => {
    const draft = deepFreeze(
      mustApply(SRC, {
        type: 'addSource',
        elementId: E.leaveWard,
        source: { ...newSource(1, 'Taken'), id: fixtureId(750) },
      }).snapshot,
    );
    const result = impact(
      draft,
      [{ type: 'addSource', elementId: E.arriveOnWard, source: newSource(50, 'Mine') }],
      SRC,
    );
    expect(conflictsOf(result).map((conflict) => conflict.kind)).toStrictEqual(['rejected']);
    expect(conflictsOf(result)[0]?.message).toContain("Couldn't add a source. The id");
  });

  describe('sourceChanges', () => {
    const changes = (commands: Command[]) =>
      sourceChanges(diffSnapshots(SRC, mustApplyAll(SRC, commands)));

    it('names the sources added, removed and changed on a step, as the contract says', () => {
      expect(
        changes([
          { type: 'addSource', elementId: E.assessFrailty, source: newSource(1, 'Scale') },
          { type: 'removeSource', sourceId: frailtyGuidance.id },
          { type: 'updateSource', sourceId: dischargePolicy.id, patch: { label: 'Policy v4' } },
          { type: 'addSource', elementId: E.assessFrailty, source: newSource(2, 'Leaflet') },
          { type: 'updateSource', sourceId: fixtureId(701), patch: { system: 'EPR' } },
        ]),
      ).toStrictEqual([
        {
          elementId: E.assessFrailty,
          added: 2,
          removed: 1,
          changed: 1,
          moved: 0,
          line: 'Sources on "Ready to go home?": 2 added, 1 removed, 1 changed',
        },
      ]);
    });

    it('counts a source marked as checked as changed', () => {
      expect(
        changes([
          { type: 'updateSource', sourceId: sharingAgreement.id, patch: { freshness: checked } },
        ]),
      ).toStrictEqual([
        {
          elementId: E.leaveWard,
          added: 0,
          removed: 0,
          changed: 1,
          moved: 0,
          line: 'Sources on "Leave the ward": 1 changed',
        },
      ]);
    });

    it('counts the fewest sources that moved for a new order', () => {
      const [line] = changes([
        { type: 'removeSource', sourceId: frailtyGuidance.id },
        { type: 'addSource', elementId: E.assessFrailty, source: frailtyGuidance },
      ]);
      expect(line).toStrictEqual({
        elementId: E.assessFrailty,
        added: 0,
        removed: 0,
        changed: 0,
        moved: 1,
        line: 'Sources on "Ready to go home?": 1 moved',
      });
    });

    it('gives one line per step whose sources changed, in the diff order, by element id', () => {
      const lines = changes([
        { type: 'removeSource', sourceId: sharingAgreement.id },
        { type: 'removeSource', sourceId: medicinesSop.id },
        { type: 'updateElement', elementId: E.assessFrailty, patch: { title: 'Ready?' } },
      ]);
      expect(lines.map(({ elementId }) => elementId)).toStrictEqual(
        sorted(E.leaveWard, E.admissionCheck),
      );
      expect(lines.map(({ line }) => line)).toStrictEqual(
        [E.admissionCheck, E.leaveWard]
          .sort()
          .map((id) =>
            id === E.leaveWard
              ? 'Sources on "Leave the ward": 1 removed'
              : 'Sources on "Admission check": 1 removed',
          ),
      );
    });

    it('names the step as it is after, on one line', () => {
      const [line] = changes([
        { type: 'updateElement', elementId: E.leaveWard, patch: { title: 'Leave\n  the   ward ' } },
        { type: 'updateSource', sourceId: sharingAgreement.id, patch: { url: null } },
      ]);
      expect(line?.line).toBe('Sources on "Leave the ward": 1 changed');
    });

    it('gives no line for a step added or removed with its sources, or changed otherwise', () => {
      expect(changes([{ type: 'removeElement', elementId: E.assessFrailty }])).toStrictEqual([]);
      expect(
        sourceChanges(
          diffSnapshots(
            mustApplyAll(SRC, [{ type: 'removeElement', elementId: E.assessFrailty }]),
            SRC,
          ),
        ),
      ).toStrictEqual([]);
      expect(
        changes([{ type: 'verifyElement', elementId: E.leaveWard, freshness: checked }]),
      ).toStrictEqual([]);
      expect(sourceChanges(diffSnapshots(SRC, SRC))).toStrictEqual([]);
    });
  });
});

// --- Feelings, touchpoints and the cast (M8, VISUAL-CONTRACT 2.3) -------------------------------

describe('pictures, feelings, status, touchpoints and the cast', () => {
  const V = visualJourneySnapshot;
  const T = VISUAL_IDS.touchpoints;
  const CAST = VISUAL_IDS.cast;
  const diffOf = (commands: Command[]) => diffSnapshots(V, mustApplyAll(V, commands));

  it('a step whose M8 fields change is touched, with its stage and roles', () => {
    const result = impact(V, [
      { type: 'updateElement', elementId: E.admissionCheck, patch: { status: 'atRisk' } },
    ]);
    expect(touched(result.summary)).toStrictEqual({
      stagesTouched: [S.arrive],
      elementsTouched: [E.admissionCheck],
      rolesTouched: ['Ward nurse'],
      agentsTouched: [],
      outcomesTouched: [],
    });
    // The new status shows in lint after.
    expect(result.summary.lintAfter.filter(({ rule }) => rule === 'step-at-risk')).toHaveLength(2);
  });

  it('a change to the registry or the cast alone touches no step', () => {
    const result = impact(V, [
      { type: 'updateTouchpoint', touchpointId: T.wardPhone, patch: { name: 'Ward line' } },
      { type: 'removeCastMember', memberId: CAST.amara },
    ]);
    expect(touched(result.summary)).toStrictEqual(NOTHING_TOUCHED);
    expect(isEmptyDiff(result.diff)).toBe(false);
  });

  it('flags a command on a touchpoint, a cast member, or a step naming one, that the draft lost', () => {
    const draft = deepFreeze(
      mustApplyAll(V, [
        { type: 'removeTouchpoint', touchpointId: T.home },
        { type: 'removeCastMember', memberId: CAST.amara },
      ]),
    );
    const scene: Picture = {
      kind: 'scene',
      recipe: { v: 1, setting: { kind: 'kitchen' }, people: [{ who: CAST.amara }], props: [] },
      description: 'Amara at home.',
    };
    const table: [Command, Id][] = [
      [{ type: 'updateTouchpoint', touchpointId: T.home, patch: { kind: 'device' } }, T.home],
      [{ type: 'removeTouchpoint', touchpointId: T.home }, T.home],
      [{ type: 'updateCastMember', memberId: CAST.amara, patch: { role: 'Carer' } }, CAST.amara],
      [{ type: 'removeCastMember', memberId: CAST.amara }, CAST.amara],
      [
        {
          type: 'updateElement',
          elementId: E.leaveWard,
          patch: { touchpointIds: [T.letter, T.home] },
        },
        T.home,
      ],
      [{ type: 'updateElement', elementId: E.leaveWard, patch: { picture: scene } }, CAST.amara],
      [
        {
          type: 'addElement',
          element: {
            id: fixtureId(170),
            stageId: S.goHome,
            laneId: L.ward,
            slot: 0,
            type: 'action',
            title: 'Phone home',
            freshness: fixedFreshness,
            touchpointIds: [T.home],
          },
        },
        T.home,
      ],
    ];
    for (const [command, targetId] of table) {
      const result = impact(draft, [command], V);
      expect(
        conflictsOf(result).map((conflict) => [conflict.kind, conflict.targetId]),
        command.type,
      ).toStrictEqual([['missing-target', targetId]]);
    }
    // With the base, the message names them as the version had them.
    const [conflict] = conflictsOf(impact(draft, [table[0]?.[0] as Command], V));
    expect(conflict?.message).toContain(
      'Couldn\'t change a touchpoint: the touchpoint "Home" can\'t be found in the current draft.',
    );
    const [member] = conflictsOf(impact(draft, [table[3]?.[0] as Command], V));
    expect(member?.message).toContain(
      'Couldn\'t remove someone from the cast: the cast member "Amara" can\'t be found',
    );
  });

  it('flags a touchpoint name the draft has taken since as rejected', () => {
    const draft = deepFreeze(
      mustApply(V, {
        type: 'addTouchpoint',
        touchpoint: { id: fixtureId(171), name: '111', kind: 'channel' },
      }).snapshot,
    );
    const result = impact(
      draft,
      [{ type: 'addTouchpoint', touchpoint: { id: fixtureId(172), name: '111', kind: 'channel' } }],
      V,
    );
    expect(conflictsOf(result).map((conflict) => conflict.kind)).toStrictEqual(['rejected']);
    expect(conflictsOf(result)[0]?.message).toContain(
      "Couldn't add a touchpoint. The journey already has",
    );
  });

  describe('feelingChanges', () => {
    it('gives a line for each step whose feeling is set, changed or removed, by element id', () => {
      const lines = feelingChanges(
        diffOf([
          { type: 'updateElement', elementId: E.leaveWard, patch: { feeling: null } },
          {
            type: 'updateElement',
            elementId: E.arriveOnWard,
            patch: { feeling: { ...fixtureFeelings.welcomed, score: 2 } },
          },
          {
            type: 'updateElement',
            elementId: E.draftLetter,
            patch: { feeling: fixtureFeelings.unsure },
          },
          { type: 'updateElement', elementId: E.bookTransport, patch: { status: 'built' } },
        ]),
      );
      expect(lines).toStrictEqual(
        [
          { elementId: E.arriveOnWard, line: 'Feelings changed at "Arrive on the ward"' },
          { elementId: E.draftLetter, line: 'Feelings changed at "Draft the discharge letter"' },
          { elementId: E.leaveWard, line: 'Feelings changed at "Leave the ward"' },
        ].sort((a, b) => (a.elementId < b.elementId ? -1 : 1)),
      );
    });

    it('names the step as it is after, on one line, and gives none for steps added or removed', () => {
      expect(
        feelingChanges(
          diffOf([
            {
              type: 'updateElement',
              elementId: E.leaveWard,
              patch: { title: 'Go\n home ', feeling: fixtureFeelings.welcomed },
            },
          ]),
        ),
      ).toStrictEqual([{ elementId: E.leaveWard, line: 'Feelings changed at "Go home"' }]);
      expect(
        feelingChanges(diffOf([{ type: 'removeElement', elementId: E.leaveWard }])),
      ).toStrictEqual([]);
      expect(feelingChanges(diffSnapshots(V, V))).toStrictEqual([]);
    });
  });

  describe('touchpointChanges and castChanges', () => {
    it('count what a change does to the registry and the cast, leaving out the parts at 0', () => {
      const diff = diffOf([
        { type: 'addTouchpoint', touchpoint: { id: fixtureId(171), name: '111', kind: 'channel' } },
        { type: 'updateTouchpoint', touchpointId: T.letter, patch: { kind: 'system' } },
        {
          type: 'addCastMember',
          member: { ...fixtureCast.amara, id: fixtureId(172), name: 'Sam' },
        },
      ]);
      expect(touchpointChanges(diff)).toStrictEqual({
        added: 1,
        removed: 0,
        changed: 1,
        line: 'Touchpoints: 1 added, 1 changed',
      });
      expect(castChanges(diff)).toStrictEqual({
        added: 1,
        removed: 0,
        changed: 0,
        line: 'Cast: 1 added',
      });
    });

    it('count removals, and give nothing when the registry or the cast is as it was', () => {
      const diff = diffOf([
        { type: 'removeTouchpoint', touchpointId: T.home },
        { type: 'removeCastMember', memberId: CAST.amara },
        { type: 'updateCastMember', memberId: CAST.grace, patch: { name: 'Grace H.' } },
      ]);
      expect(touchpointChanges(diff)?.line).toBe('Touchpoints: 1 removed');
      expect(castChanges(diff)?.line).toBe('Cast: 1 removed, 1 changed');
      expect(touchpointChanges(diffSnapshots(V, V))).toBeUndefined();
      expect(castChanges(diffSnapshots(V, V))).toBeUndefined();
      expect(
        touchpointChanges(
          diffOf([
            { type: 'updateElement', elementId: E.leaveWard, patch: { touchpointIds: null } },
          ]),
        ),
      ).toBeUndefined();
      expect(fixtureTouchpoints.home.name).toBe('Home');
    });
  });
});

describe('slots that changed', () => {
  // In the small journey, Arrive/Patient holds Arrive on the ward at slot 0 and Assess/Ward holds
  // "Ready to go home?" at slot 0 and "Book transport" at slot 1.
  const arrivePatientExtra = addAction(50, S.arrive, L.patient, 0, 'Meet the family');

  it('flags an addElement into a slot the draft has since filled, only when it has a base', () => {
    // The draft gained an element at slot 0, so "Arrive on the ward" moved to slot 1.
    const draft = deepFreeze(mustApply(smallJourneySnapshot, arrivePatientExtra).snapshot);
    // Written against the small journey, where the cell holds one element: add at slot 1.
    const command = addAction(1, S.arrive, L.patient, 1);

    const withBase = impact(draft, [command], smallJourneySnapshot);
    expect(conflictsOf(withBase)).toHaveLength(1);
    const [conflict] = conflictsOf(withBase);
    expect(conflict?.commandIndex).toBe(0);
    expect(conflict?.kind).toBe('slot-taken');
    expect(conflict?.targetId).toBe(fixtureId(101));
    expect(conflict?.message).toContain('"New step 1"');
    expect(conflict?.message).toContain('"Arrive on the ward"');
    expect(conflict?.message).toContain('nothing');
    expect(withBase.after).toStrictEqual(draft);
    expect(isEmptyDiff(withBase.diff)).toBe(true);

    const withoutBase = impact(draft, [command]);
    expect(conflictsOf(withoutBase)).toStrictEqual([]);
    expect(withoutBase.after.elements[fixtureId(101)]?.slot).toBe(1);
  });

  it('flags a moveElement into a slot the draft has since filled', () => {
    // "Ready to go home?" left Assess/Ward in the draft, so "Book transport" is now at slot 0.
    const draft = deepFreeze(
      mustApply(smallJourneySnapshot, {
        type: 'moveElement',
        elementId: E.assessFrailty,
        stageId: S.arrive,
        laneId: L.ward,
        slot: 1,
      }).snapshot,
    );
    // Written against the small journey: put "Leave the ward" in front of "Ready to go home?".
    const command: Command = {
      type: 'moveElement',
      elementId: E.leaveWard,
      stageId: S.assess,
      laneId: L.ward,
      slot: 0,
    };

    const result = impact(draft, [command], smallJourneySnapshot);

    expect(conflictsOf(result)).toHaveLength(1);
    expect(conflictsOf(result)[0]?.kind).toBe('slot-taken');
    expect(conflictsOf(result)[0]?.targetId).toBe(E.leaveWard);
    expect(conflictsOf(result)[0]?.message).toContain('move the element "Leave the ward"');
    expect(result.after.elements[E.leaveWard]).toStrictEqual(draft.elements[E.leaveWard]);
    expect(impact(draft, [command]).summary.conflicts).toStrictEqual([]);
  });

  it('flags a slot the draft has emptied that the base had filled', () => {
    // "Book transport" is gone from the draft. The base had it at slot 1 of Assess/Ward.
    const draft = deepFreeze(
      mustApply(smallJourneySnapshot, { type: 'removeElement', elementId: E.bookTransport })
        .snapshot,
    );
    const result = impact(draft, [addAction(1, S.assess, L.ward, 1)], smallJourneySnapshot);

    expect(conflictsOf(result).map((conflict) => conflict.kind)).toStrictEqual(['slot-taken']);
    expect(conflictsOf(result)[0]?.message).toContain('"Book transport"');
    expect(conflictsOf(result)[0]?.message).toContain('"Assess"');
    expect(conflictsOf(result)[0]?.message).toContain('"Ward staff"');
  });

  it('is no conflict when the same element holds the position in the base and the draft', () => {
    // The draft changed other cells and edited the element at the target position.
    const draft = deepFreeze(
      mustApplyAll(smallJourneySnapshot, [
        addAction(50, S.goHome, L.ward, 0),
        { type: 'updateElement', elementId: E.assessFrailty, patch: { title: 'Ready for home?' } },
      ]),
    );
    const commands: Command[] = [
      addAction(1, S.assess, L.ward, 0), // in front of the same element at slot 0
      addAction(2, S.assess, L.ward, 3), // after the same two elements, plus the new one
      {
        type: 'moveElement',
        elementId: E.arriveOnWard,
        stageId: S.arrive,
        laneId: L.ward,
        slot: 1, // empty in both, right after "Admission check"
      },
    ];
    const result = impact(draft, commands, smallJourneySnapshot);

    expect(conflictsOf(result)).toStrictEqual([]);
    expect(result.after.elements[fixtureId(101)]?.slot).toBe(0);
    expect(result.after.elements[fixtureId(102)]?.slot).toBe(3);
  });

  it('judges each command against the base as the earlier commands left it', () => {
    // The draft has one more element in Arrive/Patient than the base did, at slot 1.
    const draft = deepFreeze(
      mustApply(smallJourneySnapshot, addAction(50, S.arrive, L.patient, 1, 'Meet the family'))
        .snapshot,
    );
    const first = addAction(1, S.arrive, L.patient, 1); // base: empty. draft: "Meet the family".
    const second = addAction(2, S.arrive, L.patient, 2); // base (with the first): empty. draft: empty.
    const result = impact(draft, [first, second], smallJourneySnapshot);

    expect(
      conflictsOf(result).map((conflict) => [conflict.commandIndex, conflict.kind]),
    ).toStrictEqual([[0, 'slot-taken']]);
    expect(result.after.elements[fixtureId(101)]).toBeUndefined();
    expect(result.after.elements[fixtureId(102)]?.slot).toBe(2);
  });

  it('only checks slots for addElement and moveElement', () => {
    const draft = deepFreeze(mustApply(smallJourneySnapshot, arrivePatientExtra).snapshot);
    const result = impact(
      draft,
      [{ type: 'updateElement', elementId: E.arriveOnWard, patch: { title: 'Arrive' } }],
      smallJourneySnapshot,
    );

    expect(conflictsOf(result)).toStrictEqual([]);
    expect(result.after.elements[E.arriveOnWard]?.title).toBe('Arrive');
  });
});

describe('rejected commands', () => {
  const agentTaskInWardLane: Command = {
    type: 'addElement',
    element: {
      id: fixtureId(101),
      stageId: S.arrive,
      laneId: L.ward,
      slot: 0,
      type: 'agentTask',
      title: 'Check the ward rota',
      freshness: fixedFreshness,
      agent: {
        agentName: 'Rota checker',
        authority: 'assistive',
        escalatesTo: 'Ward manager',
        accountableRole: 'Ward manager',
      },
    },
  };

  it('flags a command that breaks a rule, with the reason, and carries on', () => {
    const later: Command = { type: 'renameStage', stageId: S.arrive, name: 'Arrival' };
    const result = impact(smallJourneySnapshot, [agentTaskInWardLane, later]);

    expect(conflictsOf(result)).toHaveLength(1);
    const [conflict] = conflictsOf(result);
    expect(conflict?.commandIndex).toBe(0);
    expect(conflict?.kind).toBe('rejected');
    expect(conflict?.targetId).toBeUndefined();
    expect(conflict?.message).toContain('must sit in an agent lane');
    expect(conflict?.message).toContain('add an element');
    expect(result.after.stages[S.arrive]?.name).toBe('Arrival');
    expect(result.after.elements[fixtureId(101)]).toBeUndefined();
  });

  it('reports the message from the base when the command fails there as well', () => {
    const result = impact(smallJourneySnapshot, [agentTaskInWardLane], smallJourneySnapshot);

    expect(conflictsOf(result)).toHaveLength(1);
    expect(conflictsOf(result)[0]?.kind).toBe('rejected');
    expect(conflictsOf(result)[0]?.message).toContain('must sit in an agent lane');
    expect(conflictsOf(result)[0]?.message).toContain('even on the version it was written against');
    expect(result.after).toStrictEqual(smallJourneySnapshot);
  });

  it('skips a command the base rejects on both sides, even if the draft would take it', () => {
    // The base has no "Late arrival", so a change to it never applied to the version it was
    // written against. The draft has the element, but the command is still left out.
    const lateArrival = addAction(60, S.arrive, L.patient, 1, 'Late arrival');
    const draft = deepFreeze(mustApply(smallJourneySnapshot, lateArrival).snapshot);
    const commands: Command[] = [
      { type: 'updateElement', elementId: fixtureId(160), patch: { title: 'Late' } },
      { type: 'updateElement', elementId: E.arriveOnWard, patch: { title: 'Arrive' } },
    ];
    const result = impact(draft, commands, smallJourneySnapshot);

    expect(
      conflictsOf(result).map((conflict) => [conflict.commandIndex, conflict.kind]),
    ).toStrictEqual([[0, 'rejected']]);
    expect(conflictsOf(result)[0]?.message).toContain('even on the version it was written against');
    expect(result.after.elements[fixtureId(160)]?.title).toBe('Late arrival');
    expect(result.after.elements[E.arriveOnWard]?.title).toBe('Arrive');
  });

  it('flags a command the draft rejects but the base accepted', () => {
    // The draft already has something with the id the command wants to use, in another cell.
    const draft = deepFreeze(
      mustApply(smallJourneySnapshot, addAction(1, S.goHome, L.ward, 0, 'Already here')).snapshot,
    );
    const result = impact(draft, [addAction(1, S.arrive, L.patient, 1)], smallJourneySnapshot);

    expect(conflictsOf(result).map((conflict) => conflict.kind)).toStrictEqual(['rejected']);
    expect(conflictsOf(result)[0]?.message).toContain('is already used by');
    expect(conflictsOf(result)[0]?.message).not.toContain('even on the version');
  });

  it('flags a command that is not a valid command at all', () => {
    const invalid = { type: 'renameStage', stageId: S.arrive, name: '   ' } as Command;
    const result = impact(smallJourneySnapshot, [invalid]);

    expect(conflictsOf(result).map((conflict) => conflict.kind)).toStrictEqual(['rejected']);
    expect(conflictsOf(result)[0]?.message).toContain('rename a stage');
  });

  it('lists conflicts in command order', () => {
    const withoutTransport = deepFreeze(
      mustApply(smallJourneySnapshot, { type: 'removeElement', elementId: E.bookTransport })
        .snapshot,
    );
    const result = impact(withoutTransport, [
      agentTaskInWardLane,
      { type: 'updateElement', elementId: E.arriveOnWard, patch: { title: 'Arrive' } },
      { type: 'removeElement', elementId: E.bookTransport },
      { type: 'removeStage', stageId: S.arrive },
    ]);

    expect(
      conflictsOf(result).map((conflict) => [conflict.commandIndex, conflict.kind]),
    ).toStrictEqual([
      [0, 'rejected'],
      [2, 'missing-target'],
      [3, 'rejected'], // the stage still holds elements
    ]);
  });
});

// --- Purity ------------------------------------------------------------------------------------

describe('purity', () => {
  it('does not change its inputs and gives the same answer twice', () => {
    const base = deepFreeze(clone(smallJourneySnapshot));
    const draft = deepFreeze(
      mustApply(base, { type: 'removeElement', elementId: E.bookTransport }).snapshot,
    );
    const commands = deepFreeze<Command[]>([
      { type: 'updateElement', elementId: E.bookTransport, patch: { title: 'Gone' } },
      addAction(1, S.assess, L.ward, 1),
      { type: 'updateElement', elementId: E.draftLetter, patch: { ownerRole: null } },
      {
        type: 'linkElements',
        link: { id: fixtureId(120), from: E.arriveOnWard, to: E.leaveWard, kind: 'flow' },
      },
    ]);
    const evidence = deepFreeze<Record<Id, Evidence>>({});
    const input = { draft, base, commands, evidence, now: NOW };
    const snapshotOfInput = clone({ draft, base, commands, evidence });

    const first = computeImpact(input);
    const second = computeImpact(input);

    expect(second).toStrictEqual(first);
    expect(first.summary.conflicts.length).toBeGreaterThan(0);
    expect(first.summary.elementsTouched.length).toBeGreaterThan(0);
    expect({ draft, base, commands, evidence }).toStrictEqual(snapshotOfInput);
  });
});

// --- Properties --------------------------------------------------------------------------------

const RUNS = 200;
/** The whole property suite must finish well inside this. */
const TIMEOUT_MS = 30_000;

/** The ids of an `addElement` or `moveElement` command's target slot, if it is one. */
function targetSlot(command: Command): { stageId: Id; laneId: Id; slot: number } | undefined {
  if (command.type === 'addElement') {
    const { stageId, laneId, slot } = command.element;
    return { stageId, laneId, slot };
  }
  if (command.type === 'moveElement') {
    return { stageId: command.stageId, laneId: command.laneId, slot: command.slot };
  }
  return undefined;
}

/** Who sits at a position, worked out here from the cell's slot order rather than by `computeImpact`. */
function sitsAt(
  snapshot: JourneySnapshot | undefined,
  place: { stageId: Id; laneId: Id; slot: number },
): Id | undefined {
  return snapshot === undefined
    ? undefined
    : cellElementIds(snapshot.elements, place.stageId, place.laneId)[place.slot];
}

function finalSnapshot(start: JourneySnapshot, steps: IntentStep[]): JourneySnapshot {
  return steps.at(-1)?.after ?? start;
}

/** `intents` with seeds shifted, so the ids they make differ from those of another list. */
function shifted(intents: Intent[], by: number): Intent[] {
  return intents.map((intent) => ({ ...intent, seed: intent.seed + by }));
}

const arbScenario = fc.record({
  start: fc.constantFrom(smallJourneySnapshot, detailedJourneySnapshot),
  setup: arbIntents({ maxLength: 20 }),
  proposed: arbIntents({ maxLength: 25 }).map((intents) => shifted(intents, 1000)),
  extra: arbIntents({ maxLength: 20 }),
  // 1000 makes the draft's own new ids clash with the proposal's; 5000 keeps them apart.
  extraShift: fc.constantFrom(1000, 5000),
});

interface Scenario {
  /** The version the commands were written against. */
  base: JourneySnapshot;
  /** The commands that applied on the base, in order. */
  commands: Command[];
  /** The base as each command saw it, and after the last. */
  basesBefore: JourneySnapshot[];
  baseAfter: JourneySnapshot;
  /** The base plus some extra changes. */
  draft: JourneySnapshot;
}

function scenarioOf(raw: {
  start: JourneySnapshot;
  setup: Intent[];
  proposed: Intent[];
  extra: Intent[];
  extraShift: number;
}): Scenario {
  const base = finalSnapshot(raw.start, runIntents(raw.start, raw.setup, fixedActor));
  // The arbitraries also make invalid commands on purpose; keep the ones that applied.
  const kept = runIntents(base, raw.proposed, fixedActor).filter((step) => step.result.ok);
  const extra = runIntents(base, shifted(raw.extra, raw.extraShift), fixedActor);
  return {
    base,
    commands: kept.map((step) => step.command),
    basesBefore: kept.map((step) => step.before),
    baseAfter: kept.at(-1)?.after ?? base,
    draft: finalSnapshot(base, extra),
  };
}

/** Applies commands one after another and throws at the first failure: the reference replay. */
function foldApply(start: JourneySnapshot, commands: readonly Command[]): JourneySnapshot {
  let current = start;
  for (const command of commands) {
    const result = apply(current, command, fixedActor);
    if (!result.ok) {
      throw new Error(`${command.type} failed: ${result.error.code}. ${result.error.message}`);
    }
    current = result.snapshot;
  }
  return current;
}

/** Conflicts seen across every run in this file, by kind. */
const seen: Record<Conflict['kind'], number> = {
  'missing-target': 0,
  'slot-taken': 0,
  rejected: 0,
};

function isAscending(values: readonly string[]): boolean {
  return values.every((value, index) => index === 0 || (values[index - 1] ?? '') < value);
}

describe('computeImpact properties', () => {
  it(
    'with the draft equal to the base: no conflicts, and after is the commands folded over the base',
    () => {
      fc.assert(
        fc.property(arbScenario, (raw) => {
          const { base, commands, baseAfter } = scenarioOf(raw);
          const folded = foldApply(base, commands);

          for (const result of [impact(base, commands, base), impact(base, commands)]) {
            expect(result.summary.conflicts).toStrictEqual([]);
            expect(result.after).toStrictEqual(folded);
            expect(result.after).toStrictEqual(baseAfter);
            expect(result.diff).toStrictEqual(diffSnapshots(base, folded));
            expect(result.summary.lintAfter).toStrictEqual(
              lint(folded, { evidence: NO_EVIDENCE, now: NOW }),
            );
          }
        }),
        { numRuns: RUNS },
      );
    },
    TIMEOUT_MS,
  );

  it(
    'with a changed draft: conflicts are real and exactly the right commands are skipped',
    () => {
      fc.assert(
        fc.property(arbScenario, (raw) => {
          const { base, commands, basesBefore, draft } = scenarioOf(raw);
          const result = impact(draft, commands, base);
          const { conflicts } = result.summary;

          // Every conflict points at a real command, once, in command order.
          expect(
            conflicts.every(
              (conflict, position) =>
                Number.isInteger(conflict.commandIndex) &&
                conflict.commandIndex >= 0 &&
                conflict.commandIndex < commands.length &&
                (position === 0 ||
                  (conflicts[position - 1]?.commandIndex ?? -1) < conflict.commandIndex),
            ),
          ).toBe(true);

          // Walk the commands on the draft with an independent replay, checking each verdict.
          const conflictAt = new Map(
            conflicts.map((conflict) => [conflict.commandIndex, conflict]),
          );
          let state = draft;
          commands.forEach((command, index) => {
            const conflict = conflictAt.get(index);
            const onDraft = apply(state, command, fixedActor);
            const place = targetSlot(command);
            const slotChanged =
              place !== undefined && sitsAt(state, place) !== sitsAt(basesBefore[index], place);

            if (conflict === undefined) {
              // Not listed means applied: it works on the draft and its slot is as the base had it.
              expect(onDraft.ok).toBe(true);
              expect(slotChanged).toBe(false);
              if (onDraft.ok) {
                state = onDraft.snapshot;
              }
              return;
            }
            seen[conflict.kind] += 1;
            expect(conflict.message.length).toBeGreaterThan(0);
            switch (conflict.kind) {
              case 'missing-target':
                expect(onDraft.ok).toBe(false);
                expect(!onDraft.ok && onDraft.error.code).toBe('NOT_FOUND');
                expect(conflict.targetId).toBeDefined();
                // The draft's own NOT_FOUND names the same id (an id of another kind may exist).
                expect(!onDraft.ok && onDraft.error.message).toContain(conflict.targetId ?? '');
                break;
              case 'slot-taken':
                expect(place).toBeDefined();
                expect(slotChanged).toBe(true);
                expect(!onDraft.ok && onDraft.error.code).not.toBe('NOT_FOUND');
                expect(conflict.targetId).toBe(
                  command.type === 'addElement'
                    ? command.element.id
                    : command.type === 'moveElement'
                      ? command.elementId
                      : undefined,
                );
                break;
              case 'rejected':
                expect(onDraft.ok).toBe(false);
                expect(!onDraft.ok && onDraft.error.code).not.toBe('NOT_FOUND');
                expect(slotChanged).toBe(false);
                break;
            }
          });

          // What is left is the draft with every command that wasn't a conflict.
          expect(state).toStrictEqual(result.after);
          expect(result.diff).toStrictEqual(diffSnapshots(draft, result.after));
        }),
        { numRuns: RUNS },
      );
    },
    TIMEOUT_MS,
  );

  it(
    'without a base: never a slot conflict, and every command that is not a conflict was applied',
    () => {
      fc.assert(
        fc.property(arbScenario, (raw) => {
          const { commands, draft } = scenarioOf(raw);
          const result = impact(draft, commands);
          const skipped = new Set(
            result.summary.conflicts.map((conflict) => conflict.commandIndex),
          );

          expect(result.summary.conflicts.every((conflict) => conflict.kind !== 'slot-taken')).toBe(
            true,
          );
          expect(skipped.size).toBe(result.summary.conflicts.length);
          // A command is listed exactly when the draft refuses it at that point.
          let state = draft;
          commands.forEach((command, index) => {
            const onDraft = apply(state, command, fixedActor);
            expect(onDraft.ok).toBe(!skipped.has(index));
            if (onDraft.ok) {
              state = onDraft.snapshot;
            }
          });
          expect(state).toStrictEqual(result.after);
        }),
        { numRuns: RUNS },
      );
    },
    TIMEOUT_MS,
  );

  it(
    'keeps the touched lists sorted, free of repeats, resolvable and covering the diff',
    () => {
      fc.assert(
        fc.property(arbScenario, (raw) => {
          const { base, commands, draft } = scenarioOf(raw);
          const { summary, diff, after } = impact(draft, commands, base);
          const { stagesTouched, elementsTouched, rolesTouched, agentsTouched, outcomesTouched } =
            summary;

          for (const list of [
            stagesTouched,
            elementsTouched,
            rolesTouched,
            agentsTouched,
            outcomesTouched,
          ]) {
            expect(isAscending(list)).toBe(true);
          }
          expect(rolesTouched.every((role) => role === role.trim() && role !== '')).toBe(true);

          // Every id resolves in the draft or in the result.
          const resolves =
            (record: (snapshot: JourneySnapshot) => Record<Id, unknown>) => (id: Id) =>
              id in record(draft) || id in record(after);
          expect(stagesTouched.every(resolves((snapshot) => snapshot.stages))).toBe(true);
          expect(elementsTouched.every(resolves((snapshot) => snapshot.elements))).toBe(true);
          expect(outcomesTouched.every(resolves((snapshot) => snapshot.outcomes))).toBe(true);

          // What the diff reports is touched, and so is the stage of everything touched.
          const elements = new Set(elementsTouched);
          const stages = new Set(stagesTouched);
          const outcomes = new Set(outcomesTouched);
          for (const element of [
            ...diff.elements.added,
            ...diff.elements.removed,
            ...diff.elements.changed,
            ...diff.elements.moved,
          ]) {
            expect(elements.has(element.id)).toBe(true);
          }
          for (const link of [...diff.links.added, ...diff.links.removed]) {
            expect(elements.has(link.from) && elements.has(link.to)).toBe(true);
          }
          for (const page of [...diff.detailPages.added, ...diff.detailPages.removed]) {
            expect(elements.has(page.elementId)).toBe(true);
          }
          for (const stage of [
            ...diff.stages.added,
            ...diff.stages.removed,
            ...diff.stages.changed,
            ...diff.stages.moved,
          ]) {
            expect(stages.has(stage.id)).toBe(true);
          }
          for (const outcome of [
            ...diff.outcomes.added,
            ...diff.outcomes.removed,
            ...diff.outcomes.changed,
          ]) {
            expect(outcomes.has(outcome.id)).toBe(true);
          }
          for (const id of elements) {
            for (const stageId of [draft.elements[id]?.stageId, after.elements[id]?.stageId]) {
              if (stageId !== undefined) {
                expect(stages.has(stageId)).toBe(true);
              }
            }
          }
          for (const outcome of [
            ...Object.values(draft.outcomes),
            ...Object.values(after.outcomes),
          ]) {
            if (stages.has(outcome.stageId)) {
              expect(outcomes.has(outcome.id)).toBe(true);
            }
          }
          // An unchanged result touches nothing.
          if (isEmptyDiff(diff)) {
            expect([
              ...stages,
              ...elements,
              ...outcomes,
              ...rolesTouched,
              ...agentsTouched,
            ]).toStrictEqual([]);
          }
        }),
        { numRuns: RUNS },
      );
    },
    TIMEOUT_MS,
  );

  it(
    'does not change deep-frozen inputs, and gives the same answer twice',
    () => {
      fc.assert(
        fc.property(arbScenario, (raw) => {
          const { base, commands, draft } = scenarioOf(raw);
          const input = {
            draft: deepFreeze(draft),
            base: deepFreeze(base),
            commands: deepFreeze([...commands]),
            evidence: deepFreeze({ ...NO_EVIDENCE }),
            now: NOW,
          };

          expect(computeImpact(input)).toStrictEqual(computeImpact(input));
        }),
        { numRuns: RUNS },
      );
    },
    TIMEOUT_MS,
  );

  it('ran into every kind of conflict across the generated scenarios', () => {
    expect(seen['missing-target']).toBeGreaterThan(0);
    expect(seen['slot-taken']).toBeGreaterThan(0);
    expect(seen.rejected).toBeGreaterThan(0);
  });
});
