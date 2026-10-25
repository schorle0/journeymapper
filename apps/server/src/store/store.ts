import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { StatementSync } from 'node:sqlite';

import {
  ActorSchema,
  AnyCommandSchema,
  applyAll,
  applyToWorkspace,
  BranchSchema,
  emptySnapshot,
  emptyWorkspace,
  JourneyRecordsSchema,
  JourneySnapshotSchema,
  LOCAL_USER,
  LogEntrySchema,
  MAX_ACCOUNT_LENGTH,
  officialVersion,
  previewSuggestion,
  replayLog,
  resolveDraft,
  ServiceSchema,
  SuggestionSchema,
  undoTargets,
  VersionSchema,
} from '@journeymapper/model';
import type {
  Actor,
  AnyCommand,
  BoardNarrative,
  Branch,
  Command,
  CommandError,
  Decision,
  GapLabel,
  Id,
  Investigation,
  JourneySnapshot,
  JourneyState,
  LogEntry,
  Proposal,
  ResolveContext,
  Service,
  Suggestion,
  SuggestionIssue,
  Version,
  WorkspaceState,
} from '@journeymapper/model';

import type { Backup, BackupRow, JsonValue } from './backup.js';
import {
  failure,
  formatIssues,
  journeyNotFound,
  json,
  own,
  parseActor,
  parseRow,
  parseStamp,
  parseTime,
  revOf,
  shown,
  text,
  withCommas,
} from './common.js';
import type { Failure, Row, StoreResult, WriteResult } from './common.js';
import {
  clearNarrative,
  decideProposal,
  editProposal,
  fileProposal,
  FlowTables,
  insertProposal,
  labelGaps,
  openInvestigation,
  setInvestigationStatus,
  setNarrative,
} from './flow.js';
import type {
  DecideInput,
  DecideResult,
  DecisionFilter,
  EditedProposal,
  FiledProposal,
  FileProposalInput,
  FlowWork,
  InvestigationFilter,
  InvestigationInput,
  ProposalFilter,
  ProposalPatch,
} from './flow.js';
import { PictureTables } from './pictures.js';
import type { StoredPicture, StoredRender } from './pictures.js';
import { BACKUP_FORMAT, BACKUP_FORMAT_VERSION, migrate, SCHEMA_VERSION, TABLES } from './schema.js';
import type { TableName } from './schema.js';

// The local store (contract section 10): one SQLite file holding the append-only command log
// and the current state. Every write is one transaction through the model's pure functions.
// The state tables are loaded on open and mirrored in memory after each committed write;
// replaying the log from nothing always gives the same state.
//
// From M2 (MCP contract section 4) it also keeps suggestions, in their own table outside the
// log (B35). Filing one writes only that table. Accepting applies the ticked lines as one `do`
// entry from the person, after a `createJourney` entry for a new journey, both recorded with
// the suggestion as their source (D25).
//
// From M3 (BRANCH-CONTRACT section 3) released versions are part of the state: a `releaseVersion`
// entry writes its version in the same transaction, insert only, and replay rebuilds it (B47).
// Branches live in their own table outside the log (B48): every branch method writes that table
// only, never the log or the state, and bumps one rev. A discard deletes the row and records the
// id and the discard's rev in `branch_discards`, so the rev never goes back and live updates can
// announce it.
//
// From M4 (DECISION-CONTRACT section 3) it also keeps the decision flow: proposals, decisions,
// investigations, board summaries and gap labels, in five tables outside the log with one rev
// counter (B56). The operations live in flow.ts; each runs here in one transaction. Only a merge
// writes the log: the proposal's commands and the next version's release, both recorded with the
// decision as their source (D32, B58).
//
// From M6 (PACKAGING-CONTRACT section 3) it writes a JSON backup of every row of every table, in
// one read transaction (B78). Restoring one into a new file is in backup.ts.
//
// From M8 (VISUAL-CONTRACT section 4) it also keeps the images people add and the drawings the app
// makes of scene recipes, in two tables outside the log (B90). The images go in the backup, with
// their bytes in base64; the drawings are a cache and stay out of it. They live in pictures.ts.

export type { StoreResult, WriteResult } from './common.js';

/** Which suggestions `listSuggestions` returns: those matching every field given. */
export interface SuggestionFilter {
  status?: Suggestion['status'];
  journeyId?: Id;
}

/** A suggestion with the rev of its latest write, as `suggestionsSince` lists them. */
export interface SuggestionAtRev {
  rev: number;
  suggestion: Suggestion;
}

/** What accepting a suggestion wrote: the suggestion with its new status, and each log entry. */
export interface AcceptedSuggestion {
  suggestion: Suggestion;
  /** One per log entry written, in seq order: two for a new journey, else one. */
  writes: WriteResult[];
}

/** An account saved in My step (BRANCH-CONTRACT 3.2): it becomes a pending branch. */
export interface AccountInput {
  journeyId: Id;
  authorRole: string;
  text: string;
  stageId?: Id;
}

/**
 * What Claude records (BRANCH-CONTRACT 3.2): draft commands for a pending or draft branch, or
 * for a new branch with its journey, role and account. The commands are checked and resolved
 * against the branch's base version.
 */
export type RecordBranchInput =
  | { branchId: Id; commands: unknown[] }
  | {
      journeyId: Id;
      authorRole: string;
      account: { text: string; stageId?: Id };
      commands: unknown[];
    };

/** A recorded branch, and the id each placeholder in its draft commands got. */
export interface RecordedBranch {
  branch: Branch;
  ids: Record<string, Id>;
}

/** Which branches `listBranches` returns: those matching every field given. */
export interface BranchFilter {
  journeyId?: Id;
  status?: Branch['status'];
}

/** A branch with the rev of its latest write, as `branchesSince` lists them. */
export interface BranchAtRev {
  rev: number;
  branch: Branch;
}

/** A discarded branch: its row is gone, and this is what's left to announce it. */
export interface DiscardedBranch {
  /** The discard's rev, from the same counter as every other branch write. */
  rev: number;
  id: Id;
  journeyId: Id;
}

/** A log entry about to be appended, before its `seq` and `inverse` are known. */
interface PendingEntry {
  journeyId: Id | null;
  kind: LogEntry['kind'];
  targetSeq: number | null;
  commands: AnyCommand[];
  actor: Actor;
  at: string;
  /** Only on the entries that apply an accepted suggestion (D25), and a merge's two (D32). */
  source?: LogEntry['source'];
}

/**
 * What one transaction has applied and written so far, not yet committed. Each entry appended
 * applies to the state the previous one left; the cache takes all of it on commit, or none.
 */
interface Staging {
  /** The state after every entry appended so far in this transaction. */
  state: WorkspaceState;
  /** The entries appended so far, in seq order, with their events. */
  writes: WriteResult[];
}

/** Where accepting a suggestion starts from (contract 4.2, step 3). */
interface AcceptBase {
  draft: JourneySnapshot;
  /** For a new journey: the workspace command that creates it, appended first. */
  createJourney?: AnyCommand;
}

const MEMORY = ':memory:';

/** How long a write waits for another connection's lock before it fails, in milliseconds. */
const BUSY_TIMEOUT_MS = 5000;

/** A new journey's gap threshold: the model's default for `createJourney` (contract 4.2). */
const NEW_JOURNEY_GAP_THRESHOLD = 3;

/** Why a suggestion that isn't pending can't be accepted or rejected again (contract 4.2). */
const ALREADY_DECIDED: Record<Exclude<Suggestion['status'], 'pending'>, string> = {
  accepted: 'This suggestion was already accepted.',
  partly: 'This suggestion was already partly accepted.',
  rejected: 'This suggestion was already rejected.',
};

/** Why someone other than a branch's author can't change it (BRANCH-CONTRACT 3.2). */
const ONLY_THE_AUTHOR = 'Only the author can change a branch.';

/** Why a branch that was shared, or has moved on from shared, can't change (BRANCH-CONTRACT 3.2). */
const SHARED_BRANCH = "A shared branch can't change.";

/** The statuses in which the author can still change or discard a branch. */
const OPEN_STATUSES: ReadonlySet<Branch['status']> = new Set(['pending', 'draft', 'private']);

/** The statuses a branch may be saved or shared from (BRANCH-CONTRACT 3.2). */
const STATUS_FROM: Record<'private' | 'shared', ReadonlySet<Branch['status']>> = {
  private: new Set(['draft']),
  shared: new Set(['draft', 'private']),
};

/** Whether two actors are the same person, assistant or agent. */
function sameActor(left: Actor, right: Actor): boolean {
  switch (left.kind) {
    case 'person':
      return right.kind === 'person' && right.userId === left.userId;
    case 'assistant':
      return right.kind === 'assistant' && right.client === left.client;
    case 'agent':
      return right.kind === 'agent' && right.agentId === left.agentId;
  }
}

/** The `type` a value claims to have, for naming it in a message. */
function claimedType(value: unknown): string | undefined {
  if (typeof value === 'object' && value !== null && 'type' in value) {
    return typeof value.type === 'string' ? value.type : undefined;
  }
  return undefined;
}

/** Freezes a value and everything it holds, so the cached state can't be changed by accident. */
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const item of Object.values(value)) {
      deepFreeze(item);
    }
  }
  return value;
}

