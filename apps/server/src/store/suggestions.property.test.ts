import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import fc from 'fast-check';
import {
  apply,
  applyAll,
  BLUEPRINT_COMMAND_TYPES,
  dependencyClosure,
  describeCommands,
  emptySnapshot,
  LOCAL_USER,
  lineDependencies,
  previewSuggestion,
  RECORD_COMMAND_TYPES,
  WORKSPACE_COMMAND_TYPES,
} from '@journeymapper/model';
import type {
  Actor,
  AnyCommand,
  Command,
  Id,
  JourneySnapshot,
  LogEntry,
  Suggestion,
  WorkspaceState,
} from '@journeymapper/model';
import { arbIntents, fixedActor, fixtureId, intentToCommand } from '@journeymapper/model/testing';
import type { Intent } from '@journeymapper/model/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadSeed } from '../seed/load.js';
import type { LoadedSeed } from '../seed/load.js';
import { BlueprintStore } from './index.js';
import type { StoreResult } from './index.js';

// Property tests for the store's suggestions (MCP contract sections 4.2 and 6, part 2), on the
// seeded demo blueprint:
// - Filing a suggestion, valid or not, changes nothing but the suggestions table: after every
//   call the state, the log and the state tables are exactly as before.
// - Accepting a random selection of a random suggestion's lines gives exactly the draft that
//   applying the preview's applied lines gives, as one more log entry (two for a new journey),
//   with the status the selection says; a selection with a line that can't apply writes nothing.

const NOW = '2026-10-18T12:00:00.000Z';
const PERSON: Actor = fixedActor;
const CLAUDE: Actor = { kind: 'assistant', client: 'claude-code' };

/** Each property must finish within a minute, even on a busy machine. */
const PROPERTY_TIMEOUT_MS = 60_000;
const NUM_RUNS = 100;
/** The longest suggestion the generators make, in intents; the selection masks are this long. */
const MAX_LINES = 15;

/** Fresh ids for suggestions and new journeys, never repeated across runs. */
let lastId = 0;
function freshId(): Id {
  lastId += 1;
  return fixtureId(50_000 + lastId);
}

function must<T>(result: StoreResult<T>): T {
  if (!result.ok) {
    throw new Error(`Expected success, got ${result.error.code}: ${result.error.message}`);
  }
  return result.value;
}

function journeyOf(seeded: LoadedSeed, key: string): Id {
  const id = seeded.journeyIds[key];
  if (id === undefined) {
    throw new Error(`Expected the seed to have the journey "${key}".`);
  }
  return id;
}

function draftOf(store: BlueprintStore, journeyId: Id): JourneySnapshot {
  const journey = store.getJourney(journeyId);
  if (journey === undefined) {
    throw new Error(`Expected the store to hold the journey ${journeyId}.`);
  }
  return journey.draft;
}

/** A new journey's starting point, as accepting one builds it. */
function newJourneyBase(id: Id, serviceId: Id, name: string): JourneySnapshot {
  return emptySnapshot({ id, serviceId, name, stageIds: [], laneIds: [], gapThreshold: 3 });
}

/**
 * The generated intents link elements to child journeys that don't exist, which the workspace
 * rejects and a preview can't see. Point those at the seed's child journey, so they can succeed;
 * the unit tests cover the missing child journey on their own.
 */
function withExistingChild(state: WorkspaceState, child: Id, cmd: Command): Command {
  const exists = (id: Id): boolean => state.journeys[id] !== undefined;
  if (cmd.type === 'addElement') {
    const childId = cmd.element.childJourneyId;
    if (childId !== undefined && !exists(childId)) {
      return { ...cmd, element: { ...cmd.element, childJourneyId: child } };
    }
  }
  if (cmd.type === 'attachChildJourney' && !exists(cmd.childJourneyId)) {
    return { ...cmd, childJourneyId: child };
  }
  return cmd;
}

