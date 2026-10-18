import { applyToWorkspace, LOCAL_USER } from '@journeymapper/model';
import type { AnyCommand, Id, WorkspaceState } from '@journeymapper/model';

import type { ApiResult, UndoState, WriteResponse } from '../api/types';
import type { WorkspaceStore, WorkspaceView } from '../state/workspace';

// A workspace store for the shell's tests: no server, no timers. It holds no test framework code
// and imports no seed, so the app's own type-check (which leaves out *.test files) compiles it.

/** Answers a write. */
export type WriteAnswer = (
  journeyId: Id | null,
  commands: AnyCommand[],
) => ApiResult<WriteResponse> | Promise<ApiResult<WriteResponse>>;

export interface FakeStore extends WorkspaceStore {
  /** Replaces parts of the view and tells the subscribers, as a fetch or the live stream would. */
  set(patch: Partial<WorkspaceView>): void;
  /** Every call the shell made, in order. */
  calls: {
    send: { journeyId: Id | null; commands: AnyCommand[] }[];
    undo: Id[];
    redo: Id[];
    loadUndoState: Id[];
    start: number;
    stop: number;
    refresh: number;
    clearError: number;
  };
  /** What `send` answers; by default it applies the commands and moves the seq on. */
  answerSend: WriteAnswer;
  /** What `undo` and `redo` answer; by default a success that changes nothing. */
  answerUndo: WriteAnswer;
  answerRedo: WriteAnswer;
}

/** A failed write with the server's message. */
export function failure(message: string, code = 'INVALID_COMMAND'): ApiResult<WriteResponse> {
  return { ok: false, error: { status: 422, code, message } };
}

/** A refusal of any request, with the server's message. */
function refused<T>(message: string): ApiResult<T> {
  return { ok: false, error: { status: 422, code: 'INVALID_COMMAND', message } };
}

/**
 * A fake store on a workspace view: ready with `state` unless `initial` says otherwise. `send`
 * applies commands with the model, as the server would, and refreshes the view before it
 * resolves, as the real store does.
 */
export function createFakeStore(
  state: WorkspaceState | null,
  initial: Partial<WorkspaceView> = {},
): FakeStore {
  let view: WorkspaceView = {
    status: 'ready',
    live: 'open',
    seq: 1,
    state,
    undo: {},
    lastError: null,
    pending: 0,
    suggestions: { status: 'ready', rev: 0, pending: [] },
    ...initial,
  };
  const listeners = new Set<() => void>();

  const set = (patch: Partial<WorkspaceView>): void => {
    view = { ...view, ...patch };
    for (const listener of [...listeners]) {
      listener();
    }
  };

  /** Moves the seq on and keeps the journey's undo state, as a successful write does. */
  const written = (
    journeyId: Id | null,
    kind: WriteResponse['kind'],
    next: WorkspaceState | null,
    undo: UndoState,
  ): ApiResult<WriteResponse> => {
    const seq = view.seq + 1;
    set({
      seq,
      ...(next === null ? {} : { state: next }),
      ...(journeyId === null ? {} : { undo: { ...view.undo, [journeyId]: undo } }),
    });
    return { ok: true, value: { seq, journeyId, kind, events: [], undo } };
  };

  const fake: FakeStore = {
    calls: {
      send: [],
      undo: [],
      redo: [],
      loadUndoState: [],
      start: 0,
      stop: 0,
      refresh: 0,
      clearError: 0,
    },
    answerSend: (journeyId, commands) => {
      const current = view.state;
      if (current === null) {
        return failure('There is no workspace.');
      }
      const result = applyToWorkspace(current, journeyId, commands, LOCAL_USER);
      if (!result.ok) {
        return failure(result.error.message, result.error.code);
      }
      return written(journeyId, 'do', result.state, { canUndo: true, canRedo: false });
    },
    answerUndo: (journeyId) => written(journeyId, 'undo', null, { canUndo: false, canRedo: true }),
    answerRedo: (journeyId) => written(journeyId, 'redo', null, { canUndo: true, canRedo: false }),
    get: () => view,
    subscribe(listener) {
      const entry = (): void => {
        listener();
      };
      listeners.add(entry);
      return () => {
        listeners.delete(entry);
      };
    },
    set,
    start() {
      fake.calls.start += 1;
    },
    stop() {
      fake.calls.stop += 1;
    },
    refresh() {
      fake.calls.refresh += 1;
      return Promise.resolve();
    },
    send(journeyId, commands) {
      fake.calls.send.push({ journeyId, commands });
      return Promise.resolve(fake.answerSend(journeyId, commands));
    },
    undo(journeyId) {
      fake.calls.undo.push(journeyId);
      return Promise.resolve(fake.answerUndo(journeyId, []));
    },
    redo(journeyId) {
      fake.calls.redo.push(journeyId);
      return Promise.resolve(fake.answerRedo(journeyId, []));
    },
    loadUndoState(journeyId) {
      fake.calls.loadUndoState.push(journeyId);
      return Promise.resolve();
    },
    clearError() {
      fake.calls.clearError += 1;
      set({ lastError: null });
    },
    // Suggestions arrive with the shell's review mode (M2-16), which gives these real answers.
    refreshSuggestions: () => Promise.resolve(),
    acceptSuggestion: () => Promise.resolve(refused('This fake store accepts no suggestions.')),
    rejectSuggestion: () => Promise.resolve(refused('This fake store rejects no suggestions.')),
  };
  return fake;
}
