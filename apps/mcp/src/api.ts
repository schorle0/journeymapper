import type {
  BoardData,
  BoardNarrative,
  Branch,
  Decision,
  Evidence,
  GapLabel,
  GapView,
  Id,
  Investigation,
  LintIssue,
  Proposal,
  Suggestion,
  SuggestionIssue,
  Version,
  WorkspaceState,
} from '@journeymapper/model';

// The MCP server's one client to the local journeymapper server (MCP-CONTRACT 7.3 and section 6,
// part 1; BRANCH-CONTRACT 5; DECISION-CONTRACT 5.1). It knows exactly seventeen requests:
// GET /api/health, GET /api/state, GET /api/suggestions, POST /api/suggestions, GET /api/branches,
// POST /api/branches/record, GET /api/journeys/:id/gaps, and from M4 GET /api/flow,
// POST /api/proposals, GET /api/proposals/:id, GET /api/decisions/:id,
// POST /api/journeys/:id/evidence, POST /api/journeys/:id/narrative,
// POST /api/journeys/:id/gap-labels and GET /api/journeys/:id/board, and from M8 the two reads of
// pictures, GET /api/pictures/:id and GET /api/renders/:key (VISUAL-CONTRACT 6), which answer
// image bytes rather than JSON; a drawing not made yet answers `204`, which `render` gives back as
// `null` (B102). It sends JSON and never an
// `Origin` header, so the server's accept and reject routes for suggestions (5.4), every branch
// route but recording (save, share, adjust, discard) and every decision route but filing a
// proposal (edit, decide, investigations, removing the board summary) always refuse it. It never
// throws: every failure comes back as an `ApiResult` error in plain words.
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
  /**
   * Every problem with a suggestion, a branch or a proposal, from a `422 INVALID_SUGGESTION`
   * (MCP-CONTRACT 5.2), a `422 INVALID_BRANCH` (BRANCH-CONTRACT 4) or a `422 INVALID_PROPOSAL`
   * (DECISION-CONTRACT 4.1).
   */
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

/** What `listBranches` can filter on. */
export interface BranchQuery {
  status?: Branch['status'];
  journeyId?: Id;
}

/** `GET /api/branches`: the branches the local user may see, newest first, with their rev. */
export interface BranchListResponse {
  rev: number;
  branches: Branch[];
}

/**
 * The body of `POST /api/branches/record` (BRANCH-CONTRACT 4): the commands for a branch that
 * exists (a pending or draft one), or for a new branch with the journey, role and account it is
 * about. `commands` are draft commands, checked by the server's `resolveDraft`.
 */
export type RecordBranchRequest =
  | { client: string; branchId: Id; commands: unknown[] }
  | {
      client: string;
      journeyId: Id;
      authorRole: string;
      account: { text: string; stageId?: Id };
      commands: unknown[];
    };

/** The `200` answer to `POST /api/branches/record`. */
export interface RecordBranchResponse {
  branch: Branch;
  /** Placeholder (with its `$`) → the id it got. */
  ids: Record<string, Id>;
  /** One readable line per command, in order. */
  lines: string[];
  /** Where the author reviews the branch in the app. */
  reviewUrl: string;
}

/** `GET /api/journeys/:id/gaps`: the gaps on the official version, empty without one. */
export interface GapsResponse {
  /** The official version's id, or null when the journey has none. */
  versionId: Id | null;
  gaps: GapView[];
}

/** What `flow` can filter on. */
export interface FlowQuery {
  journeyId?: Id;
}

/** `GET /api/flow`: the decision flow, or one journey's (DECISION-CONTRACT 4.1). */
export interface FlowResponse {
  /** The flow's rev when it was read: 0 when nothing in it was ever written. */
  rev: number;
  /** Newest first, as the store lists them. */
  proposals: Proposal[];
  decisions: Decision[];
  investigations: Investigation[];
  narratives: BoardNarrative[];
  gapLabels: GapLabel[];
}

/**
 * The body of `POST /api/proposals` from Claude (DECISION-CONTRACT 4.2). `source` is left out for
 * `{ kind: 'assistant' }`, and `evidenceIds` for none. `commands` are draft commands against the
 * journey's official version, checked by the server's `resolveDraft`.
 */
export interface FileProposalRequest {
  /** The assistant's client, 1 to 64 characters, e.g. 'claude-code'. */
  client: string;
  journeyId: Id;
  title: string;
  rationale: string;
  source?: { kind: 'branches'; branchIds: Id[] } | { kind: 'assistant' };
  commands: unknown[];
  evidenceIds?: Id[];
}

