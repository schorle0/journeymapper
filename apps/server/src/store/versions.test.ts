import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { describeCommands, officialVersion } from '@journeymapper/model';
import type {
  Actor,
  AnyCommand,
  Command,
  Id,
  JourneySnapshot,
  LogEntry,
  Suggestion,
  Version,
  WorkspaceState,
} from '@journeymapper/model';
import {
  fixedActor,
  fixedFreshness,
  fixtureId,
  IDS,
  smallJourneyCommands,
} from '@journeymapper/model/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { BlueprintStore } from './index.js';
import type { StoreResult } from './index.js';

// Unit tests for released versions in the store (BRANCH-CONTRACT 3.1, B47): releasing through
// the log writes the version in the same transaction, insert only; the state holds it, it
// survives reopening, replay rebuilds it, and a second release writes nothing. Also the
// migration of a version 2 file to version 3, which keeps its log, state and suggestions.

/**
 * Schema version 2 exactly as M2 created it, copied here rather than taken from schema.ts, so
 * the migration test keeps testing the files M2 wrote even if the code changes.
 */
const VERSION_2_SCHEMA = `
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
  ALTER TABLE command_log ADD COLUMN source TEXT;
  CREATE TABLE suggestions (
    id TEXT PRIMARY KEY,
    journey_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'partly', 'rejected')),
    created_at TEXT NOT NULL,
    rev INTEGER NOT NULL UNIQUE,
    data TEXT NOT NULL
  );
`;

const PERSON = fixedActor;
const OTHER: Actor = { kind: 'person', userId: fixtureId(900) };
const CLAUDE: Actor = { kind: 'assistant', client: 'claude-code' };
/** Builds structure in tests, so the people's undo stacks start empty. */
const SETUP: Actor = { kind: 'assistant', client: 'test-setup' };

const SERVICE = IDS.service;
const JOURNEY = IDS.journey;
const J2 = fixtureId(3);
const { arrive, goHome } = IDS.stages;
const { ward } = IDS.lanes;

const V1 = fixtureId(200);
const V2 = fixtureId(201);
const CALL = fixtureId(70);
const RIDE = fixtureId(71);

/** A distinct, valid time for each step of a test. */
function time(n: number): string {
  return new Date(Date.UTC(2026, 9, 20, 12, 0, 0) + n * 1000).toISOString();
}

function must<T>(result: StoreResult<T>): T {
  if (!result.ok) {
    throw new Error(`Expected success, got ${result.error.code}: ${result.error.message}`);
  }
  return result.value;
}

function addElement(id: Id, title: string, stageId: Id, laneId: Id, slot = 0): Command {
  return {
    type: 'addElement',
    element: { id, stageId, laneId, slot, type: 'action', title, freshness: fixedFreshness },
  };
}

function release(id: Id, journeyId: Id, number = 1, note = 'Version 1'): AnyCommand {
  return {
    type: 'releaseVersion',
    version: { id, journeyId, number, note, releasedAt: time(30) },
  };
}

/** The stages and lanes of the small journey, without its elements and links. */
const structureCommands: Command[] = smallJourneyCommands.filter(
  (cmd) => cmd.type === 'addStage' || cmd.type === 'addLane',
);

/** A store with the service, two journeys, the first's stages and lanes, and one element. */
function seeded(path = ':memory:'): BlueprintStore {
  const store = BlueprintStore.open(path);
  must(
    store.execute(
      null,
      [
        {
          type: 'createService',
          service: { id: SERVICE, name: 'Frailty pathway', audience: 'Older people' },
        },
        { type: 'createJourney', journey: { id: JOURNEY, serviceId: SERVICE, name: 'Discharge' } },
        { type: 'createJourney', journey: { id: J2, serviceId: SERVICE, name: 'Medication' } },
      ],
      SETUP,
      time(0),
    ),
  );
  must(store.execute(JOURNEY, structureCommands, SETUP, time(1)));
  must(
    store.execute(JOURNEY, [addElement(CALL, 'Call the family', arrive, ward)], PERSON, time(2)),
  );
  return store;
}

function draftOf(store: BlueprintStore, journeyId: Id = JOURNEY): JourneySnapshot {
  const journey = store.getJourney(journeyId);
  if (journey === undefined) {
    throw new Error(`Expected the store to hold the journey ${journeyId}.`);
  }
  return journey.draft;
}

