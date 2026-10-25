import type {
  AnyCommand,
  BoardData,
  BoardMetric,
  BoardNarrative,
  Branch,
  Command,
  Decision,
  GapLabel,
  GapView,
  Id,
  Investigation,
  LogEntry,
  Proposal,
  Suggestion,
  Version,
} from '@journeymapper/model';

import type {
  AcceptResponse,
  ApiError,
  ApiIssue,
  ApiResult,
  Backup,
  BoardResponse,
  BranchResponse,
  BranchesQuery,
  BranchesResponse,
  ClearNarrativeResponse,
  DecideInput,
  DecideResponse,
  DecisionResponse,
  DiscardResponse,
  EditProposalPatch,
  EditProposalResponse,
  ExportFile,
  ExportsResponse,
  FileProposalResponse,
  FileReleaseProposalInput,
  FlowResponse,
  GapsResponse,
  InvestigationInput,
  InvestigationResponse,
  PictureMime,
  RejectResponse,
  SaveAccountInput,
  StateResponse,
  SuggestionsQuery,
  SuggestionsResponse,
  UndoState,
  UploadPictureResponse,
  WriteResponse,
} from './types';

// A typed client for the local server's HTTP API (contract 3.4 and 6.4, MCP contract 5 and 8.1,
// branches contract 4 and 6.1, decisions contract 4 and 6.1, depth contract 4.2, packaging
// contract 3.3, and visual contract 4.2 for pictures). URLs are relative, so every call goes to
// the app's own origin and nowhere else. No function throws: a failed call is an `ApiResult` with an `ApiError`, and a server's error
// keeps its own message because the app shows it to the user as it is (8.7).

/** The words for a call that got no response at all. */
const NETWORK_MESSAGE = "Can't reach the local server. Start it with pnpm start.";
/** The words for a response that isn't the JSON the app expects. */
const BAD_RESPONSE_MESSAGE = "The local server sent a response the app can't read.";

/** What the client needs from `fetch`; tests pass a fake. */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** The calls of the API. */
export interface ApiClient {
  fetchState: () => Promise<ApiResult<StateResponse>>;
  postCommands: (journeyId: Id | null, commands: AnyCommand[]) => Promise<ApiResult<WriteResponse>>;
  postUndo: (journeyId: Id) => Promise<ApiResult<WriteResponse>>;
  postRedo: (journeyId: Id) => Promise<ApiResult<WriteResponse>>;
  fetchUndoState: (journeyId: Id) => Promise<ApiResult<UndoState>>;
  fetchHistory: (journeyId: Id, elementId?: Id, limit?: number) => Promise<ApiResult<LogEntry[]>>;
  fetchSuggestions: (query?: SuggestionsQuery) => Promise<ApiResult<SuggestionsResponse>>;
  acceptSuggestion: (id: Id, lines: number[]) => Promise<ApiResult<AcceptResponse>>;
  rejectSuggestion: (id: Id) => Promise<ApiResult<RejectResponse>>;
  fetchBranches: (query?: BranchesQuery) => Promise<ApiResult<BranchesResponse>>;
  saveAccount: (input: SaveAccountInput) => Promise<ApiResult<BranchResponse>>;
  appendBranchCommands: (id: Id, commands: Command[]) => Promise<ApiResult<BranchResponse>>;
  undoBranch: (id: Id) => Promise<ApiResult<BranchResponse>>;
  saveBranch: (id: Id) => Promise<ApiResult<BranchResponse>>;
  shareBranch: (id: Id) => Promise<ApiResult<BranchResponse>>;
  discardBranch: (id: Id) => Promise<ApiResult<DiscardResponse>>;
  releaseVersion: (journeyId: Id, note?: string) => Promise<ApiResult<WriteResponse>>;
  fetchGaps: (journeyId: Id) => Promise<ApiResult<GapsResponse>>;
  fetchFlow: (journeyId?: Id) => Promise<ApiResult<FlowResponse>>;
  fileReleaseProposal: (
    input: FileReleaseProposalInput,
  ) => Promise<ApiResult<FileProposalResponse>>;
  editProposal: (id: Id, patch: EditProposalPatch) => Promise<ApiResult<EditProposalResponse>>;
  decideProposal: (id: Id, input: DecideInput) => Promise<ApiResult<DecideResponse>>;
  fetchDecision: (id: Id) => Promise<ApiResult<DecisionResponse>>;
  openInvestigation: (input: InvestigationInput) => Promise<ApiResult<InvestigationResponse>>;
  setInvestigationStatus: (
    id: Id,
    status: Investigation['status'],
  ) => Promise<ApiResult<InvestigationResponse>>;
  clearNarrative: (journeyId: Id) => Promise<ApiResult<ClearNarrativeResponse>>;
  fetchBoard: (journeyId: Id) => Promise<ApiResult<BoardResponse>>;
}

