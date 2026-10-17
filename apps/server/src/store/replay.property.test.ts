import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import fc from 'fast-check';
import { apply } from '@journeymapper/model';
import type { Actor, AnyCommand, Command, Id } from '@journeymapper/model';
import {
  arbIntent,
  fixedActor,
  fixtureId,
  IDS,
  intentToCommand,
  smallJourneyCommands,
} from '@journeymapper/model/testing';
import type { Intent } from '@journeymapper/model/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BlueprintStore } from './index.js';
import type { StoreResult, WriteResult } from './index.js';

// Property tests for the store (contract section 10, the M0 gate): random sequences of commands,
// undos and redos by two actors. After every step, replaying the log rebuilds exactly the state
// in the tables, and a file-backed store holds the same after closing and reopening. Undo right
// after a change restores the state before it, and redo the state after it.

const ACTORS: readonly Actor[] = [fixedActor, { kind: 'assistant', client: 'claude-code' }];
type ActorIndex = 0 | 1;
/** Builds the starting journey, so neither actor can undo it away. */
const SETUP: Actor = { kind: 'assistant', client: 'test-setup' };

const SERVICE = IDS.service;
const JOURNEY = IDS.journey;
/** An empty journey that generated child journey links point at, so they can succeed. */
const CHILD = fixtureId(3);

/** The timeout of each property test. Both together take about 10 seconds on a busy machine. */
const PROPERTY_TIMEOUT_MS = 30_000;
const NUM_RUNS = 100;

type Step =
  | { kind: 'do'; actor: ActorIndex; intents: Intent[] }
  | { kind: 'undo'; actor: ActorIndex }
  | { kind: 'redo'; actor: ActorIndex };

const arbActor = fc.constantFrom<ActorIndex>(0, 1);

const arbStep: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({
      kind: fc.constant<'do'>('do'),
      actor: arbActor,
      // Mostly one command per write; sometimes two or three, applied all or nothing.
      intents: fc.oneof(
        { weight: 3, arbitrary: fc.tuple(arbIntent).map((intents): Intent[] => intents) },
        { weight: 1, arbitrary: fc.array(arbIntent, { minLength: 2, maxLength: 3 }) },
      ),
    }),
  },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant<'undo'>('undo'), actor: arbActor }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant<'redo'>('redo'), actor: arbActor }) },
);

/** Gives every intent in the run its own seed, so the ids a run makes never clash by accident. */
function restampSeeds(steps: Step[]): Step[] {
  let seed = 0;
  return steps.map((step) =>
    step.kind === 'do'
      ? { ...step, intents: step.intents.map((intent) => ({ ...intent, seed: seed++ })) }
      : step,
  );
}

/** Up to 60 steps, with lengths spread over the whole range. */
const arbSteps = fc.array(arbStep, { maxLength: 60, size: 'max' }).map(restampSeeds);

function time(n: number): string {
  return new Date(Date.UTC(2026, 9, 17, 12, 0, 0) + n * 1000).toISOString();
}

function must<T>(result: StoreResult<T>): T {
  if (!result.ok) {
    throw new Error(`Expected success, got ${result.error.code}: ${result.error.message}`);
  }
  return result.value;
}

/**
 * The small fixture journey's 3 stages and 3 lanes (one an agent lane), so generated elements
 * have cells to go in. Elements come from the steps: every rebuild replays this entry, so it
 * stays small.
 */
const structureCommands: Command[] = smallJourneyCommands.filter(
  (cmd) => cmd.type === 'addStage' || cmd.type === 'addLane',
);

/**
 * A store at `path` with one service, the journey the steps change (with stages and lanes
 * already in it) and an empty child journey.
 */
function openSeeded(path: string): BlueprintStore {
  const store = BlueprintStore.open(path);
  const setup: AnyCommand[] = [
    {
      type: 'createService',
      service: { id: SERVICE, name: 'Frailty pathway', audience: 'Older people' },
    },
    { type: 'createJourney', journey: { id: JOURNEY, serviceId: SERVICE, name: 'Discharge' } },
    { type: 'createJourney', journey: { id: CHILD, serviceId: SERVICE, name: 'Medication' } },
  ];
  must(store.execute(null, setup, SETUP, time(0)));
  must(store.execute(JOURNEY, structureCommands, SETUP, time(0)));
  return store;
}

/**
 * The generated arbitraries link elements to child journeys that don't exist, which the
 * workspace rule rejects. Point those links at the empty child journey instead, so they can
 * succeed; links to the journey itself stay as they are, for `apply` to reject. The store tests
 * cover the missing-child rejection on their own.
 */
function withExistingChild(store: BlueprintStore, cmd: Command): Command {
  const exists = (id: Id): boolean => store.getJourney(id) !== undefined;
  if (cmd.type === 'addElement') {
    const childId = cmd.element.childJourneyId;
    if (childId !== undefined && !exists(childId)) {
      return { ...cmd, element: { ...cmd.element, childJourneyId: CHILD } };
    }
  }
  if (cmd.type === 'attachChildJourney' && !exists(cmd.childJourneyId)) {
    return { ...cmd, childJourneyId: CHILD };
  }
  return cmd;
}

