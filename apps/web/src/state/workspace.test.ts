import { emptyWorkspace } from '@journeymapper/model';
import type { AnyCommand, WorkspaceState } from '@journeymapper/model';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { FetchLike } from '../api/client';
import type { ApiError, ApiResult, StateResponse, UndoState, WriteResponse } from '../api/types';
import { createWorkspaceStore } from './workspace';
import type { ApiDeps } from './workspace';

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
    });
    expect(fetchState).not.toHaveBeenCalled();
    expect(subscribeLive).not.toHaveBeenCalled();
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
    const { store, fetchState, subscribeLive } = setup();

    store.start();
    store.start();

    expect(fetchState).toHaveBeenCalledTimes(1);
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

describe('the view', () => {
  it('is the same object until something changes', async () => {
    const { store, live } = await readyAt(5);
    const view = store.get();

    expect(store.get()).toBe(view);
    live().onHello(5);
    live().onChange({ seq: 5, journeyId: null, kind: 'do' });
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
    const { store, fetchState, live } = await readyAt(5);
    const handlers = live();

    store.stop();
    handlers.onChange({ seq: 9, journeyId: null, kind: 'do' });
    handlers.onHello(9);
    handlers.onStatus('open');
    await settle();

    expect(fetchState).not.toHaveBeenCalled();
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
        return Promise.resolve(
          new Response(JSON.stringify(stateAt(4)), {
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

    expect(requests).toEqual(['/api/state']);
    expect(store.get()).toMatchObject({ status: 'ready', seq: 4 });
    expect(sources.map((source) => source.url)).toEqual(['/api/events']);
    store.stop();
    expect(sources[0]?.closed).toBe(true);
  });
});
