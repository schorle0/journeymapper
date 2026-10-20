import { emptyWorkspace } from '@journeymapper/model';
import type {
  AnyCommand,
  BoardNarrative,
  Branch,
  Command,
  Decision,
  GapLabel,
  Investigation,
  Proposal,
  Suggestion,
  WorkspaceState,
} from '@journeymapper/model';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { FetchLike } from '../api/client';
import type {
  AcceptResponse,
  ApiError,
  ApiResult,
  BranchesResponse,
  BranchResponse,
  ClearNarrativeResponse,
  DecideInput,
  DecideResponse,
  DiscardResponse,
  EditProposalResponse,
  FileProposalResponse,
  FlowResponse,
  InvestigationResponse,
  RejectResponse,
  StateResponse,
  SuggestionsResponse,
  UndoState,
  WriteResponse,
} from '../api/types';
import { createWorkspaceStore } from './workspace';
import type { ApiDeps, WorkspaceStore } from './workspace';

// The store runs against fake dependencies, so a test decides when each request answers and
// what the live connection says. `settle` lets every answered request finish.

const JOURNEY = '01JOURNEY';
const OTHER_JOURNEY = '01OTHER';
const COMMANDS: AnyCommand[] = [{ type: 'renameStage', stageId: 'S1', name: 'Arrival' }];
const CAN_UNDO: UndoState = { canUndo: true, canRedo: false };
const CAN_REDO: UndoState = { canUndo: false, canRedo: true };
const NOTHING: UndoState = { canUndo: false, canRedo: false };

type LiveHandlers = Parameters<ApiDeps['subscribeLive']>[0];

function ok<T>(value: T): ApiResult<T> {
  return { ok: true, value };
}

function fail(error: Partial<ApiError> = {}): { ok: false; error: ApiError } {
  return {
    ok: false,
    error: { status: 422, code: 'INVALID_COMMAND', message: 'That stage has no name.', ...error },
  };
}

function stateAt(seq: number, state: WorkspaceState = emptyWorkspace()): StateResponse {
  return { seq, state };
}

function written(
  seq: number,
  journeyId: string | null,
  undo: UndoState | null,
  kind: WriteResponse['kind'] = 'do',
): WriteResponse {
  return { seq, journeyId, kind, events: [], undo };
}

function makeSuggestion(id: string, overrides: Partial<Suggestion> = {}): Suggestion {
  return {
    id,
    journeyId: JOURNEY,
    target: { kind: 'draft' },
    commands: [{ type: 'renameStage', stageId: 'S1', name: 'Arrival' }],
    summary: ["Rename the stage 'Access care' to 'Arrival'"],
    source: { kind: 'assistant', client: 'claude-code' },
    status: 'pending',
    createdAt: '2026-10-17T12:00:00.000Z',
    ...overrides,
  };
}

/** The answer to `GET /api/suggestions?status=pending`, at `rev`. */
function pendingAt(rev: number, suggestions: Suggestion[] = []): SuggestionsResponse {
  return { rev, suggestions };
}

function makeBranch(id: string, overrides: Partial<Branch> = {}): Branch {
  return {
    id,
    journeyId: JOURNEY,
    baseVersionId: '01VERSION',
    author: { kind: 'person', userId: 'local' },
    authorRole: 'Community nurse',
    showName: false,
    account: { text: 'I visit at home and the plan is rarely there.' },
    commands: [],
    status: 'pending',
    createdAt: '2026-10-19T12:00:00.000Z',
    ...overrides,
  };
}

/** The answer to `GET /api/branches`, at `rev`. */
function branchesAt(rev: number, branches: Branch[] = []): BranchesResponse {
  return { rev, branches };
}

function makeProposal(id: string, overrides: Partial<Proposal> = {}): Proposal {
  return {
    id,
    journeyId: JOURNEY,
    baseVersionId: '01VERSION',
    title: 'Call the pharmacy before discharge',
    source: { kind: 'branches', branchIds: ['01B1', '01B2', '01B3'] },
    commands: [],
    rationale: 'Three roles say the pharmacy call is missing.',
    evidenceIds: [],
    impact: {
      stagesTouched: [],
      elementsTouched: [],
      rolesTouched: [],
      agentsTouched: [],
      outcomesTouched: [],
      lintAfter: [],
      conflicts: [],
    },
    status: 'open',
    createdAt: '2026-10-19T12:00:00.000Z',
    ...overrides,
  };
}

function makeDecision(id: string, overrides: Partial<Decision> = {}): Decision {
  return {
    id,
    proposalId: '01P1',
    outcome: 'merge',
    rationale: 'The call belongs before discharge.',
    decidedBy: ['local'],
    loop: 'double',
    decidedAt: '2026-10-20T09:00:00.000Z',
    versionId: '01V2',
    ...overrides,
  };
}

function makeInvestigation(id: string, overrides: Partial<Investigation> = {}): Investigation {
  return {
    id,
    journeyId: JOURNEY,
    gapId: '01GAP',
    hypothesis: 'The pharmacy call is skipped when the discharge is late in the day.',
    ownerRole: 'Community nurse',
    status: 'open',
    openedAt: '2026-10-19T12:00:00.000Z',
    ...overrides,
  };
}

function makeNarrative(journeyId: string, overrides: Partial<BoardNarrative> = {}): BoardNarrative {
  return {
    journeyId,
    text: 'Medicines checks are slower than the target.',
    author: { kind: 'assistant', client: 'claude-code' },
    writtenAt: '2026-10-20T08:00:00.000Z',
    ...overrides,
  };
}

function makeGapLabel(gapId: string, overrides: Partial<GapLabel> = {}): GapLabel {
  return {
    gapId,
    journeyId: JOURNEY,
    label: 'Medicines',
    author: { kind: 'assistant', client: 'claude-code' },
    labelledAt: '2026-10-20T08:00:00.000Z',
    ...overrides,
  };
}

/** What `GET /api/flow` holds besides its rev. */
type FlowParts = Partial<Omit<FlowResponse, 'rev'>>;

