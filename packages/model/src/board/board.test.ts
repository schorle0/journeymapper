import { describe, expect, it } from 'vitest';

import { derivedId } from '../ids-derived.js';
import {
  deepFreeze,
  emptyJourneySnapshot,
  fixedActor,
  fixtureId,
  IDS,
  mustApplyAll,
  smallJourneySnapshot,
} from '../testing/index.js';
import type {
  Actor,
  BoardNarrative,
  Branch,
  Command,
  Decision,
  GapLabel,
  Id,
  Investigation,
  JourneySnapshot,
  Metric,
  Outcome,
  Proposal,
  Version,
  WorkspaceState,
} from '../types.js';
import { boardData } from './board.js';
import type { BoardData, BoardInput } from './board.js';

// Unit tests for the board page's data (DECISION-CONTRACT 2.7, B62): one workspace with versions,
// branches of every status, proposals, decisions, investigations, labels and a narrative, and the
// board it should make, field by field.

const S = IDS.stages;
const E = IDS.elements;
const JOURNEY = IDS.journey;
const OTHER_JOURNEY = fixtureId(3);
const V1 = fixtureId(500);
const V2 = fixtureId(501);
const MISSING_VERSION = fixtureId(599);

const assistant: Actor = { kind: 'assistant', client: 'claude-code' };
const personId = fixedActor.kind === 'person' ? fixedActor.userId : '';

// --- Builders ----------------------------------------------------------------------------------

const metricId = (n: number): Id => fixtureId(1100 + n);
const outcomeId = (n: number): Id => fixtureId(1200 + n);
const branchId = (n: number): Id => fixtureId(600 + n);
const proposalId = (n: number): Id => fixtureId(700 + n);
const decisionId = (n: number): Id => fixtureId(800 + n);
const investigationId = (n: number): Id => fixtureId(900 + n);

function metricOf(n: number, overrides: Partial<Metric> = {}): Metric {
  return {
    id: metricId(n),
    name: `Metric ${n}`,
    unit: 'days',
    source: 'manual',
    synthetic: false,
    series: [],
    ...overrides,
  };
}

function outcomeOf(
  n: number,
  stageId: Id,
  level: Outcome['level'],
  metricIds: readonly Id[],
): Outcome {
  return { id: outcomeId(n), stageId, level, statement: `Outcome ${n}`, metricIds: [...metricIds] };
}

/** The small journey with these outcomes added. */
function withOutcomes(outcomes: readonly Outcome[], gapThreshold = 3): JourneySnapshot {
  const snapshot = mustApplyAll(
    smallJourneySnapshot,
    outcomes.map((outcome): Command => ({ type: 'addOutcome', outcome })),
  );
  return deepFreeze({ ...snapshot, journey: { ...snapshot.journey, gapThreshold } });
}

function versionOf(id: Id, number: number, snapshot: JourneySnapshot): Version {
  return {
    id,
    journeyId: JOURNEY,
    number,
    snapshot,
    note: `Version ${number}`,
    releasedAt: `2026-10-${String(10 + number).padStart(2, '0')}T08:00:00.000Z`,
  };
}

function stateOf(
  draft: JourneySnapshot,
  metrics: readonly Metric[],
  versions: readonly Version[],
): WorkspaceState {
  const otherDraft: JourneySnapshot = {
    ...emptyJourneySnapshot,
    journey: { ...emptyJourneySnapshot.journey, id: OTHER_JOURNEY, name: 'Other journey' },
  };
  return {
    services: {
      [IDS.service]: {
        id: IDS.service,
        name: 'Older people’s services',
        audience: 'Older people and their carers',
        journeyIds: [JOURNEY, OTHER_JOURNEY],
      },
    },
    journeys: {
      [JOURNEY]: {
        draft,
        records: { evidence: {}, metrics: Object.fromEntries(metrics.map((m) => [m.id, m])) },
      },
      [OTHER_JOURNEY]: { draft: otherDraft, records: { evidence: {}, metrics: {} } },
    },
    versions: Object.fromEntries(versions.map((version) => [version.id, version])),
  };
}

/** A workspace whose draft and official version (version 2) are both this snapshot. */
function releasedAs(snapshot: JourneySnapshot): WorkspaceState {
  return stateOf(snapshot, METRICS, [versionOf(V2, 2, snapshot)]);
}

const retitle = (elementId: Id, title: string): Command => ({
  type: 'updateElement',
  elementId,
  patch: { title },
});

/** A branch with id `600 + n`, created at `n` minutes past nine on the 18th. */
function branchOf(
  n: number,
  role: string,
  status: Branch['status'],
  commands: readonly Command[],
  overrides: Partial<Branch> = {},
): Branch {
  return {
    id: branchId(n),
    journeyId: JOURNEY,
    baseVersionId: V2,
    author: fixedActor,
    authorRole: role,
    showName: false,
    account: { text: `Account ${n}` },
    commands: [...commands],
    status,
    createdAt: `2026-10-18T09:${String(n).padStart(2, '0')}:00.000Z`,
    ...overrides,
  };
}