/**
 * The calls the workspace store doesn't hold: the Versions tab makes the first itself, when a
 * person first opens a version's exports, and the top bar's backup item makes the second, so they
 * sit beside `ApiClient` rather than in the store's dependencies.
 */
export interface ExportsApi {
  fetchExports: (versionId: Id) => Promise<ApiResult<ExportsResponse>>;
  fetchBackup: () => Promise<ApiResult<Backup>>;
}

/**
 * The calls for stored pictures (visual contract 4.2), which send and receive bytes rather than
 * JSON, so they sit beside `ApiClient` too. The picture frame draws and caches with them; the
 * address of an image or a drawing, for an `<img>`, is `pictureUrl` or `renderUrl`.
 */
export interface PicturesApi {
  uploadPicture: (body: Blob, type: PictureMime) => Promise<ApiResult<UploadPictureResponse>>;
  /** The cached drawing, or `null` when the server has none under that key yet (`204`, B102). */
  fetchRender: (key: string) => Promise<ApiResult<Blob | null>>;
  putRender: (key: string, png: Blob, kitVersion: string) => Promise<ApiResult<void>>;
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
    isRecord(body.state.journeys) &&
    isRecord(body.state.versions)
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

const SUGGESTION_STATUSES: readonly unknown[] = ['pending', 'accepted', 'partly', 'rejected'];

function isSuggestion(value: unknown): value is Suggestion {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.journeyId === 'string' &&
    SUGGESTION_STATUSES.includes(value.status) &&
    isRecord(value.target) &&
    Array.isArray(value.commands) &&
    Array.isArray(value.summary)
  );
}

function isSuggestionsResponse(body: unknown): body is SuggestionsResponse {
  return (
    isRecord(body) &&
    typeof body.rev === 'number' &&
    Array.isArray(body.suggestions) &&
    body.suggestions.every(isSuggestion)
  );
}

function isAcceptResponse(body: unknown): body is AcceptResponse {
  return (
    isRecord(body) &&
    isSuggestion(body.suggestion) &&
    Array.isArray(body.writes) &&
    body.writes.every(isWriteResponse)
  );
}

function isRejectResponse(body: unknown): body is RejectResponse {
  return isRecord(body) && isSuggestion(body.suggestion);
}

const BRANCH_STATUSES: readonly unknown[] = [
  'pending',
  'draft',
  'private',
  'shared',
  'proposed',
  'merged',
  'declined',
];

const GAP_KINDS: readonly unknown[] = ['differs', 'missing', 'extra', 'moved'];

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

/** A field that is optional in the model: left out, or a string. */
function isOptionalString(value: unknown): boolean {
  return value === undefined || typeof value === 'string';
}

function isBranch(value: unknown): value is Branch {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.journeyId === 'string' &&
    typeof value.baseVersionId === 'string' &&
    isRecord(value.author) &&
    typeof value.authorRole === 'string' &&
    typeof value.showName === 'boolean' &&
    isRecord(value.account) &&
    typeof value.account.text === 'string' &&
    Array.isArray(value.commands) &&
    BRANCH_STATUSES.includes(value.status) &&
    typeof value.createdAt === 'string'
  );
}

function isBranchesResponse(body: unknown): body is BranchesResponse {
  return (
    isRecord(body) &&
    typeof body.rev === 'number' &&
    Array.isArray(body.branches) &&
    body.branches.every(isBranch)
  );
}

function isBranchResponse(body: unknown): body is BranchResponse {
  return isRecord(body) && isBranch(body.branch);
}

function isDiscardResponse(body: unknown): body is DiscardResponse {
  return isRecord(body);
}

function isGapView(value: unknown): value is GapView {
  return (
    isRecord(value) &&
    isRecord(value.gap) &&
    typeof value.gap.id === 'string' &&
    typeof value.gap.journeyId === 'string' &&
    typeof value.gap.stageId === 'string' &&
    GAP_KINDS.includes(value.gap.kind) &&
    isStringList(value.gap.branchIds) &&
    typeof value.stageName === 'string' &&
    typeof value.title === 'string' &&
    isStringList(value.roles) &&
    typeof value.reachedThreshold === 'boolean' &&
    (value.proposalIds === undefined || isStringList(value.proposalIds)) &&
    isOptionalString(value.label)
  );
}

function isGapsResponse(body: unknown): body is GapsResponse {
  return (
    isRecord(body) &&
    (typeof body.versionId === 'string' || body.versionId === null) &&
    Array.isArray(body.gaps) &&
    body.gaps.every(isGapView)
  );
}