/** The answer to `GET /api/flow`, at `rev`. */
function flowAt(rev: number, parts: FlowParts = {}): FlowResponse {
  return {
    rev,
    proposals: [],
    decisions: [],
    investigations: [],
    narratives: [],
    gapLabels: [],
    ...parts,
  };
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function settle(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function setup() {
  let handlers: LiveHandlers | null = null;
  const unsubscribe = vi.fn();
  const fetchState = vi.fn<ApiDeps['fetchState']>().mockResolvedValue(ok(stateAt(0)));
  const postCommands = vi.fn<ApiDeps['postCommands']>();
  const postUndo = vi.fn<ApiDeps['postUndo']>();
  const postRedo = vi.fn<ApiDeps['postRedo']>();
  const fetchUndoState = vi.fn<ApiDeps['fetchUndoState']>().mockResolvedValue(ok(NOTHING));
  const fetchSuggestions = vi.fn<ApiDeps['fetchSuggestions']>().mockResolvedValue(ok(pendingAt(0)));
  const acceptSuggestion = vi.fn<ApiDeps['acceptSuggestion']>();
  const rejectSuggestion = vi.fn<ApiDeps['rejectSuggestion']>();
  const fetchBranches = vi.fn<ApiDeps['fetchBranches']>().mockResolvedValue(ok(branchesAt(0)));
  const saveAccount = vi.fn<ApiDeps['saveAccount']>();
  const appendBranchCommands = vi.fn<ApiDeps['appendBranchCommands']>();
  const undoBranch = vi.fn<ApiDeps['undoBranch']>();
  const saveBranch = vi.fn<ApiDeps['saveBranch']>();
  const shareBranch = vi.fn<ApiDeps['shareBranch']>();
  const discardBranch = vi.fn<ApiDeps['discardBranch']>();
  const releaseVersion = vi.fn<ApiDeps['releaseVersion']>();
  const fetchFlow = vi.fn<ApiDeps['fetchFlow']>().mockResolvedValue(ok(flowAt(0)));
  const fileReleaseProposal = vi.fn<ApiDeps['fileReleaseProposal']>();
  const editProposal = vi.fn<ApiDeps['editProposal']>();
  const decideProposal = vi.fn<ApiDeps['decideProposal']>();
  const openInvestigation = vi.fn<ApiDeps['openInvestigation']>();
  const setInvestigationStatus = vi.fn<ApiDeps['setInvestigationStatus']>();
  const clearNarrative = vi.fn<ApiDeps['clearNarrative']>();
  const subscribeLive = vi.fn<ApiDeps['subscribeLive']>((given) => {
    handlers = given;
    given.onStatus('connecting');
    return unsubscribe;
  });
  const store = createWorkspaceStore({
    fetchState,
    postCommands,
    postUndo,
    postRedo,
    fetchUndoState,
    fetchSuggestions,
    acceptSuggestion,
    rejectSuggestion,
    fetchBranches,
    saveAccount,
    appendBranchCommands,
    undoBranch,
    saveBranch,
    shareBranch,
    discardBranch,
    releaseVersion,
    fetchFlow,
    fileReleaseProposal,
    editProposal,
    decideProposal,
    openInvestigation,
    setInvestigationStatus,
    clearNarrative,
    subscribeLive,
  });
  /** What the live connection would deliver; fails if the store hasn't subscribed. */
  function live(): LiveHandlers {
    if (handlers === null) {
      throw new Error('The store has not subscribed to the live connection.');
    }
    return handlers;
  }
  return {
    store,
    fetchState,
    postCommands,
    postUndo,
    postRedo,
    fetchUndoState,
    fetchSuggestions,
    acceptSuggestion,
    rejectSuggestion,
    fetchBranches,
    saveAccount,
    appendBranchCommands,
    undoBranch,
    saveBranch,
    shareBranch,
    discardBranch,
    releaseVersion,
    fetchFlow,
    fileReleaseProposal,
    editProposal,
    decideProposal,
    openInvestigation,
    setInvestigationStatus,
    clearNarrative,
    subscribeLive,
    unsubscribe,
    live,
  };
}

/** A store that has started and shown its first state, at `seq`. */
async function readyAt(seq: number, state: WorkspaceState = emptyWorkspace()) {
  const harness = setup();
  harness.fetchState.mockResolvedValueOnce(ok(stateAt(seq, state)));
  harness.store.start();
  await settle();
  expect(harness.store.get().status).toBe('ready');
  harness.fetchState.mockClear();
  harness.fetchSuggestions.mockClear();
  harness.fetchBranches.mockClear();
  harness.fetchFlow.mockClear();
  return harness;
}

/** A store that has started and shown its first state and its first list, at `rev`. */
async function readyWithSuggestions(rev: number, suggestions: Suggestion[] = []) {
  const harness = setup();
  harness.fetchSuggestions.mockResolvedValueOnce(ok(pendingAt(rev, suggestions)));
  harness.store.start();
  await settle();
  expect(harness.store.get().status).toBe('ready');
  expect(harness.store.get().suggestions).toEqual({ status: 'ready', rev, pending: suggestions });
  harness.fetchState.mockClear();
  harness.fetchSuggestions.mockClear();
  harness.fetchBranches.mockClear();
  harness.fetchFlow.mockClear();
  return harness;
}

/** A store that has started and shown its first state and its first branches, at `rev`. */
async function readyWithBranches(rev: number, branches: Branch[] = []) {
  const harness = setup();
  harness.fetchBranches.mockResolvedValueOnce(ok(branchesAt(rev, branches)));
  harness.store.start();
  await settle();
  expect(harness.store.get().status).toBe('ready');
  expect(harness.store.get().branches).toEqual({ status: 'ready', rev, list: branches });
  harness.fetchState.mockClear();
  harness.fetchSuggestions.mockClear();
  harness.fetchBranches.mockClear();
  harness.fetchFlow.mockClear();
  return harness;
}

/** A store that has started and shown its first state and its first flow, at `rev`. */
async function readyWithFlow(rev: number, parts: FlowParts = {}) {
  const harness = setup();
  harness.fetchFlow.mockResolvedValueOnce(ok(flowAt(rev, parts)));
  harness.store.start();
  await settle();
  expect(harness.store.get().status).toBe('ready');
  expect(harness.store.get().flow).toEqual({ status: 'ready', ...flowAt(rev, parts) });
  harness.fetchState.mockClear();
  harness.fetchSuggestions.mockClear();
  harness.fetchBranches.mockClear();
  harness.fetchFlow.mockClear();
  return harness;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('starting', () => {
  it('begins loading, and fetches nothing until start()', () => {
    const { store, fetchState, subscribeLive } = setup();

    expect(store.get()).toEqual({
      status: 'loading',
      live: 'connecting',
      seq: 0,
      state: null,
      undo: {},
      lastError: null,
      pending: 0,
      suggestions: { status: 'loading', rev: 0, pending: [] },
      branches: { status: 'loading', rev: 0, list: [] },
      flow: {
        status: 'loading',
        rev: 0,
        proposals: [],
        decisions: [],
        investigations: [],
        narratives: [],
        gapLabels: [],
      },
    });
    expect(fetchState).not.toHaveBeenCalled();
    expect(subscribeLive).not.toHaveBeenCalled();
  });

  it('fetches nothing about suggestions until start()', () => {
    const { fetchSuggestions } = setup();

    expect(fetchSuggestions).not.toHaveBeenCalled();
  });

  it('fetches nothing about branches until start()', () => {
    const { fetchBranches } = setup();

    expect(fetchBranches).not.toHaveBeenCalled();
  });

  it('fetches nothing about the decision flow until start()', () => {
    const { fetchFlow } = setup();

    expect(fetchFlow).not.toHaveBeenCalled();
  });

  it('fetches the state and subscribes to the live connection', () => {
    const { store, fetchState, subscribeLive } = setup();

    store.start();

    expect(fetchState).toHaveBeenCalledTimes(1);
    expect(subscribeLive).toHaveBeenCalledTimes(1);
  });

  it('becomes ready after the first successful fetch', async () => {
    const { store, fetchState } = setup();
    const state = emptyWorkspace();
    const first = deferred<ApiResult<StateResponse>>();
    fetchState.mockReturnValueOnce(first.promise);

    store.start();
    expect(store.get().status).toBe('loading');
    first.resolve(ok(stateAt(125, state)));
    await settle();

    expect(store.get()).toMatchObject({ status: 'ready', seq: 125, lastError: null });
    expect(store.get().state).toBe(state);
  });

  it('becomes error when the first fetch fails, and keeps the error', async () => {
    const { store, fetchState } = setup();
    const error = fail({ status: 0, code: 'NETWORK', message: "Can't reach the local server." });
    fetchState.mockResolvedValueOnce(error);

    store.start();
    await settle();

    expect(store.get()).toMatchObject({ status: 'error', state: null, seq: 0 });
    expect(store.get().lastError).toEqual(error.error);
  });

  it('recovers from error with the next successful refresh', async () => {
    const { store, fetchState } = setup();
    fetchState.mockResolvedValueOnce(fail({ status: 0, code: 'NETWORK' }));
    store.start();
    await settle();

    await store.refresh();

    expect(store.get()).toMatchObject({ status: 'ready', lastError: null });
  });

  it('keeps ready and the state when a later refresh fails, and sets lastError', async () => {
    const state = emptyWorkspace();
    const { store, fetchState } = await readyAt(5, state);
    const error = fail({ status: 500, code: 'INTERNAL', message: 'Something broke.' });
    fetchState.mockResolvedValueOnce(error);

    await store.refresh();

    expect(store.get()).toMatchObject({ status: 'ready', seq: 5 });
    expect(store.get().state).toBe(state);
    expect(store.get().lastError).toEqual(error.error);
  });

  it('clears lastError with the next successful refresh', async () => {
    const { store, fetchState } = await readyAt(5);
    fetchState.mockResolvedValueOnce(fail());
    await store.refresh();
    expect(store.get().lastError).not.toBeNull();

    await store.refresh();

    expect(store.get().lastError).toBeNull();
  });

  it('does nothing when started twice', () => {
    const { store, fetchState, fetchSuggestions, fetchBranches, subscribeLive } = setup();

    store.start();
    store.start();

    expect(fetchState).toHaveBeenCalledTimes(1);
    expect(fetchSuggestions).toHaveBeenCalledTimes(1);
    expect(fetchBranches).toHaveBeenCalledTimes(1);
    expect(subscribeLive).toHaveBeenCalledTimes(1);
  });

  it('follows the live connection’s status', async () => {
    const { store, live } = setup();
    store.start();
    await settle();

    live().onStatus('open');
    expect(store.get().live).toBe('open');
    live().onStatus('connecting');
    expect(store.get().live).toBe('connecting');
    live().onStatus('closed');
    expect(store.get().live).toBe('closed');
  });
});

describe('refetching', () => {
  it('refreshes on a change with a seq above the current one', async () => {
    const { store, fetchState, live } = await readyAt(10);

    live().onChange({ seq: 11, journeyId: null, kind: 'do' });
    await settle();

    expect(fetchState).toHaveBeenCalledTimes(1);
    expect(store.get().status).toBe('ready');
  });

  it('does not refresh on a change at or below the current seq', async () => {
    const { fetchState, live } = await readyAt(10);

    live().onChange({ seq: 10, journeyId: null, kind: 'do' });
    live().onChange({ seq: 4, journeyId: null, kind: 'do' });
    await settle();

    expect(fetchState).not.toHaveBeenCalled();
  });

  it('refreshes on a hello whose seq differs from the current one', async () => {
    const { fetchState, live } = await readyAt(10);

    live().onHello(12);
    await settle();
    expect(fetchState).toHaveBeenCalledTimes(1);

    // Different in either direction: the server may have been restarted on another log.
    live().onHello(3);
    await settle();
    expect(fetchState).toHaveBeenCalledTimes(2);
  });

  it('takes the server’s state after a hello with a lower seq, when its log was reset', async () => {
    const { store, fetchState, live } = await readyAt(10);
    fetchState.mockResolvedValueOnce(ok(stateAt(3)));

    live().onHello(3);
    await settle();

    expect(store.get().seq).toBe(3);
    // Only that one response: a later one older than what is shown is dropped again.
    fetchState.mockResolvedValueOnce(ok(stateAt(2)));
    live().onChange({ seq: 4, journeyId: null, kind: 'do' });
    await settle();
    expect(store.get().seq).toBe(3);
  });

  it('does not refresh on a hello with the same seq', async () => {
    const { fetchState, live } = await readyAt(10);

    live().onHello(10);
    await settle();

    expect(fetchState).not.toHaveBeenCalled();
  });

  it('coalesces any number of triggers during one fetch into exactly one more', async () => {
    const { store, fetchState, live } = setup();
    const first = deferred<ApiResult<StateResponse>>();
    const second = deferred<ApiResult<StateResponse>>();
    fetchState.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    store.start();
    expect(fetchState).toHaveBeenCalledTimes(1);
    for (const seq of [1, 2, 3, 4, 5]) {
      live().onChange({ seq, journeyId: null, kind: 'do' });
    }
    live().onHello(9);
    void store.refresh();
    void store.refresh();
    expect(fetchState).toHaveBeenCalledTimes(1);

    first.resolve(ok(stateAt(5)));
    await settle();
    expect(fetchState).toHaveBeenCalledTimes(2);

    second.resolve(ok(stateAt(9)));
    await settle();
    expect(fetchState).toHaveBeenCalledTimes(2);
    expect(store.get().seq).toBe(9);
  });

  it('starts another extra fetch for triggers that arrive during the extra one', async () => {
    const { store, fetchState, live } = setup();
    const first = deferred<ApiResult<StateResponse>>();
    const second = deferred<ApiResult<StateResponse>>();
    const third = deferred<ApiResult<StateResponse>>();
    fetchState
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(third.promise);
    store.start();
    live().onChange({ seq: 1, journeyId: null, kind: 'do' });

    first.resolve(ok(stateAt(1)));
    await settle();
    expect(fetchState).toHaveBeenCalledTimes(2);
    live().onChange({ seq: 2, journeyId: null, kind: 'do' });
    live().onChange({ seq: 3, journeyId: null, kind: 'do' });
    second.resolve(ok(stateAt(1)));
    await settle();
    expect(fetchState).toHaveBeenCalledTimes(3);

    third.resolve(ok(stateAt(3)));
    await settle();
    expect(fetchState).toHaveBeenCalledTimes(3);
    expect(store.get().seq).toBe(3);
  });

  it('fetches again for a trigger once the chain has finished', async () => {
    const { store, fetchState, live } = await readyAt(1);
    fetchState.mockResolvedValueOnce(ok(stateAt(2)));
    live().onChange({ seq: 2, journeyId: null, kind: 'do' });
    await settle();
    expect(fetchState).toHaveBeenCalledTimes(1);

    live().onChange({ seq: 3, journeyId: null, kind: 'do' });
    await settle();

    expect(fetchState).toHaveBeenCalledTimes(2);
    expect(store.get().status).toBe('ready');
  });

  it('resolves a refresh asked for during a fetch only after the extra fetch', async () => {
    const { store, fetchState } = setup();
    const first = deferred<ApiResult<StateResponse>>();
    const second = deferred<ApiResult<StateResponse>>();
    fetchState.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    store.start();
    let done = false;
    void store.refresh().then(() => {
      done = true;
    });

    first.resolve(ok(stateAt(1)));
    await settle();
    expect(done).toBe(false);

    second.resolve(ok(stateAt(2)));
    await settle();
    expect(done).toBe(true);
  });

  it('drops a state response whose seq is below the current one', async () => {
    const shown = emptyWorkspace();
    const { store, fetchState } = await readyAt(10, shown);
    const view = store.get();
    fetchState.mockResolvedValueOnce(ok(stateAt(7, emptyWorkspace())));

    await store.refresh();

    expect(store.get().seq).toBe(10);
    expect(store.get().state).toBe(shown);
    expect(store.get()).toBe(view);
  });

  it('takes a state response with the same seq, and a newer one', async () => {
    const { store, fetchState } = await readyAt(10);
    const same = emptyWorkspace();
    const newer = emptyWorkspace();

    fetchState.mockResolvedValueOnce(ok(stateAt(10, same)));
    await store.refresh();
    expect(store.get().state).toBe(same);

    fetchState.mockResolvedValueOnce(ok(stateAt(11, newer)));
    await store.refresh();
    expect(store.get()).toMatchObject({ seq: 11 });
    expect(store.get().state).toBe(newer);
  });
});

describe('writing', () => {
  it('counts a send as pending while it is in flight', async () => {
    const { store, postCommands } = await readyAt(5);
    const reply = deferred<ApiResult<WriteResponse>>();
    postCommands.mockReturnValueOnce(reply.promise);
    const pendingCounts: number[] = [];
    store.subscribe(() => pendingCounts.push(store.get().pending));

    const sending = store.send(JOURNEY, COMMANDS);
    expect(store.get().pending).toBe(1);
    reply.resolve(ok(written(6, JOURNEY, CAN_UNDO)));
    await sending;

    expect(store.get().pending).toBe(0);
    expect(pendingCounts[0]).toBe(1);
    expect(pendingCounts.at(-1)).toBe(0);
  });

  it('counts overlapping writes', async () => {
    const { store, postCommands, postUndo } = await readyAt(5);
    const first = deferred<ApiResult<WriteResponse>>();
    const second = deferred<ApiResult<WriteResponse>>();
    postCommands.mockReturnValueOnce(first.promise);
    postUndo.mockReturnValueOnce(second.promise);

    const sending = store.send(JOURNEY, COMMANDS);
    const undoing = store.undo(JOURNEY);
    expect(store.get().pending).toBe(2);
    first.resolve(ok(written(6, JOURNEY, CAN_UNDO)));
    await sending;
    expect(store.get().pending).toBe(1);
    second.resolve(ok(written(7, JOURNEY, CAN_REDO, 'undo')));
    await undoing;

    expect(store.get().pending).toBe(0);
  });

  it('sends the commands, stores the undo state, refreshes, and returns the result', async () => {
    const afterWrite = emptyWorkspace();
    const { store, postCommands, fetchState } = await readyAt(5);
    const reply = ok(written(6, JOURNEY, CAN_UNDO));
    postCommands.mockResolvedValueOnce(reply);
    fetchState.mockResolvedValueOnce(ok(stateAt(6, afterWrite)));

    const result = await store.send(JOURNEY, COMMANDS);

    expect(postCommands).toHaveBeenCalledTimes(1);
    expect(postCommands).toHaveBeenCalledWith(JOURNEY, COMMANDS);
    expect(result).toBe(reply);
    expect(store.get().undo).toEqual({ [JOURNEY]: CAN_UNDO });
    expect(fetchState).toHaveBeenCalledTimes(1);
    expect(store.get()).toMatchObject({ seq: 6, pending: 0, lastError: null });
    expect(store.get().state).toBe(afterWrite);
  });

  it('resolves only once the state after the write has arrived', async () => {
    const { store, postCommands, fetchState } = await readyAt(5);
    const refetch = deferred<ApiResult<StateResponse>>();
    postCommands.mockResolvedValueOnce(ok(written(6, JOURNEY, CAN_UNDO)));
    fetchState.mockReturnValueOnce(refetch.promise);
    let resolved = false;

    const sending = store.send(JOURNEY, COMMANDS).then((result) => {
      resolved = true;
      return result;
    });
    await settle();
    // The write is done, and so is the pending count; the caller still waits for the state.
    expect(store.get().pending).toBe(0);
    expect(fetchState).toHaveBeenCalledTimes(1);
    expect(resolved).toBe(false);

    refetch.resolve(ok(stateAt(6)));
    await sending;
    expect(resolved).toBe(true);
    expect(store.get().seq).toBe(6);
  });

  it('clears lastError on success', async () => {
    const { store, postCommands } = await readyAt(5);
    postCommands.mockResolvedValueOnce(fail());
    await store.send(JOURNEY, COMMANDS);
    expect(store.get().lastError).not.toBeNull();
    postCommands.mockResolvedValueOnce(ok(written(6, JOURNEY, CAN_UNDO)));

    await store.send(JOURNEY, COMMANDS);

    expect(store.get().lastError).toBeNull();
  });

  it('sets lastError on failure, returns the result and does not refresh', async () => {
    const { store, postCommands, fetchState } = await readyAt(5);
    const failure = fail({ code: 'NOT_FOUND', message: 'There is no stage S1.', index: 0 });
    postCommands.mockResolvedValueOnce(failure);

    const result = await store.send(JOURNEY, COMMANDS);

    expect(result).toBe(failure);
    expect(store.get().lastError).toEqual({
      status: 422,
      code: 'NOT_FOUND',
      message: 'There is no stage S1.',
      index: 0,
    });
    expect(store.get()).toMatchObject({ pending: 0, status: 'ready', seq: 5 });
    expect(store.get().undo).toEqual({});
    expect(fetchState).not.toHaveBeenCalled();
  });

  it('records a network failure the same way', async () => {
    const { store, postCommands } = await readyAt(5);
    const failure = fail({ status: 0, code: 'NETWORK', message: "Can't reach the local server." });
    postCommands.mockResolvedValueOnce(failure);

    const result = await store.send(null, COMMANDS);

    expect(result).toBe(failure);
    expect(store.get().lastError?.code).toBe('NETWORK');
    expect(store.get().pending).toBe(0);
  });

  it('refreshes after a workspace write but stores no undo state', async () => {
    const { store, postCommands, fetchState } = await readyAt(5);
    postCommands.mockResolvedValueOnce(ok(written(6, null, null)));

    await store.send(null, COMMANDS);

    expect(postCommands).toHaveBeenCalledWith(null, COMMANDS);
    expect(fetchState).toHaveBeenCalledTimes(1);
    expect(store.get().undo).toEqual({});
  });

  it('undoes and redoes through the server, storing each undo state', async () => {
    const { store, postUndo, postRedo, fetchState } = await readyAt(5);
    const undone = ok(written(6, JOURNEY, CAN_REDO, 'undo'));
    const redone = ok(written(7, JOURNEY, CAN_UNDO, 'redo'));
    postUndo.mockResolvedValueOnce(undone);
    postRedo.mockResolvedValueOnce(redone);

    expect(await store.undo(JOURNEY)).toBe(undone);
    expect(postUndo).toHaveBeenCalledWith(JOURNEY);
    expect(store.get().undo).toEqual({ [JOURNEY]: CAN_REDO });
    expect(fetchState).toHaveBeenCalledTimes(1);

    expect(await store.redo(JOURNEY)).toBe(redone);
    expect(postRedo).toHaveBeenCalledWith(JOURNEY);
    expect(store.get().undo).toEqual({ [JOURNEY]: CAN_UNDO });
    expect(fetchState).toHaveBeenCalledTimes(2);
    expect(store.get().pending).toBe(0);
  });

  it('reports a failed undo or redo and returns it', async () => {
    const { store, postUndo, postRedo, fetchState } = await readyAt(5);
    const nothingToUndo = fail({ code: 'NOTHING_TO_UNDO', message: 'There is nothing to undo.' });
    const redoFailed = fail({ code: 'NOT_FOUND', message: 'That change can’t be redone.' });
    postUndo.mockResolvedValueOnce(nothingToUndo);
    postRedo.mockResolvedValueOnce(redoFailed);

    expect(await store.undo(JOURNEY)).toBe(nothingToUndo);
    expect(store.get().lastError?.message).toBe('There is nothing to undo.');
    expect(await store.redo(JOURNEY)).toBe(redoFailed);
    expect(store.get().lastError?.message).toBe('That change can’t be redone.');
    expect(fetchState).not.toHaveBeenCalled();
    expect(store.get().pending).toBe(0);
  });

  it('refreshes once when the write’s own change event arrives before its response', async () => {
    const { store, postCommands, fetchState, live } = await readyAt(5);
    const reply = deferred<ApiResult<WriteResponse>>();
    postCommands.mockReturnValueOnce(reply.promise);
    const first = deferred<ApiResult<StateResponse>>();
    fetchState.mockReturnValueOnce(first.promise).mockResolvedValue(ok(stateAt(6)));

    const sending = store.send(JOURNEY, COMMANDS);
    // The server announces the entry before it answers the request.
    live().onChange({ seq: 6, journeyId: JOURNEY, kind: 'do' });
    reply.resolve(ok(written(6, JOURNEY, CAN_UNDO)));
    await settle();
    first.resolve(ok(stateAt(6)));
    await sending;
    await settle();

    // One fetch for the event, and the send's own refresh joins it as the one more after it.
    expect(fetchState).toHaveBeenCalledTimes(2);
    expect(store.get().seq).toBe(6);
  });
});

describe('undo state', () => {
  it('loads a journey’s undo state', async () => {
    const { store, fetchUndoState } = await readyAt(5);
    fetchUndoState.mockResolvedValueOnce(ok(CAN_UNDO));

    await store.loadUndoState(JOURNEY);

    expect(fetchUndoState).toHaveBeenCalledWith(JOURNEY);
    expect(store.get().undo).toEqual({ [JOURNEY]: CAN_UNDO });
  });

  it('keeps each journey’s undo state under its own id', async () => {
    const { store, fetchUndoState } = await readyAt(5);
    fetchUndoState.mockResolvedValueOnce(ok(CAN_UNDO)).mockResolvedValueOnce(ok(CAN_REDO));

    await store.loadUndoState(JOURNEY);
    await store.loadUndoState(OTHER_JOURNEY);

    expect(store.get().undo).toEqual({ [JOURNEY]: CAN_UNDO, [OTHER_JOURNEY]: CAN_REDO });
  });

  it('fetches it again after every change for that journey, once loaded', async () => {
    const { store, fetchUndoState, live } = await readyAt(5);
    await store.loadUndoState(JOURNEY);
    fetchUndoState.mockClear();
    fetchUndoState.mockResolvedValueOnce(ok(CAN_UNDO)).mockResolvedValueOnce(ok(CAN_REDO));

    live().onChange({ seq: 6, journeyId: JOURNEY, kind: 'do' });
    await settle();
    expect(fetchUndoState).toHaveBeenCalledTimes(1);
    expect(store.get().undo[JOURNEY]).toEqual(CAN_UNDO);

    live().onChange({ seq: 7, journeyId: JOURNEY, kind: 'undo' });
    await settle();
    expect(fetchUndoState).toHaveBeenCalledTimes(2);
    expect(fetchUndoState).toHaveBeenLastCalledWith(JOURNEY);
    expect(store.get().undo[JOURNEY]).toEqual(CAN_REDO);
  });

  it('fetches it again even for a change whose seq it has already seen', async () => {
    const { store, fetchUndoState, live } = await readyAt(5);
    await store.loadUndoState(JOURNEY);
    fetchUndoState.mockClear();

    live().onChange({ seq: 5, journeyId: JOURNEY, kind: 'do' });
    await settle();

    expect(fetchUndoState).toHaveBeenCalledTimes(1);
  });

  it('does not fetch it for a change in another journey, a workspace change, or an unloaded journey', async () => {
    const { store, fetchUndoState, live } = await readyAt(5);
    await store.loadUndoState(JOURNEY);
    fetchUndoState.mockClear();

    live().onChange({ seq: 6, journeyId: OTHER_JOURNEY, kind: 'do' });
    live().onChange({ seq: 7, journeyId: null, kind: 'do' });
    await settle();

    expect(fetchUndoState).not.toHaveBeenCalled();
  });

  it('keeps following a journey whose undo state came from a write response', async () => {
    const { store, postCommands, fetchUndoState, live } = await readyAt(5);
    postCommands.mockResolvedValueOnce(ok(written(6, JOURNEY, CAN_UNDO)));
    await store.send(JOURNEY, COMMANDS);
    fetchUndoState.mockResolvedValueOnce(ok(NOTHING));

    live().onChange({ seq: 7, journeyId: JOURNEY, kind: 'do' });
    await settle();

    expect(fetchUndoState).toHaveBeenCalledWith(JOURNEY);
    expect(store.get().undo[JOURNEY]).toEqual(NOTHING);
  });

  it('sets lastError when the fetch fails, leaves the old undo state, and tries again on the next change', async () => {
    const { store, fetchUndoState, live } = await readyAt(5);
    fetchUndoState.mockResolvedValueOnce(ok(CAN_UNDO));
    await store.loadUndoState(JOURNEY);
    fetchUndoState.mockResolvedValueOnce(fail({ status: 500, code: 'INTERNAL' }));

    live().onChange({ seq: 6, journeyId: JOURNEY, kind: 'do' });
    await settle();
    expect(store.get().lastError?.code).toBe('INTERNAL');
    expect(store.get().undo[JOURNEY]).toEqual(CAN_UNDO);

    fetchUndoState.mockResolvedValueOnce(ok(CAN_REDO));
    live().onChange({ seq: 7, journeyId: JOURNEY, kind: 'do' });
    await settle();
    expect(store.get().undo[JOURNEY]).toEqual(CAN_REDO);
    expect(store.get().lastError).toBeNull();
  });

  it('keeps following a journey whose first load failed', async () => {
    const { store, fetchUndoState, live } = await readyAt(5);
    fetchUndoState.mockResolvedValueOnce(fail({ status: 0, code: 'NETWORK' }));
    await store.loadUndoState(JOURNEY);
    expect(store.get().undo).toEqual({});

    fetchUndoState.mockResolvedValueOnce(ok(CAN_UNDO));
    live().onChange({ seq: 6, journeyId: JOURNEY, kind: 'do' });
    await settle();

    expect(store.get().undo).toEqual({ [JOURNEY]: CAN_UNDO });
  });

  it('keeps the answer to the newest request when answers arrive out of order', async () => {
    const { store, fetchUndoState, live } = await readyAt(5);
    await store.loadUndoState(JOURNEY);
    const older = deferred<ApiResult<UndoState>>();
    const newer = deferred<ApiResult<UndoState>>();
    fetchUndoState.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    live().onChange({ seq: 6, journeyId: JOURNEY, kind: 'do' });
    live().onChange({ seq: 7, journeyId: JOURNEY, kind: 'do' });

    newer.resolve(ok(CAN_REDO));
    await settle();
    older.resolve(ok(CAN_UNDO));
    await settle();

    expect(store.get().undo[JOURNEY]).toEqual(CAN_REDO);
  });

  it('does not let a write response overwrite the answer to a request sent after it', async () => {
    const { store, postCommands, fetchUndoState } = await readyAt(5);
    const reply = deferred<ApiResult<WriteResponse>>();
    postCommands.mockReturnValueOnce(reply.promise);
    const sending = store.send(JOURNEY, COMMANDS);
    fetchUndoState.mockResolvedValueOnce(ok(CAN_REDO));

    await store.loadUndoState(JOURNEY);
    reply.resolve(ok(written(6, JOURNEY, CAN_UNDO)));
    await sending;

    expect(store.get().undo[JOURNEY]).toEqual(CAN_REDO);
  });
});

describe('suggestions', () => {
  const ONE = makeSuggestion('01ONE');
  const TWO = makeSuggestion('01TWO', { createdAt: '2026-10-17T11:00:00.000Z' });

  it('fetches the pending suggestions on start, and shows them once they arrive', async () => {
    const { store, fetchSuggestions } = setup();
    const first = deferred<ApiResult<SuggestionsResponse>>();
    fetchSuggestions.mockReturnValueOnce(first.promise);

    store.start();
    expect(fetchSuggestions).toHaveBeenCalledTimes(1);
    expect(fetchSuggestions).toHaveBeenCalledWith({ status: 'pending' });
    expect(store.get().suggestions).toEqual({ status: 'loading', rev: 0, pending: [] });
    first.resolve(ok(pendingAt(3, [ONE, TWO])));
    await settle();

    expect(store.get().suggestions).toEqual({ status: 'ready', rev: 3, pending: [ONE, TWO] });
    expect(store.get().suggestions.pending[0]).toBe(ONE);
    expect(store.get().lastError).toBeNull();
  });

  it('keeps the state and the list apart: neither waits for or changes the other', async () => {
    const { store, fetchState, fetchSuggestions } = setup();
    const state = deferred<ApiResult<StateResponse>>();
    fetchState.mockReturnValueOnce(state.promise);
    fetchSuggestions.mockResolvedValueOnce(ok(pendingAt(1, [ONE])));

    store.start();
    await settle();
    expect(store.get()).toMatchObject({ status: 'loading', seq: 0 });
    expect(store.get().suggestions.status).toBe('ready');

    state.resolve(ok(stateAt(8)));
    await settle();
    expect(store.get()).toMatchObject({ status: 'ready', seq: 8 });
    expect(store.get().suggestions).toEqual({ status: 'ready', rev: 1, pending: [ONE] });
  });

  it('becomes error when the first fetch fails, with the error in lastError', async () => {
    const { store, fetchSuggestions } = setup();
    const error = fail({ status: 0, code: 'NETWORK', message: "Can't reach the local server." });
    fetchSuggestions.mockResolvedValueOnce(error);

    store.start();
    await settle();

    expect(store.get().suggestions).toEqual({ status: 'error', rev: 0, pending: [] });
    expect(store.get().lastError).toEqual(error.error);
    // The state is fetched on its own: a failed list doesn't make it an error.
    expect(store.get().status).toBe('ready');
  });

  it('recovers from error with the next successful fetch, and clears lastError', async () => {
    const { store, fetchSuggestions } = setup();
    fetchSuggestions.mockResolvedValueOnce(fail({ status: 500, code: 'INTERNAL' }));
    store.start();
    await settle();
    expect(store.get().suggestions.status).toBe('error');

    fetchSuggestions.mockResolvedValueOnce(ok(pendingAt(2, [ONE])));
    await store.refreshSuggestions();

    expect(store.get().suggestions).toEqual({ status: 'ready', rev: 2, pending: [ONE] });
    expect(store.get().lastError).toBeNull();
  });

  it('does not hide a failed state fetch behind a list that loaded', async () => {
    const { store, fetchState, fetchSuggestions } = setup();
    const error = fail({ status: 500, code: 'INTERNAL', message: 'Something broke.' });
    fetchState.mockResolvedValueOnce(error);
    fetchSuggestions.mockResolvedValueOnce(ok(pendingAt(1, [ONE])));

    store.start();
    await settle();

    expect(store.get()).toMatchObject({ status: 'error' });
    expect(store.get().suggestions.status).toBe('ready');
    expect(store.get().lastError).toEqual(error.error);
    // Nor does a later good answer from the list take the state's error back.
    await store.refreshSuggestions();
    expect(store.get().lastError).toEqual(error.error);
  });

  it('does not hide a failed write behind a list that loads', async () => {
    const { store, postCommands } = await readyWithSuggestions(1, [ONE]);
    postCommands.mockResolvedValueOnce(fail({ code: 'NOT_FOUND', message: 'There is no stage.' }));
    await store.send(JOURNEY, COMMANDS);

    await store.refreshSuggestions();

    expect(store.get().lastError?.code).toBe('NOT_FOUND');
  });

  it('stays error, as the same object, while the fetches keep failing', async () => {
    const { store, fetchSuggestions } = setup();
    fetchSuggestions.mockResolvedValue(fail({ status: 0, code: 'NETWORK' }));
    store.start();
    await settle();
    const { suggestions } = store.get();

    await store.refreshSuggestions();

    expect(store.get().suggestions).toBe(suggestions);
    expect(store.get().suggestions.status).toBe('error');
  });

  it('keeps ready and the list when a later fetch fails, and sets lastError', async () => {
    const { store, fetchSuggestions } = await readyWithSuggestions(4, [ONE]);
    const shown = store.get().suggestions;
    const error = fail({ status: 500, code: 'INTERNAL', message: 'Something broke.' });
    fetchSuggestions.mockResolvedValueOnce(error);

    await store.refreshSuggestions();

    expect(store.get().suggestions).toBe(shown);
    expect(store.get().suggestions.status).toBe('ready');
    expect(store.get().lastError).toEqual(error.error);
  });

  it('refetches on every hello, whether or not its seq matches the state’s', async () => {
    const { fetchState, fetchSuggestions, live } = await readyWithSuggestions(4);

    live().onHello(0);
    await settle();
    expect(fetchSuggestions).toHaveBeenCalledTimes(1);
    expect(fetchSuggestions).toHaveBeenLastCalledWith({ status: 'pending' });
    // The state's seq is 0, the same as the hello's: only the suggestions are fetched again.
    expect(fetchState).not.toHaveBeenCalled();

    live().onHello(12);
    await settle();
    expect(fetchSuggestions).toHaveBeenCalledTimes(2);
    expect(fetchState).toHaveBeenCalledTimes(1);
  });

  it('refetches on a suggestion event with a rev above the current one', async () => {
    const { store, fetchSuggestions, live } = await readyWithSuggestions(4);
    fetchSuggestions.mockResolvedValueOnce(ok(pendingAt(5, [ONE])));

    live().onSuggestion({ rev: 5, id: ONE.id, journeyId: JOURNEY, status: 'pending' });
    await settle();

    expect(fetchSuggestions).toHaveBeenCalledTimes(1);
    expect(fetchSuggestions).toHaveBeenCalledWith({ status: 'pending' });
    expect(store.get().suggestions).toEqual({ status: 'ready', rev: 5, pending: [ONE] });
  });

  it('does not refetch on a suggestion event with a rev equal to or below the current one', async () => {
    const { fetchSuggestions, live } = await readyWithSuggestions(4, [ONE]);

    live().onSuggestion({ rev: 4, id: ONE.id, journeyId: JOURNEY, status: 'pending' });
    live().onSuggestion({ rev: 2, id: ONE.id, journeyId: JOURNEY, status: 'pending' });
    live().onSuggestion({ rev: 0, id: ONE.id, journeyId: JOURNEY, status: 'rejected' });
    await settle();

    expect(fetchSuggestions).not.toHaveBeenCalled();
  });

  it('does not fetch the state for a suggestion event', async () => {
    const { fetchState, live } = await readyWithSuggestions(4);

    live().onSuggestion({ rev: 5, id: 'S', journeyId: JOURNEY, status: 'pending' });
    await settle();

    expect(fetchState).not.toHaveBeenCalled();
  });

  it('coalesces any number of triggers during one fetch into exactly one more', async () => {
    const { store, fetchSuggestions, live } = setup();
    const first = deferred<ApiResult<SuggestionsResponse>>();
    const second = deferred<ApiResult<SuggestionsResponse>>();
    fetchSuggestions.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    store.start();
    expect(fetchSuggestions).toHaveBeenCalledTimes(1);
    for (const rev of [1, 2, 3]) {
      live().onSuggestion({ rev, id: `S${rev}`, journeyId: JOURNEY, status: 'pending' });
    }
    live().onHello(0);
    void store.refreshSuggestions();
    void store.refreshSuggestions();
    expect(fetchSuggestions).toHaveBeenCalledTimes(1);

    first.resolve(ok(pendingAt(1, [ONE])));
    await settle();
    expect(fetchSuggestions).toHaveBeenCalledTimes(2);

    second.resolve(ok(pendingAt(3, [ONE, TWO])));
    await settle();
    expect(fetchSuggestions).toHaveBeenCalledTimes(2);
    expect(store.get().suggestions).toEqual({ status: 'ready', rev: 3, pending: [ONE, TWO] });
  });

  it('makes exactly one more fetch for three triggers, and nothing for none', async () => {
    const { store, fetchSuggestions, live } = await readyWithSuggestions(0);
    const first = deferred<ApiResult<SuggestionsResponse>>();
    const second = deferred<ApiResult<SuggestionsResponse>>();
    fetchSuggestions.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    void store.refreshSuggestions();
    live().onSuggestion({ rev: 1, id: 'S1', journeyId: JOURNEY, status: 'pending' });
    live().onSuggestion({ rev: 2, id: 'S2', journeyId: JOURNEY, status: 'pending' });
    live().onSuggestion({ rev: 3, id: 'S3', journeyId: JOURNEY, status: 'pending' });
    first.resolve(ok(pendingAt(1)));
    await settle();
    second.resolve(ok(pendingAt(3)));
    await settle();

    expect(fetchSuggestions).toHaveBeenCalledTimes(2);
    expect(store.get().suggestions.rev).toBe(3);
  });

  it('starts another extra fetch for triggers that arrive during the extra one', async () => {
    const { store, fetchSuggestions, live } = setup();
    const first = deferred<ApiResult<SuggestionsResponse>>();
    const second = deferred<ApiResult<SuggestionsResponse>>();
    const third = deferred<ApiResult<SuggestionsResponse>>();
    fetchSuggestions
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(third.promise);
    store.start();
    live().onSuggestion({ rev: 1, id: 'S1', journeyId: JOURNEY, status: 'pending' });

    first.resolve(ok(pendingAt(1)));
    await settle();
    expect(fetchSuggestions).toHaveBeenCalledTimes(2);
    live().onSuggestion({ rev: 2, id: 'S2', journeyId: JOURNEY, status: 'pending' });
    live().onSuggestion({ rev: 3, id: 'S3', journeyId: JOURNEY, status: 'pending' });
    second.resolve(ok(pendingAt(1)));
    await settle();
    expect(fetchSuggestions).toHaveBeenCalledTimes(3);

    third.resolve(ok(pendingAt(3)));
    await settle();
    expect(fetchSuggestions).toHaveBeenCalledTimes(3);
    expect(store.get().suggestions.rev).toBe(3);
  });

  it('resolves a refresh asked for during a fetch only after the extra fetch', async () => {
    const { store, fetchSuggestions } = setup();
    const first = deferred<ApiResult<SuggestionsResponse>>();
    const second = deferred<ApiResult<SuggestionsResponse>>();
    fetchSuggestions.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    store.start();
    let done = false;
    void store.refreshSuggestions().then(() => {
      done = true;
    });

    first.resolve(ok(pendingAt(1)));
    await settle();
    expect(done).toBe(false);

    second.resolve(ok(pendingAt(2)));
    await settle();
    expect(done).toBe(true);
  });

  it('fetches again for a trigger once the chain has finished', async () => {
    const { store, fetchSuggestions, live } = await readyWithSuggestions(1);
    fetchSuggestions.mockResolvedValueOnce(ok(pendingAt(2)));
    live().onSuggestion({ rev: 2, id: 'S2', journeyId: JOURNEY, status: 'pending' });
    await settle();
    expect(fetchSuggestions).toHaveBeenCalledTimes(1);

    live().onSuggestion({ rev: 3, id: 'S3', journeyId: JOURNEY, status: 'pending' });
    await settle();

    expect(fetchSuggestions).toHaveBeenCalledTimes(2);
    expect(store.get().suggestions.status).toBe('ready');
  });

  it('coalesces the list and the state apart: one of each for a burst of triggers', async () => {
    const { store, fetchState, fetchSuggestions, live } = setup();
    const stateFirst = deferred<ApiResult<StateResponse>>();
    const listFirst = deferred<ApiResult<SuggestionsResponse>>();
    fetchState.mockReturnValueOnce(stateFirst.promise);
    fetchSuggestions.mockReturnValueOnce(listFirst.promise);
    store.start();

    live().onHello(9);
    live().onChange({ seq: 1, journeyId: null, kind: 'do' });
    live().onSuggestion({ rev: 1, id: 'S1', journeyId: JOURNEY, status: 'pending' });
    stateFirst.resolve(ok(stateAt(1)));
    listFirst.resolve(ok(pendingAt(1)));
    await settle();

    expect(fetchState).toHaveBeenCalledTimes(2);
    expect(fetchSuggestions).toHaveBeenCalledTimes(2);
  });

  it('drops a response whose rev is below the current one', async () => {
    const { store, fetchSuggestions } = await readyWithSuggestions(7, [ONE]);
    const view = store.get();
    fetchSuggestions.mockResolvedValueOnce(ok(pendingAt(5, [TWO])));

    await store.refreshSuggestions();

    expect(store.get().suggestions).toEqual({ status: 'ready', rev: 7, pending: [ONE] });
    expect(store.get()).toBe(view);
  });

  it('clears an old error when it drops an older response, as the state does', async () => {
    const { store, fetchSuggestions } = await readyWithSuggestions(7, [ONE]);
    fetchSuggestions.mockResolvedValueOnce(fail({ status: 500, code: 'INTERNAL' }));
    await store.refreshSuggestions();
    expect(store.get().lastError).not.toBeNull();
    fetchSuggestions.mockResolvedValueOnce(ok(pendingAt(5, [TWO])));

    await store.refreshSuggestions();

    expect(store.get().lastError).toBeNull();
    expect(store.get().suggestions.rev).toBe(7);
  });

  it('takes a response with the same rev, and a newer one', async () => {
    const { store, fetchSuggestions } = await readyWithSuggestions(7, [ONE]);

    fetchSuggestions.mockResolvedValueOnce(ok(pendingAt(7, [TWO])));
    await store.refreshSuggestions();
    expect(store.get().suggestions).toEqual({ status: 'ready', rev: 7, pending: [TWO] });

    fetchSuggestions.mockResolvedValueOnce(ok(pendingAt(8, [])));
    await store.refreshSuggestions();
    expect(store.get().suggestions).toEqual({ status: 'ready', rev: 8, pending: [] });
  });

  it('takes the server’s list after a hello even when its rev is lower, as its table may have been reset', async () => {
    const { store, fetchSuggestions, live } = await readyWithSuggestions(7, [ONE]);
    fetchSuggestions.mockResolvedValueOnce(ok(pendingAt(2, [TWO])));

    live().onHello(0);
    await settle();

    expect(store.get().suggestions).toEqual({ status: 'ready', rev: 2, pending: [TWO] });
    // Only that one response: a later one older than what is shown is dropped again.
    fetchSuggestions.mockResolvedValueOnce(ok(pendingAt(1, [ONE])));
    await store.refreshSuggestions();
    expect(store.get().suggestions).toEqual({ status: 'ready', rev: 2, pending: [TWO] });
  });

  it('lets a hello reset the rule only once, not for every response after it', async () => {
    const { store, fetchSuggestions, live } = await readyWithSuggestions(7);
    fetchSuggestions.mockResolvedValueOnce(ok(pendingAt(3)));
    live().onHello(0);
    await settle();
    expect(store.get().suggestions.rev).toBe(3);

    fetchSuggestions.mockResolvedValueOnce(ok(pendingAt(2)));
    live().onSuggestion({ rev: 9, id: 'S9', journeyId: JOURNEY, status: 'pending' });
    await settle();

    expect(store.get().suggestions.rev).toBe(3);
  });

  it('stays the same object when a refetch finds exactly what it already holds', async () => {
    const { store, fetchSuggestions, live } = await readyWithSuggestions(4, [ONE, TWO]);
    const view = store.get();
    const calls: number[] = [];
    store.subscribe(() => calls.push(1));
    // New objects with the same content, as a second fetch over the wire would give.
    fetchSuggestions.mockResolvedValue(
      ok(pendingAt(4, [structuredClone(ONE), structuredClone(TWO)])),
    );

    await store.refreshSuggestions();
    live().onHello(0);
    await settle();

    expect(fetchSuggestions).toHaveBeenCalledTimes(2);
    expect(store.get()).toBe(view);
    expect(store.get().suggestions.pending[0]).toBe(ONE);
    expect(calls).toEqual([]);
  });

  it('is a new object when the list or its rev changes, and only then', async () => {
    const { store, fetchSuggestions } = await readyWithSuggestions(4, [ONE]);
    const before = store.get();

    fetchSuggestions.mockResolvedValueOnce(ok(pendingAt(5, [ONE])));
    await store.refreshSuggestions();
    const afterRev = store.get();
    expect(afterRev).not.toBe(before);
    expect(afterRev.suggestions.rev).toBe(5);

    fetchSuggestions.mockResolvedValueOnce(ok(pendingAt(5, [{ ...ONE, summary: ['Changed'] }])));
    await store.refreshSuggestions();
    expect(store.get()).not.toBe(afterRev);
    expect(store.get().suggestions.pending[0]?.summary).toEqual(['Changed']);
    expect(before.suggestions.pending[0]).toBe(ONE);
  });

  it('tells subscribers when the list changes', async () => {
    const { store, fetchSuggestions, live } = await readyWithSuggestions(0);
    const listener = vi.fn();
    store.subscribe(listener);
    fetchSuggestions.mockResolvedValueOnce(ok(pendingAt(1, [ONE])));

    live().onSuggestion({ rev: 1, id: ONE.id, journeyId: JOURNEY, status: 'pending' });
    await settle();

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('ignores a response that arrives after the store was stopped', async () => {
    const { store, fetchSuggestions } = setup();
    const late = deferred<ApiResult<SuggestionsResponse>>();
    fetchSuggestions.mockReturnValueOnce(late.promise);
    store.start();

    store.stop();
    const stoppedView = store.get();
    late.resolve(ok(pendingAt(9, [ONE])));
    await settle();

    expect(store.get()).toBe(stoppedView);
    expect(store.get().suggestions).toEqual({ status: 'loading', rev: 0, pending: [] });
  });

  it('ignores a failed response that arrives after the store was stopped', async () => {
    const { store, fetchSuggestions } = setup();
    const late = deferred<ApiResult<SuggestionsResponse>>();
    fetchSuggestions.mockReturnValueOnce(late.promise);
    store.start();

    store.stop();
    late.resolve(fail({ status: 0, code: 'NETWORK' }));
    await settle();

    expect(store.get().suggestions.status).toBe('loading');
    expect(store.get().lastError).toBeNull();
  });

  it('does not start the extra fetch it had queued when stopped', async () => {
    const { store, fetchSuggestions, live } = setup();
    const first = deferred<ApiResult<SuggestionsResponse>>();
    fetchSuggestions.mockReturnValueOnce(first.promise);
    store.start();
    live().onSuggestion({ rev: 1, id: 'S1', journeyId: JOURNEY, status: 'pending' });

    store.stop();
    first.resolve(ok(pendingAt(1)));
    await settle();

    expect(fetchSuggestions).toHaveBeenCalledTimes(1);
  });

  it('fetches again after a stop and a start, and ignores the first start’s late response', async () => {
    const { store, fetchSuggestions } = setup();
    const first = deferred<ApiResult<SuggestionsResponse>>();
    const second = deferred<ApiResult<SuggestionsResponse>>();
    fetchSuggestions.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    store.start();
    store.stop();
    store.start();
    expect(fetchSuggestions).toHaveBeenCalledTimes(2);

    first.resolve(ok(pendingAt(3, [ONE])));
    await settle();
    expect(store.get().suggestions.status).toBe('loading');
    second.resolve(ok(pendingAt(8, [TWO])));
    await settle();

    expect(store.get().suggestions).toEqual({ status: 'ready', rev: 8, pending: [TWO] });
    expect(fetchSuggestions).toHaveBeenCalledTimes(2);
  });
});

describe('accepting and rejecting suggestions', () => {
  const ONE = makeSuggestion('01ONE');
  const TWO = makeSuggestion('01TWO');
  const ACCEPTED: AcceptResponse = {
    suggestion: { ...ONE, status: 'partly' },
    writes: [written(6, JOURNEY, CAN_UNDO)],
  };
  const REJECTED: RejectResponse = { suggestion: { ...ONE, status: 'rejected' } };

  it('counts an accept as pending while it is in flight', async () => {
    const { store, acceptSuggestion } = await readyWithSuggestions(1, [ONE]);
    const reply = deferred<ApiResult<AcceptResponse>>();
    acceptSuggestion.mockReturnValueOnce(reply.promise);
    const pendingCounts: number[] = [];
    store.subscribe(() => pendingCounts.push(store.get().pending));

    const accepting = store.acceptSuggestion(ONE.id, [0]);
    expect(store.get().pending).toBe(1);
    reply.resolve(ok(ACCEPTED));
    await accepting;

    expect(store.get().pending).toBe(0);
    expect(pendingCounts[0]).toBe(1);
    expect(pendingCounts.at(-1)).toBe(0);
  });

  it('counts a reject as pending while it is in flight', async () => {
    const { store, rejectSuggestion } = await readyWithSuggestions(1, [ONE]);
    const reply = deferred<ApiResult<RejectResponse>>();
    rejectSuggestion.mockReturnValueOnce(reply.promise);

    const rejecting = store.rejectSuggestion(ONE.id);
    expect(store.get().pending).toBe(1);
    reply.resolve(ok(REJECTED));
    await rejecting;

    expect(store.get().pending).toBe(0);
  });

  it('counts overlapping writes, decisions and sends alike', async () => {
    const { store, acceptSuggestion, rejectSuggestion, postCommands } = await readyWithSuggestions(
      1,
      [ONE, TWO],
    );
    const accepted = deferred<ApiResult<AcceptResponse>>();
    const rejected = deferred<ApiResult<RejectResponse>>();
    const sent = deferred<ApiResult<WriteResponse>>();
    acceptSuggestion.mockReturnValueOnce(accepted.promise);
    rejectSuggestion.mockReturnValueOnce(rejected.promise);
    postCommands.mockReturnValueOnce(sent.promise);

    const accepting = store.acceptSuggestion(ONE.id, [0]);
    const rejecting = store.rejectSuggestion(TWO.id);
    const sending = store.send(JOURNEY, COMMANDS);
    expect(store.get().pending).toBe(3);
    accepted.resolve(ok(ACCEPTED));
    await accepting;
    expect(store.get().pending).toBe(2);
    rejected.resolve(ok({ suggestion: { ...TWO, status: 'rejected' } }));
    await rejecting;
    expect(store.get().pending).toBe(1);
    sent.resolve(ok(written(7, JOURNEY, CAN_UNDO)));
    await sending;

    expect(store.get().pending).toBe(0);
  });

  it('sends the id and the lines to the server and returns its result as it is', async () => {
    const { store, acceptSuggestion, rejectSuggestion } = await readyWithSuggestions(1, [ONE]);
    const accepted = ok(ACCEPTED);
    const rejected = ok(REJECTED);
    acceptSuggestion.mockResolvedValueOnce(accepted);
    rejectSuggestion.mockResolvedValueOnce(rejected);

    expect(await store.acceptSuggestion(ONE.id, [0, 2])).toBe(accepted);
    expect(acceptSuggestion).toHaveBeenCalledTimes(1);
    expect(acceptSuggestion).toHaveBeenCalledWith(ONE.id, [0, 2]);
    expect(await store.rejectSuggestion(ONE.id)).toBe(rejected);
    expect(rejectSuggestion).toHaveBeenCalledTimes(1);
    expect(rejectSuggestion).toHaveBeenCalledWith(ONE.id);
  });

  it('refetches the state and the list after a success, and shows what they hold', async () => {
    const { store, acceptSuggestion, fetchState, fetchSuggestions } = await readyWithSuggestions(
      4,
      [ONE, TWO],
    );
    const afterAccept = emptyWorkspace();
    acceptSuggestion.mockResolvedValueOnce(ok(ACCEPTED));
    fetchState.mockResolvedValueOnce(ok(stateAt(6, afterAccept)));
    fetchSuggestions.mockResolvedValueOnce(ok(pendingAt(5, [TWO])));

    await store.acceptSuggestion(ONE.id, [0]);

    expect(fetchState).toHaveBeenCalledTimes(1);
    expect(fetchSuggestions).toHaveBeenCalledTimes(1);
    expect(store.get()).toMatchObject({ seq: 6, pending: 0, lastError: null });
    expect(store.get().state).toBe(afterAccept);
    expect(store.get().suggestions).toEqual({ status: 'ready', rev: 5, pending: [TWO] });
  });

  it('refetches both after a reject too', async () => {
    const { store, rejectSuggestion, fetchState, fetchSuggestions } = await readyWithSuggestions(
      4,
      [ONE, TWO],
    );
    rejectSuggestion.mockResolvedValueOnce(ok(REJECTED));
    fetchSuggestions.mockResolvedValueOnce(ok(pendingAt(5, [TWO])));

    await store.rejectSuggestion(ONE.id);

    expect(fetchState).toHaveBeenCalledTimes(1);
    expect(fetchSuggestions).toHaveBeenCalledTimes(1);
    expect(store.get().suggestions).toEqual({ status: 'ready', rev: 5, pending: [TWO] });
  });

  it('resolves only once both the state and the list have been fetched again', async () => {
    const { store, acceptSuggestion, fetchState, fetchSuggestions } = await readyWithSuggestions(
      1,
      [ONE],
    );
    const stateRefetch = deferred<ApiResult<StateResponse>>();
    const listRefetch = deferred<ApiResult<SuggestionsResponse>>();
    acceptSuggestion.mockResolvedValueOnce(ok(ACCEPTED));
    fetchState.mockReturnValueOnce(stateRefetch.promise);
    fetchSuggestions.mockReturnValueOnce(listRefetch.promise);
    let resolved = false;

    const accepting = store.acceptSuggestion(ONE.id, [0]).then((result) => {
      resolved = true;
      return result;
    });
    await settle();
    // The accept is done, and so is the pending count; the caller still waits for both fetches.
    expect(store.get().pending).toBe(0);
    expect(fetchState).toHaveBeenCalledTimes(1);
    expect(fetchSuggestions).toHaveBeenCalledTimes(1);
    expect(resolved).toBe(false);

    stateRefetch.resolve(ok(stateAt(6)));
    await settle();
    expect(resolved).toBe(false);

    listRefetch.resolve(ok(pendingAt(2)));
    await accepting;
    expect(resolved).toBe(true);
    expect(store.get().seq).toBe(6);
    expect(store.get().suggestions.rev).toBe(2);
  });

  it('does not resolve on the list alone either', async () => {
    const { store, rejectSuggestion, fetchState, fetchSuggestions } = await readyWithSuggestions(
      1,
      [ONE],
    );
    const stateRefetch = deferred<ApiResult<StateResponse>>();
    rejectSuggestion.mockResolvedValueOnce(ok(REJECTED));
    fetchState.mockReturnValueOnce(stateRefetch.promise);
    fetchSuggestions.mockResolvedValueOnce(ok(pendingAt(2)));
    let resolved = false;

    const rejecting = store.rejectSuggestion(ONE.id).then((result) => {
      resolved = true;
      return result;
    });
    await settle();
    expect(store.get().suggestions.rev).toBe(2);
    expect(resolved).toBe(false);

    stateRefetch.resolve(ok(stateAt(2)));
    await rejecting;
    expect(resolved).toBe(true);
  });

  it('waits for the extra fetches when events arrived during the ones it asked for', async () => {
    const { store, acceptSuggestion, fetchState, fetchSuggestions, live } =
      await readyWithSuggestions(1, [ONE]);
    const firstList = deferred<ApiResult<SuggestionsResponse>>();
    const secondList = deferred<ApiResult<SuggestionsResponse>>();
    acceptSuggestion.mockResolvedValueOnce(ok(ACCEPTED));
    fetchSuggestions.mockReturnValueOnce(firstList.promise).mockReturnValueOnce(secondList.promise);
    fetchState.mockResolvedValue(ok(stateAt(6)));
    let resolved = false;

    const accepting = store.acceptSuggestion(ONE.id, [0]).then(() => {
      resolved = true;
    });
    await settle();
    live().onSuggestion({ rev: 2, id: ONE.id, journeyId: JOURNEY, status: 'partly' });
    firstList.resolve(ok(pendingAt(2)));
    await settle();
    expect(fetchSuggestions).toHaveBeenCalledTimes(2);
    expect(resolved).toBe(false);

    secondList.resolve(ok(pendingAt(2)));
    await accepting;
    expect(resolved).toBe(true);
  });

  it('clears lastError on success', async () => {
    const { store, acceptSuggestion, rejectSuggestion } = await readyWithSuggestions(1, [ONE]);
    acceptSuggestion.mockResolvedValueOnce(fail());
    await store.acceptSuggestion(ONE.id, [0]);
    expect(store.get().lastError).not.toBeNull();
    acceptSuggestion.mockResolvedValueOnce(ok(ACCEPTED));

    await store.acceptSuggestion(ONE.id, [0]);
    expect(store.get().lastError).toBeNull();

    rejectSuggestion.mockResolvedValueOnce(fail());
    await store.rejectSuggestion(ONE.id);
    expect(store.get().lastError).not.toBeNull();
    rejectSuggestion.mockResolvedValueOnce(ok(REJECTED));

    await store.rejectSuggestion(ONE.id);
    expect(store.get().lastError).toBeNull();
  });

  it('sets lastError on a failed accept, returns the result and fetches nothing', async () => {
    const { store, acceptSuggestion, fetchState, fetchSuggestions } = await readyWithSuggestions(
      1,
      [ONE],
    );
    const failure = fail({
      status: 422,
      code: 'INVALID_COMMAND',
      message: "Line 2 ('Add a lane') can't be applied now. Untick it, or tick the lines it needs.",
      index: 1,
    });
    acceptSuggestion.mockResolvedValueOnce(failure);
    const shown = store.get().suggestions;

    const result = await store.acceptSuggestion(ONE.id, [0, 1]);

    expect(result).toBe(failure);
    expect(store.get().lastError).toEqual(failure.error);
    expect(store.get()).toMatchObject({ pending: 0, status: 'ready', seq: 0 });
    expect(store.get().suggestions).toBe(shown);
    expect(fetchState).not.toHaveBeenCalled();
    expect(fetchSuggestions).not.toHaveBeenCalled();
  });

  it('sets lastError on a failed reject, such as a suggestion that is no longer pending', async () => {
    const { store, rejectSuggestion, fetchState, fetchSuggestions } = await readyWithSuggestions(
      1,
      [ONE],
    );
    const failure = fail({
      status: 409,
      code: 'NOT_PENDING',
      message: 'This suggestion was already accepted.',
    });
    rejectSuggestion.mockResolvedValueOnce(failure);

    const result = await store.rejectSuggestion(ONE.id);

    expect(result).toBe(failure);
    expect(store.get().lastError).toEqual(failure.error);
    expect(store.get().pending).toBe(0);
    expect(fetchState).not.toHaveBeenCalled();
    expect(fetchSuggestions).not.toHaveBeenCalled();
  });

  it('records a network failure the same way', async () => {
    const { store, acceptSuggestion } = await readyWithSuggestions(1, [ONE]);
    const failure = fail({ status: 0, code: 'NETWORK', message: "Can't reach the local server." });
    acceptSuggestion.mockResolvedValueOnce(failure);

    const result = await store.acceptSuggestion(ONE.id, [0]);

    expect(result).toBe(failure);
    expect(store.get().lastError?.code).toBe('NETWORK');
    expect(store.get().pending).toBe(0);
  });

  it('still returns the result when the fetches after a success fail', async () => {
    const { store, acceptSuggestion, fetchState, fetchSuggestions } = await readyWithSuggestions(
      1,
      [ONE],
    );
    const accepted = ok(ACCEPTED);
    acceptSuggestion.mockResolvedValueOnce(accepted);
    fetchState.mockResolvedValueOnce(fail({ status: 0, code: 'NETWORK' }));
    fetchSuggestions.mockResolvedValueOnce(fail({ status: 0, code: 'NETWORK' }));

    const result = await store.acceptSuggestion(ONE.id, [0]);

    expect(result).toBe(accepted);
    expect(store.get().lastError?.code).toBe('NETWORK');
    expect(store.get().suggestions.status).toBe('ready');
    expect(store.get().pending).toBe(0);
  });

  it('ignores a response that arrives after the store was stopped, but still returns it and settles pending', async () => {
    const { store, acceptSuggestion, fetchState, fetchSuggestions } = await readyWithSuggestions(
      1,
      [ONE],
    );
    const reply = deferred<ApiResult<AcceptResponse>>();
    acceptSuggestion.mockReturnValueOnce(reply.promise);
    const accepting = store.acceptSuggestion(ONE.id, [0]);
    expect(store.get().pending).toBe(1);

    store.stop();
    const response = ok(ACCEPTED);
    reply.resolve(response);
    const result = await accepting;

    expect(result).toBe(response);
    expect(store.get().pending).toBe(0);
    expect(fetchState).not.toHaveBeenCalled();
    expect(fetchSuggestions).not.toHaveBeenCalled();
  });

  it('ignores a failed decision that arrives after the store was stopped', async () => {
    const { store, rejectSuggestion } = await readyWithSuggestions(1, [ONE]);
    const reply = deferred<ApiResult<RejectResponse>>();
    rejectSuggestion.mockReturnValueOnce(reply.promise);
    const rejecting = store.rejectSuggestion(ONE.id);

    store.stop();
    reply.resolve(fail());
    await rejecting;

    expect(store.get().lastError).toBeNull();
    expect(store.get().pending).toBe(0);
  });
});

describe('branches', () => {
  const ONE = makeBranch('01ONE');
  const TWO = makeBranch('01TWO', { status: 'shared', createdAt: '2026-10-19T11:00:00.000Z' });

  it('fetches the branches on start with no filter, and shows them once they arrive', async () => {
    const { store, fetchBranches } = setup();
    const first = deferred<ApiResult<BranchesResponse>>();
    fetchBranches.mockReturnValueOnce(first.promise);

    store.start();
    expect(fetchBranches).toHaveBeenCalledTimes(1);
    expect(fetchBranches).toHaveBeenCalledWith();
    expect(store.get().branches).toEqual({ status: 'loading', rev: 0, list: [] });
    first.resolve(ok(branchesAt(3, [ONE, TWO])));
    await settle();

    expect(store.get().branches).toEqual({ status: 'ready', rev: 3, list: [ONE, TWO] });
    expect(store.get().branches.list[0]).toBe(ONE);
    expect(store.get().lastError).toBeNull();
  });

  it('keeps the state, the suggestions and the branches apart: none waits for or changes another', async () => {
    const { store, fetchState, fetchSuggestions, fetchBranches } = setup();
    const state = deferred<ApiResult<StateResponse>>();
    fetchState.mockReturnValueOnce(state.promise);
    fetchSuggestions.mockResolvedValueOnce(ok(pendingAt(6, [makeSuggestion('01S')])));
    fetchBranches.mockResolvedValueOnce(ok(branchesAt(1, [ONE])));

    store.start();
    await settle();
    expect(store.get()).toMatchObject({ status: 'loading', seq: 0 });
    expect(store.get().branches.status).toBe('ready');
    expect(store.get().suggestions.rev).toBe(6);

    state.resolve(ok(stateAt(8)));
    await settle();
    expect(store.get()).toMatchObject({ status: 'ready', seq: 8 });
    expect(store.get().branches).toEqual({ status: 'ready', rev: 1, list: [ONE] });
    expect(store.get().suggestions.pending).toHaveLength(1);
  });

  it('becomes error when the first fetch fails, with the error in lastError', async () => {
    const { store, fetchBranches } = setup();
    const error = fail({ status: 0, code: 'NETWORK', message: "Can't reach the local server." });
    fetchBranches.mockResolvedValueOnce(error);

    store.start();
    await settle();

    expect(store.get().branches).toEqual({ status: 'error', rev: 0, list: [] });
    expect(store.get().lastError).toEqual(error.error);
    // The state and the suggestions are fetched on their own: a failed list doesn't spoil them.
    expect(store.get().status).toBe('ready');
    expect(store.get().suggestions.status).toBe('ready');
  });

  it('recovers from error with the next successful fetch, and clears lastError', async () => {
    const { store, fetchBranches } = setup();
    fetchBranches.mockResolvedValueOnce(fail({ status: 500, code: 'INTERNAL' }));
    store.start();
    await settle();
    expect(store.get().branches.status).toBe('error');

    fetchBranches.mockResolvedValueOnce(ok(branchesAt(2, [ONE])));
    await store.refreshBranches();

    expect(store.get().branches).toEqual({ status: 'ready', rev: 2, list: [ONE] });
    expect(store.get().lastError).toBeNull();
  });

  it('does not hide a failed state fetch behind a list that loaded', async () => {
    const { store, fetchState, fetchBranches } = setup();
    const error = fail({ status: 500, code: 'INTERNAL', message: 'Something broke.' });
    fetchState.mockResolvedValueOnce(error);
    fetchBranches.mockResolvedValueOnce(ok(branchesAt(1, [ONE])));

    store.start();
    await settle();

    expect(store.get()).toMatchObject({ status: 'error' });
    expect(store.get().branches.status).toBe('ready');
    expect(store.get().lastError).toEqual(error.error);
    // Nor does a later good answer from the list take the state's error back.
    await store.refreshBranches();
    expect(store.get().lastError).toEqual(error.error);
  });

  it('does not hide a failed write behind a list that loads', async () => {
    const { store, postCommands } = await readyWithBranches(1, [ONE]);
    postCommands.mockResolvedValueOnce(fail({ code: 'NOT_FOUND', message: 'There is no stage.' }));
    await store.send(JOURNEY, COMMANDS);

    await store.refreshBranches();

    expect(store.get().lastError?.code).toBe('NOT_FOUND');
  });

  it('keeps its error and the suggestions’ apart: a good answer from one takes back only its own', async () => {
    const { store, fetchSuggestions, fetchBranches } = setup();
    fetchSuggestions.mockResolvedValueOnce(fail({ status: 500, code: 'SUGGESTIONS_DOWN' }));
    store.start();
    await settle();
    expect(store.get().lastError?.code).toBe('SUGGESTIONS_DOWN');

    // The branches list loads fine, and must not clear the suggestions' error.
    await store.refreshBranches();
    expect(store.get().lastError?.code).toBe('SUGGESTIONS_DOWN');

    // And a failed branches fetch replaces it; the suggestions loading then must not clear that.
    fetchBranches.mockResolvedValueOnce(fail({ status: 500, code: 'BRANCHES_DOWN' }));
    await store.refreshBranches();
    expect(store.get().lastError?.code).toBe('BRANCHES_DOWN');
    await store.refreshSuggestions();
    expect(store.get().lastError?.code).toBe('BRANCHES_DOWN');
    await store.refreshBranches();
    expect(store.get().lastError).toBeNull();
  });

  it('stays error, as the same object, while the fetches keep failing', async () => {
    const { store, fetchBranches } = setup();
    fetchBranches.mockResolvedValue(fail({ status: 0, code: 'NETWORK' }));
    store.start();
    await settle();
    const { branches } = store.get();

    await store.refreshBranches();

    expect(store.get().branches).toBe(branches);
    expect(store.get().branches.status).toBe('error');
  });

  it('keeps ready and the list when a later fetch fails, and sets lastError', async () => {
    const { store, fetchBranches } = await readyWithBranches(4, [ONE]);
    const shown = store.get().branches;
    const error = fail({ status: 500, code: 'INTERNAL', message: 'Something broke.' });
    fetchBranches.mockResolvedValueOnce(error);

    await store.refreshBranches();

    expect(store.get().branches).toBe(shown);
    expect(store.get().branches.status).toBe('ready');
    expect(store.get().lastError).toEqual(error.error);
  });

  it('refetches on every hello, whether or not its seq matches the state’s', async () => {
    const { fetchState, fetchSuggestions, fetchBranches, live } = await readyWithBranches(4);

    live().onHello(0);
    await settle();
    expect(fetchBranches).toHaveBeenCalledTimes(1);
    expect(fetchBranches).toHaveBeenLastCalledWith();
    // The state's seq is 0, the same as the hello's: only the lists are fetched again.
    expect(fetchState).not.toHaveBeenCalled();
    expect(fetchSuggestions).toHaveBeenCalledTimes(1);

    live().onHello(12);
    await settle();
    expect(fetchBranches).toHaveBeenCalledTimes(2);
    expect(fetchState).toHaveBeenCalledTimes(1);
  });

  it('refetches on a branch event with a rev above the current one', async () => {
    const { store, fetchBranches, live } = await readyWithBranches(4);
    fetchBranches.mockResolvedValueOnce(ok(branchesAt(5, [ONE])));

    live().onBranch({ rev: 5, id: ONE.id, journeyId: JOURNEY, status: 'pending' });
    await settle();

    expect(fetchBranches).toHaveBeenCalledTimes(1);
    expect(fetchBranches).toHaveBeenCalledWith();
    expect(store.get().branches).toEqual({ status: 'ready', rev: 5, list: [ONE] });
  });

  it('refetches on a branch event for a discarded branch, and the list loses it', async () => {
    const { store, fetchBranches, live } = await readyWithBranches(4, [ONE, TWO]);
    fetchBranches.mockResolvedValueOnce(ok(branchesAt(5, [TWO])));

    live().onBranch({ rev: 5, id: ONE.id, journeyId: JOURNEY, status: 'discarded' });
    await settle();

    expect(fetchBranches).toHaveBeenCalledTimes(1);
    expect(store.get().branches).toEqual({ status: 'ready', rev: 5, list: [TWO] });
  });

  it('does not refetch on a branch event with a rev equal to or below the current one', async () => {
    const { fetchBranches, live } = await readyWithBranches(4, [ONE]);

    live().onBranch({ rev: 4, id: ONE.id, journeyId: JOURNEY, status: 'pending' });
    live().onBranch({ rev: 2, id: ONE.id, journeyId: JOURNEY, status: 'pending' });
    live().onBranch({ rev: 0, id: ONE.id, journeyId: JOURNEY, status: 'discarded' });
    await settle();

    expect(fetchBranches).not.toHaveBeenCalled();
  });

  it('fetches neither the state nor the suggestions for a branch event', async () => {
    const { fetchState, fetchSuggestions, live } = await readyWithBranches(4);

    live().onBranch({ rev: 5, id: 'B', journeyId: JOURNEY, status: 'shared' });
    await settle();

    expect(fetchState).not.toHaveBeenCalled();
    expect(fetchSuggestions).not.toHaveBeenCalled();
  });

  it('does not fetch the branches for a suggestion event or a change', async () => {
    const { fetchBranches, live } = await readyWithBranches(4);

    live().onSuggestion({ rev: 9, id: 'S', journeyId: JOURNEY, status: 'pending' });
    live().onChange({ seq: 9, journeyId: JOURNEY, kind: 'do' });
    await settle();

    expect(fetchBranches).not.toHaveBeenCalled();
  });

  it('coalesces any number of triggers during one fetch into exactly one more', async () => {
    const { store, fetchBranches, live } = setup();
    const first = deferred<ApiResult<BranchesResponse>>();
    const second = deferred<ApiResult<BranchesResponse>>();
    fetchBranches.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    store.start();
    expect(fetchBranches).toHaveBeenCalledTimes(1);
    for (const rev of [1, 2, 3]) {
      live().onBranch({ rev, id: `B${rev}`, journeyId: JOURNEY, status: 'draft' });
    }
    live().onHello(0);
    void store.refreshBranches();
    void store.refreshBranches();
    expect(fetchBranches).toHaveBeenCalledTimes(1);

    first.resolve(ok(branchesAt(1, [ONE])));
    await settle();
    expect(fetchBranches).toHaveBeenCalledTimes(2);

    second.resolve(ok(branchesAt(3, [ONE, TWO])));
    await settle();
    expect(fetchBranches).toHaveBeenCalledTimes(2);
    expect(store.get().branches).toEqual({ status: 'ready', rev: 3, list: [ONE, TWO] });
  });

  it('makes exactly one more fetch for three triggers, and nothing for none', async () => {
    const { store, fetchBranches, live } = await readyWithBranches(0);
    const first = deferred<ApiResult<BranchesResponse>>();
    const second = deferred<ApiResult<BranchesResponse>>();
    fetchBranches.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    void store.refreshBranches();
    live().onBranch({ rev: 1, id: 'B1', journeyId: JOURNEY, status: 'draft' });
    live().onBranch({ rev: 2, id: 'B2', journeyId: JOURNEY, status: 'draft' });
    live().onBranch({ rev: 3, id: 'B3', journeyId: JOURNEY, status: 'draft' });
    first.resolve(ok(branchesAt(1)));
    await settle();
    second.resolve(ok(branchesAt(3)));
    await settle();

    expect(fetchBranches).toHaveBeenCalledTimes(2);
    expect(store.get().branches.rev).toBe(3);
  });

  it('starts another extra fetch for triggers that arrive during the extra one', async () => {
    const { store, fetchBranches, live } = setup();
    const first = deferred<ApiResult<BranchesResponse>>();
    const second = deferred<ApiResult<BranchesResponse>>();
    const third = deferred<ApiResult<BranchesResponse>>();
    fetchBranches
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(third.promise);
    store.start();
    live().onBranch({ rev: 1, id: 'B1', journeyId: JOURNEY, status: 'draft' });

    first.resolve(ok(branchesAt(1)));
    await settle();
    expect(fetchBranches).toHaveBeenCalledTimes(2);
    live().onBranch({ rev: 2, id: 'B2', journeyId: JOURNEY, status: 'draft' });
    live().onBranch({ rev: 3, id: 'B3', journeyId: JOURNEY, status: 'draft' });
    second.resolve(ok(branchesAt(1)));
    await settle();
    expect(fetchBranches).toHaveBeenCalledTimes(3);

    third.resolve(ok(branchesAt(3)));
    await settle();
    expect(fetchBranches).toHaveBeenCalledTimes(3);
    expect(store.get().branches.rev).toBe(3);
  });

  it('resolves a refresh asked for during a fetch only after the extra fetch', async () => {
    const { store, fetchBranches } = setup();
    const first = deferred<ApiResult<BranchesResponse>>();
    const second = deferred<ApiResult<BranchesResponse>>();
    fetchBranches.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    store.start();
    let done = false;
    void store.refreshBranches().then(() => {
      done = true;
    });

    first.resolve(ok(branchesAt(1)));
    await settle();
    expect(done).toBe(false);

    second.resolve(ok(branchesAt(2)));
    await settle();
    expect(done).toBe(true);
  });

  it('fetches again for a trigger once the chain has finished', async () => {
    const { store, fetchBranches, live } = await readyWithBranches(1);
    fetchBranches.mockResolvedValueOnce(ok(branchesAt(2)));
    live().onBranch({ rev: 2, id: 'B2', journeyId: JOURNEY, status: 'draft' });
    await settle();
    expect(fetchBranches).toHaveBeenCalledTimes(1);

    live().onBranch({ rev: 3, id: 'B3', journeyId: JOURNEY, status: 'draft' });
    await settle();

    expect(fetchBranches).toHaveBeenCalledTimes(2);
    expect(store.get().branches.status).toBe('ready');
  });

  it('coalesces the state, the suggestions and the branches apart: one of each for a burst of triggers', async () => {
    const { store, fetchState, fetchSuggestions, fetchBranches, live } = setup();
    const stateFirst = deferred<ApiResult<StateResponse>>();
    const listFirst = deferred<ApiResult<SuggestionsResponse>>();
    const branchesFirst = deferred<ApiResult<BranchesResponse>>();
    fetchState.mockReturnValueOnce(stateFirst.promise);
    fetchSuggestions.mockReturnValueOnce(listFirst.promise);
    fetchBranches.mockReturnValueOnce(branchesFirst.promise);
    store.start();

    live().onHello(9);
    live().onChange({ seq: 1, journeyId: null, kind: 'do' });
    live().onSuggestion({ rev: 1, id: 'S1', journeyId: JOURNEY, status: 'pending' });
    live().onBranch({ rev: 1, id: 'B1', journeyId: JOURNEY, status: 'draft' });
    stateFirst.resolve(ok(stateAt(1)));
    listFirst.resolve(ok(pendingAt(1)));
    branchesFirst.resolve(ok(branchesAt(1)));
    await settle();

    expect(fetchState).toHaveBeenCalledTimes(2);
    expect(fetchSuggestions).toHaveBeenCalledTimes(2);
    expect(fetchBranches).toHaveBeenCalledTimes(2);
  });

  it('drops a response whose rev is below the current one', async () => {
    const { store, fetchBranches } = await readyWithBranches(7, [ONE]);
    const view = store.get();
    fetchBranches.mockResolvedValueOnce(ok(branchesAt(5, [TWO])));

    await store.refreshBranches();

    expect(store.get().branches).toEqual({ status: 'ready', rev: 7, list: [ONE] });
    expect(store.get()).toBe(view);
  });

  it('clears an old error when it drops an older response, as the state does', async () => {
    const { store, fetchBranches } = await readyWithBranches(7, [ONE]);
    fetchBranches.mockResolvedValueOnce(fail({ status: 500, code: 'INTERNAL' }));
    await store.refreshBranches();
    expect(store.get().lastError).not.toBeNull();
    fetchBranches.mockResolvedValueOnce(ok(branchesAt(5, [TWO])));

    await store.refreshBranches();

    expect(store.get().lastError).toBeNull();
    expect(store.get().branches.rev).toBe(7);
  });

  it('takes a response with the same rev, and a newer one', async () => {
    const { store, fetchBranches } = await readyWithBranches(7, [ONE]);

    fetchBranches.mockResolvedValueOnce(ok(branchesAt(7, [TWO])));
    await store.refreshBranches();
    expect(store.get().branches).toEqual({ status: 'ready', rev: 7, list: [TWO] });

    fetchBranches.mockResolvedValueOnce(ok(branchesAt(8, [])));
    await store.refreshBranches();
    expect(store.get().branches).toEqual({ status: 'ready', rev: 8, list: [] });
  });

  it('takes the server’s list after a hello even when its rev is lower, as its table may have been reset', async () => {
    const { store, fetchBranches, live } = await readyWithBranches(7, [ONE]);
    fetchBranches.mockResolvedValueOnce(ok(branchesAt(2, [TWO])));

    live().onHello(0);
    await settle();

    expect(store.get().branches).toEqual({ status: 'ready', rev: 2, list: [TWO] });
    // Only that one response: a later one older than what is shown is dropped again.
    fetchBranches.mockResolvedValueOnce(ok(branchesAt(1, [ONE])));
    await store.refreshBranches();
    expect(store.get().branches).toEqual({ status: 'ready', rev: 2, list: [TWO] });
  });

  it('lets a hello reset the rule only once, not for every response after it', async () => {
    const { store, fetchBranches, live } = await readyWithBranches(7);
    fetchBranches.mockResolvedValueOnce(ok(branchesAt(3)));
    live().onHello(0);
    await settle();
    expect(store.get().branches.rev).toBe(3);

    fetchBranches.mockResolvedValueOnce(ok(branchesAt(2)));
    live().onBranch({ rev: 9, id: 'B9', journeyId: JOURNEY, status: 'draft' });
    await settle();

    expect(store.get().branches.rev).toBe(3);
  });

  it('keeps the branches’ reset rule apart from the suggestions’', async () => {
    const { store, fetchSuggestions, fetchBranches, live } = await readyWithBranches(7, [ONE]);
    // A hello lets both lists take a lower rev; each rule is used up by its own list's answer.
    fetchSuggestions.mockResolvedValueOnce(ok(pendingAt(0)));
    fetchBranches.mockResolvedValueOnce(ok(branchesAt(2, [TWO])));
    live().onHello(0);
    await settle();
    expect(store.get().branches.rev).toBe(2);

    fetchSuggestions.mockResolvedValueOnce(ok(pendingAt(0)));
    fetchBranches.mockResolvedValueOnce(ok(branchesAt(1, [ONE])));
    await store.refreshSuggestions();
    await store.refreshBranches();

    expect(store.get().branches).toEqual({ status: 'ready', rev: 2, list: [TWO] });
  });

  it('stays the same object when a refetch finds exactly what it already holds', async () => {
    const { store, fetchBranches, live } = await readyWithBranches(4, [ONE, TWO]);
    const view = store.get();
    const calls: number[] = [];
    store.subscribe(() => calls.push(1));
    // New objects with the same content, as a second fetch over the wire would give.
    fetchBranches.mockResolvedValue(
      ok(branchesAt(4, [structuredClone(ONE), structuredClone(TWO)])),
    );

    await store.refreshBranches();
    live().onHello(0);
    await settle();

    expect(fetchBranches).toHaveBeenCalledTimes(2);
    expect(store.get()).toBe(view);
    expect(store.get().branches.list[0]).toBe(ONE);
    expect(calls).toEqual([]);
  });

  it('is a new object when the list or its rev changes, and only then', async () => {
    const { store, fetchBranches } = await readyWithBranches(4, [ONE]);
    const before = store.get();

    fetchBranches.mockResolvedValueOnce(ok(branchesAt(5, [ONE])));
    await store.refreshBranches();
    const afterRev = store.get();
    expect(afterRev).not.toBe(before);
    expect(afterRev.branches.rev).toBe(5);

    fetchBranches.mockResolvedValueOnce(ok(branchesAt(5, [{ ...ONE, status: 'draft' }])));
    await store.refreshBranches();
    expect(store.get()).not.toBe(afterRev);
    expect(store.get().branches.list[0]?.status).toBe('draft');
    expect(before.branches.list[0]).toBe(ONE);
  });

  it('tells subscribers when the list changes', async () => {
    const { store, fetchBranches, live } = await readyWithBranches(0);
    const listener = vi.fn();
    store.subscribe(listener);
    fetchBranches.mockResolvedValueOnce(ok(branchesAt(1, [ONE])));

    live().onBranch({ rev: 1, id: ONE.id, journeyId: JOURNEY, status: 'pending' });
    await settle();

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('ignores a response that arrives after the store was stopped', async () => {
    const { store, fetchBranches } = setup();
    const late = deferred<ApiResult<BranchesResponse>>();
    fetchBranches.mockReturnValueOnce(late.promise);
    store.start();

    store.stop();
    const stoppedView = store.get();
    late.resolve(ok(branchesAt(9, [ONE])));
    await settle();

    expect(store.get()).toBe(stoppedView);
    expect(store.get().branches).toEqual({ status: 'loading', rev: 0, list: [] });
  });

  it('ignores a failed response that arrives after the store was stopped', async () => {
    const { store, fetchBranches } = setup();
    const late = deferred<ApiResult<BranchesResponse>>();
    fetchBranches.mockReturnValueOnce(late.promise);
    store.start();

    store.stop();
    late.resolve(fail({ status: 0, code: 'NETWORK' }));
    await settle();

    expect(store.get().branches.status).toBe('loading');
    expect(store.get().lastError).toBeNull();
  });

  it('does not start the extra fetch it had queued when stopped', async () => {
    const { store, fetchBranches, live } = setup();
    const first = deferred<ApiResult<BranchesResponse>>();
    fetchBranches.mockReturnValueOnce(first.promise);
    store.start();
    live().onBranch({ rev: 1, id: 'B1', journeyId: JOURNEY, status: 'draft' });

    store.stop();
    first.resolve(ok(branchesAt(1)));
    await settle();

    expect(fetchBranches).toHaveBeenCalledTimes(1);
  });

  it('fetches again after a stop and a start, and ignores the first start’s late response', async () => {
    const { store, fetchBranches } = setup();
    const first = deferred<ApiResult<BranchesResponse>>();
    const second = deferred<ApiResult<BranchesResponse>>();
    fetchBranches.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    store.start();
    store.stop();
    store.start();
    expect(fetchBranches).toHaveBeenCalledTimes(2);

    first.resolve(ok(branchesAt(3, [ONE])));
    await settle();
    expect(store.get().branches.status).toBe('loading');
    second.resolve(ok(branchesAt(8, [TWO])));
    await settle();

    expect(store.get().branches).toEqual({ status: 'ready', rev: 8, list: [TWO] });
    expect(fetchBranches).toHaveBeenCalledTimes(2);
  });
});

type Harness = ReturnType<typeof setup>;

/** The two ways a test arms a fake dependency with the answer to its next call. */
interface Armable<T> {
  mockResolvedValueOnce(value: ApiResult<T>): unknown;
  mockReturnValueOnce(value: Promise<ApiResult<T>>): unknown;
}

interface BranchActionSpec<T> {
  /** The client function the action calls, from the harness. */
  dep: (harness: Harness) => Armable<T>;
  /** Runs the store's action with its arguments. */
  run: (store: WorkspaceStore) => Promise<ApiResult<T>>;
  /** What the client function should be called with. */
  args: unknown[];
  /** What the server answers on success. */
  success: T;
}

/**
 * The tests every change to a branch passes, which mirror accepting and rejecting suggestions:
 * pending while in flight, the branches refetched before it resolves, `lastError` on failure.
 */
function describeBranchAction<T>(name: string, spec: BranchActionSpec<T>): void {
  describe(name, () => {
    const ONE = makeBranch('01ONE');
    const TWO = makeBranch('01TWO', { status: 'draft' });

    it('counts as pending while it is in flight', async () => {
      const harness = await readyWithBranches(1, [ONE]);
      const reply = deferred<ApiResult<T>>();
      spec.dep(harness).mockReturnValueOnce(reply.promise);
      const pendingCounts: number[] = [];
      harness.store.subscribe(() => pendingCounts.push(harness.store.get().pending));

      const running = spec.run(harness.store);
      expect(harness.store.get().pending).toBe(1);
      reply.resolve(ok(spec.success));
      await running;

      expect(harness.store.get().pending).toBe(0);
      expect(pendingCounts[0]).toBe(1);
      expect(pendingCounts.at(-1)).toBe(0);
    });

    it('sends its arguments to the server once and returns the result as it is', async () => {
      const harness = await readyWithBranches(1, [ONE]);
      const reply = ok(spec.success);
      spec.dep(harness).mockResolvedValueOnce(reply);

      const result = await spec.run(harness.store);

      expect(result).toBe(reply);
      expect(spec.dep(harness)).toHaveBeenCalledTimes(1);
      expect(spec.dep(harness)).toHaveBeenCalledWith(...spec.args);
    });

    it('refetches the branches, and only them, after a success, and shows what they hold', async () => {
      const harness = await readyWithBranches(1, [ONE]);
      spec.dep(harness).mockResolvedValueOnce(ok(spec.success));
      harness.fetchBranches.mockResolvedValueOnce(ok(branchesAt(2, [TWO, ONE])));

      await spec.run(harness.store);

      expect(harness.fetchBranches).toHaveBeenCalledTimes(1);
      expect(harness.fetchBranches).toHaveBeenCalledWith();
      expect(harness.fetchState).not.toHaveBeenCalled();
      expect(harness.fetchSuggestions).not.toHaveBeenCalled();
      expect(harness.store.get()).toMatchObject({ pending: 0, lastError: null });
      expect(harness.store.get().branches).toEqual({ status: 'ready', rev: 2, list: [TWO, ONE] });
    });

    it('resolves only once the branches have been fetched again', async () => {
      const harness = await readyWithBranches(1, [ONE]);
      const refetch = deferred<ApiResult<BranchesResponse>>();
      spec.dep(harness).mockResolvedValueOnce(ok(spec.success));
      harness.fetchBranches.mockReturnValueOnce(refetch.promise);
      let resolved = false;

      const running = spec.run(harness.store).then((result) => {
        resolved = true;
        return result;
      });
      await settle();
      // The request is done, and so is the pending count; the caller still waits for the list.
      expect(harness.store.get().pending).toBe(0);
      expect(harness.fetchBranches).toHaveBeenCalledTimes(1);
      expect(resolved).toBe(false);

      refetch.resolve(ok(branchesAt(2, [TWO])));
      await running;
      expect(resolved).toBe(true);
      expect(harness.store.get().branches.rev).toBe(2);
    });

    it('waits for the extra fetch when an event arrived during the one it asked for', async () => {
      const harness = await readyWithBranches(1, [ONE]);
      const first = deferred<ApiResult<BranchesResponse>>();
      const second = deferred<ApiResult<BranchesResponse>>();
      spec.dep(harness).mockResolvedValueOnce(ok(spec.success));
      harness.fetchBranches.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
      let resolved = false;

      const running = spec.run(harness.store).then(() => {
        resolved = true;
      });
      await settle();
      harness.live().onBranch({ rev: 3, id: ONE.id, journeyId: JOURNEY, status: 'shared' });
      first.resolve(ok(branchesAt(2)));
      await settle();
      expect(harness.fetchBranches).toHaveBeenCalledTimes(2);
      expect(resolved).toBe(false);

      second.resolve(ok(branchesAt(3)));
      await running;
      expect(resolved).toBe(true);
    });

    it('clears lastError on success', async () => {
      const harness = await readyWithBranches(1, [ONE]);
      spec.dep(harness).mockResolvedValueOnce(fail());
      await spec.run(harness.store);
      expect(harness.store.get().lastError).not.toBeNull();
      spec.dep(harness).mockResolvedValueOnce(ok(spec.success));

      await spec.run(harness.store);

      expect(harness.store.get().lastError).toBeNull();
    });

    it('sets lastError on failure, with the issues, returns the result and fetches nothing', async () => {
      const harness = await readyWithBranches(1, [ONE]);
      const failure = fail({
        status: 422,
        code: 'INVALID_BRANCH',
        message: 'The branch has 1 problem, so nothing was recorded. Fix it and send it again.',
        index: 0,
        issues: [
          { index: 0, path: 'stageId', code: 'NOT_FOUND', message: 'There is no stage S1.' },
        ],
      });
      spec.dep(harness).mockResolvedValueOnce(failure);
      const shown = harness.store.get().branches;

      const result = await spec.run(harness.store);

      expect(result).toBe(failure);
      expect(harness.store.get().lastError).toEqual(failure.error);
      expect(harness.store.get()).toMatchObject({ pending: 0, status: 'ready', seq: 0 });
      expect(harness.store.get().branches).toBe(shown);
      expect(harness.fetchState).not.toHaveBeenCalled();
      expect(harness.fetchSuggestions).not.toHaveBeenCalled();
      expect(harness.fetchBranches).not.toHaveBeenCalled();
    });

    it('sets lastError on a branch that is no longer in the status it needs', async () => {
      const harness = await readyWithBranches(1, [ONE]);
      const failure = fail({
        status: 409,
        code: 'WRONG_STATUS',
        message: "A shared branch can't change.",
      });
      spec.dep(harness).mockResolvedValueOnce(failure);

      const result = await spec.run(harness.store);

      expect(result).toBe(failure);
      expect(harness.store.get().lastError).toEqual(failure.error);
      expect(harness.store.get().pending).toBe(0);
      expect(harness.fetchBranches).not.toHaveBeenCalled();
    });

    it('records a network failure the same way', async () => {
      const harness = await readyWithBranches(1, [ONE]);
      const failure = fail({
        status: 0,
        code: 'NETWORK',
        message: "Can't reach the local server.",
      });
      spec.dep(harness).mockResolvedValueOnce(failure);

      const result = await spec.run(harness.store);

      expect(result).toBe(failure);
      expect(harness.store.get().lastError?.code).toBe('NETWORK');
      expect(harness.store.get().pending).toBe(0);
    });

    it('still returns the result when the fetch after a success fails', async () => {
      const harness = await readyWithBranches(1, [ONE]);
      const reply = ok(spec.success);
      spec.dep(harness).mockResolvedValueOnce(reply);
      harness.fetchBranches.mockResolvedValueOnce(fail({ status: 0, code: 'NETWORK' }));

      const result = await spec.run(harness.store);

      expect(result).toBe(reply);
      expect(harness.store.get().lastError?.code).toBe('NETWORK');
      expect(harness.store.get().branches).toEqual({ status: 'ready', rev: 1, list: [ONE] });
      expect(harness.store.get().pending).toBe(0);
    });

    it('ignores a response that arrives after the store was stopped, but still returns it and settles pending', async () => {
      const harness = await readyWithBranches(1, [ONE]);
      const reply = deferred<ApiResult<T>>();
      spec.dep(harness).mockReturnValueOnce(reply.promise);
      const running = spec.run(harness.store);
      expect(harness.store.get().pending).toBe(1);

      harness.store.stop();
      const response = ok(spec.success);
      reply.resolve(response);
      const result = await running;

      expect(result).toBe(response);
      expect(harness.store.get().pending).toBe(0);
      expect(harness.fetchBranches).not.toHaveBeenCalled();
      expect(harness.fetchState).not.toHaveBeenCalled();
    });

    it('ignores a failed response that arrives after the store was stopped', async () => {
      const harness = await readyWithBranches(1, [ONE]);
      const reply = deferred<ApiResult<T>>();
      spec.dep(harness).mockReturnValueOnce(reply.promise);
      const running = spec.run(harness.store);

      harness.store.stop();
      reply.resolve(fail());
      await running;

      expect(harness.store.get().lastError).toBeNull();
      expect(harness.store.get().pending).toBe(0);
    });
  });
}

describe('changing branches', () => {
  const ACCOUNT = {
    journeyId: JOURNEY,
    authorRole: 'Community nurse',
    text: 'I visit at home and the plan is rarely there.',
    stageId: '01STAGE',
  };
  const BRANCH_COMMANDS: Command[] = [{ type: 'renameStage', stageId: 'S1', name: 'Arrival' }];
  const SAVED: BranchResponse = { branch: makeBranch('01ONE') };
  const ADJUSTED: BranchResponse = { branch: makeBranch('01ONE', { status: 'draft' }) };
  const PRIVATE: BranchResponse = { branch: makeBranch('01ONE', { status: 'private' }) };
  const SHARED: BranchResponse = { branch: makeBranch('01ONE', { status: 'shared' }) };

  describeBranchAction<BranchResponse>('saveAccount', {
    dep: (harness) => harness.saveAccount,
    run: (store) => store.saveAccount(ACCOUNT),
    args: [ACCOUNT],
    success: SAVED,
  });
  describeBranchAction<BranchResponse>('appendBranchCommands', {
    dep: (harness) => harness.appendBranchCommands,
    run: (store) => store.appendBranchCommands('01ONE', BRANCH_COMMANDS),
    args: ['01ONE', BRANCH_COMMANDS],
    success: ADJUSTED,
  });
  describeBranchAction<BranchResponse>('undoBranch', {
    dep: (harness) => harness.undoBranch,
    run: (store) => store.undoBranch('01ONE'),
    args: ['01ONE'],
    success: ADJUSTED,
  });
  describeBranchAction<BranchResponse>('saveBranch', {
    dep: (harness) => harness.saveBranch,
    run: (store) => store.saveBranch('01ONE'),
    args: ['01ONE'],
    success: PRIVATE,
  });
  describeBranchAction<BranchResponse>('shareBranch', {
    dep: (harness) => harness.shareBranch,
    run: (store) => store.shareBranch('01ONE'),
    args: ['01ONE'],
    success: SHARED,
  });
  describeBranchAction<DiscardResponse>('discardBranch', {
    dep: (harness) => harness.discardBranch,
    run: (store) => store.discardBranch('01ONE'),
    args: ['01ONE'],
    success: {},
  });

  it('counts overlapping branch changes, decisions and sends alike', async () => {
    const { store, saveAccount, shareBranch, rejectSuggestion, postCommands } =
      await readyWithBranches(1);
    const saved = deferred<ApiResult<BranchResponse>>();
    const shared = deferred<ApiResult<BranchResponse>>();
    const rejected = deferred<ApiResult<RejectResponse>>();
    const sent = deferred<ApiResult<WriteResponse>>();
    saveAccount.mockReturnValueOnce(saved.promise);
    shareBranch.mockReturnValueOnce(shared.promise);
    rejectSuggestion.mockReturnValueOnce(rejected.promise);
    postCommands.mockReturnValueOnce(sent.promise);

    const saving = store.saveAccount(ACCOUNT);
    const sharing = store.shareBranch('01ONE');
    const rejecting = store.rejectSuggestion('01S');
    const sending = store.send(JOURNEY, COMMANDS);
    expect(store.get().pending).toBe(4);
    saved.resolve(ok(SAVED));
    await saving;
    expect(store.get().pending).toBe(3);
    shared.resolve(ok(SHARED));
    await sharing;
    expect(store.get().pending).toBe(2);
    rejected.resolve(ok({ suggestion: makeSuggestion('01S', { status: 'rejected' }) }));
    await rejecting;
    expect(store.get().pending).toBe(1);
    sent.resolve(ok(written(7, JOURNEY, CAN_UNDO)));
    await sending;

    expect(store.get().pending).toBe(0);
  });
});

describe('releasing a version', () => {
  const RELEASED = written(7, null, null);

  it('counts as pending while it is in flight', async () => {
    const { store, releaseVersion } = await readyWithBranches(1);
    const reply = deferred<ApiResult<WriteResponse>>();
    releaseVersion.mockReturnValueOnce(reply.promise);
    const pendingCounts: number[] = [];
    store.subscribe(() => pendingCounts.push(store.get().pending));

    const releasing = store.releaseVersion(JOURNEY);
    expect(store.get().pending).toBe(1);
    reply.resolve(ok(RELEASED));
    await releasing;

    expect(store.get().pending).toBe(0);
    expect(pendingCounts[0]).toBe(1);
    expect(pendingCounts.at(-1)).toBe(0);
  });

  it('sends the journey and the note to the server and returns the result as it is', async () => {
    const { store, releaseVersion } = await readyWithBranches(1);
    const released = ok(RELEASED);
    releaseVersion.mockResolvedValue(released);

    expect(await store.releaseVersion(JOURNEY)).toBe(released);
    expect(releaseVersion).toHaveBeenLastCalledWith(JOURNEY, undefined);
    expect(await store.releaseVersion(JOURNEY, 'Version 1 (pilot)')).toBe(released);
    expect(releaseVersion).toHaveBeenLastCalledWith(JOURNEY, 'Version 1 (pilot)');
    expect(releaseVersion).toHaveBeenCalledTimes(2);
  });

  it('refetches the state and the branches after a success, and shows what they hold', async () => {
    const { store, releaseVersion, fetchState, fetchSuggestions, fetchBranches } =
      await readyWithBranches(1);
    const afterRelease = emptyWorkspace();
    releaseVersion.mockResolvedValueOnce(ok(RELEASED));
    fetchState.mockResolvedValueOnce(ok(stateAt(7, afterRelease)));
    fetchBranches.mockResolvedValueOnce(ok(branchesAt(2, [makeBranch('01ONE')])));

    await store.releaseVersion(JOURNEY);

    expect(fetchState).toHaveBeenCalledTimes(1);
    expect(fetchBranches).toHaveBeenCalledTimes(1);
    expect(fetchSuggestions).not.toHaveBeenCalled();
    expect(store.get()).toMatchObject({ seq: 7, pending: 0, lastError: null });
    expect(store.get().state).toBe(afterRelease);
    expect(store.get().branches.rev).toBe(2);
  });

  it('resolves only once both the state and the branches have been fetched again', async () => {
    const { store, releaseVersion, fetchState, fetchBranches } = await readyWithBranches(1);
    const stateRefetch = deferred<ApiResult<StateResponse>>();
    const branchesRefetch = deferred<ApiResult<BranchesResponse>>();
    releaseVersion.mockResolvedValueOnce(ok(RELEASED));
    fetchState.mockReturnValueOnce(stateRefetch.promise);
    fetchBranches.mockReturnValueOnce(branchesRefetch.promise);
    let resolved = false;

    const releasing = store.releaseVersion(JOURNEY).then((result) => {
      resolved = true;
      return result;
    });
    await settle();
    // The release is done, and so is the pending count; the caller still waits for both fetches.
    expect(store.get().pending).toBe(0);
    expect(fetchState).toHaveBeenCalledTimes(1);
    expect(fetchBranches).toHaveBeenCalledTimes(1);
    expect(resolved).toBe(false);

    stateRefetch.resolve(ok(stateAt(7)));
    await settle();
    expect(resolved).toBe(false);

    branchesRefetch.resolve(ok(branchesAt(2)));
    await releasing;
    expect(resolved).toBe(true);
    expect(store.get().seq).toBe(7);
    expect(store.get().branches.rev).toBe(2);
  });

  it('does not resolve on the branches alone either', async () => {
    const { store, releaseVersion, fetchState, fetchBranches } = await readyWithBranches(1);
    const stateRefetch = deferred<ApiResult<StateResponse>>();
    releaseVersion.mockResolvedValueOnce(ok(RELEASED));
    fetchState.mockReturnValueOnce(stateRefetch.promise);
    fetchBranches.mockResolvedValueOnce(ok(branchesAt(2)));
    let resolved = false;

    const releasing = store.releaseVersion(JOURNEY).then((result) => {
      resolved = true;
      return result;
    });
    await settle();
    expect(store.get().branches.rev).toBe(2);
    expect(resolved).toBe(false);

    stateRefetch.resolve(ok(stateAt(7)));
    await releasing;
    expect(resolved).toBe(true);
  });

  it('clears lastError on success', async () => {
    const { store, releaseVersion } = await readyWithBranches(1);
    releaseVersion.mockResolvedValueOnce(fail());
    await store.releaseVersion(JOURNEY);
    expect(store.get().lastError).not.toBeNull();
    releaseVersion.mockResolvedValueOnce(ok(RELEASED));

    await store.releaseVersion(JOURNEY);

    expect(store.get().lastError).toBeNull();
  });

  it('sets lastError on failure, returns the result and fetches nothing', async () => {
    const { store, releaseVersion, fetchState, fetchSuggestions, fetchBranches } =
      await readyWithBranches(1);
    const failure = fail({
      status: 422,
      code: 'INVALID_COMMAND',
      message:
        '"Frailty pathway" already has version 1. Later versions come from a recorded decision.',
    });
    releaseVersion.mockResolvedValueOnce(failure);

    const result = await store.releaseVersion(JOURNEY);

    expect(result).toBe(failure);
    expect(store.get().lastError).toEqual(failure.error);
    expect(store.get()).toMatchObject({ pending: 0, status: 'ready', seq: 0 });
    expect(fetchState).not.toHaveBeenCalled();
    expect(fetchSuggestions).not.toHaveBeenCalled();
    expect(fetchBranches).not.toHaveBeenCalled();
  });

  it('records a network failure the same way', async () => {
    const { store, releaseVersion } = await readyWithBranches(1);
    const failure = fail({ status: 0, code: 'NETWORK', message: "Can't reach the local server." });
    releaseVersion.mockResolvedValueOnce(failure);

    const result = await store.releaseVersion(JOURNEY);

    expect(result).toBe(failure);
    expect(store.get().lastError?.code).toBe('NETWORK');
    expect(store.get().pending).toBe(0);
  });

  it('still returns the result when the fetches after a success fail', async () => {
    const { store, releaseVersion, fetchState, fetchBranches } = await readyWithBranches(1);
    const released = ok(RELEASED);
    releaseVersion.mockResolvedValueOnce(released);
    fetchState.mockResolvedValueOnce(fail({ status: 0, code: 'NETWORK' }));
    fetchBranches.mockResolvedValueOnce(fail({ status: 0, code: 'NETWORK' }));

    const result = await store.releaseVersion(JOURNEY);

    expect(result).toBe(released);
    expect(store.get().lastError?.code).toBe('NETWORK');
    expect(store.get().branches.status).toBe('ready');
    expect(store.get().pending).toBe(0);
  });

  it('ignores a response that arrives after the store was stopped, but still returns it and settles pending', async () => {
    const { store, releaseVersion, fetchState, fetchBranches } = await readyWithBranches(1);
    const reply = deferred<ApiResult<WriteResponse>>();
    releaseVersion.mockReturnValueOnce(reply.promise);
    const releasing = store.releaseVersion(JOURNEY);
    expect(store.get().pending).toBe(1);

    store.stop();
    const response = ok(RELEASED);
    reply.resolve(response);
    const result = await releasing;

    expect(result).toBe(response);
    expect(store.get().pending).toBe(0);
    expect(fetchState).not.toHaveBeenCalled();
    expect(fetchBranches).not.toHaveBeenCalled();
  });
});

describe('the decision flow', () => {
  const PROPOSAL = makeProposal('01P1');
  const OTHER_PROPOSAL = makeProposal('01P2', { source: { kind: 'assistant' } });
  const DECISION = makeDecision('01D1');
  const INVESTIGATION = makeInvestigation('01I1');
  const NARRATIVE = makeNarrative(JOURNEY);
  const LABEL = makeGapLabel('01GAP');
  const WHOLE: FlowParts = {
    proposals: [PROPOSAL, OTHER_PROPOSAL],
    decisions: [DECISION],
    investigations: [INVESTIGATION],
    narratives: [NARRATIVE],
    gapLabels: [LABEL],
  };

  it('fetches the whole flow on start, with no filter, and shows it once it arrives', async () => {
    const { store, fetchFlow } = setup();
    const first = deferred<ApiResult<FlowResponse>>();
    fetchFlow.mockReturnValueOnce(first.promise);

    store.start();
    expect(fetchFlow).toHaveBeenCalledTimes(1);
    expect(fetchFlow).toHaveBeenCalledWith();
    expect(store.get().flow).toEqual({
      status: 'loading',
      rev: 0,
      proposals: [],
      decisions: [],
      investigations: [],
      narratives: [],
      gapLabels: [],
    });
    first.resolve(ok(flowAt(3, WHOLE)));
    await settle();

    expect(store.get().flow).toEqual({ status: 'ready', rev: 3, ...WHOLE });
    expect(store.get().flow.proposals[0]).toBe(PROPOSAL);
    expect(store.get().flow.decisions[0]).toBe(DECISION);
    expect(store.get().flow.investigations[0]).toBe(INVESTIGATION);
    expect(store.get().flow.narratives[0]).toBe(NARRATIVE);
    expect(store.get().flow.gapLabels[0]).toBe(LABEL);
    expect(store.get().lastError).toBeNull();
  });

  it('keeps the state, the suggestions, the branches and the flow apart: none waits for or changes another', async () => {
    const { store, fetchState, fetchSuggestions, fetchBranches, fetchFlow } = setup();
    const state = deferred<ApiResult<StateResponse>>();
    fetchState.mockReturnValueOnce(state.promise);
    fetchSuggestions.mockResolvedValueOnce(ok(pendingAt(6, [makeSuggestion('01S')])));
    fetchBranches.mockResolvedValueOnce(ok(branchesAt(1, [makeBranch('01ONE')])));
    fetchFlow.mockResolvedValueOnce(ok(flowAt(9, WHOLE)));

    store.start();
    await settle();
    expect(store.get()).toMatchObject({ status: 'loading', seq: 0 });
    expect(store.get().flow).toEqual({ status: 'ready', rev: 9, ...WHOLE });
    expect(store.get().branches.rev).toBe(1);
    expect(store.get().suggestions.rev).toBe(6);

    state.resolve(ok(stateAt(8)));
    await settle();
    expect(store.get()).toMatchObject({ status: 'ready', seq: 8 });
    expect(store.get().flow).toEqual({ status: 'ready', rev: 9, ...WHOLE });
  });

  it('becomes error when the first fetch fails, with the error in lastError', async () => {
    const { store, fetchFlow } = setup();
    const error = fail({ status: 0, code: 'NETWORK', message: "Can't reach the local server." });
    fetchFlow.mockResolvedValueOnce(error);

    store.start();
    await settle();

    expect(store.get().flow).toEqual({
      status: 'error',
      rev: 0,
      proposals: [],
      decisions: [],
      investigations: [],
      narratives: [],
      gapLabels: [],
    });
    expect(store.get().lastError).toEqual(error.error);
    // The others are fetched on their own: a failed flow doesn't spoil them.
    expect(store.get().status).toBe('ready');
    expect(store.get().suggestions.status).toBe('ready');
    expect(store.get().branches.status).toBe('ready');
  });

  it('recovers from error with the next successful fetch, and clears lastError', async () => {
    const { store, fetchFlow } = setup();
    fetchFlow.mockResolvedValueOnce(fail({ status: 500, code: 'INTERNAL' }));
    store.start();
    await settle();
    expect(store.get().flow.status).toBe('error');

    fetchFlow.mockResolvedValueOnce(ok(flowAt(2, WHOLE)));
    await store.refreshFlow();

    expect(store.get().flow).toEqual({ status: 'ready', rev: 2, ...WHOLE });
    expect(store.get().lastError).toBeNull();
  });

  it('does not hide a failed state fetch behind a flow that loaded', async () => {
    const { store, fetchState, fetchFlow } = setup();
    const error = fail({ status: 500, code: 'INTERNAL', message: 'Something broke.' });
    fetchState.mockResolvedValueOnce(error);
    fetchFlow.mockResolvedValueOnce(ok(flowAt(1, WHOLE)));

    store.start();
    await settle();

    expect(store.get()).toMatchObject({ status: 'error' });
    expect(store.get().flow.status).toBe('ready');
    expect(store.get().lastError).toEqual(error.error);
    // Nor does a later good answer from the flow take the state's error back.
    await store.refreshFlow();
    expect(store.get().lastError).toEqual(error.error);
  });

  it('does not hide a failed write behind a flow that loads', async () => {
    const { store, postCommands } = await readyWithFlow(1, WHOLE);
    postCommands.mockResolvedValueOnce(fail({ code: 'NOT_FOUND', message: 'There is no stage.' }));
    await store.send(JOURNEY, COMMANDS);

    await store.refreshFlow();

    expect(store.get().lastError?.code).toBe('NOT_FOUND');
  });

  it('keeps its error and the branches’ apart: a good answer from one takes back only its own', async () => {
    const { store, fetchBranches, fetchFlow } = setup();
    fetchBranches.mockResolvedValueOnce(fail({ status: 500, code: 'BRANCHES_DOWN' }));
    store.start();
    await settle();
    expect(store.get().lastError?.code).toBe('BRANCHES_DOWN');

    // The flow loads fine, and must not clear the branches' error.
    await store.refreshFlow();
    expect(store.get().lastError?.code).toBe('BRANCHES_DOWN');

    // And a failed flow fetch replaces it; the branches loading then must not clear that.
    fetchFlow.mockResolvedValueOnce(fail({ status: 500, code: 'FLOW_DOWN' }));
    await store.refreshFlow();
    expect(store.get().lastError?.code).toBe('FLOW_DOWN');
    await store.refreshBranches();
    expect(store.get().lastError?.code).toBe('FLOW_DOWN');
    await store.refreshFlow();
    expect(store.get().lastError).toBeNull();
  });

  it('stays error, as the same object, while the fetches keep failing', async () => {
    const { store, fetchFlow } = setup();
    fetchFlow.mockResolvedValue(fail({ status: 0, code: 'NETWORK' }));
    store.start();
    await settle();
    const { flow } = store.get();

    await store.refreshFlow();

    expect(store.get().flow).toBe(flow);
    expect(store.get().flow.status).toBe('error');
  });

  it('keeps ready and the flow when a later fetch fails, and sets lastError', async () => {
    const { store, fetchFlow } = await readyWithFlow(4, WHOLE);
    const shown = store.get().flow;
    const error = fail({ status: 500, code: 'INTERNAL', message: 'Something broke.' });
    fetchFlow.mockResolvedValueOnce(error);

    await store.refreshFlow();

    expect(store.get().flow).toBe(shown);
    expect(store.get().flow.status).toBe('ready');
    expect(store.get().lastError).toEqual(error.error);
  });

  it('refetches on every hello, whether or not its seq matches the state’s', async () => {
    const { fetchState, fetchSuggestions, fetchBranches, fetchFlow, live } = await readyWithFlow(4);

    live().onHello(0);
    await settle();
    expect(fetchFlow).toHaveBeenCalledTimes(1);
    expect(fetchFlow).toHaveBeenLastCalledWith();
    // The state's seq is 0, the same as the hello's: only the lists are fetched again.
    expect(fetchState).not.toHaveBeenCalled();
    expect(fetchSuggestions).toHaveBeenCalledTimes(1);
    expect(fetchBranches).toHaveBeenCalledTimes(1);

    live().onHello(12);
    await settle();
    expect(fetchFlow).toHaveBeenCalledTimes(2);
    expect(fetchState).toHaveBeenCalledTimes(1);
  });

  it('refetches on a flow event with a rev above the current one', async () => {
    const { store, fetchFlow, live } = await readyWithFlow(4);
    fetchFlow.mockResolvedValueOnce(ok(flowAt(5, { proposals: [PROPOSAL] })));

    live().onFlow({ rev: 5 });
    await settle();

    expect(fetchFlow).toHaveBeenCalledTimes(1);
    expect(fetchFlow).toHaveBeenCalledWith();
    expect(store.get().flow).toEqual({
      status: 'ready',
      ...flowAt(5, { proposals: [PROPOSAL] }),
    });
  });

  it('does not refetch on a flow event with a rev equal to or below the current one', async () => {
    const { fetchFlow, live } = await readyWithFlow(4, WHOLE);

    live().onFlow({ rev: 4 });
    live().onFlow({ rev: 2 });
    live().onFlow({ rev: 0 });
    await settle();

    expect(fetchFlow).not.toHaveBeenCalled();
  });

  it('fetches only the flow for a flow event', async () => {
    const { fetchState, fetchSuggestions, fetchBranches, fetchFlow, live } = await readyWithFlow(4);

    live().onFlow({ rev: 5 });
    await settle();

    expect(fetchFlow).toHaveBeenCalledTimes(1);
    expect(fetchState).not.toHaveBeenCalled();
    expect(fetchSuggestions).not.toHaveBeenCalled();
    expect(fetchBranches).not.toHaveBeenCalled();
  });

  it('does not fetch the flow for a suggestion event, a branch event or a change', async () => {
    const { fetchFlow, live } = await readyWithFlow(4);

    live().onSuggestion({ rev: 9, id: 'S', journeyId: JOURNEY, status: 'pending' });
    live().onBranch({ rev: 9, id: 'B', journeyId: JOURNEY, status: 'shared' });
    live().onChange({ seq: 9, journeyId: null, kind: 'do' });
    await settle();

    expect(fetchFlow).not.toHaveBeenCalled();
  });

  it('coalesces any number of triggers during one fetch into exactly one more', async () => {
    const { store, fetchFlow, live } = setup();
    const first = deferred<ApiResult<FlowResponse>>();
    const second = deferred<ApiResult<FlowResponse>>();
    fetchFlow.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    store.start();
    expect(fetchFlow).toHaveBeenCalledTimes(1);
    for (const rev of [1, 2, 3]) {
      live().onFlow({ rev });
    }
    live().onHello(0);
    void store.refreshFlow();
    void store.refreshFlow();
    expect(fetchFlow).toHaveBeenCalledTimes(1);

    first.resolve(ok(flowAt(1, { proposals: [PROPOSAL] })));
    await settle();
    expect(fetchFlow).toHaveBeenCalledTimes(2);

    second.resolve(ok(flowAt(3, WHOLE)));
    await settle();
    expect(fetchFlow).toHaveBeenCalledTimes(2);
    expect(store.get().flow).toEqual({ status: 'ready', rev: 3, ...WHOLE });
  });

  it('makes exactly one more fetch for three triggers, and nothing for none', async () => {
    const { store, fetchFlow, live } = await readyWithFlow(0);
    const first = deferred<ApiResult<FlowResponse>>();
    const second = deferred<ApiResult<FlowResponse>>();
    fetchFlow.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    void store.refreshFlow();
    live().onFlow({ rev: 1 });
    live().onFlow({ rev: 2 });
    live().onFlow({ rev: 3 });
    first.resolve(ok(flowAt(1)));
    await settle();
    second.resolve(ok(flowAt(3)));
    await settle();

    expect(fetchFlow).toHaveBeenCalledTimes(2);
    expect(store.get().flow.rev).toBe(3);
  });

  it('starts another extra fetch for triggers that arrive during the extra one', async () => {
    const { store, fetchFlow, live } = setup();
    const first = deferred<ApiResult<FlowResponse>>();
    const second = deferred<ApiResult<FlowResponse>>();
    const third = deferred<ApiResult<FlowResponse>>();
    fetchFlow
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(third.promise);
    store.start();
    live().onFlow({ rev: 1 });

    first.resolve(ok(flowAt(1)));
    await settle();
    expect(fetchFlow).toHaveBeenCalledTimes(2);
    live().onFlow({ rev: 2 });
    live().onFlow({ rev: 3 });
    second.resolve(ok(flowAt(1)));
    await settle();
    expect(fetchFlow).toHaveBeenCalledTimes(3);

    third.resolve(ok(flowAt(3)));
    await settle();
    expect(fetchFlow).toHaveBeenCalledTimes(3);
    expect(store.get().flow.rev).toBe(3);
  });

  it('resolves a refresh asked for during a fetch only after the extra fetch', async () => {
    const { store, fetchFlow } = setup();
    const first = deferred<ApiResult<FlowResponse>>();
    const second = deferred<ApiResult<FlowResponse>>();
    fetchFlow.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    store.start();
    let done = false;
    void store.refreshFlow().then(() => {
      done = true;
    });

    first.resolve(ok(flowAt(1)));
    await settle();
    expect(done).toBe(false);

    second.resolve(ok(flowAt(2)));
    await settle();
    expect(done).toBe(true);
  });

  it('fetches again for a trigger once the chain has finished', async () => {
    const { store, fetchFlow, live } = await readyWithFlow(1);
    fetchFlow.mockResolvedValueOnce(ok(flowAt(2)));
    live().onFlow({ rev: 2 });
    await settle();
    expect(fetchFlow).toHaveBeenCalledTimes(1);

    live().onFlow({ rev: 3 });
    await settle();

    expect(fetchFlow).toHaveBeenCalledTimes(2);
    expect(store.get().flow.status).toBe('ready');
  });

  it('coalesces the state, the suggestions, the branches and the flow apart: one of each for a burst of triggers', async () => {
    const { store, fetchState, fetchSuggestions, fetchBranches, fetchFlow, live } = setup();
    const stateFirst = deferred<ApiResult<StateResponse>>();
    const listFirst = deferred<ApiResult<SuggestionsResponse>>();
    const branchesFirst = deferred<ApiResult<BranchesResponse>>();
    const flowFirst = deferred<ApiResult<FlowResponse>>();
    fetchState.mockReturnValueOnce(stateFirst.promise);
    fetchSuggestions.mockReturnValueOnce(listFirst.promise);
    fetchBranches.mockReturnValueOnce(branchesFirst.promise);
    fetchFlow.mockReturnValueOnce(flowFirst.promise);
    store.start();

    live().onHello(9);
    live().onChange({ seq: 1, journeyId: null, kind: 'do' });
    live().onSuggestion({ rev: 1, id: 'S1', journeyId: JOURNEY, status: 'pending' });
    live().onBranch({ rev: 1, id: 'B1', journeyId: JOURNEY, status: 'draft' });
    live().onFlow({ rev: 1 });
    stateFirst.resolve(ok(stateAt(1)));
    listFirst.resolve(ok(pendingAt(1)));
    branchesFirst.resolve(ok(branchesAt(1)));
    flowFirst.resolve(ok(flowAt(1)));
    await settle();

    expect(fetchState).toHaveBeenCalledTimes(2);
    expect(fetchSuggestions).toHaveBeenCalledTimes(2);
    expect(fetchBranches).toHaveBeenCalledTimes(2);
    expect(fetchFlow).toHaveBeenCalledTimes(2);
  });

  it('drops a response whose rev is below the current one', async () => {
    const { store, fetchFlow } = await readyWithFlow(7, WHOLE);
    const view = store.get();
    fetchFlow.mockResolvedValueOnce(ok(flowAt(5, { proposals: [] })));

    await store.refreshFlow();

    expect(store.get().flow).toEqual({ status: 'ready', rev: 7, ...WHOLE });
    expect(store.get()).toBe(view);
  });

  it('clears an old error when it drops an older response, as the state does', async () => {
    const { store, fetchFlow } = await readyWithFlow(7, WHOLE);
    fetchFlow.mockResolvedValueOnce(fail({ status: 500, code: 'INTERNAL' }));
    await store.refreshFlow();
    expect(store.get().lastError).not.toBeNull();
    fetchFlow.mockResolvedValueOnce(ok(flowAt(5)));

    await store.refreshFlow();

    expect(store.get().lastError).toBeNull();
    expect(store.get().flow.rev).toBe(7);
  });

  it('takes a response with the same rev, and a newer one', async () => {
    const { store, fetchFlow } = await readyWithFlow(7, WHOLE);

    fetchFlow.mockResolvedValueOnce(ok(flowAt(7, { proposals: [OTHER_PROPOSAL] })));
    await store.refreshFlow();
    expect(store.get().flow).toEqual({
      status: 'ready',
      ...flowAt(7, { proposals: [OTHER_PROPOSAL] }),
    });

    fetchFlow.mockResolvedValueOnce(ok(flowAt(8)));
    await store.refreshFlow();
    expect(store.get().flow).toEqual({ status: 'ready', ...flowAt(8) });
  });

  it('takes the server’s flow after a hello even when its rev is lower, as its tables may have been reset', async () => {
    const { store, fetchFlow, live } = await readyWithFlow(7, WHOLE);
    fetchFlow.mockResolvedValueOnce(ok(flowAt(2, { proposals: [OTHER_PROPOSAL] })));

    live().onHello(0);
    await settle();

    expect(store.get().flow).toEqual({
      status: 'ready',
      ...flowAt(2, { proposals: [OTHER_PROPOSAL] }),
    });
    // Only that one response: a later one older than what is shown is dropped again.
    fetchFlow.mockResolvedValueOnce(ok(flowAt(1, WHOLE)));
    await store.refreshFlow();
    expect(store.get().flow.rev).toBe(2);
    expect(store.get().flow.proposals).toEqual([OTHER_PROPOSAL]);
  });

  it('lets a hello reset the rule only once, not for every response after it', async () => {
    const { store, fetchFlow, live } = await readyWithFlow(7);
    fetchFlow.mockResolvedValueOnce(ok(flowAt(3)));
    live().onHello(0);
    await settle();
    expect(store.get().flow.rev).toBe(3);

    fetchFlow.mockResolvedValueOnce(ok(flowAt(2)));
    await store.refreshFlow();

    expect(store.get().flow.rev).toBe(3);
  });

  it('keeps the flow’s reset rule apart from the branches’ and the suggestions’', async () => {
    const { store, fetchSuggestions, fetchBranches, fetchFlow, live } = await readyWithFlow(7);
    // A hello lets every list take a lower rev; each rule is used up by its own list's answer.
    fetchSuggestions.mockResolvedValueOnce(ok(pendingAt(0)));
    fetchBranches.mockResolvedValueOnce(ok(branchesAt(0)));
    fetchFlow.mockResolvedValueOnce(ok(flowAt(2, { proposals: [OTHER_PROPOSAL] })));
    live().onHello(0);
    await settle();
    expect(store.get().flow.rev).toBe(2);

    fetchSuggestions.mockResolvedValueOnce(ok(pendingAt(0)));
    fetchBranches.mockResolvedValueOnce(ok(branchesAt(0)));
    fetchFlow.mockResolvedValueOnce(ok(flowAt(1, WHOLE)));
    await store.refreshSuggestions();
    await store.refreshBranches();
    await store.refreshFlow();

    expect(store.get().flow.rev).toBe(2);
    expect(store.get().flow.proposals).toEqual([OTHER_PROPOSAL]);
  });

  it('stays the same object when a refetch finds exactly what it already holds', async () => {
    const { store, fetchFlow, live } = await readyWithFlow(4, WHOLE);
    const view = store.get();
    const calls: number[] = [];
    store.subscribe(() => calls.push(1));
    // New objects with the same content, as a second fetch over the wire would give.
    fetchFlow.mockResolvedValue(ok(structuredClone(flowAt(4, WHOLE))));

    await store.refreshFlow();
    live().onHello(0);
    await settle();

    expect(fetchFlow).toHaveBeenCalledTimes(2);
    expect(store.get()).toBe(view);
    expect(store.get().flow.proposals[0]).toBe(PROPOSAL);
    expect(calls).toEqual([]);
  });

  it('is a new object when the rev or any of the five lists changes, and only then', async () => {
    const { store, fetchFlow } = await readyWithFlow(4, WHOLE);
    const before = store.get();

    fetchFlow.mockResolvedValueOnce(ok(flowAt(5, WHOLE)));
    await store.refreshFlow();
    const afterRev = store.get();
    expect(afterRev).not.toBe(before);
    expect(afterRev.flow.rev).toBe(5);

    // Each list on its own, at the same rev as before.
    const changes: [string, FlowParts, (view: typeof afterRev) => unknown][] = [
      [
        'proposals',
        { ...WHOLE, proposals: [{ ...PROPOSAL, status: 'decided' }, OTHER_PROPOSAL] },
        (view) => view.flow.proposals[0]?.status,
      ],
      [
        'decisions',
        { ...WHOLE, decisions: [{ ...DECISION, outcome: 'decline' }] },
        (view) => view.flow.decisions[0]?.outcome,
      ],
      [
        'investigations',
        { ...WHOLE, investigations: [{ ...INVESTIGATION, status: 'closed' }] },
        (view) => view.flow.investigations[0]?.status,
      ],
      [
        'narratives',
        { ...WHOLE, narratives: [{ ...NARRATIVE, text: 'Rewritten.' }] },
        (view) => view.flow.narratives[0]?.text,
      ],
      [
        'gapLabels',
        { ...WHOLE, gapLabels: [{ ...LABEL, label: 'Handover' }] },
        (view) => view.flow.gapLabels[0]?.label,
      ],
    ];
    for (const [name, parts, read] of changes) {
      const { store: other, fetchFlow: fetchOther } = await readyWithFlow(5, WHOLE);
      const shown = other.get();
      fetchOther.mockResolvedValueOnce(ok(flowAt(5, parts)));
      await other.refreshFlow();
      expect(other.get(), name).not.toBe(shown);
      expect(read(other.get()), name).not.toBe(read(shown));
    }
    expect(before.flow.proposals[0]).toBe(PROPOSAL);
  });

  it('is a new object when a list loses an item or gains one', async () => {
    const { store, fetchFlow } = await readyWithFlow(4, WHOLE);
    const before = store.get();

    fetchFlow.mockResolvedValueOnce(ok(flowAt(4, { ...WHOLE, gapLabels: [] })));
    await store.refreshFlow();

    expect(store.get()).not.toBe(before);
    expect(store.get().flow.gapLabels).toEqual([]);
  });

  it('tells subscribers when the flow changes', async () => {
    const { store, fetchFlow, live } = await readyWithFlow(0);
    const listener = vi.fn();
    store.subscribe(listener);
    fetchFlow.mockResolvedValueOnce(ok(flowAt(1, { proposals: [PROPOSAL] })));

    live().onFlow({ rev: 1 });
    await settle();

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('ignores a response that arrives after the store was stopped', async () => {
    const { store, fetchFlow } = setup();
    const late = deferred<ApiResult<FlowResponse>>();
    fetchFlow.mockReturnValueOnce(late.promise);
    store.start();

    store.stop();
    const stoppedView = store.get();
    late.resolve(ok(flowAt(9, WHOLE)));
    await settle();

    expect(store.get()).toBe(stoppedView);
    expect(store.get().flow.status).toBe('loading');
  });

  it('ignores a failed response that arrives after the store was stopped', async () => {
    const { store, fetchFlow } = setup();
    const late = deferred<ApiResult<FlowResponse>>();
    fetchFlow.mockReturnValueOnce(late.promise);
    store.start();

    store.stop();
    late.resolve(fail({ status: 0, code: 'NETWORK' }));
    await settle();

    expect(store.get().flow.status).toBe('loading');
    expect(store.get().lastError).toBeNull();
  });

  it('does not start the extra fetch it had queued when stopped', async () => {
    const { store, fetchFlow, live } = setup();
    const first = deferred<ApiResult<FlowResponse>>();
    fetchFlow.mockReturnValueOnce(first.promise);
    store.start();
    live().onFlow({ rev: 1 });

    store.stop();
    first.resolve(ok(flowAt(1)));
    await settle();

    expect(fetchFlow).toHaveBeenCalledTimes(1);
  });

  it('fetches again after a stop and a start, and ignores the first start’s late response', async () => {
    const { store, fetchFlow } = setup();
    const first = deferred<ApiResult<FlowResponse>>();
    const second = deferred<ApiResult<FlowResponse>>();
    fetchFlow.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    store.start();
    store.stop();
    store.start();
    expect(fetchFlow).toHaveBeenCalledTimes(2);

    first.resolve(ok(flowAt(3, { proposals: [PROPOSAL] })));
    await settle();
    expect(store.get().flow.status).toBe('loading');
    second.resolve(ok(flowAt(8, { proposals: [OTHER_PROPOSAL] })));
    await settle();

    expect(store.get().flow).toEqual({
      status: 'ready',
      ...flowAt(8, { proposals: [OTHER_PROPOSAL] }),
    });
    expect(fetchFlow).toHaveBeenCalledTimes(2);
  });
});

/**
 * The tests every change to the decision flow passes, which mirror the changes to branches:
 * pending while in flight, the flow (and only it) refetched before it resolves, `lastError` on
 * failure.
 */
function describeFlowAction<T>(name: string, spec: BranchActionSpec<T>): void {
  describe(name, () => {
    const ONE = makeProposal('01P1');
    const TWO = makeProposal('01P2', { status: 'decided' });

    it('counts as pending while it is in flight', async () => {
      const harness = await readyWithFlow(1, { proposals: [ONE] });
      const reply = deferred<ApiResult<T>>();
      spec.dep(harness).mockReturnValueOnce(reply.promise);
      const pendingCounts: number[] = [];
      harness.store.subscribe(() => pendingCounts.push(harness.store.get().pending));

      const running = spec.run(harness.store);
      expect(harness.store.get().pending).toBe(1);
      reply.resolve(ok(spec.success));
      await running;

      expect(harness.store.get().pending).toBe(0);
      expect(pendingCounts[0]).toBe(1);
      expect(pendingCounts.at(-1)).toBe(0);
    });

    it('sends its arguments to the server once and returns the result as it is', async () => {
      const harness = await readyWithFlow(1, { proposals: [ONE] });
      const reply = ok(spec.success);
      spec.dep(harness).mockResolvedValueOnce(reply);

      const result = await spec.run(harness.store);

      expect(result).toBe(reply);
      expect(spec.dep(harness)).toHaveBeenCalledTimes(1);
      expect(spec.dep(harness)).toHaveBeenCalledWith(...spec.args);
    });

    it('refetches the flow, and only it, after a success, and shows what it holds', async () => {
      const harness = await readyWithFlow(1, { proposals: [ONE] });
      spec.dep(harness).mockResolvedValueOnce(ok(spec.success));
      harness.fetchFlow.mockResolvedValueOnce(ok(flowAt(2, { proposals: [TWO, ONE] })));

      await spec.run(harness.store);

      expect(harness.fetchFlow).toHaveBeenCalledTimes(1);
      expect(harness.fetchFlow).toHaveBeenCalledWith();
      expect(harness.fetchState).not.toHaveBeenCalled();
      expect(harness.fetchSuggestions).not.toHaveBeenCalled();
      expect(harness.fetchBranches).not.toHaveBeenCalled();
      expect(harness.store.get()).toMatchObject({ pending: 0, lastError: null });
      expect(harness.store.get().flow).toEqual({
        status: 'ready',
        ...flowAt(2, { proposals: [TWO, ONE] }),
      });
    });

    it('resolves only once the flow has been fetched again', async () => {
      const harness = await readyWithFlow(1, { proposals: [ONE] });
      const refetch = deferred<ApiResult<FlowResponse>>();
      spec.dep(harness).mockResolvedValueOnce(ok(spec.success));
      harness.fetchFlow.mockReturnValueOnce(refetch.promise);
      let resolved = false;

      const running = spec.run(harness.store).then((result) => {
        resolved = true;
        return result;
      });
      await settle();
      // The request is done, and so is the pending count; the caller still waits for the flow.
      expect(harness.store.get().pending).toBe(0);
      expect(harness.fetchFlow).toHaveBeenCalledTimes(1);
      expect(resolved).toBe(false);

      refetch.resolve(ok(flowAt(2, { proposals: [TWO] })));
      await running;
      expect(resolved).toBe(true);
      expect(harness.store.get().flow.rev).toBe(2);
    });

    it('waits for the extra fetch when an event arrived during the one it asked for', async () => {
      const harness = await readyWithFlow(1, { proposals: [ONE] });
      const first = deferred<ApiResult<FlowResponse>>();
      const second = deferred<ApiResult<FlowResponse>>();
      spec.dep(harness).mockResolvedValueOnce(ok(spec.success));
      harness.fetchFlow.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
      let resolved = false;

      const running = spec.run(harness.store).then(() => {
        resolved = true;
      });
      await settle();
      harness.live().onFlow({ rev: 3 });
      first.resolve(ok(flowAt(2)));
      await settle();
      expect(harness.fetchFlow).toHaveBeenCalledTimes(2);
      expect(resolved).toBe(false);

      second.resolve(ok(flowAt(3)));
      await running;
      expect(resolved).toBe(true);
    });

    it('clears lastError on success', async () => {
      const harness = await readyWithFlow(1, { proposals: [ONE] });
      spec.dep(harness).mockResolvedValueOnce(fail());
      await spec.run(harness.store);
      expect(harness.store.get().lastError).not.toBeNull();
      spec.dep(harness).mockResolvedValueOnce(ok(spec.success));

      await spec.run(harness.store);

      expect(harness.store.get().lastError).toBeNull();
    });

    it('sets lastError on failure, with the issues, returns the result and fetches nothing', async () => {
      const harness = await readyWithFlow(1, { proposals: [ONE] });
      const failure = fail({
        status: 422,
        code: 'INVALID_PROPOSAL',
        message: 'The proposal has 1 problem, so nothing was filed. Fix it and send it again.',
        issues: [{ index: 0, path: 'title', code: 'EMPTY', message: 'Give the proposal a title.' }],
      });
      spec.dep(harness).mockResolvedValueOnce(failure);
      const shown = harness.store.get().flow;

      const result = await spec.run(harness.store);

      expect(result).toBe(failure);
      expect(harness.store.get().lastError).toEqual(failure.error);
      expect(harness.store.get()).toMatchObject({ pending: 0, status: 'ready', seq: 0 });
      expect(harness.store.get().flow).toBe(shown);
      expect(harness.fetchState).not.toHaveBeenCalled();
      expect(harness.fetchSuggestions).not.toHaveBeenCalled();
      expect(harness.fetchBranches).not.toHaveBeenCalled();
      expect(harness.fetchFlow).not.toHaveBeenCalled();
    });

    it('sets lastError on a refusal that the app alone may make, and on one that is no longer open', async () => {
      const harness = await readyWithFlow(1, { proposals: [ONE] });
      const forbidden = fail({
        status: 403,
        code: 'FORBIDDEN',
        message:
          'Decisions are made in the app. Open http://127.0.0.1:4280/ and use the Decisions panel.',
      });
      const notOpen = fail({
        status: 409,
        code: 'NOT_OPEN',
        message: 'This proposal was already decided.',
      });

      spec.dep(harness).mockResolvedValueOnce(forbidden);
      expect(await spec.run(harness.store)).toBe(forbidden);
      expect(harness.store.get().lastError).toEqual(forbidden.error);

      spec.dep(harness).mockResolvedValueOnce(notOpen);
      expect(await spec.run(harness.store)).toBe(notOpen);
      expect(harness.store.get().lastError).toEqual(notOpen.error);
      expect(harness.store.get().pending).toBe(0);
      expect(harness.fetchFlow).not.toHaveBeenCalled();
    });

    it('records a network failure the same way', async () => {
      const harness = await readyWithFlow(1, { proposals: [ONE] });
      const failure = fail({
        status: 0,
        code: 'NETWORK',
        message: "Can't reach the local server.",
      });
      spec.dep(harness).mockResolvedValueOnce(failure);

      const result = await spec.run(harness.store);

      expect(result).toBe(failure);
      expect(harness.store.get().lastError?.code).toBe('NETWORK');
      expect(harness.store.get().pending).toBe(0);
    });

    it('still returns the result when the fetch after a success fails', async () => {
      const harness = await readyWithFlow(1, { proposals: [ONE] });
      const reply = ok(spec.success);
      spec.dep(harness).mockResolvedValueOnce(reply);
      harness.fetchFlow.mockResolvedValueOnce(fail({ status: 0, code: 'NETWORK' }));

      const result = await spec.run(harness.store);

      expect(result).toBe(reply);
      expect(harness.store.get().lastError?.code).toBe('NETWORK');
      expect(harness.store.get().flow).toEqual({
        status: 'ready',
        ...flowAt(1, { proposals: [ONE] }),
      });
      expect(harness.store.get().pending).toBe(0);
    });

    it('ignores a response that arrives after the store was stopped, but still returns it and settles pending', async () => {
      const harness = await readyWithFlow(1, { proposals: [ONE] });
      const reply = deferred<ApiResult<T>>();
      spec.dep(harness).mockReturnValueOnce(reply.promise);
      const running = spec.run(harness.store);
      expect(harness.store.get().pending).toBe(1);

      harness.store.stop();
      const response = ok(spec.success);
      reply.resolve(response);
      const result = await running;

      expect(result).toBe(response);
      expect(harness.store.get().pending).toBe(0);
      expect(harness.fetchFlow).not.toHaveBeenCalled();
      expect(harness.fetchState).not.toHaveBeenCalled();
    });

    it('ignores a failed response that arrives after the store was stopped', async () => {
      const harness = await readyWithFlow(1, { proposals: [ONE] });
      const reply = deferred<ApiResult<T>>();
      spec.dep(harness).mockReturnValueOnce(reply.promise);
      const running = spec.run(harness.store);

      harness.store.stop();
      reply.resolve(fail());
      await running;

      expect(harness.store.get().lastError).toBeNull();
      expect(harness.store.get().pending).toBe(0);
    });
  });
}

describe('changing the decision flow', () => {
  const FILED: FileProposalResponse = {
    proposal: makeProposal('01P9', { source: { kind: 'person', userId: 'local' } }),
    ids: {},
    lines: [],
    reviewUrl: 'http://127.0.0.1:4280/?proposal=01P9',
  };
  const EDITED: EditProposalResponse = { proposal: makeProposal('01P1'), removed: [1, 2] };
  const OPENED: InvestigationResponse = { investigation: makeInvestigation('01I9') };
  const CLOSED: InvestigationResponse = {
    investigation: makeInvestigation('01I1', { status: 'closed' }),
  };
  const RELEASE = { journeyId: JOURNEY, title: 'Release the draft changes', rationale: 'Ready.' };
  const INVESTIGATE = {
    journeyId: JOURNEY,
    gapId: '01GAP',
    hypothesis: 'The call is skipped late in the day.',
    ownerRole: 'Community nurse',
  };

  describeFlowAction<FileProposalResponse>('fileReleaseProposal', {
    dep: (harness) => harness.fileReleaseProposal,
    run: (store) => store.fileReleaseProposal(RELEASE),
    args: [RELEASE],
    success: FILED,
  });
  describeFlowAction<EditProposalResponse>('editProposal', {
    dep: (harness) => harness.editProposal,
    run: (store) => store.editProposal('01P1', { title: 'A new title', removeLines: [1] }),
    args: ['01P1', { title: 'A new title', removeLines: [1] }],
    success: EDITED,
  });
  describeFlowAction<InvestigationResponse>('openInvestigation', {
    dep: (harness) => harness.openInvestigation,
    run: (store) => store.openInvestigation(INVESTIGATE),
    args: [INVESTIGATE],
    success: OPENED,
  });
  describeFlowAction<InvestigationResponse>('setInvestigationStatus', {
    dep: (harness) => harness.setInvestigationStatus,
    run: (store) => store.setInvestigationStatus('01I1', 'closed'),
    args: ['01I1', 'closed'],
    success: CLOSED,
  });
  describeFlowAction<ClearNarrativeResponse>('clearNarrative', {
    dep: (harness) => harness.clearNarrative,
    run: (store) => store.clearNarrative(JOURNEY),
    args: [JOURNEY],
    success: {},
  });

  it('counts overlapping flow changes, branch changes, decisions and sends alike', async () => {
    const { store, fileReleaseProposal, openInvestigation, shareBranch, postCommands } =
      await readyWithFlow(1);
    const filed = deferred<ApiResult<FileProposalResponse>>();
    const opened = deferred<ApiResult<InvestigationResponse>>();
    const shared = deferred<ApiResult<BranchResponse>>();
    const sent = deferred<ApiResult<WriteResponse>>();
    fileReleaseProposal.mockReturnValueOnce(filed.promise);
    openInvestigation.mockReturnValueOnce(opened.promise);
    shareBranch.mockReturnValueOnce(shared.promise);
    postCommands.mockReturnValueOnce(sent.promise);

    const filing = store.fileReleaseProposal(RELEASE);
    const opening = store.openInvestigation(INVESTIGATE);
    const sharing = store.shareBranch('01ONE');
    const sending = store.send(JOURNEY, COMMANDS);
    expect(store.get().pending).toBe(4);
    filed.resolve(ok(FILED));
    await filing;
    expect(store.get().pending).toBe(3);
    opened.resolve(ok(OPENED));
    await opening;
    expect(store.get().pending).toBe(2);
    shared.resolve(ok({ branch: makeBranch('01ONE', { status: 'shared' }) }));
    await sharing;
    expect(store.get().pending).toBe(1);
    sent.resolve(ok(written(7, JOURNEY, CAN_UNDO)));
    await sending;

    expect(store.get().pending).toBe(0);
  });
});

describe('deciding on a proposal', () => {
  const MERGE: DecideInput = {
    outcome: 'merge',
    rationale: 'The pharmacy call belongs before discharge.',
    loop: 'double',
    note: 'Pharmacy call added',
  };
  const DECLINE: DecideInput = {
    outcome: 'decline',
    rationale: 'The hospital already does this.',
    loop: 'single',
  };
  const INVESTIGATE: DecideInput = {
    outcome: 'investigate',
    rationale: 'We need to see how often it is skipped first.',
    loop: 'triple',
    investigation: { hypothesis: 'It is skipped late in the day.', ownerRole: 'Community nurse' },
  };
  const MERGED: DecideResponse = {
    decision: makeDecision('01D2'),
    proposal: makeProposal('01P1', { status: 'decided' }),
    writes: [written(7, JOURNEY, CAN_UNDO), written(8, null, null)],
  };
  const DECLINED: DecideResponse = {
    decision: makeDecision('01D3', { outcome: 'decline', versionId: undefined }),
    proposal: makeProposal('01P1', { status: 'decided' }),
    writes: [],
  };

  it('counts as pending while it is in flight', async () => {
    const { store, decideProposal } = await readyWithFlow(1);
    const reply = deferred<ApiResult<DecideResponse>>();
    decideProposal.mockReturnValueOnce(reply.promise);
    const pendingCounts: number[] = [];
    store.subscribe(() => pendingCounts.push(store.get().pending));

    const deciding = store.decideProposal('01P1', MERGE);
    expect(store.get().pending).toBe(1);
    reply.resolve(ok(MERGED));
    await deciding;

    expect(store.get().pending).toBe(0);
    expect(pendingCounts[0]).toBe(1);
    expect(pendingCounts.at(-1)).toBe(0);
  });

  it('sends the id and the input of each outcome to the server and returns the result as it is', async () => {
    const { store, decideProposal } = await readyWithFlow(1);
    const merged = ok(MERGED);
    const declined = ok(DECLINED);
    decideProposal.mockResolvedValue(merged);

    expect(await store.decideProposal('01P1', MERGE)).toBe(merged);
    expect(decideProposal).toHaveBeenLastCalledWith('01P1', MERGE);
    decideProposal.mockResolvedValue(declined);
    expect(await store.decideProposal('01P2', DECLINE)).toBe(declined);
    expect(decideProposal).toHaveBeenLastCalledWith('01P2', DECLINE);
    expect(await store.decideProposal('01P3', INVESTIGATE)).toBe(declined);
    expect(decideProposal).toHaveBeenLastCalledWith('01P3', INVESTIGATE);
    expect(decideProposal).toHaveBeenCalledTimes(3);
  });

  it('refetches the flow, the state and the branches, in that order, and not the suggestions', async () => {
    const { store, decideProposal, fetchState, fetchSuggestions, fetchBranches, fetchFlow } =
      await readyWithFlow(1);
    const afterMerge = emptyWorkspace();
    const proposal = makeProposal('01P1', { status: 'decided' });
    const order: string[] = [];
    decideProposal.mockResolvedValueOnce(ok(MERGED));
    fetchFlow.mockImplementationOnce(() => {
      order.push('flow');
      return Promise.resolve(
        ok(flowAt(2, { proposals: [proposal], decisions: [MERGED.decision] })),
      );
    });
    fetchState.mockImplementationOnce(() => {
      order.push('state');
      return Promise.resolve(ok(stateAt(8, afterMerge)));
    });
    fetchBranches.mockImplementationOnce(() => {
      order.push('branches');
      return Promise.resolve(ok(branchesAt(2, [makeBranch('01ONE', { status: 'merged' })])));
    });

    await store.decideProposal('01P1', MERGE);

    expect(order).toEqual(['flow', 'state', 'branches']);
    expect(fetchFlow).toHaveBeenCalledTimes(1);
    expect(fetchState).toHaveBeenCalledTimes(1);
    expect(fetchBranches).toHaveBeenCalledTimes(1);
    expect(fetchSuggestions).not.toHaveBeenCalled();
    expect(store.get()).toMatchObject({ seq: 8, pending: 0, lastError: null });
    expect(store.get().state).toBe(afterMerge);
    expect(store.get().flow).toEqual({
      status: 'ready',
      ...flowAt(2, { proposals: [proposal], decisions: [MERGED.decision] }),
    });
    expect(store.get().branches.list[0]?.status).toBe('merged');
  });

  it.each([
    ['a decline', DECLINE, DECLINED],
    ['an investigation', INVESTIGATE, DECLINED],
  ] as const)('refetches all three after %s as well', async (_name, input, reply) => {
    const { store, decideProposal, fetchState, fetchBranches, fetchFlow } = await readyWithFlow(1);
    decideProposal.mockResolvedValueOnce(ok(reply));

    await store.decideProposal('01P1', input);

    expect(fetchFlow).toHaveBeenCalledTimes(1);
    expect(fetchState).toHaveBeenCalledTimes(1);
    expect(fetchBranches).toHaveBeenCalledTimes(1);
  });

  it.each(['flow', 'state', 'branches'] as const)(
    'does not resolve until the %s has been fetched again as well',
    async (late) => {
      const { store, decideProposal, fetchState, fetchBranches, fetchFlow } =
        await readyWithFlow(1);
      const flowRefetch = deferred<ApiResult<FlowResponse>>();
      const stateRefetch = deferred<ApiResult<StateResponse>>();
      const branchesRefetch = deferred<ApiResult<BranchesResponse>>();
      decideProposal.mockResolvedValueOnce(ok(MERGED));
      fetchFlow.mockReturnValueOnce(flowRefetch.promise);
      fetchState.mockReturnValueOnce(stateRefetch.promise);
      fetchBranches.mockReturnValueOnce(branchesRefetch.promise);
      const answer = {
        flow: () => {
          flowRefetch.resolve(ok(flowAt(2)));
        },
        state: () => {
          stateRefetch.resolve(ok(stateAt(8)));
        },
        branches: () => {
          branchesRefetch.resolve(ok(branchesAt(2)));
        },
      };
      let resolved = false;

      const deciding = store.decideProposal('01P1', MERGE).then((result) => {
        resolved = true;
        return result;
      });
      await settle();
      // The decision is done, and so is the pending count; the caller still waits for all three.
      expect(store.get().pending).toBe(0);
      expect(fetchFlow).toHaveBeenCalledTimes(1);
      expect(fetchState).toHaveBeenCalledTimes(1);
      expect(fetchBranches).toHaveBeenCalledTimes(1);
      expect(resolved).toBe(false);

      for (const name of ['flow', 'state', 'branches'] as const) {
        if (name !== late) {
          answer[name]();
        }
      }
      await settle();
      expect(resolved).toBe(false);

      answer[late]();
      await deciding;
      expect(resolved).toBe(true);
      expect(store.get()).toMatchObject({ seq: 8 });
      expect(store.get().flow.rev).toBe(2);
      expect(store.get().branches.rev).toBe(2);
    },
  );

  it('clears lastError on success', async () => {
    const { store, decideProposal } = await readyWithFlow(1);
    decideProposal.mockResolvedValueOnce(fail());
    await store.decideProposal('01P1', MERGE);
    expect(store.get().lastError).not.toBeNull();
    decideProposal.mockResolvedValueOnce(ok(MERGED));

    await store.decideProposal('01P1', MERGE);

    expect(store.get().lastError).toBeNull();
  });

  it.each([
    [
      'CONFLICTS',
      409,
      'Resolve the 2 conflicts first: remove the lines that conflict, or change the draft so they apply.',
    ],
    [
      'NOTHING_TO_RELEASE',
      409,
      'Nothing to release: with this proposal the draft is the same as version 2.',
    ],
    ['NOT_OPEN', 409, 'This proposal was already decided.'],
    [
      'FORBIDDEN',
      403,
      'Decisions are made in the app. Open http://127.0.0.1:4280/ and use the Decisions panel.',
    ],
    ['INVALID_COMMAND', 422, 'Write why you decided this.'],
  ])(
    'sets lastError on a %s refusal, returns the result and fetches nothing',
    async (code, status, message) => {
      const { store, decideProposal, fetchState, fetchSuggestions, fetchBranches, fetchFlow } =
        await readyWithFlow(1);
      const failure = fail({ status, code, message });
      decideProposal.mockResolvedValueOnce(failure);
      const shown = store.get().flow;

      const result = await store.decideProposal('01P1', MERGE);

      expect(result).toBe(failure);
      expect(store.get().lastError).toEqual(failure.error);
      expect(store.get()).toMatchObject({ pending: 0, status: 'ready', seq: 0 });
      expect(store.get().flow).toBe(shown);
      expect(fetchState).not.toHaveBeenCalled();
      expect(fetchSuggestions).not.toHaveBeenCalled();
      expect(fetchBranches).not.toHaveBeenCalled();
      expect(fetchFlow).not.toHaveBeenCalled();
    },
  );

  it('records a network failure the same way', async () => {
    const { store, decideProposal } = await readyWithFlow(1);
    const failure = fail({ status: 0, code: 'NETWORK', message: "Can't reach the local server." });
    decideProposal.mockResolvedValueOnce(failure);

    const result = await store.decideProposal('01P1', MERGE);

    expect(result).toBe(failure);
    expect(store.get().lastError?.code).toBe('NETWORK');
    expect(store.get().pending).toBe(0);
  });

  it('still returns the result when the fetches after a success fail', async () => {
    const { store, decideProposal, fetchState, fetchBranches, fetchFlow } = await readyWithFlow(1);
    const decided = ok(MERGED);
    decideProposal.mockResolvedValueOnce(decided);
    fetchFlow.mockResolvedValueOnce(fail({ status: 0, code: 'NETWORK' }));
    fetchState.mockResolvedValueOnce(fail({ status: 0, code: 'NETWORK' }));
    fetchBranches.mockResolvedValueOnce(fail({ status: 0, code: 'NETWORK' }));

    const result = await store.decideProposal('01P1', MERGE);

    expect(result).toBe(decided);
    expect(store.get().lastError?.code).toBe('NETWORK');
    expect(store.get().flow.status).toBe('ready');
    expect(store.get().branches.status).toBe('ready');
    expect(store.get().pending).toBe(0);
  });

  it('ignores a response that arrives after the store was stopped, but still returns it and settles pending', async () => {
    const { store, decideProposal, fetchState, fetchBranches, fetchFlow } = await readyWithFlow(1);
    const reply = deferred<ApiResult<DecideResponse>>();
    decideProposal.mockReturnValueOnce(reply.promise);
    const deciding = store.decideProposal('01P1', MERGE);
    expect(store.get().pending).toBe(1);

    store.stop();
    const response = ok(MERGED);
    reply.resolve(response);
    const result = await deciding;

    expect(result).toBe(response);
    expect(store.get().pending).toBe(0);
    expect(fetchFlow).not.toHaveBeenCalled();
    expect(fetchState).not.toHaveBeenCalled();
    expect(fetchBranches).not.toHaveBeenCalled();
  });
});

describe('the view', () => {
  it('is the same object until something changes', async () => {
    const { store, live } = await readyAt(5);
    const view = store.get();

    expect(store.get()).toBe(view);
    live().onHello(5);
    live().onChange({ seq: 5, journeyId: null, kind: 'do' });
    live().onSuggestion({ rev: 0, id: 'S', journeyId: JOURNEY, status: 'pending' });
    live().onBranch({ rev: 0, id: 'B', journeyId: JOURNEY, status: 'pending' });
    live().onFlow({ rev: 0 });
    live().onStatus('connecting');
    store.clearError();
    await settle();

    expect(store.get()).toBe(view);
  });

  it('is a new object when something changes', async () => {
    const { store, live } = await readyAt(5);
    const before = store.get();

    live().onStatus('open');

    expect(store.get()).not.toBe(before);
    expect(before.live).toBe('connecting');
    expect(store.get().live).toBe('open');
  });

  it('stays the same object when a refetch finds exactly what it already holds', async () => {
    const response = stateAt(5);
    const { store, fetchState } = setup();
    fetchState.mockResolvedValue(ok(response));
    store.start();
    await settle();
    const view = store.get();
    const calls: number[] = [];
    store.subscribe(() => calls.push(1));

    await store.refresh();

    expect(store.get()).toBe(view);
    expect(calls).toEqual([]);
  });

  it('keeps the same undo object when a refetch finds the same undo state', async () => {
    const { store, fetchUndoState } = await readyAt(5);
    fetchUndoState.mockResolvedValue(ok({ ...CAN_UNDO }));
    await store.loadUndoState(JOURNEY);
    const view = store.get();

    await store.loadUndoState(JOURNEY);

    expect(store.get()).toBe(view);
  });

  it('tells subscribers when it changes, and stops when they unsubscribe', async () => {
    const { store, live } = await readyAt(5);
    const first = vi.fn();
    const second = vi.fn();
    const unsubscribeFirst = store.subscribe(first);
    store.subscribe(second);

    live().onStatus('open');
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);

    unsubscribeFirst();
    live().onStatus('connecting');
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(2);
  });

  it('counts the same function subscribed twice as two subscriptions', () => {
    const { store, live } = setup();
    store.start();
    const listener = vi.fn();
    const unsubscribeOne = store.subscribe(listener);
    store.subscribe(listener);

    live().onStatus('open');
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribeOne();
    live().onStatus('connecting');
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it('clears the error on request', async () => {
    const { store, postCommands } = await readyAt(5);
    postCommands.mockResolvedValueOnce(fail());
    await store.send(JOURNEY, COMMANDS);
    expect(store.get().lastError).not.toBeNull();

    store.clearError();

    expect(store.get().lastError).toBeNull();
  });
});

describe('stopping', () => {
  it('closes the live connection and says so', async () => {
    const { store, unsubscribe } = await readyAt(5);

    store.stop();

    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(store.get().live).toBe('closed');
  });

  it('can be stopped when it never started, and twice', () => {
    const { store, unsubscribe } = setup();

    expect(() => {
      store.stop();
      store.stop();
    }).not.toThrow();
    expect(unsubscribe).not.toHaveBeenCalled();
  });

  it('ignores a state response that arrives after it', async () => {
    const { store, fetchState } = setup();
    const late = deferred<ApiResult<StateResponse>>();
    fetchState.mockReturnValueOnce(late.promise);
    store.start();

    store.stop();
    const stoppedView = store.get();
    late.resolve(ok(stateAt(9)));
    await settle();

    expect(store.get()).toBe(stoppedView);
    expect(store.get()).toMatchObject({ status: 'loading', seq: 0, state: null });
  });

  it('ignores a failed state response that arrives after it', async () => {
    const { store, fetchState } = setup();
    const late = deferred<ApiResult<StateResponse>>();
    fetchState.mockReturnValueOnce(late.promise);
    store.start();

    store.stop();
    late.resolve(fail({ status: 0, code: 'NETWORK' }));
    await settle();

    expect(store.get()).toMatchObject({ status: 'loading', lastError: null });
  });

  it('does not start the extra fetch it had queued', async () => {
    const { store, fetchState, live } = setup();
    const first = deferred<ApiResult<StateResponse>>();
    fetchState.mockReturnValueOnce(first.promise);
    store.start();
    live().onChange({ seq: 1, journeyId: null, kind: 'do' });

    store.stop();
    first.resolve(ok(stateAt(1)));
    await settle();

    expect(fetchState).toHaveBeenCalledTimes(1);
  });

  it('ignores a write response that arrives after it, but still returns it and settles pending', async () => {
    const { store, postCommands, fetchState } = await readyAt(5);
    const reply = deferred<ApiResult<WriteResponse>>();
    postCommands.mockReturnValueOnce(reply.promise);
    const sending = store.send(JOURNEY, COMMANDS);
    expect(store.get().pending).toBe(1);

    store.stop();
    const response = ok(written(6, JOURNEY, CAN_UNDO));
    reply.resolve(response);
    const result = await sending;

    expect(result).toBe(response);
    expect(store.get().pending).toBe(0);
    expect(store.get().undo).toEqual({});
    expect(fetchState).not.toHaveBeenCalled();
  });

  it('ignores a failed write that arrives after it', async () => {
    const { store, postCommands } = await readyAt(5);
    const reply = deferred<ApiResult<WriteResponse>>();
    postCommands.mockReturnValueOnce(reply.promise);
    const sending = store.send(JOURNEY, COMMANDS);

    store.stop();
    reply.resolve(fail());
    await sending;

    expect(store.get().lastError).toBeNull();
    expect(store.get().pending).toBe(0);
  });

  it('ignores an undo state that arrives after it', async () => {
    const { store, fetchUndoState } = await readyAt(5);
    const late = deferred<ApiResult<UndoState>>();
    fetchUndoState.mockReturnValueOnce(late.promise);
    const loading = store.loadUndoState(JOURNEY);

    store.stop();
    late.resolve(ok(CAN_UNDO));
    await loading;

    expect(store.get().undo).toEqual({});
  });

  it('ignores a live event after it', async () => {
    const { store, fetchState, fetchSuggestions, fetchBranches, fetchFlow, live } =
      await readyAt(5);
    const handlers = live();

    store.stop();
    handlers.onChange({ seq: 9, journeyId: null, kind: 'do' });
    handlers.onHello(9);
    handlers.onSuggestion({ rev: 9, id: 'S', journeyId: JOURNEY, status: 'pending' });
    handlers.onBranch({ rev: 9, id: 'B', journeyId: JOURNEY, status: 'shared' });
    handlers.onFlow({ rev: 9 });
    handlers.onStatus('open');
    await settle();

    expect(fetchState).not.toHaveBeenCalled();
    expect(fetchSuggestions).not.toHaveBeenCalled();
    expect(fetchBranches).not.toHaveBeenCalled();
    expect(fetchFlow).not.toHaveBeenCalled();
    expect(store.get().live).toBe('closed');
  });

  it('can be started again, and the first start’s late response is ignored', async () => {
    const { store, fetchState, subscribeLive } = setup();
    const first = deferred<ApiResult<StateResponse>>();
    const second = deferred<ApiResult<StateResponse>>();
    const secondState = emptyWorkspace();
    fetchState.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    store.start();
    store.stop();
    store.start();
    expect(fetchState).toHaveBeenCalledTimes(2);
    expect(subscribeLive).toHaveBeenCalledTimes(2);
    expect(store.get().live).toBe('connecting');

    first.resolve(ok(stateAt(3)));
    await settle();
    expect(store.get().status).toBe('loading');
    second.resolve(ok(stateAt(8, secondState)));
    await settle();

    expect(store.get()).toMatchObject({ status: 'ready', seq: 8 });
    expect(store.get().state).toBe(secondState);
    expect(fetchState).toHaveBeenCalledTimes(2);
  });
});

describe('the default dependencies', () => {
  it('use the browser’s fetch and EventSource on the app’s own origin', async () => {
    const requests: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn<FetchLike>().mockImplementation((url) => {
        requests.push(url);
        const body = url.startsWith('/api/suggestions')
          ? pendingAt(2)
          : url.startsWith('/api/branches')
            ? branchesAt(3)
            : url.startsWith('/api/flow')
              ? flowAt(5)
              : stateAt(4);
        return Promise.resolve(
          new Response(JSON.stringify(body), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }),
    );
    const sources: { url: string; closed: boolean }[] = [];
    class FakeEventSource {
      readonly url: string;
      closed = false;
      readyState = 0;
      constructor(url: string) {
        this.url = url;
        sources.push(this);
      }
      addEventListener(): void {
        // These tests don't deliver events.
      }
      close(): void {
        this.closed = true;
      }
    }
    vi.stubGlobal('EventSource', FakeEventSource);
    const store = createWorkspaceStore();

    store.start();
    await settle();

    expect(requests).toEqual([
      '/api/state',
      '/api/suggestions?status=pending',
      '/api/branches',
      '/api/flow',
    ]);
    expect(store.get()).toMatchObject({ status: 'ready', seq: 4, lastError: null });
    expect(store.get().suggestions).toEqual({ status: 'ready', rev: 2, pending: [] });
    expect(store.get().branches).toEqual({ status: 'ready', rev: 3, list: [] });
    expect(store.get().flow).toEqual({ status: 'ready', ...flowAt(5) });
    expect(sources.map((source) => source.url)).toEqual(['/api/events']);
    store.stop();
    expect(sources[0]?.closed).toBe(true);
  });
});