const NO_IMPACT: Proposal['impact'] = {
  stagesTouched: [],
  elementsTouched: [],
  rolesTouched: [],
  agentsTouched: [],
  outcomesTouched: [],
  lintAfter: [],
  conflicts: [],
};

function proposalOf(
  n: number,
  source: Proposal['source'],
  createdAt: string,
  overrides: Partial<Proposal> = {},
): Proposal {
  return {
    id: proposalId(n),
    journeyId: JOURNEY,
    baseVersionId: V2,
    title: `Proposal ${n}`,
    source,
    commands: [],
    rationale: 'The accounts agree.',
    evidenceIds: [],
    impact: NO_IMPACT,
    status: 'open',
    createdAt,
    ...overrides,
  };
}

const branchesSource = (...numbers: number[]): Proposal['source'] => ({
  kind: 'branches',
  branchIds: numbers.map(branchId),
});

function decisionOf(
  n: number,
  proposal: number,
  outcome: Decision['outcome'],
  decidedAt: string,
  overrides: Partial<Decision> = {},
): Decision {
  return {
    id: decisionId(n),
    proposalId: proposalId(proposal),
    outcome,
    rationale: `Why ${n}`,
    decidedBy: [personId],
    loop: 'double',
    decidedAt,
    ...overrides,
  };
}

function investigationOf(
  n: number,
  status: Investigation['status'],
  openedAt: string,
  overrides: Partial<Investigation> = {},
): Investigation {
  return {
    id: investigationId(n),
    journeyId: JOURNEY,
    hypothesis: `Hypothesis ${n}`,
    ownerRole: 'Pharmacist',
    status,
    openedAt,
    ...overrides,
  };
}

/** The id `computeGaps` gives a gap with this key on the journey. */
const gapId = (key: string): Id => derivedId(`gap:${JOURNEY}:${key}`);
const differs = (elementId: Id): Id => gapId(`differs:${elementId}`);

// --- The workspace -----------------------------------------------------------------------------

const P = {
  noDataPerson: 3,
  latestOnly: 4,
  onTarget: 1,
  offTarget: 2,
  business: 5,
  expensive: 6,
  operations: 7,
  draftOnly: 8,
  absent: 9,
};

const METRICS: Metric[] = [
  metricOf(P.onTarget, {
    name: 'Time to first visit',
    series: [
      { at: '2026-10-01T09:00:00.000Z', value: 2 },
      { at: '2026-09-01T09:00:00.000Z', value: 5 },
    ],
    threshold: { op: '<', value: 3 },
  }),
  metricOf(P.offTarget, {
    name: 'Readmissions',
    unit: '%',
    synthetic: true,
    series: [{ at: '2026-10-02T09:00:00.000Z', value: 12 }],
    threshold: { op: '<', value: 10 },
  }),
  metricOf(P.noDataPerson, { name: 'Calls answered', unit: 'calls' }),
  metricOf(P.latestOnly, {
    name: 'Family told',
    unit: 'families',
    series: [{ at: '2026-10-03T09:00:00.000Z', value: 40 }],
  }),
  metricOf(P.business, {
    name: 'Satisfaction',
    unit: 'score',
    series: [{ at: '2026-10-04T09:00:00.000Z', value: 8 }],
    threshold: { op: '>', value: 7 },
  }),
  metricOf(P.expensive, {
    name: 'Cost per discharge',
    unit: 'GBP',
    series: [{ at: '2026-10-05T09:00:00.000Z', value: 450 }],
    threshold: { op: '<', value: 400 },
  }),
  metricOf(P.operations, {
    name: 'Letters out in an hour',
    unit: '%',
    series: [{ at: '2026-10-06T09:00:00.000Z', value: 70 }],
    threshold: { op: '>', value: 80 },
  }),
  metricOf(P.draftOnly, { name: 'Calls in the draft' }),
];

/**
 * The official version's outcomes. Person, in stage order then id: Arrive 1201 [Time to first
 * visit], Arrive 1202 [a metric with no record, Calls answered], Assess 1203 [Time to first visit
 * again, Family told], Go home 1204 [Readmissions]. The first three are taken. Business: Assess
 * 1211 [Readmissions again], Go home 1212 [Cost per discharge, Satisfaction, Time to first visit]:
 * the first three are taken. Operations: Arrive 1220 [Letters out in an hour], which is left out.
 */
const OFFICIAL_OUTCOMES: Outcome[] = [
  outcomeOf(4, S.goHome, 'person', [metricId(P.offTarget)]),
  outcomeOf(2, S.arrive, 'person', [metricId(P.absent), metricId(P.noDataPerson)]),
  outcomeOf(3, S.assess, 'person', [metricId(P.onTarget), metricId(P.latestOnly)]),
  outcomeOf(1, S.arrive, 'person', [metricId(P.onTarget)]),
  outcomeOf(12, S.goHome, 'business', [
    metricId(P.expensive),
    metricId(P.business),
    metricId(P.onTarget),
  ]),
  outcomeOf(11, S.assess, 'business', [metricId(P.offTarget)]),
  outcomeOf(20, S.arrive, 'operations', [metricId(P.operations)]),
];

