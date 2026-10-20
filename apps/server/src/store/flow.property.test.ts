import fc from 'fast-check';
import { apply, applyAll, proposalReview } from '@journeymapper/model';
import type { Actor, AnyCommand, Command, Id, JourneySnapshot } from '@journeymapper/model';
import {
  arbIntents,
  detailedJourneyCommands,
  fixedActor,
  fixtureId,
  IDS,
  intentToCommand,
  RICH_IDS,
  richJourneyCommands,
  smallJourneyCommands,
} from '@journeymapper/model/testing';
import type { Intent } from '@journeymapper/model/testing';
import { describe, expect, it } from 'vitest';

import { BlueprintStore } from './index.js';
import type { StoreResult } from './index.js';

// A property test for merging a proposal in the store (DECISION-CONTRACT 3.3 and 8). Each run
// builds a random journey from a fixture and random changes, releases version 1, moves the
// draft on with more random changes by the person, and files Claude's proposal: the commands of
// a third random run on version 1 that applied, so each is valid against the version it was
// written for. Then the person merges it.
// - When the review has no conflicts and something to release, the merge writes one entry for
//   the commands (none when there are none) and one for the release, the draft becomes exactly
//   `applyAll(draft before, proposal commands)`, version 2's snapshot is exactly that draft, and
//   replaying the log gives exactly the state.
// - Otherwise the merge is refused with the review's words, and nothing is written.

const PERSON: Actor = fixedActor;
const CLAUDE: Actor = { kind: 'assistant', client: 'claude-code' };
/** Builds the starting journeys, so the person's undo stack starts empty. */
const SETUP: Actor = { kind: 'assistant', client: 'test-setup' };

const SERVICE = IDS.service;
const JOURNEY = IDS.journey;
/** The rich fixture's child journey: it must exist, and the generated child links point at it. */
const CHILD = RICH_IDS.childJourney;
const V1 = fixtureId(200);
const AT = '2026-10-20T12:00:00.000Z';

const NUM_RUNS = 40;
/** The property must finish within a minute, even on a busy machine. */
const PROPERTY_TIMEOUT_MS = 60_000;

const STARTS: readonly (readonly Command[])[] = [
  smallJourneyCommands,
  [...smallJourneyCommands, ...detailedJourneyCommands],
  [...smallJourneyCommands, ...detailedJourneyCommands, ...richJourneyCommands],
];

const arbScenario = fc.record({
  start: fc.nat({ max: STARTS.length - 1 }),
  setup: arbIntents({ maxLength: 10 }),
  draft: arbIntents({ maxLength: 10 }),
  // 1000 makes the draft's new ids clash with the proposal's now and then; 5000 keeps them apart.
  draftShift: fc.constantFrom(1000, 5000),
  proposed: arbIntents({ minLength: 1, maxLength: 12 }),
});
type Scenario = typeof arbScenario extends fc.Arbitrary<infer T> ? T : never;

function must<T>(result: StoreResult<T>): T {
  if (!result.ok) {
    throw new Error(`Expected success, got ${result.error.code}: ${result.error.message}`);
  }
  return result.value;
}

/** `intents` with seeds shifted, so the ids they make differ from those of another list. */
function shifted(intents: readonly Intent[], by: number): Intent[] {
  return intents.map((intent) => ({ ...intent, seed: intent.seed + by }));
}

/** Child journey links in generated commands point at the one child journey that exists. */
function withExistingChild(cmd: Command): Command {
  if (cmd.type === 'addElement' && cmd.element.childJourneyId !== undefined) {
    return { ...cmd, element: { ...cmd.element, childJourneyId: CHILD } };
  }
  if (cmd.type === 'attachChildJourney') {
    return { ...cmd, childJourneyId: CHILD };
  }
  return cmd;
}

/** The commands of a random run on `base` that applied, in order. */
function cleanCommands(base: JourneySnapshot, intents: readonly Intent[]): Command[] {
  let current = base;
  const commands: Command[] = [];
  for (const intent of intents) {
    const command = withExistingChild(intentToCommand(current, intent));
    const result = apply(current, command, PERSON);
    if (result.ok) {
      current = result.snapshot;
      commands.push(command);
    }
  }
  return commands;
}

function draftOf(store: BlueprintStore): JourneySnapshot {
  const journey = store.getJourney(JOURNEY);
  if (journey === undefined) {
    throw new Error('Expected the store to hold the journey.');
  }
  return journey.draft;
}

/** Applies a random run's clean commands to the draft as one entry by `actor`, if there are any. */
function changeDraft(store: BlueprintStore, intents: readonly Intent[], actor: Actor): void {
  const commands = cleanCommands(draftOf(store), intents);
  if (commands.length > 0) {
    must(store.execute(JOURNEY, commands, actor, AT));
  }
}

/** Fresh ids from a counter, never repeated in a run. */
function idSource(start: number): () => Id {
  let next = start;
  return () => fixtureId(next++);
}