/**
 * The commands of a random run that applied, in order, folded like `runIntents` from
 * `@journeymapper/model/testing`, with child journeys pointed at one that exists: a suggestion
 * that applies cleanly in full.
 */
function cleanCommands(
  base: JourneySnapshot,
  intents: readonly Intent[],
  fixChild?: { state: WorkspaceState; child: Id },
): Command[] {
  let current = base;
  const commands: Command[] = [];
  for (const intent of intents) {
    let command = intentToCommand(current, intent);
    if (fixChild !== undefined) {
      command = withExistingChild(fixChild.state, fixChild.child, command);
    }
    const result = apply(current, command, CLAUDE);
    if (result.ok) {
      current = result.snapshot;
      commands.push(command);
    }
  }
  return commands;
}

/** How often each kind of outcome happened across all runs, to show the properties bite. */
type Tally = Record<string, number>;

function count(tally: Tally, key: string): void {
  tally[key] = (tally[key] ?? 0) + 1;
}

// --- Filing changes nothing but the suggestions table (contract 6, part 2) ----------------------

/** One call to `fileSuggestion`: a valid suggestion, or one broken in some way. */
type FileCall =
  | { kind: 'valid'; newJourney: boolean; intents: Intent[]; sourceText: string | null }
  | { kind: 'junkCommands'; intents: Intent[]; junk: unknown[] }
  | { kind: 'badField'; intents: Intent[]; field: number; junk: unknown }
  | { kind: 'notPending'; intents: Intent[]; status: 'accepted' | 'partly' | 'rejected' }
  | { kind: 'repeatId'; pick: number };

const ALL_COMMAND_TYPES: readonly string[] = [
  ...BLUEPRINT_COMMAND_TYPES,
  ...RECORD_COMMAND_TYPES,
  ...WORKSPACE_COMMAND_TYPES,
];

/** Junk that looks a little like a command, or nothing like one. */
const arbJunkCommand: fc.Arbitrary<unknown> = fc.oneof(
  fc.anything(),
  fc.record(
    {
      type: fc.oneof(fc.constantFrom(...ALL_COMMAND_TYPES), fc.string()),
      stageId: fc.oneof(fc.string(), fc.constant(fixtureId(1))),
      name: fc.anything(),
      element: fc.anything(),
    },
    { requiredKeys: ['type'] },
  ),
);

const arbFileIntents = arbIntents({ minLength: 0, maxLength: MAX_LINES });

const arbFileCall: fc.Arbitrary<FileCall> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant<'valid'>('valid'),
      newJourney: fc.boolean(),
      intents: arbFileIntents,
      sourceText: fc.option(fc.string({ maxLength: 40 })),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'junkCommands'>('junkCommands'),
      intents: arbFileIntents,
      junk: fc.array(arbJunkCommand, { minLength: 1, maxLength: 3 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'badField'>('badField'),
      intents: arbFileIntents,
      field: fc.nat({ max: 99 }),
      junk: fc.anything(),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant<'notPending'>('notPending'),
      intents: arbFileIntents,
      status: fc.constantFrom<'accepted' | 'partly' | 'rejected'>('accepted', 'partly', 'rejected'),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant<'repeatId'>('repeatId'), pick: fc.nat() }),
  },
);

/** Ways to break one field of a valid suggestion. The schema must refuse every one. */
const BREAK_FIELD: readonly ((suggestion: Suggestion, junk: unknown) => unknown)[] = [
  (s) => ({ ...s, id: 'not-an-id' }),
  (s, junk) => ({ ...s, journeyId: typeof junk === 'string' ? `x${junk}` : 42 }),
  (s) => ({ ...s, target: { kind: 'newJourney', serviceId: s.journeyId, name: '   ' } }),
  (s, junk) => ({ ...s, target: { kind: 'elsewhere', junk } }),
  (s) => ({ ...s, target: { kind: 'draft', extra: true } }),
  (s) => ({ ...s, summary: 'one line' }),
  (s) => ({ ...s, summary: [...s.summary, 7] }),
  (s) => ({ ...s, source: { kind: 'robot' } }),
  (s) => ({ ...s, status: 'maybe' }),
  (s) => ({ ...s, createdAt: 'yesterday' }),
  (s) => ({ ...s, sourceText: 7 }),
  (s, junk) => ({ ...s, extra: junk }),
  (s) => ({ ...s, commands: 'everything' }),
  (s) => Object.fromEntries(Object.entries(s).filter(([key]) => key !== 'createdAt')),
];

