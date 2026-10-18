import type {
  Id,
  LintIssue,
  Suggestion,
  SuggestionIssue,
  WorkspaceState,
} from '@journeymapper/model';

// The MCP server's one client to the local journeymapper server (MCP-CONTRACT 7.3 and section 6,
// part 1). It knows exactly four requests: GET /api/health, GET /api/state, GET /api/suggestions
// and POST /api/suggestions. It sends JSON and never an `Origin` header, so the server's
// accept and reject routes, which need the app's Origin (5.4), always refuse it. It never throws:
// every failure comes back as an `ApiResult` error in plain words.
//
// This is the only file in `apps/mcp/src` that calls `fetch`; a test checks.

/** How long a request may take before it counts as the server not answering. */
export const REQUEST_TIMEOUT_MS = 10_000;

/** A failed request: the server's own error as it sent it, or `NETWORK` and `BAD_RESPONSE`. */
export interface ApiError {
  /** The HTTP status; 0 when no response arrived. */
  status: number;
  code: string;
  message: string;
  index?: number;
  /** Every problem with a suggestion, from a `422 INVALID_SUGGESTION` (MCP-CONTRACT 5.2). */
  issues?: SuggestionIssue[];
}

export type ApiResult<T> = { ok: true; value: T } | { ok: false; error: ApiError };

/** The body of `POST /api/suggestions` (MCP-CONTRACT 5.2). `sourceText` is optional. */
export interface FileSuggestionRequest {
  /** The assistant's client, 1 to 64 characters, e.g. 'claude-code'. */
  client: string;
  target: { journeyId: Id } | { newJourney: { serviceId: Id; name: string } };
  /** Draft commands (MCP-CONTRACT 3.2), checked by the server's `resolveDraft`. */
  commands: unknown[];
  /** The document or account, at most 200,000 characters. */
  sourceText?: string;
}

/** The `201` answer to `POST /api/suggestions` (MCP-CONTRACT 5.2). */
export interface FileSuggestionResponse {
  suggestion: Suggestion;
  /** Placeholder (with its `$`) → the id it got. */
  ids: Record<string, Id>;
  /** Lint of the draft with every line accepted, now. */
  lintAfter: LintIssue[];
}

/** `GET /api/health`. */
export interface HealthResponse {
  ok: true;
  seq: number;
}

/** `GET /api/state`: the whole workspace and the last log seq. */
export interface StateResponse {
  seq: number;
  state: WorkspaceState;
}

/** `GET /api/suggestions`, newest first, with the store's suggestion rev. */
export interface SuggestionListResponse {
  rev: number;
  suggestions: Suggestion[];
}

/** What `listSuggestions` can filter on. */
export interface SuggestionQuery {
  status?: Suggestion['status'];
  journeyId?: Id;
}

/** The four requests the MCP server can make, and the address it makes them to. */
export interface LocalApi {
  health(): Promise<ApiResult<HealthResponse>>;
  state(): Promise<ApiResult<StateResponse>>;
  listSuggestions(query?: SuggestionQuery): Promise<ApiResult<SuggestionListResponse>>;
  fileSuggestion(body: FileSuggestionRequest): Promise<ApiResult<FileSuggestionResponse>>;
  /** The local server's address, without a trailing slash. */
  readonly baseUrl: string;
}

/** Options for tests; the MCP server always uses the defaults. */
export interface LocalApiOptions {
  /** Default `REQUEST_TIMEOUT_MS`. */
  timeoutMs?: number;
}

/** The message for a server that doesn't answer, naming the address it tried. */
export function networkMessage(baseUrl: string): string {
  return (
    `Can't reach journeymapper at ${baseUrl}. ` +
    'Start it in the journeymapper folder with pnpm dev or pnpm start, then try again.'
  );
}

function badResponse(baseUrl: string, status: number, what: string): ApiError {
  return {
    status,
    code: 'BAD_RESPONSE',
    message:
      `journeymapper at ${baseUrl} sent ${what} (HTTP ${status}). ` +
      'Check that the address is a journeymapper server, then try again.',
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Whether `value` has the shape of a `SuggestionIssue`. The check is loose on purpose (any
 * string code), so the server's own words always reach Claude.
 */
function isIssue(value: unknown): value is SuggestionIssue {
  return (
    isRecord(value) &&
    (typeof value.index === 'number' || value.index === null) &&
    typeof value.path === 'string' &&
    typeof value.code === 'string' &&
    typeof value.message === 'string'
  );
}

/** The server's `{ error: { code, message, index?, issues? } }`, or undefined for anything else. */
function serverError(status: number, body: unknown): ApiError | undefined {
  if (!isRecord(body) || !isRecord(body.error)) {
    return undefined;
  }
  const { code, message, index, issues } = body.error;
  if (typeof code !== 'string' || typeof message !== 'string') {
    return undefined;
  }
  if (index !== undefined && typeof index !== 'number') {
    return undefined;
  }
  if (issues !== undefined && !(Array.isArray(issues) && issues.every(isIssue))) {
    return undefined;
  }
  const error: ApiError = { status, code, message };
  if (index !== undefined) {
    error.index = index;
  }
  if (issues !== undefined) {
    error.issues = issues;
  }
  return error;
}

/** Settles with `work`, or rejects when `signal` aborts first, even if `work` never settles. */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      reject(
        signal.reason instanceof Error ? signal.reason : new Error('The request was aborted.'),
      );
    };
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/**
 * Makes the API client for the local server at `baseUrl` (no trailing slash). `fetchImpl` is
 * for tests; the MCP server uses the global `fetch`.
 */
export function createLocalApi(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
  options: LocalApiOptions = {},
): LocalApi {
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;

  async function request<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<ApiResult<T>> {
    const signal = AbortSignal.timeout(timeoutMs);
    const headers: Record<string, string> = { Accept: 'application/json' };
    const init: RequestInit = { method, headers, signal, redirect: 'error' };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }

    let status: number;
    let text: string;
    try {
      const response = await untilAborted(fetchImpl(`${baseUrl}${path}`, init), signal);
      status = response.status;
      text = await untilAborted(response.text(), signal);
    } catch {
      return { ok: false, error: { status: 0, code: 'NETWORK', message: networkMessage(baseUrl) } };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, error: badResponse(baseUrl, status, "an answer that isn't JSON") };
    }
    if (status < 200 || status > 299) {
      const error = serverError(status, parsed);
      return {
        ok: false,
        error: error ?? badResponse(baseUrl, status, "an error the MCP server can't read"),
      };
    }
    if (!isRecord(parsed)) {
      return {
        ok: false,
        error: badResponse(baseUrl, status, "an answer that isn't a JSON object"),
      };
    }
    // The local server is ours and checks what it sends; the MCP server trusts its shapes.
    return { ok: true, value: parsed as T };
  }

  return {
    baseUrl,
    health: () => request<HealthResponse>('GET', '/api/health'),
    state: () => request<StateResponse>('GET', '/api/state'),
    listSuggestions(query = {}) {
      const params = new URLSearchParams();
      if (query.status !== undefined) {
        params.set('status', query.status);
      }
      if (query.journeyId !== undefined) {
        params.set('journeyId', query.journeyId);
      }
      const search = params.toString();
      return request<SuggestionListResponse>(
        'GET',
        search === '' ? '/api/suggestions' : `/api/suggestions?${search}`,
      );
    },
    fileSuggestion: (body) => request<FileSuggestionResponse>('POST', '/api/suggestions', body),
  };
}