/** The `201` answer to `POST /api/proposals`. */
export interface FileProposalResponse {
  proposal: Proposal;
  /** Placeholder (with its `$`) → the id it got. */
  ids: Record<string, Id>;
  /** One readable line per command, in order. */
  lines: string[];
  /** Where a person reviews and decides on the proposal in the app. */
  reviewUrl: string;
}

/** `GET /api/proposals/:id`. */
export interface ProposalResponse {
  proposal: Proposal;
}

/** `GET /api/decisions/:id`: the decision with its proposal and what it made. */
export interface DecisionResponse {
  decision: Decision;
  proposal: Proposal;
  /** The version a merge released. */
  version?: Version;
  /** The investigation an `investigate` decision opened. */
  investigation?: Investigation;
}

/** The body of `POST /api/journeys/:id/evidence` (DECISION-CONTRACT 4.3). */
export interface AddEvidenceRequest {
  /** The assistant's client, 1 to 64 characters, e.g. 'claude-code'. */
  client: string;
  attachedTo: Id;
  /** At most `quantitative`: the server refuses `tested`. */
  strength: Exclude<Evidence['strength'], 'tested'>;
  summary: string;
  source: string;
}

/** The `201` answer to `POST /api/journeys/:id/evidence`. */
export interface AddEvidenceResponse {
  evidence: Evidence;
  /** The one log entry the evidence made. */
  write: { seq: number; journeyId: Id | null };
}

/** The body of `POST /api/journeys/:id/narrative`. */
export interface SetNarrativeRequest {
  client: string;
  text: string;
}

/** The `200` answer to `POST /api/journeys/:id/narrative`. */
export interface NarrativeResponse {
  narrative: BoardNarrative;
}

/** The body of `POST /api/journeys/:id/gap-labels`. */
export interface LabelGapsRequest {
  client: string;
  labels: { gapId: Id; label: string }[];
}

/** The `200` answer to `POST /api/journeys/:id/gap-labels`: the journey's labels by gap id. */
export interface GapLabelsResponse {
  labels: GapLabel[];
}

/** `GET /api/journeys/:id/board`: `boardData` as the board page draws it. */
export interface BoardResponse {
  board: BoardData;
}

/**
 * An image the local server holds: a picture someone added (`GET /api/pictures/:id`) or a drawing
 * the app made of a scene recipe (`GET /api/renders/:key`), as its bytes and its media type.
 */
export interface ImageResponse {
  /** `image/png`, `image/jpeg` or `image/webp`. */
  mimeType: string;
  bytes: Uint8Array;
}

/** The media types an image answer may have: what the server stores (VISUAL-CONTRACT 4.1). */
const IMAGE_TYPES: ReadonlySet<string> = new Set(['image/png', 'image/jpeg', 'image/webp']);

/** The seventeen requests the MCP server can make, and the address it makes them to. */
export interface LocalApi {
  health(): Promise<ApiResult<HealthResponse>>;
  state(): Promise<ApiResult<StateResponse>>;
  listSuggestions(query?: SuggestionQuery): Promise<ApiResult<SuggestionListResponse>>;
  fileSuggestion(body: FileSuggestionRequest): Promise<ApiResult<FileSuggestionResponse>>;
  listBranches(query?: BranchQuery): Promise<ApiResult<BranchListResponse>>;
  recordBranch(body: RecordBranchRequest): Promise<ApiResult<RecordBranchResponse>>;
  gaps(journeyId: Id): Promise<ApiResult<GapsResponse>>;
  flow(query?: FlowQuery): Promise<ApiResult<FlowResponse>>;
  fileProposal(body: FileProposalRequest): Promise<ApiResult<FileProposalResponse>>;
  getProposal(id: Id): Promise<ApiResult<ProposalResponse>>;
  getDecision(id: Id): Promise<ApiResult<DecisionResponse>>;
  addEvidence(journeyId: Id, body: AddEvidenceRequest): Promise<ApiResult<AddEvidenceResponse>>;
  setNarrative(journeyId: Id, body: SetNarrativeRequest): Promise<ApiResult<NarrativeResponse>>;
  labelGaps(journeyId: Id, body: LabelGapsRequest): Promise<ApiResult<GapLabelsResponse>>;
  board(journeyId: Id): Promise<ApiResult<BoardResponse>>;
  /** An image someone added to a step (M8): `GET /api/pictures/:id`. */
  picture(imageId: string): Promise<ApiResult<ImageResponse>>;
  /**
   * A scene's drawing by its render key (M8): `GET /api/renders/:key`. `null` when there is no
   * drawing under the key yet, which the server answers with `204` (B102) and is not an error.
   */
  render(key: string): Promise<ApiResult<ImageResponse | null>>;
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