/** Adds a journey's log entry to the per-journey lists. Workspace entries have no journey. */
function remember(logs: Map<Id, LogEntry[]>, entry: LogEntry): void {
  if (entry.journeyId === null) {
    return;
  }
  const entries = logs.get(entry.journeyId);
  if (entries === undefined) {
    logs.set(entry.journeyId, [entry]);
  } else {
    entries.push(entry);
  }
}

function byId(left: { id: Id }, right: { id: Id }): number {
  if (left.id === right.id) {
    return 0;
  }
  return left.id < right.id ? -1 : 1;
}

// --- Reading rows ------------------------------------------------------------------------------

function entryFromRow(row: Row): LogEntry {
  const where = `The command log entry ${String(row.seq)}`;
  // NULL for every entry that doesn't apply a suggestion: the entry then has no `source` key.
  const source =
    row.source === null || row.source === undefined ? {} : { source: json(row, 'source', where) };
  return parseRow(
    LogEntrySchema,
    {
      seq: row.seq,
      at: row.at,
      actor: json(row, 'actor', where),
      journeyId: row.journey_id,
      kind: row.kind,
      targetSeq: row.target_seq,
      commands: json(row, 'commands', where),
      inverse: json(row, 'inverse', where),
      ...source,
    },
    where,
  );
}

function serviceFromRow(row: Row): Service {
  const id = text(row, 'id', 'A services row');
  const where = `The services row ${id}`;
  const service = parseRow(ServiceSchema, json(row, 'data', where), where);
  if (service.id !== id) {
    throw new Error(`${where} is corrupt: it holds the service ${service.id}.`);
  }
  return service;
}

function journeyFromRow(row: Row): JourneyState {
  const id = text(row, 'id', 'A journeys row');
  const where = `The journeys row ${id}`;
  const draft = parseRow(JourneySnapshotSchema, json(row, 'draft', where), `${where} (draft)`);
  const records = parseRow(JourneyRecordsSchema, json(row, 'records', where), `${where} (records)`);
  if (draft.journey.id !== id) {
    throw new Error(`${where} is corrupt: its draft is the journey ${draft.journey.id}.`);
  }
  return { draft, records };
}

function suggestionFromRow(row: Row): SuggestionAtRev {
  const id = text(row, 'id', 'A suggestions row');
  const where = `The suggestions row ${id}`;
  const suggestion = parseRow(SuggestionSchema, json(row, 'data', where), where);
  const rev = revOf(row, where);
  // The columns the store filters and sorts on must say what the data says.
  const columns: [string, string][] = [
    ['id', suggestion.id],
    ['journey_id', suggestion.journeyId],
    ['status', suggestion.status],
    ['created_at', suggestion.createdAt],
  ];
  for (const [column, value] of columns) {
    if (row[column] !== value) {
      throw new Error(`${where} is corrupt: the column ${column} doesn't match its data.`);
    }
  }
  return { rev, suggestion };
}

function versionFromRow(row: Row): Version {
  const id = text(row, 'id', 'A versions row');
  const where = `The versions row ${id}`;
  const version = parseRow(VersionSchema, json(row, 'data', where), where);
  // The columns SQLite keeps unique must say what the data says.
  const columns: [string, string | number][] = [
    ['id', version.id],
    ['journey_id', version.journeyId],
    ['number', version.number],
  ];
  for (const [column, value] of columns) {
    if (row[column] !== value) {
      throw new Error(`${where} is corrupt: the column ${column} doesn't match its data.`);
    }
  }
  return version;
}

function branchFromRow(row: Row): BranchAtRev {
  const id = text(row, 'id', 'A branches row');
  const where = `The branches row ${id}`;
  const branch = parseRow(BranchSchema, json(row, 'data', where), where);
  const rev = revOf(row, where);
  // The columns the store filters and sorts on must say what the data says.
  const columns: [string, string][] = [
    ['id', branch.id],
    ['journey_id', branch.journeyId],
    ['status', branch.status],
    ['created_at', branch.createdAt],
  ];
  for (const [column, value] of columns) {
    if (row[column] !== value) {
      throw new Error(`${where} is corrupt: the column ${column} doesn't match its data.`);
    }
  }
  return { rev, branch };
}

function discardFromRow(row: Row): DiscardedBranch {
  const id = text(row, 'id', 'A branch_discards row');
  const where = `The branch_discards row ${id}`;
  return { rev: revOf(row, where), id, journeyId: text(row, 'journey_id', where) };
}

/** Every `meta` row as the backup holds it, by key (PACKAGING-CONTRACT 3.1). */
function metaRows(db: DatabaseSync): Backup['tables']['meta'] {
  return db
    .prepare('SELECT key, value FROM meta ORDER BY key')
    .all()
    .map((row) => {
      const key = text(row, 'key', 'A meta row');
      return { key, value: text(row, 'value', `The meta row ${key}`) };
    });
}

/**
 * Every row of a table as the backup holds it (PACKAGING-CONTRACT 3.1): each column by name, the
 * JSON text in it parsed, the bytes in it as base64 text (VISUAL-CONTRACT 4.3), NULL as null, in
 * primary key order. Throws a plain error naming the row when a JSON column doesn't hold JSON
 * text, or a column holds neither text, a number nor bytes where the table has bytes.
 */
function backupRows(db: DatabaseSync, name: TableName): BackupRow[] {
  const table = TABLES.find((each) => each.name === name);
  if (table === undefined) {
    throw new Error(`The backup has no table ${name}.`);
  }
  return db
    .prepare(`SELECT * FROM ${table.name} ORDER BY ${table.key}`)
    .all()
    .map((row) => {
      const where = `The ${table.name} row ${String(row[table.key])}`;
      const copy: BackupRow = {};
      for (const [column, value] of Object.entries(row)) {
        if (value !== null && own(table.json, column) !== undefined) {
          copy[column] = json(row, column, where) as JsonValue;
        } else if (value instanceof Uint8Array && table.base64?.includes(column) === true) {
          copy[column] = Buffer.from(value).toString('base64');
        } else if (value === null || typeof value === 'string' || typeof value === 'number') {
          copy[column] = value;
        } else {
          throw new Error(
            `${where} is corrupt: the column ${column} holds neither text nor a number.`,
          );
        }
      }
      return copy;
    });
}

/** Newest first: by `createdAt`, then by id, both descending (contract 4.2). */
function newestFirst(
  left: { id: Id; createdAt: string },
  right: { id: Id; createdAt: string },
): number {
  const byTime = Date.parse(right.createdAt) - Date.parse(left.createdAt);
  if (byTime !== 0) {
    return byTime;
  }
  return byId(right, left);
}

/**
 * Runs inside the migration to schema version 3, which adds the versions table. Only an M3
 * build from before that version could have logged a release, so this almost always finds
 * none. When the log does release a version, it replays the log and writes the versions it
 * gives, so the tables still hold exactly what replay gives (B14).
 */
function backfillVersions(db: DatabaseSync): void {
  const released = db
    .prepare(
      'SELECT 1 AS found FROM command_log ' +
        "WHERE journey_id IS NULL AND commands LIKE '%releaseVersion%' LIMIT 1",
    )
    .get();
  if (released === undefined) {
    return;
  }
  const entries = db.prepare('SELECT * FROM command_log ORDER BY seq').all().map(entryFromRow);
  const insert = db.prepare(
    'INSERT INTO versions (id, journey_id, number, data) VALUES (?, ?, ?, ?)',
  );
  for (const version of Object.values(replayLog(entries).versions)) {
    insert.run(version.id, version.journeyId, version.number, JSON.stringify(version));
  }
}

// --- The store ---------------------------------------------------------------------------------

