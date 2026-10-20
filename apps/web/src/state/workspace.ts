import type {
  AnyCommand,
  BoardNarrative,
  Branch,
  Command,
  Decision,
  GapLabel,
  Id,
  Investigation,
  Proposal,
  Suggestion,
  WorkspaceState,
} from '@journeymapper/model';

import {
  acceptSuggestion,
  appendBranchCommands,
  clearNarrative,
  decideProposal,
  discardBranch,
  editProposal,
  fetchBoard,
  fetchBranches,
  fetchDecision,
  fetchFlow,
  fetchGaps,
  fetchHistory,
  fetchState,
  fetchSuggestions,
  fetchUndoState,
  fileReleaseProposal,
  openInvestigation,
  postCommands,
  postRedo,
  postUndo,
  rejectSuggestion,
  releaseVersion,
  saveAccount,
  saveBranch,
  setInvestigationStatus,
  shareBranch,
  undoBranch,
} from '../api/client';
import type { ApiClient } from '../api/client';
import { subscribeLive } from '../api/live';
import type { LiveStatus } from '../api/live';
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
  EditProposalPatch,
  EditProposalResponse,
  FileProposalResponse,
  FileReleaseProposalInput,
  FlowResponse,
  InvestigationInput,
  InvestigationResponse,
  RejectResponse,
  SaveAccountInput,
  SuggestionsResponse,
  UndoState,
  WriteResponse,
} from '../api/types';

// The workspace store (contract 6.4, MCP contract 8.1, branches contract 6.1, and decisions
// contract 6.1): the server's state, the pending suggestions, the branches and the decision flow,
// kept fresh. The server tells the app that something changed and the app fetches again (B22), so
// there is no patching and nothing to get out of step. The store is plain TypeScript;
// `useWorkspace` wires it to React. Gaps and the board aren't stored: the views compute them with
// the model from the state, the shared branches and the flow.

/** Everything a component can read about the workspace. */
export interface WorkspaceView {
  status: 'loading' | 'ready' | 'error';
  live: LiveStatus;
  seq: number;
  state: WorkspaceState | null;
  /** Per journey, from write responses and fetchUndoState. */
  undo: Record<Id, UndoState>;
  /** The latest failed request; cleared by the next success. */
  lastError: ApiError | null;
  /** Writes in flight, including deciding on suggestions and changing branches. */
  pending: number;
  /** The suggestions waiting for a person, newest first, with the rev they were read at. */
  suggestions: {
    status: 'loading' | 'ready' | 'error';
    rev: number;
    pending: Suggestion[];
  };
  /**
   * The branches the local user may see, in every status, newest first, with the rev they were
   * read at.
   */
  branches: {
    status: 'loading' | 'ready' | 'error';
    rev: number;
    list: Branch[];
  };
  /**
   * The decision flow for every journey, with the rev it was read at: proposals, decisions,
   * investigations, board summaries and gap labels.
   */
  flow: {
    status: 'loading' | 'ready' | 'error';
    rev: number;
    proposals: Proposal[];
    decisions: Decision[];
    investigations: Investigation[];
    narratives: BoardNarrative[];
    gapLabels: GapLabel[];
  };
}

