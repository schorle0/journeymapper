import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { sortProposals } from '../decisions/inbox.js';
import {
  arbIntents,
  deepFreeze,
  detailedJourneySnapshot,
  FIXED_AT,
  fixedActor,
  fixtureId,
  IDS,
  RICH_IDS,
  richJourneySnapshot,
  runIntents,
} from '../testing/index.js';
import type { Intent } from '../testing/index.js';
import type {
  Actor,
  BoardNarrative,
  Branch,
  Decision,
  GapLabel,
  Id,
  Investigation,
  Metric,
  Proposal,
  Version,
  WorkspaceState,
} from '../types.js';
import { boardData } from './board.js';
import type { BoardData, BoardInput } from './board.js';

// Property tests for the board (DECISION-CONTRACT 8): `boardData` is deterministic, doesn't depend
// on the order of the lists it is given, never changes its input, and keeps to the limits and
// orders of contract 2.7. Each run builds a workspace on the rich fixture journey, with branches
// that are the result of random intents, and a random decision flow around them.

const RUNS = { numRuns: 150 };
/** Each property builds branches from random intents, so it gets a generous limit. */
const TIMEOUT_MS = 60_000;

const OTHER_JOURNEY = fixtureId(3);
const V1 = fixtureId(500);
const V2 = fixtureId(501);
const assistant: Actor = { kind: 'assistant', client: 'claude-code' };
const personId = fixedActor.kind === 'person' ? fixedActor.userId : '';

const STATUSES: readonly Branch['status'][] = [
  'shared',
  'shared',
  'proposed',
  'proposed',
  'private',
  'draft',
  'pending',
  'merged',
  'declined',
];
const NO_IMPACT: Proposal['impact'] = {
  stagesTouched: [],
  elementsTouched: [],
  rolesTouched: [],
  agentsTouched: [],
  outcomesTouched: [],
  lintAfter: [],
  conflicts: [],
};
/** The metrics the rich journey's outcomes name. */
const METRIC_IDS: readonly Id[] = [
  RICH_IDS.metrics.delays,
  RICH_IDS.metrics.readmissions,
  RICH_IDS.metrics.satisfaction,
];

// --- The scenario ------------------------------------------------------------------------------

interface Spec {
  withOfficial: boolean;
  branches: {
    intents: Intent[];
    status: Branch['status'];
    older: boolean;
    elsewhere: boolean;
    minute: number;
  }[];
  proposals: {
    status: Proposal['status'];
    source: 'branches' | 'assistant' | 'person';
    picks: number[];
    elsewhere: boolean;
    minute: number;
  }[];
  decisions: {
    proposal: number;
    outcome: Decision['outcome'];
    minute: number;
    version: 'none' | 'official' | 'older' | 'missing';
    investigation: number;
  }[];
  investigations: {
    status: Investigation['status'];
    due: number;
    minute: number;
    elsewhere: boolean;
  }[];
  metrics: {
    present: boolean;
    values: number[];
    threshold: { op: '<' | '>'; value: number } | null;
  }[];
  labelPicks: number[];
  narrative: boolean;
  keys: number[];
}

const arbSpec: fc.Arbitrary<Spec> = fc.record({
  withOfficial: fc.constantFrom(true, true, true, false),
  branches: fc.array(
    fc.record({
      intents: arbIntents({ maxLength: 10 }),
      status: fc.constantFrom(...STATUSES),
      older: fc.constantFrom(false, false, false, true),
      elsewhere: fc.constantFrom(false, false, false, true),
      minute: fc.nat({ max: 3 }),
    }),
    { minLength: 1, maxLength: 5 },
  ),
  proposals: fc.array(
    fc.record({
      status: fc.constantFrom<Proposal['status']>('open', 'open', 'decided'),
      source: fc.constantFrom<'branches' | 'assistant' | 'person'>(
        'branches',
        'branches',
        'assistant',
        'person',
      ),
      picks: fc.array(fc.nat({ max: 20 }), { minLength: 1, maxLength: 4 }),
      elsewhere: fc.constantFrom(false, false, false, true),
      minute: fc.nat({ max: 3 }),
    }),
    { maxLength: 7 },
  ),
  decisions: fc.array(
    fc.record({
      proposal: fc.nat({ max: 8 }), // past the last proposal: a decision nobody's proposal owns
      outcome: fc.constantFrom<Decision['outcome']>('merge', 'decline', 'investigate'),
      minute: fc.nat({ max: 3 }),
      version: fc.constantFrom<'none' | 'official' | 'older' | 'missing'>(
        'none',
        'official',
        'older',
        'missing',
      ),
      investigation: fc.nat({ max: 8 }),
    }),
    { maxLength: 9 },
  ),
  investigations: fc.array(
    fc.record({
      status: fc.constantFrom<Investigation['status']>('open', 'reporting', 'closed'),
      due: fc.nat({ max: 3 }), // 0: no due date
      minute: fc.nat({ max: 3 }),
      elsewhere: fc.constantFrom(false, false, false, true),
    }),
    { maxLength: 8 },
  ),
  metrics: fc.array(
    fc.record({
      present: fc.constantFrom(true, true, false),
      values: fc.array(fc.integer({ min: 0, max: 20 }), { maxLength: 2 }),
      threshold: fc.option(
        fc.record({
          op: fc.constantFrom<'<' | '>'>('<', '>'),
          value: fc.integer({ min: 0, max: 20 }),
        }),
        { nil: null },
      ),
    }),
    { minLength: METRIC_IDS.length, maxLength: METRIC_IDS.length },
  ),
  labelPicks: fc.array(fc.nat({ max: 20 }), { maxLength: 4 }),
  narrative: fc.boolean(),
  keys: fc.array(fc.nat(), { minLength: 4, maxLength: 9 }),
});

