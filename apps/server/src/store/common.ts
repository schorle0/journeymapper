import type { SQLOutputValue } from 'node:sqlite';

import { ActorSchema, IsoDateTimeSchema } from '@journeymapper/model';
import type {
  Actor,
  CommandError,
  DomainEvent,
  Id,
  LogEntry,
  SuggestionIssue,
} from '@journeymapper/model';

// What the store's modules share: the result of a store call, reading rows through their
// schemas, and checking who is writing and when. The store itself (store.ts) and the decision
// flow (flow.ts) both use these, so neither has to import the other at run time.

/**
 * A store call's result. A failure carries `index`, the 0-based position of the command that
 * failed, when the store knows it: from command validation and from `applyToWorkspace` (B30).
 * For accepting a suggestion, it's the position of the line that can't be applied. Recording a
 * branch whose draft commands don't resolve fails with `INVALID_BRANCH`, and filing a proposal
 * whose draft commands don't resolve with `INVALID_PROPOSAL`, each with every `issues` the model
 * found (BRANCH-CONTRACT 3.2, DECISION-CONTRACT 3.2).
 */
export type StoreResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: CommandError; index?: number; issues?: SuggestionIssue[] };

export type Failure = Extract<StoreResult<never>, { ok: false }>;

export interface WriteResult {
  entry: LogEntry;
  events: DomainEvent[];
}

export type Row = Record<string, SQLOutputValue>;

/** A failed result, with the failing command's index when there is one. */
export function failure(code: CommandError['code'], message: string, index?: number): Failure {
  const error = { code, message };
  return index === undefined ? { ok: false, error } : { ok: false, error, index };
}

/** An entry of a record, if the record holds it as its own: never one from Object's prototype. */
export function own<T>(record: Readonly<Record<Id, T>>, id: Id): T | undefined {
  return Object.hasOwn(record, id) ? record[id] : undefined;
}

/** A whole number with thousands separated by commas: `20000` becomes `20,000`. */
export function withCommas(count: number): string {
  return String(count).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Lists each Zod issue as `path: message`, separated by semicolons, like the model does. */
export function formatIssues(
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

/** A value from a request, for naming it in a message: numbers as they are, the rest as JSON. */
export function shown(value: unknown): string {
  if (typeof value === 'number' || typeof value === 'bigint' || value === undefined) {
    return String(value);
  }
  return JSON.stringify(value);
}

export function journeyNotFound(journeyId: Id): Failure {
  return failure(
    'NOT_FOUND',
    `There is no journey with the id ${journeyId}. Check the id and try again.`,
  );
}

// --- Reading rows ------------------------------------------------------------------------------

export function text(row: Row, column: string, where: string): string {
  const value = row[column];
  if (typeof value !== 'string') {
    throw new Error(`${where} is corrupt: the column ${column} doesn't hold text.`);
  }
  return value;
}

export function json(row: Row, column: string, where: string): unknown {
  const raw = text(row, column, where);
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new Error(`${where} is corrupt: the column ${column} doesn't hold valid JSON.`);
  }
}

/** Parses a value with a schema, or throws a plain error naming the row and every issue. */
export function parseRow<T>(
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

/** A whole number from 1 in the column `rev`, or a plain error naming the row. */
export function revOf(row: Row, where: string): number {
  const { rev } = row;
  if (typeof rev !== 'number' || !Number.isInteger(rev) || rev < 1) {
    throw new Error(`${where} is corrupt: the column rev doesn't hold a whole number from 1.`);
  }
  return rev;
}

// --- Validating input --------------------------------------------------------------------------

/** Checks who is writing. */
export function parseActor(actor: Actor): StoreResult<Actor> {
  const parsed = ActorSchema.safeParse(actor);
  if (!parsed.success) {
    return failure(
      'INVALID_COMMAND',
      `The actor isn't valid. ${formatIssues(parsed.error.issues, '(actor)')}`,
    );
  }
  return { ok: true, value: parsed.data };
}

/** Checks a time: an ISO 8601 datetime in UTC. */
export function parseTime(at: string): StoreResult<string> {
  const parsed = IsoDateTimeSchema.safeParse(at);
  if (!parsed.success) {
    return failure(
      'INVALID_COMMAND',
      `The time ${JSON.stringify(at)} isn't valid. Send an ISO 8601 datetime in UTC, ` +
        'for example 2026-10-17T12:00:00.000Z.',
    );
  }
  return { ok: true, value: parsed.data };
}

/** Checks who is writing and when. */
export function parseStamp(actor: Actor, at: string): StoreResult<{ actor: Actor; at: string }> {
  const parsedActor = parseActor(actor);
  if (!parsedActor.ok) {
    return parsedActor;
  }
  const parsedAt = parseTime(at);
  if (!parsedAt.ok) {
    return parsedAt;
  }
  return { ok: true, value: { actor: parsedActor.value, at: parsedAt.value } };
}