/** Every row of the versions table, as SQLite holds it. */
function versionRows(path: string): unknown[] {
  const raw = new DatabaseSync(path, { readOnly: true });
  try {
    return raw
      .prepare('SELECT * FROM versions ORDER BY id')
      .all()
      .map((row) => ({ ...row }));
  } finally {
    raw.close();
  }
}

/** Everything a refused release must leave as it was. */
function everything(store: BlueprintStore): { log: LogEntry[]; state: WorkspaceState } {
  return { log: store.readLog(), state: store.state() };
}

describe('BlueprintStore: releasing a version', () => {
  it('writes the version with its log entry, and the state and replay hold it', () => {
    const store = seeded();
    try {
      const draft = draftOf(store);
      const seqBefore = store.readLog().length;
      expect(store.state().versions).toStrictEqual({});
      expect(store.getVersion(V1)).toBeUndefined();

      const written = must(store.execute(null, [release(V1, JOURNEY)], PERSON, time(3)));
      expect(written.events).toStrictEqual([{ type: 'added', entity: 'version', id: V1 }]);
      expect(written.entry).toStrictEqual({
        seq: seqBefore + 1,
        at: time(3),
        actor: PERSON,
        journeyId: null,
        kind: 'do',
        targetSeq: null,
        commands: [release(V1, JOURNEY)],
        inverse: [],
      });

      const version: Version = {
        id: V1,
        journeyId: JOURNEY,
        number: 1,
        snapshot: draft,
        note: 'Version 1',
        releasedAt: time(30),
      };
      expect(store.getVersion(V1)).toStrictEqual(version);
      expect(store.state().versions).toStrictEqual({ [V1]: version });
      expect(officialVersion(store.state(), JOURNEY)).toStrictEqual(version);
      // Releasing never changes the draft (B47).
      expect(draftOf(store)).toBe(draft);
      expect(store.rebuild()).toStrictEqual(store.state());
    } finally {
      store.close();
    }
  });

  it('keeps the version as it was released while the draft moves on', () => {
    const store = seeded();
    try {
      const draft = draftOf(store);
      must(store.execute(null, [release(V1, JOURNEY)], PERSON, time(3)));
      must(
        store.execute(JOURNEY, [addElement(RIDE, 'Book a ride', goHome, ward)], PERSON, time(4)),
      );
      must(
        store.execute(
          JOURNEY,
          [{ type: 'renameStage', stageId: arrive, name: 'Come in' }],
          PERSON,
          time(5),
        ),
      );
      must(store.undo(JOURNEY, PERSON, time(6)));

      expect(store.getVersion(V1)?.snapshot).toStrictEqual(draft);
      expect(draftOf(store).elements[RIDE]).toBeDefined();
      expect(store.rebuild()).toStrictEqual(store.state());
    } finally {
      store.close();
    }
  });

  it('holds versions of two journeys, each official for its own journey', () => {
    const store = seeded();
    try {
      must(store.execute(null, [release(V1, JOURNEY), release(V2, J2)], PERSON, time(3)));
      expect(Object.keys(store.state().versions).sort()).toStrictEqual([V1, V2]);
      expect(officialVersion(store.state(), J2)?.id).toBe(V2);
      expect(officialVersion(store.state(), J2)?.snapshot).toStrictEqual(draftOf(store, J2));
      expect(store.rebuild()).toStrictEqual(store.state());
    } finally {
      store.close();
    }
  });

  it("rejects a second release with the model's message, and writes nothing", () => {
    const store = seeded();
    try {
      must(store.execute(null, [release(V1, JOURNEY)], PERSON, time(3)));
      const before = everything(store);
      expect(store.execute(null, [release(V2, JOURNEY)], PERSON, time(4))).toStrictEqual({
        ok: false,
        error: {
          code: 'INVALID_COMMAND',
          message:
            '"Discharge" already has version 1. Later versions come from a recorded decision.',
        },
        index: 0,
      });
      expect(everything(store)).toStrictEqual(before);
      expect(store.getVersion(V2)).toBeUndefined();
    } finally {
      store.close();
    }
  });

  it('rejects a release, all or nothing, when a later command in the entry fails', () => {
    const store = seeded();
    try {
      const before = everything(store);
      // The first release would apply; the second one's journey doesn't exist.
      const result = store.execute(
        null,
        [release(V1, JOURNEY), release(V2, fixtureId(99))],
        PERSON,
        time(3),
      );
      expect(result).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' }, index: 1 });
      expect(everything(store)).toStrictEqual(before);
      expect(store.getVersion(V1)).toBeUndefined();
    } finally {
      store.close();
    }
  });

  it.each([
    ['a number other than 1', release(V1, JOURNEY, 2), 'INVALID_COMMAND'],
    ['an id a journey has', release(J2, JOURNEY), 'DUPLICATE_ID'],
    ['a blank note', release(V1, JOURNEY, 1, '  '), 'INVALID_COMMAND'],
    ['a release inside a journey entry', null, 'WRONG_SCOPE'],
  ] as const)('rejects %s and writes nothing', (_, command, code) => {
    const store = seeded();
    try {
      const before = everything(store);
      const result =
        command === null
          ? store.execute(JOURNEY, [release(V1, JOURNEY)], PERSON, time(3))
          : store.execute(null, [command], PERSON, time(3));
      expect(result.ok ? 'OK' : result.error.code).toBe(code);
      expect(everything(store)).toStrictEqual(before);
    } finally {
      store.close();
    }
  });

  it('gives undefined for an id that is not a version, even one on the prototype', () => {
    const store = seeded();
    try {
      must(store.execute(null, [release(V1, JOURNEY)], PERSON, time(3)));
      expect(store.getVersion(JOURNEY)).toBeUndefined();
      expect(store.getVersion('__proto__')).toBeUndefined();
      expect(store.getVersion('constructor')).toBeUndefined();
    } finally {
      store.close();
    }
  });

  it('never undoes a release: it is a workspace command', () => {
    const store = seeded();
    try {
      must(store.execute(null, [release(V1, JOURNEY)], PERSON, time(3)));
      // The person's only journey entry is the element; undo takes that, not the release.
      must(store.undo(JOURNEY, PERSON, time(4)));
      expect(store.canUndo(JOURNEY, PERSON)).toBe(false);
      expect(store.getVersion(V1)?.snapshot.elements[CALL]).toBeDefined();
      expect(draftOf(store).elements[CALL]).toBeUndefined();
      expect(store.rebuild()).toStrictEqual(store.state());
    } finally {
      store.close();
    }
  });
});