interface Scenario {
  input: BoardInput;
  keys: number[];
  withOfficial: boolean;
}

const at = (day: number, minute: number): string =>
  `2026-10-${String(day).padStart(2, '0')}T09:0${minute}:00.000Z`;

function build(spec: Spec): Scenario {
  const official: Version = {
    id: V2,
    journeyId: IDS.journey,
    number: 2,
    snapshot: richJourneySnapshot,
    note: 'Version 2',
    releasedAt: at(12, 0),
    decisionId: fixtureId(800),
  };
  const older: Version = {
    id: V1,
    journeyId: IDS.journey,
    number: 1,
    snapshot: detailedJourneySnapshot,
    note: 'Version 1',
    releasedAt: at(11, 0),
  };
  const metrics: Metric[] = spec.metrics.flatMap(({ present, values, threshold }, index) => {
    const id = METRIC_IDS[index];
    return present && id !== undefined
      ? [
          {
            id,
            name: `Metric ${index}`,
            unit: 'days',
            source: 'manual' as const,
            synthetic: index === 0,
            series: values.map((value, point) => ({ at: at(1 + point, 0), value })),
            ...(threshold === null ? {} : { threshold }),
          },
        ]
      : [];
  });
  const state: WorkspaceState = {
    services: {
      [IDS.service]: {
        id: IDS.service,
        name: 'Older people’s services',
        audience: 'Older people',
        journeyIds: [IDS.journey],
      },
    },
    journeys: {
      [IDS.journey]: {
        draft: richJourneySnapshot,
        records: { evidence: {}, metrics: Object.fromEntries(metrics.map((m) => [m.id, m])) },
      },
    },
    versions: spec.withOfficial ? { [V1]: older, [V2]: official } : {},
  };

  const branches = spec.branches.map((branch, index): Branch => {
    const intents = branch.intents.map((intent, step) => ({ ...intent, seed: index * 100 + step }));
    const steps = runIntents(richJourneySnapshot, intents, fixedActor);
    return {
      id: fixtureId(600 + index),
      journeyId: branch.elsewhere ? OTHER_JOURNEY : IDS.journey,
      baseVersionId: branch.older ? V1 : V2,
      author: fixedActor,
      authorRole: `Role ${index}`,
      showName: false,
      account: { text: `Account ${index}` },
      commands: steps.flatMap((step) => (step.result.ok ? [step.command] : [])),
      status: branch.status,
      createdAt: at(18, branch.minute),
    };
  });
  const proposals = spec.proposals.map((p, index): Proposal => {
    const named = p.picks.flatMap((pick) => {
      const branch = branches[pick % branches.length];
      return branch === undefined ? [] : [branch.id];
    });
    return {
      id: fixtureId(700 + index),
      journeyId: p.elsewhere ? OTHER_JOURNEY : IDS.journey,
      baseVersionId: V2,
      title: `Proposal ${index}`,
      source:
        p.source === 'branches'
          ? { kind: 'branches', branchIds: named }
          : p.source === 'assistant'
            ? { kind: 'assistant' }
            : { kind: 'person', userId: personId },
      commands: [],
      rationale: 'Because.',
      evidenceIds: [],
      impact: NO_IMPACT,
      status: p.status,
      createdAt: at(17, p.minute),
    };
  });
  const investigations = spec.investigations.map((i, index): Investigation => ({
    id: fixtureId(900 + index),
    journeyId: i.elsewhere ? OTHER_JOURNEY : IDS.journey,
    hypothesis: `Hypothesis ${index}`,
    ownerRole: 'Pharmacist',
    status: i.status,
    openedAt: at(16, i.minute),
    ...(i.due === 0 ? {} : { dueAt: at(20 + i.due, 0) }),
  }));
  const versionIds: Record<'none' | 'official' | 'older' | 'missing', Id | undefined> = {
    none: undefined,
    official: V2,
    older: V1,
    missing: fixtureId(599),
  };
  const decisions = spec.decisions.map((d, index): Decision => {
    const versionId = versionIds[d.version];
    const investigation = investigations[d.investigation];
    return {
      id: fixtureId(800 + index),
      proposalId: proposals[d.proposal]?.id ?? fixtureId(799),
      outcome: d.outcome,
      rationale: `Why ${index}`,
      decidedBy: [personId],
      loop: 'single',
      decidedAt: at(14, d.minute),
      ...(versionId === undefined ? {} : { versionId }),
      ...(investigation === undefined ? {} : { investigationId: investigation.id }),
    };
  });
  const narrative: BoardNarrative | null = spec.narrative
    ? { journeyId: IDS.journey, text: 'Summary.', author: assistant, writtenAt: FIXED_AT }
    : null;

  const withoutLabels: BoardInput = {
    state,
    journeyId: IDS.journey,
    branches,
    proposals,
    decisions,
    investigations,
    narrative,
    labels: [],
  };
  // Labels go on the gaps there are, which the board without labels tells us.
  const gaps = boardOf(withoutLabels).gaps;
  const labels = spec.labelPicks.flatMap((pick, index): GapLabel[] => {
    const gap = gaps[pick % Math.max(gaps.length, 1)];
    return gap === undefined
      ? []
      : [
          {
            gapId: gap.gap.id,
            journeyId: IDS.journey,
            label: `Label ${index % 2}`,
            author: assistant,
            labelledAt: at(19, index % 2),
          },
        ];
  });
  return {
    input: deepFreeze({ ...withoutLabels, labels }),
    keys: spec.keys,
    withOfficial: spec.withOfficial,
  };
}