const PROPOSAL_STATUSES: readonly unknown[] = ['open', 'decided'];
const DECISION_OUTCOMES: readonly unknown[] = ['merge', 'decline', 'investigate'];
const DECISION_LOOPS: readonly unknown[] = ['single', 'double', 'triple'];
const INVESTIGATION_STATUSES: readonly unknown[] = ['open', 'reporting', 'closed'];
const PROPOSAL_STATES: readonly unknown[] = ['waiting', 'investigating', 'merged', 'declined'];
const HEALTH_STATUSES: readonly unknown[] = ['on-target', 'off-target', 'unknown'];

function isProposal(value: unknown): value is Proposal {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.journeyId === 'string' &&
    typeof value.baseVersionId === 'string' &&
    typeof value.title === 'string' &&
    isRecord(value.source) &&
    Array.isArray(value.commands) &&
    typeof value.rationale === 'string' &&
    isStringList(value.evidenceIds) &&
    isRecord(value.impact) &&
    PROPOSAL_STATUSES.includes(value.status) &&
    typeof value.createdAt === 'string'
  );
}

function isDecision(value: unknown): value is Decision {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.proposalId === 'string' &&
    DECISION_OUTCOMES.includes(value.outcome) &&
    typeof value.rationale === 'string' &&
    isStringList(value.decidedBy) &&
    DECISION_LOOPS.includes(value.loop) &&
    typeof value.decidedAt === 'string' &&
    isOptionalString(value.versionId) &&
    isOptionalString(value.investigationId)
  );
}

function isInvestigation(value: unknown): value is Investigation {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.journeyId === 'string' &&
    isOptionalString(value.gapId) &&
    isOptionalString(value.elementId) &&
    typeof value.hypothesis === 'string' &&
    typeof value.ownerRole === 'string' &&
    INVESTIGATION_STATUSES.includes(value.status) &&
    isOptionalString(value.dueAt) &&
    typeof value.openedAt === 'string'
  );
}

function isVersion(value: unknown): value is Version {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.journeyId === 'string' &&
    typeof value.number === 'number' &&
    isRecord(value.snapshot) &&
    typeof value.note === 'string' &&
    isOptionalString(value.decisionId) &&
    typeof value.releasedAt === 'string'
  );
}

function isBoardNarrative(value: unknown): value is BoardNarrative {
  return (
    isRecord(value) &&
    typeof value.journeyId === 'string' &&
    typeof value.text === 'string' &&
    isRecord(value.author) &&
    typeof value.writtenAt === 'string'
  );
}

function isGapLabel(value: unknown): value is GapLabel {
  return (
    isRecord(value) &&
    typeof value.gapId === 'string' &&
    typeof value.journeyId === 'string' &&
    typeof value.label === 'string' &&
    isRecord(value.author) &&
    typeof value.labelledAt === 'string'
  );
}

function isFlowResponse(body: unknown): body is FlowResponse {
  return (
    isRecord(body) &&
    typeof body.rev === 'number' &&
    Array.isArray(body.proposals) &&
    body.proposals.every(isProposal) &&
    Array.isArray(body.decisions) &&
    body.decisions.every(isDecision) &&
    Array.isArray(body.investigations) &&
    body.investigations.every(isInvestigation) &&
    Array.isArray(body.narratives) &&
    body.narratives.every(isBoardNarrative) &&
    Array.isArray(body.gapLabels) &&
    body.gapLabels.every(isGapLabel)
  );
}

function isFileProposalResponse(body: unknown): body is FileProposalResponse {
  return (
    isRecord(body) &&
    isProposal(body.proposal) &&
    isRecord(body.ids) &&
    isStringList(body.lines) &&
    typeof body.reviewUrl === 'string'
  );
}

function isEditProposalResponse(body: unknown): body is EditProposalResponse {
  return (
    isRecord(body) &&
    isProposal(body.proposal) &&
    Array.isArray(body.removed) &&
    body.removed.every((line) => typeof line === 'number')
  );
}

/** The parts a decision and a decide answer share: the decision, its proposal and what it made. */
function hasDecisionParts(body: Record<string, unknown>): boolean {
  return (
    isDecision(body.decision) &&
    isProposal(body.proposal) &&
    (body.version === undefined || isVersion(body.version)) &&
    (body.investigation === undefined || isInvestigation(body.investigation))
  );
}

function isDecisionResponse(body: unknown): body is DecisionResponse {
  return isRecord(body) && hasDecisionParts(body);
}

function isDecideResponse(body: unknown): body is DecideResponse {
  return (
    isRecord(body) &&
    hasDecisionParts(body) &&
    Array.isArray(body.writes) &&
    body.writes.every(isWriteResponse)
  );
}

