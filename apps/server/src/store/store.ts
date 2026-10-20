import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { SQLOutputValue, StatementSync } from 'node:sqlite';

import {
  ActorSchema,
  AnyCommandSchema,
  applyToWorkspace,
  emptySnapshot,
  emptyWorkspace,
  IsoDateTimeSchema,
  JourneyRecordsSchema,
  JourneySnapshotSchema,
  LogEntrySchema,
  previewSuggestion,
  replayLog,
  ServiceSchema,
  SuggestionSchema,
  undoTargets,
} from '@journeymapper/model';
import type {
  Actor,
  AnyCommand,
  CommandError,
  DomainEvent,
  Id,
  JourneySnapshot,
  JourneyState,
  LogEntry,
  Service,
  Suggestion,
  WorkspaceState,
} from '@journeymapper/model';

import { migrate } from './schema.js';

// The local store (contract section 10): one SQLite file holding the append-only command log
// and the current state. Every write is one transaction through the model's pure functions.
// The state tables are loaded on open and mirrored in memory after each committed write;
// replaying the log from nothing always gives the same state.
//
// From M2 (MCP contract section 4) it also keeps suggestions, in their own table outside the
// log (B35). Filing one writes only that table. Accepting applies the ticked lines as one `do`
// entry from the person, after a `createJourney` entry for a new journey, both recorded with
// the suggestion as their source (D25).

/**
 * A store call's result. A failure carries `index`, the 0-based position of the command that
 * failed, when the store knows it: from command validation and from `applyToWorkspace` (B30).
 * For accepting a suggestion, it's the position of the line that can't be applied.
 */
export type StoreResult<T> =
  { ok: true; value: T } | { ok: false; error: CommandError; index?: number };

type Failure = Extract<StoreResult<never>, { ok: false }>;

export interface WriteResult {
  entry: LogEntry;
  events: DomainEvent[];
}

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

type Row = Record<string, SQLOutputValue>;

/** A log entry about to be appended, before its `seq` and `inverse` are known. */
interface PendingEntry {
  journeyId: Id | null;
  kind: LogEntry['kind'];
  targetSeq: number | null;
  commands: AnyCommand[];
  actor: Actor;
  at: string;
  /** Only for the entries that apply an accepted suggestion (D25). */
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

/** A failed result, with the failing command's index when there is one. */
function failure(code: CommandError['code'], message: string, index?: number): Failure {
  const error = { code, message };
  return index === undefined ? { ok: false, error } : { ok: false, error, index };
}

/** Lists each Zod issue as `path: message`, separated by semicolons, like the model does. */
function formatIssues(
  issues: readonly { path: readonly PropertyKey[]; message: string }[],
  root: string,
): string {
  return issues
    .map((issue) => {
      const path = issue.path.map((part) => String(part)).join('.');
      return `${path === '' ? root : path}: ${issue.message}`;
    })
    .join('; ');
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

function text(row: Row, column: string, where: string): string {
  const value = row[column];
  if (typeof value !== 'string') {
    throw new Error(`${where} is corrupt: the column ${column} doesn't hold text.`);
  }
  return value;
}

function json(row: Row, column: string, where: string): unknown {
  const raw = text(row, column, where);
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new Error(`${where} is corrupt: the column ${column} doesn't hold valid JSON.`);
  }
}

/** Parses a value with a schema, or throws a plain error naming the row and every issue. */
function parseRow<T>(
  schema: {
    safeParse: (
      value: unknown,
    ) =>
      | { success: true; data: T }
      | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
  },
  value: unknown,
  where: string,
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new Error(`${where} is corrupt: ${formatIssues(parsed.error.issues, '(row)')}.`);
  }
  return parsed.data;
}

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
  const { rev } = row;
  if (typeof rev !== 'number' || !Number.isInteger(rev) || rev < 1) {
    throw new Error(`${where} is corrupt: the column rev doesn't hold a whole number from 1.`);
  }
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

/** Newest first: by `createdAt`, then by id, both descending (contract 4.2). */
function newestFirst(left: Suggestion, right: Suggestion): number {
  const byTime = Date.parse(right.createdAt) - Date.parse(left.createdAt);
  if (byTime !== 0) {
    return byTime;
  }
  return byId(right, left);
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
  };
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
    };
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
      migrate(db);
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

  // --- Reads -----------------------------------------------------------------------------------

  getService(id: Id): Service | undefined {
    return this.state().services[id];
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
   * `#append` on the staging it's given, and may write the suggestions table. Commits and
   * updates the cache with every staged entry when it succeeds; rolls back when it returns an
   * error or throws, so nothing is written.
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
    // M3-07 adds the versions table; until then the cached state holds no versions.
    return deepFreeze({ services, journeys, versions: {} });
  }
}

// --- Validating input --------------------------------------------------------------------------

/** Checks who is writing and when. */
function parseStamp(actor: Actor, at: string): StoreResult<{ actor: Actor; at: string }> {
  const parsedActor = ActorSchema.safeParse(actor);
  if (!parsedActor.success) {
    return failure(
      'INVALID_COMMAND',
      `The actor isn't valid. ${formatIssues(parsedActor.error.issues, '(actor)')}`,
    );
  }
  const parsedAt = IsoDateTimeSchema.safeParse(at);
  if (!parsedAt.success) {
    return failure(
      'INVALID_COMMAND',
      `The time ${JSON.stringify(at)} isn't valid. Send an ISO 8601 datetime in UTC, ` +
        'for example 2026-10-17T12:00:00.000Z.',
    );
  }
  return { ok: true, value: { actor: parsedActor.data, at: parsedAt.data } };
}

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

/** A value from a request, for naming it in a message: numbers as they are, the rest as JSON. */
function shown(value: unknown): string {
  if (typeof value === 'number' || typeof value === 'bigint' || value === undefined) {
    return String(value);
  }
  return JSON.stringify(value);
}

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
