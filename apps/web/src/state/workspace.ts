import type { AnyCommand, Id, WorkspaceState } from '@journeymapper/model';

import {
  fetchHistory,
  fetchState,
  fetchUndoState,
  postCommands,
  postRedo,
  postUndo,
} from '../api/client';
import type { ApiClient } from '../api/client';
import { subscribeLive } from '../api/live';
import type { LiveStatus } from '../api/live';
import type { ApiError, ApiResult, UndoState, WriteResponse } from '../api/types';

// The workspace store (contract 6.4): the server's state, kept fresh. The server tells the app
// that something changed and the app fetches the state again (B22), so there is no patching
// and nothing to get out of step. The store is plain TypeScript; `useWorkspace` wires it to React.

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
  /** Writes in flight. */
  pending: number;
}

export interface WorkspaceStore {
  /** The current view: a new object only when something changed. */
  get(): WorkspaceView;
  subscribe(listener: () => void): () => void;
  start(): void;
  stop(): void;
  refresh(): Promise<void>;
  send(journeyId: Id | null, commands: AnyCommand[]): Promise<ApiResult<WriteResponse>>;
  undo(journeyId: Id): Promise<ApiResult<WriteResponse>>;
  redo(journeyId: Id): Promise<ApiResult<WriteResponse>>;
  loadUndoState(journeyId: Id): Promise<void>;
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
  subscribeLive,
};

function sameUndoState(a: UndoState, b: UndoState): boolean {
  return a.canUndo === b.canUndo && a.canRedo === b.canRedo;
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
  };
  const listeners = new Set<() => void>();

  // Each stop() starts a new generation. A response that belongs to an older one reached a
  // store that has been stopped since it asked, so it is ignored.
  let generation = 0;
  let started = false;
  let unsubscribeLive: (() => void) | null = null;

  // Refetching: `inFlight` is the one running chain of state fetches, and `again` records that
  // something asked for a refresh while a fetch was in flight.
  let inFlight: Promise<void> | null = null;
  let again = false;
  /** Set by a hello whose seq is below ours: the server's log was reset, so take its next state. */
  let acceptAnySeq = false;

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

  function refresh(): Promise<void> {
    if (inFlight !== null) {
      // Any number of asks while a fetch is in flight make exactly one more fetch after it.
      again = true;
      return inFlight;
    }
    inFlight = runRefreshes(generation);
    return inFlight;
  }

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

  function start(): void {
    if (started) {
      return;
    }
    started = true;
    const gen = generation;
    unsubscribeLive = api.subscribeLive({
      onHello(seq) {
        if (gen === generation && seq !== view.seq) {
          // A lower seq means the server started again on another log, such as after
          // `pnpm seed --reset`; without this the stale-response rule would keep the old state.
          if (seq < view.seq) {
            acceptAnySeq = true;
          }
          void refresh();
        }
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
      onStatus(live) {
        if (gen === generation) {
          update({ live });
        }
      },
    });
    void refresh();
  }

  function stop(): void {
    generation += 1;
    started = false;
    inFlight = null;
    again = false;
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
    send: (journeyId, commands) => write(() => api.postCommands(journeyId, commands)),
    undo: (journeyId) => write(() => api.postUndo(journeyId)),
    redo: (journeyId) => write(() => api.postRedo(journeyId)),
    loadUndoState,
    clearError: () => {
      update({ lastError: null });
    },
  };
}
