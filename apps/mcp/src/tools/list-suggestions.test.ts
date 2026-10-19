import { LOCAL_USER } from '@journeymapper/model';
import type { Id, Suggestion, WorkspaceState } from '@journeymapper/model';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLocalApi, networkMessage } from '../api.js';
import type { ApiError, LocalApi, SuggestionQuery } from '../api.js';
import { createMcpServer } from '../server.js';
import {
  connectClient,
  fakeApi,
  readCommandsFixture,
  SEED_NOW,
  snapshotStore,
  startSeededServer,
} from '../testing.js';
import type { ConnectedClient, SeededServer, StoreSnapshot } from '../testing.js';
import { GONE_JOURNEY_NAME, listSuggestionsSentence } from './list-suggestions.js';

// `list_suggestions` (MCP-CONTRACT 7.5) against a real seeded local server, through a real MCP
// client: suggestions filed with `suggest_changes`, filtered by journey and status, every status
// the app can leave one in, a new journey's name, a journey that is gone, plain errors, the
// server unreachable, and that every call leaves the blueprint alone (section 6, part 4).

let local: SeededServer;
let connected: ConnectedClient;
let before: StoreSnapshot;

beforeEach(async () => {
  local = await startSeededServer();
  connected = await connectClient(
    createMcpServer({ api: createLocalApi(local.url), now: () => SEED_NOW }),
  );
  before = snapshotStore(local.store);
});

afterEach(async () => {
  try {
    // Every call in every test leaves the log and the state exactly as they were.
    expect(before.lastSeq).toBeGreaterThan(0);
    expect(snapshotStore(local.store)).toStrictEqual(before);
  } finally {
    await connected.close();
    await local.close();
  }
});

const FRAILTY_NAME = 'Frailty pathway, end to end (demo)';
const INPUT_ERROR =
  "The input for list_suggestions isn't valid, so nothing was done. Fix it and call list_suggestions again.";

const ACCOUNT = readCommandsFixture('account-commands.json');
const DISCHARGE = readCommandsFixture('discharge-commands.json');

function frailtyId(): Id {
  const id = local.seed.journeyIds.frailty;
  if (id === undefined) {
    throw new Error('The seed has no frailty journey.');
  }
  return id;
}

function textOf(result: CallToolResult): string {
  expect(result.content).toHaveLength(1);
  const [block] = result.content;
  if (block?.type !== 'text') {
    throw new Error('Expected one text block.');
  }
  return block.text;
}

/** The first line of a tool's text: its sentence. */
function sentenceOf(result: CallToolResult): string {
  return textOf(result).split('\n')[0] ?? '';
}

async function listCall(args?: Record<string, unknown>): Promise<CallToolResult> {
  return await connected.client.callTool({ name: 'list_suggestions', arguments: args });
}

/** Files a suggestion through `suggest_changes` and returns its id. */
async function file(args: Record<string, unknown>): Promise<Id> {
  const result = await connected.client.callTool({ name: 'suggest_changes', arguments: args });
  expect(result.isError, textOf(result)).toBeFalsy();
  const structured = result.structuredContent as { suggestionId?: unknown } | undefined;
  const id = structured?.suggestionId;
  if (typeof id !== 'string') {
    throw new Error('suggest_changes returned no suggestion id.');
  }
  return id;
}

/** A one-stage new journey in the seed's service. */
function oneStage(name: string) {
  return {
    newJourney: { serviceId: local.seed.serviceId, name },
    commands: [{ type: 'addStage', stage: { name: 'Assess' } }],
  };
}

function suggestionOf(id: Id): Suggestion {
  const suggestion = local.store.getSuggestion(id);
  if (suggestion === undefined) {
    throw new Error(`The store has no suggestion ${id}.`);
  }
  return suggestion;
}

/** A suggestion as `list_suggestions` lists it, from the store's own copy. */
function listedOf(suggestion: Suggestion, journeyName: string) {
  return {
    id: suggestion.id,
    journeyId: suggestion.journeyId,
    journeyName,
    target: suggestion.target,
    status: suggestion.status,
    createdAt: suggestion.createdAt,
    source: suggestion.source,
    lineCount: suggestion.summary.length,
    lines: suggestion.summary,
  };
}