/** Turns a step's intents into commands, each against the draft the ones before it would leave. */
function commandsFor(store: BlueprintStore, intents: readonly Intent[], actor: Actor): Command[] {
  const start = store.getJourney(JOURNEY)?.draft;
  if (start === undefined) {
    throw new Error('The journey is missing.');
  }
  let draft = start;
  return intents.map((intent) => {
    const cmd = withExistingChild(store, intentToCommand(draft, intent));
    const result = apply(draft, cmd, actor);
    if (result.ok) {
      draft = result.snapshot;
    }
    return cmd;
  });
}

function runStep(store: BlueprintStore, step: Step, index: number): StoreResult<WriteResult> {
  const actor = ACTORS[step.actor] ?? fixedActor;
  const at = time(index + 1);
  switch (step.kind) {
    case 'do':
      return store.execute(JOURNEY, commandsFor(store, step.intents, actor), actor, at);
    case 'undo':
      return store.undo(JOURNEY, actor, at);
    case 'redo':
      return store.redo(JOURNEY, actor, at);
  }
}

/**
 * Creates an empty database file in WAL mode, which SQLite keeps in the file. The store itself
 * uses SQLite's default rollback journal, and store.test.ts covers persistence in that mode.
 * Here WAL keeps 100 file-backed runs affordable: a rollback-journal commit costs several
 * milliseconds of disk syncs on Windows, a WAL commit a fraction of one. The store's own code
 * runs exactly the same either way.
 */
function createWalFile(path: string): void {
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA journal_mode = WAL');
  } finally {
    db.close();
  }
}

/** How often each kind of outcome happened across all runs, to show the properties bite. */
type Tally = Record<string, number>;

function count(tally: Tally, step: Step, result: StoreResult<WriteResult>): void {
  let outcome: string = result.ok ? 'ok' : result.error.code;
  if (!result.ok && result.error.message.startsWith('There is nothing to')) {
    outcome = 'nothing';
  }
  const key = `${step.kind}:${outcome}`;
  tally[key] = (tally[key] ?? 0) + 1;
}

describe('BlueprintStore: replay property', () => {
  let dir: string;
  let fileRuns = 0;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'journeymapper-replay-'));
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it(
    'rebuilds exactly the stored state after every step, and after reopening a file store',
    () => {
      const tally: Tally = {};
      fc.assert(
        fc.property(arbSteps, (steps) => {
          const memory = openSeeded(':memory:');
          try {
            let lastSeq = memory.readLog().length;
            for (const [index, step] of steps.entries()) {
              const result = runStep(memory, step, index);
              count(tally, step, result);
              // A write takes the next seq; a rejected one uses none up (the next write shows it).
              if (result.ok) {
                lastSeq += 1;
                expect(result.value.entry.seq).toBe(lastSeq);
              }
              expect(memory.rebuild()).toStrictEqual(memory.state());
            }
            const log = memory.readLog();
            expect(log.map((entry) => entry.seq)).toStrictEqual(
              Array.from({ length: lastSeq }, (_, index) => index + 1),
            );

            // The same steps against a file store give the same log and state, and so does
            // the file after closing and reopening it.
            fileRuns += 1;
            const path = join(dir, `run-${fileRuns}.sqlite`);
            createWalFile(path);
            const file = openSeeded(path);
            try {
              for (const [index, step] of steps.entries()) {
                runStep(file, step, index);
              }
            } finally {
              file.close();
            }
            const reopened = BlueprintStore.open(path);
            try {
              expect(reopened.readLog()).toStrictEqual(log);
              expect(reopened.state()).toStrictEqual(memory.state());
              expect(reopened.rebuild()).toStrictEqual(reopened.state());
            } finally {
              reopened.close();
            }
          } finally {
            memory.close();
          }
        }),
        { numRuns: NUM_RUNS },
      );

      // Every kind of outcome turns up, so the property covers undo and redo, not only writes.
      for (const key of ['do:ok', 'undo:ok', 'redo:ok', 'undo:nothing', 'redo:nothing']) {
        expect(tally[key], key).toBeGreaterThan(0);
      }
      const keys = Object.keys(tally);
      expect(
        keys.some((key) => key.startsWith('do:') && key !== 'do:ok'),
        'some writes are rejected',
      ).toBe(true);
      expect(
        keys.some((key) => /^(undo|redo):(?!ok$|nothing$)/.test(key)),
        "some undos or redos fail because the other actor's changes broke the inverse",
      ).toBe(true);
    },
    PROPERTY_TIMEOUT_MS,
  );

  it(
    'undo right after a change restores the state before it, and redo the state after it',
    () => {
      let checked = 0;
      fc.assert(
        fc.property(arbSteps, (steps) => {
          const store = openSeeded(':memory:');
          try {
            for (const [index, step] of steps.entries()) {
              const before = store.state();
              const result = runStep(store, step, index);
              if (step.kind !== 'do' || !result.ok) {
                continue;
              }
              const after = store.state();
              const actor = ACTORS[step.actor] ?? fixedActor;

              const undone = must(store.undo(JOURNEY, actor, time(index + 1)));
              expect(undone.entry.targetSeq).toBe(result.value.entry.seq);
              expect(store.state()).toStrictEqual(before);

              must(store.redo(JOURNEY, actor, time(index + 1)));
              expect(store.state()).toStrictEqual(after);
              checked += 1;
            }
            expect(store.rebuild()).toStrictEqual(store.state());
          } finally {
            store.close();
          }
        }),
        { numRuns: NUM_RUNS },
      );
      expect(checked).toBeGreaterThan(NUM_RUNS);
    },
    PROPERTY_TIMEOUT_MS,
  );
});
