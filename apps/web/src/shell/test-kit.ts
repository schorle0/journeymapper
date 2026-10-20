import {
  applyAll,
  applyToWorkspace,
  branchSnapshot,
  emptySnapshot,
  LOCAL_USER,
  newId,
  officialVersion,
  previewSuggestion,
} from '@journeymapper/model';
import type {
  Actor,
  AnyCommand,
  Branch,
  Command,
  Id,
  JourneySnapshot,
  Suggestion,
  WorkspaceState,
} from '@journeymapper/model';

import type {
  AcceptResponse,
  ApiResult,
  BranchResponse,
  DiscardResponse,
  RejectResponse,
  SaveAccountInput,
  UndoState,
  WriteResponse,
} from '../api/types';
import type { WorkspaceStore, WorkspaceView } from '../state/workspace';

// A workspace store for the shell's tests: no server, no timers. It holds no test framework code
// and imports no seed, so the app's own type-check (which leaves out *.test files) compiles it.
// Writes, decisions on suggestions and changes to branches are done as the server does them, and
// each resolves once the view is fresh, as the real store's do. The decision flow is empty, and
// its actions are refused: the shell's tests don't make decisions.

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

/** Answers a change to one branch: the branch as it is now, or why not. */
export type BranchAnswer = (
  id: Id,
) => ApiResult<BranchResponse> | Promise<ApiResult<BranchResponse>>;

/** Answers adding commands to a branch. */
export type AppendAnswer = (
  id: Id,
  commands: Command[],
) => ApiResult<BranchResponse> | Promise<ApiResult<BranchResponse>>;

/** Answers saving an account as a pending branch. */
export type SaveAccountAnswer = (
  input: SaveAccountInput,
) => ApiResult<BranchResponse> | Promise<ApiResult<BranchResponse>>;

/** Answers discarding a branch. */
export type DiscardAnswer = (
  id: Id,
) => ApiResult<DiscardResponse> | Promise<ApiResult<DiscardResponse>>;

/** Answers releasing version 1 of a journey. */
export type ReleaseAnswer = (
  journeyId: Id,
  note?: string,
) => ApiResult<WriteResponse> | Promise<ApiResult<WriteResponse>>;

/** What the fake store needs beyond the view: a clock and fresh ids, for what it creates. */
export interface FakeStoreOptions {
  /** When a saved account or a release says it happened; the system clock by default. */
  now?: () => string;
  /** A fresh id for a saved account or a released version; `newId` by default. */
  newId?: () => Id;
}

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
    refreshBranches: number;
    saveAccount: SaveAccountInput[];
    appendBranchCommands: { id: Id; commands: Command[] }[];
    undoBranch: Id[];
    saveBranch: Id[];
    shareBranch: Id[];
    discardBranch: Id[];
    releaseVersion: { journeyId: Id; note?: string }[];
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
  /**
   * What the branch actions answer. By default each does what the server does (BRANCH-CONTRACT
   * 3.2): it refuses another person's branch and the wrong status in the server's words, and
   * otherwise changes the branch list (and moves its rev on) before it resolves.
   */
  answerSaveAccount: SaveAccountAnswer;
  answerAppendBranch: AppendAnswer;
  answerUndoBranch: BranchAnswer;
  answerSaveBranch: BranchAnswer;
  answerShareBranch: BranchAnswer;
  answerDiscardBranch: DiscardAnswer;
  answerRelease: ReleaseAnswer;
}

/** A failed write with the server's message. */
export function failure(message: string, code = 'INVALID_COMMAND'): ApiResult<WriteResponse> {
  return { ok: false, error: { status: 422, code, message } };
}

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

// --- Branches, as the server's store refuses them (BRANCH-CONTRACT 3.2) -------------------------

const ONLY_THE_AUTHOR = 'Only the author can change a branch.';
const SHARED_BRANCH = "A shared branch can't change.";

/** Whether two actors are the same person, assistant or agent. */
function sameActor(left: Actor, right: Actor): boolean {
  switch (left.kind) {
    case 'person':
      return right.kind === 'person' && right.userId === left.userId;
    case 'assistant':
      return right.kind === 'assistant' && right.client === left.client;
    case 'agent':
      return right.kind === 'agent' && right.agentId === left.agentId;
  }
}

/** Why a branch can't be saved or shared from its status, in the server's words. */
function statusRefusal(from: Branch['status'], to: 'private' | 'shared'): string {
  if (from === 'pending') {
    return (
      'This branch is still an account waiting for Claude to structure it, so there is ' +
      `nothing to ${to === 'private' ? 'save' : 'share'} yet.`
    );
  }
  if (from === 'private' && to === 'private') {
    return 'This branch is already saved privately.';
  }
  if (from === 'shared' && to === 'shared') {
    return 'This branch is already shared.';
  }
  return SHARED_BRANCH;
}