/** The ids `list_suggestions` returned, in its order. */
function idsOf(result: CallToolResult): Id[] {
  const structured = result.structuredContent as { suggestions: { id: Id }[] } | undefined;
  return structured?.suggestions.map((suggestion) => suggestion.id) ?? [];
}

describe('list_suggestions', () => {
  it('says there are no suggestions yet', async () => {
    const result = await listCall({});

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toStrictEqual({ suggestions: [] });
    expect(textOf(result)).toBe(
      `No suggestions yet.\n\n${JSON.stringify({ suggestions: [] }, null, 2)}`,
    );
  });

  it('answers a call that sends no arguments at all', async () => {
    const result = await listCall();
    expect(result.isError).toBeFalsy();
    expect(sentenceOf(result)).toBe('No suggestions yet.');
  });

  it('lists every suggestion newest first, without commands, naming each journey', async () => {
    const accountId = await file(ACCOUNT);
    const dischargeId = await file(DISCHARGE);

    const result = await listCall({});

    expect(result.isError).toBeFalsy();
    const account = suggestionOf(accountId);
    const discharge = suggestionOf(dischargeId);
    const names: Record<Id, string> = {
      [accountId]: FRAILTY_NAME,
      [dischargeId]: 'Leaving hospital',
    };
    // Newest first, as the server orders them.
    const expected = {
      suggestions: local.store
        .listSuggestions()
        .map((suggestion) => listedOf(suggestion, names[suggestion.id] ?? '')),
    };
    expect(idsOf(result).toSorted()).toStrictEqual([accountId, dischargeId].toSorted());
    expect(result.structuredContent).toStrictEqual(expected);
    expect(textOf(result)).toBe(
      `2 suggestions: 2 pending.\n\n${JSON.stringify(expected, null, 2)}`,
    );
    expect(textOf(result)).not.toContain('"commands"');
    expect(textOf(result)).not.toContain('sourceText');

    expect(listedOf(discharge, 'Leaving hospital')).toMatchObject({
      journeyName: 'Leaving hospital',
      target: { kind: 'newJourney', serviceId: local.seed.serviceId, name: 'Leaving hospital' },
      lineCount: DISCHARGE.commands.length,
    });
    expect(account.target).toStrictEqual({ kind: 'draft' });
  });

  it("filters by journey, including a new journey's id, which no journey has yet", async () => {
    const accountId = await file(ACCOUNT);
    const dischargeId = await file(DISCHARGE);
    const discharge = suggestionOf(dischargeId);

    const forFrailty = await listCall({ journeyId: frailtyId() });
    const forNewJourney = await listCall({ journeyId: discharge.journeyId });
    const forMedicines = await listCall({ journeyId: local.seed.journeyIds.medicines });

    expect(idsOf(forFrailty)).toStrictEqual([accountId]);
    expect(sentenceOf(forFrailty)).toBe('1 suggestion: 1 pending.');
    expect(forNewJourney.structuredContent).toStrictEqual({
      suggestions: [listedOf(discharge, 'Leaving hospital')],
    });
    expect(idsOf(forMedicines)).toStrictEqual([]);
    expect(sentenceOf(forMedicines)).toBe('No suggestions yet.');
  });

  it('counts every status the app can leave a suggestion in, and filters by status', async () => {
    const acceptedId = await file(oneStage('Accepted in full'));
    const partlyId = await file(DISCHARGE);
    const rejectedId = await file(oneStage('Rejected'));
    const pendingId = await file(ACCOUNT);

    // What the person does in the app, done here through the store.
    const accepted = local.store.acceptSuggestion(acceptedId, [0], LOCAL_USER, SEED_NOW);
    const partly = local.store.acceptSuggestion(partlyId, [0, 1], LOCAL_USER, SEED_NOW);
    const rejected = local.store.rejectSuggestion(rejectedId, LOCAL_USER, SEED_NOW);
    expect([accepted.ok, partly.ok, rejected.ok]).toStrictEqual([true, true, true]);
    // Accepting wrote to the blueprint; the tool calls from here on must not.
    before = snapshotStore(local.store);

    const all = await listCall({});

    expect(sentenceOf(all)).toBe(
      '4 suggestions: 1 pending, 1 accepted, 1 partly accepted, 1 rejected.',
    );
    expect(idsOf(all).toSorted()).toStrictEqual(
      [acceptedId, partlyId, rejectedId, pendingId].toSorted(),
    );
    // An accepted new journey now exists, but keeps the name the suggestion gave it.
    expect(
      (all.structuredContent as { suggestions: { id: Id; journeyName: string }[] }).suggestions
        .filter((suggestion) => suggestion.id === acceptedId)
        .map((suggestion) => suggestion.journeyName),
    ).toStrictEqual(['Accepted in full']);

    for (const [status, id, sentence] of [
      ['pending', pendingId, '1 suggestion: 1 pending.'],
      ['accepted', acceptedId, '1 suggestion: 1 accepted.'],
      ['partly', partlyId, '1 suggestion: 1 partly accepted.'],
      ['rejected', rejectedId, '1 suggestion: 1 rejected.'],
    ] as const) {
      const result = await listCall({ status });
      expect(idsOf(result), status).toStrictEqual([id]);
      expect(sentenceOf(result), status).toBe(sentence);
      expect(result.structuredContent).toMatchObject({ suggestions: [{ status }] });
    }

    const both = await listCall({ status: 'pending', journeyId: frailtyId() });
    expect(idsOf(both)).toStrictEqual([pendingId]);
  });

  it.each([
    [
      'a status it does not know',
      { status: 'maybe' },
      'status: must be pending, accepted, partly or rejected',
    ],
    [
      'a journey id that is a word',
      { journeyId: 'frailty' },
      'journeyId: must be a 26-character ULID',
    ],
    ['an unknown key', { depth: 2 }, 'input: Unrecognized key: "depth"'],
  ])('answers %s with a plain input error', async (_what, args, issue) => {
    const result = await listCall(args);

    expect(result.isError).toBe(true);
    expect(textOf(result).split('\n')).toStrictEqual([INPUT_ERROR, issue]);
  });

  it('says how to start journeymapper when the local server has stopped', async () => {
    // A second local server, stopped before the call; the one the other tests use stays up.
    const stopped = await startSeededServer();
    const { url } = stopped;
    await stopped.close();
    const offline = await connectClient(
      createMcpServer({ api: createLocalApi(url), now: () => SEED_NOW }),
    );

    try {
      const result = await offline.client.callTool({ name: 'list_suggestions', arguments: {} });

      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(networkMessage(url));
    } finally {
      await offline.close();
    }
  });
});

