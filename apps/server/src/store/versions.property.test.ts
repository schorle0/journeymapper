import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import fc from 'fast-check';
import { apply, applyAll, officialVersion } from '@journeymapper/model';
import type { Actor, AnyCommand, Branch, Command, Id, JourneySnapshot } from '@journeymapper/model';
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
import type { StoreResult } from './index.js';

// Property tests for versions and branches in the store (BRANCH-CONTRACT 3, B47, B48): random
// steps that mix changes, undos, redos, releases and every branch method, by two actors.
// - After every step, replaying the log rebuilds exactly the state, versions included.
// - A released version holds the draft as it was when it was released, and never changes.
// - A branch step never touches the log or the state.
// - Every stored branch applies to its version, and the branch revs are one counter.
// - A file store holds the same log, state, branches and discards after reopening.

const ACTORS: readonly Actor[] = [fixedActor, { kind: 'assistant', client: 'claude-code' }];
type ActorIndex = 0 | 1;
const CLAUDE: Actor = { kind: 'assistant', client: 'claude-code' };
/** Builds the starting journeys, so neither actor can undo them away. */
const SETUP: Actor = { kind: 'assistant', client: 'test-setup' };

const SERVICE = IDS.service;
const JOURNEY = IDS.journey;
/** An empty journey: releases of it hold an empty snapshot, and child journey links point at it. */
const CHILD = fixtureId(3);
/** A journey id that nothing has. */
const MISSING = fixtureId(99);
const JOURNEYS: readonly Id[] = [JOURNEY, CHILD, MISSING];

const PROPERTY_TIMEOUT_MS = 60_000;
const NUM_RUNS = 60;

type BranchStatusMove = 'private' | 'shared';

type Step =
  | { kind: 'do'; actor: ActorIndex; intents: Intent[] }
  | { kind: 'undo'; actor: ActorIndex }
  | { kind: 'redo'; actor: ActorIndex }
  | { kind: 'release'; journey: number; number: 1 | 2; id: 'fresh' | 'reuse' | 'journey' }
  | { kind: 'save'; journey: number; stage: number | null; actor: ActorIndex }
  | { kind: 'record'; pick: number | null; intents: Intent[] }
  | { kind: 'append'; pick: number; actor: ActorIndex; intents: Intent[] }
  | { kind: 'undoBranch'; pick: number; actor: ActorIndex }
  | { kind: 'status'; pick: number; status: BranchStatusMove; actor: ActorIndex }
  | { kind: 'discard'; pick: number; actor: ActorIndex };

const BRANCH_STEPS: ReadonlySet<Step['kind']> = new Set([
  'save',
  'record',
  'append',
  'undoBranch',
  'status',
  'discard',
]);

/** Mostly the first actor, who authors most branches, so their changes get through. */
const arbActor = fc.oneof(
  { weight: 3, arbitrary: fc.constant<ActorIndex>(0) },
  { weight: 1, arbitrary: fc.constant<ActorIndex>(1) },
);
/** Which branch a step acts on: often the latest one written, which is the likeliest to change. */
const arbPick = fc.oneof(
  { weight: 2, arbitrary: fc.constant(0) },
  { weight: 1, arbitrary: fc.nat({ max: 20 }) },
);
const arbIntents = fc.array(arbIntent, { minLength: 1, maxLength: 3 });

const arbDoStep: fc.Arbitrary<Step> = fc.record({
  kind: fc.constant<'do'>('do'),
  actor: arbActor,
  intents: arbIntents,
});

