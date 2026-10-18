import { emptyWorkspace } from '@journeymapper/model';
import type { AnyCommand, LogEntry } from '@journeymapper/model';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createClient,
  fetchHistory,
  fetchState,
  fetchUndoState,
  postCommands,
  postRedo,
  postUndo,
} from './client';
import type { FetchLike } from './client';
import type { ApiResult } from './types';

// A fake `fetch` answers each test's request, and the test reads back what was sent.

const NETWORK_MESSAGE = "Can't reach the local server. Start it with pnpm dev.";
const BAD_RESPONSE_MESSAGE = "The local server sent a response the app can't read.";

const JOURNEY = '01JOURNEY';
const COMMANDS: AnyCommand[] = [
  { type: 'renameStage', stageId: 'S1', name: 'Arrival' },
  { type: 'removeElement', elementId: 'E1' },
];
const UNDO_STATE = { canUndo: true, canRedo: false };
const WRITE_RESPONSE = {
  seq: 7,
  journeyId: JOURNEY,
  kind: 'do',
  events: [],
  undo: UNDO_STATE,
};
const LOG_ENTRY: LogEntry = {
  seq: 7,
  at: '2026-10-17T12:00:00.000Z',
  actor: { kind: 'person', userId: 'local' },
  journeyId: JOURNEY,
  kind: 'do',
  targetSeq: null,
  commands: COMMANDS,
  inverse: [],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** A fake fetch that answers with `response` once. */
function answering(response: Response | Promise<Response>) {
  return vi.fn<FetchLike>().mockImplementation(() => Promise.resolve(response));
}

/** The request the fake received: its URL and the options it was given. */
function sentRequest(fake: ReturnType<typeof answering>): { url: string; init: RequestInit } {
  expect(fake).toHaveBeenCalledTimes(1);
  const [url, init] = fake.mock.calls[0] ?? [];
  expect(url).toBeTypeOf('string');
  return { url: url ?? '', init: init ?? {} };
}

function headersOf(init: RequestInit): Headers {
  return new Headers(init.headers);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('fetchState', () => {
  it('gets /api/state and returns the response', async () => {
    const body = { seq: 12, state: emptyWorkspace() };
    const fake = answering(jsonResponse(body));

    const result = await createClient(fake).fetchState();

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/state');
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    expect(result).toEqual({ ok: true, value: body });
  });
});

describe('postCommands', () => {
  it('posts { journeyId, commands } as JSON to /api/commands', async () => {
    const fake = answering(jsonResponse(WRITE_RESPONSE));

    const result = await createClient(fake).postCommands(JOURNEY, COMMANDS);

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/commands');
    expect(init.method).toBe('POST');
    expect(headersOf(init).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toEqual({ journeyId: JOURNEY, commands: COMMANDS });
    expect(result).toEqual({ ok: true, value: WRITE_RESPONSE });
  });

  it('sends a null journeyId for workspace commands and accepts a null undo state', async () => {
    const reply = { ...WRITE_RESPONSE, journeyId: null, undo: null };
    const fake = answering(jsonResponse(reply));

    const result = await createClient(fake).postCommands(null, COMMANDS);

    const { init } = sentRequest(fake);
    expect(JSON.parse(init.body as string)).toEqual({ journeyId: null, commands: COMMANDS });
    expect(result).toEqual({ ok: true, value: reply });
  });
});

describe('postUndo and postRedo', () => {
  it('post to the journey with no body', async () => {
    const undoFake = answering(jsonResponse({ ...WRITE_RESPONSE, kind: 'undo' }));
    const redoFake = answering(jsonResponse({ ...WRITE_RESPONSE, kind: 'redo' }));

    const undone = await createClient(undoFake).postUndo(JOURNEY);
    const redone = await createClient(redoFake).postRedo(JOURNEY);

    const undoRequest = sentRequest(undoFake);
    expect(undoRequest.url).toBe(`/api/journeys/${JOURNEY}/undo`);
    expect(undoRequest.init.method).toBe('POST');
    expect(undoRequest.init.body).toBeUndefined();
    expect(headersOf(undoRequest.init).has('Content-Type')).toBe(false);
    const redoRequest = sentRequest(redoFake);
    expect(redoRequest.url).toBe(`/api/journeys/${JOURNEY}/redo`);
    expect(redoRequest.init.method).toBe('POST');
    expect(redoRequest.init.body).toBeUndefined();
    expect(undone).toEqual({ ok: true, value: { ...WRITE_RESPONSE, kind: 'undo' } });
    expect(redone).toEqual({ ok: true, value: { ...WRITE_RESPONSE, kind: 'redo' } });
  });

  it('encode the journey id in the path', async () => {
    const fake = answering(jsonResponse(WRITE_RESPONSE));

    await createClient(fake).postUndo('a/b c');

    expect(sentRequest(fake).url).toBe('/api/journeys/a%2Fb%20c/undo');
  });
});

describe('fetchUndoState', () => {
  it('gets the journey’s undo state', async () => {
    const fake = answering(jsonResponse(UNDO_STATE));

    const result = await createClient(fake).fetchUndoState(JOURNEY);

    const { url, init } = sentRequest(fake);
    expect(url).toBe(`/api/journeys/${JOURNEY}/undo-state`);
    expect(init.method).toBe('GET');
    expect(result).toEqual({ ok: true, value: UNDO_STATE });
  });
});

describe('fetchHistory', () => {
  it('gets the history with no query when it is given only a journey', async () => {
    const fake = answering(jsonResponse({ entries: [LOG_ENTRY] }));

    const result = await createClient(fake).fetchHistory(JOURNEY);

    const { url, init } = sentRequest(fake);
    expect(url).toBe(`/api/journeys/${JOURNEY}/history`);
    expect(init.method).toBe('GET');
    expect(result).toEqual({ ok: true, value: [LOG_ENTRY] });
  });

  it('sends elementId and limit as query parameters', async () => {
    const both = answering(jsonResponse({ entries: [] }));
    const elementOnly = answering(jsonResponse({ entries: [] }));
    const limitOnly = answering(jsonResponse({ entries: [] }));

    await createClient(both).fetchHistory(JOURNEY, 'E1', 25);
    await createClient(elementOnly).fetchHistory(JOURNEY, 'E1');
    await createClient(limitOnly).fetchHistory(JOURNEY, undefined, 25);

    expect(sentRequest(both).url).toBe(`/api/journeys/${JOURNEY}/history?elementId=E1&limit=25`);
    expect(sentRequest(elementOnly).url).toBe(`/api/journeys/${JOURNEY}/history?elementId=E1`);
    expect(sentRequest(limitOnly).url).toBe(`/api/journeys/${JOURNEY}/history?limit=25`);
  });

  it('encodes the element id so it cannot add parameters', async () => {
    const fake = answering(jsonResponse({ entries: [] }));

    await createClient(fake).fetchHistory(JOURNEY, 'a&limit=1 b');

    const query = new URL(sentRequest(fake).url, 'http://localhost').searchParams;
    expect(query.get('elementId')).toBe('a&limit=1 b');
    expect(query.has('limit')).toBe(false);
  });

  it('returns the entries list, not the body around it', async () => {
    const fake = answering(jsonResponse({ entries: [LOG_ENTRY, { ...LOG_ENTRY, seq: 6 }] }));

    const result = await createClient(fake).fetchHistory(JOURNEY);

    expect(result).toEqual({ ok: true, value: [LOG_ENTRY, { ...LOG_ENTRY, seq: 6 }] });
  });
});

describe('a server error', () => {
  it('passes its status, code, message and index through in the server’s own words', async () => {
    const fake = answering(
      jsonResponse(
        {
          error: {
            code: 'NOT_FOUND',
            message: 'There is no element 01E1 in this journey.',
            index: 1,
          },
        },
        422,
      ),
    );

    const result = await createClient(fake).postCommands(JOURNEY, COMMANDS);

    expect(result).toStrictEqual({
      ok: false,
      error: {
        status: 422,
        code: 'NOT_FOUND',
        message: 'There is no element 01E1 in this journey.',
        index: 1,
      },
    });
  });

  it('has no index when the server sent none', async () => {
    const fake = answering(
      jsonResponse(
        { error: { code: 'NO_ROUTE', message: 'There is no API route at /api/x.' } },
        404,
      ),
    );

    const result = await createClient(fake).fetchState();

    expect(result).toStrictEqual({
      ok: false,
      error: { status: 404, code: 'NO_ROUTE', message: 'There is no API route at /api/x.' },
    });
  });

  it('is read the same way from every function', async () => {
    const error = { error: { code: 'NOT_FOUND', message: 'There is no such journey.' } };
    const expected = {
      ok: false,
      error: { status: 422, code: 'NOT_FOUND', message: 'There is no such journey.' },
    };
    const makeClient = () => createClient(answering(jsonResponse(error, 422)));

    expect(await makeClient().fetchState()).toStrictEqual(expected);
    expect(await makeClient().postCommands(JOURNEY, [])).toStrictEqual(expected);
    expect(await makeClient().postUndo(JOURNEY)).toStrictEqual(expected);
    expect(await makeClient().postRedo(JOURNEY)).toStrictEqual(expected);
    expect(await makeClient().fetchUndoState(JOURNEY)).toStrictEqual(expected);
    expect(await makeClient().fetchHistory(JOURNEY)).toStrictEqual(expected);
  });
});

describe('no response at all', () => {
  const NETWORK_FAILURE = {
    ok: false,
    error: { status: 0, code: 'NETWORK', message: NETWORK_MESSAGE },
  };

  it('is NETWORK with status 0 when fetch rejects', async () => {
    const fake = vi.fn<FetchLike>().mockRejectedValue(new TypeError('Failed to fetch'));

    const client = createClient(fake);

    expect(await client.fetchState()).toStrictEqual(NETWORK_FAILURE);
    expect(await client.postCommands(JOURNEY, COMMANDS)).toStrictEqual(NETWORK_FAILURE);
    expect(await client.postUndo(JOURNEY)).toStrictEqual(NETWORK_FAILURE);
    expect(await client.postRedo(JOURNEY)).toStrictEqual(NETWORK_FAILURE);
    expect(await client.fetchUndoState(JOURNEY)).toStrictEqual(NETWORK_FAILURE);
    expect(await client.fetchHistory(JOURNEY)).toStrictEqual(NETWORK_FAILURE);
  });

  it('is NETWORK when fetch throws before it returns a promise', async () => {
    const fake = vi.fn<FetchLike>().mockImplementation(() => {
      throw new TypeError('Invalid URL');
    });

    expect(await createClient(fake).fetchState()).toStrictEqual(NETWORK_FAILURE);
  });

  it('is NETWORK when the connection drops while the body is read', async () => {
    const dropping = new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new TypeError('network error'));
        },
      }),
      { status: 200 },
    );

    expect(await createClient(answering(dropping)).fetchState()).toStrictEqual(NETWORK_FAILURE);
  });
});

