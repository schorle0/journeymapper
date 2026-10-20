import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { LOCAL_USER } from '@journeymapper/model';
import type { AnyCommand, Id, LogEntry } from '@journeymapper/model';
import { fixtureId } from '@journeymapper/model/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadSeed } from '../seed/load.js';
import { BlueprintStore } from '../store/index.js';
import { MAX_BODY_BYTES } from './body.js';
import type { HistoryResponse, StateResponse, UndoState, WriteResponse } from './routes.js';
import { startServer } from './server.js';
import type { RunningServer, ServerOptions } from './server.js';
import { getJson, postJson, rawRequest } from './testing.js';

// The HTTP API against a real server on a free port (contract 3.2 to 3.4): every route's
// success shape, every error path, the Host and Origin checks, and undo through the API.

const NOW = '2026-10-17T12:00:00.000Z';
const CLOCK = '2026-10-18T09:30:00.000Z';
const DEV_ORIGIN = 'http://localhost:5173';

interface Setup {
  store: BlueprintStore;
  server: RunningServer;
  url: string;
  /** The seed's main journey and its child journey. */
  frailty: Id;
  medicines: Id;
  /** How many log entries the seed wrote. */
  entries: number;
  /** The frailty journey's first two stages. */
  stages: [Id, Id];
}

let setup: Setup;

function defined<T>(value: T | undefined, what: string): T {
  if (value === undefined) {
    throw new Error(`Expected ${what}.`);
  }
  return value;
}

/** A store loaded with the seed, served on a free port with a fixed clock. */
async function start(options: Partial<ServerOptions> = {}): Promise<Setup> {
  const store = BlueprintStore.open(':memory:');
  const loaded = loadSeed(store, { now: NOW });
  if (!loaded.ok) {
    throw new Error(loaded.error.message);
  }
  const frailty = defined(loaded.value.journeyIds.frailty, 'the frailty journey');
  const medicines = defined(loaded.value.journeyIds.medicines, 'the medicines journey');
  const stageIds = defined(store.getJourney(frailty), 'the journey').draft.journey.stageIds;
  const server = await startServer({
    store,
    port: 0,
    now: () => CLOCK,
    extraOrigins: [DEV_ORIGIN],
    ...options,
  });
  return {
    store,
    server,
    url: server.url,
    frailty,
    medicines,
    entries: loaded.value.entries,
    stages: [defined(stageIds[0], 'a first stage'), defined(stageIds[1], 'a second stage')],
  };
}

beforeEach(async () => {
  setup = await start();
});

afterEach(async () => {
  await setup.server.close();
  setup.store.close();
});

function rename(stageId: Id, name: string): AnyCommand {
  return { type: 'renameStage', stageId, name };
}

function errorOf(body: unknown): { code: string; message: string; index?: number } {
  return (body as { error: { code: string; message: string; index?: number } }).error;
}

async function getState(): Promise<StateResponse> {
  const { status, body } = await getJson(`${setup.url}/api/state`);
  expect(status).toBe(200);
  return body as StateResponse;
}

