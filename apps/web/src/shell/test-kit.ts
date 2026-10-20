import {
  applyToWorkspace,
  emptySnapshot,
  LOCAL_USER,
  previewSuggestion,
} from '@journeymapper/model';
import type {
  AnyCommand,
  Id,
  JourneySnapshot,
  Suggestion,
  WorkspaceState,
} from '@journeymapper/model';

import type {
  AcceptResponse,
  ApiResult,
  RejectResponse,
  UndoState,
  WriteResponse,
} from '../api/types';
import type { WorkspaceStore, WorkspaceView } from '../state/workspace';

// A workspace store for the shell's tests: no server, no timers. It holds no test framework code
// and imports no seed, so the app's own type-check (which leaves out *.test files) compiles it.

/** Answers a write. */
export type WriteAnswer = (
  journeyId: Id | null,
  commands: AnyCommand[],
) => ApiResult<WriteResponse> | Promise<ApiResult<WriteResponse>>;

/** Answers accepting the lines of a suggestion. */
export type AcceptAnswer = (
  id: Id,
  lines: number[],
) => ApiResult<AcceptResponse> | Promise<ApiResult<AcceptResponse>>;

/** Answers rejecting a suggestion. */
export type RejectAnswer = (
  id: Id,
) => ApiResult<RejectResponse> | Promise<ApiResult<RejectResponse>>;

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
    refreshSuggestions: number;
    acceptSuggestion: { id: Id; lines: number[] }[];
    rejectSuggestion: Id[];
  };
  /** What `send` answers; by default it applies the commands and moves the seq on. */
  answerSend: WriteAnswer;
  /** What `undo` and `redo` answer; by default a success that changes nothing. */
  answerUndo: WriteAnswer;
  answerRedo: WriteAnswer;
  /**
   * What `acceptSuggestion` answers. By default it does what the server does: applies the ticked
   * lines as the preview applies them (creating the journey first for a new journey), and drops
   * the suggestion from `pending`, before it resolves.
   */
  answerAccept: AcceptAnswer;
  /** What `rejectSuggestion` answers; by default it drops the suggestion from `pending`. */
  answerReject: RejectAnswer;
}

/** A failed write with the server's message. */
export function failure(message: string, code = 'INVALID_COMMAND'): ApiResult<WriteResponse> {
  return { ok: false, error: { status: 422, code, message } };
}

const NOT_FAKED = 'This test kit does not fake branch actions yet.';

/** A refusal of any request, with the server's message. */
export function refused<T>(message: string, code = 'INVALID_COMMAND', status = 422): ApiResult<T> {
  return { ok: false, error: { status, code, message } };
}

/** "Line 3 ('Add the stage …') can't be applied now: …", as the server words a line that fails. */
function lineProblem(suggestion: Suggestion, index: number, message: string): string {
  const summary = suggestion.summary[index] ?? `line ${index + 1}`;
  return (
    `Line ${index + 1} ('${summary}') can't be applied now: ${message} ` +
    'Untick it, or tick the lines it needs.'
  );
}

