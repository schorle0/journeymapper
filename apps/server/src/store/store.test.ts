import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { applyToWorkspace } from '@journeymapper/model';
import type { Actor, AnyCommand, Command, Evidence, Id } from '@journeymapper/model';
import {
  fixedActor,
  fixedFreshness,
  fixtureId,
  IDS,
  smallJourneyCommands,
  smallJourneySnapshot,
} from '@journeymapper/model/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { BlueprintStore, SCHEMA_VERSION } from './index.js';
import type { StoreResult } from './index.js';

// Unit tests for the SQLite store (contract section 10): writes, rejections, persistence,
// schema versions and the migration from version 1 (MCP contract 4.1), undo and redo stacks,
// and the workspace rules through the store. Suggestions are in suggestions.test.ts; released
// versions and the migration from version 2 in versions.test.ts; branches in branches.test.ts;
// the decision flow and the migration from version 3 in flow.test.ts and flow.property.test.ts.

/**
 * Schema version 1 exactly as M1 created it, copied here rather than taken from schema.ts, so
 * the migration test keeps testing the files M1 wrote even if the code changes.
 */
const VERSION_1_SCHEMA = `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE command_log (
    seq INTEGER PRIMARY KEY,
    at TEXT NOT NULL,
    actor TEXT NOT NULL,
    journey_id TEXT,
    kind TEXT NOT NULL CHECK (kind IN ('do', 'undo', 'redo')),
    target_seq INTEGER,
    commands TEXT NOT NULL,
    inverse TEXT NOT NULL
  );
  CREATE TABLE services (id TEXT PRIMARY KEY, data TEXT NOT NULL);
  CREATE TABLE journeys (id TEXT PRIMARY KEY, draft TEXT NOT NULL, records TEXT NOT NULL);
`;

const A = fixedActor;
const B: Actor = { kind: 'person', userId: fixtureId(900) };
/** Builds structure in tests, so A's and B's undo stacks start empty. */
const SETUP: Actor = { kind: 'assistant', client: 'test-setup' };

const SERVICE = IDS.service;
const JOURNEY = IDS.journey;
const J2 = fixtureId(3);
const J3 = fixtureId(4);
const { arrive, assess } = IDS.stages;
const { patient, ward } = IDS.lanes;

/** A distinct, valid time for each step of a test. */
function time(n: number): string {
  return new Date(Date.UTC(2026, 9, 17, 12, 0, 0) + n * 1000).toISOString();
}

const createService: AnyCommand = {
  type: 'createService',
  service: { id: SERVICE, name: 'Frailty pathway', audience: 'Older people and their families' },
};

function createJourney(id: Id, name: string, serviceId: Id = SERVICE): AnyCommand {
  return { type: 'createJourney', journey: { id, serviceId, name } };
}

function addElement(
  id: Id,
  title: string,
  extra: { stageId?: Id; laneId?: Id; childJourneyId?: Id } = {},
): Command {
  return {
    type: 'addElement',
    element: {
      id,
      stageId: arrive,
      laneId: patient,
      slot: 0,
      type: 'action',
      title,
      freshness: fixedFreshness,
      ...extra,
    },
  };
}

/** The stages and lanes of the small journey, without its elements and links. */
const structureCommands: Command[] = smallJourneyCommands.filter(
  (cmd) => cmd.type === 'addStage' || cmd.type === 'addLane',
);

function must<T>(result: StoreResult<T>): T {
  if (!result.ok) {
    throw new Error(`Expected success, got ${result.error.code}: ${result.error.message}`);
  }
  return result.value;
}

function codeOf(result: StoreResult<unknown>): string {
  return result.ok ? 'OK' : result.error.code;
}

/** An in-memory store with the service, the journey and its stages and lanes. */
function seeded(path = ':memory:'): BlueprintStore {
  const store = BlueprintStore.open(path);
  must(
    store.execute(null, [createService, createJourney(JOURNEY, 'Hospital discharge')], A, time(0)),
  );
  must(store.execute(JOURNEY, structureCommands, SETUP, time(1)));
  return store;
}

function elementIds(store: BlueprintStore, journeyId: Id = JOURNEY): Id[] {
  return Object.keys(store.getJourney(journeyId)?.draft.elements ?? {}).sort();
}