describe('startServer', () => {
  it('listens on a free loopback port and gives its url', () => {
    expect(setup.server.port).toBeGreaterThan(0);
    expect(setup.server.url).toBe(`http://127.0.0.1:${setup.server.port}`);
  });

  it.each(['0.0.0.0', '::', '192.168.1.20', 'example.com', ''])(
    'refuses to listen on the host %j',
    async (host) => {
      const store = BlueprintStore.open(':memory:');
      try {
        await expect(startServer({ store, port: 0, host })).rejects.toThrow(
          /only listens on loopback/,
        );
      } finally {
        store.close();
      }
    },
  );

  it('refuses a port outside 0 to 65535', async () => {
    const store = BlueprintStore.open(':memory:');
    try {
      for (const port of [-1, 65536, 1.5, Number.NaN]) {
        await expect(startServer({ store, port })).rejects.toThrow(/port must be a whole number/);
      }
    } finally {
      store.close();
    }
  });

  it('listens on localhost when asked, and says so in its url', async () => {
    const store = BlueprintStore.open(':memory:');
    const server = await startServer({ store, port: 0, host: 'localhost' });
    try {
      expect(server.url).toBe(`http://localhost:${server.port}`);
      expect((await getJson(`${server.url}/api/health`)).body).toStrictEqual({ ok: true, seq: 0 });
    } finally {
      await server.close();
      store.close();
    }
  });

  it('rejects when the port is already in use', async () => {
    const store = BlueprintStore.open(':memory:');
    try {
      await expect(startServer({ store, port: setup.server.port })).rejects.toMatchObject({
        code: 'EADDRINUSE',
      });
    } finally {
      store.close();
    }
  });

  it('closes every connection, once, so nothing is left open', async () => {
    const { server } = setup;
    await getJson(`${setup.url}/api/health`);
    const first = server.close();
    expect(server.close()).toBe(first);
    await first;
    await expect(fetch(`${setup.url}/api/health`)).rejects.toThrow();
  });
});