export class BlueprintStore {
  readonly #db: DatabaseSync;
  readonly #sql: {
    dataVersion: StatementSync;
    nextSeq: StatementSync;
    insertEntry: StatementSync;
    readLog: StatementSync;
    readJourneyEntries: StatementSync;
    readServices: StatementSync;
    readJourneys: StatementSync;
    upsertService: StatementSync;
    upsertJourney: StatementSync;
    deleteService: StatementSync;
    deleteJourney: StatementSync;
    suggestionsRev: StatementSync;
    readSuggestion: StatementSync;
    readSuggestions: StatementSync;
    readSuggestionsSince: StatementSync;
    insertSuggestion: StatementSync;
    updateSuggestion: StatementSync;
    readVersions: StatementSync;
    insertVersion: StatementSync;
    branchesRev: StatementSync;
    readBranch: StatementSync;
    readBranches: StatementSync;
    readBranchesSince: StatementSync;
    insertBranch: StatementSync;
    updateBranch: StatementSync;
    deleteBranch: StatementSync;
    readDiscard: StatementSync;
    readDiscardsSince: StatementSync;
    insertDiscard: StatementSync;
  };
  /** The decision flow's tables, read on every call (B17). */
  readonly #flow: FlowTables;
  /** The images and drawings, read on every call. */
  readonly #pictures: PictureTables;
  #state: WorkspaceState;
  /**
   * Each journey's log entries in seq order, as read through the log schema: what undo and redo
   * walk. The log is append-only, so this only grows, and undo never re-reads the whole log.
   */
  #journeyLogs: Map<Id, LogEntry[]>;
  /** `PRAGMA data_version` when the caches were last loaded; it changes when another connection commits. */
  #dataVersion: number;
  #closed = false;

  private constructor(db: DatabaseSync) {
    this.#db = db;
    this.#sql = {
      dataVersion: db.prepare('PRAGMA data_version'),
      nextSeq: db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM command_log'),
      insertEntry: db.prepare(
        'INSERT INTO command_log ' +
          '(seq, at, actor, journey_id, kind, target_seq, commands, inverse, source) ' +
          'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ),
      readLog: db.prepare('SELECT * FROM command_log WHERE seq >= ? ORDER BY seq'),
      readJourneyEntries: db.prepare(
        'SELECT * FROM command_log WHERE journey_id IS NOT NULL ORDER BY seq',
      ),
      readServices: db.prepare('SELECT id, data FROM services ORDER BY id'),
      readJourneys: db.prepare('SELECT id, draft, records FROM journeys ORDER BY id'),
      upsertService: db.prepare(
        'INSERT INTO services (id, data) VALUES (?, ?) ' +
          'ON CONFLICT (id) DO UPDATE SET data = excluded.data',
      ),
      upsertJourney: db.prepare(
        'INSERT INTO journeys (id, draft, records) VALUES (?, ?, ?) ' +
          'ON CONFLICT (id) DO UPDATE SET draft = excluded.draft, records = excluded.records',
      ),
      deleteService: db.prepare('DELETE FROM services WHERE id = ?'),
      deleteJourney: db.prepare('DELETE FROM journeys WHERE id = ?'),
      suggestionsRev: db.prepare('SELECT COALESCE(MAX(rev), 0) AS rev FROM suggestions'),
      readSuggestion: db.prepare('SELECT * FROM suggestions WHERE id = ?'),
      readSuggestions: db.prepare(
        'SELECT * FROM suggestions ' +
          'WHERE ($status IS NULL OR status = $status) ' +
          'AND ($journeyId IS NULL OR journey_id = $journeyId)',
      ),
      readSuggestionsSince: db.prepare('SELECT * FROM suggestions WHERE rev > ? ORDER BY rev'),
      insertSuggestion: db.prepare(
        'INSERT INTO suggestions (id, journey_id, status, created_at, rev, data) ' +
          'VALUES (?, ?, ?, ?, ?, ?)',
      ),
      updateSuggestion: db.prepare(
        'UPDATE suggestions SET status = ?, rev = ?, data = ? WHERE id = ?',
      ),
      readVersions: db.prepare('SELECT id, journey_id, number, data FROM versions ORDER BY id'),
      insertVersion: db.prepare(
        'INSERT INTO versions (id, journey_id, number, data) VALUES (?, ?, ?, ?)',
      ),
      // One counter for every write to the branches: the rows still there and the discards.
      branchesRev: db.prepare(
        'SELECT MAX((SELECT COALESCE(MAX(rev), 0) FROM branches), ' +
          '(SELECT COALESCE(MAX(rev), 0) FROM branch_discards)) AS rev',
      ),
      readBranch: db.prepare('SELECT * FROM branches WHERE id = ?'),
      readBranches: db.prepare(
        'SELECT * FROM branches ' +
          'WHERE ($status IS NULL OR status = $status) ' +
          'AND ($journeyId IS NULL OR journey_id = $journeyId)',
      ),
      readBranchesSince: db.prepare('SELECT * FROM branches WHERE rev > ? ORDER BY rev'),
      insertBranch: db.prepare(
        'INSERT INTO branches (id, journey_id, status, created_at, rev, data) ' +
          'VALUES (?, ?, ?, ?, ?, ?)',
      ),
      updateBranch: db.prepare('UPDATE branches SET status = ?, rev = ?, data = ? WHERE id = ?'),
      deleteBranch: db.prepare('DELETE FROM branches WHERE id = ?'),
      readDiscard: db.prepare('SELECT * FROM branch_discards WHERE id = ?'),
      readDiscardsSince: db.prepare('SELECT * FROM branch_discards WHERE rev > ? ORDER BY rev'),
      insertDiscard: db.prepare(
        'INSERT INTO branch_discards (id, journey_id, rev) VALUES (?, ?, ?)',
      ),
    };
    this.#flow = new FlowTables(db);
    this.#pictures = new PictureTables(db);
    // Read the version before the data, so a commit in between only causes one more reload.
    this.#dataVersion = this.#readDataVersion();
    this.#state = this.#loadState();
    this.#journeyLogs = this.#loadJourneyLogs();
  }

  /**
   * Opens the store at `path`, or an in-memory store for `':memory:'`. Creates the parent
   * folders and the schema when they're missing. Throws a plain error for a file that isn't a
   * journeymapper store, has an unknown schema version, or holds a row the schemas reject.
   */
  static open(path: string): BlueprintStore {
    if (path !== MEMORY) {
      mkdirSync(dirname(resolve(path)), { recursive: true });
    }
    const db = new DatabaseSync(path);
    try {
      db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
      migrate(db, (version) => {
        if (version === 3) {
          backfillVersions(db);
        }
      });
      return new BlueprintStore(db);
    } catch (error) {
      db.close();
      throw error;
    }
  }

  /** Closes the database. Closing twice does nothing. */
  close(): void {
    if (!this.#closed) {
      this.#closed = true;
      this.#db.close();
    }
  }

  // --- Writes ----------------------------------------------------------------------------------

  /**
   * Applies `commands` as one log entry of kind `do`, all or nothing. With `journeyId: null`
   * every command must be a workspace command; otherwise blueprint and record commands for that
   * journey. A rejected write returns the error and changes nothing.
   */
  execute(
    journeyId: Id | null,
    commands: AnyCommand[],
    actor: Actor,
    at: string,
  ): StoreResult<WriteResult> {
    return this.#transaction((staging) => {
      const stamp = parseStamp(actor, at);
      if (!stamp.ok) {
        return stamp;
      }
      const parsed = parseCommands(commands);
      if (!parsed.ok) {
        return parsed;
      }
      return this.#append(staging, {
        journeyId,
        kind: 'do',
        targetSeq: null,
        commands: parsed.value,
        ...stamp.value,
      });
    });
  }

  /**
   * Undoes the actor's latest change in the journey that is still on their undo stack, by
   * appending an `undo` entry that applies its inverse. Fails with the model's error, writing
   * nothing, when the inverse no longer applies.
   */
  undo(journeyId: Id, actor: Actor, at: string): StoreResult<WriteResult> {
    return this.#transaction((staging) => {
      const stamp = parseStamp(actor, at);
      if (!stamp.ok) {
        return stamp;
      }
      const target = undoTargets(this.#journeyLog(journeyId), journeyId, stamp.value.actor).undo;
      if (target === undefined) {
        return failure('NOT_FOUND', 'There is nothing to undo.');
      }
      return this.#append(staging, {
        journeyId,
        kind: 'undo',
        targetSeq: target.seq,
        commands: target.inverse,
        ...stamp.value,
      });
    });
  }

  /** Redoes the actor's latest undo in the journey, by appending a `redo` entry. */
  redo(journeyId: Id, actor: Actor, at: string): StoreResult<WriteResult> {
    return this.#transaction((staging) => {
      const stamp = parseStamp(actor, at);
      if (!stamp.ok) {
        return stamp;
      }
      const target = undoTargets(this.#journeyLog(journeyId), journeyId, stamp.value.actor).redo;
      if (target === undefined) {
        return failure('NOT_FOUND', 'There is nothing to redo.');
      }
      return this.#append(staging, {
        journeyId,
        kind: 'redo',
        targetSeq: target.seq,
        commands: target.inverse,
        ...stamp.value,
      });
    });
  }

  /** Whether `undo` has an entry to act on. It may still fail if the inverse no longer applies. */
  canUndo(journeyId: Id, actor: Actor): boolean {
    const parsed = ActorSchema.safeParse(actor);
    this.#reloadIfChangedElsewhere();
    return (
      parsed.success &&
      undoTargets(this.#journeyLog(journeyId), journeyId, parsed.data).undo !== undefined
    );
  }

  /** Whether `redo` has an entry to act on. It may still fail if the inverse no longer applies. */
  canRedo(journeyId: Id, actor: Actor): boolean {
    const parsed = ActorSchema.safeParse(actor);
    this.#reloadIfChangedElsewhere();
    return (
      parsed.success &&
      undoTargets(this.#journeyLog(journeyId), journeyId, parsed.data).redo !== undefined
    );
  }

  // --- Suggestions (MCP contract 4.2) ----------------------------------------------------------

  /**
   * Files a pending suggestion with the next rev. Checks it with `SuggestionSchema`, that it's
   * pending and that no suggestion has its id. Writes the suggestions table only: never the
   * log, never the state.
   */
  fileSuggestion(suggestion: Suggestion): StoreResult<Suggestion> {
    return this.#transaction(() => {
      const parsed = SuggestionSchema.safeParse(suggestion);
      if (!parsed.success) {
        return failure(
          'INVALID_SUGGESTION',
          `The suggestion isn't valid. ${formatIssues(parsed.error.issues, '(suggestion)')}`,
        );
      }
      const { id, status } = parsed.data;
      if (status !== 'pending') {
        return failure(
          'NOT_PENDING',
          `A suggestion is filed as pending, but this one's status is "${status}". ` +
            'File it as pending.',
        );
      }
      if (this.#sql.readSuggestion.get(id) !== undefined) {
        return failure(
          'DUPLICATE_ID',
          `The id ${id} is already used by another suggestion. Give the suggestion a new id.`,
        );
      }
      return { ok: true, value: this.#writeSuggestion(parsed.data, 'insert') };
    });
  }

  /**
   * Accepts the suggestion's lines at the 0-based positions in `lines`, as one change by
   * `actor`, all or nothing (contract 4.2). The ticked lines apply in order to the journey's
   * draft, or for a new journey to an empty one, through the same preview the app shows. A
   * ticked line that can't apply blocks the accept with its reason and its position as `index`.
   * Writes, for a new journey, a `createJourney` entry, then one `do` entry with the applied
   * lines, both with the suggestion as their source; then the status, `accepted` when every line
   * was ticked and `partly` otherwise, with the next rev.
   */
  acceptSuggestion(
    id: Id,
    lines: number[],
    actor: Actor,
    at: string,
  ): StoreResult<AcceptedSuggestion> {
    return this.#transaction((staging) => {
      const stamp = parseStamp(actor, at);
      if (!stamp.ok) {
        return stamp;
      }
      const found = this.#pendingSuggestion(id);
      if (!found.ok) {
        return found;
      }
      const suggestion = found.value;
      const selection = parseLines(lines, suggestion.commands.length);
      if (!selection.ok) {
        return selection;
      }
      const base = acceptBase(staging.state, suggestion);
      if (!base.ok) {
        return base;
      }

      const preview = previewSuggestion(
        base.value.draft,
        suggestion.commands,
        selection.value,
        stamp.value.actor,
      );
      const firstFailed = preview.failed[0];
      if (firstFailed !== undefined) {
        const error = preview.lines[firstFailed]?.error;
        if (error === undefined) {
          throw new Error(`The preview gave line ${firstFailed + 1} no reason for failing.`);
        }
        return lineFailure(suggestion, firstFailed, error);
      }

      const source = { kind: 'suggestion', suggestionId: suggestion.id } as const;
      if (base.value.createJourney !== undefined) {
        const created = this.#append(staging, {
          journeyId: null,
          kind: 'do',
          targetSeq: null,
          commands: [base.value.createJourney],
          ...stamp.value,
          source,
        });
        if (!created.ok) {
          // No line is to blame: the new journey itself can't be created.
          return { ok: false, error: created.error };
        }
      }
      const applied = preview.lines.filter((line) => line.status === 'applied');
      const written = this.#append(staging, {
        journeyId: suggestion.journeyId,
        kind: 'do',
        targetSeq: null,
        commands: applied.map((line) => line.command),
        ...stamp.value,
        source,
      });
      if (!written.ok) {
        // A workspace rule the preview can't see, such as a child journey that doesn't exist:
        // blame the line whose command failed.
        const line = written.index === undefined ? undefined : applied[written.index]?.index;
        return line === undefined
          ? { ok: false, error: written.error }
          : lineFailure(suggestion, line, written.error);
      }

      const everyLine = selection.value.every((ticked) => ticked);
      const accepted = this.#writeSuggestion(
        { ...suggestion, status: everyLine ? 'accepted' : 'partly' },
        'update',
      );
      return { ok: true, value: { suggestion: accepted, writes: [...staging.writes] } };
    });
  }

  /**
   * Rejects a pending suggestion: sets its status to `rejected` with the next rev, and writes
   * nothing else. `actor` and `at` are checked as for every write, though nothing records them.
   */
  rejectSuggestion(id: Id, actor: Actor, at: string): StoreResult<Suggestion> {
    return this.#transaction(() => {
      const stamp = parseStamp(actor, at);
      if (!stamp.ok) {
        return stamp;
      }
      const found = this.#pendingSuggestion(id);
      if (!found.ok) {
        return found;
      }
      return {
        ok: true,
        value: this.#writeSuggestion({ ...found.value, status: 'rejected' }, 'update'),
      };
    });
  }

  /**
   * The suggestion with this id, or undefined. Suggestions are read from the table on every
   * call, never cached, so another connection's writes show at once (B17).
   */
  getSuggestion(id: Id): Suggestion | undefined {
    const row = this.#sql.readSuggestion.get(id);
    return row === undefined ? undefined : suggestionFromRow(row).suggestion;
  }

  /** The suggestions matching `filter`, newest first: by `createdAt`, then id, both descending. */
  listSuggestions(filter: SuggestionFilter = {}): Suggestion[] {
    return this.#sql.readSuggestions
      .all({ status: filter.status ?? null, journeyId: filter.journeyId ?? null })
      .map((row) => suggestionFromRow(row).suggestion)
      .sort(newestFirst);
  }

  /** The suggestions written after `rev`, each with its current rev, rev ascending (contract 5.3). */
  suggestionsSince(rev: number): SuggestionAtRev[] {
    return this.#sql.readSuggestionsSince.all(rev).map(suggestionFromRow);
  }

  /** The rev of the latest write to the suggestions table: 0 when there are none. */
  suggestionsRev(): number {
    const rev = this.#sql.suggestionsRev.get()?.rev;
    if (typeof rev !== 'number') {
      throw new Error('SQLite returned no rev for the suggestions.');
    }
    return rev;
  }

  // --- Branches (BRANCH-CONTRACT 3.2) ----------------------------------------------------------
  //
  // Each method is one `BEGIN IMMEDIATE` transaction, all or nothing, that writes the branches
  // (and, for a discard, `branch_discards`) only: never the log, never the state. Every write
  // takes the next rev. Branches are read from the table on every call, never cached, so another
  // connection's writes show at once (B17).

  /**
   * Saves an account from My step as a `pending` branch on the journey's official version, by
   * `actor`, with no commands and `showName: false` (D28, D29). Checks that the journey exists
   * (`NOT_FOUND`), that it has an official version (`NO_VERSION`), that `stageId`, when given, is
   * a stage of that version (`NOT_FOUND`), that the role and the account aren't blank and the
   * account isn't too long, and that no branch has used `id` (`DUPLICATE_ID`).
   */
  saveAccount(input: AccountInput, actor: Actor, at: string, id: Id): StoreResult<Branch> {
    return this.#transaction((staging) => {
      const stamp = parseStamp(actor, at);
      if (!stamp.ok) {
        return stamp;
      }
      const account = accountFor(input.text, input.stageId);
      const base = accountBase(staging.state, input.journeyId, input.authorRole, account);
      if (!base.ok) {
        return base;
      }
      return this.#insertNewBranch({
        id,
        journeyId: input.journeyId,
        baseVersionId: base.value.id,
        author: stamp.value.actor,
        authorRole: input.authorRole,
        showName: false,
        account,
        commands: [],
        status: 'pending',
        createdAt: stamp.value.at,
      });
    });
  }

  /**
   * Records Claude's draft commands as a `draft` branch (BRANCH-CONTRACT 3.2, B49): on a pending
   * or draft branch (`NOT_FOUND`, `WRONG_STATUS`), whose commands it replaces, or on a new branch
   * for a journey, checked as `saveAccount` checks it, whose author is the local user. The
   * commands resolve against the branch's base version with the model's `resolveDraft`, drawing
   * ids from `newId` and stamping freshness with `actor` at `at`. When they don't resolve, nothing
   * is written and the failure is `INVALID_BRANCH` with every issue.
   */
  recordBranch(
    input: RecordBranchInput,
    actor: Actor,
    at: string,
    newId: () => Id,
  ): StoreResult<RecordedBranch> {
    return this.#transaction((staging) => {
      const stamp = parseStamp(actor, at);
      if (!stamp.ok) {
        return stamp;
      }
      const context: ResolveContext = {
        newId,
        now: stamp.value.at,
        actor: stamp.value.actor,
        subject: 'branch',
      };

      if ('branchId' in input) {
        const found = this.#findBranch(input.branchId);
        if (!found.ok) {
          return found;
        }
        const branch = found.value;
        if (branch.status !== 'pending' && branch.status !== 'draft') {
          return failure(
            'WRONG_STATUS',
            `Only a pending or draft branch can be recorded, and this one is ${branch.status}.`,
          );
        }
        const version = baseVersion(staging.state, branch);
        if (!version.ok) {
          return version;
        }
        const resolved = resolveDraft(version.value.snapshot, input.commands, context);
        if (!resolved.ok) {
          return invalidBranch(resolved.issues);
        }
        const recorded: Branch = { ...branch, commands: resolved.commands, status: 'draft' };
        return {
          ok: true,
          value: { branch: this.#writeBranch(recorded, 'update'), ids: resolved.ids },
        };
      }

      if (!('journeyId' in input)) {
        return failure(
          'INVALID_COMMAND',
          'Send a branchId to record a pending or draft branch, or a journeyId with an ' +
            'authorRole and an account to record a new one.',
        );
      }
      const account = accountFor(input.account.text, input.account.stageId);
      const base = accountBase(staging.state, input.journeyId, input.authorRole, account);
      if (!base.ok) {
        return base;
      }
      const resolved = resolveDraft(base.value.snapshot, input.commands, context);
      if (!resolved.ok) {
        return invalidBranch(resolved.issues);
      }
      // The account is the local user's; Claude only structures it, so freshness says `actor`.
      const inserted = this.#insertNewBranch({
        id: newId(),
        journeyId: input.journeyId,
        baseVersionId: base.value.id,
        author: { ...LOCAL_USER },
        authorRole: input.authorRole,
        showName: false,
        account,
        commands: resolved.commands,
        status: 'draft',
        createdAt: stamp.value.at,
      });
      return inserted.ok
        ? { ok: true, value: { branch: inserted.value, ids: resolved.ids } }
        : inserted;
    });
  }

  /**
   * Appends commands to the author's own pending, draft or private branch, as one change, all or
   * nothing: they must apply, in order, to the branch's current state (its version's snapshot
   * with its commands applied), or the model's error comes back with the failing command's
   * index. A pending branch becomes a draft.
   */
  appendBranchCommands(id: Id, commands: Command[], actor: Actor): StoreResult<Branch> {
    return this.#transaction((staging) => {
      const found = this.#openBranch(id, actor);
      if (!found.ok) {
        return found;
      }
      const branch = found.value;
      if (!Array.isArray(commands) || commands.length === 0) {
        return failure('INVALID_COMMAND', 'There are no commands to add. Send at least one.');
      }
      const current = branchState(staging.state, branch);
      if (!current.ok) {
        return current;
      }
      // Apply the commands exactly as the row will hold them (JSON drops keys set to undefined).
      const added = JSON.parse(JSON.stringify(commands)) as Command[];
      const applied = applyAll(current.value, added, branch.author);
      if (!applied.ok) {
        return { ok: false, error: applied.error, index: applied.index };
      }
      return {
        ok: true,
        value: this.#writeBranch(
          {
            ...branch,
            commands: [...branch.commands, ...added],
            status: branch.status === 'pending' ? 'draft' : branch.status,
          },
          'update',
        ),
      };
    });
  }

  /** Removes the last command of the author's own pending, draft or private branch. */
  undoBranchCommand(id: Id, actor: Actor): StoreResult<Branch> {
    return this.#transaction(() => {
      const found = this.#openBranch(id, actor);
      if (!found.ok) {
        return found;
      }
      const branch = found.value;
      if (branch.commands.length === 0) {
        return failure('NOT_FOUND', 'There is nothing to undo in this branch.');
      }
      return {
        ok: true,
        value: this.#writeBranch({ ...branch, commands: branch.commands.slice(0, -1) }, 'update'),
      };
    });
  }

  /**
   * Saves the author's draft privately, or shares their draft or private branch. Any other move
   * is `WRONG_STATUS`.
   */
  setBranchStatus(id: Id, status: 'private' | 'shared', actor: Actor): StoreResult<Branch> {
    return this.#transaction(() => {
      // From a request, the status may be anything.
      const from = own(STATUS_FROM, status);
      if (from === undefined) {
        return failure(
          'INVALID_COMMAND',
          `A branch can't be set to ${shown(status)}. Send "private" to save it privately, ` +
            'or "shared" to share it.',
        );
      }
      const found = this.#authorsBranch(id, actor);
      if (!found.ok) {
        return found;
      }
      const branch = found.value;
      if (!from.has(branch.status)) {
        return failure('WRONG_STATUS', statusRefusal(branch.status, status));
      }
      return { ok: true, value: this.#writeBranch({ ...branch, status }, 'update') };
    });
  }

  /**
   * Discards the author's own pending, draft or private branch: deletes its row, and records its
   * id with the next rev in `branch_discards`, so live updates can announce it.
   */
  discardBranch(id: Id, actor: Actor): StoreResult<null> {
    return this.#transaction(() => {
      const found = this.#authorsBranch(id, actor);
      if (!found.ok) {
        return found;
      }
      const branch = found.value;
      if (!OPEN_STATUSES.has(branch.status)) {
        return failure('WRONG_STATUS', "A shared branch can't be discarded.");
      }
      const rev = this.branchesRev() + 1;
      this.#sql.deleteBranch.run(branch.id);
      this.#sql.insertDiscard.run(branch.id, branch.journeyId, rev);
      return { ok: true, value: null };
    });
  }

  /**
   * Inserts a whole branch, in any status, with the next rev: for the seed loader only. Checks
   * it with `BranchSchema` (`INVALID_BRANCH`), that no branch has used its id (`DUPLICATE_ID`),
   * that its journey exists (`NOT_FOUND`), that its base is a version of that journey
   * (`NO_VERSION`), that its account's stage is in that version (`NOT_FOUND`), and that its
   * commands apply to that version (the model's error and index), so every stored branch can be
   * built.
   */
  insertBranch(branch: Branch): StoreResult<Branch> {
    return this.#transaction((staging) => {
      const parsed = BranchSchema.safeParse(branch);
      if (!parsed.success) {
        return failure(
          'INVALID_BRANCH',
          `The branch isn't valid. ${formatIssues(parsed.error.issues, '(branch)')}`,
        );
      }
      const checked = parsed.data;
      const journey = own(staging.state.journeys, checked.journeyId);
      if (journey === undefined) {
        return journeyNotFound(checked.journeyId);
      }
      const version = baseVersion(staging.state, checked);
      if (!version.ok) {
        return version;
      }
      const stage = stageInVersion(journey, version.value, checked.account.stageId);
      if (!stage.ok) {
        return stage;
      }
      const applied = applyAll(version.value.snapshot, checked.commands, checked.author);
      if (!applied.ok) {
        return { ok: false, error: applied.error, index: applied.index };
      }
      return this.#insertNewBranch(checked);
    });
  }

  /** The branch with this id, or undefined. A discarded branch is gone. */
  getBranch(id: Id): Branch | undefined {
    const row = this.#sql.readBranch.get(id);
    return row === undefined ? undefined : branchFromRow(row).branch;
  }

  /** The branches matching `filter`, newest first: by `createdAt`, then id, both descending. */
  listBranches(filter: BranchFilter = {}): Branch[] {
    return this.#sql.readBranches
      .all({ status: filter.status ?? null, journeyId: filter.journeyId ?? null })
      .map((row) => branchFromRow(row).branch)
      .sort(newestFirst);
  }

  /**
   * The branches written after `rev`, each with its current rev, rev ascending. A discarded
   * branch isn't here; `discardedBranchesSince` lists it, with the rev of its discard.
   */
  branchesSince(rev: number): BranchAtRev[] {
    return this.#sql.readBranchesSince.all(rev).map(branchFromRow);
  }

  /** The branches discarded after `rev`, each with the rev of its discard, rev ascending. */
  discardedBranchesSince(rev: number): DiscardedBranch[] {
    return this.#sql.readDiscardsSince.all(rev).map(discardFromRow);
  }

  /** The rev of the latest write to the branches, discards included: 0 when there are none. */
  branchesRev(): number {
    const rev = this.#sql.branchesRev.get()?.rev;
    if (typeof rev !== 'number') {
      throw new Error('SQLite returned no rev for the branches.');
    }
    return rev;
  }

  // --- The decision flow (DECISION-CONTRACT 3.2, 3.3) ------------------------------------------
  //
  // Each method is one `BEGIN IMMEDIATE` transaction, all or nothing; the work itself is in
  // flow.ts. Every write to the five flow tables takes the next flow rev. Only a merge writes the
  // log and the state; filing and deciding also write the branches they name. The flow tables are
  // read on every call, never cached, so another connection's writes show at once (B17).

  /**
   * Files an open proposal against the journey's official version, from shared branches, from
   * Claude, or from a person releasing the draft (B59). `newId` gives the proposal's id first,
   * then the ids its draft commands need. Draft commands that don't resolve fail with
   * `INVALID_PROPOSAL` and every issue.
   */
  fileProposal(
    input: FileProposalInput,
    actor: Actor,
    at: string,
    newId: () => Id,
  ): StoreResult<FiledProposal> {
    return this.#transaction((staging) =>
      fileProposal(this.#flowWork(staging), input, actor, at, newId),
    );
  }

  /** Changes an open proposal's title or rationale, or removes lines with those that need them. */
  editProposal(id: Id, patch: ProposalPatch, at: string): StoreResult<EditedProposal> {
    return this.#transaction((staging) => editProposal(this.#flowWork(staging), id, patch, at));
  }

  /**
   * Decides an open proposal, as a person: merge, decline or investigate (contract 3.3). A merge
   * appends the proposal's commands and the next version's release to the log, both with the
   * decision as their source. `newId` gives the decision's id, then the version's or the
   * investigation's.
   */
  decideProposal(
    id: Id,
    input: DecideInput,
    actor: Actor,
    at: string,
    newId: () => Id,
  ): StoreResult<DecideResult> {
    return this.#transaction((staging) =>
      decideProposal(this.#flowWork(staging), id, input, actor, at, newId),
    );
  }

  /** Opens an investigation on a gap of the journey now, an element, or both. */
  openInvestigation(input: InvestigationInput, at: string, id: Id): StoreResult<Investigation> {
    return this.#transaction((staging) =>
      openInvestigation(this.#flowWork(staging), input, at, id),
    );
  }

  /** Moves an investigation that isn't closed to another status. */
  setInvestigationStatus(id: Id, status: Investigation['status']): StoreResult<Investigation> {
    return this.#transaction((staging) =>
      setInvestigationStatus(this.#flowWork(staging), id, status),
    );
  }

  /** Writes the journey's board summary (D33), replacing the one it had. */
  setNarrative(
    journeyId: Id,
    text: string,
    author: Actor,
    at: string,
  ): StoreResult<BoardNarrative> {
    return this.#transaction((staging) =>
      setNarrative(this.#flowWork(staging), journeyId, text, author, at),
    );
  }

  /** Removes the journey's board summary. The flow rev still moves on. */
  clearNarrative(journeyId: Id): StoreResult<null> {
    return this.#transaction((staging) => clearNarrative(this.#flowWork(staging), journeyId));
  }

  /** Labels gaps of the journey now (D33); returns the journey's labels by gap id. */
  labelGaps(
    journeyId: Id,
    labels: { gapId: Id; label: string }[],
    author: Actor,
    at: string,
  ): StoreResult<GapLabel[]> {
    return this.#transaction((staging) =>
      labelGaps(this.#flowWork(staging), journeyId, labels, author, at),
    );
  }

  /** Inserts a whole proposal as it is, with the next flow rev: for the seed loader only. */
  insertProposal(proposal: Proposal): StoreResult<Proposal> {
    return this.#transaction((staging) => insertProposal(this.#flowWork(staging), proposal));
  }

  getProposal(id: Id): Proposal | undefined {
    return this.#flow.getProposal(id);
  }

  /** The proposals matching `filter`, newest first: by `createdAt`, then id, both descending. */
  listProposals(filter: ProposalFilter = {}): Proposal[] {
    return this.#flow.listProposals(filter);
  }

  getDecision(id: Id): Decision | undefined {
    return this.#flow.getDecision(id);
  }

  /** The decisions matching `filter`, newest first: by `decidedAt`, then id, both descending. */
  listDecisions(filter: DecisionFilter = {}): Decision[] {
    return this.#flow.listDecisions(filter);
  }

  getInvestigation(id: Id): Investigation | undefined {
    return this.#flow.getInvestigation(id);
  }

  /** The investigations matching `filter`, newest first: by `openedAt`, then id, descending. */
  listInvestigations(filter: InvestigationFilter = {}): Investigation[] {
    return this.#flow.listInvestigations(filter);
  }

  getNarrative(journeyId: Id): BoardNarrative | undefined {
    return this.#flow.getNarrative(journeyId);
  }

  /** Every journey's board summary, newest first: by `writtenAt`, then journey id. */
  listNarratives(): BoardNarrative[] {
    return this.#flow.listNarratives();
  }

  /** The gap labels, of one journey or all, newest first: by `labelledAt`, then gap id. */
  listGapLabels(journeyId?: Id): GapLabel[] {
    return this.#flow.listGapLabels(journeyId);
  }

  /** The rev of the latest write to the decision flow, a removal included: 0 before any. */
  flowRev(): number {
    return this.#flow.rev();
  }

  // --- Reads -----------------------------------------------------------------------------------

  getService(id: Id): Service | undefined {
    return this.state().services[id];
  }

  /** A released version, or undefined. Versions never change once released. */
  getVersion(id: Id): Version | undefined {
    return own(this.state().versions, id);
  }

  getJourney(id: Id): JourneyState | undefined {
    return this.state().journeys[id];
  }

  /** Every service, sorted by id. */
  listServices(): Service[] {
    return Object.values(this.state().services).sort(byId);
  }

  /** The current state, as held in the state tables. Frozen: change it only through commands. */
  state(): WorkspaceState {
    this.#reloadIfChangedElsewhere();
    return this.#state;
  }

  /** The command log from `fromSeq` (default 1), in seq order, read through the log schema. */
  readLog(fromSeq = 1): LogEntry[] {
    return this.#sql.readLog.all(fromSeq).map(entryFromRow);
  }

  /** Replays the whole log from an empty workspace. Reads only the log, never the state tables. */
  rebuild(): WorkspaceState {
    return replayLog(this.readLog());
  }

  // --- Pictures (VISUAL-CONTRACT 4) ------------------------------------------------------------

  /**
   * Stores an image under the SHA-256 of its bytes and returns that id; the same bytes again
   * are the same id and one row. Throws a plain error for a type that isn't PNG, JPEG or WebP,
   * bytes that aren't that type or are over 5 MiB, or a time that isn't an ISO 8601 datetime.
   */
  putPicture(mime: string, bytes: Uint8Array, at: string): string {
    return this.#pictures.putPicture(mime, bytes, at);
  }

  /** The image with this id, or undefined. */
  getPicture(id: string): StoredPicture | undefined {
    return this.#pictures.getPicture(id);
  }

  /**
   * Whether an image with this id is stored. The HTTP layer asks it of every `imageId` a command
   * names (VISUAL-CONTRACT 4.2), so it reads no bytes.
   */
  hasPicture(id: string): boolean {
    return this.#pictures.hasPicture(id);
  }

  /**
   * Stores a drawing under its render key, replacing the one there. Throws a plain error for a
   * key that isn't 64 lower-case hex characters, bytes that aren't a PNG of at most 2 MiB, a kit
   * version that is blank or over 20 characters, or a time that isn't an ISO 8601 datetime.
   */
  putRender(key: string, png: Uint8Array, kitVersion: string, at: string): void {
    this.#pictures.putRender(key, png, kitVersion, at);
  }

  /** The drawing with this key, or undefined. */
  getRender(key: string): StoredRender | undefined {
    return this.#pictures.getRender(key);
  }

  /**
   * Throws a plain error for the first picture that isn't what the store wrote: an id that isn't
   * the SHA-256 of its bytes, or bytes that aren't the type the row says. A restore calls it.
   */
  checkPictures(): void {
    this.#pictures.checkPictures();
  }

  // --- The backup (PACKAGING-CONTRACT 3.2) -----------------------------------------------------

  /**
   * Every row of every table as the JSON backup holds them, stamped `at` (PACKAGING-CONTRACT
   * 3.1): tables in the contract's order, rows in primary key order, JSON text parsed. Reads
   * inside one transaction, so a write from another connection can't land halfway through.
   * Throws a plain error for a time that isn't an ISO 8601 datetime in UTC, or a corrupt row.
   */
  exportBackup(at: string): Backup {
    const stamp = parseTime(at);
    if (!stamp.ok) {
      throw new Error(stamp.error.message);
    }
    this.#db.exec('BEGIN');
    try {
      const read = (name: TableName): BackupRow[] => backupRows(this.#db, name);
      const tables: Backup['tables'] = {
        meta: metaRows(this.#db),
        command_log: read('command_log'),
        services: read('services'),
        journeys: read('journeys'),
        suggestions: read('suggestions'),
        versions: read('versions'),
        branches: read('branches'),
        branch_discards: read('branch_discards'),
        proposals: read('proposals'),
        decisions: read('decisions'),
        investigations: read('investigations'),
        board_narratives: read('board_narratives'),
        gap_labels: read('gap_labels'),
        pictures: read('pictures'),
      };
      this.#db.exec('COMMIT');
      return {
        format: BACKUP_FORMAT,
        formatVersion: BACKUP_FORMAT_VERSION,
        schemaVersion: SCHEMA_VERSION,
        exportedAt: stamp.value,
        tables,
      };
    } catch (error) {
      this.#rollback();
      throw error;
    }
  }

  // --- Internals -------------------------------------------------------------------------------

  #readDataVersion(): number {
    const value = this.#sql.dataVersion.get()?.data_version;
    if (typeof value !== 'number') {
      throw new Error('SQLite returned no data_version.');
    }
    return value;
  }

  /** Reads the whole state from the state tables, through the schemas. */
  #loadState(): WorkspaceState {
    const state = emptyWorkspace();
    for (const row of this.#sql.readServices.all()) {
      const service = serviceFromRow(row);
      state.services[service.id] = service;
    }
    for (const row of this.#sql.readJourneys.all()) {
      const journey = journeyFromRow(row);
      state.journeys[journey.draft.journey.id] = journey;
    }
    for (const row of this.#sql.readVersions.all()) {
      const version = versionFromRow(row);
      state.versions[version.id] = version;
    }
    return deepFreeze(state);
  }

  /** Reads every journey's log entries through the log schema, grouped by journey. */
  #loadJourneyLogs(): Map<Id, LogEntry[]> {
    const logs = new Map<Id, LogEntry[]>();
    for (const row of this.#sql.readJourneyEntries.all()) {
      remember(logs, deepFreeze(entryFromRow(row)));
    }
    return logs;
  }

  /** Reloads the caches when another connection has committed to the same file since they were loaded. */
  #reloadIfChangedElsewhere(): void {
    const version = this.#readDataVersion();
    if (version !== this.#dataVersion) {
      this.#dataVersion = version;
      this.#state = this.#loadState();
      this.#journeyLogs = this.#loadJourneyLogs();
    }
  }

  /** The journey's log entries, in seq order: what undo and redo walk. */
  #journeyLog(journeyId: Id): LogEntry[] {
    return this.#journeyLogs.get(journeyId) ?? [];
  }

  /**
   * Runs `work` in one `BEGIN IMMEDIATE` transaction. `work` appends log entries through
   * `#append` on the staging it's given, and may write the suggestions table, the branch tables
   * or the decision flow's. Commits and updates the cache with every staged entry when it
   * succeeds; rolls back when it returns an error or throws, so nothing is written.
   */
  #transaction<T>(work: (staging: Staging) => StoreResult<T>): StoreResult<T> {
    this.#db.exec('BEGIN IMMEDIATE');
    let staging: Staging;
    let result: StoreResult<T>;
    try {
      this.#reloadIfChangedElsewhere();
      staging = { state: this.#state, writes: [] };
      result = work(staging);
      if (result.ok) {
        this.#db.exec('COMMIT');
      }
    } catch (error) {
      this.#rollback();
      throw error;
    }
    if (!result.ok) {
      this.#rollback();
      return result;
    }
    this.#state = staging.state;
    for (const write of staging.writes) {
      remember(this.#journeyLogs, write.entry);
    }
    return result;
  }

  #rollback(): void {
    try {
      this.#db.exec('ROLLBACK');
    } catch {
      // SQLite already rolled the transaction back after the error; there is nothing to undo.
    }
  }

  /**
   * What a decision-flow operation needs inside the open transaction: the staged state, the log
   * append (a merge's entries are `do` entries tagged with the decision), and the branches.
   */
  #flowWork(staging: Staging): FlowWork {
    return {
      tables: this.#flow,
      state: () => staging.state,
      writes: () => staging.writes,
      append: (entry) =>
        this.#append(staging, {
          journeyId: entry.journeyId,
          kind: 'do',
          targetSeq: null,
          commands: entry.commands,
          actor: entry.actor,
          at: entry.at,
          source: entry.source,
        }),
      getBranch: (id) => this.getBranch(id),
      journeyBranches: (journeyId) => this.listBranches({ journeyId }),
      updateBranch: (branch) => this.#writeBranch(branch, 'update'),
    };
  }

  /**
   * Applies a pending entry to the staged state and, inside the open transaction, appends it to
   * the log with the next seq and writes the state rows it changed. Every row is read back
   * through its schema, so what's cached is exactly what a later open would load. On success
   * the staging moves on to the new state and holds the entry; on failure it's unchanged.
   */
  #append(staging: Staging, pending: PendingEntry): StoreResult<WriteResult> {
    // Apply the commands exactly as the log will hold them (JSON drops keys set to undefined),
    // so replaying the log can never give a different result. The model validates them again.
    const commandsJson = JSON.stringify(pending.commands);
    const commands = JSON.parse(commandsJson) as AnyCommand[];
    const applied = applyToWorkspace(staging.state, pending.journeyId, commands, pending.actor);
    if (!applied.ok) {
      // For undo and redo, the index is the failing command's position in the inverse.
      return { ok: false, error: applied.error, index: applied.index };
    }

    const seq = this.#sql.nextSeq.get()?.seq;
    if (typeof seq !== 'number') {
      throw new Error('SQLite returned no next seq for the command log.');
    }
    const row = {
      seq,
      at: pending.at,
      actor: JSON.stringify(pending.actor),
      journey_id: pending.journeyId,
      kind: pending.kind,
      target_seq: pending.targetSeq,
      commands: commandsJson,
      inverse: JSON.stringify(applied.inverse),
      source: pending.source === undefined ? null : JSON.stringify(pending.source),
    };
    // Read back exactly as `readLog` will, and frozen, since undo keeps it.
    const entry = deepFreeze(entryFromRow(row));
    this.#sql.insertEntry.run(
      row.seq,
      row.at,
      row.actor,
      row.journey_id,
      row.kind,
      row.target_seq,
      row.commands,
      row.inverse,
      row.source,
    );

    staging.state = this.#writeChangedRows(staging.state, applied.state);
    const write = { entry, events: applied.events };
    staging.writes.push(write);
    return { ok: true, value: write };
  }

  /** The pending suggestion with this id, or why there is none to decide on (contract 4.2). */
  #pendingSuggestion(id: Id): StoreResult<Suggestion> {
    const suggestion = this.getSuggestion(id);
    if (suggestion === undefined) {
      return failure(
        'NOT_FOUND',
        `There is no suggestion with the id ${id}. Check the id and try again.`,
      );
    }
    if (suggestion.status !== 'pending') {
      return failure('NOT_PENDING', ALREADY_DECIDED[suggestion.status]);
    }
    return { ok: true, value: suggestion };
  }

  /**
   * Inside the open transaction, inserts a new suggestion or updates an existing one's status,
   * with the next rev: one counter for the whole table. Returns it read back through the schema,
   * exactly as `getSuggestion` will.
   */
  #writeSuggestion(suggestion: Suggestion, write: 'insert' | 'update'): Suggestion {
    const row = {
      id: suggestion.id,
      journey_id: suggestion.journeyId,
      status: suggestion.status,
      created_at: suggestion.createdAt,
      rev: this.suggestionsRev() + 1,
      data: JSON.stringify(suggestion),
    };
    const written = suggestionFromRow(row).suggestion;
    if (write === 'insert') {
      this.#sql.insertSuggestion.run(
        row.id,
        row.journey_id,
        row.status,
        row.created_at,
        row.rev,
        row.data,
      );
    } else {
      this.#sql.updateSuggestion.run(row.status, row.rev, row.data, row.id);
    }
    return written;
  }

  /**
   * Writes the services and journeys rows that differ (by reference) between `before` and
   * `after`, and returns the new cached state built from what was written.
   */
  #writeChangedRows(before: WorkspaceState, after: WorkspaceState): WorkspaceState {
    const services: Record<Id, Service> = {};
    for (const [id, service] of Object.entries(after.services)) {
      if (service === before.services[id]) {
        services[id] = service;
      } else {
        const data = JSON.stringify(service);
        services[id] = serviceFromRow({ id, data });
        this.#sql.upsertService.run(id, data);
      }
    }
    for (const id of Object.keys(before.services)) {
      if (!Object.hasOwn(after.services, id)) {
        this.#sql.deleteService.run(id);
      }
    }

    const journeys: Record<Id, JourneyState> = {};
    for (const [id, journey] of Object.entries(after.journeys)) {
      if (journey === before.journeys[id]) {
        journeys[id] = journey;
      } else {
        const draft = JSON.stringify(journey.draft);
        const records = JSON.stringify(journey.records);
        journeys[id] = journeyFromRow({ id, draft, records });
        this.#sql.upsertJourney.run(id, draft, records);
      }
    }
    for (const id of Object.keys(before.journeys)) {
      if (!Object.hasOwn(after.journeys, id)) {
        this.#sql.deleteJourney.run(id);
      }
    }

    // Versions are insert only (B47): a new one is written; one that changed or went is a bug
    // in the model, and throwing rolls the whole transaction back.
    const versions: Record<Id, Version> = {};
    for (const [id, version] of Object.entries(after.versions)) {
      const existing = own(before.versions, id);
      if (version === existing) {
        versions[id] = version;
      } else if (existing !== undefined) {
        throw new Error(`The version ${id} would change, but a released version never changes.`);
      } else {
        const data = JSON.stringify(version);
        versions[id] = versionFromRow({
          id,
          journey_id: version.journeyId,
          number: version.number,
          data,
        });
        this.#sql.insertVersion.run(id, version.journeyId, version.number, data);
      }
    }
    for (const id of Object.keys(before.versions)) {
      if (!Object.hasOwn(after.versions, id)) {
        throw new Error(`The version ${id} would be removed, but a released version stays.`);
      }
    }
    return deepFreeze({ services, journeys, versions });
  }

  // --- Branch internals ------------------------------------------------------------------------

  /** The branch with this id, or `NOT_FOUND`. */
  #findBranch(id: Id): StoreResult<Branch> {
    const branch = this.getBranch(id);
    if (branch === undefined) {
      return failure(
        'NOT_FOUND',
        `There is no branch with the id ${id}. Check the id and try again.`,
      );
    }
    return { ok: true, value: branch };
  }

  /** The branch with this id, if `actor` is its author (`WRONG_STATUS` otherwise). */
  #authorsBranch(id: Id, actor: Actor): StoreResult<Branch> {
    const who = parseActor(actor);
    if (!who.ok) {
      return who;
    }
    const found = this.#findBranch(id);
    if (!found.ok) {
      return found;
    }
    if (!sameActor(found.value.author, who.value)) {
      return failure('WRONG_STATUS', ONLY_THE_AUTHOR);
    }
    return found;
  }

  /** The author's own branch, if it can still change: pending, draft or private. */
  #openBranch(id: Id, actor: Actor): StoreResult<Branch> {
    const found = this.#authorsBranch(id, actor);
    if (found.ok && !OPEN_STATUSES.has(found.value.status)) {
      return failure('WRONG_STATUS', SHARED_BRANCH);
    }
    return found;
  }

  /**
   * Inserts a branch the caller has built, after checking it with `BranchSchema` and that no
   * branch, kept or discarded, has used its id.
   */
  #insertNewBranch(branch: Branch): StoreResult<Branch> {
    const parsed = BranchSchema.safeParse(branch);
    if (!parsed.success) {
      return failure(
        'INVALID_COMMAND',
        `The branch isn't valid. ${formatIssues(parsed.error.issues, '(branch)')}`,
      );
    }
    const { id } = parsed.data;
    if (this.#sql.readBranch.get(id) !== undefined) {
      return failure(
        'DUPLICATE_ID',
        `The id ${id} is already used by another branch. Give the branch a new id.`,
      );
    }
    if (this.#sql.readDiscard.get(id) !== undefined) {
      return failure(
        'DUPLICATE_ID',
        `The id ${id} was used by a branch that was discarded. Give the branch a new id.`,
      );
    }
    return { ok: true, value: this.#writeBranch(parsed.data, 'insert') };
  }

  /**
   * Inside the open transaction, inserts a new branch or updates an existing one, with the next
   * rev: one counter for every branch write. Returns it read back through the schema, exactly as
   * `getBranch` will.
   */
  #writeBranch(branch: Branch, write: 'insert' | 'update'): Branch {
    const row = {
      id: branch.id,
      journey_id: branch.journeyId,
      status: branch.status,
      created_at: branch.createdAt,
      rev: this.branchesRev() + 1,
      data: JSON.stringify(branch),
    };
    const written = branchFromRow(row).branch;
    if (write === 'insert') {
      this.#sql.insertBranch.run(
        row.id,
        row.journey_id,
        row.status,
        row.created_at,
        row.rev,
        row.data,
      );
    } else {
      this.#sql.updateBranch.run(row.status, row.rev, row.data, row.id);
    }
    return written;
  }
}

