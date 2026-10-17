import type { DatabaseSync } from 'node:sqlite';

// The store's tables (contract section 10) and the migrations that create them. A database
// records its version in `meta.schema_version`. Opening a file at the current version changes
// nothing; a version this code doesn't know stops the store from opening.

/** The schema version this code reads and writes. */
export const SCHEMA_VERSION = 1;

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
 * Brings the database to SCHEMA_VERSION, creating the tables in an empty database. A database
 * already at that version is only read, never written.
 */
export function migrate(db: DatabaseSync): void {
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