describe('BlueprintStore: writes', () => {
  it('applies commands, shows them in the journey and logs them with gapless seq', () => {
    const store = BlueprintStore.open(':memory:');
    try {
      const created = must(store.execute(null, [createService], A, time(1)));
      expect(created.events).toStrictEqual([{ type: 'added', entity: 'service', id: SERVICE }]);
      must(store.execute(null, [createJourney(JOURNEY, 'Hospital discharge')], A, time(2)));
      must(store.execute(JOURNEY, structureCommands, A, time(3)));
      const rest = smallJourneyCommands.filter((cmd) => !structureCommands.includes(cmd));
      for (const [index, cmd] of rest.entries()) {
        must(store.execute(JOURNEY, [cmd], A, time(4 + index)));
      }

      expect(store.getJourney(JOURNEY)).toStrictEqual({
        draft: smallJourneySnapshot,
        records: { evidence: {}, metrics: {} },
      });
      const service = {
        id: SERVICE,
        name: 'Frailty pathway',
        audience: 'Older people and their families',
        journeyIds: [JOURNEY],
      };
      expect(store.getService(SERVICE)).toStrictEqual(service);
      expect(store.listServices()).toStrictEqual([service]);
      expect(store.getService(fixtureId(99))).toBeUndefined();
      expect(store.getJourney(fixtureId(99))).toBeUndefined();

      const log = store.readLog();
      expect(log.map((entry) => entry.seq)).toStrictEqual(
        Array.from({ length: 3 + rest.length }, (_, index) => index + 1),
      );
      expect(log[0]).toStrictEqual({
        seq: 1,
        at: time(1),
        actor: A,
        journeyId: null,
        kind: 'do',
        targetSeq: null,
        commands: [createService],
        inverse: [],
      });
      expect(log[2]?.commands).toStrictEqual(structureCommands);
      expect(log[2]?.inverse).toHaveLength(structureCommands.length);
      expect(store.readLog(4).map((entry) => entry.seq)).toStrictEqual(
        log.slice(3).map((entry) => entry.seq),
      );
      expect(store.rebuild()).toStrictEqual(store.state());
    } finally {
      store.close();
    }
  });

  it('returns the entry exactly as the log holds it, with the events', () => {
    const store = seeded();
    try {
      const written = must(
        store.execute(JOURNEY, [addElement(fixtureId(70), 'Ring the bell')], A, time(2)),
      );
      expect(written.entry).toStrictEqual(store.readLog().at(-1));
      expect(written.entry).toMatchObject({
        seq: 3,
        kind: 'do',
        journeyId: JOURNEY,
        targetSeq: null,
      });
      expect(written.entry.inverse).toStrictEqual([
        { type: 'removeElement', elementId: fixtureId(70) },
      ]);
      expect(written.events).toStrictEqual([
        { type: 'added', entity: 'element', id: fixtureId(70) },
      ]);
    } finally {
      store.close();
    }
  });

  it('stores an optional field sent as undefined as absent', () => {
    const store = seeded();
    try {
      const cmd = {
        type: 'removeStage',
        stageId: assess,
        cascade: undefined,
      } as unknown as AnyCommand;
      const written = must(store.execute(JOURNEY, [cmd], A, time(2)));
      expect(written.entry.commands).toStrictEqual([{ type: 'removeStage', stageId: assess }]);
      expect(store.rebuild()).toStrictEqual(store.state());
    } finally {
      store.close();
    }
  });

  it('applies record commands to the journey records, and undoes them', () => {
    const store = seeded();
    try {
      const evidence: Evidence = {
        id: fixtureId(80),
        attachedTo: arrive,
        strength: 'anecdote',
        summary: 'A nurse said so.',
        source: 'Ward round',
        addedBy: A,
        addedAt: time(2),
      };
      must(store.execute(JOURNEY, [{ type: 'addEvidence', evidence }], A, time(2)));
      expect(store.getJourney(JOURNEY)?.records.evidence).toStrictEqual({
        [evidence.id]: evidence,
      });
      must(store.undo(JOURNEY, A, time(3)));
      expect(store.getJourney(JOURNEY)?.records.evidence).toStrictEqual({});
      expect(store.rebuild()).toStrictEqual(store.state());
    } finally {
      store.close();
    }
  });

  it('keeps the state it hands out frozen', () => {
    const store = seeded();
    try {
      const state = store.state();
      expect(Object.isFrozen(state)).toBe(true);
      expect(Object.isFrozen(state.journeys[JOURNEY]?.draft.stages)).toBe(true);
      expect(Object.isFrozen(store.getService(SERVICE)?.journeyIds)).toBe(true);
    } finally {
      store.close();
    }
  });
});

