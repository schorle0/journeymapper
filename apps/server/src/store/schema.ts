import type { DatabaseSync } from 'node:sqlite';

// The store's tables (contract section 10) and the migrations that create them. A database
// records its version in `meta.schema_version`. Opening a file at the current version changes
// nothing; an older file migrates in place; a version this code doesn't know stops the store
// from opening. Version 2 (MCP contract 4.1) adds the suggestions table and the log's `source`.
// Version 3 (BRANCH-CONTRACT 3.1) adds released versions, branches, and the discarded branches'
// ids and revs. Version 4 (DECISION-CONTRACT 3.1) adds the decision flow: proposals, decisions,
// investigations, board summaries and gap labels. Version 5 (VISUAL-CONTRACT 4.1, B90) adds the
// pictures people add and the drawings the app caches. The JSON backup (PACKAGING-CONTRACT 3)
// lists the tables in the order of TABLES, and restoring one creates the schema at its version.

/** The schema version this code reads and writes. */
export const SCHEMA_VERSION = 5;

/**
 * The JSON backup's format and the version of that format (PACKAGING-CONTRACT 3.1). Format 2
 * (VISUAL-CONTRACT 4.3) adds the `pictures` table, with its bytes in base64. A backup of format 1
 * still restores: only a format above this one is refused, as from a newer journeymapper.
 */
export const BACKUP_FORMAT = 'journeymapper-backup';
export const BACKUP_FORMAT_VERSION = 2;

/** A table of the store, by the name SQLite knows it by. */
export type TableName =
  | 'meta'
  | 'command_log'
  | 'services'
  | 'journeys'
  | 'suggestions'
  | 'versions'
  | 'branches'
  | 'branch_discards'
  | 'proposals'
  | 'decisions'
  | 'investigations'
  | 'board_narratives'
  | 'gap_labels'
  | 'pictures';

/** What a column that holds JSON text holds once it's parsed. */
export type JsonKind = 'object' | 'array';

/**
 * A table as the JSON backup reads and writes it: its primary key, whose order the rows are in,
 * each column that holds JSON text with what that JSON is, and each column that holds bytes,
 * which the backup writes as base64 text. The columns themselves, their types and the version
 * that added each come from the migrations below. The `renders` table is not here: it is a
 * cache of drawings, left out of the backup (VISUAL-CONTRACT 4.1).
 */
export interface TableSpec {
  name: TableName;
  key: string;
  json: Readonly<Record<string, JsonKind>>;
  /** The columns that hold bytes; none when left out. */
  base64?: readonly string[];
}

/** Every table, in the order the backup lists them (PACKAGING-CONTRACT 3.1). */
export const TABLES: readonly TableSpec[] = [
  { name: 'meta', key: 'key', json: {} },
  {
    name: 'command_log',
    key: 'seq',
    json: { actor: 'object', commands: 'array', inverse: 'array', source: 'object' },
  },
  { name: 'services', key: 'id', json: { data: 'object' } },
  { name: 'journeys', key: 'id', json: { draft: 'object', records: 'object' } },
  { name: 'suggestions', key: 'id', json: { data: 'object' } },
  { name: 'versions', key: 'id', json: { data: 'object' } },
  { name: 'branches', key: 'id', json: { data: 'object' } },
  { name: 'branch_discards', key: 'id', json: {} },
  { name: 'proposals', key: 'id', json: { data: 'object' } },
  { name: 'decisions', key: 'id', json: { data: 'object' } },
  { name: 'investigations', key: 'id', json: { data: 'object' } },
  { name: 'board_narratives', key: 'journey_id', json: { data: 'object' } },
  { name: 'gap_labels', key: 'gap_id', json: { data: 'object' } },
  { name: 'pictures', key: 'id', json: {}, base64: ['bytes'] },
];

/**
 * `MIGRATIONS[v]` takes a database from version `v` to `v + 1`. Version 0 is an empty database.
 * Each step runs inside the same transaction as the version update, so it applies completely or
 * not at all.
 */