function isInvestigationResponse(body: unknown): body is InvestigationResponse {
  return isRecord(body) && isInvestigation(body.investigation);
}

function isClearNarrativeResponse(body: unknown): body is ClearNarrativeResponse {
  return isRecord(body);
}

function isBoardMetric(value: unknown): value is BoardMetric {
  return (
    isRecord(value) &&
    typeof value.metricId === 'string' &&
    typeof value.name === 'string' &&
    typeof value.unit === 'string' &&
    typeof value.synthetic === 'boolean' &&
    typeof value.outcome === 'string' &&
    typeof value.stageName === 'string' &&
    HEALTH_STATUSES.includes(value.status)
  );
}

function isBoardData(value: unknown): value is BoardData {
  return (
    isRecord(value) &&
    isRecord(value.journey) &&
    typeof value.journey.id === 'string' &&
    typeof value.journey.name === 'string' &&
    typeof value.journey.serviceName === 'string' &&
    (value.official === null ||
      (isRecord(value.official) &&
        typeof value.official.id === 'string' &&
        typeof value.official.number === 'number' &&
        typeof value.official.releasedAt === 'string')) &&
    (value.narrative === null || isBoardNarrative(value.narrative)) &&
    isRecord(value.metrics) &&
    Array.isArray(value.metrics.person) &&
    value.metrics.person.every(isBoardMetric) &&
    Array.isArray(value.metrics.business) &&
    value.metrics.business.every(isBoardMetric) &&
    Array.isArray(value.gaps) &&
    value.gaps.every(isGapView) &&
    typeof value.gapCount === 'number' &&
    Array.isArray(value.investigations) &&
    value.investigations.every(isInvestigation) &&
    Array.isArray(value.waiting) &&
    value.waiting.every(
      (item) => isRecord(item) && isProposal(item.proposal) && PROPOSAL_STATES.includes(item.state),
    ) &&
    Array.isArray(value.lastDecisions) &&
    value.lastDecisions.every(
      (item) =>
        isRecord(item) &&
        isDecision(item.decision) &&
        typeof item.proposalTitle === 'string' &&
        (item.versionNumber === undefined || typeof item.versionNumber === 'number'),
    )
  );
}

function isBoardResponse(body: unknown): body is BoardResponse {
  return isRecord(body) && isBoardData(body.board);
}

const EXPORT_KINDS: readonly unknown[] = ['index', 'diagram', 'skill', 'manual'];

function isExportFile(value: unknown): value is ExportFile {
  return (
    isRecord(value) &&
    typeof value.path === 'string' &&
    EXPORT_KINDS.includes(value.kind) &&
    typeof value.title === 'string' &&
    typeof value.text === 'string'
  );
}

function isExportsResponse(body: unknown): body is ExportsResponse {
  return (
    isRecord(body) &&
    typeof body.versionId === 'string' &&
    typeof body.journeyId === 'string' &&
    typeof body.number === 'number' &&
    typeof body.journeySlug === 'string' &&
    Array.isArray(body.files) &&
    body.files.every(isExportFile)
  );
}

function isUploadPictureResponse(body: unknown): body is UploadPictureResponse {
  // The id is the image's SHA-256, which is also what a command names.
  return isRecord(body) && typeof body.id === 'string' && /^[0-9a-f]{64}$/.test(body.id);
}

/** A stored drawing's answer to `PUT`: `{ key }`. Nothing in it is used. */
function isRenderStored(body: unknown): body is { key: string } {
  return isRecord(body) && typeof body.key === 'string';
}

function isBackup(body: unknown): body is Backup {
  return (
    isRecord(body) &&
    body.format === 'journeymapper-backup' &&
    // 2 since M8 added the pictures table; a version 1 file is from before it.
    (body.formatVersion === 1 || body.formatVersion === 2) &&
    typeof body.schemaVersion === 'number' &&
    // The file is named from this date, so it has to be one.
    typeof body.exportedAt === 'string' &&
    !Number.isNaN(Date.parse(body.exportedAt)) &&
    // Only the top level is checked: a table is a list of rows, and the app never reads a row.
    isRecord(body.tables) &&
    Object.values(body.tables).every(Array.isArray)
  );
}

interface HistoryBody {
  entries: LogEntry[];
}

function isHistoryBody(body: unknown): body is HistoryBody {
  return isRecord(body) && Array.isArray(body.entries);
}

/**
 * The server's `issues` list, or undefined when it isn't there. A list with any entry that isn't
 * an issue is left out whole: a partial list would give the wrong count of problems.
 */