/**
 * Every row of the state tables and the log, exactly as SQLite holds them, read through a
 * connection of its own: what a filing must never change, even where the store's cache can't see.
 */
function rawRows(path: string): unknown {
  const raw = new DatabaseSync(path, { readOnly: true });
  try {
    const all = (sql: string): unknown[] =>
      raw
        .prepare(sql)
        .all()
        .map((row) => ({ ...row }));
    return {
      log: all('SELECT * FROM command_log ORDER BY seq'),
      services: all('SELECT * FROM services ORDER BY id'),
      journeys: all('SELECT * FROM journeys ORDER BY id'),
    };
  } finally {
    raw.close();
  }
}

/**
 * Creates an empty database file in WAL mode, which SQLite keeps in the file, so the many small
 * commits stay affordable on Windows (see replay.property.test.ts). The store's own code runs
 * exactly the same either way.
 */
function createWalFile(path: string): void {
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA journal_mode = WAL');
  } finally {
    db.close();
  }
}

describe('BlueprintStore: filing a suggestion changes nothing but the suggestions table', () => {
  let dir: string;
  let path: string;
  let store: BlueprintStore;
  let seeded: LoadedSeed;
  let baseline: { state: WorkspaceState; log: LogEntry[]; rows: unknown };

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'journeymapper-file-suggestions-'));
    path = join(dir, 'blueprint.sqlite');
    createWalFile(path);
    store = BlueprintStore.open(path);
    seeded = must(loadSeed(store, { now: NOW }));
    baseline = { state: store.state(), log: store.readLog(), rows: rawRows(path) };
  });

  afterAll(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it(
    'leaves the state, the log and the state tables exactly as they were after every call',
    () => {
      const tally: Tally = {};
      const filedIds: Id[] = [];
      const frailty = journeyOf(seeded, 'frailty');

      /** A valid suggestion built from the intents' successful steps. */
      const build = (intents: readonly Intent[], newJourney: boolean): Suggestion => {
        const journeyId = newJourney ? freshId() : frailty;
        const base = newJourney
          ? newJourneyBase(journeyId, seeded.serviceId, 'A new journey')
          : draftOf(store, frailty);
        const commands = cleanCommands(base, intents);
        return {
          id: freshId(),
          journeyId,
          target: newJourney
            ? { kind: 'newJourney', serviceId: seeded.serviceId, name: 'A new journey' }
            : { kind: 'draft' },
          commands,
          summary: describeCommands(base, commands),
          source: CLAUDE,
          status: 'pending',
          createdAt: NOW,
        };
      };

      const toSuggestion = (call: FileCall): Suggestion => {
        switch (call.kind) {
          case 'valid': {
            const suggestion = build(call.intents, call.newJourney);
            return call.sourceText === null
              ? suggestion
              : { ...suggestion, sourceText: call.sourceText };
          }
          case 'junkCommands': {
            const suggestion = build(call.intents, false);
            return {
              ...suggestion,
              commands: [...suggestion.commands, ...call.junk],
            } as Suggestion;
          }
          case 'badField': {
            const broken = BREAK_FIELD[call.field % BREAK_FIELD.length];
            return broken?.(build(call.intents, false), call.junk) as Suggestion;
          }
          case 'notPending':
            return { ...build(call.intents, false), status: call.status };
          case 'repeatId': {
            const id = filedIds[call.pick % Math.max(filedIds.length, 1)] ?? freshId();
            return { ...build([], false), id };
          }
        }
      };

      fc.assert(
        fc.property(fc.array(arbFileCall, { minLength: 1, maxLength: 4 }), (calls) => {
          for (const call of calls) {
            const revBefore = store.suggestionsRev();
            const suggestion = toSuggestion(call);
            const result = store.fileSuggestion(suggestion);
            count(tally, `${call.kind}:${result.ok ? 'ok' : result.error.code}`);

            expect(store.state()).toStrictEqual(baseline.state);
            expect(store.readLog()).toStrictEqual(baseline.log);
            expect(rawRows(path)).toStrictEqual(baseline.rows);

            if (result.ok) {
              filedIds.push(result.value.id);
              expect(store.suggestionsRev()).toBe(revBefore + 1);
              expect(store.getSuggestion(result.value.id)).toStrictEqual(result.value);
            } else {
              expect(store.suggestionsRev()).toBe(revBefore);
            }
          }
        }),
        { numRuns: NUM_RUNS },
      );

      // Both outcomes turn up, and every kind of refusal.
      for (const key of [
        'valid:ok',
        'junkCommands:INVALID_SUGGESTION',
        'badField:INVALID_SUGGESTION',
        'notPending:NOT_PENDING',
        'repeatId:DUPLICATE_ID',
      ]) {
        expect(tally[key], key).toBeGreaterThan(0);
      }
      expect(Object.keys(tally).filter((key) => key.startsWith('badField:'))).toStrictEqual([
        'badField:INVALID_SUGGESTION',
      ]);
      expect(Object.keys(tally).filter((key) => key.startsWith('notPending:'))).toStrictEqual([
        'notPending:NOT_PENDING',
      ]);
    },
    PROPERTY_TIMEOUT_MS,
  );
});