// --- Validating input --------------------------------------------------------------------------

/** Checks every command against the command schema, and that there is at least one. */
function parseCommands(commands: readonly unknown[]): StoreResult<AnyCommand[]> {
  if (!Array.isArray(commands) || commands.length === 0) {
    return failure('INVALID_COMMAND', 'There are no commands to apply. Send at least one.');
  }
  const parsed: AnyCommand[] = [];
  for (const [index, command] of commands.entries()) {
    const result = AnyCommandSchema.safeParse(command);
    if (!result.success) {
      const type = claimedType(command);
      const name = type === undefined ? '' : ` ("${type}")`;
      return failure(
        'INVALID_COMMAND',
        `Command ${index + 1} of ${commands.length}${name} isn't valid. ` +
          formatIssues(result.error.issues, '(command)'),
        index,
      );
    }
    parsed.push(result.data);
  }
  return { ok: true, value: parsed };
}

// --- Accepting a suggestion --------------------------------------------------------------------

/**
 * Checks the lines to accept (contract 4.2, step 2): integers, each a line of the suggestion,
 * no repeats, at least one, in any order. Returns one tick per line.
 */
function parseLines(lines: unknown, count: number): StoreResult<boolean[]> {
  if (!Array.isArray(lines) || lines.length === 0) {
    return failure(
      'INVALID_COMMAND',
      'Choose at least one line to accept. To turn the whole suggestion down, reject it instead.',
    );
  }
  let range = `this suggestion's lines are 0 to ${count - 1}`;
  if (count === 0) {
    range = 'this suggestion has no lines';
  } else if (count === 1) {
    range = "this suggestion's only line is 0";
  }
  const ticked = Array.from({ length: count }, () => false);
  for (const [position, line] of (lines as unknown[]).entries()) {
    if (typeof line !== 'number' || !Number.isInteger(line) || line < 0 || line >= count) {
      return failure(
        'INVALID_COMMAND',
        `lines[${position}] is ${shown(line)}, but ${range}. Send each line's 0-based position.`,
      );
    }
    if (ticked[line] === true) {
      return failure(
        'INVALID_COMMAND',
        `lines[${position}] repeats the line ${line}. List each line once.`,
      );
    }
    ticked[line] = true;
  }
  return { ok: true, value: ticked };
}

