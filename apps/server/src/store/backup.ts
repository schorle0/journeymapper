import { lstatSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';

import { IsoDateTimeSchema } from '@journeymapper/model';
import type { WorkspaceState } from '@journeymapper/model';

import { own, shown } from './common.js';
import type { Row } from './common.js';
import {
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  createSchema,
  SCHEMA_VERSION,
  TABLES,
} from './schema.js';
import type { JsonKind, TableName, TableSpec } from './schema.js';
import { BlueprintStore } from './store.js';

// The JSON backup (PACKAGING-CONTRACT 3, B78): every row of every table, with the JSON text in
// them parsed so a person can read the file. `BlueprintStore.exportBackup` writes one. Restoring
// checks the whole document before it writes anything, builds the database beside its target,
// creating the schema at the backup's version and migrating it as opening an older file does,
// and keeps it only when replaying its log gives exactly the state its tables hold. It never
// overwrites a file, and any failure removes what it built.
//
// Format 2 (VISUAL-CONTRACT 4.3) adds the `pictures` table, whose bytes are base64 text in the
// file. A backup of format 1 has no pictures and still restores. The `renders` table, a cache of
// drawings, is never in a backup, and a restored database starts with none.

export { BACKUP_FORMAT, BACKUP_FORMAT_VERSION } from './schema.js';

export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** A row as the backup holds it: every column by name, JSON text parsed, NULL as null. */
export type BackupRow = Record<string, string | number | null | JsonValue>;

/** The JSON backup (PACKAGING-CONTRACT 3.1). Tables in this order, rows in primary key order. */
export interface Backup {
  format: typeof BACKUP_FORMAT;
  formatVersion: typeof BACKUP_FORMAT_VERSION;
  /** The store's SCHEMA_VERSION when it was written. */
  schemaVersion: number;
  /** An ISO 8601 datetime in UTC. */
  exportedAt: string;
  tables: {
    /** Every row, `schema_version` and `flow_rev` included. */
    meta: { key: string; value: string }[];
    command_log: BackupRow[];
    services: BackupRow[];
    journeys: BackupRow[];
    suggestions: BackupRow[];
    versions: BackupRow[];
    branches: BackupRow[];
    branch_discards: BackupRow[];
    proposals: BackupRow[];
    decisions: BackupRow[];
    investigations: BackupRow[];
    board_narratives: BackupRow[];
    gap_labels: BackupRow[];
    /** The images people added; `bytes` is base64 text. Format 2 and schema 5 on. */
    pictures: BackupRow[];
  };
}

/** What a restore made: the database's path, and how many of each thing it holds. */
export interface RestoreSummary {
  path: string;
  counts: {
    journeys: number;
    versions: number;
    branches: number;
    suggestions: number;
    proposals: number;
    decisions: number;
    investigations: number;
  };
}

/** A restore's result: its own codes, so the model's error codes don't change (contract 3.2). */
export type RestoreResult =
  | { ok: true; value: RestoreSummary }
  | { ok: false; error: { code: 'BAD_BACKUP' | 'EXISTS'; message: string } };

type RestoreFailure = Extract<RestoreResult, { ok: false }>;

type Counts = RestoreSummary['counts'];

/** A value as SQLite stores it in these tables. */
type SqlValue = string | number | null | Uint8Array;

/** A column of a table at some schema version, as SQLite describes it. */
interface Column {
  name: string;
  /** A `blob` column holds bytes, which the backup holds as base64 text. */
  type: 'integer' | 'text' | 'blob';
  /** What the column's JSON text holds, for a column that holds JSON. */
  json: JsonKind | undefined;
  nullable: boolean;
}

/** A backup that passed every check: its schema version, and each table's rows to insert. */
interface CheckedBackup {
  schemaVersion: number;
  /** The tables of that schema version, in backup order; each row's values in column order. */
  tables: { name: TableName; columns: Column[]; rows: SqlValue[][] }[];
}

const DOESNT_REPLAY =
  "The backup's command log doesn't give the state it holds, so nothing was restored.";

/** The files SQLite may keep beside a database. */
const DATABASE_SUFFIXES = ['', '-journal', '-wal', '-shm'];

/** SQLite's primary result codes for a value a table refuses: a constraint, or a wrong type. */
const SQLITE_CONSTRAINT = 19;
const SQLITE_MISMATCH = 20;

// --- Messages ----------------------------------------------------------------------------------

function badBackup(message: string): RestoreFailure {
  return { ok: false, error: { code: 'BAD_BACKUP', message } };
}

/** A document that isn't shaped as a backup, with what is wrong (no final full stop). */
function notABackup(what: string): RestoreFailure {
  return badBackup(`This file isn't a journeymapper backup: ${what}.`);
}

/**
 * A backup from a newer journeymapper. A newer format may keep its schema version elsewhere,
 * so the message names it only when the document holds a usable one.
 */
function newer(schemaVersion: number | undefined): RestoreFailure {
  const schema = schemaVersion === undefined ? '' : ` (schema ${schemaVersion})`;
  return badBackup(
    `This backup comes from a newer journeymapper${schema}. Update journeymapper, then restore it.`,
  );
}

function alreadyThere(path: string): RestoreFailure {
  return {
    ok: false,
    error: {
      code: 'EXISTS',
      message:
        `${path} already exists. A restore never overwrites a file: restore into a new one, ` +
        'or move or rename that one first.',
    },
  };
}

/** An error's message without its final full stop, to quote inside a sentence. */
function quoted(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/\.$/, '');
}