export interface WorkspaceStore {
  /** The current view: a new object only when something changed. */
  get(): WorkspaceView;
  subscribe(listener: () => void): () => void;
  start(): void;
  stop(): void;
  refresh(): Promise<void>;
  /** Fetches the pending suggestions again; like `refresh`, asks made during a fetch coalesce. */
  refreshSuggestions(): Promise<void>;
  /** Fetches the branches again; asks made during a fetch coalesce in the same way. */
  refreshBranches(): Promise<void>;
  send(journeyId: Id | null, commands: AnyCommand[]): Promise<ApiResult<WriteResponse>>;
  undo(journeyId: Id): Promise<ApiResult<WriteResponse>>;
  redo(journeyId: Id): Promise<ApiResult<WriteResponse>>;
  loadUndoState(journeyId: Id): Promise<void>;
  /** Accepts the lines at these 0-based positions; resolves once the state and list are fresh. */
  acceptSuggestion(id: Id, lines: number[]): Promise<ApiResult<AcceptResponse>>;
  /** Rejects a suggestion; resolves once the state and list are fresh. */
  rejectSuggestion(id: Id): Promise<ApiResult<RejectResponse>>;
  /** Saves an account as a pending branch; resolves once the branches are fresh. */
  saveAccount(input: SaveAccountInput): Promise<ApiResult<BranchResponse>>;
  /** Adds commands to the person's own branch; resolves once the branches are fresh. */
  appendBranchCommands(id: Id, commands: Command[]): Promise<ApiResult<BranchResponse>>;
  /** Takes the last command off the person's own branch; resolves once the branches are fresh. */
  undoBranch(id: Id): Promise<ApiResult<BranchResponse>>;
  /** Saves a draft branch privately; resolves once the branches are fresh. */
  saveBranch(id: Id): Promise<ApiResult<BranchResponse>>;
  /** Shares a branch; resolves once the branches are fresh. */
  shareBranch(id: Id): Promise<ApiResult<BranchResponse>>;
  /** Discards a branch; resolves once the branches are fresh. */
  discardBranch(id: Id): Promise<ApiResult<DiscardResponse>>;
  /** Releases version 1 of a journey; resolves once the state and the branches are fresh. */
  releaseVersion(journeyId: Id, note?: string): Promise<ApiResult<WriteResponse>>;
  /** Fetches the decision flow again; asks made during a fetch coalesce in the same way. */
  refreshFlow(): Promise<void>;
  /** Files a person's proposal to release the draft; resolves once the flow is fresh. */
  fileReleaseProposal(input: FileReleaseProposalInput): Promise<ApiResult<FileProposalResponse>>;
  /** Changes an open proposal; resolves once the flow is fresh. */
  editProposal(id: Id, patch: EditProposalPatch): Promise<ApiResult<EditProposalResponse>>;
  /** Decides on a proposal; resolves once the flow, the state and the branches are fresh. */
  decideProposal(id: Id, input: DecideInput): Promise<ApiResult<DecideResponse>>;
  /** Opens an investigation; resolves once the flow is fresh. */
  openInvestigation(input: InvestigationInput): Promise<ApiResult<InvestigationResponse>>;
  /** Moves an investigation to reporting or closed; resolves once the flow is fresh. */
  setInvestigationStatus(
    id: Id,
    status: Investigation['status'],
  ): Promise<ApiResult<InvestigationResponse>>;
  /** Removes a journey's board summary; resolves once the flow is fresh. */
  clearNarrative(journeyId: Id): Promise<ApiResult<ClearNarrativeResponse>>;
  clearError(): void;
}

/** The client and live functions the store uses; tests replace them. */
export interface ApiDeps extends ApiClient {
  subscribeLive: typeof subscribeLive;
}

const DEFAULT_DEPS: ApiDeps = {
  fetchState,
  postCommands,
  postUndo,
  postRedo,
  fetchUndoState,
  fetchHistory,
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
  fetchGaps,
  fetchFlow,
  fileReleaseProposal,
  editProposal,
  decideProposal,
  fetchDecision,
  openInvestigation,
  setInvestigationStatus,
  clearNarrative,
  fetchBoard,
  subscribeLive,
};

function sameUndoState(a: UndoState, b: UndoState): boolean {
  return a.canUndo === b.canUndo && a.canRedo === b.canRedo;
}

/** Whether two lists hold the same items: the server's JSON, so equal text is equal. */
function sameItems<T>(a: readonly T[], b: readonly T[]): boolean {
  return (
    a.length === b.length &&
    a.every((item, index) => item === b[index] || JSON.stringify(item) === JSON.stringify(b[index]))
  );
}

/**
 * Makes a workspace store. Nothing is fetched until `start()`. `deps` replaces any of the
 * client and live functions, so tests can pass fakes.
 */