function readIssues(value: unknown): ApiIssue[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const issues: ApiIssue[] = [];
  for (const item of value) {
    if (
      !isRecord(item) ||
      !(typeof item.index === 'number' || item.index === null) ||
      typeof item.path !== 'string' ||
      typeof item.code !== 'string' ||
      typeof item.message !== 'string'
    ) {
      return undefined;
    }
    issues.push({ index: item.index, path: item.path, code: item.code, message: item.message });
  }
  return issues;
}

/**
 * The server's `{ error: { code, message, index?, issues? } }`, as an `ApiError`, or undefined.
 */
function readServerError(body: unknown, status: number): ApiError | undefined {
  if (!isRecord(body) || !isRecord(body.error)) {
    return undefined;
  }
  const { code, message, index } = body.error;
  if (typeof code !== 'string' || typeof message !== 'string') {
    return undefined;
  }
  const error: ApiError = { status, code, message };
  if (typeof index === 'number') {
    error.index = index;
  }
  const issues = readIssues(body.error.issues);
  if (issues !== undefined) {
    error.issues = issues;
  }
  return error;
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

/**
 * A body that isn't JSON where the server always answers in JSON: a 5xx comes from something in
 * between, such as Vite's proxy while the server is down, so the server can't be reached.
 */
function notJson(status: number): { ok: false; error: ApiError } {
  return status >= 500 ? failure(status, 'NETWORK', NETWORK_MESSAGE) : badResponse(status);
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
    return notJson(response.status);
  }

  if (response.ok) {
    return isValid(body) ? { ok: true, value: body } : badResponse(response.status);
  }
  const error = readServerError(body, response.status);
  return error === undefined ? badResponse(response.status) : { ok: false, error };
}

/** Whether the response says its body is a PNG, ignoring parameters and case. */
function isPngResponse(response: Response): boolean {
  const type = response.headers.get('Content-Type') ?? '';
  return (type.split(';')[0] ?? '').trim().toLowerCase() === 'image/png';
}

/**
 * Sends one request for a drawing: the bytes of a PNG for a `200`, `null` for a `204` (the server
 * has no drawing under that well-formed key yet, which is not a failure, B102), and the same
 * failures as `call` for anything else, a `404` included: the app's keys are always well formed,
 * so a `404` means something is wrong. A `200` that isn't a PNG is something in between, not the
 * server.
 */
async function callRender(
  doFetch: FetchLike,
  path: string,
  init: RequestInit,
): Promise<ApiResult<Blob | null>> {
  let response: Response;
  let text: string;
  try {
    response = await doFetch(path, init);
    // `response.ok` is true for a 204 too, so the empty answer is taken before the PNG check.
    if (response.status === 204) {
      return { ok: true, value: null };
    }
    if (response.ok) {
      // A connection that drops mid-body is the same problem as no connection.
      return isPngResponse(response)
        ? { ok: true, value: await response.blob() }
        : badResponse(response.status);
    }
    text = await response.text();
  } catch {
    return networkFailure();
  }

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return notJson(response.status);
  }
  const error = readServerError(body, response.status);
  return error === undefined ? badResponse(response.status) : { ok: false, error };
}

function journeyPath(journeyId: Id, rest: string): string {
  return `/api/journeys/${encodeURIComponent(journeyId)}/${rest}`;
}

function suggestionPath(id: Id, rest: string): string {
  return `/api/suggestions/${encodeURIComponent(id)}/${rest}`;
}

function branchPath(id: Id, rest: string): string {
  return `/api/branches/${encodeURIComponent(id)}/${rest}`;
}

function proposalPath(id: Id, rest: string): string {
  return `/api/proposals/${encodeURIComponent(id)}/${rest}`;
}

function investigationPath(id: Id, rest: string): string {
  return `/api/investigations/${encodeURIComponent(id)}/${rest}`;
}

function versionPath(id: Id, rest: string): string {
  return `/api/versions/${encodeURIComponent(id)}/${rest}`;
}

/** The address of a stored image, for an `<img>` or a fetch: `GET /api/pictures/:id`. */
export function pictureUrl(id: string): string {
  return `/api/pictures/${encodeURIComponent(id)}`;
}

/** The address of a stored drawing, for an `<img>` or a fetch: `/api/renders/:key`. */
export function renderUrl(key: string): string {
  return `/api/renders/${encodeURIComponent(key)}`;
}

/**
 * A decide body with only the keys its outcome has (decisions contract 3.2), because the server
 * refuses any other key. An optional field that is undefined is left out.
 */
function decideBody(input: DecideInput): DecideInput {
  const { rationale, loop } = input;
  switch (input.outcome) {
    case 'merge':
      return {
        outcome: 'merge',
        rationale,
        loop,
        ...(input.note === undefined ? {} : { note: input.note }),
      };
    case 'decline':
      return { outcome: 'decline', rationale, loop };
    case 'investigate': {
      const { hypothesis, ownerRole, dueAt, elementId } = input.investigation;
      return {
        outcome: 'investigate',
        rationale,
        loop,
        investigation: {
          hypothesis,
          ownerRole,
          ...(dueAt === undefined ? {} : { dueAt }),
          ...(elementId === undefined ? {} : { elementId }),
        },
      };
    }
  }
}

