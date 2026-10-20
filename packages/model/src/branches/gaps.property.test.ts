import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  arbIntents,
  deepFreeze,
  detailedJourneySnapshot,
  FIXED_AT,
  fixedActor,
  fixtureId,
  richJourneySnapshot,
  runIntents,
  smallJourneySnapshot,
} from '../testing/index.js';
import type { Intent } from '../testing/index.js';
import type { Branch, Gap, GapLabel, Id, JourneySnapshot, Proposal, Version } from '../types.js';
import { computeGaps, describeGaps } from './gaps.js';
import type { GapInput, GapView } from './gaps.js';

// Property tests for gaps. Each run takes one of the fixture journeys as the official version and
// gives it up to six branches, each the result of a random run of intents against it, with a mix
// of statuses (shared and proposed ones count, the rest don't) and base versions, plus a few
// proposals and labels for `describeGaps`. Everything is deep-frozen, so a function that changes
// its input throws.

const RUNS = { numRuns: 250 };
/** Each property builds hundreds of branches, so it gets a generous limit on a busy machine. */
const TIMEOUT_MS = 60_000;

const BASES: readonly JourneySnapshot[] = [
  smallJourneySnapshot,
  detailedJourneySnapshot,
  richJourneySnapshot,
];
// Half of them count (shared or proposed), so most runs have gaps to check, and every status that
// doesn't count turns up.
const STATUSES: readonly Branch['status'][] = [
  'shared',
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
const ROLES = ['Ward nurse', 'Porter', 'Patient', 'Consultant'] as const;
const BRANCH_COUNT = 6;

interface BranchSpec {
  intents: Intent[];
  status: Branch['status'];
  otherVersion: boolean;
  minute: number;
  role: number;
}

const arbBranchSpec: fc.Arbitrary<BranchSpec> = fc.record({
  intents: arbIntents({ maxLength: 15 }),
  status: fc.constantFrom(...STATUSES),
  otherVersion: fc.constantFrom(false, false, false, true),
  minute: fc.nat({ max: 3 }), // few values, so createdAt often ties and the id breaks it
  role: fc.nat({ max: ROLES.length - 1 }),
});

/** A proposal to describe gaps with: which branches it names (by position) and how it stands. */
interface ProposalSpec {
  status: Proposal['status'];
  source: 'branches' | 'branches-again' | 'assistant' | 'person';
  picks: number[];
  minute: number;
}

const arbProposalSpec: fc.Arbitrary<ProposalSpec> = fc.record({
  status: fc.constantFrom<Proposal['status']>('open', 'open', 'decided'),
  // Mostly branches, so most proposals can land on a gap.
  source: fc.constantFrom<ProposalSpec['source']>(
    'branches',
    'branches',
    'branches-again',
    'assistant',
    'person',
  ),
  picks: fc.array(fc.nat({ max: 20 }), { minLength: 1, maxLength: 4 }),
  minute: fc.nat({ max: 3 }), // few values, so createdAt often ties and the id breaks it
});

/** A label for one gap (by position among the gaps), at one of a few times and texts. */
interface LabelSpec {
  pick: number;
  text: number;
  minute: number;
}

const arbLabelSpec: fc.Arbitrary<LabelSpec> = fc.record({
  pick: fc.nat({ max: 20 }),
  text: fc.nat({ max: 2 }),
  minute: fc.nat({ max: 2 }), // few values, so a gap often gets two labels at the same time
});

interface Scenario {
  official: Version;
  inputs: GapInput[];
  proposals: ProposalSpec[];
  labels: LabelSpec[];
  /** One sort key per input, to shuffle the inputs. */
  keys: number[];
}

function build(
  base: JourneySnapshot,
  specs: readonly BranchSpec[],
  threshold: number,
  extras: Pick<Scenario, 'proposals' | 'labels'>,
  keys: number[],
): Scenario {
  const snapshot = deepFreeze({
    ...base,
    journey: { ...base.journey, gapThreshold: threshold },
  });
  const official: Version = deepFreeze({
    id: fixtureId(500),
    journeyId: snapshot.journey.id,
    number: 1,
    snapshot,
    note: 'First release',
    releasedAt: FIXED_AT,
  });
  const inputs = specs.map((spec, index): GapInput => {
    // Every branch gets its own seeds, so the ids of the elements it adds are its own.
    const intents = spec.intents.map((intent, step) => ({ ...intent, seed: index * 100 + step }));
    const steps = runIntents(snapshot, intents, fixedActor);
    const branch: Branch = {
      id: fixtureId(2000 + index),
      journeyId: official.journeyId,
      baseVersionId: spec.otherVersion ? fixtureId(501) : official.id,
      author: fixedActor,
      authorRole: ROLES[spec.role] ?? 'Porter',
      showName: false,
      account: { text: `Account ${index}` },
      commands: steps.flatMap((step) => (step.result.ok ? [step.command] : [])),
      status: spec.status,
      createdAt: `2026-10-18T09:0${spec.minute}:00.000Z`,
    };
    return deepFreeze({ branch, base: snapshot, after: steps.at(-1)?.after ?? snapshot });
  });
  return { official, inputs, ...extras, keys };
}

const arbScenario: fc.Arbitrary<Scenario> = fc
  .record({
    base: fc.constantFrom(...BASES),
    specs: fc.array(arbBranchSpec, { minLength: 1, maxLength: BRANCH_COUNT }),
    threshold: fc.integer({ min: 1, max: 4 }),
    proposals: fc.array(arbProposalSpec, { maxLength: 4 }),
    labels: fc.array(arbLabelSpec, { maxLength: 5 }),
    keys: fc.array(fc.nat(), { minLength: BRANCH_COUNT, maxLength: BRANCH_COUNT }),
  })
  .map(({ base, specs, threshold, proposals, labels, keys }) =>
    build(base, specs, threshold, { proposals, labels }, keys),
  );

// --- Helpers -----------------------------------------------------------------------------------

/** Shared and proposed branches on the official version count (B61); no other branch does. */
function counts(official: Version, input: GapInput): boolean {
  return (
    (input.branch.status === 'shared' || input.branch.status === 'proposed') &&
    input.branch.baseVersionId === official.id
  );
}

/** The items in the order the keys say, which are used over again when there are more items. */
function shuffled<T>(items: readonly T[], keys: readonly number[]): T[] {
  return items
    .map((item, index) => ({ item, index, key: keys[index % keys.length] ?? 0 }))
    .sort((a, b) => a.key - b.key || a.index - b.index)
    .map(({ item }) => item);
}

function describeAll(
  official: Version,
  gaps: readonly Gap[],
  inputs: readonly GapInput[],
  extras?: { proposals?: readonly Proposal[]; labels?: readonly GapLabel[] },
) {
  return describeGaps(
    official,
    gaps,
    inputs.map(({ branch }) => branch),
    inputs,
    extras,
  );
}

/** A view as M3 had it: without `proposalIds` and `label`. */
function withoutExtras(view: GapView): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(view).filter(([key]) => key !== 'proposalIds' && key !== 'label'),
  );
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