/**
 * Where accepting starts from (contract 4.2, step 3): the journey's current draft, or for a new
 * journey an empty one, which its `createJourney` makes. A branch is M3's.
 */
function acceptBase(state: WorkspaceState, suggestion: Suggestion): StoreResult<AcceptBase> {
  const { journeyId, target } = suggestion;
  switch (target.kind) {
    case 'draft': {
      const journey = state.journeys[journeyId];
      if (journey === undefined) {
        return failure(
          'NOT_FOUND',
          `There is no journey with the id ${journeyId} any more, so this suggestion can't be ` +
            'accepted. Reject it instead.',
        );
      }
      return { ok: true, value: { draft: journey.draft } };
    }
    case 'newJourney': {
      const { serviceId, name } = target;
      if (state.services[serviceId] === undefined) {
        return failure(
          'NOT_FOUND',
          `There is no service with the id ${serviceId} any more, so the new journey "${name}" ` +
            "can't be created. Reject this suggestion instead.",
        );
      }
      const existing = state.journeys[journeyId];
      if (existing !== undefined) {
        return failure(
          'DUPLICATE_ID',
          `The id ${journeyId} is already used by the journey "${existing.draft.journey.name}", ` +
            `so the new journey "${name}" can't be created. Reject this suggestion instead.`,
        );
      }
      const draft = emptySnapshot({
        id: journeyId,
        serviceId,
        name,
        stageIds: [],
        laneIds: [],
        gapThreshold: NEW_JOURNEY_GAP_THRESHOLD,
      });
      const createJourney: AnyCommand = {
        type: 'createJourney',
        journey: { id: journeyId, serviceId, name },
      };
      return { ok: true, value: { draft, createJourney } };
    }
    case 'branch':
      return failure(
        'INVALID_COMMAND',
        "This suggestion is for a branch, and suggestions for branches can't be accepted yet. " +
          'Reject it instead.',
      );
  }
}