/** The draft has one more person outcome, first in stage order, that the official version lacks. */
const DRAFT_OUTCOME = outcomeOf(0, S.arrive, 'person', [metricId(P.draftOnly)]);

const OFFICIAL_SNAPSHOT = withOutcomes(OFFICIAL_OUTCOMES, 2);
const DRAFT_SNAPSHOT = withOutcomes([...OFFICIAL_OUTCOMES, DRAFT_OUTCOME], 2);
const V1_SNAPSHOT = deepFreeze(smallJourneySnapshot);

const VERSION_1 = versionOf(V1, 1, V1_SNAPSHOT);
const VERSION_2: Version = { ...versionOf(V2, 2, OFFICIAL_SNAPSHOT), decisionId: decisionId(1) };

const STATE: WorkspaceState = deepFreeze(stateOf(DRAFT_SNAPSHOT, METRICS, [VERSION_1, VERSION_2]));

/**
 * The branches. Counted: 1 and 2 and 13 (proposed), 12 (shared). Not counted: merged, private,
 * draft, declined and pending ones; one on version 1; one of another journey; one whose commands
 * don't apply.
 */
const BRANCHES: Branch[] = [
  branchOf(1, 'Community nurse', 'proposed', [
    retitle(E.arriveOnWard, 'Reach the ward'),
    retitle(E.admissionCheck, 'Check in'),
    retitle(E.assessFrailty, 'Fit to go home?'),
    retitle(E.bookTransport, 'Order transport'),
    retitle(E.leaveWard, 'Depart'),
  ]),
  branchOf(2, 'GP', 'proposed', [retitle(E.admissionCheck, 'Sign in')]),
  branchOf(3, 'Pharmacist', 'merged', [retitle(E.leaveWard, 'Go')]),
  branchOf(4, 'Porter', 'private', [retitle(E.leaveWard, 'Go')]),
  branchOf(5, 'Home carer', 'shared', [retitle(E.leaveWard, 'Go')], { baseVersionId: V1 }),
  branchOf(6, 'Other', 'shared', [retitle(E.leaveWard, 'Go')], { journeyId: OTHER_JOURNEY }),
  branchOf(7, 'Receptionist', 'draft', [retitle(E.leaveWard, 'Go')]),
  branchOf(8, 'Dietitian', 'declined', [retitle(E.leaveWard, 'Go')]),
  branchOf(9, 'Chaplain', 'pending', [retitle(E.leaveWard, 'Go')]),
  branchOf(10, 'Broken', 'shared', [{ type: 'removeElement', elementId: fixtureId(9999) }]),
  branchOf(12, 'Ward clerk', 'shared', [retitle(E.draftLetter, 'Write the letter')]),
  branchOf(13, 'Social worker', 'proposed', [retitle(E.arriveOnWard, 'Come onto the ward')]),
];

/**
 * Open on this journey: 1 (two branches, 18th), 2 (one branch, 17th), 3 (the assistant's, 15th,
 * with an open investigation) and 4 (a person's, 16th). In inbox order: 1, 2, 3, 4.
 */
const PROPOSALS: Proposal[] = [
  proposalOf(1, branchesSource(1, 13), '2026-10-18T09:00:00.000Z'),
  proposalOf(2, branchesSource(2), '2026-10-17T09:00:00.000Z'),
  proposalOf(3, { kind: 'assistant' }, '2026-10-15T09:00:00.000Z'),
  proposalOf(4, { kind: 'person', userId: personId }, '2026-10-16T09:00:00.000Z'),
  // Decided: 11 merged (and once investigated), 12 declined, 13 merged without a known version,
  // 14 and 15 declined at one moment.
  proposalOf(11, branchesSource(14), '2026-10-01T09:00:00.000Z', { status: 'decided' }),
  proposalOf(12, { kind: 'assistant' }, '2026-10-02T09:00:00.000Z', { status: 'decided' }),
  proposalOf(13, { kind: 'assistant' }, '2026-10-03T09:00:00.000Z', { status: 'decided' }),
  proposalOf(14, { kind: 'assistant' }, '2026-10-04T09:00:00.000Z', { status: 'decided' }),
  proposalOf(15, { kind: 'assistant' }, '2026-10-05T09:00:00.000Z', { status: 'decided' }),
  // Another journey's: three branches, so it would head the inbox if it were let in.
  proposalOf(21, branchesSource(6, 7, 8), '2026-10-01T09:00:00.000Z', { journeyId: OTHER_JOURNEY }),
  proposalOf(22, { kind: 'assistant' }, '2026-10-02T09:00:00.000Z', {
    journeyId: OTHER_JOURNEY,
    status: 'decided',
  }),
];