/**
 * The proposals and labels a scenario describes its gaps with. Proposals name the scenario's
 * branches (by position, wrapping), counting or not; labels go to the gaps (by position,
 * wrapping), so a gap can get several, which the latest wins.
 */
function extrasOf(
  { official, inputs, proposals, labels }: Scenario,
  gaps: readonly Gap[],
): { proposals: Proposal[]; labels: GapLabel[] } {
  return {
    proposals: proposals.map((spec, index): Proposal => {
      const named = spec.picks.flatMap((pick) => {
        const input = inputs[pick % inputs.length];
        return input === undefined ? [] : [input.branch.id];
      });
      const source: Proposal['source'] =
        spec.source === 'assistant'
          ? { kind: 'assistant' }
          : spec.source === 'person'
            ? { kind: 'person', userId: fixtureId(1) }
            : { kind: 'branches', branchIds: named };
      return deepFreeze({
        id: fixtureId(3000 + index),
        journeyId: official.journeyId,
        baseVersionId: official.id,
        title: `Proposal ${index}`,
        source,
        commands: [],
        rationale: 'The branches agree.',
        evidenceIds: [],
        impact: NO_IMPACT,
        status: spec.status,
        createdAt: `2026-10-19T09:0${spec.minute}:00.000Z`,
      });
    }),
    labels: labels.flatMap((spec): GapLabel[] => {
      const gap = gaps[spec.pick % Math.max(gaps.length, 1)];
      return gap === undefined
        ? []
        : [
            deepFreeze({
              gapId: gap.id,
              journeyId: official.journeyId,
              label: `Label ${spec.text}`,
              author: { kind: 'assistant', client: 'claude-code' },
              labelledAt: `2026-10-20T09:0${spec.minute}:00.000Z`,
            }),
          ];
    }),
  };
}

