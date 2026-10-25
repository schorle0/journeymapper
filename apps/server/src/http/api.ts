import type { IncomingMessage, ServerResponse } from 'node:http';

import { branchSnapshot, LOCAL_USER } from '@journeymapper/model';
import type {
  Branch,
  DomainEvent,
  GapInput,
  Id,
  LogEntry,
  Version,
  WorkspaceState,
} from '@journeymapper/model';

import type { BlueprintStore, StoreResult, WriteResult } from '../store/index.js';
import { hasBody, readJsonBody } from './body.js';
import { HttpError, sendJson } from './respond.js';
import { isAppOrigin } from './security.js';
import type { LiveUpdates } from './sse.js';

// What every API handler shares (contract 3.4, MCP contract 5, BRANCH-CONTRACT 4): the context
// they work with, the request they get, the answer to a write, and the small checks on a request
// body. `routes.ts` holds the route table and the M1 handlers, `suggestions.ts` the suggestion
// handlers, `versions.ts`, `branches.ts` and `gaps.ts` the M3 ones, `proposals.ts`,
// `investigations.ts`, `journey-flow.ts` and `flow.ts` the M4 decision flow, `pictures.ts` the M8
// stored images and drawings; all build on this file, so none imports another.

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

/** `requireApp` for the routes that edit and decide proposals and open and move investigations. */
export function requireDecisionApp(request: ApiRequest): void {
  requireApp(
    request,
    'Decisions are made in the app. ' +
      `Open http://127.0.0.1:${request.context.port}/ and use the Decisions panel.`,
  );
}

// --- Store rejections --------------------------------------------------------------------------

/** The codes of the decision flow that answer `409`: the thing is in the wrong state (4.1). */
const CONFLICT_CODES: ReadonlySet<string> = new Set([
  'NOT_OPEN',
  'WRONG_STATUS',
  'NO_VERSION',
  'CONFLICTS',
  'NOTHING_TO_RELEASE',
]);

/** A store rejection of the decision flow: `409` for the codes above, else `422`, with issues. */
export function flowRejection(result: Extract<StoreResult<unknown>, { ok: false }>): HttpError {
  const { code, message } = result.error;
  const status = CONFLICT_CODES.has(code) ? 409 : 422;
  return new HttpError(status, code, message, { index: result.index, issues: result.issues });
}

/** The value of a successful store call of the decision flow, or the rejection as an `HttpError`. */
export function unwrapFlow<T>(result: StoreResult<T>): T {
  if (!result.ok) {
    throw flowRejection(result);
  }
  return result.value;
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

/** Throws `400` unless `body[key]` is text. */
export function requireText(body: Body, key: string, what: string, shape: string): string {
  const value = body[key];
  if (typeof value !== 'string') {
    throw new HttpError(400, 'BAD_REQUEST', `${what} needs ${key} as text. ${shape}`);
  }
  return value;
}

/** Throws `400` unless `body[key]` is missing or text. */
export function optionalText(
  body: Body,
  key: string,
  what: string,
  shape: string,
): string | undefined {
  const value = body[key];
  if (value !== undefined && typeof value !== 'string') {
    throw new HttpError(400, 'BAD_REQUEST', `${what} needs ${key} as text, or left out. ${shape}`);
  }
  return value;
}

/** Throws `400` unless `body[key]` is a list. */
export function requireList(body: Body, key: string, what: string, shape: string): unknown[] {
  const value = body[key];
  if (!Array.isArray(value)) {
    throw new HttpError(400, 'BAD_REQUEST', `${what} needs ${key} as a list. ${shape}`);
  }
  return value as unknown[];
}

/** Checks the client is 1 to 64 characters of text, or throws `400`. */
export function requireClientName(body: Body, shape: string): string {
  const { client } = body;
  if (typeof client !== 'string' || client.length < 1 || client.length > MAX_CLIENT_LENGTH) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      `The request body needs a client of 1 to ${MAX_CLIENT_LENGTH} characters, such as ` +
        `"claude-code". ${shape}`,
    );
  }
  return client;
}

// --- Reading the server's own state ------------------------------------------------------------

/** This server as the client addressed it, for links in answers. The host check has limited it. */
export function serverUrl(request: ApiRequest): string {
  const host = request.req.headers.host ?? `127.0.0.1:${request.context.port}`;
  return `http://${host.toLowerCase()}`;
}

/**
 * The branches that make a journey's gaps now, each with the snapshot it starts from and the one
 * it ends in: the shared and proposed branches on the journey's official version (BRANCH-CONTRACT
 * 2.6, DECISION-CONTRACT 2.6, B61). The gaps route and the checks on what evidence may attach to
 * both start here, so they can't disagree about which branches count. Every shared and proposed
 * branch is visible to the local user, so no visibility rule applies.
 */
export function gapBranches(
  store: BlueprintStore,
  state: WorkspaceState,
  journeyId: Id,
  official: Version,
): { branches: Branch[]; inputs: GapInput[] } {
  const branches = store
    .listBranches({ journeyId })
    .filter(
      (branch) =>
        (branch.status === 'shared' || branch.status === 'proposed') &&
        branch.baseVersionId === official.id,
    );
  const inputs = branches.flatMap((branch): GapInput[] => {
    const built = branchSnapshot(state, branch);
    // The store only keeps branches whose commands apply to their version, so none is left out.
    return built.ok ? [{ branch, base: built.base, after: built.snapshot }] : [];
  });
  return { branches, inputs };
}
