import { emptyWorkspace } from '@journeymapper/model';
import type { AnyCommand, LogEntry, Suggestion } from '@journeymapper/model';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  acceptSuggestion,
  createClient,
  fetchHistory,
  fetchState,
  fetchSuggestions,
  fetchUndoState,
  postCommands,
  postRedo,
  postUndo,
  rejectSuggestion,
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

const SUGGESTION: Suggestion = {
  id: '01SUGGESTION',
  journeyId: JOURNEY,
  target: { kind: 'draft' },
  commands: [{ type: 'renameStage', stageId: 'S1', name: 'Arrival' }],
  summary: ["Rename the stage 'Access care' to 'Arrival'"],
  source: { kind: 'assistant', client: 'claude-code' },
  status: 'pending',
  createdAt: '2026-10-17T12:00:00.000Z',
};
const ISSUES = [
  {
    index: 3,
    path: 'element.stageId',
    code: 'UNKNOWN_PLACEHOLDER',
    message: 'Command 4 (addElement "Call"), element.stageId: "$return" isn\u2019t defined.',
  },
  { index: null, path: '', code: 'EMPTY', message: 'The suggestion has no commands.' },
];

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

describe('fetchSuggestions', () => {
  it('gets /api/suggestions with no query when it is given none', async () => {
    const body = { rev: 4, suggestions: [SUGGESTION] };
    const fake = answering(jsonResponse(body));

    const result = await createClient(fake).fetchSuggestions();

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/suggestions');
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    expect(result).toEqual({ ok: true, value: body });
  });

  it('sends status and journeyId as query parameters, and only the ones it is given', async () => {
    const both = answering(jsonResponse({ rev: 0, suggestions: [] }));
    const statusOnly = answering(jsonResponse({ rev: 0, suggestions: [] }));
    const journeyOnly = answering(jsonResponse({ rev: 0, suggestions: [] }));
    const neither = answering(jsonResponse({ rev: 0, suggestions: [] }));

    await createClient(both).fetchSuggestions({ status: 'pending', journeyId: JOURNEY });
    await createClient(statusOnly).fetchSuggestions({ status: 'partly' });
    await createClient(journeyOnly).fetchSuggestions({ journeyId: JOURNEY });
    await createClient(neither).fetchSuggestions({});

    expect(sentRequest(both).url).toBe(`/api/suggestions?status=pending&journeyId=${JOURNEY}`);
    expect(sentRequest(statusOnly).url).toBe('/api/suggestions?status=partly');
    expect(sentRequest(journeyOnly).url).toBe(`/api/suggestions?journeyId=${JOURNEY}`);
    expect(sentRequest(neither).url).toBe('/api/suggestions');
  });

  it('encodes the journey id so it cannot add parameters', async () => {
    const fake = answering(jsonResponse({ rev: 0, suggestions: [] }));

    await createClient(fake).fetchSuggestions({ journeyId: 'a&status=rejected b#c' });

    const query = new URL(sentRequest(fake).url, 'http://localhost').searchParams;
    expect(query.get('journeyId')).toBe('a&status=rejected b#c');
    expect(query.has('status')).toBe(false);
  });

  it('returns the rev and the suggestions in the server’s order', async () => {
    const older = { ...SUGGESTION, id: '01OLDER', status: 'rejected' } as const;
    const fake = answering(jsonResponse({ rev: 9, suggestions: [SUGGESTION, older] }));

    const result = await createClient(fake).fetchSuggestions();

    expect(result).toEqual({ ok: true, value: { rev: 9, suggestions: [SUGGESTION, older] } });
  });

  it('accepts an empty list', async () => {
    const result = await createClient(
      answering(jsonResponse({ rev: 0, suggestions: [] })),
    ).fetchSuggestions({ status: 'pending' });

    expect(result).toEqual({ ok: true, value: { rev: 0, suggestions: [] } });
  });

  it('is BAD_RESPONSE when the body is not a rev and a list of suggestions', async () => {
    const wrong = [
      {},
      [],
      null,
      'ok',
      [SUGGESTION],
      { suggestions: [] },
      { rev: '4', suggestions: [] },
      { rev: 4 },
      { rev: 4, suggestions: {} },
      { rev: 4, suggestions: [{}] },
      { rev: 4, suggestions: [SUGGESTION, null] },
      { rev: 4, suggestions: [{ ...SUGGESTION, status: 'done' }] },
      { rev: 4, suggestions: [{ ...SUGGESTION, id: 7 }] },
      { rev: 4, suggestions: [{ ...SUGGESTION, journeyId: undefined }] },
      { rev: 4, suggestions: [{ ...SUGGESTION, target: 'draft' }] },
      { rev: 4, suggestions: [{ ...SUGGESTION, commands: {} }] },
      { rev: 4, suggestions: [{ ...SUGGESTION, summary: 'one line' }] },
    ];
    for (const body of wrong) {
      expect(await createClient(answering(jsonResponse(body))).fetchSuggestions()).toStrictEqual({
        ok: false,
        error: { status: 200, code: 'BAD_RESPONSE', message: BAD_RESPONSE_MESSAGE },
      });
    }
  });
});

