import type { AnyCommand, Id, LogEntry } from '@journeymapper/model';

import type { ApiError, ApiResult, StateResponse, UndoState, WriteResponse } from './types';

// A typed client for the local server's HTTP API (contract 3.4 and 6.4). URLs are relative, so
// every call goes to the app's own origin and nowhere else. No function throws: a failed call
// is an `ApiResult` with an `ApiError`, and a server's error keeps its own message because the
// app shows it to the user as it is (8.7).

/** The words for a call that got no response at all. */
const NETWORK_MESSAGE = "Can't reach the local server. Start it with pnpm dev.";
/** The words for a response that isn't the JSON the app expects. */
const BAD_RESPONSE_MESSAGE = "The local server sent a response the app can't read.";

/** What the client needs from `fetch`; tests pass a fake. */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** The six calls of the API. */
export interface ApiClient {
  fetchState: () => Promise<ApiResult<StateResponse>>;
  postCommands: (journeyId: Id | null, commands: AnyCommand[]) => Promise<ApiResult<WriteResponse>>;
  postUndo: (journeyId: Id) => Promise<ApiResult<WriteResponse>>;
  postRedo: (journeyId: Id) => Promise<ApiResult<WriteResponse>>;
  fetchUndoState: (journeyId: Id) => Promise<ApiResult<UndoState>>;
  fetchHistory: (journeyId: Id, elementId?: Id, limit?: number) => Promise<ApiResult<LogEntry[]>>;
}

// --- Checking a response -----------------------------------------------------------------------
// Only the top level is checked: enough to know the app is talking to the server it expects,
// not a proxy's error page. The state itself is the model's business.

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUndoState(value: unknown): value is UndoState {
  return (
    isRecord(value) && typeof value.canUndo === 'boolean' && typeof value.canRedo === 'boolean'
  );
}

function isStateResponse(body: unknown): body is StateResponse {
  return (
    isRecord(body) &&
    typeof body.seq === 'number' &&
    isRecord(body.state) &&
    isRecord(body.state.services) &&
    isRecord(body.state.journeys)
  );
}

function isWriteResponse(body: unknown): body is WriteResponse {
  return (
    isRecord(body) &&
    typeof body.seq === 'number' &&
    (typeof body.journeyId === 'string' || body.journeyId === null) &&
    (body.kind === 'do' || body.kind === 'undo' || body.kind === 'redo') &&
    Array.isArray(body.events) &&
    (body.undo === null || isUndoState(body.undo))
  );
}

interface HistoryBody {
  entries: LogEntry[];
}

function isHistoryBody(body: unknown): body is HistoryBody {
  return isRecord(body) && Array.isArray(body.entries);
}

/** The server's `{ error: { code, message, index? } }`, as an `ApiError`, or undefined. */
function readServerError(body: unknown, status: number): ApiError | undefined {
  if (!isRecord(body) || !isRecord(body.error)) {
    return undefined;
  }
  const { code, message, index } = body.error;
  if (typeof code !== 'string' || typeof message !== 'string') {
    return undefined;
  }
  return typeof index === 'number' ? { status, code, message, index } : { status, code, message };
}

// --- One call ----------------------------------------------------------------------------------

function failure(status: number, code: string, message: string): { ok: false; error: ApiError } {
  return { ok: false, error: { status, code, message } };
}

function networkFailure(): { ok: false; error: ApiError } {
  return failure(0, 'NETWORK', NETWORK_MESSAGE);
}

function badResponse(status: number): { ok: false; error: ApiError } {
  return failure(status, 'BAD_RESPONSE', BAD_RESPONSE_MESSAGE);
}