export function createWorkspaceStore(deps?: Partial<ApiDeps>): WorkspaceStore {
  const api: ApiDeps = { ...DEFAULT_DEPS, ...deps };

  // Before start() the app is about to connect, which reads calmer than "closed".
  let view: WorkspaceView = {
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
  };
  const listeners = new Set<() => void>();

  // Each stop() starts a new generation. A response that belongs to an older one reached a
  // store that has been stopped since it asked, so it is ignored.
  let generation = 0;
  let started = false;
  let unsubscribeLive: (() => void) | null = null;

  /** Set by a hello whose seq is below ours: the server's log was reset, so take its next state. */
  let acceptAnySeq = false;
  /** Set by every hello, which carries no rev: the server's may have been reset as well. */
  let acceptAnyRev = false;
  /** The same for the branches, which have a rev of their own. */
  let acceptAnyBranchRev = false;
  /** The same for the decision flow, whose rev is its own again. */
  let acceptAnyFlowRev = false;
  /** The error the last failed list fetch put in `lastError`, so a good answer can take it back. */
  let suggestionsError: ApiError | null = null;
  /** The same for the branches list. */
  let branchesError: ApiError | null = null;
  /** The same for the decision flow. */
  let flowError: ApiError | null = null;

  // Journeys whose undo state is kept fresh: asked for, or already stored from a write.
  const tracked = new Set<Id>();
  // Undo state can arrive out of order (a slow fetch, then a newer write response). Each
  // request takes a ticket when it is sent, and a response older than the last one applied
  // for its journey is dropped.
  let lastTicket = 0;
  const appliedTicket = new Map<Id, number>();

  /** Changes the view, and tells the listeners only when a field really differs. */
  function update(patch: Partial<WorkspaceView>): void {
    const keys = Object.keys(patch) as (keyof WorkspaceView)[];
    if (keys.every((key) => Object.is(view[key], patch[key]))) {
      return;
    }
    view = { ...view, ...patch };
    for (const listener of [...listeners]) {
      listener();
    }
  }

  /** Stores a journey's undo state unless a newer request has already answered. */
  function applyUndo(journeyId: Id, undo: UndoState, ticket: number): Partial<WorkspaceView> {
    if (ticket < (appliedTicket.get(journeyId) ?? 0)) {
      return {};
    }
    appliedTicket.set(journeyId, ticket);
    tracked.add(journeyId);
    const current = view.undo[journeyId];
    // Most refetches find nothing new; keep the old object so readers don't re-render.
    if (current !== undefined && sameUndoState(current, undo)) {
      return {};
    }
    return { undo: { ...view.undo, [journeyId]: undo } };
  }

  async function fetchOnce(gen: number): Promise<void> {
    const result = await api.fetchState();
    if (gen !== generation) {
      return;
    }
    if (!result.ok) {
      // A failure after a success keeps the state on screen; before one, there is nothing to show.
      update({ status: view.status === 'ready' ? 'ready' : 'error', lastError: result.error });
      return;
    }
    // The server answered, but a response older than what is shown must not roll it back.
    if (result.value.seq < view.seq && !acceptAnySeq) {
      update({ lastError: null });
      return;
    }
    acceptAnySeq = false;
    update({
      status: 'ready',
      seq: result.value.seq,
      state: result.value.state,
      lastError: null,
    });
  }

  /** The suggestions view after a response, keeping the old object when nothing in it differs. */
  function nextSuggestions(value: SuggestionsResponse): WorkspaceView['suggestions'] {
    const current = view.suggestions;
    if (
      current.status === 'ready' &&
      current.rev === value.rev &&
      sameItems(current.pending, value.suggestions)
    ) {
      return current;
    }
    return { status: 'ready', rev: value.rev, pending: value.suggestions };
  }

  /**
   * A good answer clears the error its own failed fetch left, and no other: a list that loads
   * must not hide that the state, or a write, just failed.
   */
  function clearOwnError(): Partial<WorkspaceView> {
    const own = suggestionsError;
    suggestionsError = null;
    return own !== null && view.lastError === own ? { lastError: null } : {};
  }

  async function fetchSuggestionsOnce(gen: number): Promise<void> {
    const result = await api.fetchSuggestions({ status: 'pending' });
    if (gen !== generation) {
      return;
    }
    if (!result.ok) {
      // A failure after a success keeps the list on screen; before one, there is nothing to show.
      const { suggestions } = view;
      suggestionsError = result.error;
      update({
        suggestions:
          suggestions.status === 'loading' ? { ...suggestions, status: 'error' } : suggestions,
        lastError: result.error,
      });
      return;
    }
    // The server answered, but a response older than what is shown must not roll it back.
    if (result.value.rev < view.suggestions.rev && !acceptAnyRev) {
      update(clearOwnError());
      return;
    }
    acceptAnyRev = false;
    update({ suggestions: nextSuggestions(result.value), ...clearOwnError() });
  }

  /** The branches view after a response, keeping the old object when nothing in it differs. */
  function nextBranches(value: BranchesResponse): WorkspaceView['branches'] {
    const current = view.branches;
    if (
      current.status === 'ready' &&
      current.rev === value.rev &&
      sameItems(current.list, value.branches)
    ) {
      return current;
    }
    return { status: 'ready', rev: value.rev, list: value.branches };
  }

  /** Like `clearOwnError`, for the error the last failed branches fetch left. */
  function clearOwnBranchesError(): Partial<WorkspaceView> {
    const own = branchesError;
    branchesError = null;
    return own !== null && view.lastError === own ? { lastError: null } : {};
  }

  async function fetchBranchesOnce(gen: number): Promise<void> {
    const result = await api.fetchBranches();
    if (gen !== generation) {
      return;
    }
    if (!result.ok) {
      // A failure after a success keeps the list on screen; before one, there is nothing to show.
      const { branches } = view;
      branchesError = result.error;
      update({
        branches: branches.status === 'loading' ? { ...branches, status: 'error' } : branches,
        lastError: result.error,
      });
      return;
    }
    // The server answered, but a response older than what is shown must not roll it back.
    if (result.value.rev < view.branches.rev && !acceptAnyBranchRev) {
      update(clearOwnBranchesError());
      return;
    }
    acceptAnyBranchRev = false;
    update({ branches: nextBranches(result.value), ...clearOwnBranchesError() });
  }

  /** The flow view after a response, keeping the old object when nothing in it differs. */
  function nextFlow(value: FlowResponse): WorkspaceView['flow'] {
    const current = view.flow;
    if (
      current.status === 'ready' &&
      current.rev === value.rev &&
      sameItems(current.proposals, value.proposals) &&
      sameItems(current.decisions, value.decisions) &&
      sameItems(current.investigations, value.investigations) &&
      sameItems(current.narratives, value.narratives) &&
      sameItems(current.gapLabels, value.gapLabels)
    ) {
      return current;
    }
    return {
      status: 'ready',
      rev: value.rev,
      proposals: value.proposals,
      decisions: value.decisions,
      investigations: value.investigations,
      narratives: value.narratives,
      gapLabels: value.gapLabels,
    };
  }

  /** Like `clearOwnError`, for the error the last failed flow fetch left. */
  function clearOwnFlowError(): Partial<WorkspaceView> {
    const own = flowError;
    flowError = null;
    return own !== null && view.lastError === own ? { lastError: null } : {};
  }

  async function fetchFlowOnce(gen: number): Promise<void> {
    const result = await api.fetchFlow();
    if (gen !== generation) {
      return;
    }
    if (!result.ok) {
      // A failure after a success keeps the flow on screen; before one, there is nothing to show.
      const { flow } = view;
      flowError = result.error;
      update({
        flow: flow.status === 'loading' ? { ...flow, status: 'error' } : flow,
        lastError: result.error,
      });
      return;
    }
    // The server answered, but a response older than what is shown must not roll it back.
    if (result.value.rev < view.flow.rev && !acceptAnyFlowRev) {
      update(clearOwnFlowError());
      return;
    }
    acceptAnyFlowRev = false;
    update({ flow: nextFlow(result.value), ...clearOwnFlowError() });
  }

  /**
   * One chain of refetches around `fetchOnce`. `inFlight` is the running chain, and `again`
   * records that something asked for a refresh while a fetch was in flight. The state, the
   * suggestions, the branches and the flow each have a chain, so they coalesce on their own.
   */
  function createRefreshChain(fetchOnce: (gen: number) => Promise<void>): {
    refresh: () => Promise<void>;
    reset: () => void;
  } {
    let inFlight: Promise<void> | null = null;
    let again = false;

    /** Whether a refresh was asked for during the last fetch; asking again starts afresh. */
    function takeAgain(): boolean {
      const wanted = again;
      again = false;
      return wanted;
    }

    async function runRefreshes(gen: number): Promise<void> {
      try {
        let more = true;
        while (more) {
          await fetchOnce(gen);
          // A newer generation owns `again`, so leave it alone.
          more = gen === generation && takeAgain();
        }
      } finally {
        // Runs with no await since the loop test, so nothing can ask for a refresh in a gap.
        if (gen === generation) {
          inFlight = null;
        }
      }
    }

    return {
      refresh() {
        if (inFlight !== null) {
          // Any number of asks while a fetch is in flight make exactly one more fetch after it.
          again = true;
          return inFlight;
        }
        inFlight = runRefreshes(generation);
        return inFlight;
      },
      reset() {
        inFlight = null;
        again = false;
      },
    };
  }

  const stateChain = createRefreshChain(fetchOnce);
  const suggestionsChain = createRefreshChain(fetchSuggestionsOnce);
  const branchesChain = createRefreshChain(fetchBranchesOnce);
  const flowChain = createRefreshChain(fetchFlowOnce);
  const refresh = stateChain.refresh;
  const refreshSuggestions = suggestionsChain.refresh;
  const refreshBranches = branchesChain.refresh;
  const refreshFlow = flowChain.refresh;

  async function loadUndoState(journeyId: Id): Promise<void> {
    const gen = generation;
    lastTicket += 1;
    const ticket = lastTicket;
    tracked.add(journeyId);
    const result = await api.fetchUndoState(journeyId);
    if (gen !== generation) {
      return;
    }
    if (!result.ok) {
      update({ lastError: result.error });
      return;
    }
    update({ ...applyUndo(journeyId, result.value, ticket), lastError: null });
  }

  /** Runs one write: counts it as pending, keeps its undo state, and refetches on success. */
  async function write(
    request: () => Promise<ApiResult<WriteResponse>>,
  ): Promise<ApiResult<WriteResponse>> {
    const gen = generation;
    lastTicket += 1;
    const ticket = lastTicket;
    update({ pending: view.pending + 1 });
    const result = await request();
    // The pending count is bookkeeping, so it settles even if the store was stopped meanwhile.
    if (gen !== generation) {
      update({ pending: view.pending - 1 });
      return result;
    }
    if (!result.ok) {
      update({ pending: view.pending - 1, lastError: result.error });
      return result;
    }
    const { journeyId, undo } = result.value;
    update({
      pending: view.pending - 1,
      lastError: null,
      ...(journeyId !== null && undo !== null ? applyUndo(journeyId, undo, ticket) : {}),
    });
    // Wait for the fresh state, so the caller can act on what it just wrote.
    await refresh();
    return result;
  }

  /**
   * Runs a request that changes something the store lists: counts it as pending, and on success
   * runs `refetch`, which fetches again what the request changed, before it resolves.
   */
  async function changeThenRefetch<T>(
    request: () => Promise<ApiResult<T>>,
    refetch: () => Promise<unknown>,
  ): Promise<ApiResult<T>> {
    const gen = generation;
    update({ pending: view.pending + 1 });
    const result = await request();
    // The pending count is bookkeeping, so it settles even if the store was stopped meanwhile.
    if (gen !== generation) {
      update({ pending: view.pending - 1 });
      return result;
    }
    if (!result.ok) {
      update({ pending: view.pending - 1, lastError: result.error });
      return result;
    }
    update({ pending: view.pending - 1, lastError: null });
    await refetch();
    return result;
  }

  /**
   * Runs the decision on a suggestion: on success it refetches the state (the accepted lines
   * changed it) and the list (the suggestion left it) before it resolves.
   */
  function decide<T>(request: () => Promise<ApiResult<T>>): Promise<ApiResult<T>> {
    return changeThenRefetch(request, () => Promise.all([refresh(), refreshSuggestions()]));
  }

  /** Runs a change to a branch: on success it refetches the branches before it resolves. */
  function changeBranch<T>(request: () => Promise<ApiResult<T>>): Promise<ApiResult<T>> {
    return changeThenRefetch(request, refreshBranches);
  }

  /** Runs a change to the decision flow: on success it refetches the flow before it resolves. */
  function changeFlow<T>(request: () => Promise<ApiResult<T>>): Promise<ApiResult<T>> {
    return changeThenRefetch(request, refreshFlow);
  }

  function start(): void {
    if (started) {
      return;
    }
    started = true;
    const gen = generation;
    unsubscribeLive = api.subscribeLive({
      onHello(seq) {
        if (gen !== generation) {
          return;
        }
        if (seq !== view.seq) {
          // A lower seq means the server started again on another log, such as after
          // `pnpm seed --reset`; without this the stale-response rule would keep the old state.
          if (seq < view.seq) {
            acceptAnySeq = true;
          }
          void refresh();
        }
        // A hello says nothing about the suggestions rev, so the list is always fetched again,
        // and its answer is taken whatever its rev, in case the table was reset too.
        acceptAnyRev = true;
        void refreshSuggestions();
        // The branches have a rev of their own, and a hello carries none of them either.
        acceptAnyBranchRev = true;
        void refreshBranches();
        // And the decision flow's rev is its own, so it is fetched again, and taken as it is.
        acceptAnyFlowRev = true;
        void refreshFlow();
      },
      onChange(event) {
        if (gen !== generation) {
          return;
        }
        if (event.seq > view.seq) {
          void refresh();
        }
        if (event.journeyId !== null && tracked.has(event.journeyId)) {
          void loadUndoState(event.journeyId);
        }
      },
      onSuggestion(event) {
        if (gen === generation && event.rev > view.suggestions.rev) {
          void refreshSuggestions();
        }
      },
      onBranch(event) {
        if (gen === generation && event.rev > view.branches.rev) {
          void refreshBranches();
        }
      },
      onFlow(event) {
        if (gen === generation && event.rev > view.flow.rev) {
          void refreshFlow();
        }
      },
      onStatus(live) {
        if (gen === generation) {
          update({ live });
        }
      },
    });
    void refresh();
    void refreshSuggestions();
    void refreshBranches();
    void refreshFlow();
  }

  function stop(): void {
    generation += 1;
    started = false;
    stateChain.reset();
    suggestionsChain.reset();
    branchesChain.reset();
    flowChain.reset();
    if (unsubscribeLive !== null) {
      unsubscribeLive();
      unsubscribeLive = null;
      update({ live: 'closed' });
    }
  }

  return {
    get: () => view,
    subscribe(listener) {
      // A wrapper per subscription, so subscribing the same function twice stays two subscriptions.
      const entry = (): void => {
        listener();
      };
      listeners.add(entry);
      return () => {
        listeners.delete(entry);
      };
    },
    start,
    stop,
    refresh,
    refreshSuggestions,
    refreshBranches,
    refreshFlow,
    send: (journeyId, commands) => write(() => api.postCommands(journeyId, commands)),
    undo: (journeyId) => write(() => api.postUndo(journeyId)),
    redo: (journeyId) => write(() => api.postRedo(journeyId)),
    loadUndoState,
    acceptSuggestion: (id, lines) => decide(() => api.acceptSuggestion(id, lines)),
    rejectSuggestion: (id) => decide(() => api.rejectSuggestion(id)),
    saveAccount: (input) => changeBranch(() => api.saveAccount(input)),
    appendBranchCommands: (id, commands) =>
      changeBranch(() => api.appendBranchCommands(id, commands)),
    undoBranch: (id) => changeBranch(() => api.undoBranch(id)),
    saveBranch: (id) => changeBranch(() => api.saveBranch(id)),
    shareBranch: (id) => changeBranch(() => api.shareBranch(id)),
    discardBranch: (id) => changeBranch(() => api.discardBranch(id)),
    releaseVersion: (journeyId, note) =>
      changeThenRefetch(
        () => api.releaseVersion(journeyId, note),
        () => Promise.all([refresh(), refreshBranches()]),
      ),
    fileReleaseProposal: (input) => changeFlow(() => api.fileReleaseProposal(input)),
    editProposal: (id, patch) => changeFlow(() => api.editProposal(id, patch)),
    // A merge changes the state and the branches as well, and a decline the branches, so all
    // three are fetched again whatever the outcome.
    decideProposal: (id, input) =>
      changeThenRefetch(
        () => api.decideProposal(id, input),
        () => Promise.all([refreshFlow(), refresh(), refreshBranches()]),
      ),
    openInvestigation: (input) => changeFlow(() => api.openInvestigation(input)),
    setInvestigationStatus: (id, status) =>
      changeFlow(() => api.setInvestigationStatus(id, status)),
    clearNarrative: (journeyId) => changeFlow(() => api.clearNarrative(journeyId)),
    clearError: () => {
      update({ lastError: null });
    },
  };
}