function inBranchOrder(a: Branch, b: Branch): boolean {
  return a.createdAt < b.createdAt || (a.createdAt === b.createdAt && a.id <= b.id);
}

// --- Properties --------------------------------------------------------------------------------

describe('computeGaps properties', () => {
  it('is deterministic', { timeout: TIMEOUT_MS }, () => {
    fc.assert(
      fc.property(arbScenario, ({ official, inputs }) => {
        const first = computeGaps(official, inputs);

        expect(computeGaps(official, inputs)).toStrictEqual(first);
        expect(describeAll(official, first, inputs)).toStrictEqual(
          describeAll(official, first, inputs),
        );
      }),
      RUNS,
    );
  });

  it('does not depend on the order of the input array', { timeout: TIMEOUT_MS }, () => {
    fc.assert(
      fc.property(arbScenario, ({ official, inputs, keys }) => {
        const other = shuffled(inputs, keys);
        const gaps = computeGaps(official, inputs);

        expect(computeGaps(official, other)).toStrictEqual(gaps);
        expect(describeAll(official, gaps, other)).toStrictEqual(
          describeAll(official, gaps, inputs),
        );
      }),
      RUNS,
    );
  });

  it('lists no branch twice in a gap, and every gap has a branch', { timeout: TIMEOUT_MS }, () => {
    fc.assert(
      fc.property(arbScenario, ({ official, inputs }) => {
        for (const gap of computeGaps(official, inputs)) {
          expect(gap.branchIds.length).toBeGreaterThan(0);
          expect(new Set(gap.branchIds).size).toBe(gap.branchIds.length);
        }
      }),
      RUNS,
    );
  });

  it(
    'only counts shared and proposed branches on the official version, in branch order',
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(arbScenario, ({ official, inputs }) => {
          const counted = inputs.filter((input) => counts(official, input));
          const branchOf = new Map(counted.map(({ branch }) => [branch.id, branch]));

          for (const gap of computeGaps(official, inputs)) {
            const branches = gap.branchIds.map((branchId) => branchOf.get(branchId));
            for (const branch of branches) {
              expect(branch).toBeDefined();
            }
            const defined = branches.filter((branch) => branch !== undefined);
            defined.forEach((branch, index) => {
              const previous = defined[index - 1];
              if (previous !== undefined) {
                expect(inBranchOrder(previous, branch)).toBe(true);
              }
            });
          }
        }),
        RUNS,
      );
    },
  );

  it(
    'gives the same gaps with the branches that do not count taken out',
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(arbScenario, ({ official, inputs }) => {
          expect(
            computeGaps(
              official,
              inputs.filter((input) => counts(official, input)),
            ),
          ).toStrictEqual(computeGaps(official, inputs));
        }),
        RUNS,
      );
    },
  );

  it('counts a proposed branch exactly as it counts a shared one', { timeout: TIMEOUT_MS }, () => {
    fc.assert(
      fc.property(arbScenario, ({ official, inputs }) => {
        const asShared = inputs.map(({ branch, base, after }): GapInput => {
          const status = branch.status === 'proposed' ? 'shared' : branch.status;
          return { branch: { ...branch, status }, base, after };
        });

        expect(computeGaps(official, asShared)).toStrictEqual(computeGaps(official, inputs));
      }),
      RUNS,
    );
  });

  it('stops counting a branch once it is merged or declined', { timeout: TIMEOUT_MS }, () => {
    fc.assert(
      fc.property(arbScenario, fc.boolean(), ({ official, inputs }, merged) => {
        const decided = inputs.map(({ branch, base, after }): GapInput => {
          const status =
            branch.status === 'proposed' ? (merged ? 'merged' : 'declined') : branch.status;
          return { branch: { ...branch, status }, base, after };
        });
        const proposedOnes = new Set(
          inputs
            .filter(({ branch }) => branch.status === 'proposed')
            .map(({ branch }) => branch.id),
        );
        const without = inputs.filter(({ branch }) => !proposedOnes.has(branch.id));

        expect(computeGaps(official, decided)).toStrictEqual(computeGaps(official, without));
      }),
      RUNS,
    );
  });

  it('gives gaps that are well formed, unique and in order', { timeout: TIMEOUT_MS }, () => {
    fc.assert(
      fc.property(arbScenario, ({ official, inputs }) => {
        const gaps = computeGaps(official, inputs);

        expect(new Set(gaps.map((gap) => gap.id)).size).toBe(gaps.length);
        gaps.forEach((gap, index) => {
          expect(gap.journeyId).toBe(official.journeyId);
          const previous = gaps[index - 1];
          if (previous !== undefined) {
            expect(previous.branchIds.length).toBeGreaterThanOrEqual(gap.branchIds.length);
          }
          if (gap.kind === 'extra') {
            expect('elementId' in gap).toBe(false);
          } else {
            const element =
              gap.elementId === undefined ? undefined : official.snapshot.elements[gap.elementId];
            expect(element?.stageId).toBe(gap.stageId);
          }
        });
      }),
      RUNS,
    );
  });

  it(
    'names elements that stay in every branch behind a differs or moved gap, and are gone from a missing one',
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(arbScenario, ({ official, inputs }) => {
          const afterOf = new Map(inputs.map(({ branch, after }) => [branch.id, after]));
          for (const gap of computeGaps(official, inputs)) {
            if (gap.elementId === undefined) {
              continue;
            }
            for (const branchId of gap.branchIds) {
              const stays = afterOf.get(branchId)?.elements[gap.elementId] !== undefined;
              expect(stays).toBe(gap.kind !== 'missing');
            }
          }
        }),
        RUNS,
      );
    },
  );

  it('works on deep-frozen inputs without throwing', { timeout: TIMEOUT_MS }, () => {
    fc.assert(
      fc.property(arbScenario, ({ official, inputs }) => {
        expect(Object.isFrozen(official.snapshot.elements)).toBe(true);
        for (const input of inputs) {
          expect(Object.isFrozen(input)).toBe(true);
          expect(Object.isFrozen(input.branch.commands)).toBe(true);
          expect(Object.isFrozen(input.after.elements)).toBe(true);
        }

        const gaps = computeGaps(official, inputs);
        expect(describeAll(official, gaps, inputs).length).toBe(gaps.length);
      }),
      RUNS,
    );
  });
});