// --- Checking the document ---------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A field the record holds as its own, or undefined: never one from Object's prototype. */
function field(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

function isWholeFrom1(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

function columnOf(table: TableSpec, info: Row): Column {
  const { name, type, notnull, pk } = info;
  if (
    typeof name !== 'string' ||
    (type !== 'INTEGER' && type !== 'TEXT' && type !== 'BLOB') ||
    (type === 'BLOB') !== (table.base64?.includes(name) === true)
  ) {
    throw new Error(`The table ${table.name} has a column the backup can't hold.`);
  }
  return {
    name,
    type: type === 'INTEGER' ? 'integer' : type === 'BLOB' ? 'blob' : 'text',
    json: own(table.json, name),
    // SQLite lets a text primary key hold NULL; the store never writes one.
    nullable: notnull === 0 && pk === 0,
  };
}

/**
 * The tables of schema `version`, in backup order, each with its columns in table order: read
 * from SQLite's own description of a database the migrations create, so they can't drift from
 * the schema. A table that version doesn't have yet is left out.
 */
function tablesAt(version: number): Map<TableName, Column[]> {
  const db = new DatabaseSync(':memory:');
  try {
    createSchema(db, version);
    const tables = new Map<TableName, Column[]>();
    for (const table of TABLES) {
      const columns = db
        .prepare(`PRAGMA table_info(${table.name})`)
        .all()
        .map((info) => columnOf(table, info));
      if (columns.length > 0) {
        tables.set(table.name, columns);
      }
    }
    return tables;
  } finally {
    db.close();
  }
}

/** Whether the text is base64 exactly as `Buffer` writes it: decoding then encoding gives it back. */
function isBase64(value: string): boolean {
  return Buffer.from(value, 'base64').toString('base64') === value;
}

/** Why a value can't go in a column, or undefined when it can. */
function cellProblem(column: Column, value: unknown): string | undefined {
  if (value === null) {
    return column.nullable ? undefined : 'is null';
  }
  if (column.json === 'object') {
    return isRecord(value) ? undefined : 'is not an object';
  }
  if (column.json === 'array') {
    return Array.isArray(value) ? undefined : 'is not an array';
  }
  if (column.type === 'integer') {
    if (typeof value !== 'number') {
      return 'is not a number';
    }
    return Number.isSafeInteger(value) ? undefined : 'is not a whole number';
  }
  if (typeof value !== 'string') {
    return 'is not text';
  }
  return column.type === 'blob' && !isBase64(value) ? 'is not base64 text' : undefined;
}

/**
 * A checked value as the store writes it: JSON as `JSON.stringify` gives it, base64 text as the
 * bytes it spells, the rest as it is.
 */
function sqlValue(column: Column, value: unknown): SqlValue {
  if (value === null) {
    return null;
  }
  if (column.json !== undefined) {
    return JSON.stringify(value);
  }
  if (column.type === 'blob' && typeof value === 'string') {
    return Buffer.from(value, 'base64');
  }
  if (typeof value === 'string' || typeof value === 'number') {
    return value;
  }
  throw new Error(`The value for the column ${column.name} wasn't checked.`);
}

/** Checks one table's rows against its columns, and gives each row's values in column order. */
function checkRows(
  name: TableName,
  columns: Column[],
  rows: unknown,
): { ok: true; value: SqlValue[][] } | RestoreFailure {
  if (rows === undefined) {
    return notABackup(`tables.${name} is missing`);
  }
  if (!Array.isArray(rows)) {
    return notABackup(`tables.${name} is not an array`);
  }
  const names = new Set(columns.map((column) => column.name));
  const checked: SqlValue[][] = [];
  for (const [index, row] of (rows as unknown[]).entries()) {
    const where = `tables.${name}[${index}]`;
    if (!isRecord(row)) {
      return notABackup(`${where} is not an object`);
    }
    const extra = Object.keys(row).find((key) => !names.has(key));
    if (extra !== undefined) {
      return notABackup(`${where}.${extra} is not a column of the ${name} table`);
    }
    const values: SqlValue[] = [];
    for (const column of columns) {
      if (!Object.hasOwn(row, column.name)) {
        return notABackup(`${where}.${column.name} is missing`);
      }
      const value = row[column.name];
      const problem = cellProblem(column, value);
      if (problem !== undefined) {
        return notABackup(`${where}.${column.name} ${problem}`);
      }
      values.push(sqlValue(column, value));
    }
    checked.push(values);
  }
  return { ok: true, value: checked };
}

/**
 * Checks the whole document before anything is written (contract 3.2): the format and its
 * version first, so a newer backup is named as one rather than as a broken one; then the schema
 * version, the time, and every table of that schema version with every row and column. Tables a
 * schema version doesn't have yet may be left out, or listed with no rows.
 */
function checkBackup(document: unknown): { ok: true; value: CheckedBackup } | RestoreFailure {
  if (!isRecord(document)) {
    return notABackup("it isn't a JSON object");
  }
  const format = field(document, 'format');
  if (format === undefined) {
    return notABackup('it has no format');
  }
  if (format !== BACKUP_FORMAT) {
    return notABackup(`its format is ${shown(format)}, not "${BACKUP_FORMAT}"`);
  }

  const formatVersion = field(document, 'formatVersion');
  const schemaVersion = field(document, 'schemaVersion');
  if (formatVersion === undefined) {
    return notABackup('it has no formatVersion');
  }
  if (!isWholeFrom1(formatVersion)) {
    return notABackup(`its formatVersion is ${shown(formatVersion)}, not a whole number from 1`);
  }
  if (formatVersion > BACKUP_FORMAT_VERSION) {
    return newer(isWholeFrom1(schemaVersion) ? schemaVersion : undefined);
  }
  if (schemaVersion === undefined) {
    return notABackup('it has no schemaVersion');
  }
  if (!isWholeFrom1(schemaVersion)) {
    return notABackup(`its schemaVersion is ${shown(schemaVersion)}, not a whole number from 1`);
  }
  if (schemaVersion > SCHEMA_VERSION) {
    return newer(schemaVersion);
  }

  const exportedAt = field(document, 'exportedAt');
  if (exportedAt === undefined) {
    return notABackup('it has no exportedAt');
  }
  if (!IsoDateTimeSchema.safeParse(exportedAt).success) {
    return notABackup(`its exportedAt is ${shown(exportedAt)}, not an ISO 8601 datetime in UTC`);
  }

  const tables = field(document, 'tables');
  if (tables === undefined) {
    return notABackup('it has no tables');
  }
  if (!isRecord(tables)) {
    return notABackup('its tables are not an object');
  }
  const unknown = Object.keys(tables).find((name) => !TABLES.some((table) => table.name === name));
  if (unknown !== undefined) {
    return notABackup(`tables.${unknown} is not a journeymapper table`);
  }

  const columnsAt = tablesAt(schemaVersion);
  const checked: CheckedBackup['tables'] = [];
  for (const { name } of TABLES) {
    const rows = field(tables, name);
    const columns = columnsAt.get(name);
    if (columns === undefined) {
      if (rows !== undefined && !(Array.isArray(rows) && rows.length === 0)) {
        return notABackup(`tables.${name} has rows, but schema ${schemaVersion} has no ${name}`);
      }
      continue;
    }
    const table = checkRows(name, columns, rows);
    if (!table.ok) {
      return table;
    }
    checked.push({ name, columns, rows: table.value });
  }

  // The rows hold the schema version too, and it must be the one the document names.
  const meta = field(tables, 'meta') as Record<string, unknown>[];
  const version = meta.find((row) => row.key === 'schema_version')?.value;
  if (version === undefined) {
    return notABackup('tables.meta has no schema_version');
  }
  if (version !== String(schemaVersion)) {
    return notABackup(
      `tables.meta holds the schema version ${shown(version)}, but its schemaVersion is ` +
        `${schemaVersion}`,
    );
  }
  return { ok: true, value: { schemaVersion, tables: checked } };
}

// --- Building and verifying --------------------------------------------------------------------

function exists(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
}

/** Removes a database file and whatever SQLite keeps beside it. */
function removeDatabase(path: string): void {
  for (const suffix of DATABASE_SUFFIXES) {
    rmSync(`${path}${suffix}`, { force: true });
  }
}

/** Whether SQLite refused a value because of the table: a constraint, or a wrong type. */
function refusedByTable(error: unknown): boolean {
  if (!(error instanceof Error) || !('errcode' in error) || typeof error.errcode !== 'number') {
    return false;
  }
  // The extended code's low byte is the primary code.
  const primary = error.errcode % 256;
  return primary === SQLITE_CONSTRAINT || primary === SQLITE_MISMATCH;
}

/**
 * Creates the schema at the backup's version in a new file at `path` and inserts every row, in
 * one transaction. A row a table refuses (a repeated key, a status it doesn't allow) fails the
 * restore with its position; any other error is thrown.
 */
function build(path: string, backup: CheckedBackup): { ok: true } | RestoreFailure {
  const db = new DatabaseSync(path);
  try {
    db.exec('BEGIN IMMEDIATE');
    createSchema(db, backup.schemaVersion);
    for (const { name, columns, rows } of backup.tables) {
      const insert = db.prepare(
        `INSERT INTO ${name} (${columns.map((column) => column.name).join(', ')}) ` +
          `VALUES (${columns.map(() => '?').join(', ')})`,
      );
      for (const [index, values] of rows.entries()) {
        try {
          insert.run(...values);
        } catch (error) {
          if (!refusedByTable(error)) {
            throw error;
          }
          return notABackup(`tables.${name}[${index}] can't be written (${quoted(error)})`);
        }
      }
    }
    db.exec('COMMIT');
    return { ok: true };
  } finally {
    // Closing in the middle of the transaction rolls it back; the file is removed anyway.
    db.close();
  }
}

/** How many of each thing the store holds, reading every row of its own tables on the way. */
function countsOf(store: BlueprintStore, state: WorkspaceState): Counts {
  const counts: Counts = {
    journeys: Object.keys(state.journeys).length,
    versions: Object.keys(state.versions).length,
    branches: store.branchesSince(0).length,
    suggestions: store.suggestionsSince(0).length,
    proposals: store.listProposals().length,
    decisions: store.listDecisions().length,
    investigations: store.listInvestigations().length,
  };
  // The rows that aren't counted are read through their schemas too. A picture is checked
  // against its id, which is the SHA-256 of its bytes, and the type its bytes say.
  store.discardedBranchesSince(0);
  store.listNarratives();
  store.listGapLabels();
  store.flowRev();
  store.checkPictures();
  return counts;
}

/**
 * Opens the built file with the store, which migrates it to the current version as it does any
 * older file, and checks it as the contract says: replaying its log gives exactly the state its
 * tables hold, versions included. Every other row is read through its schema as well.
 */
function verify(path: string): { ok: true; value: Counts } | RestoreFailure {
  let store: BlueprintStore;
  try {
    store = BlueprintStore.open(path);
  } catch (error) {
    return notABackup(`its rows can't be read (${quoted(error)})`);
  }
  try {
    let state: WorkspaceState;
    let counts: Counts;
    try {
      state = store.state();
      counts = countsOf(store, state);
    } catch (error) {
      return notABackup(`its rows can't be read (${quoted(error)})`);
    }
    let replayed: WorkspaceState;
    try {
      replayed = store.rebuild();
    } catch {
      return badBackup(DOESNT_REPLAY);
    }
    if (!isDeepStrictEqual(replayed, state)) {
      return badBackup(DOESNT_REPLAY);
    }
    return { ok: true, value: counts };
  } finally {
    store.close();
  }
}

/**
 * Restores a backup into a new database at `path` (PACKAGING-CONTRACT 3.2). Checks the document
 * first and `path` second, writing nothing when either fails. Then builds the database in
 * `<path>.restoring-<pid>`, verifies it, closes it and renames it to `path`. Any failure removes
 * the temporary file. Throws only for what isn't the backup's fault, such as a folder it can't
 * write to.
 */
export function restoreBackup(backup: unknown, path: string): RestoreResult {
  const checked = checkBackup(backup);
  if (!checked.ok) {
    return checked;
  }
  if (exists(path)) {
    return alreadyThere(path);
  }

  mkdirSync(dirname(resolve(path)), { recursive: true });
  const temporary = `${path}.restoring-${process.pid}`;
  // Only a restore in a process with this pid names a file so; one left behind is stale.
  removeDatabase(temporary);
  try {
    const built = build(temporary, checked.value);
    if (!built.ok) {
      return built;
    }
    const verified = verify(temporary);
    if (!verified.ok) {
      return verified;
    }
    // Check again: something may have taken the name while the restore ran.
    if (exists(path)) {
      return alreadyThere(path);
    }
    renameSync(temporary, path);
    return { ok: true, value: { path, counts: verified.value } };
  } finally {
    // After the rename there is nothing left here; after any failure, this removes what was built.
    removeDatabase(temporary);
  }
}