describe('a response the app can’t read', () => {
  function badResponse(status: number) {
    return { ok: false, error: { status, code: 'BAD_RESPONSE', message: BAD_RESPONSE_MESSAGE } };
  }

  it('is BAD_RESPONSE with the HTTP status when the body is not JSON', async () => {
    const page = '<html><body>Bad gateway</body></html>';

    expect(
      await createClient(answering(new Response(page, { status: 200 }))).fetchState(),
    ).toStrictEqual(badResponse(200));
    expect(
      await createClient(answering(new Response(page, { status: 404 }))).fetchState(),
    ).toStrictEqual(badResponse(404));
  });

  it('is NETWORK, keeping the status, when a proxy answers a 5xx that is not JSON', async () => {
    const page = '<html><body>Bad gateway</body></html>';
    const unreachable = (status: number) => ({
      ok: false,
      error: { status, code: 'NETWORK', message: NETWORK_MESSAGE },
    });

    expect(
      await createClient(answering(new Response(page, { status: 502 }))).fetchState(),
    ).toStrictEqual(unreachable(502));
    expect(
      await createClient(answering(new Response('', { status: 500 }))).postUndo(JOURNEY),
    ).toStrictEqual(unreachable(500));
  });

  it('is BAD_RESPONSE when a success has the wrong top-level shape', async () => {
    const wrongState = [
      {},
      [],
      null,
      'ok',
      { seq: 3 },
      { seq: '3', state: emptyWorkspace() },
      { seq: 3, state: { services: {} } },
      { seq: 3, state: { services: [], journeys: {} } },
      { seq: 3, state: null },
    ];
    for (const body of wrongState) {
      expect(await createClient(answering(jsonResponse(body))).fetchState()).toStrictEqual(
        badResponse(200),
      );
    }

    const wrongWrite = [
      {},
      { ...WRITE_RESPONSE, seq: '7' },
      { ...WRITE_RESPONSE, journeyId: 12 },
      { ...WRITE_RESPONSE, kind: 'redone' },
      { ...WRITE_RESPONSE, events: {} },
      { ...WRITE_RESPONSE, undo: { canUndo: true } },
      { ...WRITE_RESPONSE, undo: undefined },
    ];
    for (const body of wrongWrite) {
      expect(
        await createClient(answering(jsonResponse(body))).postCommands(JOURNEY, []),
      ).toStrictEqual(badResponse(200));
      expect(await createClient(answering(jsonResponse(body))).postUndo(JOURNEY)).toStrictEqual(
        badResponse(200),
      );
      expect(await createClient(answering(jsonResponse(body))).postRedo(JOURNEY)).toStrictEqual(
        badResponse(200),
      );
    }

    const wrongUndoState = [{}, { canUndo: true }, { canUndo: 'yes', canRedo: false }, []];
    for (const body of wrongUndoState) {
      expect(
        await createClient(answering(jsonResponse(body))).fetchUndoState(JOURNEY),
      ).toStrictEqual(badResponse(200));
    }

    const wrongHistory = [{}, { entries: {} }, { entries: 'none' }, [LOG_ENTRY]];
    for (const body of wrongHistory) {
      expect(await createClient(answering(jsonResponse(body))).fetchHistory(JOURNEY)).toStrictEqual(
        badResponse(200),
      );
    }
  });

  it('is BAD_RESPONSE when an error status has no server error body', async () => {
    const bodies = [
      {},
      { message: 'nope' },
      { error: 'nope' },
      { error: { code: 'X' } },
      { error: { code: 4, message: 'm' } },
    ];
    for (const body of bodies) {
      expect(await createClient(answering(jsonResponse(body, 503))).fetchState()).toStrictEqual(
        badResponse(503),
      );
    }
  });

  it('is BAD_RESPONSE when an error body arrives with a success status', async () => {
    const body = { error: { code: 'NOT_FOUND', message: 'There is no such journey.' } };

    expect(await createClient(answering(jsonResponse(body))).fetchState()).toStrictEqual(
      badResponse(200),
    );
  });
});