describe('describeGaps properties', () => {
  it('describes every gap, in order, with its roles and threshold', { timeout: TIMEOUT_MS }, () => {
    fc.assert(
      fc.property(arbScenario, ({ official, inputs }) => {
        const roleOf = new Map<Id, string>(
          inputs.map(({ branch }): [Id, string] => [branch.id, branch.authorRole]),
        );
        const gaps = computeGaps(official, inputs);
        const views = describeAll(official, gaps, inputs);

        expect(views.map((view) => view.gap)).toStrictEqual(gaps);
        for (const view of views) {
          expect(view.roles).toStrictEqual(view.gap.branchIds.map((id) => roleOf.get(id)));
          expect(view.reachedThreshold).toBe(
            view.gap.branchIds.length >= official.snapshot.journey.gapThreshold,
          );
          // Titles and stage names are never blank in a valid snapshot, so a blank one means a
          // lookup missed.
          expect(view.title.trim()).not.toBe('');
          expect(view.stageName.trim()).not.toBe('');
        }
      }),
      RUNS,
    );
  });
});

describe('describeGaps extras properties', () => {
  it(
    'is deterministic, and does not depend on the order of anything it is given',
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(arbScenario, (scenario) => {
          const { official, inputs, keys } = scenario;
          const gaps = computeGaps(official, inputs);
          const extras = extrasOf(scenario, gaps);
          const views = describeAll(official, gaps, inputs, extras);

          expect(describeAll(official, gaps, inputs, extras)).toStrictEqual(views);
          expect(
            describeAll(official, gaps, shuffled(inputs, keys), {
              proposals: shuffled(extras.proposals, keys),
              labels: shuffled(extras.labels, keys),
            }),
          ).toStrictEqual(views);
        }),
        RUNS,
      );
    },
  );

  it(
    'adds the open proposals that name a branch behind the gap, by createdAt then id',
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(arbScenario, (scenario) => {
          const { official, inputs } = scenario;
          const gaps = computeGaps(official, inputs);
          const { proposals, labels } = extrasOf(scenario, gaps);

          for (const view of describeAll(official, gaps, inputs, { proposals, labels })) {
            const behind = new Set(view.gap.branchIds);
            const expected = proposals
              .filter(
                (proposal) =>
                  proposal.status === 'open' &&
                  proposal.source.kind === 'branches' &&
                  proposal.source.branchIds.some((branchId) => behind.has(branchId)),
              )
              .sort(
                (a, b) =>
                  (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0) ||
                  (a.id < b.id ? -1 : 1),
              )
              .map(({ id }) => id);

            if (expected.length === 0) {
              expect('proposalIds' in view).toBe(false);
            } else {
              expect(view.proposalIds).toStrictEqual(expected);
            }
          }
        }),
        RUNS,
      );
    },
  );

  it(
    'adds the latest label of the gap, and none to a gap without one',
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(arbScenario, (scenario) => {
          const { official, inputs } = scenario;
          const gaps = computeGaps(official, inputs);
          const { proposals, labels } = extrasOf(scenario, gaps);

          for (const view of describeAll(official, gaps, inputs, { proposals, labels })) {
            const mine = labels
              .filter((label) => label.gapId === view.gap.id)
              .sort(
                (a, b) =>
                  (a.labelledAt < b.labelledAt ? -1 : a.labelledAt > b.labelledAt ? 1 : 0) ||
                  (a.label < b.label ? -1 : a.label > b.label ? 1 : 0),
              );

            if (mine.length === 0) {
              expect('label' in view).toBe(false);
            } else {
              expect(view.label).toBe(mine.at(-1)?.label);
            }
          }
        }),
        RUNS,
      );
    },
  );

  it(
    'changes nothing but proposalIds and label compared with no extras',
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(arbScenario, (scenario) => {
          const { official, inputs } = scenario;
          const gaps = computeGaps(official, inputs);
          const bare = describeAll(official, gaps, inputs);

          expect(describeAll(official, gaps, inputs, { proposals: [], labels: [] })).toStrictEqual(
            bare,
          );
          expect(
            describeAll(official, gaps, inputs, extrasOf(scenario, gaps)).map(withoutExtras),
          ).toStrictEqual(bare);
        }),
        RUNS,
      );
    },
  );
});