describe('BlueprintStore: rejected writes change nothing', () => {
  const missingElement = fixtureId(98);
  const cases: [string, (store: BlueprintStore) => StoreResult<unknown>, string][] = [
    [
      'an invalid command',
      (store) =>
        store.execute(
          JOURNEY,
          [
            {
              type: 'addStage',
              stage: { id: fixtureId(70), name: '   ', intendedOutcome: '', order: 0 },
            },
          ],
          A,
          time(5),
        ),
      'INVALID_COMMAND',
    ],
    [
      'a command with an unknown type',
      (store) => store.execute(JOURNEY, [{ type: 'explode' } as unknown as AnyCommand], A, time(5)),
      'INVALID_COMMAND',
    ],
    ['no commands at all', (store) => store.execute(JOURNEY, [], A, time(5)), 'INVALID_COMMAND'],
    [
      'a missing journey',
      (store) =>
        store.execute(
          fixtureId(99),
          [{ type: 'renameStage', stageId: arrive, name: 'X' }],
          A,
          time(5),
        ),
      'NOT_FOUND',
    ],
    [
      'a failing third command in a list of three',
      (store) =>
        store.execute(
          JOURNEY,
          [
            { type: 'renameStage', stageId: arrive, name: 'Come in' },
            addElement(fixtureId(71), 'Wave'),
            { type: 'removeElement', elementId: missingElement },
          ],
          A,
          time(5),
        ),
      'NOT_FOUND',
    ],
    [
      'an invalid actor',
      (store) =>
        store.execute(
          JOURNEY,
          [{ type: 'renameStage', stageId: arrive, name: 'X' }],
          { kind: 'robot' } as unknown as Actor,
          time(5),
        ),
      'INVALID_COMMAND',
    ],
    [
      'a time that is not an ISO datetime in UTC',
      (store) =>
        store.execute(
          JOURNEY,
          [{ type: 'renameStage', stageId: arrive, name: 'X' }],
          A,
          '2026-10-17 12:00',
        ),
      'INVALID_COMMAND',
    ],
  ];

  it.each(cases)('rejects %s and leaves the log and the state as they were', (_, write, code) => {
    const store = seeded();
    try {
      must(store.execute(JOURNEY, [addElement(fixtureId(72), 'Sit down')], A, time(2)));
      const log = store.readLog();
      const state = store.state();

      const result = write(store);
      expect(codeOf(result)).toBe(code);
      expect(store.readLog()).toStrictEqual(log);
      expect(store.state()).toStrictEqual(state);
      expect(store.rebuild()).toStrictEqual(state);

      // The next write takes the next seq: nothing was used up by the rejection.
      const next = must(
        store.execute(JOURNEY, [addElement(fixtureId(73), 'Stand up')], A, time(6)),
      );
      expect(next.entry.seq).toBe(log.length + 1);
    } finally {
      store.close();
    }
  });

  it('names the command that failed validation', () => {
    const store = seeded();
    try {
      const result = store.execute(
        JOURNEY,
        [
          { type: 'renameStage', stageId: arrive, name: 'Come in' },
          { type: 'renameStage', stageId: assess, name: '' },
        ],
        A,
        time(2),
      );
      expect(result).toStrictEqual({
        ok: false,
        error: {
          code: 'INVALID_COMMAND',
          message: 'Command 2 of 2 ("renameStage") isn\'t valid. name: must not be blank',
        },
        index: 1,
      });
    } finally {
      store.close();
    }
  });
});

describe("BlueprintStore: the failing command's index (B30)", () => {
  const rename = (stageId: Id, name: string): AnyCommand => ({
    type: 'renameStage',
    stageId,
    name,
  });

  it('names a validation failure at position 2 of a 3-command write', () => {
    const store = seeded();
    try {
      const result = store.execute(
        JOURNEY,
        [rename(arrive, 'Come in'), rename(assess, 'Look'), rename(arrive, '')],
        A,
        time(2),
      );
      expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_COMMAND' }, index: 2 });
    } finally {
      store.close();
    }
  });

  it('names an apply failure at position 1 of a 3-command write', () => {
    const store = seeded();
    try {
      const result = store.execute(
        JOURNEY,
        [
          rename(arrive, 'Come in'),
          { type: 'removeElement', elementId: fixtureId(98) },
          rename(assess, 'Look'),
        ],
        A,
        time(2),
      );
      expect(result).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' }, index: 1 });
      expect(store.getJourney(JOURNEY)?.draft.stages[arrive]?.name).not.toBe('Come in');
    } finally {
      store.close();
    }
  });

  it('leaves the index out when no single command failed', () => {
    const store = seeded();
    try {
      const failures = [
        store.execute(JOURNEY, [], A, time(2)),
        store.execute(JOURNEY, [rename(arrive, 'X')], A, 'not a time'),
        store.undo(JOURNEY, B, time(2)),
        store.redo(JOURNEY, B, time(2)),
      ];
      for (const result of failures) {
        expect(result.ok).toBe(false);
        expect(Object.keys(result)).toStrictEqual(['ok', 'error']);
      }
    } finally {
      store.close();
    }
  });
});