function boardOf(input: BoardInput): BoardData {
  const result = boardData(input);
  if (!result.ok) {
    throw new Error(`boardData failed: ${result.error.code}. ${result.error.message}`);
  }
  return result.board;
}

const arbScenario: fc.Arbitrary<Scenario> = arbSpec.map(build);

/** The items in the order the keys say, which are used over again when there are more items. */
function shuffled<T>(items: readonly T[], keys: readonly number[]): T[] {
  return items
    .map((item, index) => ({ item, index, key: keys[index % keys.length] ?? 0 }))
    .sort((a, b) => a.key - b.key || a.index - b.index)
    .map(({ item }) => item);
}

// --- Properties --------------------------------------------------------------------------------

describe('boardData properties', () => {
  it('is deterministic, and works on deep-frozen input', { timeout: TIMEOUT_MS }, () => {
    fc.assert(
      fc.property(arbScenario, ({ input }) => {
        const before = JSON.stringify(input);
        const first = boardOf(input);

        expect(boardOf(input)).toStrictEqual(first);
        expect(JSON.stringify(input)).toBe(before);
      }),
      RUNS,
    );
  });

  it('does not depend on the order of the lists it is given', { timeout: TIMEOUT_MS }, () => {
    fc.assert(
      fc.property(arbScenario, ({ input, keys }) => {
        const other: BoardInput = {
          ...input,
          branches: shuffled(input.branches, keys),
          proposals: shuffled(input.proposals, keys),
          decisions: shuffled(input.decisions, keys),
          investigations: shuffled(input.investigations, keys),
          labels: shuffled(input.labels, keys),
        };

        expect(boardOf(other)).toStrictEqual(boardOf(input));
      }),
      RUNS,
    );
  });

  it(
    'keeps to the limits: three metrics, five gaps, five decisions',
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(arbScenario, ({ input }) => {
          const board = boardOf(input);

          expect(board.metrics.person.length).toBeLessThanOrEqual(3);
          expect(board.metrics.business.length).toBeLessThanOrEqual(3);
          for (const metrics of [board.metrics.person, board.metrics.business]) {
            expect(new Set(metrics.map((metric) => metric.metricId)).size).toBe(metrics.length);
          }
          expect(board.gaps.length).toBeLessThanOrEqual(5);
          expect(board.gapCount).toBeGreaterThanOrEqual(board.gaps.length);
          if (board.gapCount <= 5) {
            expect(board.gaps.length).toBe(board.gapCount);
          }
          expect(board.lastDecisions.length).toBeLessThanOrEqual(5);
        }),
        RUNS,
      );
    },
  );

  it(
    'has no gaps and no official version when there is no version',
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(arbScenario, ({ input, withOfficial }) => {
          const board = boardOf(input);

          expect(board.official === null).toBe(!withOfficial);
          if (!withOfficial) {
            expect(board.gaps).toStrictEqual([]);
            expect(board.gapCount).toBe(0);
          }
        }),
        RUNS,
      );
    },
  );

  it('lists the journey’s open proposals in inbox order', { timeout: TIMEOUT_MS }, () => {
    fc.assert(
      fc.property(arbScenario, ({ input }) => {
        const board = boardOf(input);
        const open = input.proposals.filter(
          (proposal) => proposal.journeyId === input.journeyId && proposal.status === 'open',
        );

        expect(board.waiting.map(({ proposal }) => proposal.id)).toStrictEqual(
          sortProposals(open).map(({ id }) => id),
        );
        for (const { state } of board.waiting) {
          expect(['waiting', 'investigating']).toContain(state);
        }
      }),
      RUNS,
    );
  });

  it(
    'lists the journey’s active investigations, due soonest first',
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(arbScenario, ({ input }) => {
          const { investigations } = boardOf(input);
          const expected = input.investigations.filter(
            (item) =>
              item.journeyId === input.journeyId &&
              (item.status === 'open' || item.status === 'reporting'),
          );

          expect(new Set(investigations.map(({ id }) => id))).toStrictEqual(
            new Set(expected.map(({ id }) => id)),
          );
          investigations.forEach((item, index) => {
            const previous = investigations[index - 1];
            if (previous === undefined) {
              return;
            }
            if (previous.dueAt === undefined) {
              expect(item.dueAt).toBeUndefined();
            } else if (item.dueAt !== undefined) {
              expect(previous.dueAt <= item.dueAt).toBe(true);
            }
          });
        }),
        RUNS,
      );
    },
  );

  it('lists the newest decisions on the journey’s proposals first', { timeout: TIMEOUT_MS }, () => {
    fc.assert(
      fc.property(arbScenario, ({ input }) => {
        const { lastDecisions } = boardOf(input);
        const mine = new Map(
          input.proposals
            .filter((proposal) => proposal.journeyId === input.journeyId)
            .map((proposal): [Id, string] => [proposal.id, proposal.title]),
        );
        const all = input.decisions
          .filter((decision) => mine.has(decision.proposalId))
          .sort(
            (a, b) =>
              (b.decidedAt < a.decidedAt ? -1 : b.decidedAt > a.decidedAt ? 1 : 0) ||
              (b.id < a.id ? -1 : 1),
          );

        expect(lastDecisions.map(({ decision }) => decision.id)).toStrictEqual(
          all.slice(0, 5).map(({ id }) => id),
        );
        for (const { decision, proposalTitle, versionNumber } of lastDecisions) {
          expect(proposalTitle).toBe(mine.get(decision.proposalId));
          const version =
            decision.versionId === undefined
              ? undefined
              : Object.values(input.state.versions).find(({ id }) => id === decision.versionId);
          expect(versionNumber).toBe(version?.number);
        }
      }),
      RUNS,
    );
  });
});