// --- Accepting applies exactly the preview's applied lines ---------------------------------------

/**
 * Which lines to tick: all of them; a random mask, closed under what each line needs or not; or
 * every line but those that one line needs, which leaves that line, or one before it, unable to
 * apply (or every line but the last, when no line needs another).
 */
type Selection =
  | { kind: 'all' }
  | { kind: 'mask'; mask: boolean[]; closed: boolean }
  | { kind: 'withoutNeeds'; pick: number };

interface AcceptCase {
  newJourney: boolean;
  intents: Intent[];
  selection: Selection;
}

const arbMask = fc.array(fc.boolean(), { minLength: MAX_LINES, maxLength: MAX_LINES });

/**
 * A few lines that build structure, then anything, so that later lines often need earlier ones
 * and a new journey has stages and lanes to put things in. Seeds are restamped across the whole
 * list, so every id it makes is unique.
 */
const arbSuggestionIntents: fc.Arbitrary<Intent[]> = fc
  .tuple(
    arbIntents({ minLength: 1, maxLength: 4, types: ['addStage', 'addLane', 'addElement'] }),
    arbIntents({ minLength: 0, maxLength: MAX_LINES - 4 }),
  )
  .map(([first, rest]) => [...first, ...rest].map((intent, seed) => ({ ...intent, seed })));

const arbAcceptCase: fc.Arbitrary<AcceptCase> = fc.record({
  newJourney: fc.boolean(),
  intents: arbSuggestionIntents,
  selection: fc.oneof(
    { weight: 1, arbitrary: fc.constant<Selection>({ kind: 'all' }) },
    {
      weight: 2,
      arbitrary: fc.record({
        kind: fc.constant<'mask'>('mask'),
        mask: arbMask,
        closed: fc.constant(true),
      }),
    },
    {
      weight: 1,
      arbitrary: fc.record({
        kind: fc.constant<'mask'>('mask'),
        mask: arbMask,
        closed: fc.constant(false),
      }),
    },
    {
      weight: 2,
      arbitrary: fc.record({ kind: fc.constant<'withoutNeeds'>('withoutNeeds'), pick: fc.nat() }),
    },
  ),
});