/** The statuses in which the author can still change or discard a branch. */
const OPEN_STATUSES: ReadonlySet<Branch['status']> = new Set(['pending', 'draft', 'private']);

/** The statuses a branch may be saved or shared from. */
const STATUS_FROM: Record<'private' | 'shared', ReadonlySet<Branch['status']>> = {
  private: new Set(['draft']),
  shared: new Set(['draft', 'private']),
};

/** A branch found for a change, or the server's refusal. */
type Found = { ok: true; branch: Branch } | { ok: false; refusal: ApiResult<never> };

/**
 * A fake store on a workspace view: ready with `state` unless `initial` says otherwise. `send`
 * applies commands with the model, as the server would, and refreshes the view before it
 * resolves, as the real store does. Suggestions are ready and none are waiting, and the branch
 * list is ready and empty, unless `initial` says otherwise. The branch actions change the list
 * as the server would; only the local user's own branches can change.
 */
export function createFakeStore(
  state: WorkspaceState | null,
  initial: Partial<WorkspaceView> = {},
  options: FakeStoreOptions = {},
): FakeStore {
  const clock = options.now ?? (() => new Date().toISOString());
  const freshId = options.newId ?? newId;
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
    flow: {
      status: 'ready',
      rev: 0,
      proposals: [],
      decisions: [],
      investigations: [],
      narratives: [],
      gapLabels: [],
    },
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

  // --- Branches ---

  /** Stores a branch, new (first, as the newest) or changed, and answers with it. */
  const wrote = (branch: Branch): ApiResult<BranchResponse> => {
    const { list } = view.branches;
    const at = list.findIndex((item) => item.id === branch.id);
    set({
      branches: {
        status: 'ready',
        rev: view.branches.rev + 1,
        list:
          at === -1 ? [branch, ...list] : list.map((item, index) => (index === at ? branch : item)),
      },
    });
    return { ok: true, value: { branch } };
  };

  /** The local user's own branch with this id, or the server's refusal. */
  const authors = (id: Id): Found => {
    const branch = view.branches.list.find((item) => item.id === id);
    if (branch === undefined) {
      const message = `There is no branch with the id ${id}. Check the id and try again.`;
      return { ok: false, refusal: refused(message, 'NOT_FOUND') };
    }
    if (!sameActor(branch.author, LOCAL_USER)) {
      return { ok: false, refusal: refused(ONLY_THE_AUTHOR, 'WRONG_STATUS', 409) };
    }
    return { ok: true, branch };
  };

  /** The local user's own branch, if it can still change: pending, draft or private. */
  const openBranch = (id: Id): Found => {
    const found = authors(id);
    if (found.ok && !OPEN_STATUSES.has(found.branch.status)) {
      return { ok: false, refusal: refused(SHARED_BRANCH, 'WRONG_STATUS', 409) };
    }
    return found;
  };

  /** Appends as the server does: all or nothing, on the branch's state; pending becomes draft. */
  const append: AppendAnswer = (id, commands) => {
    const found = openBranch(id);
    if (!found.ok) {
      return found.refusal;
    }
    const { branch } = found;
    if (commands.length === 0) {
      return refused('There are no commands to add. Send at least one.');
    }
    if (view.state === null) {
      return refused('There is no workspace.');
    }
    const current = branchSnapshot(view.state, branch);
    if (!current.ok) {
      return refused(current.error.message, current.error.code, 409);
    }
    const applied = applyAll(current.snapshot, commands, branch.author);
    if (!applied.ok) {
      const { code, message } = applied.error;
      return { ok: false, error: { status: 422, code, message, index: applied.index } };
    }
    return wrote({
      ...branch,
      commands: [...branch.commands, ...commands],
      status: branch.status === 'pending' ? 'draft' : branch.status,
    });
  };

  /** Takes the branch's last command off. */
  const undoBranch: BranchAnswer = (id) => {
    const found = openBranch(id);
    if (!found.ok) {
      return found.refusal;
    }
    const { branch } = found;
    if (branch.commands.length === 0) {
      return refused('There is nothing to undo in this branch.', 'NOT_FOUND');
    }
    return wrote({ ...branch, commands: branch.commands.slice(0, -1) });
  };

  /** Saves privately (from a draft) or shares (from a draft or private branch). */
  const setStatus =
    (status: 'private' | 'shared'): BranchAnswer =>
    (id) => {
      const found = authors(id);
      if (!found.ok) {
        return found.refusal;
      }
      const { branch } = found;
      if (!STATUS_FROM[status].has(branch.status)) {
        return refused(statusRefusal(branch.status, status), 'WRONG_STATUS', 409);
      }
      return wrote({ ...branch, status });
    };

  /** Discards the author's own pending, draft or private branch: it leaves the list. */
  const discard: DiscardAnswer = (id) => {
    const found = authors(id);
    if (!found.ok) {
      return found.refusal;
    }
    if (!OPEN_STATUSES.has(found.branch.status)) {
      return refused("A shared branch can't be discarded.", 'WRONG_STATUS', 409);
    }
    set({
      branches: {
        status: 'ready',
        rev: view.branches.rev + 1,
        list: view.branches.list.filter((item) => item.id !== id),
      },
    });
    return { ok: true, value: {} };
  };

  /** Saves an account as a pending branch on the journey's official version, by the local user. */
  const saveAccount: SaveAccountAnswer = (input) => {
    const current = view.state;
    const journey = current?.journeys[input.journeyId]?.draft.journey;
    if (current === null || journey === undefined) {
      const message = `There is no journey with the id ${input.journeyId}. Check the id and try again.`;
      return refused(message, 'NOT_FOUND');
    }
    const version = officialVersion(current, input.journeyId);
    if (version === undefined) {
      const message = `"${journey.name}" has no official version yet. Release version 1 first.`;
      return refused(message, 'NO_VERSION', 409);
    }
    if (input.stageId !== undefined && version.snapshot.stages[input.stageId] === undefined) {
      const message = `There is no stage with the id ${input.stageId} in version 1 of "${journey.name}".`;
      return refused(message, 'NOT_FOUND');
    }
    if (input.authorRole.trim() === '' || input.text.trim() === '') {
      return refused('Give the role and the account, each with some text.');
    }
    return wrote({
      id: freshId(),
      journeyId: input.journeyId,
      baseVersionId: version.id,
      author: LOCAL_USER,
      authorRole: input.authorRole.trim(),
      showName: false,
      account:
        input.stageId === undefined
          ? { text: input.text }
          : { text: input.text, stageId: input.stageId },
      commands: [],
      status: 'pending',
      createdAt: clock(),
    });
  };

  /** Releases version 1 as the server does: a logged workspace command, by the local user. */
  const release: ReleaseAnswer = (journeyId, note) => {
    const current = view.state;
    if (current === null) {
      return failure('There is no workspace.');
    }
    const version = {
      id: freshId(),
      journeyId,
      number: 1,
      note: note ?? 'Version 1',
      releasedAt: clock(),
    };
    const result = applyToWorkspace(
      current,
      null,
      [{ type: 'releaseVersion', version }],
      LOCAL_USER,
    );
    if (!result.ok) {
      return failure(result.error.message, result.error.code);
    }
    return written(null, 'do', result.state, { canUndo: false, canRedo: false });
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
      refreshBranches: 0,
      saveAccount: [],
      appendBranchCommands: [],
      undoBranch: [],
      saveBranch: [],
      shareBranch: [],
      discardBranch: [],
      releaseVersion: [],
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
    answerSaveAccount: saveAccount,
    answerAppendBranch: append,
    answerUndoBranch: undoBranch,
    answerSaveBranch: setStatus('private'),
    answerShareBranch: setStatus('shared'),
    answerDiscardBranch: discard,
    answerRelease: release,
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
    refreshBranches() {
      fake.calls.refreshBranches += 1;
      return Promise.resolve();
    },
    saveAccount(input) {
      fake.calls.saveAccount.push(input);
      return Promise.resolve(fake.answerSaveAccount(input));
    },
    appendBranchCommands(id, commands) {
      fake.calls.appendBranchCommands.push({ id, commands });
      return Promise.resolve(fake.answerAppendBranch(id, commands));
    },
    undoBranch(id) {
      fake.calls.undoBranch.push(id);
      return Promise.resolve(fake.answerUndoBranch(id));
    },
    saveBranch(id) {
      fake.calls.saveBranch.push(id);
      return Promise.resolve(fake.answerSaveBranch(id));
    },
    shareBranch(id) {
      fake.calls.shareBranch.push(id);
      return Promise.resolve(fake.answerShareBranch(id));
    },
    discardBranch(id) {
      fake.calls.discardBranch.push(id);
      return Promise.resolve(fake.answerDiscardBranch(id));
    },
    releaseVersion(journeyId, note) {
      fake.calls.releaseVersion.push(note === undefined ? { journeyId } : { journeyId, note });
      return Promise.resolve(fake.answerRelease(journeyId, note));
    },
    refreshFlow: () => Promise.resolve(),
    fileReleaseProposal: () => Promise.resolve(refused('Not here.')),
    editProposal: () => Promise.resolve(refused('Not here.')),
    decideProposal: () => Promise.resolve(refused('Not here.')),
    openInvestigation: () => Promise.resolve(refused('Not here.')),
    setInvestigationStatus: () => Promise.resolve(refused('Not here.')),
    clearNarrative: () => Promise.resolve(refused('Not here.')),
  };
  return fake;
}
