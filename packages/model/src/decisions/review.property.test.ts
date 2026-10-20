import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { applyAll } from '../apply/index.js';
import { diffSnapshots, isEmptyDiff } from '../diff.js';
import { snapshotIds } from '../snapshot.js';
import { describeCommands } from '../suggestions/describe.js';
import { lineDependencies } from '../suggestions/preview.js';
import {
  arbIntents,
  deepFreeze,
  detailedJourneySnapshot,
  FIXED_AT,
  fixedActor,
  fixtureId,
  IDS,
  richJourneySnapshot,
  runIntents,
  smallJourneySnapshot,
} from '../testing/index.js';
import type { Intent } from '../testing/index.js';
import type {
  Command,
  Conflict,
  JourneyRecords,
  JourneySnapshot,
  Proposal,
  Version,
  WorkspaceState,
} from '../types.js';
import { removeProposalLines } from './lines.js';
import { proposalReview, suggestLoop } from './review.js';
import type { ProposalReview } from './review.js';

// Property tests for reviewing a proposal and removing its lines (DECISION-CONTRACT 2.3, 2.4 and
// 8). Each run starts from a fixture and applies random intents to get version 1, the base. The
// draft is the base plus more random intents, and version 2, when there is one, is the draft part
// of the way there, so the official version is sometimes the base and sometimes later. The
// proposal's commands are the steps of a third random run on the base that applied, so every one
// is valid on the base. Every snapshot `runIntents` returns is deep-frozen, and so are the
// workspace and the proposal, so a review that changed its input would throw.

const RUNS = 150;
const MAX_SETUP_INTENTS = 15;
const MAX_DRAFT_INTENTS = 15;
const MAX_PROPOSAL_INTENTS = 20;
/** The longest a proposal can be: the removal masks below are this long. */
const MASK_LENGTH = MAX_PROPOSAL_INTENTS;
/** Each property must finish within a minute, even on a busy machine. */
const TIMEOUT_MS = 60_000;
/** A fixed seed for the coverage check, so it samples the same cases every time. */
const COVERAGE_SEED = 20_261_020;
const COVERAGE_RUNS = 300;

const NOW = '2026-10-20T09:00:00.000Z';

const STARTS: readonly JourneySnapshot[] = [
  smallJourneySnapshot,
  detailedJourneySnapshot,
  richJourneySnapshot,
];

/** Records with one metric, so lines about that metric have a name to use. */
const RECORDS: JourneyRecords = deepFreeze({
  evidence: {},
  metrics: {
    [fixtureId(80)]: {
      id: fixtureId(80),
      name: 'Readmissions',
      unit: 'per month',
      source: 'manual',
      synthetic: false,
      series: [],
    },
  },
});

const CONFLICT_ONE =
  'Resolve the conflict first: remove the line that conflicts, or change the draft so it applies.';
const conflictsMany = (count: number): string =>
  `Resolve the ${count} conflicts first: remove the lines that conflict, or change the draft so ` +
  'they apply.';
const nothingToRelease = (number: number): string =>
  `Nothing to release: with this proposal the draft is the same as version ${number}.`;

// --- Scenarios ---------------------------------------------------------------------------------

/** `intents` with seeds shifted, so the ids they make differ from those of another list. */
function shifted(intents: readonly Intent[], by: number): Intent[] {
  return intents.map((intent) => ({ ...intent, seed: intent.seed + by }));
}

const arbScenario = fc.record({
  start: fc.nat({ max: STARTS.length - 1 }),
  setup: arbIntents({ maxLength: MAX_SETUP_INTENTS }),
  draft: arbIntents({ maxLength: MAX_DRAFT_INTENTS }),
  // 1000 makes the draft's own new ids clash with the proposal's; 5000 keeps them apart.
  draftShift: fc.constantFrom(1000, 5000),
  // Version 2 is the draft after this many of its steps; none means version 1 is official.
  released: fc.option(fc.nat({ max: MAX_DRAFT_INTENTS }), { nil: undefined }),
  proposed: arbIntents({ maxLength: MAX_PROPOSAL_INTENTS }).map((intents) =>
    shifted(intents, 1000),
  ),
});
type RawScenario = typeof arbScenario extends fc.Arbitrary<infer T> ? T : never;

interface Scenario {
  state: WorkspaceState;
  proposal: Proposal;
  official: Version;
  draft: JourneySnapshot;
  commands: Command[];
}

function version(n: number, snapshot: JourneySnapshot): Version {
  return deepFreeze({
    id: fixtureId(500 + n),
    journeyId: IDS.journey,
    number: n,
    snapshot,
    note: `Version ${n}`,
    releasedAt: FIXED_AT,
    ...(n === 1 ? {} : { decisionId: fixtureId(550 + n) }),
  });
}