describe('the default client', () => {
  it('sends its requests with the global fetch, looked up at the time of the call', async () => {
    const fake = answering(jsonResponse({ seq: 1, state: emptyWorkspace() }));
    vi.stubGlobal('fetch', fake);

    const result = await fetchState();

    expect(result.ok).toBe(true);
    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/state');
    expect(init.method).toBe('GET');
  });

  it('exports the six calls of the contract', async () => {
    const calls: { url: string; method: string | undefined }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn<FetchLike>().mockImplementation((url, init) => {
        calls.push({ url, method: init?.method });
        return Promise.resolve(jsonResponse(null, 418));
      }),
    );

    await fetchState();
    await postCommands(JOURNEY, COMMANDS);
    await postUndo(JOURNEY);
    await postRedo(JOURNEY);
    await fetchUndoState(JOURNEY);
    await fetchHistory(JOURNEY, 'E1', 5);

    expect(calls).toEqual([
      { url: '/api/state', method: 'GET' },
      { url: '/api/commands', method: 'POST' },
      { url: `/api/journeys/${JOURNEY}/undo`, method: 'POST' },
      { url: `/api/journeys/${JOURNEY}/redo`, method: 'POST' },
      { url: `/api/journeys/${JOURNEY}/undo-state`, method: 'GET' },
      { url: `/api/journeys/${JOURNEY}/history?elementId=E1&limit=5`, method: 'GET' },
    ]);
  });

  it('only ever asks for paths on its own origin', async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn<FetchLike>().mockImplementation((url) => {
        urls.push(url);
        return Promise.resolve(jsonResponse(null, 500));
      }),
    );

    await fetchState();
    await postCommands('http://evil.example/x', []);
    await postUndo('//evil.example');
    await fetchHistory('..', '../x', 1);

    expect(urls).toHaveLength(4);
    for (const url of urls) {
      expect(url.startsWith('/api/')).toBe(true);
      expect(new URL(url, 'http://app.test').origin).toBe('http://app.test');
    }
  });
});