describe('BlueprintStore: versions on disk', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'journeymapper-versions-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('writes one row per version and loads it on open, equal to replay', () => {
    const path = join(dir, 'blueprint.sqlite');
    const store = seeded(path);
    must(store.execute(null, [release(V1, JOURNEY)], PERSON, time(3)));
    must(store.execute(JOURNEY, [addElement(RIDE, 'Book a ride', goHome, ward)], PERSON, time(4)));
    const state = store.state();
    const log = store.readLog();
    store.close();

    const version = state.versions[V1];
    expect(versionRows(path)).toStrictEqual([
      { id: V1, journey_id: JOURNEY, number: 1, data: JSON.stringify(version) },
    ]);

    const reopened = BlueprintStore.open(path);
    try {
      expect(reopened.readLog()).toStrictEqual(log);
      expect(reopened.state()).toStrictEqual(state);
      expect(reopened.getVersion(V1)).toStrictEqual(version);
      expect(reopened.rebuild()).toStrictEqual(reopened.state());
      // The rows stay insert only: a refused second release changes none of them.
      expect(reopened.execute(null, [release(V2, JOURNEY)], PERSON, time(5)).ok).toBe(false);
    } finally {
      reopened.close();
    }
    expect(versionRows(path)).toStrictEqual([
      { id: V1, journey_id: JOURNEY, number: 1, data: JSON.stringify(version) },
    ]);
  });

  it('sees a version another connection released', () => {
    const path = join(dir, 'blueprint.sqlite');
    const first = seeded(path);
    const second = BlueprintStore.open(path);
    try {
      expect(second.getVersion(V1)).toBeUndefined();
      must(first.execute(null, [release(V1, JOURNEY)], PERSON, time(3)));
      expect(second.getVersion(V1)).toStrictEqual(first.getVersion(V1));
      expect(second.state()).toStrictEqual(first.state());
      // The second connection knows about it before it writes, so it can't release again.
      expect(second.execute(null, [release(V2, JOURNEY)], OTHER, time(4)).ok).toBe(false);
    } finally {
      second.close();
      first.close();
    }
  });

  it('fails loudly on a corrupt versions row', () => {
    const path = join(dir, 'blueprint.sqlite');
    const store = seeded(path);
    must(store.execute(null, [release(V1, JOURNEY)], PERSON, time(3)));
    store.close();

    const raw = new DatabaseSync(path);
    raw.exec(`UPDATE versions SET data = '{"id":"${V1}"}'`);
    raw.close();
    expect(() => BlueprintStore.open(path)).toThrow(/^The versions row .* is corrupt: /);

    const raw2 = new DatabaseSync(path);
    raw2.exec('DELETE FROM versions');
    raw2.close();
    const fixed = seeded(join(dir, 'other.sqlite'));
    must(fixed.execute(null, [release(V1, JOURNEY)], PERSON, time(3)));
    const data = JSON.stringify(fixed.getVersion(V1));
    fixed.close();
    const raw3 = new DatabaseSync(path);
    raw3
      .prepare('INSERT INTO versions (id, journey_id, number, data) VALUES (?, ?, ?, ?)')
      .run(V1, JOURNEY, 2, data);
    raw3.close();
    expect(() => BlueprintStore.open(path)).toThrow(
      /versions row .* is corrupt: the column number doesn't match its data\./,
    );
  });
});