describe('list_suggestions with a stand-in server', () => {
  const JOURNEY = '01JABCDEFGHJKMNPQRSTVWXYZ0';

  /** A suggestion on `journeyId`'s draft. */
  function draftSuggestion(number: number, journeyId: Id): Suggestion {
    return {
      id: `01J${String(number).padStart(23, '0')}`,
      journeyId,
      target: { kind: 'draft' },
      commands: [{ type: 'clearPurpose' }],
      summary: ["Clear the journey's purpose"],
      source: { kind: 'assistant', client: 'claude-code' },
      sourceText: 'An account.',
      status: 'pending',
      createdAt: SEED_NOW,
    };
  }

  function stateOf(state: WorkspaceState): LocalApi['state'] {
    return () => Promise.resolve({ ok: true, value: { seq: 1, state } });
  }

  function suggestionsOf(
    suggestions: Suggestion[],
    asked: SuggestionQuery[] = [],
  ): LocalApi['listSuggestions'] {
    return (query = {}) => {
      asked.push(query);
      return Promise.resolve({ ok: true, value: { rev: suggestions.length, suggestions } });
    };
  }

  function failing(error: ApiError): () => Promise<{ ok: false; error: ApiError }> {
    return () => Promise.resolve({ ok: false, error });
  }

  async function callWith(api: LocalApi, args: Record<string, unknown>): Promise<CallToolResult> {
    const other = await connectClient(createMcpServer({ api, now: () => SEED_NOW }));
    try {
      return await other.client.callTool({ name: 'list_suggestions', arguments: args });
    } finally {
      await other.close();
    }
  }

  it('passes the filters to the server as they are', async () => {
    const asked: SuggestionQuery[] = [];
    const api = fakeApi({
      state: stateOf(local.store.state()),
      listSuggestions: suggestionsOf([], asked),
    });

    await callWith(api, {});
    await callWith(api, { status: 'partly' });
    await callWith(api, { journeyId: JOURNEY, status: 'rejected' });

    expect(asked).toStrictEqual([
      {},
      { status: 'partly' },
      { status: 'rejected', journeyId: JOURNEY },
    ]);
  });

  it(`names a journey that isn't in the workspace '${GONE_JOURNEY_NAME}'`, async () => {
    const api = fakeApi({
      state: stateOf(local.store.state()),
      listSuggestions: suggestionsOf([
        draftSuggestion(1, JOURNEY),
        draftSuggestion(2, frailtyId()),
      ]),
    });

    const result = await callWith(api, {});

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      suggestions: [
        { journeyId: JOURNEY, journeyName: 'a journey that no longer exists', lineCount: 1 },
        { journeyId: frailtyId(), journeyName: FRAILTY_NAME },
      ],
    });
    expect(textOf(result)).not.toContain('clearPurpose');
    expect(textOf(result)).not.toContain('An account.');
  });

  it.each([
    ['the suggestions', 'listSuggestions'],
    ['the state', 'state'],
  ] as const)("answers with the server's error when %s can't be read", async (_what, request) => {
    const error = failing({
      status: 404,
      code: 'NOT_FOUND',
      message: 'There is no API route at /api/suggestions.',
    });
    const api = fakeApi({
      state: request === 'state' ? error : stateOf(local.store.state()),
      listSuggestions:
        request === 'listSuggestions' ? error : suggestionsOf([draftSuggestion(1, frailtyId())]),
    });

    const result = await callWith(api, {});

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('There is no API route at /api/suggestions.');
  });
});