const INVESTIGATIONS: Investigation[] = [
  investigationOf(1, 'open', '2026-10-19T09:00:00.000Z', { dueAt: '2026-11-10T00:00:00.000Z' }),
  investigationOf(2, 'reporting', '2026-10-18T09:00:00.000Z', {
    dueAt: '2026-11-03T00:00:00.000Z',
  }),
  investigationOf(3, 'open', '2026-10-17T09:00:00.000Z'),
  investigationOf(4, 'reporting', '2026-10-19T09:00:00.000Z'),
  investigationOf(5, 'closed', '2026-10-16T09:00:00.000Z', { dueAt: '2026-10-30T00:00:00.000Z' }),
  investigationOf(6, 'open', '2026-10-16T09:00:00.000Z', { journeyId: OTHER_JOURNEY }),
  // Two with the same due date and opening time as each other: the id breaks the tie.
  investigationOf(8, 'open', '2026-10-19T09:00:00.000Z', { dueAt: '2026-11-03T00:00:00.000Z' }),
  investigationOf(7, 'open', '2026-10-19T09:00:00.000Z', { dueAt: '2026-11-03T00:00:00.000Z' }),
];

/**
 * Seven decisions on this journey's proposals. Newest first: 3 (the 16th), 6 and 5 (both the
 * 15th, so by id, the greater first), 1 (the 14th), 4 (the 13th); then 2 and 0 are cut.
 */
const DECISIONS: Decision[] = [
  decisionOf(0, 11, 'investigate', '2026-10-10T09:00:00.000Z', {
    investigationId: investigationId(5),
  }),
  decisionOf(1, 11, 'merge', '2026-10-14T09:00:00.000Z', { versionId: V2 }),
  decisionOf(2, 12, 'decline', '2026-10-12T09:00:00.000Z'),
  decisionOf(3, 3, 'investigate', '2026-10-16T09:00:00.000Z', {
    investigationId: investigationId(1),
  }),
  decisionOf(4, 13, 'merge', '2026-10-13T09:00:00.000Z', { versionId: MISSING_VERSION }),
  decisionOf(5, 14, 'decline', '2026-10-15T09:00:00.000Z'),
  decisionOf(6, 15, 'decline', '2026-10-15T09:00:00.000Z'),
  // Another journey's proposal, and a proposal nobody has: both newer than all of the above.
  decisionOf(7, 22, 'merge', '2026-10-20T09:00:00.000Z', { versionId: V2 }),
  decisionOf(8, 99, 'decline', '2026-10-21T09:00:00.000Z'),
];

const NARRATIVE: BoardNarrative = {
  journeyId: JOURNEY,
  text: 'Three people say the same thing about the first call.',
  author: assistant,
  writtenAt: '2026-10-20T07:00:00.000Z',
};

function labelOf(gap: Id, label: string, overrides: Partial<GapLabel> = {}): GapLabel {
  return {
    gapId: gap,
    journeyId: JOURNEY,
    label,
    author: assistant,
    labelledAt: '2026-10-20T06:00:00.000Z',
    ...overrides,
  };
}

const LABELS: GapLabel[] = [
  labelOf(differs(E.admissionCheck), 'Handover'),
  labelOf(differs(E.arriveOnWard), 'Handover'),
  // Another journey's label on the same gap id, newer: it must not win.
  labelOf(differs(E.admissionCheck), 'Wrong journey', {
    journeyId: OTHER_JOURNEY,
    labelledAt: '2026-10-21T06:00:00.000Z',
  }),
];

const INPUT: BoardInput = deepFreeze({
  state: STATE,
  journeyId: JOURNEY,
  branches: BRANCHES,
  proposals: PROPOSALS,
  decisions: DECISIONS,
  investigations: INVESTIGATIONS,
  narrative: NARRATIVE,
  labels: LABELS,
});

function boardOf(input: BoardInput = INPUT): BoardData {
  const result = boardData(input);
  if (!result.ok) {
    throw new Error(`boardData failed: ${result.error.code}. ${result.error.message}`);
  }
  return result.board;
}

// --- The tests ---------------------------------------------------------------------------------