const arbStep: fc.Arbitrary<Step> = fc.oneof(
  { weight: 3, arbitrary: arbDoStep },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant<'undo'>('undo'), actor: arbActor }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant<'redo'>('redo'), actor: arbActor }) },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant<'release'>('release'),
      journey: fc.oneof(
        { weight: 6, arbitrary: fc.constant(0) },
        { weight: 2, arbitrary: fc.constant(1) },
        { weight: 2, arbitrary: fc.constant(2) },
      ),
      number: fc.oneof(
        { weight: 5, arbitrary: fc.constant<1>(1) },
        { weight: 1, arbitrary: fc.constant<2>(2) },
      ),
      id: fc.oneof(
        { weight: 5, arbitrary: fc.constant<'fresh'>('fresh') },
        { weight: 1, arbitrary: fc.constant<'reuse'>('reuse') },
        { weight: 1, arbitrary: fc.constant<'journey'>('journey') },
      ),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant<'save'>('save'),
      journey: fc.oneof(
        { weight: 4, arbitrary: fc.constant(0) },
        { weight: 1, arbitrary: fc.constant(1) },
      ),
      stage: fc.option(fc.nat({ max: 5 }), { nil: null }),
      actor: arbActor,
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'record'>('record'),
      pick: fc.option(arbPick, { nil: null }),
      intents: arbIntents,
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant<'append'>('append'),
      pick: arbPick,
      actor: arbActor,
      intents: arbIntents,
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'undoBranch'>('undoBranch'),
      pick: arbPick,
      actor: arbActor,
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'status'>('status'),
      pick: arbPick,
      status: fc.constantFrom<BranchStatusMove>('private', 'shared'),
      actor: arbActor,
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant<'discard'>('discard'),
      pick: arbPick,
      actor: arbActor,
    }),
  },
);

/** Gives every intent in the run its own seed, so the ids a run makes never clash by accident. */
function restampSeeds(steps: Step[]): Step[] {
  let seed = 0;
  return steps.map((step) =>
    'intents' in step
      ? { ...step, intents: step.intents.map((intent) => ({ ...intent, seed: seed++ })) }
      : step,
  );
}

/** The journey's first release, after a few changes, so branches have a version to start from. */
const RELEASE_JOURNEY: Step = { kind: 'release', journey: 0, number: 1, id: 'fresh' };

/** A few changes, the journey's release, then up to 40 random steps. */
const arbSteps = fc
  .tuple(fc.array(arbDoStep, { maxLength: 4 }), fc.array(arbStep, { maxLength: 40, size: 'max' }))
  .map(([before, after]) => restampSeeds([...before, RELEASE_JOURNEY, ...after]));

function time(n: number): string {
  return new Date(Date.UTC(2026, 9, 20, 12, 0, 0) + n * 1000).toISOString();
}

function must<T>(result: StoreResult<T>): T {
  if (!result.ok) {
    throw new Error(`Expected success, got ${result.error.code}: ${result.error.message}`);
  }
  return result.value;
}

/**
 * A store with one service, the small fixture journey with its elements and links (so branch
 * commands have something to change), and an empty child journey.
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
  must(store.execute(JOURNEY, [...smallJourneyCommands], SETUP, time(0)));
  return store;
}

/** The generated child journey links point at a journey that exists, so they can succeed. */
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

/** Turns intents into commands, each against the snapshot the ones before it would leave. */
function commandsFrom(
  store: BlueprintStore,
  start: JourneySnapshot,
  intents: readonly Intent[],
  actor: Actor,
): Command[] {
  let snapshot = start;
  return intents.map((intent) => {
    const cmd = withExistingChild(store, intentToCommand(snapshot, intent));
    const result = apply(snapshot, cmd, actor);
    if (result.ok) {
      snapshot = result.snapshot;
    }
    return cmd;
  });
}

/** A branch's state: its version's snapshot with its commands applied. */
function branchState(store: BlueprintStore, branch: Branch): JourneySnapshot {
  const version = store.getVersion(branch.baseVersionId);
  if (version === undefined) {
    throw new Error(`The branch ${branch.id} is based on a version the store doesn't hold.`);
  }
  const applied = applyAll(version.snapshot, branch.commands, fixedActor);
  if (!applied.ok) {
    throw new Error(
      `The branch ${branch.id} doesn't apply to its version: ${applied.error.message}`,
    );
  }
  return applied.snapshot;
}

/** The branch at `pick` among the stored ones, latest written first. */
function pickBranch(store: BlueprintStore, pick: number): Branch | undefined {
  const branches = store
    .branchesSince(0)
    .map(({ branch }) => branch)
    .reverse();
  return branches.length === 0 ? undefined : branches[pick % branches.length];
}