const MIGRATIONS: readonly string[] = [
  `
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
  `,
  // Version 2 (MCP contract 4.1, B35, D25): suggestions in their own table, and the source of the
  // log entries that apply one. Every M1 row stays as it was; existing entries get a NULL source.
  `
  ALTER TABLE command_log ADD COLUMN source TEXT;   -- JSON; NULL unless the entry applies a suggestion
  CREATE TABLE suggestions (
    id TEXT PRIMARY KEY,
    journey_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'partly', 'rejected')),
    created_at TEXT NOT NULL,
    rev INTEGER NOT NULL UNIQUE,   -- 1, 2, 3, …: bumped on every write to this table
    data TEXT NOT NULL             -- JSON Suggestion
  );
  `,
  // Version 3 (BRANCH-CONTRACT 3.1, B47, B48): released versions are part of the state, written
  // with the log entry that releases them and never changed. Branches live outside the log, like
  // suggestions. A discarded branch's row is deleted; its id and the discard's rev stay in
  // branch_discards, so the rev never goes back and live updates can announce the discard.
  // Every M2 row stays as it was.
  `
  CREATE TABLE versions (
    id TEXT PRIMARY KEY,
    journey_id TEXT NOT NULL,
    number INTEGER NOT NULL,
    data TEXT NOT NULL,            -- JSON Version
    UNIQUE (journey_id, number)
  );
  CREATE TABLE branches (
    id TEXT PRIMARY KEY,
    journey_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (
      status IN ('pending', 'draft', 'private', 'shared', 'proposed', 'merged', 'declined')
    ),
    created_at TEXT NOT NULL,
    rev INTEGER NOT NULL UNIQUE,   -- bumped on every write to this table
    data TEXT NOT NULL             -- JSON Branch
  );
  CREATE TABLE branch_discards (
    id TEXT PRIMARY KEY,           -- the discarded branch's id, never used again
    journey_id TEXT NOT NULL,
    rev INTEGER NOT NULL UNIQUE    -- the discard's rev: one counter with branches.rev
  );
  `,
  // Version 4 (DECISION-CONTRACT 3.1, B56): the decision flow, outside the log like suggestions
  // and branches. The five tables share one rev counter, kept in `meta` under `flow_rev` and
  // written with the first flow write, so a removal moves it on too and it never goes back.
  // Every M3 row stays as it was.
  `
  CREATE TABLE proposals (
    id TEXT PRIMARY KEY,
    journey_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('open', 'decided')),
    created_at TEXT NOT NULL,
    rev INTEGER NOT NULL UNIQUE,
    data TEXT NOT NULL             -- JSON Proposal
  );
  CREATE TABLE decisions (         -- insert only
    id TEXT PRIMARY KEY,
    journey_id TEXT NOT NULL,
    proposal_id TEXT NOT NULL,
    decided_at TEXT NOT NULL,
    rev INTEGER NOT NULL UNIQUE,
    data TEXT NOT NULL             -- JSON Decision
  );
  CREATE TABLE investigations (
    id TEXT PRIMARY KEY,
    journey_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('open', 'reporting', 'closed')),
    rev INTEGER NOT NULL UNIQUE,
    data TEXT NOT NULL             -- JSON Investigation
  );
  CREATE TABLE board_narratives (
    journey_id TEXT PRIMARY KEY,
    rev INTEGER NOT NULL UNIQUE,
    data TEXT NOT NULL             -- JSON BoardNarrative
  );
  CREATE TABLE gap_labels (
    gap_id TEXT PRIMARY KEY,
    journey_id TEXT NOT NULL,
    rev INTEGER NOT NULL UNIQUE,
    data TEXT NOT NULL             -- JSON GapLabel
  );
  `,
  // Version 5 (VISUAL-CONTRACT 4.1, B90): pictures live in the database, outside the log. An image
  // someone adds is keyed by the SHA-256 of its bytes, so the same bytes are one row and the
  // backup carries it. A drawing the app made of a scene recipe is keyed by a hash of everything
  // that changes it; it is derived, so the backup leaves it out and a restore starts with none.
  // Every M4 row stays as it was.
  `
  CREATE TABLE pictures (
    id TEXT PRIMARY KEY,           -- the SHA-256 of the bytes: 64 lower-case hex characters
    mime TEXT NOT NULL CHECK (mime IN ('image/png', 'image/jpeg', 'image/webp')),
    bytes BLOB NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE renders (
    key TEXT PRIMARY KEY,          -- a render key: 64 lower-case hex characters
    png BLOB NOT NULL,
    kit_version TEXT NOT NULL,     -- the picture kit's version that drew it
    created_at TEXT NOT NULL
  );
  `,
];

/**
 * The version of the database's schema: 0 for an empty database. Throws a plain error for a
 * database that isn't a journeymapper store, or one at a version this code doesn't know.
 */
export function readSchemaVersion(db: DatabaseSync): number {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all()
    .map((row) => row.name);
  if (!tables.includes('meta')) {
    if (tables.length === 0) {
      return 0;
    }
    throw new Error(
      `The database holds tables (${tables.join(', ')}) but no journeymapper schema version. ` +
        'It is not a journeymapper store; open another file.',
    );
  }
  const value = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()?.value;
  if (typeof value === 'string' && /^[1-9][0-9]*$/.test(value)) {
    const version = Number(value);
    if (version <= SCHEMA_VERSION) {
      return version;
    }
  }
  throw new Error(
    `The database has schema version ${value === undefined ? '(none)' : JSON.stringify(value)}, ` +
      `but this version of journeymapper knows versions 1 to ${SCHEMA_VERSION}. ` +
      'Open it with the version of journeymapper that wrote it.',
  );
}

/**
 * Creates the tables of schema `version` in an empty database, exactly as migrating up to that
 * version does, but records no version: restoring a backup inserts its own `meta` rows, which
 * hold it (PACKAGING-CONTRACT 3.2). Runs inside the caller's transaction, if there is one.
 */
export function createSchema(db: DatabaseSync, version: number): void {
  if (!Number.isInteger(version) || version < 1 || version > SCHEMA_VERSION) {
    throw new Error(
      `There is no schema version ${version}: this version of journeymapper knows versions 1 ` +
        `to ${SCHEMA_VERSION}.`,
    );
  }
  for (const step of MIGRATIONS.slice(0, version)) {
    db.exec(step);
  }
}

/**
 * Brings the database to SCHEMA_VERSION, creating the tables in an empty database. A database
 * already at that version is only read, never written. `afterStep`, when given, runs inside the
 * migration's transaction after each step, with the version that step reached, so the store can
 * fill a new table from rows that are already there.
 */
export function migrate(db: DatabaseSync, afterStep?: (version: number) => void): void {
  if (readSchemaVersion(db) === SCHEMA_VERSION) {
    return;
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    // Read again under the write lock, in case another connection migrated in the meantime.
    for (let version = readSchemaVersion(db); version < SCHEMA_VERSION; version += 1) {
      const step = MIGRATIONS[version];
      if (step === undefined) {
        throw new Error(`There is no migration from schema version ${version}.`);
      }
      db.exec(step);
      afterStep?.(version + 1);
    }
    db.prepare(
      "INSERT INTO meta (key, value) VALUES ('schema_version', ?) " +
        'ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    ).run(String(SCHEMA_VERSION));
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