/**
 * A client that sends its requests with `fetchFn`, which defaults to the browser's `fetch`
 * (looked up on each call, so a replaced global is picked up).
 */
export function createClient(fetchFn?: FetchLike): ApiClient & ExportsApi & PicturesApi {
  const doFetch: FetchLike = fetchFn ?? ((input, init) => globalThis.fetch(input, init));
  const post = <T>(
    path: string,
    isValid: (body: unknown) => body is T,
    body?: unknown,
  ): Promise<ApiResult<T>> =>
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
      isValid,
    );

  return {
    fetchState: () => call(doFetch, '/api/state', { method: 'GET' }, isStateResponse),
    postCommands: (journeyId, commands) =>
      post('/api/commands', isWriteResponse, { journeyId, commands }),
    postUndo: (journeyId) => post(journeyPath(journeyId, 'undo'), isWriteResponse),
    postRedo: (journeyId) => post(journeyPath(journeyId, 'redo'), isWriteResponse),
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
    fetchSuggestions: (query) => {
      const params = new URLSearchParams();
      if (query?.status !== undefined) {
        params.set('status', query.status);
      }
      if (query?.journeyId !== undefined) {
        params.set('journeyId', query.journeyId);
      }
      const queryText = params.toString();
      const path = '/api/suggestions' + (queryText === '' ? '' : `?${queryText}`);
      return call(doFetch, path, { method: 'GET' }, isSuggestionsResponse);
    },
    acceptSuggestion: (id, lines) =>
      post(suggestionPath(id, 'accept'), isAcceptResponse, { lines }),
    rejectSuggestion: (id) => post(suggestionPath(id, 'reject'), isRejectResponse, {}),
    fetchBranches: (query) => {
      const params = new URLSearchParams();
      if (query?.journeyId !== undefined) {
        params.set('journeyId', query.journeyId);
      }
      if (query?.status !== undefined) {
        params.set('status', query.status);
      }
      const queryText = params.toString();
      const path = '/api/branches' + (queryText === '' ? '' : `?${queryText}`);
      return call(doFetch, path, { method: 'GET' }, isBranchesResponse);
    },
    saveAccount: ({ journeyId, authorRole, text, stageId }) =>
      post('/api/branches', isBranchResponse, {
        journeyId,
        authorRole,
        text,
        ...(stageId === undefined ? {} : { stageId }),
      }),
    appendBranchCommands: (id, commands) =>
      post(branchPath(id, 'commands'), isBranchResponse, { commands }),
    undoBranch: (id) => post(branchPath(id, 'undo'), isBranchResponse),
    saveBranch: (id) => post(branchPath(id, 'save'), isBranchResponse),
    shareBranch: (id) => post(branchPath(id, 'share'), isBranchResponse),
    discardBranch: (id) => post(branchPath(id, 'discard'), isDiscardResponse),
    releaseVersion: (journeyId, note) =>
      post(journeyPath(journeyId, 'versions'), isWriteResponse, note === undefined ? {} : { note }),
    fetchGaps: (journeyId) =>
      call(doFetch, journeyPath(journeyId, 'gaps'), { method: 'GET' }, isGapsResponse),
    fetchFlow: (journeyId) => {
      const params = new URLSearchParams();
      if (journeyId !== undefined) {
        params.set('journeyId', journeyId);
      }
      const queryText = params.toString();
      const path = '/api/flow' + (queryText === '' ? '' : `?${queryText}`);
      return call(doFetch, path, { method: 'GET' }, isFlowResponse);
    },
    fileReleaseProposal: ({ journeyId, title, rationale }) =>
      post('/api/proposals', isFileProposalResponse, { journeyId, title, rationale }),
    editProposal: (id, { title, rationale, removeLines }) =>
      post(proposalPath(id, 'edit'), isEditProposalResponse, {
        ...(title === undefined ? {} : { title }),
        ...(rationale === undefined ? {} : { rationale }),
        ...(removeLines === undefined ? {} : { removeLines }),
      }),
    decideProposal: (id, input) =>
      post(proposalPath(id, 'decide'), isDecideResponse, decideBody(input)),
    fetchDecision: (id) =>
      call(
        doFetch,
        `/api/decisions/${encodeURIComponent(id)}`,
        { method: 'GET' },
        isDecisionResponse,
      ),
    openInvestigation: ({ journeyId, gapId, elementId, hypothesis, ownerRole, dueAt }) =>
      post('/api/investigations', isInvestigationResponse, {
        journeyId,
        ...(gapId === undefined ? {} : { gapId }),
        ...(elementId === undefined ? {} : { elementId }),
        hypothesis,
        ownerRole,
        ...(dueAt === undefined ? {} : { dueAt }),
      }),
    setInvestigationStatus: (id, status) =>
      post(investigationPath(id, 'status'), isInvestigationResponse, { status }),
    clearNarrative: (journeyId) =>
      post(journeyPath(journeyId, 'narrative/clear'), isClearNarrativeResponse, {}),
    fetchBoard: (journeyId) =>
      call(doFetch, journeyPath(journeyId, 'board'), { method: 'GET' }, isBoardResponse),
    fetchExports: (versionId) =>
      call(doFetch, versionPath(versionId, 'exports'), { method: 'GET' }, isExportsResponse),
    fetchBackup: () => call(doFetch, '/api/backup', { method: 'GET' }, isBackup),
    uploadPicture: (body, type) =>
      call(
        doFetch,
        '/api/pictures',
        { method: 'POST', headers: { 'Content-Type': type }, body },
        isUploadPictureResponse,
      ),
    fetchRender: (key) => callRender(doFetch, renderUrl(key), { method: 'GET' }),
    putRender: async (key, png, kitVersion) => {
      const result = await call(
        doFetch,
        renderUrl(key),
        {
          method: 'PUT',
          headers: { 'Content-Type': 'image/png', 'X-Kit-Version': kitVersion },
          body: png,
        },
        isRenderStored,
      );
      return result.ok ? { ok: true, value: undefined } : result;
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

/**
 * `GET /api/suggestions`: the suggestions, newest first, with the store's suggestions rev.
 * `status` and `journeyId` narrow the list, and are sent only when given.
 */
export function fetchSuggestions(
  query?: SuggestionsQuery,
): Promise<ApiResult<SuggestionsResponse>> {
  return defaultClient.fetchSuggestions(query);
}

/**
 * `POST /api/suggestions/:id/accept`: applies the lines at these 0-based positions as one change
 * from the person. Only the app may do this; the server refuses a request with no `Origin`.
 */
export function acceptSuggestion(id: Id, lines: number[]): Promise<ApiResult<AcceptResponse>> {
  return defaultClient.acceptSuggestion(id, lines);
}

/** `POST /api/suggestions/:id/reject`: rejects a pending suggestion; nothing in it is applied. */
export function rejectSuggestion(id: Id): Promise<ApiResult<RejectResponse>> {
  return defaultClient.rejectSuggestion(id);
}

/**
 * `GET /api/branches`: the branches the local user may see, newest first, with the store's
 * branches rev. `journeyId` and `status` narrow the list, and are sent only when given.
 */
export function fetchBranches(query?: BranchesQuery): Promise<ApiResult<BranchesResponse>> {
  return defaultClient.fetchBranches(query);
}

/**
 * `POST /api/branches`: saves an account written in My step as a pending branch on the journey's
 * official version. Only the app may do this; the server refuses a request with no `Origin`.
 */
export function saveAccount(input: SaveAccountInput): Promise<ApiResult<BranchResponse>> {
  return defaultClient.saveAccount(input);
}

/** `POST /api/branches/:id/commands`: adds commands to the author's own branch, adjusted by hand. */
export function appendBranchCommands(
  id: Id,
  commands: Command[],
): Promise<ApiResult<BranchResponse>> {
  return defaultClient.appendBranchCommands(id, commands);
}

/** `POST /api/branches/:id/undo`: takes the last command off the author's own branch. */
export function undoBranch(id: Id): Promise<ApiResult<BranchResponse>> {
  return defaultClient.undoBranch(id);
}

/** `POST /api/branches/:id/save`: saves a draft branch privately. */
export function saveBranch(id: Id): Promise<ApiResult<BranchResponse>> {
  return defaultClient.saveBranch(id);
}

/** `POST /api/branches/:id/share`: shares a branch; others then see the author's role only. */
export function shareBranch(id: Id): Promise<ApiResult<BranchResponse>> {
  return defaultClient.shareBranch(id);
}

/** `POST /api/branches/:id/discard`: deletes a branch that has not been shared. */
export function discardBranch(id: Id): Promise<ApiResult<DiscardResponse>> {
  return defaultClient.discardBranch(id);
}

/**
 * `POST /api/journeys/:journeyId/versions`: releases version 1 of the journey from its draft.
 * The note defaults to `Version 1` on the server.
 */
export function releaseVersion(journeyId: Id, note?: string): Promise<ApiResult<WriteResponse>> {
  return defaultClient.releaseVersion(journeyId, note);
}

/** `GET /api/journeys/:journeyId/gaps`: the gaps the shared branches make on the official version. */
export function fetchGaps(journeyId: Id): Promise<ApiResult<GapsResponse>> {
  return defaultClient.fetchGaps(journeyId);
}

/**
 * `GET /api/flow`: the decision flow, with the store's flow rev. `journeyId` narrows it to one
 * journey's, and is sent only when given.
 */
export function fetchFlow(journeyId?: Id): Promise<ApiResult<FlowResponse>> {
  return defaultClient.fetchFlow(journeyId);
}

/**
 * `POST /api/proposals`: files a person's proposal to release the draft. Only the app may do
 * this; the server refuses a request with no `Origin`.
 */
export function fileReleaseProposal(
  input: FileReleaseProposalInput,
): Promise<ApiResult<FileProposalResponse>> {
  return defaultClient.fileReleaseProposal(input);
}

/**
 * `POST /api/proposals/:id/edit`: changes an open proposal's title or rationale, or removes lines
 * (and the lines that need them). Only the app may do this.
 */
export function editProposal(
  id: Id,
  patch: EditProposalPatch,
): Promise<ApiResult<EditProposalResponse>> {
  return defaultClient.editProposal(id, patch);
}

/**
 * `POST /api/proposals/:id/decide`: merges, declines or investigates, as the person. Only the app
 * may do this; a merge releases the next version.
 */
export function decideProposal(id: Id, input: DecideInput): Promise<ApiResult<DecideResponse>> {
  return defaultClient.decideProposal(id, input);
}

/**
 * `GET /api/decisions/:id`: a decision with its proposal, and the version it released or the
 * investigation it opened.
 */
export function fetchDecision(id: Id): Promise<ApiResult<DecisionResponse>> {
  return defaultClient.fetchDecision(id);
}

/**
 * `POST /api/investigations`: opens an investigation on a gap or an element. Only the app may do
 * this.
 */
export function openInvestigation(
  input: InvestigationInput,
): Promise<ApiResult<InvestigationResponse>> {
  return defaultClient.openInvestigation(input);
}

/** `POST /api/investigations/:id/status`: moves an investigation to reporting or closed. */
export function setInvestigationStatus(
  id: Id,
  status: Investigation['status'],
): Promise<ApiResult<InvestigationResponse>> {
  return defaultClient.setInvestigationStatus(id, status);
}

/**
 * `POST /api/journeys/:journeyId/narrative/clear`: removes the journey's board summary. Only the
 * app may do this.
 */
export function clearNarrative(journeyId: Id): Promise<ApiResult<ClearNarrativeResponse>> {
  return defaultClient.clearNarrative(journeyId);
}

/** `GET /api/journeys/:journeyId/board`: everything the journey's board page shows. */
export function fetchBoard(journeyId: Id): Promise<ApiResult<BoardResponse>> {
  return defaultClient.fetchBoard(journeyId);
}

/**
 * `GET /api/versions/:id/exports`: the files of one released version (an index, a SKILL.md for
 * each stage and a delivery manual for each role), with the journey's slug and the version's
 * number to name a download by.
 */
export function fetchExports(versionId: Id): Promise<ApiResult<ExportsResponse>> {
  return defaultClient.fetchExports(versionId);
}

/**
 * `GET /api/backup`: every row of the database, as one document the app saves as a file. Only the
 * top level is checked; restoring it is the command line's job (packaging contract 3.4).
 */
export function fetchBackup(): Promise<ApiResult<Backup>> {
  return defaultClient.fetchBackup();
}

/**
 * `POST /api/pictures`: stores an image the person added (PNG, JPEG or WebP, at most 5 MB) and
 * gives back its id, the SHA-256 of its bytes. The same bytes are the same id. `type` is sent as
 * the `Content-Type` and has to match the bytes, or the server answers `400`.
 */
export function uploadPicture(
  body: Blob,
  type: PictureMime,
): Promise<ApiResult<UploadPictureResponse>> {
  return defaultClient.uploadPicture(body, type);
}

/**
 * `GET /api/renders/:key`: the drawing the app cached under a render key, or `null` when there is
 * none yet (`204`, B102). Whoever draws a picture asks first, so nothing is drawn twice.
 */
export function fetchRender(key: string): Promise<ApiResult<Blob | null>> {
  return defaultClient.fetchRender(key);
}

/**
 * `PUT /api/renders/:key`: caches a drawing (a PNG of at most 2 MB) under its render key, with the
 * version of the picture kit that drew it in `X-Kit-Version`. A drawing already there is replaced.
 */
export function putRender(key: string, png: Blob, kitVersion: string): Promise<ApiResult<void>> {
  return defaultClient.putRender(key, png, kitVersion);
}
