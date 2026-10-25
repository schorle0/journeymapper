import type {
  BoardData,
  BoardNarrative,
  Branch,
  Decision,
  DomainEvent,
  GapLabel,
  GapView,
  Id,
  Investigation,
  Proposal,
  Suggestion,
  Version,
  WorkspaceState,
} from '@journeymapper/model';

// What the local server's HTTP API sends and what the client makes of it (contract 3.4, 3.5
// and 6.4, MCP contract 5 and 8.1, branches contract 4 and 6.1, decisions contract 3.2, 4 and 6.1,
// depth contract 4.2, packaging contract 3, and the visual contract 4.2 for stored pictures). The
// server's own copies of the response types live in apps/server; the web app can't import them
// (they pull in Node), so the shapes are repeated here.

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

/** A `flow` event from `/api/events`: the decision flow's rev moved on to this one. */
export interface FlowEvent {
  rev: number;
}

/**
 * `GET /api/flow`: the decision flow, or one journey's, with the store's flow rev. Every write to
 * a proposal, a decision, an investigation, a summary or a gap label moves the one rev on.
 */
export interface FlowResponse {
  rev: number;
  proposals: Proposal[];
  decisions: Decision[];
  investigations: Investigation[];
  narratives: BoardNarrative[];
  gapLabels: GapLabel[];
}

/** What `POST /api/proposals` takes from the app: a person's proposal to release the draft. */
export interface FileReleaseProposalInput {
  journeyId: Id;
  title: string;
  rationale: string;
}

/** `POST /api/proposals` (`201`): the proposal, the ids it made, its lines in words, its link. */
export interface FileProposalResponse {
  proposal: Proposal;
  ids: Record<string, Id>;
  lines: string[];
  reviewUrl: string;
}

/** What `POST /api/proposals/:id/edit` takes: at least one of the three. */
export interface EditProposalPatch {
  title?: string;
  rationale?: string;
  /** The 0-based positions of the lines to remove, with every line that needs one of them. */
  removeLines?: number[];
}

/** `POST /api/proposals/:id/edit`: the proposal as it is now and every line that was removed. */
export interface EditProposalResponse {
  proposal: Proposal;
  removed: number[];
}

/** What `POST /api/proposals/:id/decide` takes (decisions contract 3.2). */
export type DecideInput =
  | { outcome: 'merge'; rationale: string; loop: Decision['loop']; note?: string }
  | { outcome: 'decline'; rationale: string; loop: Decision['loop'] }
  | {
      outcome: 'investigate';
      rationale: string;
      loop: Decision['loop'];
      investigation: { hypothesis: string; ownerRole: string; dueAt?: string; elementId?: Id };
    };

/** `GET /api/decisions/:id`: a decision with what it touched. */
export interface DecisionResponse {
  decision: Decision;
  proposal: Proposal;
  /** The version a merge released. */
  version?: Version;
  /** The investigation an `investigate` decision opened. */
  investigation?: Investigation;
}

/** `POST /api/proposals/:id/decide`: the decision, what it touched and a merge's log entries. */
export interface DecideResponse extends DecisionResponse {
  /** The log entries a merge wrote, in seq order; empty for any other outcome. */
  writes: WriteResponse[];
}

/** What `POST /api/investigations` takes: at least one of `gapId` and `elementId`. */
export interface InvestigationInput {
  journeyId: Id;
  gapId?: Id;
  elementId?: Id;
  hypothesis: string;
  ownerRole: string;
  dueAt?: string;
}

/**
 * The answer to opening an investigation (`201`) and to changing its status: the investigation
 * as it is now.
 */
export interface InvestigationResponse {
  investigation: Investigation;
}

/** `POST /api/journeys/:journeyId/narrative/clear`: an empty object; nothing in it is used. */
export type ClearNarrativeResponse = Record<string, unknown>;

/** `GET /api/journeys/:journeyId/board`: everything one journey's board page shows. */
export interface BoardResponse {
  board: BoardData;
}

/**
 * One file of a version's exports (depth contract 3, packaging contract 4.2): the index, the
 * journey's Mermaid diagram, a SKILL.md for each stage or a delivery manual for each role. `path`
 * is relative to the version's folder, such as `README.md`, `journey.mmd` or
 * `skills/access-care/SKILL.md`; `title` is the file in words, such as `Access care (SKILL.md)`.
 */
export interface ExportFile {
  path: string;
  kind: 'index' | 'diagram' | 'skill' | 'manual';
  title: string;
  /** The file's text as it is saved: Markdown, or Mermaid for the diagram. */
  text: string;
}

/**
 * `GET /api/versions/:id/exports` (depth contract 4.2): the files of one released version, in the
 * order the server makes them. `journeySlug` is the journey's name as the server slugs it, so a
 * download is named without the exports package.
 */
export interface ExportsResponse {
  versionId: Id;
  journeyId: Id;
  /** The version's number, such as 2. */
  number: number;
  journeySlug: string;
  files: ExportFile[];
}

/** The image types a picture can be (visual contract 4.2); anything else is `415`. */
export type PictureMime = 'image/png' | 'image/jpeg' | 'image/webp';

/** `POST /api/pictures`: the id of the image, the SHA-256 of its bytes in lower-case hex. */
export interface UploadPictureResponse {
  id: string;
}

/**
 * `GET /api/backup` (packaging contract 3.1 and 3.3): every row of every table, as the server
 * writes it. The app only saves it, under a name made from `exportedAt`, and never reads a row,
 * so `tables` is left as a table name for each list of rows. A version 2 backup (since M8) also
 * has a `pictures` table, with each image's bytes in base64; a version 1 backup has none, and
 * both are saved the same way.
 */
export interface Backup {
  format: 'journeymapper-backup';
  formatVersion: 1 | 2;
  /** The store's schema version when the backup was written. */
  schemaVersion: number;
  /** When the server made it, as an ISO date and time. */
  exportedAt: string;
  tables: Record<string, unknown[]>;
}
