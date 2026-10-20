import type { IncomingMessage, ServerResponse } from 'node:http';

import { LOCAL_USER } from '@journeymapper/model';
import type { DomainEvent, Id, LogEntry } from '@journeymapper/model';

import type { BlueprintStore, StoreResult, WriteResult } from '../store/index.js';
import { hasBody, readJsonBody } from './body.js';
import { HttpError, sendJson } from './respond.js';
import { isAppOrigin } from './security.js';
import type { LiveUpdates } from './sse.js';

// What every API handler shares (contract 3.4, MCP contract 5, BRANCH-CONTRACT 4): the context
// they work with, the request they get, the answer to a write, and the small checks on a request
// body. `routes.ts` holds the route table and the M1 handlers, `suggestions.ts` the suggestion
// handlers, `versions.ts`, `branches.ts` and `gaps.ts` the M3 ones; all build on this file, so
// none imports another.

/** The most characters an assistant's client name may have (MCP contract 5.2). */
export const MAX_CLIENT_LENGTH = 64;

export interface UndoState {
  canUndo: boolean;
  canRedo: boolean;
}

export interface WriteResponse {
  /** The new entry's seq. */
  seq: number;
  journeyId: Id | null;
  kind: LogEntry['kind'];
  events: DomainEvent[];
  /** For the journey after the write; null for workspace writes. */
  undo: UndoState | null;
}

/** What the API handlers work with. */
export interface ApiContext {
  store: BlueprintStore;
  live: LiveUpdates;
  now: () => string;
  /** The port the server listens on, known once it listens. */
  port: number;
  /** More allowed Origins besides the server's own, for the Vite dev server. */
  extraOrigins: readonly string[];
}

export interface ApiRequest {
  context: ApiContext;
  req: IncomingMessage;
  res: ServerResponse;
  /** The path parameters, decoded: `journeyId`, or a suggestion's `id`. */
  params: Readonly<Record<string, string>>;
  query: URLSearchParams;
}

export type Handler = (request: ApiRequest) => void | Promise<void>;

/** Whether the local user has something to undo and redo in the journey. */
export function undoStateOf(store: BlueprintStore, journeyId: Id): UndoState {
  return {
    canUndo: store.canUndo(journeyId, LOCAL_USER),
    canRedo: store.canRedo(journeyId, LOCAL_USER),
  };
}

/** The answer for one log entry written: its seq, journey, kind and events, and the undo state. */
export function writeResponseOf(store: BlueprintStore, write: WriteResult): WriteResponse {
  const { entry, events } = write;
  return {
    seq: entry.seq,
    journeyId: entry.journeyId,
    kind: entry.kind,
    events,
    undo: entry.journeyId === null ? null : undoStateOf(store, entry.journeyId),
  };
}

/** The path parameter `name`; the router only calls a handler when it matched. */
export function param(request: ApiRequest, name: string): string {
  const value = request.params[name];
  if (value === undefined) {
    throw new Error(`The route has no parameter "${name}".`);
  }
  return value;
}

/** An entry of a record, if the record holds it as its own: never one from Object's prototype. */
export function own<T>(record: Readonly<Record<Id, T>>, id: Id): T | undefined {
  return Object.hasOwn(record, id) ? record[id] : undefined;
}

/**
 * Answers a store write: `422` with the model's code, message and index when it was rejected;
 * otherwise announces the new entry to the live streams, then sends the `WriteResponse`.
 */
export function answerWrite(request: ApiRequest, result: StoreResult<WriteResult>): void {
  if (!result.ok) {
    throw new HttpError(422, result.error.code, result.error.message, { index: result.index });
  }
  const { store, live } = request.context;
  live.sync();
  sendJson(request.res, 200, writeResponseOf(store, result.value));
}

// --- Who may ask -----------------------------------------------------------------------------

/**
 * Throws `403 FORBIDDEN` with `message` unless the request comes from the app: it has an
 * `Origin` header, and an allowed one (MCP contract 5.4, B39). A browser always sends `Origin` on
 * a POST; the MCP server's client never does.
 */
export function requireApp(request: ApiRequest, message: string): void {
  const { port, extraOrigins } = request.context;
  if (!isAppOrigin(request.req.headers.origin, port, extraOrigins)) {
    throw new HttpError(403, 'FORBIDDEN', message);
  }
}

/** `requireApp` for the routes that save, change and share branches. */
export function requireBranchApp(request: ApiRequest): void {
  requireApp(
    request,
    'Branches are saved, changed and shared in the app. ' +
      `Open http://127.0.0.1:${request.context.port}/my-step.`,
  );
}

// --- Reading request bodies --------------------------------------------------------------------

export type Body = Record<string, unknown>;

export function isObject(value: unknown): value is Body {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Throws `400` unless `value` is an object whose keys are all in `allowed`. */
export function requireKeys(
  value: unknown,
  allowed: readonly string[],
  what: string,
  shape: string,
): Body {
  if (!isObject(value)) {
    throw new HttpError(400, 'BAD_REQUEST', `${what} isn't an object. ${shape}`);
  }
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      `${what} has keys the server doesn't use: ${unknown.join(', ')}. ${shape}`,
    );
  }
  return value;
}

/** A request that takes no body: one that is sent must be JSON and exactly `{}`. */
export async function readEmptyBody(req: IncomingMessage, what: string): Promise<void> {
  if (!hasBody(req)) {
    return;
  }
  const body = await readJsonBody(req);
  if (!isObject(body) || Object.keys(body).length > 0) {
    throw new HttpError(400, 'BAD_REQUEST', `${what} takes no request body, or an empty one: {}.`);
  }
}