describe('BlueprintStore: persistence', () => {
  let dir: string;
  const opened: BlueprintStore[] = [];

  function open(path: string): BlueprintStore {
    const store = BlueprintStore.open(path);
    opened.push(store);
    return store;
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'journeymapper-store-'));
  });

  afterEach(() => {
    for (const store of opened.splice(0)) {
      store.close();
    }
    rmSync(dir, { recursive: true, force: true });
  });

  it('creates missing parent folders and keeps state and log across close and reopen', () => {
    const path = join(dir, 'nested', 'deeper', 'blueprint.sqlite');
    const first = open(path);
    must(
      first.execute(
        null,
        [createService, createJourney(JOURNEY, 'Hospital discharge')],
        A,
        time(0),
      ),
    );
    must(first.execute(JOURNEY, structureCommands, A, time(1)));
    must(first.execute(JOURNEY, [addElement(fixtureId(70), 'Ring the bell')], A, time(2)));
    must(first.execute(JOURNEY, [addElement(fixtureId(71), 'Wait')], B, time(3)));
    must(first.undo(JOURNEY, A, time(4)));
    const state = first.state();
    const log = first.readLog();
    first.close();

    const second = open(path);
    expect(second.state()).toStrictEqual(state);
    expect(second.readLog()).toStrictEqual(log);
    expect(second.rebuild()).toStrictEqual(state);
    expect(second.canUndo(JOURNEY, A)).toBe(true);
    expect(second.canRedo(JOURNEY, A)).toBe(true);

    const next = must(second.execute(JOURNEY, [addElement(fixtureId(72), 'Sit')], A, time(5)));
    expect(next.entry.seq).toBe(log.length + 1);
    expect(second.readLog().map((entry) => entry.seq)).toStrictEqual(
      Array.from({ length: log.length + 1 }, (_, index) => index + 1),
    );
    expect(second.rebuild()).toStrictEqual(second.state());
  });

  it('writes schema version 4 and opens a file at that version without changing it', () => {
    const path = join(dir, 'blueprint.sqlite');
    const store = open(path);
    must(store.execute(null, [createService], A, time(0)));
    store.close();
    const bytes = readFileSync(path);

    const raw = new DatabaseSync(path);
    expect(raw.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()).toEqual({
      value: '4',
    });
    raw.close();
    expect(SCHEMA_VERSION).toBe(4);

    const again = open(path);
    expect(again.listServices()).toHaveLength(1);
    expect(again.listSuggestions()).toStrictEqual([]);
    expect(again.suggestionsRev()).toBe(0);
    expect(again.state().versions).toStrictEqual({});
    expect(again.listBranches()).toStrictEqual([]);
    expect(again.branchesRev()).toBe(0);
    expect(again.listProposals()).toStrictEqual([]);
    expect(again.flowRev()).toBe(0);
    again.close();
    expect(readFileSync(path)).toStrictEqual(bytes);
  });

  it('refuses a file with an unknown schema version', () => {
    const path = join(dir, 'blueprint.sqlite');
    open(path).close();
    const raw = new DatabaseSync(path);
    raw.exec("UPDATE meta SET value = '5' WHERE key = 'schema_version'");
    raw.close();
    expect(() => BlueprintStore.open(path)).toThrow(Error);
    expect(() => BlueprintStore.open(path)).toThrow(
      /schema version "5", but this version of journeymapper knows versions 1 to 4\./,
    );
  });

  it('migrates a version 1 file in place, keeping its log and state exactly', () => {
    // An M1 store's rows: written by this store, then copied into a file with exactly the
    // version 1 schema, leaving out the column version 2 adds.
    const m1Path = join(dir, 'm1.sqlite');
    const source = open(join(dir, 'source.sqlite'));
    must(
      source.execute(
        null,
        [createService, createJourney(JOURNEY, 'Hospital discharge')],
        A,
        time(0),
      ),
    );
    must(source.execute(JOURNEY, structureCommands, A, time(1)));
    must(source.execute(JOURNEY, [addElement(fixtureId(70), 'Ring the bell')], A, time(2)));
    must(source.execute(JOURNEY, [addElement(fixtureId(71), 'Wait')], B, time(3)));
    must(source.undo(JOURNEY, A, time(4)));
    const log = source.readLog();
    const state = source.state();
    source.close();

    const m1 = new DatabaseSync(m1Path);
    m1.exec(VERSION_1_SCHEMA);
    m1.exec("INSERT INTO meta (key, value) VALUES ('schema_version', '1')");
    m1.prepare('ATTACH DATABASE ? AS source').run(join(dir, 'source.sqlite'));
    m1.exec(
      'INSERT INTO command_log SELECT seq, at, actor, journey_id, kind, target_seq, commands, ' +
        'inverse FROM source.command_log',
    );
    m1.exec('INSERT INTO services SELECT id, data FROM source.services');
    m1.exec('INSERT INTO journeys SELECT id, draft, records FROM source.journeys');
    m1.exec('DETACH DATABASE source');
    const m1Rows = {
      log: m1.prepare('SELECT * FROM command_log ORDER BY seq').all(),
      services: m1.prepare('SELECT * FROM services ORDER BY id').all(),
      journeys: m1.prepare('SELECT * FROM journeys ORDER BY id').all(),
    };
    m1.close();

    const migrated = open(m1Path);
    expect(migrated.readLog()).toStrictEqual(log);
    expect(migrated.state()).toStrictEqual(state);
    expect(migrated.rebuild()).toStrictEqual(migrated.state());
    expect(migrated.readLog().some((entry) => Object.hasOwn(entry, 'source'))).toBe(false);
    expect(migrated.canUndo(JOURNEY, A)).toBe(true);
    expect(migrated.canRedo(JOURNEY, A)).toBe(true);
    expect(migrated.suggestionsRev()).toBe(0);
    expect(migrated.branchesRev()).toBe(0);
    migrated.close();

    // Every M1 row is as it was, and every entry's new source is NULL.
    const raw = new DatabaseSync(m1Path);
    expect(raw.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()).toEqual({
      value: '4',
    });
    // SQLite rows have no prototype; spreading them gives plain objects to compare.
    expect(
      raw
        .prepare('SELECT * FROM command_log ORDER BY seq')
        .all()
        .map((row) => ({ ...row })),
    ).toStrictEqual(m1Rows.log.map((row) => ({ ...row, source: null })));
    expect(raw.prepare('SELECT * FROM services ORDER BY id').all()).toStrictEqual(m1Rows.services);
    expect(raw.prepare('SELECT * FROM journeys ORDER BY id').all()).toStrictEqual(m1Rows.journeys);
    expect(raw.prepare('SELECT COUNT(*) AS count FROM suggestions').get()).toEqual({ count: 0 });
    expect(raw.prepare('SELECT COUNT(*) AS count FROM versions').get()).toEqual({ count: 0 });
    expect(raw.prepare('SELECT COUNT(*) AS count FROM branches').get()).toEqual({ count: 0 });
    raw.close();

    // The migrated file takes new writes, with the next seq, and suggestions.
    const reopened = open(m1Path);
    const next = must(reopened.execute(JOURNEY, [addElement(fixtureId(72), 'Sit')], A, time(5)));
    expect(next.entry.seq).toBe(log.length + 1);
    expect(reopened.rebuild()).toStrictEqual(reopened.state());
  });

  it('migrates an empty file straight to version 4', () => {
    const path = join(dir, 'blueprint.sqlite');
    open(path).close();
    const raw = new DatabaseSync(path);
    const columnsOf = (table: string): unknown[] =>
      raw
        .prepare('SELECT name FROM pragma_table_info(?) ORDER BY cid')
        .all(table)
        .map((row) => row.name);
    expect(columnsOf('command_log')).toStrictEqual([
      'seq',
      'at',
      'actor',
      'journey_id',
      'kind',
      'target_seq',
      'commands',
      'inverse',
      'source',
    ]);
    expect(columnsOf('suggestions')).toStrictEqual([
      'id',
      'journey_id',
      'status',
      'created_at',
      'rev',
      'data',
    ]);
    expect(columnsOf('versions')).toStrictEqual(['id', 'journey_id', 'number', 'data']);
    expect(columnsOf('branches')).toStrictEqual([
      'id',
      'journey_id',
      'status',
      'created_at',
      'rev',
      'data',
    ]);
    expect(columnsOf('branch_discards')).toStrictEqual(['id', 'journey_id', 'rev']);
    expect(columnsOf('proposals')).toStrictEqual([
      'id',
      'journey_id',
      'status',
      'created_at',
      'rev',
      'data',
    ]);
    expect(columnsOf('decisions')).toStrictEqual([
      'id',
      'journey_id',
      'proposal_id',
      'decided_at',
      'rev',
      'data',
    ]);
    expect(columnsOf('investigations')).toStrictEqual([
      'id',
      'journey_id',
      'status',
      'rev',
      'data',
    ]);
    expect(columnsOf('board_narratives')).toStrictEqual(['journey_id', 'rev', 'data']);
    expect(columnsOf('gap_labels')).toStrictEqual(['gap_id', 'journey_id', 'rev', 'data']);
    // The flow rev is written with the first flow write, not by the migration.
    expect(raw.prepare("SELECT value FROM meta WHERE key = 'flow_rev'").get()).toBeUndefined();
    raw.close();
  });

  it('refuses a database that is not a journeymapper store', () => {
    const path = join(dir, 'other.sqlite');
    const raw = new DatabaseSync(path);
    raw.exec('CREATE TABLE notes (body TEXT)');
    raw.close();
    expect(() => BlueprintStore.open(path)).toThrow(/not a journeymapper store/);
  });

  it('fails loudly on a corrupt state row or log row', () => {
    const path = join(dir, 'blueprint.sqlite');
    const store = open(path);
    must(store.execute(null, [createService], A, time(0)));
    store.close();

    const raw = new DatabaseSync(path);
    raw.exec(`UPDATE command_log SET commands = '[{"type":"explode"}]' WHERE seq = 1`);
    raw.close();
    const reopened = open(path);
    expect(() => reopened.readLog()).toThrow(/command log entry 1 is corrupt/);
    expect(() => reopened.rebuild()).toThrow(/command log entry 1 is corrupt/);
    reopened.close();

    const raw2 = new DatabaseSync(path);
    raw2.exec(`UPDATE services SET data = '{"id":"${SERVICE}","name":""}'`);
    raw2.close();
    expect(() => BlueprintStore.open(path)).toThrow(/services row .* is corrupt/);
  });

  it('sees what another connection to the same file committed', () => {
    const path = join(dir, 'blueprint.sqlite');
    const first = open(path);
    must(
      first.execute(
        null,
        [createService, createJourney(JOURNEY, 'Hospital discharge')],
        A,
        time(0),
      ),
    );
    const second = open(path);
    must(first.execute(JOURNEY, structureCommands, A, time(1)));

    expect(second.state()).toStrictEqual(first.state());
    const written = must(second.execute(JOURNEY, [addElement(fixtureId(70), 'Ring')], B, time(2)));
    expect(written.entry.seq).toBe(3);
    expect(first.state()).toStrictEqual(second.state());
    expect(first.rebuild()).toStrictEqual(first.state());
  });
});

