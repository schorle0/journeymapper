import type { DomainEvent, Id, WorkspaceState } from '@journeymapper/model';

// What the local server's HTTP API sends and what the client makes of it (contract 3.4, 3.5
// and 6.4). The server's own copies of the response types live in apps/server; the web app
// can't import them (they pull in Node), so the shapes are repeated here.

/** `GET /api/state`: the whole workspace and the last log seq (0 when the log is empty). */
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

/** A failed request. `status` is the HTTP status, or 0 when there was no response at all. */
export interface ApiError {
  status: number;
  code: string;
  message: string;
  /** Which command failed (0-based), when the server knows. */
  index?: number;
}

/** What every client function gives back; they never throw. */
export type ApiResult<T> = { ok: true; value: T } | { ok: false; error: ApiError };

/** A `change` event from `/api/events`: one new log entry. */
export interface ChangeEvent {
  seq: number;
  journeyId: Id | null;
  kind: 'do' | 'undo' | 'redo';
}