/** A ticked line that can't apply: its error's code, the contract's message, and its position. */
function lineFailure(suggestion: Suggestion, index: number, error: CommandError): Failure {
  const summary = suggestion.summary[index] ?? suggestion.commands[index]?.type ?? '';
  return failure(
    error.code,
    `Line ${index + 1} ('${summary}') can't be applied now: ${error.message} ` +
      'Untick it, or tick the lines it needs.',
    index,
  );
}

// --- Branches ----------------------------------------------------------------------------------

/** An account as a branch holds it: the text, and the stage only when there is one. */
function accountFor(text: string, stageId: Id | undefined): Branch['account'] {
  return stageId === undefined ? { text } : { text, stageId };
}

/** The account's stage, when it names one, must be a stage of the version it's about. */
function stageInVersion(
  journey: JourneyState,
  version: Version,
  stageId: Id | undefined,
): StoreResult<null> {
  if (stageId !== undefined && !Object.hasOwn(version.snapshot.stages, stageId)) {
    return failure(
      'NOT_FOUND',
      `There is no stage with the id ${stageId} in version ${version.number} of ` +
        `"${journey.draft.journey.name}". Choose a stage of the official version.`,
    );
  }
  return { ok: true, value: null };
}

/**
 * Where a new branch starts (BRANCH-CONTRACT 3.2): the journey's official version, after the
 * checks `saveAccount` makes. The role and the text come from a request, so they're checked as
 * unknown; the schema checks the whole branch again when it's written.
 */