describe('the routes', () => {
  it('GET /api/health is alive and gives the last seq, with the API headers', async () => {
    const response = await fetch(`${setup.url}/api/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({ ok: true, seq: setup.entries });
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    const cors = [...response.headers.keys()].filter((name) => name.startsWith('access-control-'));
    expect(cors).toStrictEqual([]);
  });

  it('HEAD /api/health sends the headers only', async () => {
    const response = await rawRequest(setup.server.port, { method: 'HEAD', path: '/api/health' });
    expect(response.status).toBe(200);
    expect(response.body).toBe('');
    expect(response.headers['content-type']).toBe('application/json; charset=utf-8');
  });

  it('GET /api/state gives the whole workspace and the last seq', async () => {
    const body = await getState();
    expect(body.seq).toBe(setup.entries);
    expect(body.state).toStrictEqual(setup.store.state());
  });

  it('GET /api/state gives seq 0 for an empty store', async () => {
    const store = BlueprintStore.open(':memory:');
    const server = await startServer({ store, port: 0 });
    try {
      const { body } = await getJson(`${server.url}/api/state`);
      expect(body).toStrictEqual({ seq: 0, state: { services: {}, journeys: {}, versions: {} } });
    } finally {
      await server.close();
      store.close();
    }
  });

  it('POST /api/commands writes one do entry as the local user, with the server clock', async () => {
    const [first, second] = setup.stages;
    const { status, body, headers } = await postJson(`${setup.url}/api/commands`, {
      journeyId: setup.frailty,
      commands: [rename(first, 'Come in'), rename(second, 'Look closer')],
    });
    expect(status).toBe(200);
    expect(headers.get('cache-control')).toBe('no-store');
    const expected: WriteResponse = {
      seq: setup.entries + 1,
      journeyId: setup.frailty,
      kind: 'do',
      events: [
        { type: 'changed', entity: 'stage', id: first },
        { type: 'changed', entity: 'stage', id: second },
      ],
      undo: { canUndo: true, canRedo: false },
    };
    expect(body).toStrictEqual(expected);

    const entry = setup.store.readLog().at(-1);
    expect(entry).toMatchObject({
      seq: setup.entries + 1,
      at: CLOCK,
      actor: LOCAL_USER,
      kind: 'do',
      targetSeq: null,
    });
    expect((await getState()).state.journeys[setup.frailty]?.draft.stages[first]?.name).toBe(
      'Come in',
    );
  });

  it('POST /api/commands writes workspace commands with journeyId null and no undo state', async () => {
    const serviceId = fixtureId(500);
    const { status, body } = await postJson(`${setup.url}/api/commands`, {
      journeyId: null,
      commands: [
        { type: 'createService', service: { id: serviceId, name: 'Pharmacy', audience: '' } },
      ],
    });
    expect(status).toBe(200);
    expect(body).toStrictEqual({
      seq: setup.entries + 1,
      journeyId: null,
      kind: 'do',
      events: [{ type: 'added', entity: 'service', id: serviceId }],
      undo: null,
    });
  });

  it('POST undo and redo write undo and redo entries, and undo-state follows', async () => {
    const undoState = async (): Promise<UndoState> =>
      (await getJson(`${setup.url}/api/journeys/${setup.frailty}/undo-state`)).body as UndoState;
    // The seed was written by the local user, so there is already something to undo.
    expect(await undoState()).toStrictEqual({ canUndo: true, canRedo: false });

    await postJson(`${setup.url}/api/commands`, {
      journeyId: setup.frailty,
      commands: [rename(setup.stages[0], 'Come in')],
    });
    const undone = await fetch(`${setup.url}/api/journeys/${setup.frailty}/undo`, {
      method: 'POST',
    });
    expect(undone.status).toBe(200);
    expect(await undone.json()).toStrictEqual({
      seq: setup.entries + 2,
      journeyId: setup.frailty,
      kind: 'undo',
      events: [{ type: 'changed', entity: 'stage', id: setup.stages[0] }],
      undo: { canUndo: true, canRedo: true },
    });
    expect(await undoState()).toStrictEqual({ canUndo: true, canRedo: true });

    // A body is optional; when there is one, it is JSON.
    const redone = await postJson(`${setup.url}/api/journeys/${setup.frailty}/redo`, {});
    expect(redone.status).toBe(200);
    expect(redone.body).toMatchObject({ seq: setup.entries + 3, kind: 'redo' });
    expect(await undoState()).toStrictEqual({ canUndo: true, canRedo: false });
    expect(setup.store.readLog().at(-1)).toMatchObject({
      kind: 'redo',
      targetSeq: setup.entries + 2,
      actor: LOCAL_USER,
      at: CLOCK,
    });
  });
});

describe('the error paths', () => {
  it('400 BAD_REQUEST for a body that is not JSON', async () => {
    const response = await fetch(`${setup.url}/api/commands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"journeyId": null, "commands": [',
    });
    expect(response.status).toBe(400);
    expect(errorOf(await response.json())).toStrictEqual({
      code: 'BAD_REQUEST',
      message: "The request body isn't valid JSON.",
    });
  });

  it.each([
    ['a list', []],
    ['null', null],
    ['a number', 7],
    ['no journeyId', { commands: [] }],
    ['a journeyId that is a number', { journeyId: 7, commands: [] }],
    ['no commands', { journeyId: null }],
    ['commands that are not a list', { journeyId: null, commands: { type: 'createService' } }],
    ['a key it does not use', { journeyId: null, commands: [], actor: LOCAL_USER }],
  ])('400 BAD_REQUEST for a body with %s', async (_, body) => {
    const response = await postJson(`${setup.url}/api/commands`, body);
    expect(response.status).toBe(400);
    expect(errorOf(response.body).code).toBe('BAD_REQUEST');
    expect(errorOf(response.body).message).toMatch(/journeyId/);
    expect(setup.store.readLog()).toHaveLength(setup.entries);
  });

  it('403 FORBIDDEN for a Host that is not loopback at the port, on every route', async () => {
    const { port } = setup.server;
    for (const host of ['evil.example', `evil.example:${port}`, '127.0.0.1:1', 'localhost']) {
      for (const path of ['/api/health', '/api/state', '/', '/api/events']) {
        const response = await rawRequest(port, { path, headers: { Host: host } });
        expect(response.status, `${host} ${path}`).toBe(403);
        expect(errorOf(JSON.parse(response.body)).code).toBe('FORBIDDEN');
      }
    }
    const write = await rawRequest(port, {
      method: 'POST',
      path: '/api/commands',
      headers: { Host: 'evil.example', 'Content-Type': 'application/json' },
      body: JSON.stringify({ journeyId: setup.frailty, commands: [rename(setup.stages[0], 'X')] }),
    });
    expect(write.status).toBe(403);
    expect(setup.store.readLog()).toHaveLength(setup.entries);
  });

  it('answers every loopback Host at its port, in any case', async () => {
    const { port } = setup.server;
    for (const host of [
      `127.0.0.1:${port}`,
      `localhost:${port}`,
      `[::1]:${port}`,
      `LOCALHOST:${port}`,
    ]) {
      const response = await rawRequest(port, { path: '/api/health', headers: { Host: host } });
      expect(response.status, host).toBe(200);
    }
  });

  it('403 FORBIDDEN for a write from another Origin; allowed origins and none succeed', async () => {
    const { port } = setup.server;
    const send = (origin: string | undefined, name: string) =>
      rawRequest(port, {
        method: 'POST',
        path: '/api/commands',
        headers: {
          'Content-Type': 'application/json',
          ...(origin === undefined ? {} : { Origin: origin }),
        },
        body: JSON.stringify({
          journeyId: setup.frailty,
          commands: [rename(setup.stages[0], name)],
        }),
      });

    for (const origin of [
      'https://evil.example',
      `http://evil.example:${port}`,
      'null',
      `https://127.0.0.1:${port}`,
    ]) {
      const response = await send(origin, 'Evil');
      expect(response.status, origin).toBe(403);
      expect(errorOf(JSON.parse(response.body)).code).toBe('FORBIDDEN');
    }
    const undo = await rawRequest(port, {
      method: 'POST',
      path: `/api/journeys/${setup.frailty}/undo`,
      headers: { Origin: 'https://evil.example' },
    });
    expect(undo.status).toBe(403);
    expect(setup.store.readLog()).toHaveLength(setup.entries);

    const allowed = [undefined, `http://127.0.0.1:${port}`, `http://localhost:${port}`, DEV_ORIGIN];
    for (const [index, origin] of allowed.entries()) {
      const response = await send(origin, `Name ${index}`);
      expect(response.status, origin ?? 'no Origin').toBe(200);
    }
    expect(setup.store.readLog()).toHaveLength(setup.entries + allowed.length);
  });

  it('lets reads through whatever their Origin, and never sends CORS headers', async () => {
    const response = await rawRequest(setup.server.port, {
      path: '/api/health',
      headers: { Origin: 'https://evil.example' },
    });
    expect(response.status).toBe(200);
    expect(
      Object.keys(response.headers).filter((name) => name.startsWith('access-control-')),
    ).toStrictEqual([]);

    const preflight = await rawRequest(setup.server.port, {
      method: 'OPTIONS',
      path: '/api/commands',
      headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' },
    });
    expect(preflight.status).toBe(403);
    expect(
      Object.keys(preflight.headers).filter((name) => name.startsWith('access-control-')),
    ).toStrictEqual([]);
  });

  it('404 NO_ROUTE for an unknown API route, whatever the method', async () => {
    for (const path of [
      '/api',
      '/api/',
      '/api/nothing',
      '/api/health/',
      '/api/journeys//undo',
      '/api/journeys/x/undo/more',
    ]) {
      const response = await fetch(`${setup.url}${path}`);
      expect(response.status, path).toBe(404);
      expect(errorOf(await response.json()).code).toBe('NO_ROUTE');
    }
    const post = await postJson(`${setup.url}/api/nothing`, {});
    expect(post.status).toBe(404);
    expect(errorOf(post.body).code).toBe('NO_ROUTE');
  });

  it('405 METHOD_NOT_ALLOWED for the wrong method, with Allow', async () => {
    const cases: [string, string, string][] = [
      ['GET', '/api/commands', 'POST'],
      ['GET', `/api/journeys/${setup.frailty}/undo`, 'POST'],
      ['POST', '/api/state', 'GET, HEAD'],
      ['PUT', '/api/health', 'GET, HEAD'],
      ['DELETE', `/api/journeys/${setup.frailty}/history`, 'GET, HEAD'],
      ['POST', '/api/events', 'GET, HEAD'],
      ['POST', '/', 'GET, HEAD'],
    ];
    for (const [method, path, allow] of cases) {
      const response = await rawRequest(setup.server.port, { method, path });
      expect(response.status, `${method} ${path}`).toBe(405);
      expect(response.headers.allow).toBe(allow);
      expect(errorOf(JSON.parse(response.body)).code).toBe('METHOD_NOT_ALLOWED');
    }
  });

  it('413 PAYLOAD_TOO_LARGE for a body over 1 MiB', async () => {
    const padding = 'x'.repeat(MAX_BODY_BYTES);
    const response = await fetch(`${setup.url}/api/commands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ journeyId: null, commands: [], padding }),
    });
    expect(response.status).toBe(413);
    expect(errorOf(await response.json()).code).toBe('PAYLOAD_TOO_LARGE');

    const undo = await fetch(`${setup.url}/api/journeys/${setup.frailty}/undo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ padding }),
    });
    expect(undo.status).toBe(413);
    expect(setup.store.readLog()).toHaveLength(setup.entries);

    // A body of exactly 1 MiB is read.
    const exact = JSON.stringify({ journeyId: null, commands: [] }).padEnd(MAX_BODY_BYTES, ' ');
    const fits = await fetch(`${setup.url}/api/commands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: exact,
    });
    expect(fits.status).toBe(422);
  });

  it('415 UNSUPPORTED_MEDIA_TYPE for a body that is not sent as JSON', async () => {
    const body = JSON.stringify({
      journeyId: setup.frailty,
      commands: [rename(setup.stages[0], 'X')],
    });
    const types = [
      undefined,
      'text/plain',
      'application/x-www-form-urlencoded',
      'application/jsonp',
    ];
    for (const type of types) {
      const response = await rawRequest(setup.server.port, {
        method: 'POST',
        path: '/api/commands',
        headers: type === undefined ? {} : { 'Content-Type': type },
        body,
      });
      expect(response.status, type ?? 'no Content-Type').toBe(415);
      expect(errorOf(JSON.parse(response.body)).code).toBe('UNSUPPORTED_MEDIA_TYPE');
    }
    // fetch labels a string body text/plain unless told otherwise.
    const unlabelled = await fetch(`${setup.url}/api/commands`, { method: 'POST', body });
    expect(unlabelled.status).toBe(415);
    const undo = await fetch(`${setup.url}/api/journeys/${setup.frailty}/undo`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: 'please',
    });
    expect(undo.status).toBe(415);
    expect(setup.store.readLog()).toHaveLength(setup.entries);

    const charset = await postJson(
      `${setup.url}/api/commands`,
      { journeyId: setup.frailty, commands: [rename(setup.stages[0], 'Y')] },
      { 'Content-Type': 'application/json; charset=utf-8' },
    );
    expect(charset.status).toBe(200);
  });

  it("422 with the model's code and message when the model rejects a command", async () => {
    const missing = fixtureId(990);
    const response = await postJson(`${setup.url}/api/commands`, {
      journeyId: setup.frailty,
      commands: [{ type: 'removeElement', elementId: missing }],
    });
    expect(response.status).toBe(422);
    const error = errorOf(response.body);
    expect(error.code).toBe('NOT_FOUND');
    expect(error.message).toContain(missing);
    expect(error.index).toBe(0);

    const scope = await postJson(`${setup.url}/api/commands`, {
      journeyId: null,
      commands: [rename(setup.stages[0], 'X')],
    });
    expect(scope.status).toBe(422);
    expect(errorOf(scope.body).code).toBe('WRONG_SCOPE');

    const none = await postJson(`${setup.url}/api/commands`, {
      journeyId: setup.frailty,
      commands: [],
    });
    expect(none.status).toBe(422);
    expect(errorOf(none.body)).toStrictEqual({
      code: 'INVALID_COMMAND',
      message: 'There are no commands to apply. Send at least one.',
    });
    expect(setup.store.readLog()).toHaveLength(setup.entries);
  });

  it('422 names the failing command of a 3-command write: a validation failure', async () => {
    const [first, second] = setup.stages;
    const response = await postJson(`${setup.url}/api/commands`, {
      journeyId: setup.frailty,
      commands: [rename(first, 'One'), rename(second, 'Two'), rename(first, '   ')],
    });
    expect(response.status).toBe(422);
    const error = errorOf(response.body);
    expect(error.code).toBe('INVALID_COMMAND');
    expect(error.index).toBe(2);
    expect(error.message).toMatch(/^Command 3 of 3/);
    expect(setup.store.readLog()).toHaveLength(setup.entries);
  });

  it('422 names the failing command of a 3-command write: an apply failure', async () => {
    const [first, second] = setup.stages;
    const response = await postJson(`${setup.url}/api/commands`, {
      journeyId: setup.frailty,
      commands: [
        rename(first, 'One'),
        { type: 'moveStage', stageId: second, toIndex: 99 },
        rename(second, 'Two'),
      ],
    });
    expect(response.status).toBe(422);
    const error = errorOf(response.body);
    expect(error.code).toBe('INVALID_POSITION');
    expect(error.index).toBe(1);
    expect(setup.store.readLog()).toHaveLength(setup.entries);
    expect((await getState()).state).toStrictEqual(setup.store.state());
  });

  it('422 NOT_FOUND for an undo or redo with nothing to act on', async () => {
    const redo = await postJson(`${setup.url}/api/journeys/${setup.frailty}/redo`, {});
    expect(redo.status).toBe(422);
    expect(errorOf(redo.body)).toStrictEqual({
      code: 'NOT_FOUND',
      message: 'There is nothing to redo.',
    });

    const missing = fixtureId(991);
    const undo = await fetch(`${setup.url}/api/journeys/${missing}/undo`, { method: 'POST' });
    expect(undo.status).toBe(422);
    expect(errorOf(await undo.json())).toStrictEqual({
      code: 'NOT_FOUND',
      message: 'There is nothing to undo.',
    });
  });

  it('500 INTERNAL when the store throws, logged to stderr', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      setup.store.close();
      const response = await fetch(`${setup.url}/api/state`);
      expect(response.status).toBe(500);
      expect(errorOf(await response.json())).toStrictEqual({
        code: 'INTERNAL',
        message: 'Something went wrong inside the server. Its log has the details.',
      });
      expect(logged).toHaveBeenCalled();
      // Close while the spy is on, so a poll of the closed store logs nothing after the test.
      await setup.server.close();
    } finally {
      logged.mockRestore();
    }
  });

  it('400 BAD_REQUEST for a broken %-escape in an API path', async () => {
    const response = await rawRequest(setup.server.port, {
      path: '/api/journeys/%E0%A4%A/history',
    });
    expect(response.status).toBe(400);
    expect(errorOf(JSON.parse(response.body)).code).toBe('BAD_REQUEST');
  });
});

describe('undo through the API restores the exact previous state', () => {
  const undo = (url: string, journeyId: Id) =>
    fetch(`${url}/api/journeys/${journeyId}/undo`, { method: 'POST' });
  const redo = (url: string, journeyId: Id) =>
    fetch(`${url}/api/journeys/${journeyId}/redo`, { method: 'POST' });

  /** One element of the seed, so the writes below touch real content. */
  function firstElementId(store: BlueprintStore, journeyId: Id): Id {
    const draft = defined(store.getJourney(journeyId), 'the journey').draft;
    return defined(Object.keys(draft.elements).sort()[0], 'an element');
  }

  it('after a one-command write, and redo gives back the state after it', async () => {
    const before = await getState();
    const elementId = firstElementId(setup.store, setup.frailty);
    const write = await postJson(`${setup.url}/api/commands`, {
      journeyId: setup.frailty,
      commands: [{ type: 'removeElement', elementId }],
    });
    expect(write.status).toBe(200);
    const after = await getState();
    expect(after.state.journeys[setup.frailty]).not.toStrictEqual(
      before.state.journeys[setup.frailty],
    );

    expect((await undo(setup.url, setup.frailty)).status).toBe(200);
    const undone = await getState();
    expect(undone.state.journeys[setup.frailty]).toStrictEqual(
      before.state.journeys[setup.frailty],
    );
    expect(undone.state).toStrictEqual(before.state);

    expect((await redo(setup.url, setup.frailty)).status).toBe(200);
    expect((await getState()).state).toStrictEqual(after.state);
  });

  it('after a multi-command write, blueprint and record commands together', async () => {
    const before = await getState();
    const [first, second] = setup.stages;
    const elementId = firstElementId(setup.store, setup.frailty);
    const write = await postJson(`${setup.url}/api/commands`, {
      journeyId: setup.frailty,
      commands: [
        rename(first, 'Come in'),
        { type: 'moveStage', stageId: second, toIndex: 0 },
        { type: 'updateElement', elementId, patch: { title: 'Changed', ownerRole: null } },
        {
          type: 'addEvidence',
          evidence: {
            id: fixtureId(600),
            attachedTo: elementId,
            strength: 'tested',
            summary: 'A trial showed it.',
            source: 'Ward trial',
            addedBy: LOCAL_USER,
            addedAt: CLOCK,
          },
        },
      ],
    });
    expect(write.status).toBe(200);
    const after = await getState();

    expect((await undo(setup.url, setup.frailty)).status).toBe(200);
    expect((await getState()).state).toStrictEqual(before.state);
    expect((await redo(setup.url, setup.frailty)).status).toBe(200);
    expect((await getState()).state).toStrictEqual(after.state);
    expect(setup.store.rebuild()).toStrictEqual(setup.store.state());
  });

  it('after closing and reopening a temp-file store', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'journeymapper-http-'));
    const path = join(dir, 'blueprint.sqlite');
    try {
      let store = BlueprintStore.open(path);
      const loaded = loadSeed(store, { now: NOW });
      if (!loaded.ok) {
        throw new Error(loaded.error.message);
      }
      const journeyId = defined(loaded.value.journeyIds.frailty, 'the frailty journey');
      let server = await startServer({ store, port: 0 });
      const before = (await getJson(`${server.url}/api/state`)).body as StateResponse;
      const elementId = firstElementId(store, journeyId);
      const write = await postJson(`${server.url}/api/commands`, {
        journeyId,
        commands: [
          { type: 'removeElement', elementId },
          {
            type: 'setIntendedOutcome',
            stageId: defined(store.getJourney(journeyId)?.draft.journey.stageIds[0], 'a stage'),
            intendedOutcome: '',
          },
        ],
      });
      expect(write.status).toBe(200);
      const after = (await getJson(`${server.url}/api/state`)).body as StateResponse;
      await server.close();
      store.close();

      store = BlueprintStore.open(path);
      server = await startServer({ store, port: 0 });
      try {
        expect((await getJson(`${server.url}/api/state`)).body).toStrictEqual(after);
        expect((await undo(server.url, journeyId)).status).toBe(200);
        expect(
          ((await getJson(`${server.url}/api/state`)).body as StateResponse).state,
        ).toStrictEqual(before.state);
        expect((await redo(server.url, journeyId)).status).toBe(200);
        expect(
          ((await getJson(`${server.url}/api/state`)).body as StateResponse).state,
        ).toStrictEqual(after.state);
      } finally {
        await server.close();
        store.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe('GET /api/journeys/:journeyId/history', () => {
  async function history(journeyId: Id, query = ''): Promise<LogEntry[]> {
    const { status, body } = await getJson(
      `${setup.url}/api/journeys/${journeyId}/history${query}`,
    );
    expect(status).toBe(200);
    return (body as HistoryResponse).entries;
  }

  it("gives the journey's entries newest first, 50 by default", async () => {
    const log = setup.store.readLog();
    const journeyEntries = log.filter((entry) => entry.journeyId === setup.frailty).reverse();
    expect(journeyEntries.length).toBeGreaterThan(50);
    const entries = await history(setup.frailty);
    expect(entries).toStrictEqual(journeyEntries.slice(0, 50));
    expect(entries.every((entry) => entry.journeyId === setup.frailty)).toBe(true);

    const medicines = await history(setup.medicines, '?limit=200');
    expect(medicines.length).toBeGreaterThan(0);
    expect(medicines.every((entry) => entry.journeyId === setup.medicines)).toBe(true);
  });

  it('respects limit, and caps it at 200', async () => {
    for (let index = 0; index < 220; index += 1) {
      const written = setup.store.execute(
        setup.frailty,
        [rename(setup.stages[0], `Name ${index}`)],
        LOCAL_USER,
        CLOCK,
      );
      expect(written.ok).toBe(true);
    }
    expect(await history(setup.frailty, '?limit=3')).toHaveLength(3);
    expect(await history(setup.frailty, '?limit=200')).toHaveLength(200);
    const capped = await history(setup.frailty, '?limit=500');
    expect(capped).toHaveLength(200);
    expect(capped[0]?.seq).toBe(setup.store.readLog().at(-1)?.seq);
    expect(capped.map((entry) => entry.seq)).toStrictEqual(
      [...capped.map((entry) => entry.seq)].sort((left, right) => right - left),
    );
  });

  it.each(['0', '-1', 'abc', '1.5', '1e3'])('400 BAD_REQUEST for limit=%s', async (limit) => {
    const response = await fetch(
      `${setup.url}/api/journeys/${setup.frailty}/history?limit=${limit}`,
    );
    expect(response.status).toBe(400);
    expect(errorOf(await response.json()).code).toBe('BAD_REQUEST');
  });

  it('with elementId, gives only the entries whose commands or inverse hold that id', async () => {
    const elementId = defined(
      Object.keys(
        defined(setup.store.getJourney(setup.frailty), 'the journey').draft.elements,
      ).sort()[0],
      'an element',
    );
    // One write that names the element, one that doesn't, and an undo whose inverse names it.
    await postJson(`${setup.url}/api/commands`, {
      journeyId: setup.frailty,
      commands: [{ type: 'updateElement', elementId, patch: { title: 'Renamed' } }],
    });
    await postJson(`${setup.url}/api/commands`, {
      journeyId: setup.frailty,
      commands: [rename(setup.stages[0], 'Unrelated')],
    });

    const entries = await history(setup.frailty, `?elementId=${elementId}&limit=200`);
    const mentions = (entry: LogEntry): boolean =>
      JSON.stringify([entry.commands, entry.inverse]).includes(`"${elementId}"`);
    const expected = setup.store
      .readLog()
      .filter((entry) => entry.journeyId === setup.frailty && mentions(entry))
      .reverse();
    expect(entries).toStrictEqual(expected);
    expect(entries.length).toBeGreaterThanOrEqual(2);
    expect(entries[0]?.commands).toStrictEqual([
      { type: 'updateElement', elementId, patch: { title: 'Renamed' } },
    ]);
    expect(entries.some((entry) => entry.commands.some((cmd) => cmd.type === 'renameStage'))).toBe(
      false,
    );

    expect(await history(setup.frailty, `?elementId=${fixtureId(992)}`)).toStrictEqual([]);
    // An empty elementId is no filter.
    expect(await history(setup.frailty, '?elementId=&limit=5')).toHaveLength(5);
  });

  it('gives no entries for a journey that has none', async () => {
    expect(await history(fixtureId(993))).toStrictEqual([]);
  });
});