/** One tick per line, from the selection; never none, so the accept has something to do. */
function ticksFor(selection: Selection, base: JourneySnapshot, commands: Command[]): boolean[] {
  const deps = lineDependencies(base, commands);
  switch (selection.kind) {
    case 'all':
      return commands.map(() => true);
    case 'withoutNeeds': {
      // When no line needs another, leaves out the last line instead, if there are two or more.
      const needy = deps.flatMap((needs, line) => (needs.length > 0 ? [line] : []));
      const line = needy[selection.pick % Math.max(needy.length, 1)];
      const last = commands.length > 1 ? [commands.length - 1] : [];
      const left = new Set(line === undefined ? last : deps[line]);
      return commands.map((_, index) => !left.has(index));
    }
    case 'mask': {
      const ticks = commands.map((_, index) => selection.mask[index] === true);
      if (!ticks.includes(true)) {
        ticks[0] = true;
      }
      if (selection.closed) {
        for (const [line, ticked] of [...ticks.entries()]) {
          if (ticked) {
            for (const needed of dependencyClosure(deps, line, 'needs')) {
              ticks[needed] = true;
            }
          }
        }
      }
      return ticks;
    }
  }
}

describe('BlueprintStore: accepting applies exactly the lines the preview applies', () => {
  let seeded: LoadedSeed;
  let seedState: WorkspaceState;
  /**
   * The seed's own log, in its seq order, with each run of consecutive entries for the same journey
   * (or for the workspace) joined into one. Taken from the log, not rebuilt from the command
   * types, so it follows whatever order `loadSeed` writes: today the workspace, each journey in
   * turn, then the release of each journey's version 1, which has to come after that journey's
   * commands.
   */
  let seedBatches: { journeyId: Id | null; commands: AnyCommand[] }[];

  beforeAll(() => {
    const store = BlueprintStore.open(':memory:');
    try {
      seeded = must(loadSeed(store, { now: NOW }));
      seedState = store.state();
      seedBatches = [];
      for (const { journeyId, commands } of store.readLog()) {
        const last = seedBatches.at(-1);
        if (last?.journeyId === journeyId) {
          last.commands.push(...commands);
        } else {
          seedBatches.push({ journeyId, commands: [...commands] });
        }
      }
    } finally {
      store.close();
    }
  });

  /**
   * A store holding exactly the seed's state, written as a few entries rather than the seed's one
   * per command (see `seedBatches`), so each run can start afresh.
   */
  function openSeeded(): BlueprintStore {
    const store = BlueprintStore.open(':memory:');
    for (const { journeyId, commands } of seedBatches) {
      must(store.execute(journeyId, commands, LOCAL_USER, NOW));
    }
    return store;
  }

  it('starts every run from exactly the seed', () => {
    const store = openSeeded();
    try {
      expect(store.state()).toStrictEqual(seedState);
    } finally {
      store.close();
    }
  });

  it(
    'gives the draft of the applied lines, one more entry (two for a new journey) and the status',
    () => {
      const tally: Tally = {};
      const frailty = journeyOf(seeded, 'frailty');
      const child = journeyOf(seeded, 'medicines');

      fc.assert(
        fc.property(arbAcceptCase, ({ newJourney, intents, selection }) => {
          const store = openSeeded();
          try {
            const journeyId = newJourney ? freshId() : frailty;
            const name = 'A new journey';
            const base = newJourney
              ? newJourneyBase(journeyId, seeded.serviceId, name)
              : draftOf(store, frailty);
            const commands = cleanCommands(base, intents, { state: store.state(), child });
            if (commands.length === 0) {
              count(tally, 'nothing to suggest');
              return;
            }
            const filed = must(
              store.fileSuggestion({
                id: freshId(),
                journeyId,
                target: newJourney
                  ? { kind: 'newJourney', serviceId: seeded.serviceId, name }
                  : { kind: 'draft' },
                commands,
                summary: describeCommands(base, commands),
                source: CLAUDE,
                status: 'pending',
                createdAt: NOW,
              }),
            );

            // The lines as filed: JSON leaves out the keys the generators set to undefined.
            const filedCommands = filed.commands;
            const ticks = ticksFor(selection, base, filedCommands);
            const lines = ticks.flatMap((ticked, index) => (ticked ? [index] : []));
            const preview = previewSuggestion(base, filedCommands, ticks, PERSON);
            const log = store.readLog();
            const state = store.state();
            const rev = store.suggestionsRev();

            const result = store.acceptSuggestion(filed.id, lines, PERSON, NOW);

            const firstFailed = preview.failed[0];
            if (firstFailed !== undefined) {
              // A ticked line can't apply: its reason and position, and nothing written.
              count(tally, 'refused');
              expect(result).toMatchObject({
                ok: false,
                error: { code: preview.lines[firstFailed]?.error?.code },
                index: firstFailed,
              });
              expect(result.ok ? '' : result.error.message).toMatch(
                new RegExp(`^Line ${firstFailed + 1} \\(`),
              );
              expect(store.readLog()).toStrictEqual(log);
              expect(store.state()).toStrictEqual(state);
              expect(store.suggestionsRev()).toBe(rev);
              expect(store.getSuggestion(filed.id)).toStrictEqual(filed);
              return;
            }

            const accepted = must(result);
            const everyLine = lines.length === filedCommands.length;
            count(tally, `${newJourney ? 'new journey' : 'draft'}:${everyLine ? 'all' : 'some'}`);

            const appliedCommands = preview.lines
              .filter((line) => line.status === 'applied')
              .map((line) => line.command);
            const expected = applyAll(base, appliedCommands, PERSON);
            if (!expected.ok) {
              throw new Error(
                `The preview's applied lines should apply: ${expected.error.message}`,
              );
            }
            expect(draftOf(store, journeyId)).toStrictEqual(expected.snapshot);

            const grown = store.readLog();
            expect(grown.slice(0, log.length)).toStrictEqual(log);
            expect(grown).toHaveLength(log.length + (newJourney ? 2 : 1));
            expect(accepted.writes.map((write) => write.entry)).toStrictEqual(
              grown.slice(log.length),
            );
            expect(grown.at(-1)?.commands).toStrictEqual(appliedCommands);
            for (const entry of grown.slice(log.length)) {
              expect(entry.source).toStrictEqual({ kind: 'suggestion', suggestionId: filed.id });
              expect(entry.actor).toStrictEqual(PERSON);
            }

            const status = everyLine ? 'accepted' : 'partly';
            expect(accepted.suggestion).toStrictEqual({ ...filed, status });
            expect(store.getSuggestion(filed.id)).toStrictEqual(accepted.suggestion);
            expect(store.suggestionsRev()).toBe(rev + 1);
            expect(store.rebuild()).toStrictEqual(store.state());

            // Undo by the same person restores the draft; the status stays.
            must(store.undo(journeyId, PERSON, NOW));
            expect(draftOf(store, journeyId)).toStrictEqual(base);
            expect(store.getSuggestion(filed.id)?.status).toBe(status);
            expect(store.rebuild()).toStrictEqual(store.state());
          } finally {
            store.close();
          }
        }),
        { numRuns: NUM_RUNS },
      );

      // Every kind of outcome turns up, so the property covers each path.
      for (const key of [
        'draft:all',
        'draft:some',
        'new journey:all',
        'new journey:some',
        'refused',
      ]) {
        expect(tally[key], key).toBeGreaterThan(0);
      }
    },
    PROPERTY_TIMEOUT_MS,
  );
});