describe('BlueprintStore: undo and redo', () => {
  it('follows do, do, undo, undo, redo, do, and the last do clears the redo stack', () => {
    const store = seeded();
    try {
      const s0 = store.state();
      expect(store.canUndo(JOURNEY, A)).toBe(false);
      expect(store.canRedo(JOURNEY, A)).toBe(false);

      const do1 = must(store.execute(JOURNEY, [addElement(fixtureId(70), 'One')], A, time(2)));
      const s1 = store.state();
      const do2 = must(store.execute(JOURNEY, [addElement(fixtureId(71), 'Two')], A, time(3)));
      expect(store.canUndo(JOURNEY, A)).toBe(true);

      const undo1 = must(store.undo(JOURNEY, A, time(4)));
      expect(undo1.entry).toMatchObject({
        kind: 'undo',
        targetSeq: do2.entry.seq,
        commands: do2.entry.inverse,
        inverse: do2.entry.commands,
      });
      expect(store.state()).toStrictEqual(s1);

      const undo2 = must(store.undo(JOURNEY, A, time(5)));
      expect(undo2.entry).toMatchObject({ kind: 'undo', targetSeq: do1.entry.seq });
      expect(store.state()).toStrictEqual(s0);
      expect(store.canUndo(JOURNEY, A)).toBe(false);
      expect(store.canRedo(JOURNEY, A)).toBe(true);

      const redo = must(store.redo(JOURNEY, A, time(6)));
      expect(redo.entry).toMatchObject({
        kind: 'redo',
        targetSeq: undo2.entry.seq,
        commands: undo2.entry.inverse,
      });
      expect(store.state()).toStrictEqual(s1);
      expect(store.canRedo(JOURNEY, A)).toBe(true);

      must(store.execute(JOURNEY, [addElement(fixtureId(72), 'Three')], A, time(7)));
      expect(store.canRedo(JOURNEY, A)).toBe(false);
      expect(store.redo(JOURNEY, A, time(8))).toStrictEqual({
        ok: false,
        error: { code: 'NOT_FOUND', message: 'There is nothing to redo.' },
      });

      must(store.undo(JOURNEY, A, time(9)));
      expect(store.state()).toStrictEqual(s1);
      must(store.undo(JOURNEY, A, time(10)));
      expect(store.state()).toStrictEqual(s0);
      expect(store.canUndo(JOURNEY, A)).toBe(false);

      const log = store.readLog();
      expect(log.map((entry) => entry.kind)).toStrictEqual([
        'do',
        'do',
        'do',
        'do',
        'undo',
        'undo',
        'redo',
        'do',
        'undo',
        'undo',
      ]);
      expect(store.rebuild()).toStrictEqual(store.state());
    } finally {
      store.close();
    }
  });

  it("keeps each actor's undo stack to their own entries", () => {
    const store = seeded();
    try {
      must(store.execute(JOURNEY, [addElement(fixtureId(70), 'By A')], A, time(2)));
      // In another cell, so A's slot stays where it was and A's redo still applies.
      const byB = addElement(fixtureId(71), 'By B', { stageId: assess, laneId: ward });
      must(store.execute(JOURNEY, [byB], B, time(3)));

      must(store.undo(JOURNEY, A, time(4)));
      expect(elementIds(store)).toStrictEqual([fixtureId(71)]);
      expect(store.canUndo(JOURNEY, A)).toBe(false);
      expect(store.canRedo(JOURNEY, B)).toBe(false);
      expect(store.canUndo(JOURNEY, B)).toBe(true);

      must(store.undo(JOURNEY, B, time(5)));
      expect(elementIds(store)).toStrictEqual([]);
      must(store.redo(JOURNEY, A, time(6)));
      expect(elementIds(store)).toStrictEqual([fixtureId(70)]);
      expect(store.rebuild()).toStrictEqual(store.state());
    } finally {
      store.close();
    }
  });

  it('returns the model error and writes nothing when a redo no longer applies', () => {
    const store = seeded();
    try {
      // B's element pushes A's to slot 1; once both are undone, slot 1 no longer exists.
      must(store.execute(JOURNEY, [addElement(fixtureId(70), 'By A')], A, time(2)));
      must(store.execute(JOURNEY, [addElement(fixtureId(71), 'By B')], B, time(3)));
      must(store.undo(JOURNEY, A, time(4)));
      must(store.undo(JOURNEY, B, time(5)));
      const log = store.readLog();
      const state = store.state();

      const result = store.redo(JOURNEY, A, time(6));
      expect(codeOf(result)).toBe('INVALID_POSITION');
      expect(store.readLog()).toStrictEqual(log);
      expect(store.state()).toStrictEqual(state);
      expect(store.canRedo(JOURNEY, A)).toBe(true);
    } finally {
      store.close();
    }
  });

  it('gives the plain "nothing to undo" error to an actor with no entries, and writes nothing', () => {
    const store = seeded();
    try {
      must(store.execute(JOURNEY, [addElement(fixtureId(70), 'By A')], A, time(2)));
      const log = store.readLog();
      const state = store.state();

      expect(store.canUndo(JOURNEY, B)).toBe(false);
      expect(store.undo(JOURNEY, B, time(3))).toStrictEqual({
        ok: false,
        error: { code: 'NOT_FOUND', message: 'There is nothing to undo.' },
      });
      expect(store.redo(JOURNEY, B, time(3))).toStrictEqual({
        ok: false,
        error: { code: 'NOT_FOUND', message: 'There is nothing to redo.' },
      });
      expect(store.readLog()).toStrictEqual(log);
      expect(store.state()).toStrictEqual(state);
    } finally {
      store.close();
    }
  });

  it('never undoes workspace commands, and keeps journeys apart', () => {
    const store = seeded();
    try {
      // The service and the journey were created by A, but workspace commands can't be undone.
      expect(store.canUndo(JOURNEY, A)).toBe(false);

      must(store.execute(null, [createJourney(J2, 'Medication')], A, time(2)));
      must(store.execute(J2, structureCommands, SETUP, time(3)));
      must(store.execute(J2, [addElement(fixtureId(70), 'In J2')], A, time(4)));
      expect(store.canUndo(JOURNEY, A)).toBe(false);
      expect(store.undo(JOURNEY, A, time(5))).toMatchObject({
        ok: false,
        error: { message: 'There is nothing to undo.' },
      });
      must(store.undo(J2, A, time(6)));
      expect(elementIds(store, J2)).toStrictEqual([]);
    } finally {
      store.close();
    }
  });

  it('returns the model error and writes nothing when the inverse no longer applies', () => {
    const store = seeded();
    try {
      must(store.execute(JOURNEY, [addElement(fixtureId(70), 'By A')], A, time(2)));
      must(
        store.execute(JOURNEY, [{ type: 'removeElement', elementId: fixtureId(70) }], B, time(3)),
      );
      const log = store.readLog();
      const state = store.state();

      const expected = applyToWorkspace(
        state,
        JOURNEY,
        [{ type: 'removeElement', elementId: fixtureId(70) }],
        A,
      );
      if (expected.ok) {
        throw new Error('Removing a removed element should fail.');
      }
      const result = store.undo(JOURNEY, A, time(4));
      expect(result).toStrictEqual({ ok: false, error: expected.error, index: expected.index });
      expect(codeOf(result)).toBe('NOT_FOUND');
      expect(store.readLog()).toStrictEqual(log);
      expect(store.state()).toStrictEqual(state);
      // The entry stays on A's stack: the store doesn't skip it.
      expect(store.canUndo(JOURNEY, A)).toBe(true);
    } finally {
      store.close();
    }
  });
});