/** What a run of steps needs besides the store: its ids, and what each release must hold. */
interface RunContext {
  nextId: number;
  /** For each released version: the draft of its journey just before it was released. */
  released: Map<Id, JourneySnapshot>;
}

function freshId(run: RunContext): Id {
  run.nextId += 1;
  return fixtureId(60_000 + run.nextId);
}

function runStep(
  store: BlueprintStore,
  run: RunContext,
  step: Step,
  index: number,
): StoreResult<unknown> {
  const at = time(index + 1);
  const unknownBranch = fixtureId(59_999);
  switch (step.kind) {
    case 'do': {
      const actor = ACTORS[step.actor] ?? fixedActor;
      const draft = store.getJourney(JOURNEY)?.draft;
      if (draft === undefined) {
        throw new Error('The journey is missing.');
      }
      return store.execute(JOURNEY, commandsFrom(store, draft, step.intents, actor), actor, at);
    }
    case 'undo':
      return store.undo(JOURNEY, ACTORS[step.actor] ?? fixedActor, at);
    case 'redo':
      return store.redo(JOURNEY, ACTORS[step.actor] ?? fixedActor, at);
    case 'release': {
      const journeyId = JOURNEYS[step.journey] ?? MISSING;
      const existing = Object.keys(store.state().versions);
      let id = freshId(run);
      if (step.id === 'journey') {
        id = JOURNEY;
      } else if (step.id === 'reuse' && existing.length > 0) {
        id = existing[index % existing.length] ?? id;
      }
      const draft = store.getJourney(journeyId)?.draft;
      const result = store.execute(
        null,
        [
          {
            type: 'releaseVersion',
            version: { id, journeyId, number: step.number, note: 'Version 1', releasedAt: at },
          },
        ],
        SETUP,
        at,
      );
      if (result.ok && draft !== undefined) {
        run.released.set(id, draft);
      }
      return result;
    }
    case 'save': {
      const journeyId = JOURNEYS[step.journey] ?? MISSING;
      const version = officialVersion(store.state(), journeyId);
      const stages = Object.keys(version?.snapshot.stages ?? {}).sort();
      const stageId =
        step.stage === null ? undefined : stages[step.stage % Math.max(stages.length, 1)];
      return store.saveAccount(
        {
          journeyId,
          authorRole: 'Ward nurse',
          text: `Account ${index}`,
          ...(stageId === undefined ? {} : { stageId }),
        },
        ACTORS[step.actor] ?? fixedActor,
        at,
        freshId(run),
      );
    }
    case 'record': {
      const newId = (): Id => freshId(run);
      if (step.pick === null) {
        const version = officialVersion(store.state(), JOURNEY);
        const base = version?.snapshot ?? store.getJourney(JOURNEY)?.draft;
        if (base === undefined) {
          throw new Error('The journey is missing.');
        }
        return store.recordBranch(
          {
            journeyId: JOURNEY,
            authorRole: 'GP',
            account: { text: `Account ${index}` },
            commands: commandsFrom(store, base, step.intents, CLAUDE),
          },
          CLAUDE,
          at,
          newId,
        );
      }
      const branch = pickBranch(store, step.pick);
      const base = branch === undefined ? undefined : store.getVersion(branch.baseVersionId);
      const commands =
        base === undefined ? [] : commandsFrom(store, base.snapshot, step.intents, CLAUDE);
      return store.recordBranch(
        { branchId: branch?.id ?? unknownBranch, commands },
        CLAUDE,
        at,
        newId,
      );
    }
    case 'append': {
      const actor = ACTORS[step.actor] ?? fixedActor;
      const branch = pickBranch(store, step.pick);
      if (branch === undefined) {
        return store.appendBranchCommands(unknownBranch, [], actor);
      }
      const commands = commandsFrom(store, branchState(store, branch), step.intents, actor);
      return store.appendBranchCommands(branch.id, commands, actor);
    }
    case 'undoBranch':
      return store.undoBranchCommand(
        pickBranch(store, step.pick)?.id ?? unknownBranch,
        ACTORS[step.actor] ?? fixedActor,
      );
    case 'status':
      return store.setBranchStatus(
        pickBranch(store, step.pick)?.id ?? unknownBranch,
        step.status,
        ACTORS[step.actor] ?? fixedActor,
      );
    case 'discard':
      return store.discardBranch(
        pickBranch(store, step.pick)?.id ?? unknownBranch,
        ACTORS[step.actor] ?? fixedActor,
      );
  }
}