/** A store with the scenario's journey released as version 1 and its draft moved on. */
function scenarioStore(scenario: Scenario): BlueprintStore {
  const store = BlueprintStore.open(':memory:');
  const created: AnyCommand[] = [
    {
      type: 'createService',
      service: { id: SERVICE, name: 'Frailty pathway', audience: 'Older people' },
    },
    { type: 'createJourney', journey: { id: JOURNEY, serviceId: SERVICE, name: 'Discharge' } },
    { type: 'createJourney', journey: { id: CHILD, serviceId: SERVICE, name: 'Medication' } },
  ];
  must(store.execute(null, created, SETUP, AT));
  must(store.execute(JOURNEY, [...(STARTS[scenario.start] ?? smallJourneyCommands)], SETUP, AT));
  changeDraft(store, scenario.setup, SETUP);
  must(
    store.execute(
      null,
      [
        {
          type: 'releaseVersion',
          version: { id: V1, journeyId: JOURNEY, number: 1, note: 'Version 1', releasedAt: AT },
        },
      ],
      SETUP,
      AT,
    ),
  );
  changeDraft(store, shifted(scenario.draft, scenario.draftShift), PERSON);
  return store;
}

/** How often each kind of outcome happened across all runs, to show the property bites. */
type Tally = Record<string, number>;

function count(tally: Tally, key: string): void {
  tally[key] = (tally[key] ?? 0) + 1;
}

describe('BlueprintStore: merging a random proposal', () => {
  it(
    'gives the draft applyAll gives, releases it as version 2, and replays to the same state',
    () => {
      const tally: Tally = {};
      fc.assert(
        fc.property(arbScenario, (scenario) => {
          const store = scenarioStore(scenario);
          try {
            const version1 = store.getVersion(V1);
            if (version1 === undefined) {
              throw new Error('Expected version 1.');
            }
            const commands = cleanCommands(version1.snapshot, shifted(scenario.proposed, 1000));
            if (commands.length === 0) {
              count(tally, 'no commands');
              return;
            }
            const filing = store.fileProposal(
              {
                journeyId: JOURNEY,
                title: 'A random change',
                rationale: 'Generated for the property.',
                source: { kind: 'assistant' },
                commands,
                evidenceIds: [],
              },
              CLAUDE,
              AT,
              idSource(100_000),
            );
            if (!filing.ok) {
              count(tally, `not filed: ${filing.error.code}`);
              return;
            }
            const { proposal } = filing.value;
            const draftBefore = draftOf(store);
            const log = store.readLog();
            const reviewed = proposalReview(store.state(), proposal, AT);
            if (!reviewed.ok) {
              throw new Error(`The review failed: ${reviewed.error.message}`);
            }
            const { review } = reviewed;

            const ids = idSource(200_000);
            const merged = store.decideProposal(
              proposal.id,
              { outcome: 'merge', rationale: 'Merged by the property.', loop: 'double' },
              PERSON,
              AT,
              ids,
            );
            if (review.blocked !== null) {
              // Refused in the review's words, and nothing written.
              expect(merged.ok).toBe(false);
              if (!merged.ok) {
                expect(merged.error.code).toBe(
                  review.impact.conflicts.length > 0 ? 'CONFLICTS' : 'NOTHING_TO_RELEASE',
                );
                expect(merged.error.message).toBe(review.blocked);
              }
              expect(store.readLog()).toStrictEqual(log);
              expect(store.getProposal(proposal.id)).toStrictEqual(proposal);
              count(tally, review.impact.conflicts.length > 0 ? 'conflicts' : 'nothing');
              return;
            }
            const result = must(merged);

            // The draft is the draft before with the proposal's commands, as the review showed.
            const replayed = applyAll(draftBefore, proposal.commands, PERSON);
            if (!replayed.ok) {
              throw new Error(`The proposal should apply: ${replayed.error.message}`);
            }
            const draft = draftOf(store);
            expect(draft).toStrictEqual(replayed.snapshot);
            expect(draft).toStrictEqual(review.after);

            // Version 2 holds exactly that draft, with its decision.
            const version2 = store.getVersion(fixtureId(200_001));
            expect(version2?.snapshot).toStrictEqual(draft);
            expect(version2?.number).toBe(2);
            expect(version2?.decisionId).toBe(result.decision.id);
            expect(store.getVersion(V1)).toStrictEqual(version1);

            // One entry for the commands when there are any, one for the release.
            const written = proposal.commands.length > 0 ? 2 : 1;
            expect(result.writes).toHaveLength(written);
            expect(store.readLog()).toHaveLength(log.length + written);
            expect(store.rebuild()).toStrictEqual(store.state());
            count(tally, 'merged');
          } finally {
            store.close();
          }
        }),
        { numRuns: NUM_RUNS },
      );
      // The property must bite: most runs merge, and the rest are refused for a reason.
      expect(tally.merged ?? 0).toBeGreaterThanOrEqual(NUM_RUNS / 4);
      expect(
        Object.keys(tally).filter((key) => key.startsWith('not filed')),
        JSON.stringify(tally),
      ).toStrictEqual([]);
    },
    PROPERTY_TIMEOUT_MS,
  );
});
