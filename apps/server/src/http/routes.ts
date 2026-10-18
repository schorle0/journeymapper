import type { IncomingMessage, ServerResponse } from 'node:http';

import { LOCAL_USER } from '@journeymapper/model';
import type { AnyCommand, DomainEvent, Id, LogEntry, WorkspaceState } from '@journeymapper/model';

import type { BlueprintStore, StoreResult, WriteResult } from '../store/index.js';
import { hasBody, readBodyText, readJsonBody, requireJsonContentType } from './body.js';
import { HttpError, sendJson } from './respond.js';
import type { LiveUpdates } from './sse.js';

// The JSON API (contract 3.4). The server writes as the local user and stamps the time with
// its own clock: requests carry no actor (B21). After every successful write it announces the
// new log entry to the live streams before it answers (3.5).

export interface StateResponse {
  /** The last log seq, 0 when the log is empty. */
  seq: number;
  state: WorkspaceState;
}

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

export interface HistoryResponse {
  entries: LogEntry[];
}

/** How many history entries a request gets without `limit`, and the most it can ask for. */
export const DEFAULT_HISTORY_LIMIT = 50;
export const MAX_HISTORY_LIMIT = 200;

/** What the API handlers work with. */
export interface ApiContext {
  store: BlueprintStore;
  live: LiveUpdates;
  now: () => string;
}

interface ApiRequest {
  context: ApiContext;
  req: IncomingMessage;
  res: ServerResponse;
  /** The path parameters, decoded: only `journeyId` so far. */
  params: Readonly<Record<string, string>>;
  query: URLSearchParams;
}

type Handler = (request: ApiRequest) => void | Promise<void>;

interface Route {
  /** The path's segments after `/api/`; a segment starting with `:` names a parameter. */
  segments: readonly string[];
  get?: Handler;
  post?: Handler;
}

// --- Handlers ----------------------------------------------------------------------------------

function undoStateOf(store: BlueprintStore, journeyId: Id): UndoState {
  return {
    canUndo: store.canUndo(journeyId, LOCAL_USER),
    canRedo: store.canRedo(journeyId, LOCAL_USER),
  };
}

/** The path parameter `name`; the router only calls a handler when it matched. */
function param(request: ApiRequest, name: string): string {
  const value = request.params[name];
  if (value === undefined) {
    throw new Error(`The route has no parameter "${name}".`);
  }
  return value;
}

/**
 * Answers a store write: `422` with the model's code, message and index when it was rejected;
 * otherwise announces the new entry to the live streams, then sends the `WriteResponse`.
 */
function answerWrite(request: ApiRequest, result: StoreResult<WriteResult>): void {
  if (!result.ok) {
    throw new HttpError(422, result.error.code, result.error.message, { index: result.index });
  }
  const { store, live } = request.context;
  live.sync();
  const { entry, events } = result.value;
  const body: WriteResponse = {
    seq: entry.seq,
    journeyId: entry.journeyId,
    kind: entry.kind,
    events,
    undo: entry.journeyId === null ? null : undoStateOf(store, entry.journeyId),
  };
  sendJson(request.res, 200, body);
}

/** Checks the body of `POST /api/commands` is `{ journeyId, commands }`, or throws `400`. */
function parseCommandsBody(body: unknown): { journeyId: Id | null; commands: AnyCommand[] } {
  const shape =
    'Send { "journeyId": <a journey id, or null for workspace commands>, "commands": [...] }.';
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new HttpError(400, 'BAD_REQUEST', `The request body isn't an object. ${shape}`);
  }
  const unknown = Object.keys(body).filter((key) => key !== 'journeyId' && key !== 'commands');
  if (unknown.length > 0) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      `The request body has keys the server doesn't use: ${unknown.join(', ')}. ${shape}`,
    );
  }
  if (!('journeyId' in body) || (typeof body.journeyId !== 'string' && body.journeyId !== null)) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      `The request body needs a journeyId that is a journey id or null. ${shape}`,
    );
  }
  if (!('commands' in body) || !Array.isArray(body.commands)) {
    throw new HttpError(400, 'BAD_REQUEST', `The request body needs commands as a list. ${shape}`);
  }
  // The store validates each command and names the one that fails.
  return { journeyId: body.journeyId, commands: body.commands as AnyCommand[] };
}

/** Undo and redo take no body; one that is sent must still be JSON and at most 1 MiB. */
async function discardBody(req: IncomingMessage): Promise<void> {
  if (hasBody(req)) {
    requireJsonContentType(req);
    await readBodyText(req);
  }
}

/** Whether `value` holds `needle` as a string value anywhere inside it. Keys don't count. */
function holdsString(value: unknown, needle: string): boolean {
  if (typeof value === 'string') {
    return value === needle;
  }
  if (Array.isArray(value)) {
    return value.some((item) => holdsString(item, needle));
  }
  if (typeof value === 'object' && value !== null) {
    return Object.values(value).some((item) => holdsString(item, needle));
  }
  return false;
}