describe('the board scenarios', () => {
  it(
    'reach metrics, gaps, proposals in gaps, waiting proposals and decisions',
    { timeout: TIMEOUT_MS },
    () => {
      let withMetrics = 0;
      let withGaps = 0;
      let withMoreGaps = 0;
      let withProposalIds = 0;
      let withLabels = 0;
      let withInvestigating = 0;
      let withVersionNumber = 0;
      for (const { input } of fc.sample(arbScenario, { numRuns: 300, seed: 11 })) {
        const board = boardOf(input);
        withMetrics += board.metrics.person.length + board.metrics.business.length > 0 ? 1 : 0;
        withGaps += board.gaps.length > 0 ? 1 : 0;
        withMoreGaps += board.gapCount > board.gaps.length ? 1 : 0;
        withProposalIds += board.gaps.some((view) => view.proposalIds !== undefined) ? 1 : 0;
        withLabels += board.gaps.some((view) => view.label !== undefined) ? 1 : 0;
        withInvestigating += board.waiting.some(({ state }) => state === 'investigating') ? 1 : 0;
        withVersionNumber += board.lastDecisions.some((item) => item.versionNumber !== undefined)
          ? 1
          : 0;
      }

      expect(withMetrics).toBeGreaterThan(0);
      expect(withGaps).toBeGreaterThan(0);
      expect(withProposalIds).toBeGreaterThan(0);
      expect(withLabels).toBeGreaterThan(0);
      expect(withInvestigating).toBeGreaterThan(0);
      expect(withVersionNumber).toBeGreaterThan(0);
      expect(withMoreGaps).toBeGreaterThan(0);
    },
  );
});