function scenarioOf(raw: RawScenario): Scenario {
  const start = STARTS[raw.start] ?? smallJourneySnapshot;
  const base = runIntents(start, raw.setup, fixedActor).at(-1)?.after ?? start;
  const draftSteps = runIntents(base, shifted(raw.draft, raw.draftShift), fixedActor);
  const draft = draftSteps.at(-1)?.after ?? base;
  // The arbitraries also make invalid commands on purpose; keep the ones that applied.
  const commands = runIntents(base, raw.proposed, fixedActor)
    .filter((step) => step.result.ok)
    .map((step) => step.command);

  const v1 = version(1, base);
  const released = raw.released;
  const v2 =
    released === undefined
      ? undefined
      : version(2, draftSteps[Math.min(released, draftSteps.length) - 1]?.after ?? base);
  const versions = v2 === undefined ? [v1] : [v1, v2];
  const state: WorkspaceState = deepFreeze({
    services: {
      [IDS.service]: {
        id: IDS.service,
        name: 'Hospital care',
        audience: 'Older people',
        journeyIds: [IDS.journey],
      },
    },
    journeys: { [IDS.journey]: { draft, records: RECORDS } },
    versions: Object.fromEntries(versions.map((released) => [released.id, released])),
  });
  const proposal: Proposal = deepFreeze({
    id: fixtureId(700),
    journeyId: IDS.journey,
    baseVersionId: v1.id,
    title: 'A random proposal',
    source: { kind: 'assistant' },
    commands,
    rationale: 'Random commands on version 1.',
    evidenceIds: [],
    impact: {
      stagesTouched: [],
      elementsTouched: [],
      rolesTouched: [],
      agentsTouched: [],
      outcomesTouched: [],
      lintAfter: [],
      conflicts: [],
    },
    status: 'open',
    createdAt: FIXED_AT,
  });
  return { state, proposal, official: v2 ?? v1, draft, commands };
}

function reviewOf(scenario: Scenario): ProposalReview {
  const result = proposalReview(scenario.state, scenario.proposal, NOW);
  if (!result.ok) {
    return expect.fail(`The review failed: ${result.error.code}. ${result.error.message}`);
  }
  return result.review;
}

/** Runs a property over random scenarios, each with its review. */
function check(property: (scenario: Scenario, review: ProposalReview) => void): void {
  fc.assert(
    fc.property(arbScenario, (raw) => {
      const scenario = scenarioOf(raw);
      property(scenario, reviewOf(scenario));
    }),
    { numRuns: RUNS },
  );
}

// --- The review --------------------------------------------------------------------------------

describe('proposalReview properties', () => {
  it(
    'after is the draft with every line that has no conflict, replayed in order',
    { timeout: TIMEOUT_MS },
    () => {
      check(({ draft, commands }, review) => {
        const conflicting = new Set(review.impact.conflicts.map((c) => c.commandIndex));
        const kept = commands.filter((_command, index) => !conflicting.has(index));
        const replay = applyAll(draft, kept, fixedActor);
        if (!replay.ok) {
          expect.fail(`Replaying the lines with no conflict failed at ${replay.index}.`);
        }
        expect(review.after).toStrictEqual(replay.snapshot);
      });
    },
  );

  it(
    'is blocked exactly when it has conflicts or nothing to release, in the right words',
    { timeout: TIMEOUT_MS },
    () => {
      check(({ official }, review) => {
        const count = review.impact.conflicts.length;
        const nothing = isEmptyDiff(diffSnapshots(official.snapshot, review.after));
        expect(review.blocked === null).toBe(count === 0 && !nothing);
        if (count === 1) {
          expect(review.blocked).toBe(CONFLICT_ONE);
        } else if (count > 1) {
          expect(review.blocked).toBe(conflictsMany(count));
        } else if (nothing) {
          expect(review.blocked).toBe(nothingToRelease(official.number));
        }
      });
    },
  );

  it(
    'has one line per command, and marks the line of every conflict with it',
    { timeout: TIMEOUT_MS },
    () => {
      check(({ draft, commands }, review) => {
        expect(review.lines).toHaveLength(commands.length);
        const texts = describeCommands(draft, commands, {
          metrics: { [fixtureId(80)]: 'Readmissions' },
          journeys: { [IDS.journey]: draft.journey.name },
        });
        for (const [index, line] of review.lines.entries()) {
          expect(line.index).toBe(index);
          expect(line.text).toBe(texts[index]);
        }
        for (const conflict of review.impact.conflicts) {
          expect(review.lines[conflict.commandIndex]?.conflict).toBe(conflict);
        }
        const marked = review.lines.flatMap((line): Conflict[] =>
          line.conflict === undefined ? [] : [line.conflict],
        );
        expect(marked).toStrictEqual(review.impact.conflicts);
      });
    },
  );

  it(
    'draws every id of the next version, and releases it after the official version',
    { timeout: TIMEOUT_MS },
    () => {
      check(({ official }, review) => {
        const shown = new Set(snapshotIds(review.release.display));
        for (const id of snapshotIds(review.after)) {
          expect(shown.has(id), `The display lacks ${id}.`).toBe(true);
        }
        expect(review.release.diff).toStrictEqual(diffSnapshots(official.snapshot, review.after));
        expect(review.official).toBe(official);
        expect(review.nextVersion).toBe(official.number + 1);
        expect(review.suggestedLoop).toBe(suggestLoop(review.release.diff));
      });
    },
  );

  it(
    'lists unreleased changes exactly when the draft differs from the official version',
    { timeout: TIMEOUT_MS },
    () => {
      check(({ official, draft }, review) => {
        const unreleased = diffSnapshots(official.snapshot, draft);
        expect(review.unreleased.length === 0).toBe(isEmptyDiff(unreleased));
      });
    },
  );

  it(
    'gives the same review every time and changes none of its frozen inputs',
    { timeout: TIMEOUT_MS },
    () => {
      check((scenario, review) => {
        const before = JSON.stringify([scenario.state, scenario.proposal]);
        expect(reviewOf(scenario)).toStrictEqual(review);
        expect(JSON.stringify([scenario.state, scenario.proposal])).toBe(before);
        expect(Object.isFrozen(scenario.state.journeys[IDS.journey]?.draft)).toBe(true);
      });
    },
  );

  it('covers every way a review ends and every kind of conflict', { timeout: TIMEOUT_MS }, () => {
    const seen = { clean: 0, oneConflict: 0, manyConflicts: 0, nothing: 0, laterOfficial: 0 };
    const kinds: Record<Conflict['kind'], number> = {
      'missing-target': 0,
      'slot-taken': 0,
      rejected: 0,
    };
    for (const raw of fc.sample(arbScenario, { seed: COVERAGE_SEED, numRuns: COVERAGE_RUNS })) {
      const scenario = scenarioOf(raw);
      const review = reviewOf(scenario);
      const count = review.impact.conflicts.length;
      if (review.blocked === null) {
        seen.clean += 1;
      } else if (count === 1) {
        seen.oneConflict += 1;
      } else if (count > 1) {
        seen.manyConflicts += 1;
      } else {
        seen.nothing += 1;
      }
      if (scenario.official.number > 1) {
        seen.laterOfficial += 1;
      }
      for (const conflict of review.impact.conflicts) {
        kinds[conflict.kind] += 1;
      }
    }
    for (const [name, count] of Object.entries({ ...seen, ...kinds })) {
      expect(count, `No sampled review was ${name}.`).toBeGreaterThan(0);
    }
  });
});