/** Creates an empty database file in WAL mode, for speed (see replay.property.test.ts). */
function createWalFile(path: string): void {
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA journal_mode = WAL');
  } finally {
    db.close();
  }
}

type Tally = Record<string, number>;

function count(tally: Tally, step: Step, result: StoreResult<unknown>): void {
  const key = `${step.kind}:${result.ok ? 'ok' : result.error.code}`;
  tally[key] = (tally[key] ?? 0) + 1;
}

describe('BlueprintStore: versions and branches property', () => {
  let dir: string;
  let fileRuns = 0;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'journeymapper-versions-'));
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it(
    'keeps replay equal to the state, versions as released, and branches off the log',
    () => {
      const tally: Tally = {};
      fc.assert(
        fc.property(arbSteps, (steps) => {
          const memory = openSeeded(':memory:');
          const run: RunContext = { nextId: 0, released: new Map() };
          try {
            for (const [index, step] of steps.entries()) {
              const branchStep = BRANCH_STEPS.has(step.kind);
              const log = branchStep ? memory.readLog() : [];
              const state = memory.state();
              const result = runStep(memory, run, step, index);
              count(tally, step, result);

              expect(memory.rebuild()).toStrictEqual(memory.state());
              if (branchStep) {
                expect(memory.readLog()).toStrictEqual(log);
                expect(memory.state()).toBe(state);
              }
              const { versions } = memory.state();
              expect(Object.keys(versions).sort()).toStrictEqual([...run.released.keys()].sort());
              for (const [id, snapshot] of run.released) {
                expect(versions[id]?.snapshot).toStrictEqual(snapshot);
              }
            }

            // Every stored branch applies to its version, and one counter covers every write.
            const kept = memory.branchesSince(0);
            const discarded = memory.discardedBranchesSince(0);
            for (const { branch } of kept) {
              branchState(memory, branch);
            }
            const revs = [...kept, ...discarded].map(({ rev }) => rev);
            expect(new Set(revs).size).toBe(revs.length);
            expect(memory.branchesRev()).toBe(revs.length === 0 ? 0 : Math.max(...revs));

            // The same steps against a file store give the same everything after reopening.
            fileRuns += 1;
            const path = join(dir, `run-${fileRuns}.sqlite`);
            createWalFile(path);
            const file = openSeeded(path);
            try {
              const fileRun: RunContext = { nextId: 0, released: new Map() };
              for (const [index, step] of steps.entries()) {
                runStep(file, fileRun, step, index);
              }
            } finally {
              file.close();
            }
            const reopened = BlueprintStore.open(path);
            try {
              expect(reopened.readLog()).toStrictEqual(memory.readLog());
              expect(reopened.state()).toStrictEqual(memory.state());
              expect(reopened.rebuild()).toStrictEqual(reopened.state());
              expect(reopened.branchesSince(0)).toStrictEqual(kept);
              expect(reopened.discardedBranchesSince(0)).toStrictEqual(discarded);
            } finally {
              reopened.close();
            }
          } finally {
            memory.close();
          }
        }),
        { numRuns: NUM_RUNS },
      );

      // The runs reach both sides of every kind of step, so the properties bite.
      for (const key of [
        'release:ok',
        'release:INVALID_COMMAND',
        'release:DUPLICATE_ID',
        'save:ok',
        'save:NO_VERSION',
        'record:ok',
        'record:INVALID_BRANCH',
        'append:ok',
        'append:WRONG_STATUS',
        'undoBranch:ok',
        'status:ok',
        'status:WRONG_STATUS',
        'discard:ok',
        'do:ok',
        'undo:ok',
      ]) {
        expect(tally[key], key).toBeGreaterThan(0);
      }
    },
    PROPERTY_TIMEOUT_MS,
  );
});