describe('BlueprintStore: migrating a version 2 file', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'journeymapper-migrate-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  /** A pending suggestion from Claude for the journey's draft as it is now. */
  function suggestionFor(
    store: BlueprintStore,
    id: Id,
    commands: Command[],
    at: string,
  ): Suggestion {
    return {
      id,
      journeyId: JOURNEY,
      target: { kind: 'draft' },
      commands,
      summary: describeCommands(draftOf(store), commands),
      source: CLAUDE,
      sourceText: 'Notes from the ward.',
      status: 'pending',
      createdAt: at,
    };
  }

  /**
   * Copies every row of a store written by this code into a new file with exactly the version 2
   * schema, and returns the rows as that file holds them.
   */
  function writeVersion2File(sourcePath: string, path: string): Record<string, unknown[]> {
    const db = new DatabaseSync(path);
    try {
      db.exec(VERSION_2_SCHEMA);
      db.exec("INSERT INTO meta (key, value) VALUES ('schema_version', '2')");
      db.prepare('ATTACH DATABASE ? AS source').run(sourcePath);
      db.exec(
        'INSERT INTO command_log SELECT seq, at, actor, journey_id, kind, target_seq, commands, ' +
          'inverse, source FROM source.command_log',
      );
      db.exec('INSERT INTO services SELECT id, data FROM source.services');
      db.exec('INSERT INTO journeys SELECT id, draft, records FROM source.journeys');
      db.exec(
        'INSERT INTO suggestions SELECT id, journey_id, status, created_at, rev, data ' +
          'FROM source.suggestions',
      );
      db.exec('DETACH DATABASE source');
      return rowsOf(db);
    } finally {
      db.close();
    }
  }

  function rowsOf(db: DatabaseSync): Record<string, unknown[]> {
    // SQLite rows have no prototype; spreading them gives plain objects to compare.
    const all = (sql: string): unknown[] =>
      db
        .prepare(sql)
        .all()
        .map((row) => ({ ...row }));
    return {
      log: all('SELECT * FROM command_log ORDER BY seq'),
      services: all('SELECT * FROM services ORDER BY id'),
      journeys: all('SELECT * FROM journeys ORDER BY id'),
      suggestions: all('SELECT * FROM suggestions ORDER BY id'),
    };
  }

  it('migrates in place, keeping its log, state and suggestions exactly', () => {
    const sourcePath = join(dir, 'source.sqlite');
    const source = seeded(sourcePath);
    const S1 = fixtureId(101);
    const S2 = fixtureId(102);
    const S3 = fixtureId(103);
    must(
      source.fileSuggestion(
        suggestionFor(source, S1, [addElement(RIDE, 'Book a ride', goHome, ward)], time(10)),
      ),
    );
    must(
      source.fileSuggestion(
        suggestionFor(
          source,
          S2,
          [{ type: 'renameStage', stageId: arrive, name: 'Come in' }],
          time(11),
        ),
      ),
    );
    must(
      source.fileSuggestion(
        suggestionFor(
          source,
          S3,
          [{ type: 'renameStage', stageId: goHome, name: 'Leave' }],
          time(12),
        ),
      ),
    );
    must(source.acceptSuggestion(S1, [0], PERSON, time(13)));
    must(source.rejectSuggestion(S2, PERSON, time(14)));
    must(source.undo(JOURNEY, PERSON, time(15)));
    const log = source.readLog();
    const state = source.state();
    const suggestions = source.suggestionsSince(0);
    source.close();
    expect(log.some((entry) => Object.hasOwn(entry, 'source'))).toBe(true);
    expect(state.versions).toStrictEqual({});

    const path = join(dir, 'm2.sqlite');
    const m2Rows = writeVersion2File(sourcePath, path);

    const migrated = BlueprintStore.open(path);
    try {
      expect(migrated.readLog()).toStrictEqual(log);
      expect(migrated.state()).toStrictEqual(state);
      expect(migrated.rebuild()).toStrictEqual(migrated.state());
      expect(migrated.suggestionsSince(0)).toStrictEqual(suggestions);
      expect(migrated.suggestionsRev()).toBe(5);
      expect(migrated.listSuggestions().map((s) => s.id)).toStrictEqual([S3, S2, S1]);
      expect(migrated.canRedo(JOURNEY, PERSON)).toBe(true);
      expect(migrated.listBranches()).toStrictEqual([]);
      expect(migrated.branchesRev()).toBe(0);
    } finally {
      migrated.close();
    }

    // Every M2 row is exactly as it was; the new tables are empty.
    const raw = new DatabaseSync(path);
    try {
      expect(raw.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()).toEqual({
        value: '3',
      });
      expect(rowsOf(raw)).toStrictEqual(m2Rows);
      for (const table of ['versions', 'branches', 'branch_discards']) {
        expect(raw.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()).toEqual({ count: 0 });
      }
    } finally {
      raw.close();
    }

    // The migrated file takes a release, a branch, and more of everything else.
    const reopened = BlueprintStore.open(path);
    try {
      const next = must(reopened.execute(null, [release(V1, JOURNEY)], PERSON, time(16)));
      expect(next.entry.seq).toBe(log.length + 1);
      must(
        reopened.saveAccount(
          { journeyId: JOURNEY, authorRole: 'Ward nurse', text: 'We phone the family first.' },
          PERSON,
          time(17),
          fixtureId(300),
        ),
      );
      expect(reopened.branchesRev()).toBe(1);
      expect(reopened.rebuild()).toStrictEqual(reopened.state());
    } finally {
      reopened.close();
    }
  });

  it('fills the versions table from the log when a version 2 log already released one', () => {
    // Only an M3 build from before schema version 3 could have logged a release.
    const sourcePath = join(dir, 'source.sqlite');
    const source = seeded(sourcePath);
    must(source.execute(null, [release(V1, JOURNEY)], PERSON, time(3)));
    must(source.execute(JOURNEY, [addElement(RIDE, 'Book a ride', goHome, ward)], PERSON, time(4)));
    const state = source.state();
    source.close();

    const path = join(dir, 'm2.sqlite');
    const m2Rows = writeVersion2File(sourcePath, path);
    const migrated = BlueprintStore.open(path);
    try {
      expect(migrated.state()).toStrictEqual(state);
      expect(migrated.state().versions[V1]?.snapshot.elements[RIDE]).toBeUndefined();
      expect(migrated.rebuild()).toStrictEqual(migrated.state());
    } finally {
      migrated.close();
    }
    expect(versionRows(path)).toStrictEqual([
      { id: V1, journey_id: JOURNEY, number: 1, data: JSON.stringify(state.versions[V1]) },
    ]);
    const raw = new DatabaseSync(path, { readOnly: true });
    try {
      expect(rowsOf(raw)).toStrictEqual(m2Rows);
    } finally {
      raw.close();
    }
  });
});
