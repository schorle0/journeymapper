import type {
  Branch,
  DomainEvent,
  GapView,
  Id,
  Suggestion,
  WorkspaceState,
} from '@journeymapper/model';

// What the local server's HTTP API sends and what the client makes of it (contract 3.4, 3.5
// and 6.4, MCP contract 5 and 8.1, and branches contract 4 and 6.1). The server's own copies of
// the response types live in apps/server; the web app can't import them (they pull in Node), so
// the shapes are repeated here.

/**
 * `GET /api/state`: the whole workspace, versions included, and the last log seq (0 when the log
 * is empty).
 */
export interface StateResponse {
  seq: number;
  state: WorkspaceState;
}

/** Whether undo and redo have something to act on for one journey. */
export interface UndoState {
  canUndo: boolean;
  canRedo: boolean;
}

/** The answer to a write: the new log entry's seq, its events and the journey's undo state. */
export interface WriteResponse {
  /** The new entry's seq. */
  seq: number;
  journeyId: Id | null;
  kind: 'do' | 'undo' | 'redo';
  events: DomainEvent[];
  /** For the journey after the write; null for workspace writes. */
  undo: UndoState | null;
}

/**
 * One problem the server found with a suggestion or a branch (MCP contract 3.1, branches
 * contract 4). Typed here as plain strings so the app shows the server's words without depending
 * on its list of codes.
 */
export interface ApiIssue {
  /** The command's 0-based position; null for the suggestion or branch as a whole. */
  index: number | null;
  /** Where in the command, such as 'element.stageId'; empty for the whole command. */
  path: string;
  code: string;
  message: string;
}

/** A failed request. `status` is the HTTP status, or 0 when there was no response at all. */
export interface ApiError {
  status: number;
  code: string;
  message: string;
  /** Which command failed (0-based), when the server knows. */
  index?: number;
  /** Every problem with a suggestion or a branch, when the server sent them. */
  issues?: ApiIssue[];
}

/** What every client function gives back; they never throw. */
export type ApiResult<T> = { ok: true; value: T } | { ok: false; error: ApiError };

/** A `change` event from `/api/events`: one new log entry. */
export interface ChangeEvent {
  seq: number;
  journeyId: Id | null;
  kind: 'do' | 'undo' | 'redo';
}

/** What `GET /api/suggestions` can be asked: each field narrows the list when it is given. */
export interface SuggestionsQuery {
  status?: Suggestion['status'];
  journeyId?: Id;
}

/** `GET /api/suggestions`: the suggestions, newest first, and the store's suggestions rev. */
export interface SuggestionsResponse {
  rev: number;
  suggestions: Suggestion[];
}

/** `POST /api/suggestions/:id/accept`: the suggestion and one write per log entry it made. */
export interface AcceptResponse {
  suggestion: Suggestion;
  writes: WriteResponse[];
}

/** `POST /api/suggestions/:id/reject`: the suggestion, now rejected. */
export interface RejectResponse {
  suggestion: Suggestion;
}

/** A `suggestion` event from `/api/events`: one suggestion written, with the rev it got. */
export interface SuggestionEvent {
  rev: number;
  id: Id;
  journeyId: Id;
  status: Suggestion['status'];
}

/** What `GET /api/branches` can be asked: each field narrows the list when it is given. */
export interface BranchesQuery {
  journeyId?: Id;
  status?: Branch['status'];
}

/** `GET /api/branches`: the branches the local user may see, newest first, and the branches rev. */
export interface BranchesResponse {
  rev: number;
  branches: Branch[];
}

/** What `POST /api/branches` takes: an account written in My step (branches contract 4). */
export interface SaveAccountInput {
  journeyId: Id;
  authorRole: string;
  text: string;
  /** The stage the account is about, when it is about one. */
  stageId?: Id;
}

/**
 * The answer to saving an account (`201`) and to the calls that change one branch: the branch as
 * it is now.
 */
export interface BranchResponse {
  branch: Branch;
}

/** `POST /api/branches/:id/discard`: an empty object; nothing in it is used. */
export type DiscardResponse = Record<string, unknown>;

/** `GET /api/journeys/:journeyId/gaps`: the gaps the shared branches make, `versionId` null with no version. */
export interface GapsResponse {
  versionId: Id | null;
  gaps: GapView[];
}

/** A `branch` event from `/api/events`: one branch written, with the rev it got. */
export interface BranchEvent {
  rev: number;
  id: Id;
  journeyId: Id;
  /** `discarded` for a branch that was deleted. */
  status: Branch['status'] | 'discarded';
}