describe('BlueprintStore: workspace rules', () => {
  function unchanged(store: BlueprintStore, write: () => StoreResult<unknown>): string {
    const log = store.readLog();
    const state = store.state();
    const result = write();
    expect(store.readLog()).toStrictEqual(log);
    expect(store.state()).toStrictEqual(state);
    return codeOf(result);
  }

  it('rejects a journey for a missing service and a duplicate id', () => {
    const store = seeded();
    try {
      expect(
        unchanged(store, () =>
          store.execute(null, [createJourney(J2, 'Orphan', fixtureId(97))], A, time(2)),
        ),
      ).toBe('NOT_FOUND');
      expect(unchanged(store, () => store.execute(null, [createService], A, time(2)))).toBe(
        'DUPLICATE_ID',
      );
    } finally {
      store.close();
    }
  });

  it('rejects a child journey that is missing or leads back in a cycle', () => {
    const store = seeded();
    try {
      must(
        store.execute(
          null,
          [createJourney(J2, 'Medication'), createJourney(J3, 'Transport')],
          A,
          time(2),
        ),
      );
      must(store.execute(J2, structureCommands, SETUP, time(3)));
      must(store.execute(J3, structureCommands, SETUP, time(4)));
      must(
        store.execute(
          J2,
          [addElement(fixtureId(70), 'Open J3', { childJourneyId: J3 })],
          A,
          time(5),
        ),
      );

      expect(
        unchanged(store, () =>
          store.execute(
            J3,
            [addElement(fixtureId(71), 'Back to J2', { childJourneyId: J2 })],
            A,
            time(6),
          ),
        ),
      ).toBe('CHILD_JOURNEY_CYCLE');
      expect(
        unchanged(store, () =>
          store.execute(
            J3,
            [addElement(fixtureId(72), 'Nowhere', { childJourneyId: fixtureId(96) })],
            A,
            time(6),
          ),
        ),
      ).toBe('NOT_FOUND');
      expect(store.rebuild()).toStrictEqual(store.state());
    } finally {
      store.close();
    }
  });

  it('rejects commands sent in the wrong scope', () => {
    const store = seeded();
    try {
      expect(
        unchanged(store, () =>
          store.execute(JOURNEY, [createJourney(J2, 'Medication')], A, time(2)),
        ),
      ).toBe('WRONG_SCOPE');
      expect(
        unchanged(store, () =>
          store.execute(null, [addElement(fixtureId(70), 'No journey')], A, time(2)),
        ),
      ).toBe('WRONG_SCOPE');
    } finally {
      store.close();
    }
  });
});

describe('BlueprintStore: lifecycle', () => {
  it('closes once and ignores a second close', () => {
    const store = BlueprintStore.open(':memory:');
    store.close();
    expect(() => {
      store.close();
    }).not.toThrow();
    expect(() => store.state()).toThrow();
  });
});