function accountBase(
  state: WorkspaceState,
  journeyId: Id,
  authorRole: unknown,
  account: { text: unknown; stageId?: Id },
): StoreResult<Version> {
  const journey = own(state.journeys, journeyId);
  if (journey === undefined) {
    return journeyNotFound(journeyId);
  }
  const version = officialVersion(state, journeyId);
  if (version === undefined) {
    return failure(
      'NO_VERSION',
      `"${journey.draft.journey.name}" has no official version yet. Release version 1 first.`,
    );
  }
  const stage = stageInVersion(journey, version, account.stageId);
  if (!stage.ok) {
    return stage;
  }
  if (typeof authorRole === 'string' && authorRole.trim() === '') {
    return failure(
      'INVALID_COMMAND',
      'The role is blank. Say whose account this is by their role, for example "Community nurse".',
    );
  }
  const { text } = account;
  if (typeof text === 'string' && text.trim() === '') {
    return failure(
      'INVALID_COMMAND',
      'The account is blank. Write how the work really goes, then send it again.',
    );
  }
  if (typeof text === 'string' && text.length > MAX_ACCOUNT_LENGTH) {
    return failure(
      'INVALID_COMMAND',
      `The account has ${withCommas(text.length)} characters, and the most is ` +
        `${withCommas(MAX_ACCOUNT_LENGTH)}. Shorten it, then send it again.`,
    );
  }
  return { ok: true, value: version };
}