/**
 * A fake store on a workspace view: ready with `state` unless `initial` says otherwise. `send`
 * applies commands with the model, as the server would, and refreshes the view before it
 * resolves, as the real store does. Suggestions are ready and none are waiting unless `initial`
 * says otherwise.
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
    branches: { status: 'ready', rev: 0, list: [] },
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

  /** The suggestion waiting with this id, or why it can't be decided on. */
  const waiting = (
    id: Id,
  ): { ok: true; suggestion: Suggestion } | { ok: false; message: string } => {
    const suggestion = view.suggestions.pending.find((item) => item.id === id);
    return suggestion === undefined
      ? { ok: false, message: 'This suggestion was already accepted or rejected.' }
      : { ok: true, suggestion };
  };

  /** The suggestions after one has been decided on: it leaves the list and the rev moves on. */
  const without = (id: Id): WorkspaceView['suggestions'] => ({
    status: 'ready',
    rev: view.suggestions.rev + 1,
    pending: view.suggestions.pending.filter((item) => item.id !== id),
  });

  /** Accepts the lines as the server does (MCP contract 4.2), all or nothing. */
  const accept: AcceptAnswer = (id, lines) => {
    const current = view.state;
    if (current === null) {
      return refused('There is no workspace.');
    }
    const found = waiting(id);
    if (!found.ok) {
      return refused(found.message, 'NOT_PENDING', 409);
    }
    const { suggestion } = found;
    const { journeyId, target } = suggestion;
    const count = suggestion.commands.length;
    if (
      lines.length === 0 ||
      new Set(lines).size !== lines.length ||
      lines.some((line) => !Number.isInteger(line) || line < 0 || line >= count)
    ) {
      return refused('Choose at least one line of the suggestion to accept, each once.');
    }

    let base: JourneySnapshot | undefined;
    let creating: AnyCommand | null = null;
    if (target.kind === 'newJourney') {
      const { serviceId, name } = target;
      base = emptySnapshot({
        id: journeyId,
        serviceId,
        name,
        stageIds: [],
        laneIds: [],
        gapThreshold: 3,
      });
      creating = { type: 'createJourney', journey: { id: journeyId, serviceId, name } };
    } else if (target.kind === 'draft') {
      base = current.journeys[journeyId]?.draft;
    }
    if (base === undefined) {
      return refused('The journey this suggestion was for no longer exists.', 'NOT_FOUND');
    }

    const selected = suggestion.commands.map((_command, index) => lines.includes(index));
    const preview = previewSuggestion(base, suggestion.commands, selected, LOCAL_USER);
    const failed = preview.failed[0];
    if (failed !== undefined) {
      const error = preview.lines[failed]?.error;
      return {
        ok: false,
        error: {
          status: 422,
          code: error?.code ?? 'INVALID_COMMAND',
          message: lineProblem(suggestion, failed, error?.message ?? ''),
          index: failed,
        },
      };
    }

    let next = current;
    const writes: WriteResponse[] = [];
    let seq = view.seq;
    if (creating !== null) {
      const created = applyToWorkspace(next, null, [creating], LOCAL_USER);
      if (!created.ok) {
        return refused(created.error.message, created.error.code);
      }
      next = created.state;
      seq += 1;
      writes.push({ seq, journeyId: null, kind: 'do', events: created.events, undo: null });
    }
    const commands = preview.lines
      .filter((line) => line.status === 'applied')
      .map((line) => line.command);
    const applied = applyToWorkspace(next, journeyId, commands, LOCAL_USER);
    if (!applied.ok) {
      return refused(applied.error.message, applied.error.code);
    }
    next = applied.state;
    seq += 1;
    const undo: UndoState = { canUndo: true, canRedo: false };
    writes.push({ seq, journeyId, kind: 'do', events: applied.events, undo });

    set({
      seq,
      state: next,
      undo: { ...view.undo, [journeyId]: undo },
      suggestions: without(id),
    });
    const status = selected.every((ticked) => ticked) ? 'accepted' : 'partly';
    return { ok: true, value: { suggestion: { ...suggestion, status }, writes } };
  };

  /** Rejects as the server does: the suggestion leaves the list and nothing else changes. */
  const reject: RejectAnswer = (id) => {
    const found = waiting(id);
    if (!found.ok) {
      return refused(found.message, 'NOT_PENDING', 409);
    }
    set({ suggestions: without(id) });
    return { ok: true, value: { suggestion: { ...found.suggestion, status: 'rejected' } } };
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
      refreshSuggestions: 0,
      acceptSuggestion: [],
      rejectSuggestion: [],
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
    answerAccept: accept,
    answerReject: reject,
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
    refreshSuggestions() {
      fake.calls.refreshSuggestions += 1;
      return Promise.resolve();
    },
    acceptSuggestion(id, lines) {
      fake.calls.acceptSuggestion.push({ id, lines });
      return Promise.resolve(fake.answerAccept(id, lines));
    },
    rejectSuggestion(id) {
      fake.calls.rejectSuggestion.push(id);
      return Promise.resolve(fake.answerReject(id));
    },
    // Branch actions: refused until a test needs them (M3-15 fakes them properly).
    refreshBranches: () => Promise.resolve(),
    saveAccount: () => Promise.resolve(refused(NOT_FAKED)),
    appendBranchCommands: () => Promise.resolve(refused(NOT_FAKED)),
    undoBranch: () => Promise.resolve(refused(NOT_FAKED)),
    saveBranch: () => Promise.resolve(refused(NOT_FAKED)),
    shareBranch: () => Promise.resolve(refused(NOT_FAKED)),
    discardBranch: () => Promise.resolve(refused(NOT_FAKED)),
    releaseVersion: () => Promise.resolve(refused(NOT_FAKED)),
  };
  return fake;
}