// --- Removing lines ----------------------------------------------------------------------------

const arbRemoval = fc.record({
  start: fc.nat({ max: STARTS.length - 1 }),
  setup: arbIntents({ maxLength: MAX_SETUP_INTENTS }),
  proposed: arbIntents({ maxLength: MAX_PROPOSAL_INTENTS }).map((intents) =>
    shifted(intents, 1000),
  ),
  mask: fc.array(fc.boolean(), { minLength: MASK_LENGTH, maxLength: MASK_LENGTH }),
  pick: fc.nat(),
  reversed: fc.boolean(),
});

describe('removeProposalLines properties', () => {
  it(
    'leaves a proposal closed under needs, removing exactly the lines that need a removed one',
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(arbRemoval, (raw) => {
          const start = STARTS[raw.start] ?? smallJourneySnapshot;
          const base = runIntents(start, raw.setup, fixedActor).at(-1)?.after ?? start;
          const commands = deepFreeze(
            runIntents(base, raw.proposed, fixedActor)
              .filter((step) => step.result.ok)
              .map((step) => step.command),
          );
          fc.pre(commands.length > 0);

          // The lines the mask ticks, or one picked line when it ticks none; in either order.
          const ticked = commands.flatMap((_command, index) => (raw.mask[index] ? [index] : []));
          const chosen = ticked.length > 0 ? ticked : [raw.pick % commands.length];
          const remove = deepFreeze(raw.reversed ? [...chosen].reverse() : chosen);

          const result = removeProposalLines(base, commands, remove);
          const deps = lineDependencies(base, commands);
          const removed = new Set(result.removed);
          const remaining = commands.flatMap((_command, index) =>
            removed.has(index) ? [] : [index],
          );

          // Ascending, no repeats, every line asked for.
          expect(result.removed).toStrictEqual([...removed].sort((a, b) => a - b));
          for (const index of remove) {
            expect(removed.has(index)).toBe(true);
          }
          // Closed under needs: every remaining line's direct needs remain.
          for (const index of remaining) {
            for (const needed of deps[index] ?? []) {
              expect(removed.has(needed), `Line ${index} needs removed line ${needed}.`).toBe(
                false,
              );
            }
          }
          // Exactly the lines asked for and those that need one, worked out here in one pass:
          // a line only ever needs earlier lines.
          const expected: number[] = [];
          for (const [index, needs] of deps.entries()) {
            if (remove.includes(index) || needs.some((needed) => expected.includes(needed))) {
              expected.push(index);
            }
          }
          expect(result.removed).toStrictEqual(expected);
          // The rest, in their order, the very objects.
          expect(result.commands).toHaveLength(remaining.length);
          remaining.forEach((index, position) => {
            expect(result.commands[position]).toBe(commands[index]);
          });
        }),
        { numRuns: RUNS * 2 },
      );
    },
  );
});