describe('the scenarios', () => {
  it('reach every kind of gap, and gaps with several branches', { timeout: TIMEOUT_MS }, () => {
    const kinds = new Set<Gap['kind']>();
    let widest = 0;
    let withNewStage = 0;
    for (const { official, inputs } of fc.sample(arbScenario, { numRuns: 400, seed: 7 })) {
      for (const gap of computeGaps(official, inputs)) {
        kinds.add(gap.kind);
        widest = Math.max(widest, gap.branchIds.length);
        if (official.snapshot.stages[gap.stageId] === undefined) {
          withNewStage += 1;
        }
      }
    }

    expect([...kinds].sort()).toStrictEqual(['differs', 'extra', 'missing', 'moved']);
    expect(widest).toBeGreaterThanOrEqual(2);
    expect(withNewStage).toBeGreaterThan(0);
  });
});

describe('the extras scenarios', () => {
  it(
    'reach gaps with proposals, gaps with labels, and gaps with several labels',
    { timeout: TIMEOUT_MS },
    () => {
      let withProposals = 0;
      let withLabels = 0;
      let withProposedBranch = 0;
      let relabelled = 0;
      for (const scenario of fc.sample(arbScenario, { numRuns: 400, seed: 7 })) {
        const { official, inputs } = scenario;
        const gaps = computeGaps(official, inputs);
        const extras = extrasOf(scenario, gaps);
        for (const view of describeAll(official, gaps, inputs, extras)) {
          withProposals += view.proposalIds === undefined ? 0 : 1;
          withLabels += view.label === undefined ? 0 : 1;
          relabelled +=
            extras.labels.filter(({ gapId }) => gapId === view.gap.id).length > 1 ? 1 : 0;
        }
        withProposedBranch += inputs.some(
          (input) => input.branch.status === 'proposed' && counts(official, input),
        )
          ? 1
          : 0;
      }

      expect(withProposals).toBeGreaterThan(0);
      expect(withLabels).toBeGreaterThan(0);
      expect(relabelled).toBeGreaterThan(0);
      expect(withProposedBranch).toBeGreaterThan(0);
    },
  );
});