/** The version a branch is based on, or `NO_VERSION` when it doesn't exist (BRANCH-CONTRACT 2.4). */
function baseVersion(
  state: WorkspaceState,
  branch: Pick<Branch, 'journeyId' | 'baseVersionId'>,
): StoreResult<Version> {
  const version = own(state.versions, branch.baseVersionId);
  if (version?.journeyId !== branch.journeyId) {
    return failure(
      'NO_VERSION',
      `The branch is based on the version ${branch.baseVersionId}, which isn't a version of ` +
        `the journey ${branch.journeyId}.`,
    );
  }
  return { ok: true, value: version };
}

/**
 * A branch's current state: its version's snapshot with its commands applied. The store only
 * keeps branches whose commands apply, so a failure here means the row is corrupt.
 */
function branchState(state: WorkspaceState, branch: Branch): StoreResult<JourneySnapshot> {
  const version = baseVersion(state, branch);
  if (!version.ok) {
    return version;
  }
  const applied = applyAll(version.value.snapshot, branch.commands, branch.author);
  if (!applied.ok) {
    throw new Error(
      `The branches row ${branch.id} is corrupt: its command ${applied.index + 1} doesn't ` +
        `apply to its version. ${applied.error.message}`,
    );
  }
  return { ok: true, value: applied.snapshot };
}

/** Draft commands that don't resolve: nothing is recorded, and every issue comes back. */
function invalidBranch(issues: SuggestionIssue[]): Failure {
  const message =
    issues.length === 1
      ? 'The branch has 1 problem, so nothing was recorded. Fix it and send it again.'
      : `The branch has ${issues.length} problems, so nothing was recorded. ` +
        'Fix them and send it again.';
  return { ok: false, error: { code: 'INVALID_BRANCH', message }, issues };
}

/** Why a branch can't be saved privately or shared from the status it's in. */
function statusRefusal(from: Branch['status'], to: 'private' | 'shared'): string {
  if (from === 'pending') {
    return (
      'This branch is still an account waiting for Claude to structure it, so there is ' +
      `nothing to ${to === 'private' ? 'save' : 'share'} yet.`
    );
  }
  if (from === 'private' && to === 'private') {
    return 'This branch is already saved privately.';
  }
  if (from === 'shared' && to === 'shared') {
    return 'This branch is already shared.';
  }
  return SHARED_BRANCH;
}