describe('tools/list', () => {
  it('shows list_suggestions with its title, read-only annotations and described input', async () => {
    const { tools } = await connected.client.listTools();
    const tool = tools.find((candidate) => candidate.name === 'list_suggestions');

    expect(tool?.title).toBe('List suggestions');
    expect(tool?.annotations).toStrictEqual({ readOnlyHint: true, openWorldHint: false });
    expect(tool?.description).toMatch(/only reads: nothing changes/);
    expect(tool?.inputSchema).toMatchObject({
      type: 'object',
      additionalProperties: false,
      properties: {
        journeyId: { type: 'string', description: expect.any(String) as unknown },
        status: {
          enum: ['pending', 'accepted', 'partly', 'rejected'],
          description: expect.any(String) as unknown,
        },
      },
    });
    expect(tool?.inputSchema.required ?? []).toStrictEqual([]);
  });
});

describe('listSuggestionsSentence', () => {
  it.each([
    [[], 'No suggestions yet.'],
    [['pending'], '1 suggestion: 1 pending.'],
    [['rejected', 'pending', 'accepted'], '3 suggestions: 1 pending, 1 accepted, 1 rejected.'],
    [['partly', 'partly'], '2 suggestions: 2 partly accepted.'],
    [
      ['accepted', 'pending', 'partly', 'pending', 'rejected'],
      '5 suggestions: 2 pending, 1 accepted, 1 partly accepted, 1 rejected.',
    ],
  ] as const)('counts %j in plain words', (statuses, sentence) => {
    expect(listSuggestionsSentence(statuses)).toBe(sentence);
  });
});