describe('boardData', () => {
  describe('the journey and the official version', () => {
    it('names the journey, its service and the official version', () => {
      const board = boardOf();

      expect(board.journey).toStrictEqual({
        id: JOURNEY,
        name: 'Hospital discharge',
        serviceName: 'Older people’s services',
      });
      expect(board.official).toStrictEqual({
        id: V2,
        number: 2,
        releasedAt: VERSION_2.releasedAt,
      });
    });

    it('passes the narrative through', () => {
      expect(boardOf().narrative).toBe(NARRATIVE);
      expect(boardOf({ ...INPUT, narrative: null }).narrative).toBeNull();
    });

    it('says NOT_FOUND for a journey the workspace does not have', () => {
      const missing = fixtureId(404);

      expect(boardData({ ...INPUT, journeyId: missing })).toStrictEqual({
        ok: false,
        error: {
          code: 'NOT_FOUND',
          message: `There is no journey with the id ${missing}. Check the id and send the command again.`,
        },
      });
    });

    it('does not take a name like constructor for a journey', () => {
      const result = boardData({ ...INPUT, journeyId: 'constructor' });

      expect(result.ok).toBe(false);
    });
  });

  describe('metrics', () => {
    it('takes the first three of each of people and the business, in stage order then outcome id', () => {
      const { person, business } = boardOf().metrics;

      expect(person.map((metric) => metric.name)).toStrictEqual([
        'Time to first visit',
        'Calls answered',
        'Family told',
      ]);
      expect(business.map((metric) => metric.name)).toStrictEqual([
        'Readmissions',
        'Cost per discharge',
        'Satisfaction',
      ]);
    });

    it('gives each metric its outcome, stage and health, with latest and threshold only when it has them', () => {
      const { person, business } = boardOf().metrics;

      expect(person).toStrictEqual([
        {
          metricId: metricId(P.onTarget),
          name: 'Time to first visit',
          unit: 'days',
          synthetic: false,
          outcome: 'Outcome 1',
          stageName: 'Arrive',
          status: 'on-target',
          latest: { at: '2026-10-01T09:00:00.000Z', value: 2 },
          threshold: { op: '<', value: 3 },
        },
        {
          metricId: metricId(P.noDataPerson),
          name: 'Calls answered',
          unit: 'calls',
          synthetic: false,
          outcome: 'Outcome 2',
          stageName: 'Arrive',
          status: 'unknown',
        },
        {
          metricId: metricId(P.latestOnly),
          name: 'Family told',
          unit: 'families',
          synthetic: false,
          outcome: 'Outcome 3',
          stageName: 'Assess',
          status: 'unknown',
          latest: { at: '2026-10-03T09:00:00.000Z', value: 40 },
        },
      ]);
      expect(business).toStrictEqual([
        {
          metricId: metricId(P.offTarget),
          name: 'Readmissions',
          unit: '%',
          synthetic: true,
          outcome: 'Outcome 11',
          stageName: 'Assess',
          status: 'off-target',
          latest: { at: '2026-10-02T09:00:00.000Z', value: 12 },
          threshold: { op: '<', value: 10 },
        },
        {
          metricId: metricId(P.expensive),
          name: 'Cost per discharge',
          unit: 'GBP',
          synthetic: false,
          outcome: 'Outcome 12',
          stageName: 'Go home',
          status: 'off-target',
          latest: { at: '2026-10-05T09:00:00.000Z', value: 450 },
          threshold: { op: '<', value: 400 },
        },
        {
          metricId: metricId(P.business),
          name: 'Satisfaction',
          unit: 'score',
          synthetic: false,
          outcome: 'Outcome 12',
          stageName: 'Go home',
          status: 'on-target',
          latest: { at: '2026-10-04T09:00:00.000Z', value: 8 },
          threshold: { op: '>', value: 7 },
        },
      ]);
    });

    it('leaves latest and threshold out when absent, rather than holding undefined', () => {
      const [, noData] = boardOf().metrics.person;

      expect(noData && Object.keys(noData).sort()).toStrictEqual([
        'metricId',
        'name',
        'outcome',
        'stageName',
        'status',
        'synthetic',
        'unit',
      ]);
    });

    it('takes a metric once, under the first outcome that names it', () => {
      // "Time to first visit" is named again by the Assess outcome, after the Arrive one.
      const names = boardOf().metrics.person.map((metric) => metric.metricId);

      expect(new Set(names).size).toBe(names.length);
      expect(boardOf().metrics.person[0]?.outcome).toBe('Outcome 1');
    });

    it('skips a metric id that has no record, and keeps counting', () => {
      // Outcome 2 lists an absent metric first; its next one is still taken.
      expect(boardOf().metrics.person.map((metric) => metric.name)).toContain('Calls answered');
    });

    it('leaves out operations outcomes', () => {
      const { person, business } = boardOf().metrics;

      expect([...person, ...business].map((metric) => metric.metricId)).not.toContain(
        metricId(P.operations),
      );
    });

    it('shows a metric that a person outcome and a business outcome both name at both levels', () => {
      const snapshot = withOutcomes([
        outcomeOf(1, S.arrive, 'person', [metricId(P.business)]),
        outcomeOf(2, S.assess, 'business', [metricId(P.business)]),
      ]);
      const board = boardOf({ ...INPUT, state: releasedAs(snapshot) });

      expect(board.metrics.person.map((metric) => [metric.name, metric.outcome])).toStrictEqual([
        ['Satisfaction', 'Outcome 1'],
      ]);
      expect(board.metrics.business.map((metric) => [metric.name, metric.outcome])).toStrictEqual([
        ['Satisfaction', 'Outcome 2'],
      ]);
    });

    it('shows fewer than three when there are fewer', () => {
      const snapshot = withOutcomes([
        outcomeOf(1, S.arrive, 'person', [metricId(P.onTarget), metricId(P.absent)]),
        outcomeOf(2, S.arrive, 'operations', [metricId(P.operations)]),
      ]);
      const board = boardOf({ ...INPUT, state: releasedAs(snapshot) });

      expect(board.metrics.person.map((metric) => metric.name)).toStrictEqual([
        'Time to first visit',
      ]);
      expect(board.metrics.business).toStrictEqual([]);
    });

    it('shows none for a journey with no outcomes', () => {
      const board = boardOf({ ...INPUT, state: releasedAs(smallJourneySnapshot) });

      expect(board.metrics).toStrictEqual({ person: [], business: [] });
    });

    it('reads the official version, not the draft, when there is one', () => {
      const names = boardOf().metrics.person.map((metric) => metric.name);

      expect(names).not.toContain('Calls in the draft');
    });

    it('takes the stage’s order from the stage, not from the outcome’s place in the list', () => {
      // OFFICIAL_OUTCOMES lists the Go home outcome first and the Arrive ones after it.
      expect(OFFICIAL_OUTCOMES[0]?.stageId).toBe(S.goHome);
      expect(boardOf().metrics.person[0]?.stageName).toBe('Arrive');
    });
  });

  describe('with no official version', () => {
    const noOfficial: BoardInput = deepFreeze({
      ...INPUT,
      state: stateOf(DRAFT_SNAPSHOT, METRICS, []),
    });

    it('has no official version', () => {
      expect(boardOf(noOfficial).official).toBeNull();
    });

    it('takes its metrics from the draft', () => {
      const names = boardOf(noOfficial).metrics.person.map((metric) => metric.name);

      // The draft's own Arrive outcome 1200 comes first.
      expect(names).toStrictEqual(['Calls in the draft', 'Time to first visit', 'Calls answered']);
    });

    it('has no gaps, whatever the branches say', () => {
      const board = boardOf(noOfficial);

      expect(board.gaps).toStrictEqual([]);
      expect(board.gapCount).toBe(0);
    });

    it('still reports the rest of the flow', () => {
      const board = boardOf(noOfficial);

      expect(board.waiting).toHaveLength(4);
      expect(board.investigations).toHaveLength(6);
      expect(board.lastDecisions).toHaveLength(5);
    });
  });

  describe('gaps', () => {
    it('lists the top five of the shared and proposed branches’ gaps, and counts them all', () => {
      const board = boardOf();

      expect(board.gapCount).toBe(6);
      expect(board.gaps).toHaveLength(5);
    });

    it('describes each gap with its roles, threshold, proposals and label', () => {
      const { gaps } = boardOf();

      expect(gaps).toStrictEqual([
        {
          gap: {
            id: differs(E.arriveOnWard),
            journeyId: JOURNEY,
            stageId: S.arrive,
            elementId: E.arriveOnWard,
            kind: 'differs',
            branchIds: [branchId(1), branchId(13)],
          },
          stageName: 'Arrive',
          title: 'Arrive on the ward',
          roles: ['Community nurse', 'Social worker'],
          reachedThreshold: true,
          proposalIds: [proposalId(1)],
          label: 'Handover',
        },
        {
          gap: {
            id: differs(E.admissionCheck),
            journeyId: JOURNEY,
            stageId: S.arrive,
            elementId: E.admissionCheck,
            kind: 'differs',
            branchIds: [branchId(1), branchId(2)],
          },
          stageName: 'Arrive',
          title: 'Admission check',
          roles: ['Community nurse', 'GP'],
          reachedThreshold: true,
          // Proposal 2 is older than proposal 1.
          proposalIds: [proposalId(2), proposalId(1)],
          label: 'Handover',
        },
        {
          gap: {
            id: differs(E.assessFrailty),
            journeyId: JOURNEY,
            stageId: S.assess,
            elementId: E.assessFrailty,
            kind: 'differs',
            branchIds: [branchId(1)],
          },
          stageName: 'Assess',
          title: 'Ready to go home?',
          roles: ['Community nurse'],
          reachedThreshold: false,
          proposalIds: [proposalId(1)],
        },
        {
          gap: {
            id: differs(E.bookTransport),
            journeyId: JOURNEY,
            stageId: S.assess,
            elementId: E.bookTransport,
            kind: 'differs',
            branchIds: [branchId(1)],
          },
          stageName: 'Assess',
          title: 'Book transport',
          roles: ['Community nurse'],
          reachedThreshold: false,
          proposalIds: [proposalId(1)],
        },
        {
          gap: {
            id: differs(E.draftLetter),
            journeyId: JOURNEY,
            stageId: S.assess,
            elementId: E.draftLetter,
            kind: 'differs',
            branchIds: [branchId(12)],
          },
          stageName: 'Assess',
          title: 'Draft the discharge letter',
          roles: ['Ward clerk'],
          reachedThreshold: false,
        },
      ]);
    });

    it('leaves proposalIds and label out of a gap that has none', () => {
      const last = boardOf().gaps.at(-1);

      expect(last && 'proposalIds' in last).toBe(false);
      expect(last && 'label' in last).toBe(false);
    });

    it('does not count merged, declined, private, draft or pending branches, branches on an older version, or another journey’s', () => {
      // Branches 3 to 10 all retitle "Leave the ward", and none of them counts. Without branch 12
      // there are five gaps, the last of them "Leave the ward" with branch 1 alone behind it.
      const board = boardOf({
        ...INPUT,
        branches: BRANCHES.filter((branch) => branch.id !== branchId(12)),
      });
      const last = board.gaps.at(-1);

      expect(board.gapCount).toBe(5);
      expect(last?.gap.elementId).toBe(E.leaveWard);
      expect(last?.gap.branchIds).toStrictEqual([branchId(1)]);
      expect(last?.roles).toStrictEqual(['Community nurse']);
    });

    it('counts shared branches as well as proposed ones', () => {
      const shared = boardOf({
        ...INPUT,
        branches: BRANCHES.filter((branch) => branch.id === branchId(12)),
      });

      expect(shared.gapCount).toBe(1);
      expect(shared.gaps[0]?.gap.branchIds).toStrictEqual([branchId(12)]);
    });

    it('leaves out a branch whose state cannot be worked out', () => {
      // Branch 10 is shared on the official version but removes an element that isn't there.
      const without = boardOf({
        ...INPUT,
        branches: BRANCHES.filter((branch) => branch.id !== branchId(10)),
      });

      expect(boardOf().gaps).toStrictEqual(without.gaps);
      expect(boardOf().gapCount).toBe(without.gapCount);
    });

    it('lists all the gaps when there are five or fewer', () => {
      const board = boardOf({
        ...INPUT,
        branches: BRANCHES.filter((branch) => branch.id === branchId(2)),
      });

      expect(board.gaps).toHaveLength(1);
      expect(board.gapCount).toBe(1);
    });

    it('has no gaps when no branch counts', () => {
      const board = boardOf({ ...INPUT, branches: [] });

      expect(board.gaps).toStrictEqual([]);
      expect(board.gapCount).toBe(0);
    });

    it('shows no label from another journey and none for a gap that is not listed', () => {
      const labels = boardOf().gaps.map((view) => view.label);

      expect(labels).toStrictEqual(['Handover', 'Handover', undefined, undefined, undefined]);
    });

    it('ignores another journey’s proposals', () => {
      const board = boardOf({
        ...INPUT,
        proposals: [
          ...PROPOSALS,
          // Names branch 12, behind the Draft letter gap, but belongs to the other journey.
          proposalOf(30, branchesSource(12), '2026-10-01T09:00:00.000Z', {
            journeyId: OTHER_JOURNEY,
          }),
        ],
      });

      expect(board.gaps.at(-1)?.gap.elementId).toBe(E.draftLetter);
      expect(board.gaps.at(-1) && 'proposalIds' in (board.gaps.at(-1) ?? {})).toBe(false);
    });
  });

  describe('investigations', () => {
    it('lists the journey’s open and reporting ones, soonest due first and none due last', () => {
      expect(boardOf().investigations.map(({ id }) => id)).toStrictEqual([
        investigationId(2), // due 3 Nov, opened the 18th
        investigationId(7), // due 3 Nov, opened the 19th, lower id
        investigationId(8), // the same, higher id
        investigationId(1), // due 10 Nov
        investigationId(3), // no due date, opened the 17th
        investigationId(4), // no due date, opened the 19th
      ]);
    });

    it('leaves out closed investigations and other journeys’', () => {
      const ids = boardOf().investigations.map(({ id }) => id);

      expect(ids).not.toContain(investigationId(5));
      expect(ids).not.toContain(investigationId(6));
    });

    it('holds the investigations themselves', () => {
      const [first] = boardOf().investigations;

      expect(first).toBe(INVESTIGATIONS[1]);
    });

    it('is empty when there are none', () => {
      expect(boardOf({ ...INPUT, investigations: [] }).investigations).toStrictEqual([]);
    });
  });

  describe('decisions waiting', () => {
    it('lists the journey’s open proposals in inbox order, each with its state', () => {
      expect(boardOf().waiting).toStrictEqual([
        { proposal: PROPOSALS[0], state: 'waiting' }, // two branches
        { proposal: PROPOSALS[1], state: 'waiting' }, // one branch
        { proposal: PROPOSALS[2], state: 'investigating' }, // none, the 15th: its decision 3 opened investigation 1
        { proposal: PROPOSALS[3], state: 'waiting' }, // none, the 16th
      ]);
    });

    it('leaves out decided proposals and other journeys’', () => {
      const ids = boardOf().waiting.map(({ proposal }) => proposal.id);

      for (const left of [11, 12, 13, 14, 15, 21, 22]) {
        expect(ids).not.toContain(proposalId(left));
      }
    });

    it('goes back to waiting when the investigation is closed', () => {
      const closed = INVESTIGATIONS.map((investigation) =>
        investigation.id === investigationId(1)
          ? { ...investigation, status: 'closed' as const }
          : investigation,
      );
      const states = boardOf({ ...INPUT, investigations: closed }).waiting.map(
        ({ state }) => state,
      );

      expect(states).toStrictEqual(['waiting', 'waiting', 'waiting', 'waiting']);
    });

    it('is empty when nothing is open', () => {
      expect(boardOf({ ...INPUT, proposals: [] }).waiting).toStrictEqual([]);
    });
  });

  describe('last decisions', () => {
    it('lists the five newest decisions on the journey’s proposals, newest first, ties by id descending', () => {
      expect(boardOf().lastDecisions.map(({ decision }) => decision.id)).toStrictEqual([
        decisionId(3),
        decisionId(6),
        decisionId(5),
        decisionId(1),
        decisionId(4),
      ]);
    });

    it('gives each its proposal’s title and the number of the version a merge released', () => {
      expect(boardOf().lastDecisions).toStrictEqual([
        { decision: DECISIONS[3], proposalTitle: 'Proposal 3' },
        { decision: DECISIONS[6], proposalTitle: 'Proposal 15' },
        { decision: DECISIONS[5], proposalTitle: 'Proposal 14' },
        { decision: DECISIONS[1], proposalTitle: 'Proposal 11', versionNumber: 2 },
        // The version it names isn't in the workspace, so there is no number.
        { decision: DECISIONS[4], proposalTitle: 'Proposal 13' },
      ]);
    });

    it('leaves out decisions on another journey’s proposals and on proposals it does not know', () => {
      const ids = boardOf().lastDecisions.map(({ decision }) => decision.id);

      expect(ids).not.toContain(decisionId(7));
      expect(ids).not.toContain(decisionId(8));
    });

    it('shows fewer than five when there are fewer', () => {
      const merge = decisionOf(1, 11, 'merge', '2026-10-14T09:00:00.000Z', { versionId: V2 });
      const board = boardOf({ ...INPUT, decisions: [merge] });

      expect(board.lastDecisions).toStrictEqual([
        { decision: merge, proposalTitle: 'Proposal 11', versionNumber: 2 },
      ]);
    });

    it('has none without decisions', () => {
      expect(boardOf({ ...INPUT, decisions: [] }).lastDecisions).toStrictEqual([]);
    });

    it('needs the decision’s proposal to be in the proposals it is given', () => {
      // Only the first four proposals (all of them open) are given, so only decision 3, on
      // proposal 3, has a proposal to belong to.
      const board = boardOf({ ...INPUT, proposals: PROPOSALS.slice(0, 4) });

      expect(board.lastDecisions.map(({ decision }) => decision.id)).toStrictEqual([decisionId(3)]);
    });
  });

  describe('another journey', () => {
    it('gets its own board, with none of this one’s items', () => {
      const board = boardOf({ ...INPUT, journeyId: OTHER_JOURNEY, narrative: null });

      expect(board.journey).toStrictEqual({
        id: OTHER_JOURNEY,
        name: 'Other journey',
        serviceName: 'Older people’s services',
      });
      expect(board.official).toBeNull();
      expect(board.metrics).toStrictEqual({ person: [], business: [] });
      expect(board.gaps).toStrictEqual([]);
      expect(board.gapCount).toBe(0);
      expect(board.investigations.map(({ id }) => id)).toStrictEqual([investigationId(6)]);
      expect(board.waiting.map(({ proposal }) => proposal.id)).toStrictEqual([proposalId(21)]);
      expect(board.lastDecisions.map(({ decision }) => decision.id)).toStrictEqual([decisionId(7)]);
      // The version number comes from the workspace's versions, whichever journey they are of.
      expect(board.lastDecisions[0]?.versionNumber).toBe(2);
    });
  });

  describe('purity', () => {
    it('gives the same board for the same input, and the input is not changed', () => {
      const before = JSON.stringify(INPUT);
      const first = boardOf();

      // INPUT is deep-frozen, so any change to it would have thrown.
      expect(boardOf()).toStrictEqual(first);
      expect(JSON.stringify(INPUT)).toBe(before);
    });

    it('does not depend on the order of the lists it is given', () => {
      const reversed: BoardInput = {
        ...INPUT,
        branches: [...BRANCHES].reverse(),
        proposals: [...PROPOSALS].reverse(),
        decisions: [...DECISIONS].reverse(),
        investigations: [...INVESTIGATIONS].reverse(),
        labels: [...LABELS].reverse(),
      };

      expect(boardOf(reversed)).toStrictEqual(boardOf());
    });

    it('holds no key set to undefined anywhere', () => {
      const stack: unknown[] = [boardOf()];
      let seen = 0;
      while (stack.length > 0) {
        const value = stack.pop();
        if (typeof value === 'object' && value !== null) {
          for (const item of Object.values(value)) {
            expect(item).not.toBeUndefined();
            stack.push(item);
            seen += 1;
          }
        }
      }
      expect(seen).toBeGreaterThan(100);
    });
  });
});