  /**
   * A GET that answers an image. An error comes as the server's JSON, read as `request` reads it;
   * a good answer must have an image type and at least one byte. With `noneOn204`, a `204` is no
   * image yet and gives `null`; without it, a `204` is an answer that isn't an image.
   */
  async function requestImage(
    path: string,
    noneOn204: true,
  ): Promise<ApiResult<ImageResponse | null>>;
  async function requestImage(path: string, noneOn204?: false): Promise<ApiResult<ImageResponse>>;
  async function requestImage(
    path: string,
    noneOn204 = false,
  ): Promise<ApiResult<ImageResponse | null>> {
    const signal = AbortSignal.timeout(timeoutMs);
    const init: RequestInit = {
      method: 'GET',
      headers: { Accept: 'image/png, image/jpeg, image/webp, application/json' },
      signal,
      redirect: 'error',
    };

    let status: number;
    let contentType: string;
    let bytes: Uint8Array;
    try {
      const response = await untilAborted(fetchImpl(`${baseUrl}${path}`, init), signal);
      status = response.status;
      contentType = response.headers.get('content-type') ?? '';
      bytes = new Uint8Array(await untilAborted(response.arrayBuffer(), signal));
    } catch {
      return { ok: false, error: { status: 0, code: 'NETWORK', message: networkMessage(baseUrl) } };
    }

    if (noneOn204 && status === 204) {
      return { ok: true, value: null };
    }
    if (status < 200 || status > 299) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(new TextDecoder().decode(bytes));
      } catch {
        return { ok: false, error: badResponse(baseUrl, status, "an answer that isn't JSON") };
      }
      const error = serverError(status, parsed);
      return {
        ok: false,
        error: error ?? badResponse(baseUrl, status, "an error the MCP server can't read"),
      };
    }
    const mimeType = (contentType.split(';')[0] ?? '').trim().toLowerCase();
    if (!IMAGE_TYPES.has(mimeType) || bytes.length === 0) {
      return {
        ok: false,
        error: badResponse(baseUrl, status, "an answer that isn't a PNG, JPEG or WebP image"),
      };
    }
    return { ok: true, value: { mimeType, bytes } };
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
    listBranches(query = {}) {
      const params = new URLSearchParams();
      if (query.status !== undefined) {
        params.set('status', query.status);
      }
      if (query.journeyId !== undefined) {
        params.set('journeyId', query.journeyId);
      }
      const search = params.toString();
      return request<BranchListResponse>(
        'GET',
        search === '' ? '/api/branches' : `/api/branches?${search}`,
      );
    },
    recordBranch: (body) => request<RecordBranchResponse>('POST', '/api/branches/record', body),
    gaps: (journeyId) =>
      request<GapsResponse>('GET', `/api/journeys/${encodeURIComponent(journeyId)}/gaps`),
    flow(query = {}) {
      const params = new URLSearchParams();
      if (query.journeyId !== undefined) {
        params.set('journeyId', query.journeyId);
      }
      const search = params.toString();
      return request<FlowResponse>('GET', search === '' ? '/api/flow' : `/api/flow?${search}`);
    },
    fileProposal: (body) => request<FileProposalResponse>('POST', '/api/proposals', body),
    getProposal: (id) =>
      request<ProposalResponse>('GET', `/api/proposals/${encodeURIComponent(id)}`),
    getDecision: (id) =>
      request<DecisionResponse>('GET', `/api/decisions/${encodeURIComponent(id)}`),
    addEvidence: (journeyId, body) =>
      request<AddEvidenceResponse>(
        'POST',
        `/api/journeys/${encodeURIComponent(journeyId)}/evidence`,
        body,
      ),
    setNarrative: (journeyId, body) =>
      request<NarrativeResponse>(
        'POST',
        `/api/journeys/${encodeURIComponent(journeyId)}/narrative`,
        body,
      ),
    labelGaps: (journeyId, body) =>
      request<GapLabelsResponse>(
        'POST',
        `/api/journeys/${encodeURIComponent(journeyId)}/gap-labels`,
        body,
      ),
    board: (journeyId) =>
      request<BoardResponse>('GET', `/api/journeys/${encodeURIComponent(journeyId)}/board`),
    picture: (imageId) => requestImage(`/api/pictures/${encodeURIComponent(imageId)}`),
    render: (key) => requestImage(`/api/renders/${encodeURIComponent(key)}`, true),
  };
}