describe('acceptSuggestion', () => {
  const ACCEPTED: Suggestion = { ...SUGGESTION, status: 'partly' };

  it('posts { lines } as JSON to the suggestion’s accept route', async () => {
    const body = { suggestion: ACCEPTED, writes: [WRITE_RESPONSE] };
    const fake = answering(jsonResponse(body));

    const result = await createClient(fake).acceptSuggestion('01SUGGESTION', [0, 2, 3]);

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/suggestions/01SUGGESTION/accept');
    expect(init.method).toBe('POST');
    expect(headersOf(init).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toStrictEqual({ lines: [0, 2, 3] });
    expect(result).toEqual({ ok: true, value: body });
  });

  it('returns every write, as a new journey’s accept makes two', async () => {
    const body = {
      suggestion: { ...ACCEPTED, status: 'accepted' },
      writes: [
        { ...WRITE_RESPONSE, seq: 7, journeyId: null, undo: null },
        { ...WRITE_RESPONSE, seq: 8 },
      ],
    };

    const result = await createClient(answering(jsonResponse(body))).acceptSuggestion('S', [0]);

    expect(result).toEqual({ ok: true, value: body });
  });

  it('encodes the id in the path', async () => {
    const fake = answering(jsonResponse({ suggestion: ACCEPTED, writes: [] }));

    await createClient(fake).acceptSuggestion('a/b c?d', [0]);

    expect(sentRequest(fake).url).toBe('/api/suggestions/a%2Fb%20c%3Fd/accept');
  });

  it('sends the lines it is given, even none, and leaves it to the server to refuse', async () => {
    const fake = answering(jsonResponse({ suggestion: ACCEPTED, writes: [] }));

    await createClient(fake).acceptSuggestion('S', []);

    expect(JSON.parse(sentRequest(fake).init.body as string)).toStrictEqual({ lines: [] });
  });

  it('is BAD_RESPONSE when the body is not a suggestion and its writes', async () => {
    const wrong = [
      {},
      [],
      null,
      { suggestion: ACCEPTED },
      { writes: [] },
      { suggestion: {}, writes: [] },
      { suggestion: { ...ACCEPTED, status: 'done' }, writes: [] },
      { suggestion: ACCEPTED, writes: {} },
      { suggestion: ACCEPTED, writes: [{}] },
      { suggestion: ACCEPTED, writes: [WRITE_RESPONSE, { ...WRITE_RESPONSE, seq: '8' }] },
      { suggestion: ACCEPTED, writes: [{ ...WRITE_RESPONSE, kind: 'redone' }] },
      WRITE_RESPONSE,
    ];
    for (const body of wrong) {
      expect(
        await createClient(answering(jsonResponse(body))).acceptSuggestion('S', [0]),
      ).toStrictEqual({
        ok: false,
        error: { status: 200, code: 'BAD_RESPONSE', message: BAD_RESPONSE_MESSAGE },
      });
    }
  });
});

describe('rejectSuggestion', () => {
  const REJECTED: Suggestion = { ...SUGGESTION, status: 'rejected' };

  it('posts an empty JSON object to the suggestion’s reject route', async () => {
    const body = { suggestion: REJECTED };
    const fake = answering(jsonResponse(body));

    const result = await createClient(fake).rejectSuggestion('01SUGGESTION');

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/suggestions/01SUGGESTION/reject');
    expect(init.method).toBe('POST');
    expect(headersOf(init).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toStrictEqual({});
    expect(result).toEqual({ ok: true, value: body });
  });

  it('encodes the id in the path', async () => {
    const fake = answering(jsonResponse({ suggestion: REJECTED }));

    await createClient(fake).rejectSuggestion('a/b c');

    expect(sentRequest(fake).url).toBe('/api/suggestions/a%2Fb%20c/reject');
  });

  it('is BAD_RESPONSE when the body is not a suggestion', async () => {
    const wrong = [
      {},
      [],
      null,
      'ok',
      { suggestion: null },
      { suggestion: {} },
      { suggestion: { ...REJECTED, summary: undefined } },
      REJECTED,
    ];
    for (const body of wrong) {
      expect(await createClient(answering(jsonResponse(body))).rejectSuggestion('S')).toStrictEqual(
        {
          ok: false,
          error: { status: 200, code: 'BAD_RESPONSE', message: BAD_RESPONSE_MESSAGE },
        },
      );
    }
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

  it('passes the index and the issues of a suggestion through as the server sent them', async () => {
    const fake = answering(
      jsonResponse(
        {
          error: {
            code: 'INVALID_SUGGESTION',
            message: 'The suggestion has 2 problems, so nothing was filed.',
            index: 3,
            issues: ISSUES,
          },
        },
        422,
      ),
    );

    const result = await createClient(fake).acceptSuggestion('S', [0]);

    expect(result).toStrictEqual({
      ok: false,
      error: {
        status: 422,
        code: 'INVALID_SUGGESTION',
        message: 'The suggestion has 2 problems, so nothing was filed.',
        index: 3,
        issues: ISSUES,
      },
    });
  });

  it('passes an empty issues list through too', async () => {
    const fake = answering(
      jsonResponse({ error: { code: 'INVALID_SUGGESTION', message: 'm', issues: [] } }, 422),
    );

    const result = await createClient(fake).rejectSuggestion('S');

    expect(result).toStrictEqual({
      ok: false,
      error: { status: 422, code: 'INVALID_SUGGESTION', message: 'm', issues: [] },
    });
  });

  it('keeps the error but leaves out issues that are not a list of issues', async () => {
    const notIssues = [
      'none',
      {},
      7,
      null,
      [null],
      [{}],
      [{ ...ISSUES[0], index: '3' }],
      [{ ...ISSUES[0], path: undefined }],
      [{ ...ISSUES[0], code: 4 }],
      [{ ...ISSUES[0], message: null }],
      // One bad entry spoils the list: a partial list would give the wrong count of problems.
      [ISSUES[0], { index: 1 }],
    ];
    for (const issues of notIssues) {
      const fake = answering(
        jsonResponse({ error: { code: 'INVALID_SUGGESTION', message: 'm', issues } }, 422),
      );

      expect(await createClient(fake).fetchSuggestions()).toStrictEqual({
        ok: false,
        error: { status: 422, code: 'INVALID_SUGGESTION', message: 'm' },
      });
    }
  });

  it('passes a 409 NOT_PENDING and a 403 FORBIDDEN through from the suggestion calls', async () => {
    const notPending = {
      error: { code: 'NOT_PENDING', message: 'This suggestion was already accepted.' },
    };
    const forbidden = {
      error: { code: 'FORBIDDEN', message: 'Suggestions are accepted or rejected in the app.' },
    };

    expect(
      await createClient(answering(jsonResponse(notPending, 409))).acceptSuggestion('S', [0]),
    ).toStrictEqual({
      ok: false,
      error: { status: 409, code: 'NOT_PENDING', message: 'This suggestion was already accepted.' },
    });
    expect(
      await createClient(answering(jsonResponse(forbidden, 403))).rejectSuggestion('S'),
    ).toStrictEqual({
      ok: false,
      error: {
        status: 403,
        code: 'FORBIDDEN',
        message: 'Suggestions are accepted or rejected in the app.',
      },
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
    expect(await makeClient().fetchSuggestions()).toStrictEqual(expected);
    expect(await makeClient().acceptSuggestion('S', [0])).toStrictEqual(expected);
    expect(await makeClient().rejectSuggestion('S')).toStrictEqual(expected);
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
    expect(await client.fetchSuggestions({ status: 'pending' })).toStrictEqual(NETWORK_FAILURE);
    expect(await client.acceptSuggestion('S', [0, 1])).toStrictEqual(NETWORK_FAILURE);
    expect(await client.rejectSuggestion('S')).toStrictEqual(NETWORK_FAILURE);
  });

  it('is NETWORK when fetch throws before it returns a promise', async () => {
    const fake = vi.fn<FetchLike>().mockImplementation(() => {
      throw new TypeError('Invalid URL');
    });

    expect(await createClient(fake).fetchState()).toStrictEqual(NETWORK_FAILURE);
  });

  it('is NETWORK, keeping the status, when a proxy answers a 5xx that is not JSON to a suggestion call', async () => {
    const page = '<html><body>Bad gateway</body></html>';
    const unreachable = {
      ok: false,
      error: { status: 502, code: 'NETWORK', message: NETWORK_MESSAGE },
    };
    const makeClient = () => createClient(answering(new Response(page, { status: 502 })));

    expect(await makeClient().fetchSuggestions()).toStrictEqual(unreachable);
    expect(await makeClient().acceptSuggestion('S', [0])).toStrictEqual(unreachable);
    expect(await makeClient().rejectSuggestion('S')).toStrictEqual(unreachable);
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

  it('exports the three suggestion calls', async () => {
    const calls: { url: string; method: string | undefined; body: unknown }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn<FetchLike>().mockImplementation((url, init) => {
        calls.push({
          url,
          method: init?.method,
          body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
        });
        return Promise.resolve(jsonResponse(null, 418));
      }),
    );

    await fetchSuggestions({ status: 'pending' });
    await acceptSuggestion('S1', [0, 1]);
    await rejectSuggestion('S1');

    expect(calls).toEqual([
      { url: '/api/suggestions?status=pending', method: 'GET', body: undefined },
      { url: '/api/suggestions/S1/accept', method: 'POST', body: { lines: [0, 1] } },
      { url: '/api/suggestions/S1/reject', method: 'POST', body: {} },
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

  it('keeps the suggestion calls on its own origin whatever the id or query holds', async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn<FetchLike>().mockImplementation((url) => {
        urls.push(url);
        return Promise.resolve(jsonResponse(null, 500));
      }),
    );

    await fetchSuggestions({ journeyId: 'http://evil.example/x' });
    await acceptSuggestion('//evil.example', [0]);
    await rejectSuggestion('../../state');

    expect(urls).toHaveLength(3);
    for (const url of urls) {
      expect(url.startsWith('/api/suggestions')).toBe(true);
      expect(new URL(url, 'http://app.test').origin).toBe('http://app.test');
    }
    expect(new URL(urls[2] ?? '', 'http://app.test').pathname).toBe(
      '/api/suggestions/..%2F..%2Fstate/reject',
    );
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

  it('gives a result from the suggestion calls for any status and any body', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...STATUSES),
        fc.oneof(
          fc.string(),
          fc.json(),
          fc
            .record({ rev: fc.nat(), suggestions: fc.array(fc.jsonValue(), { maxLength: 3 }) })
            .map((body) => JSON.stringify(body)),
          fc
            .record({
              error: fc.record({
                code: fc.string(),
                message: fc.string(),
                index: fc.option(fc.nat(), { nil: undefined }),
                issues: fc.option(fc.array(fc.jsonValue(), { maxLength: 3 }), { nil: undefined }),
              }),
            })
            .map((body) => JSON.stringify(body)),
        ),
        async (status, text) => {
          const makeClient = () =>
            createClient(() => Promise.resolve(new Response(text, { status })));
          const results: ApiResult<unknown>[] = [
            await makeClient().fetchSuggestions({ status: 'pending' }),
            await makeClient().acceptSuggestion('S', [0, 2]),
            await makeClient().rejectSuggestion('S'),
          ];

          for (const result of results) {
            if (result.ok) {
              expect(status).toBeLessThan(300);
            } else {
              expect(result.error.status).toBe(status);
              expect(result.error.code).toBeTypeOf('string');
              expect(result.error.message).toBeTypeOf('string');
              for (const issue of result.error.issues ?? []) {
                expect(issue.message).toBeTypeOf('string');
                expect(issue.path).toBeTypeOf('string');
                expect(issue.code).toBeTypeOf('string');
              }
            }
          }
        },
      ),
      { numRuns: 60 },
    );
  });
});
