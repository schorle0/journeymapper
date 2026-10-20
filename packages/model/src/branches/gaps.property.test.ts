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
import type { Branch, Gap, Id, JourneySnapshot, Version } from '../types.js';
import { computeGaps, describeGaps } from './gaps.js';
import type { GapInput } from './gaps.js';

// Property tests for gaps. Each run takes one of the fixture journeys as the official version and
// gives it up to six branches, each the result of a random run of intents against it, with a mix
// of statuses and base versions. Everything is deep-frozen, so a function that changes its input
// throws.

const RUNS = { numRuns: 250 };
/** Each property builds hundreds of branches, so it gets a generous limit on a busy machine. */
const TIMEOUT_MS = 60_000;

const BASES: readonly JourneySnapshot[] = [
  smallJourneySnapshot,
  detailedJourneySnapshot,
  richJourneySnapshot,
];
// Mostly shared, so most runs have gaps to check.
const STATUSES: readonly Branch['status'][] = [
  'shared',
  'shared',
  'shared',
  'shared',
  'private',
  'draft',
  'pending',
  'proposed',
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

interface Scenario {
  official: Version;
  inputs: GapInput[];
  /** One sort key per input, to shuffle the inputs. */
  keys: number[];
}

function build(
  base: JourneySnapshot,
  specs: readonly BranchSpec[],
  threshold: number,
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
  return { official, inputs, keys };
}

const arbScenario: fc.Arbitrary<Scenario> = fc
  .record({
    base: fc.constantFrom(...BASES),
    specs: fc.array(arbBranchSpec, { minLength: 1, maxLength: BRANCH_COUNT }),
    threshold: fc.integer({ min: 1, max: 4 }),
    keys: fc.array(fc.nat(), { minLength: BRANCH_COUNT, maxLength: BRANCH_COUNT }),
  })
  .map(({ base, specs, threshold, keys }) => build(base, specs, threshold, keys));

// --- Helpers -----------------------------------------------------------------------------------

function counts(official: Version, input: GapInput): boolean {
  return input.branch.status === 'shared' && input.branch.baseVersionId === official.id;
}

/** The inputs in the order the keys say. */
function shuffled(inputs: readonly GapInput[], keys: readonly number[]): GapInput[] {
  return inputs
    .map((input, index) => ({ input, index, key: keys[index] ?? 0 }))
    .sort((a, b) => a.key - b.key || a.index - b.index)
    .map(({ input }) => input);
}

function describeAll(official: Version, gaps: readonly Gap[], inputs: readonly GapInput[]) {
  return describeGaps(
    official,
    gaps,
    inputs.map(({ branch }) => branch),
    inputs,
  );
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
    'only counts shared branches on the official version, in branch order',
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