/** Sends one request and sorts what comes back into the three kinds of result. */
async function call<T>(
  doFetch: FetchLike,
  path: string,
  init: RequestInit,
  isValid: (body: unknown) => body is T,
): Promise<ApiResult<T>> {
  let response: Response;
  let text: string;
  try {
    response = await doFetch(path, init);
    // A connection that drops mid-body is the same problem as no connection.
    text = await response.text();
  } catch {
    return networkFailure();
  }

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    // The server always answers in JSON, so a 5xx that isn't JSON comes from something in
    // between, such as Vite's proxy while the server is down: the server can't be reached.
    return response.status >= 500
      ? failure(response.status, 'NETWORK', NETWORK_MESSAGE)
      : badResponse(response.status);
  }

  if (response.ok) {
    return isValid(body) ? { ok: true, value: body } : badResponse(response.status);
  }
  const error = readServerError(body, response.status);
  return error === undefined ? badResponse(response.status) : { ok: false, error };
}

function journeyPath(journeyId: Id, rest: string): string {
  return `/api/journeys/${encodeURIComponent(journeyId)}/${rest}`;
}

/**
 * A client that sends its requests with `fetchFn`, which defaults to the browser's `fetch`
 * (looked up on each call, so a replaced global is picked up).
 */
export function createClient(fetchFn?: FetchLike): ApiClient {
  const doFetch: FetchLike = fetchFn ?? ((input, init) => globalThis.fetch(input, init));
  const post = (path: string, body?: unknown): Promise<ApiResult<WriteResponse>> =>
    call(
      doFetch,
      path,
      body === undefined
        ? { method: 'POST' }
        : {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          },
      isWriteResponse,
    );

  return {
    fetchState: () => call(doFetch, '/api/state', { method: 'GET' }, isStateResponse),
    postCommands: (journeyId, commands) => post('/api/commands', { journeyId, commands }),
    postUndo: (journeyId) => post(journeyPath(journeyId, 'undo')),
    postRedo: (journeyId) => post(journeyPath(journeyId, 'redo')),
    fetchUndoState: (journeyId) =>
      call(doFetch, journeyPath(journeyId, 'undo-state'), { method: 'GET' }, isUndoState),
    fetchHistory: async (journeyId, elementId, limit) => {
      const query = new URLSearchParams();
      if (elementId !== undefined) {
        query.set('elementId', elementId);
      }
      if (limit !== undefined) {
        query.set('limit', String(limit));
      }
      const queryText = query.toString();
      const path = journeyPath(journeyId, 'history') + (queryText === '' ? '' : `?${queryText}`);
      const result = await call(doFetch, path, { method: 'GET' }, isHistoryBody);
      return result.ok ? { ok: true, value: result.value.entries } : result;
    },
  };
}

// The app's own client, on the browser's `fetch`.
const defaultClient = createClient();

/** `GET /api/state`: the whole workspace and the last log seq. */
export function fetchState(): Promise<ApiResult<StateResponse>> {
  return defaultClient.fetchState();
}

/** `POST /api/commands`: one log entry of kind `do`; `journeyId` is null for workspace commands. */
export function postCommands(
  journeyId: Id | null,
  commands: AnyCommand[],
): Promise<ApiResult<WriteResponse>> {
  return defaultClient.postCommands(journeyId, commands);
}

/** `POST /api/journeys/:journeyId/undo`: undoes the local user's latest change in the journey. */
export function postUndo(journeyId: Id): Promise<ApiResult<WriteResponse>> {
  return defaultClient.postUndo(journeyId);
}

/** `POST /api/journeys/:journeyId/redo`: redoes the local user's latest undo in the journey. */
export function postRedo(journeyId: Id): Promise<ApiResult<WriteResponse>> {
  return defaultClient.postRedo(journeyId);
}

/** `GET /api/journeys/:journeyId/undo-state`: whether undo and redo have something to act on. */
export function fetchUndoState(journeyId: Id): Promise<ApiResult<UndoState>> {
  return defaultClient.fetchUndoState(journeyId);
}

/**
 * `GET /api/journeys/:journeyId/history`: the journey's log entries, newest first; with
 * `elementId`, only those that mention that id. The server caps `limit` at 200.
 */
export function fetchHistory(
  journeyId: Id,
  elementId?: Id,
  limit?: number,
): Promise<ApiResult<LogEntry[]>> {
  return defaultClient.fetchHistory(journeyId, elementId, limit);
}