/** Reads `limit`: a whole number from 1, capped at 200; 50 when it's missing. */
function historyLimit(query: URLSearchParams): number {
  const raw = query.get('limit');
  if (raw === null || raw === '') {
    return DEFAULT_HISTORY_LIMIT;
  }
  const limit = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      `limit must be a whole number from 1, not ${JSON.stringify(raw)}. ` +
        `Values above ${MAX_HISTORY_LIMIT} count as ${MAX_HISTORY_LIMIT}.`,
    );
  }
  return Math.min(limit, MAX_HISTORY_LIMIT);
}

const health: Handler = ({ context, res }) => {
  sendJson(res, 200, { ok: true, seq: context.live.sync() });
};

const state: Handler = ({ context, res }) => {
  // The seq first: if another process writes in between, the state is newer than the seq and
  // the client only refetches once more, rather than missing the change.
  const seq = context.live.sync();
  const body: StateResponse = { seq, state: context.store.state() };
  sendJson(res, 200, body);
};

const commands: Handler = async (request) => {
  const { journeyId, commands: list } = parseCommandsBody(await readJsonBody(request.req));
  const { store, now } = request.context;
  answerWrite(request, store.execute(journeyId, list, LOCAL_USER, now()));
};

const undo: Handler = async (request) => {
  await discardBody(request.req);
  const { store, now } = request.context;
  answerWrite(request, store.undo(param(request, 'journeyId'), LOCAL_USER, now()));
};

const redo: Handler = async (request) => {
  await discardBody(request.req);
  const { store, now } = request.context;
  answerWrite(request, store.redo(param(request, 'journeyId'), LOCAL_USER, now()));
};

const undoState: Handler = (request) => {
  sendJson(request.res, 200, undoStateOf(request.context.store, param(request, 'journeyId')));
};

const history: Handler = (request) => {
  const journeyId = param(request, 'journeyId');
  const elementId = request.query.get('elementId') ?? '';
  const limit = historyLimit(request.query);
  const entries = request.context.store
    .readLog()
    .filter(
      (entry) =>
        entry.journeyId === journeyId &&
        (elementId === '' ||
          holdsString(entry.commands, elementId) ||
          holdsString(entry.inverse, elementId)),
    )
    .reverse()
    .slice(0, limit);
  const body: HistoryResponse = { entries };
  sendJson(request.res, 200, body);
};

const events: Handler = ({ context, req, res }) => {
  context.live.connect(req, res);
};

const ROUTES: readonly Route[] = [
  { segments: ['health'], get: health },
  { segments: ['state'], get: state },
  { segments: ['commands'], post: commands },
  { segments: ['journeys', ':journeyId', 'undo'], post: undo },
  { segments: ['journeys', ':journeyId', 'redo'], post: redo },
  { segments: ['journeys', ':journeyId', 'undo-state'], get: undoState },
  { segments: ['journeys', ':journeyId', 'history'], get: history },
  { segments: ['events'], get: events },
];

// --- Routing -----------------------------------------------------------------------------------

/** The route whose segments match, with its parameters, or undefined. */
function matchRoute(
  segments: readonly string[],
): { route: Route; params: Record<string, string> } | undefined {
  for (const route of ROUTES) {
    if (route.segments.length !== segments.length) {
      continue;
    }
    const params: Record<string, string> = {};
    const matches = route.segments.every((pattern, index) => {
      const segment = segments[index] ?? '';
      if (pattern.startsWith(':')) {
        params[pattern.slice(1)] = segment;
        return segment !== '';
      }
      return pattern === segment;
    });
    if (matches) {
      return { route, params };
    }
  }
  return undefined;
}

/** The methods a route answers, for the `Allow` header and messages. */
function allowedMethods(route: Route): string[] {
  return [
    ...(route.get === undefined ? [] : ['GET', 'HEAD']),
    ...(route.post === undefined ? [] : ['POST']),
  ];
}

/**
 * Answers a request under `/api/`. `rawPath` is the path as sent. Throws `HttpError` for
 * anything it turns down; the server sends it as a JSON error.
 */
export async function handleApi(
  context: ApiContext,
  req: IncomingMessage,
  res: ServerResponse,
  rawPath: string,
  query: URLSearchParams,
): Promise<void> {
  const method = req.method ?? 'GET';
  let segments: string[];
  try {
    segments = rawPath
      .split('/')
      .slice(2)
      .map((segment) => decodeURIComponent(segment));
  } catch {
    throw new HttpError(400, 'BAD_REQUEST', `The address ${rawPath} has a broken %-escape.`);
  }
  const match = matchRoute(segments);
  if (match === undefined) {
    throw new HttpError(404, 'NO_ROUTE', `There is no API route at ${rawPath}.`);
  }
  const { route, params } = match;
  let handler: Handler | undefined;
  if (method === 'GET' || method === 'HEAD') {
    handler = route.get;
  } else if (method === 'POST') {
    handler = route.post;
  }
  if (handler === undefined) {
    const allowed = allowedMethods(route);
    throw new HttpError(
      405,
      'METHOD_NOT_ALLOWED',
      `${rawPath} doesn't take ${method} requests. Use ${allowed.join(' or ')}.`,
      { headers: { Allow: allowed.join(', ') } },
    );
  }
  await handler({ context, req, res, params, query });
}