describe('never throwing', () => {
  const STATUSES = [200, 201, 400, 404, 415, 422, 500, 502];

  it('gives a result for any status and any body, every one an ok value or a typed error', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...STATUSES),
        fc.oneof(
          fc.string(),
          fc.json(),
          // Bodies shaped like the server's real ones, so the success and error paths run too.
          fc
            .record({
              seq: fc.nat(),
              state: fc.record({ services: fc.object(), journeys: fc.object() }),
            })
            .map((body) => JSON.stringify(body)),
          fc
            .record({
              error: fc.record({
                code: fc.string(),
                message: fc.string(),
                index: fc.option(fc.nat(), { nil: undefined }),
              }),
            })
            .map((body) => JSON.stringify(body)),
        ),
        async (status, text) => {
          const results: ApiResult<unknown>[] = [];
          const makeClient = () =>
            createClient(() => Promise.resolve(new Response(text, { status })));
          results.push(await makeClient().fetchState());
          results.push(await makeClient().postCommands(JOURNEY, COMMANDS));
          results.push(await makeClient().postUndo(JOURNEY));
          results.push(await makeClient().postRedo(JOURNEY));
          results.push(await makeClient().fetchUndoState(JOURNEY));
          results.push(await makeClient().fetchHistory(JOURNEY, 'E1', 3));

          for (const result of results) {
            if (result.ok) {
              expect(status).toBeLessThan(300);
            } else {
              expect(result.error.status).toBe(status);
              expect(result.error.code).toBeTypeOf('string');
              expect(result.error.message).toBeTypeOf('string');
            }
          }
        },
      ),
      { numRuns: 60 },
    );
  });
});
