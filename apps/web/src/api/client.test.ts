import { emptyWorkspace } from '@journeymapper/model';
import type {
  AnyCommand,
  Branch,
  Command,
  GapView,
  LogEntry,
  Suggestion,
} from '@journeymapper/model';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  acceptSuggestion,
  appendBranchCommands,
  createClient,
  discardBranch,
  fetchBranches,
  fetchGaps,
  fetchHistory,
  fetchState,
  fetchSuggestions,
  fetchUndoState,
  postCommands,
  postRedo,
  postUndo,
  rejectSuggestion,
  releaseVersion,
  saveAccount,
  saveBranch,
  shareBranch,
  undoBranch,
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

const BRANCH: Branch = {
  id: '01BRANCH',
  journeyId: JOURNEY,
  baseVersionId: '01VERSION',
  author: { kind: 'person', userId: 'local' },
  authorRole: 'Community nurse',
  showName: false,
  account: { text: 'I visit at home and the plan is rarely there.', stageId: '01STAGE' },
  commands: [],
  status: 'pending',
  createdAt: '2026-10-19T12:00:00.000Z',
};
// An account as My step saves it.
const ACCOUNT = {
  journeyId: JOURNEY,
  authorRole: 'Community nurse',
  text: 'I visit at home and the plan is rarely there.',
  stageId: '01STAGE',
};
const BRANCH_COMMANDS: Command[] = [
  { type: 'renameStage', stageId: 'S1', name: 'Arrival' },
  { type: 'removeElement', elementId: 'E1' },
];
const GAP_VIEW: GapView = {
  gap: {
    id: '01GAP',
    journeyId: JOURNEY,
    stageId: '01STAGE',
    elementId: '01E1',
    kind: 'missing',
    branchIds: ['01BRANCH', '01OTHERBRANCH'],
  },
  stageName: 'Access care',
  title: 'Call the family',
  roles: ['Community nurse', 'GP'],
  reachedThreshold: false,
};
const BRANCH_ISSUES = [
  {
    index: 1,
    path: 'element.stageId',
    code: 'NOT_FOUND',
    message: 'Command 2 (addElement "Call"), element.stageId: there is no stage 01NOPE.',
  },
  { index: null, path: '', code: 'EMPTY', message: 'The branch has no commands.' },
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

describe('fetchBranches', () => {
  const SHARED: Branch = { ...BRANCH, id: '01SHARED', status: 'shared' };

  it('gets /api/branches with no query when it is given none', async () => {
    const body = { rev: 4, branches: [BRANCH] };
    const fake = answering(jsonResponse(body));

    const result = await createClient(fake).fetchBranches();

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/branches');
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    expect(result).toEqual({ ok: true, value: body });
  });

  it('sends journeyId and status as query parameters, and only the ones it is given', async () => {
    const answer = () => answering(jsonResponse({ rev: 0, branches: [] }));
    const both = answer();
    const journeyOnly = answer();
    const statusOnly = answer();
    const neither = answer();

    await createClient(both).fetchBranches({ journeyId: JOURNEY, status: 'shared' });
    await createClient(journeyOnly).fetchBranches({ journeyId: JOURNEY });
    await createClient(statusOnly).fetchBranches({ status: 'draft' });
    await createClient(neither).fetchBranches({});

    expect(sentRequest(both).url).toBe(`/api/branches?journeyId=${JOURNEY}&status=shared`);
    expect(sentRequest(journeyOnly).url).toBe(`/api/branches?journeyId=${JOURNEY}`);
    expect(sentRequest(statusOnly).url).toBe('/api/branches?status=draft');
    expect(sentRequest(neither).url).toBe('/api/branches');
  });

  it('encodes the journey id so it cannot add parameters', async () => {
    const fake = answering(jsonResponse({ rev: 0, branches: [] }));

    await createClient(fake).fetchBranches({ journeyId: 'a&status=shared b#c' });

    const query = new URL(sentRequest(fake).url, 'http://localhost').searchParams;
    expect(query.get('journeyId')).toBe('a&status=shared b#c');
    expect(query.has('status')).toBe(false);
  });

  it('returns the rev and the branches in the server’s order, whatever their status', async () => {
    const declined = { ...BRANCH, id: '01DECLINED', status: 'declined' } as const;
    const fake = answering(jsonResponse({ rev: 9, branches: [SHARED, BRANCH, declined] }));

    const result = await createClient(fake).fetchBranches();

    expect(result).toStrictEqual({
      ok: true,
      value: { rev: 9, branches: [SHARED, BRANCH, declined] },
    });
  });

  it('accepts an empty list, and a branch with no stage on its account', async () => {
    const noStage: Branch = { ...BRANCH, account: { text: 'Visits are rushed.' } };

    expect(
      await createClient(answering(jsonResponse({ rev: 0, branches: [] }))).fetchBranches(),
    ).toStrictEqual({ ok: true, value: { rev: 0, branches: [] } });
    expect(
      await createClient(answering(jsonResponse({ rev: 1, branches: [noStage] }))).fetchBranches(),
    ).toStrictEqual({ ok: true, value: { rev: 1, branches: [noStage] } });
  });

  it('is BAD_RESPONSE when the body is not a rev and a list of branches', async () => {
    const wrong = [
      {},
      [],
      null,
      'ok',
      [BRANCH],
      { branches: [] },
      { rev: '4', branches: [] },
      { rev: 4 },
      { rev: 4, branches: {} },
      { rev: 4, branches: [{}] },
      { rev: 4, branches: [BRANCH, null] },
      { rev: 4, branches: [{ ...BRANCH, status: 'done' }] },
      { rev: 4, branches: [{ ...BRANCH, status: 'discarded' }] },
      { rev: 4, branches: [{ ...BRANCH, id: 7 }] },
      { rev: 4, branches: [{ ...BRANCH, journeyId: undefined }] },
      { rev: 4, branches: [{ ...BRANCH, baseVersionId: undefined }] },
      { rev: 4, branches: [{ ...BRANCH, author: 'local' }] },
      { rev: 4, branches: [{ ...BRANCH, authorRole: null }] },
      { rev: 4, branches: [{ ...BRANCH, showName: 'no' }] },
      { rev: 4, branches: [{ ...BRANCH, account: 'text' }] },
      { rev: 4, branches: [{ ...BRANCH, account: { stageId: '01STAGE' } }] },
      { rev: 4, branches: [{ ...BRANCH, commands: {} }] },
      { rev: 4, branches: [{ ...BRANCH, createdAt: 3 }] },
    ];
    for (const body of wrong) {
      expect(await createClient(answering(jsonResponse(body))).fetchBranches()).toStrictEqual({
        ok: false,
        error: { status: 200, code: 'BAD_RESPONSE', message: BAD_RESPONSE_MESSAGE },
      });
    }
  });
});

describe('saveAccount', () => {
  it('posts the account as JSON to /api/branches and returns the branch from the 201', async () => {
    const body = { branch: BRANCH };
    const fake = answering(jsonResponse(body, 201));

    const result = await createClient(fake).saveAccount(ACCOUNT);

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/branches');
    expect(init.method).toBe('POST');
    expect(headersOf(init).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toStrictEqual(ACCOUNT);
    expect(result).toStrictEqual({ ok: true, value: body });
  });

  it('leaves the stage out of the body when the account is not about one', async () => {
    const fake = answering(jsonResponse({ branch: BRANCH }, 201));
    const withoutStage = {
      journeyId: ACCOUNT.journeyId,
      authorRole: ACCOUNT.authorRole,
      text: ACCOUNT.text,
    };

    await createClient(fake).saveAccount(withoutStage);

    const sent = JSON.parse(sentRequest(fake).init.body as string) as Record<string, unknown>;
    expect(sent).toStrictEqual(withoutStage);
    expect('stageId' in sent).toBe(false);
  });

  it('sends only the four fields of an account, whatever else the input object holds', async () => {
    const fake = answering(jsonResponse({ branch: BRANCH }, 201));
    const crowded = { ...ACCOUNT, status: 'shared', author: 'someone' };

    await createClient(fake).saveAccount(crowded);

    expect(JSON.parse(sentRequest(fake).init.body as string)).toStrictEqual(ACCOUNT);
  });

  it('passes a 409 NO_VERSION, a 422 and a 403 FORBIDDEN through in the server’s words', async () => {
    const noVersion = {
      error: {
        code: 'NO_VERSION',
        message: '"Frailty pathway" has no official version yet. Release version 1 first.',
      },
    };
    const invalid = { error: { code: 'INVALID_COMMAND', message: 'Write a role first.' } };
    const forbidden = {
      error: {
        code: 'FORBIDDEN',
        message:
          'Branches are saved, changed and shared in the app. Open http://127.0.0.1:4280/my-step.',
      },
    };

    expect(
      await createClient(answering(jsonResponse(noVersion, 409))).saveAccount(ACCOUNT),
    ).toStrictEqual({ ok: false, error: { status: 409, ...noVersion.error } });
    expect(
      await createClient(answering(jsonResponse(invalid, 422))).saveAccount(ACCOUNT),
    ).toStrictEqual({ ok: false, error: { status: 422, ...invalid.error } });
    expect(
      await createClient(answering(jsonResponse(forbidden, 403))).saveAccount(ACCOUNT),
    ).toStrictEqual({ ok: false, error: { status: 403, ...forbidden.error } });
  });

  it('is BAD_RESPONSE when the body is not a branch', async () => {
    const wrong = [{}, [], null, 'ok', { branch: null }, { branch: {} }, BRANCH];
    for (const body of wrong) {
      expect(
        await createClient(answering(jsonResponse(body, 201))).saveAccount(ACCOUNT),
      ).toStrictEqual({
        ok: false,
        error: { status: 201, code: 'BAD_RESPONSE', message: BAD_RESPONSE_MESSAGE },
      });
    }
  });
});

describe('appendBranchCommands', () => {
  const ADJUSTED: Branch = { ...BRANCH, status: 'draft', commands: BRANCH_COMMANDS };

  it('posts { commands } as JSON to the branch’s commands route', async () => {
    const body = { branch: ADJUSTED };
    const fake = answering(jsonResponse(body));

    const result = await createClient(fake).appendBranchCommands('01BRANCH', BRANCH_COMMANDS);

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/branches/01BRANCH/commands');
    expect(init.method).toBe('POST');
    expect(headersOf(init).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toStrictEqual({ commands: BRANCH_COMMANDS });
    expect(result).toStrictEqual({ ok: true, value: body });
  });

  it('encodes the id in the path', async () => {
    const fake = answering(jsonResponse({ branch: ADJUSTED }));

    await createClient(fake).appendBranchCommands('a/b c?d', BRANCH_COMMANDS);

    expect(sentRequest(fake).url).toBe('/api/branches/a%2Fb%20c%3Fd/commands');
  });

  it('passes the failing command’s index and a WRONG_STATUS through', async () => {
    const notApplied = {
      error: { code: 'NOT_FOUND', message: 'There is no element 01E1 in this journey.', index: 1 },
    };
    const wrongStatus = {
      error: { code: 'WRONG_STATUS', message: "A shared branch can't change." },
    };

    expect(
      await createClient(answering(jsonResponse(notApplied, 422))).appendBranchCommands(
        '01BRANCH',
        BRANCH_COMMANDS,
      ),
    ).toStrictEqual({ ok: false, error: { status: 422, ...notApplied.error } });
    expect(
      await createClient(answering(jsonResponse(wrongStatus, 409))).appendBranchCommands(
        '01BRANCH',
        BRANCH_COMMANDS,
      ),
    ).toStrictEqual({ ok: false, error: { status: 409, ...wrongStatus.error } });
  });

  it('is BAD_RESPONSE when the body is not a branch', async () => {
    const wrong = [{}, [], null, { branch: {} }, { branch: { ...ADJUSTED, status: 'done' } }];
    for (const body of wrong) {
      expect(
        await createClient(answering(jsonResponse(body))).appendBranchCommands('B', []),
      ).toStrictEqual({
        ok: false,
        error: { status: 200, code: 'BAD_RESPONSE', message: BAD_RESPONSE_MESSAGE },
      });
    }
  });
});

describe.each([
  ['undoBranch', 'undo'],
  ['saveBranch', 'save'],
  ['shareBranch', 'share'],
] as const)('%s', (name, route) => {
  const CHANGED: Branch = { ...BRANCH, status: route === 'share' ? 'shared' : 'private' };

  it(`posts to the branch’s ${route} route with no body and returns the branch`, async () => {
    const body = { branch: CHANGED };
    const fake = answering(jsonResponse(body));

    const result = await createClient(fake)[name]('01BRANCH');

    const { url, init } = sentRequest(fake);
    expect(url).toBe(`/api/branches/01BRANCH/${route}`);
    expect(init.method).toBe('POST');
    expect(init.body).toBeUndefined();
    expect(headersOf(init).has('Content-Type')).toBe(false);
    expect(result).toStrictEqual({ ok: true, value: body });
  });

  it('encodes the id in the path', async () => {
    const fake = answering(jsonResponse({ branch: CHANGED }));

    await createClient(fake)[name]('a/b c');

    expect(sentRequest(fake).url).toBe(`/api/branches/a%2Fb%20c/${route}`);
  });

  it('passes a 409 WRONG_STATUS and a 404 through in the server’s words', async () => {
    const wrongStatus = {
      error: { code: 'WRONG_STATUS', message: 'Only the author can change a branch.' },
    };
    const missing = { error: { code: 'NOT_FOUND', message: 'There is no such branch.' } };

    expect(await createClient(answering(jsonResponse(wrongStatus, 409)))[name]('B')).toStrictEqual({
      ok: false,
      error: { status: 409, ...wrongStatus.error },
    });
    expect(await createClient(answering(jsonResponse(missing, 404)))[name]('B')).toStrictEqual({
      ok: false,
      error: { status: 404, ...missing.error },
    });
  });

  it('is BAD_RESPONSE when the body is not a branch', async () => {
    const wrong = [
      {},
      [],
      null,
      'ok',
      { branch: null },
      { branch: { ...CHANGED, id: 7 } },
      CHANGED,
    ];
    for (const body of wrong) {
      expect(await createClient(answering(jsonResponse(body)))[name]('B')).toStrictEqual({
        ok: false,
        error: { status: 200, code: 'BAD_RESPONSE', message: BAD_RESPONSE_MESSAGE },
      });
    }
  });
});

describe('discardBranch', () => {
  it('posts to the branch’s discard route with no body and returns the empty object', async () => {
    const fake = answering(jsonResponse({}));

    const result = await createClient(fake).discardBranch('01BRANCH');

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/branches/01BRANCH/discard');
    expect(init.method).toBe('POST');
    expect(init.body).toBeUndefined();
    expect(headersOf(init).has('Content-Type')).toBe(false);
    expect(result).toStrictEqual({ ok: true, value: {} });
  });

  it('encodes the id in the path', async () => {
    const fake = answering(jsonResponse({}));

    await createClient(fake).discardBranch('a/b c');

    expect(sentRequest(fake).url).toBe('/api/branches/a%2Fb%20c/discard');
  });

  it('passes a 409 WRONG_STATUS through in the server’s words', async () => {
    const wrongStatus = {
      error: { code: 'WRONG_STATUS', message: "A shared branch can't change." },
    };

    expect(
      await createClient(answering(jsonResponse(wrongStatus, 409))).discardBranch('B'),
    ).toStrictEqual({ ok: false, error: { status: 409, ...wrongStatus.error } });
  });

  it('is BAD_RESPONSE when the body is not an object', async () => {
    for (const body of [[], null, 'ok', 7]) {
      expect(await createClient(answering(jsonResponse(body))).discardBranch('B')).toStrictEqual({
        ok: false,
        error: { status: 200, code: 'BAD_RESPONSE', message: BAD_RESPONSE_MESSAGE },
      });
    }
  });
});

describe('releaseVersion', () => {
  const RELEASED = { ...WRITE_RESPONSE, journeyId: null, undo: null };

  it('posts an empty JSON object to the journey’s versions route when it has no note', async () => {
    const fake = answering(jsonResponse(RELEASED));

    const result = await createClient(fake).releaseVersion(JOURNEY);

    const { url, init } = sentRequest(fake);
    expect(url).toBe(`/api/journeys/${JOURNEY}/versions`);
    expect(init.method).toBe('POST');
    expect(headersOf(init).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toStrictEqual({});
    expect(result).toStrictEqual({ ok: true, value: RELEASED });
  });

  it('posts the note when it has one', async () => {
    const fake = answering(jsonResponse(RELEASED));

    await createClient(fake).releaseVersion(JOURNEY, 'Version 1 (pilot)');

    expect(JSON.parse(sentRequest(fake).init.body as string)).toStrictEqual({
      note: 'Version 1 (pilot)',
    });
  });

  it('encodes the journey id in the path', async () => {
    const fake = answering(jsonResponse(RELEASED));

    await createClient(fake).releaseVersion('a/b c');

    expect(sentRequest(fake).url).toBe('/api/journeys/a%2Fb%20c/versions');
  });

  it('passes a rejection through in the server’s words', async () => {
    const already = {
      error: {
        code: 'INVALID_COMMAND',
        message:
          '"Frailty pathway" already has version 1. Later versions come from a recorded decision.',
      },
    };
    const forbidden = {
      error: { code: 'FORBIDDEN', message: 'Versions are released in the app.' },
    };

    expect(
      await createClient(answering(jsonResponse(already, 422))).releaseVersion(JOURNEY),
    ).toStrictEqual({ ok: false, error: { status: 422, ...already.error } });
    expect(
      await createClient(answering(jsonResponse(forbidden, 403))).releaseVersion(JOURNEY),
    ).toStrictEqual({ ok: false, error: { status: 403, ...forbidden.error } });
  });

  it('is BAD_RESPONSE when the body is not a write response', async () => {
    const wrong = [{}, [], null, { ...RELEASED, seq: '7' }, { ...RELEASED, kind: 'redone' }];
    for (const body of wrong) {
      expect(
        await createClient(answering(jsonResponse(body))).releaseVersion(JOURNEY),
      ).toStrictEqual({
        ok: false,
        error: { status: 200, code: 'BAD_RESPONSE', message: BAD_RESPONSE_MESSAGE },
      });
    }
  });
});

describe('fetchGaps', () => {
  it('gets the journey’s gaps and returns the version id with them', async () => {
    const body = { versionId: '01VERSION', gaps: [GAP_VIEW] };
    const fake = answering(jsonResponse(body));

    const result = await createClient(fake).fetchGaps(JOURNEY);

    const { url, init } = sentRequest(fake);
    expect(url).toBe(`/api/journeys/${JOURNEY}/gaps`);
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    expect(result).toStrictEqual({ ok: true, value: body });
  });

  it('accepts a journey with no version: a null version id and no gaps', async () => {
    const body = { versionId: null, gaps: [] };

    const result = await createClient(answering(jsonResponse(body))).fetchGaps(JOURNEY);

    expect(result).toStrictEqual({ ok: true, value: body });
  });

  it('accepts a gap with no element, as an extra step has none', async () => {
    const extra: GapView = {
      ...GAP_VIEW,
      gap: {
        id: '01GAP2',
        journeyId: JOURNEY,
        stageId: '01STAGE',
        kind: 'extra',
        branchIds: ['01BRANCH'],
      },
    };
    const body = { versionId: '01VERSION', gaps: [extra] };

    const result = await createClient(answering(jsonResponse(body))).fetchGaps(JOURNEY);

    expect(result).toStrictEqual({ ok: true, value: body });
  });

  it('encodes the journey id in the path', async () => {
    const fake = answering(jsonResponse({ versionId: null, gaps: [] }));

    await createClient(fake).fetchGaps('a/b c');

    expect(sentRequest(fake).url).toBe('/api/journeys/a%2Fb%20c/gaps');
  });

  it('is BAD_RESPONSE when the body is not a version id and a list of gap views', async () => {
    const wrong = [
      {},
      [],
      null,
      'ok',
      { gaps: [] },
      { versionId: 3, gaps: [] },
      { versionId: undefined, gaps: [] },
      { versionId: null },
      { versionId: null, gaps: {} },
      { versionId: 'V', gaps: [{}] },
      { versionId: 'V', gaps: [GAP_VIEW, null] },
      { versionId: 'V', gaps: [GAP_VIEW.gap] },
      { versionId: 'V', gaps: [{ ...GAP_VIEW, gap: null }] },
      { versionId: 'V', gaps: [{ ...GAP_VIEW, gap: { ...GAP_VIEW.gap, kind: 'wrong' } }] },
      { versionId: 'V', gaps: [{ ...GAP_VIEW, gap: { ...GAP_VIEW.gap, id: 7 } }] },
      { versionId: 'V', gaps: [{ ...GAP_VIEW, gap: { ...GAP_VIEW.gap, branchIds: 'B' } }] },
      { versionId: 'V', gaps: [{ ...GAP_VIEW, gap: { ...GAP_VIEW.gap, branchIds: [1] } }] },
      { versionId: 'V', gaps: [{ ...GAP_VIEW, stageName: undefined }] },
      { versionId: 'V', gaps: [{ ...GAP_VIEW, title: 4 }] },
      { versionId: 'V', gaps: [{ ...GAP_VIEW, roles: 'GP' }] },
      { versionId: 'V', gaps: [{ ...GAP_VIEW, roles: ['GP', null] }] },
      { versionId: 'V', gaps: [{ ...GAP_VIEW, reachedThreshold: 'yes' }] },
    ];
    for (const body of wrong) {
      expect(await createClient(answering(jsonResponse(body))).fetchGaps(JOURNEY)).toStrictEqual({
        ok: false,
        error: { status: 200, code: 'BAD_RESPONSE', message: BAD_RESPONSE_MESSAGE },
      });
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

  it('passes the issues of a branch through as the server sent them, from the calls that record commands', async () => {
    const error = {
      code: 'INVALID_BRANCH',
      message: 'The branch has 2 problems, so nothing was recorded. Fix them and send it again.',
      index: 1,
      issues: BRANCH_ISSUES,
    };

    expect(
      await createClient(answering(jsonResponse({ error }, 422))).appendBranchCommands(
        '01BRANCH',
        BRANCH_COMMANDS,
      ),
    ).toStrictEqual({ ok: false, error: { status: 422, ...error } });
    expect(
      await createClient(answering(jsonResponse({ error }, 422))).saveAccount({
        journeyId: JOURNEY,
        authorRole: 'GP',
        text: 'Referrals are slow.',
      }),
    ).toStrictEqual({ ok: false, error: { status: 422, ...error } });
  });

  it('keeps a branch error but leaves out issues that are not a list of issues', async () => {
    const notIssues = ['none', {}, 7, null, [null], [{}], [{ ...BRANCH_ISSUES[0], index: '1' }]];
    for (const issues of notIssues) {
      const fake = answering(
        jsonResponse({ error: { code: 'INVALID_BRANCH', message: 'm', issues } }, 422),
      );

      expect(await createClient(fake).undoBranch('B')).toStrictEqual({
        ok: false,
        error: { status: 422, code: 'INVALID_BRANCH', message: 'm' },
      });
    }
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
    expect(await makeClient().fetchBranches()).toStrictEqual(expected);
    expect(await makeClient().saveAccount(ACCOUNT)).toStrictEqual(expected);
    expect(await makeClient().appendBranchCommands('B', BRANCH_COMMANDS)).toStrictEqual(expected);
    expect(await makeClient().undoBranch('B')).toStrictEqual(expected);
    expect(await makeClient().saveBranch('B')).toStrictEqual(expected);
    expect(await makeClient().shareBranch('B')).toStrictEqual(expected);
    expect(await makeClient().discardBranch('B')).toStrictEqual(expected);
    expect(await makeClient().releaseVersion(JOURNEY, 'Version 1')).toStrictEqual(expected);
    expect(await makeClient().fetchGaps(JOURNEY)).toStrictEqual(expected);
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
    expect(await client.fetchBranches({ journeyId: JOURNEY })).toStrictEqual(NETWORK_FAILURE);
    expect(await client.saveAccount(ACCOUNT)).toStrictEqual(NETWORK_FAILURE);
    expect(await client.appendBranchCommands('B', BRANCH_COMMANDS)).toStrictEqual(NETWORK_FAILURE);
    expect(await client.undoBranch('B')).toStrictEqual(NETWORK_FAILURE);
    expect(await client.saveBranch('B')).toStrictEqual(NETWORK_FAILURE);
    expect(await client.shareBranch('B')).toStrictEqual(NETWORK_FAILURE);
    expect(await client.discardBranch('B')).toStrictEqual(NETWORK_FAILURE);
    expect(await client.releaseVersion(JOURNEY)).toStrictEqual(NETWORK_FAILURE);
    expect(await client.fetchGaps(JOURNEY)).toStrictEqual(NETWORK_FAILURE);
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

  it('is NETWORK, keeping the status, when a proxy answers a 5xx that is not JSON to a branch call', async () => {
    const page = '<html><body>Bad gateway</body></html>';
    const unreachable = {
      ok: false,
      error: { status: 502, code: 'NETWORK', message: NETWORK_MESSAGE },
    };
    const makeClient = () => createClient(answering(new Response(page, { status: 502 })));

    expect(await makeClient().fetchBranches()).toStrictEqual(unreachable);
    expect(await makeClient().saveAccount(ACCOUNT)).toStrictEqual(unreachable);
    expect(await makeClient().appendBranchCommands('B', [])).toStrictEqual(unreachable);
    expect(await makeClient().undoBranch('B')).toStrictEqual(unreachable);
    expect(await makeClient().saveBranch('B')).toStrictEqual(unreachable);
    expect(await makeClient().shareBranch('B')).toStrictEqual(unreachable);
    expect(await makeClient().discardBranch('B')).toStrictEqual(unreachable);
    expect(await makeClient().releaseVersion(JOURNEY)).toStrictEqual(unreachable);
    expect(await makeClient().fetchGaps(JOURNEY)).toStrictEqual(unreachable);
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
      // The server has sent versions since M3: a state without them is not the server's.
      { seq: 3, state: { services: {}, journeys: {} } },
      { seq: 3, state: { services: {}, journeys: {}, versions: [] } },
      { seq: 3, state: { services: {}, journeys: {}, versions: null } },
      { seq: 3, state: { services: {}, journeys: {}, versions: 'none' } },
      { seq: 3, state: { services: {}, versions: {} } },
      { seq: 3, state: { journeys: {}, versions: {} } },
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

  it('exports the nine branch, version and gap calls', async () => {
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

    await fetchBranches({ journeyId: JOURNEY });
    await saveAccount(ACCOUNT);
    await appendBranchCommands('B1', BRANCH_COMMANDS);
    await undoBranch('B1');
    await saveBranch('B1');
    await shareBranch('B1');
    await discardBranch('B1');
    await releaseVersion(JOURNEY, 'Version 1');
    await fetchGaps(JOURNEY);

    expect(calls).toStrictEqual([
      { url: `/api/branches?journeyId=${JOURNEY}`, method: 'GET', body: undefined },
      { url: '/api/branches', method: 'POST', body: ACCOUNT },
      { url: '/api/branches/B1/commands', method: 'POST', body: { commands: BRANCH_COMMANDS } },
      { url: '/api/branches/B1/undo', method: 'POST', body: undefined },
      { url: '/api/branches/B1/save', method: 'POST', body: undefined },
      { url: '/api/branches/B1/share', method: 'POST', body: undefined },
      { url: '/api/branches/B1/discard', method: 'POST', body: undefined },
      { url: `/api/journeys/${JOURNEY}/versions`, method: 'POST', body: { note: 'Version 1' } },
      { url: `/api/journeys/${JOURNEY}/gaps`, method: 'GET', body: undefined },
    ]);
  });

  it('keeps the branch, version and gap calls on its own origin whatever the id or query holds', async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn<FetchLike>().mockImplementation((url) => {
        urls.push(url);
        return Promise.resolve(jsonResponse(null, 500));
      }),
    );

    await fetchBranches({ journeyId: 'http://evil.example/x' });
    await appendBranchCommands('//evil.example', []);
    await undoBranch('../../state');
    await saveBranch('..');
    await shareBranch('http://evil.example/x');
    await discardBranch('//evil.example');
    await releaseVersion('//evil.example');
    await fetchGaps('../../state');

    expect(urls).toHaveLength(8);
    for (const url of urls) {
      expect(url.startsWith('/api/')).toBe(true);
      expect(new URL(url, 'http://app.test').origin).toBe('http://app.test');
    }
    expect(new URL(urls[2] ?? '', 'http://app.test').pathname).toBe(
      '/api/branches/..%2F..%2Fstate/undo',
    );
    expect(new URL(urls[7] ?? '', 'http://app.test').pathname).toBe(
      '/api/journeys/..%2F..%2Fstate/gaps',
    );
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
              state: fc.record({
                services: fc.object(),
                journeys: fc.object(),
                versions: fc.object(),
              }),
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

  it('gives a result from the branch, version and gap calls for any status and any body', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...STATUSES),
        fc.oneof(
          fc.string(),
          fc.json(),
          fc
            .record({ rev: fc.nat(), branches: fc.array(fc.jsonValue(), { maxLength: 3 }) })
            .map((body) => JSON.stringify(body)),
          fc.record({ branch: fc.jsonValue() }).map((body) => JSON.stringify(body)),
          fc
            .record({
              versionId: fc.oneof(fc.string(), fc.constant(null)),
              gaps: fc.array(fc.jsonValue(), { maxLength: 3 }),
            })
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
            await makeClient().fetchBranches({ status: 'shared' }),
            await makeClient().saveAccount(ACCOUNT),
            await makeClient().appendBranchCommands('B', BRANCH_COMMANDS),
            await makeClient().undoBranch('B'),
            await makeClient().saveBranch('B'),
            await makeClient().shareBranch('B'),
            await makeClient().discardBranch('B'),
            await makeClient().releaseVersion(JOURNEY, 'Version 1'),
            await makeClient().fetchGaps(JOURNEY),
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
