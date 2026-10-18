import { emptyWorkspace, journeyList } from '@journeymapper/model';
import type { Id, Suggestion, WorkspaceState } from '@journeymapper/model';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLocalApi, networkMessage } from '../api.js';
import type {
  ApiError,
  LocalApi,
  StateResponse,
  SuggestionListResponse,
  SuggestionQuery,
} from '../api.js';
import { createMcpServer } from '../server.js';
import {
  connectClient,
  connectModernClient,
  fakeApi,
  SEED_NOW,
  snapshotStore,
  startSeededServer,
} from '../testing.js';
import type { ConnectedClient, SeededServer, StoreSnapshot } from '../testing.js';
import { listJourneysSentence, pendingUnreadableNote } from './list-journeys.js';

// `list_journeys` (MCP-CONTRACT 7.5) against a real seeded local server, through a real MCP
// client: the seed's service and journeys, pending counts, the suggestions route missing or
// failing, plain errors, the server unreachable, and that every call leaves the blueprint alone
// (section 6, part 4).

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

function idOf(ids: Record<string, Id>, key: string): Id {
  const id = ids[key];
  if (id === undefined) {
    throw new Error(`The seed has no journey "${key}".`);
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

/** A `state` that answers with `state`. */
function stateOf(state: WorkspaceState): LocalApi['state'] {
  const answer: StateResponse = { seq: 1, state };
  return () => Promise.resolve({ ok: true, value: answer });
}

/** A `listSuggestions` that answers with `suggestions` and records what it was asked. */
function suggestionsOf(
  suggestions: Suggestion[],
  asked: SuggestionQuery[] = [],
): LocalApi['listSuggestions'] {
  const answer: SuggestionListResponse = { rev: 1, suggestions };
  return (query = {}) => {
    asked.push(query);
    return Promise.resolve({ ok: true, value: answer });
  };
}

/** A request that fails with `error`. */
function failing(error: ApiError): () => Promise<{ ok: false; error: ApiError }> {
  return () => Promise.resolve({ ok: false, error });
}

/** A pending suggestion for `journeyId`, which is all `list_journeys` reads from it. */
function pendingSuggestion(number: number, journeyId: Id): Suggestion {
  return {
    id: `01J${String(number).padStart(23, '0')}`,
    journeyId,
    target: { kind: 'draft' },
    commands: [],
    summary: [],
    source: { kind: 'assistant', client: 'claude-code' },
    status: 'pending',
    createdAt: SEED_NOW,
  };
}

/** Calls `list_journeys` through a client of a server that uses `api`. */
async function callWith(api: LocalApi, args?: Record<string, unknown>): Promise<CallToolResult> {
  const other = await connectClient(createMcpServer({ api, now: () => SEED_NOW }));
  try {
    return await other.client.callTool({ name: 'list_journeys', arguments: args });
  } finally {
    await other.close();
  }
}

async function listCall(args?: Record<string, unknown>): Promise<CallToolResult> {
  return await connected.client.callTool({ name: 'list_journeys', arguments: args });
}

describe('list_journeys', () => {
  it('lists the frailty service with both seed journeys, and the child one says where it opens', async () => {
    const frailtyId = idOf(local.seed.journeyIds, 'frailty');
    const medicinesId = idOf(local.seed.journeyIds, 'medicines');
    const reconcile = Object.values(
      local.store.state().journeys[frailtyId]?.draft.elements ?? {},
    ).find((element) => element.title === 'Reconcile the medicines list');
    expect(reconcile).toBeDefined();

    const result = await listCall({});

    expect(result.isError).toBeFalsy();
    const expected = journeyList(local.store.state(), {});
    expect(result.structuredContent).toStrictEqual(expected);
    expect(expected.services).toHaveLength(1);
    const [service] = expected.services;
    expect(service).toMatchObject({
      id: local.seed.serviceId,
      name: 'Frailty pathway (demo)',
    });
    expect(service?.journeys.map((journey) => journey.id)).toStrictEqual([frailtyId, medicinesId]);
    expect(service?.journeys[0]).toStrictEqual({
      id: frailtyId,
      name: 'Frailty pathway, end to end (demo)',
      stageCount: 5,
      laneCount: 6,
      elementCount: 27,
      pendingSuggestions: 0,
    });
    expect(service?.journeys[1]).toMatchObject({
      id: medicinesId,
      name: 'Medication reconciliation (demo)',
      pendingSuggestions: 0,
      childOf: {
        journeyId: frailtyId,
        elementId: reconcile?.id,
        elementTitle: 'Reconcile the medicines list',
      },
    });
  });

  it("asks the real server for pending suggestions, or says it couldn't while the route is missing", async () => {
    // The local server may be older than the MCP server and not have `GET /api/suggestions` yet:
    // the sentence must follow whatever the server actually answers.
    const asked = await createLocalApi(local.url).listSuggestions({ status: 'pending' });
    const note = asked.ok ? '' : pendingUnreadableNote(asked.error.message);

    const result = await listCall({});

    expect(result.isError).toBeFalsy();
    const expected = journeyList(local.store.state(), {});
    expect(textOf(result)).toBe(
      `1 service, 2 journeys.${note}\n\n${JSON.stringify(expected, null, 2)}`,
    );
    expect(result.structuredContent).toStrictEqual(expected);
  });

  it('answers a call that sends no arguments at all', async () => {
    const result = await listCall();
    expect(result.isError).toBeFalsy();
    expect(sentenceOf(result)).toMatch(/^1 service, 2 journeys\./);
  });

  it('answers on the 2026-07-28 protocol too', async () => {
    const modern = await connectModernClient(() =>
      createMcpServer({ api: createLocalApi(local.url), now: () => SEED_NOW }),
    );
    try {
      const result = await modern.client.callTool({ name: 'list_journeys', arguments: {} });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toStrictEqual(journeyList(local.store.state(), {}));
    } finally {
      await modern.close();
    }
  });

  it('counts pending suggestions per journey, ignoring a new journey that does not exist yet', async () => {
    const frailtyId = idOf(local.seed.journeyIds, 'frailty');
    const medicinesId = idOf(local.seed.journeyIds, 'medicines');
    const newJourneyId = `01J${'N'.repeat(23)}`;
    const asked: SuggestionQuery[] = [];
    const api = fakeApi({
      state: stateOf(local.store.state()),
      listSuggestions: suggestionsOf(
        [
          pendingSuggestion(1, frailtyId),
          pendingSuggestion(2, medicinesId),
          pendingSuggestion(3, frailtyId),
          pendingSuggestion(4, newJourneyId),
        ],
        asked,
      ),
    });

    const result = await callWith(api, {});

    expect(asked).toStrictEqual([{ status: 'pending' }]);
    const expected = journeyList(local.store.state(), { [frailtyId]: 2, [medicinesId]: 1 });
    expect(result.structuredContent).toStrictEqual(expected);
    expect(
      expected.services[0]?.journeys.map((journey) => journey.pendingSuggestions),
    ).toStrictEqual([2, 1]);
    expect(textOf(result)).toBe(`1 service, 2 journeys.\n\n${JSON.stringify(expected, null, 2)}`);
  });

  it.each([
    [
      'the server cannot be reached',
      { status: 0, code: 'NETWORK', message: networkMessage('http://127.0.0.1:4280') },
    ],
    [
      'the server is older and has no such route',
      { status: 404, code: 'NOT_FOUND', message: 'There is no API route at /api/suggestions.' },
    ],
  ])(
    'still answers with every count 0 and says so when the pending suggestions cannot be read because %s',
    async (_why, error) => {
      const api = fakeApi({
        state: stateOf(local.store.state()),
        listSuggestions: failing(error),
      });

      const result = await callWith(api, {});

      expect(result.isError).toBeFalsy();
      const expected = journeyList(local.store.state(), {});
      expect(result.structuredContent).toStrictEqual(expected);
      expect(
        expected.services[0]?.journeys.map((journey) => journey.pendingSuggestions),
      ).toStrictEqual([0, 0]);
      expect(sentenceOf(result)).toBe(
        `1 service, 2 journeys. Pending suggestions couldn't be read: ${error.message}`,
      );
    },
  );

  it('says there are no services yet for an empty workspace', async () => {
    const api = fakeApi({
      state: stateOf(emptyWorkspace()),
      listSuggestions: suggestionsOf([]),
    });

    const result = await callWith(api, {});

    expect(result.structuredContent).toStrictEqual({ services: [] });
    expect(textOf(result)).toBe(`No services yet.\n\n${JSON.stringify({ services: [] }, null, 2)}`);
  });

  it('answers a state that cannot be read with the server error, not a partial list', async () => {
    const api = fakeApi({
      state: failing({ status: 500, code: 'INTERNAL', message: 'The store failed.' }),
      listSuggestions: suggestionsOf([]),
    });

    const result = await callWith(api, {});

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('The store failed.');
  });

  it('answers an unknown input key with a plain error', async () => {
    const result = await listCall({ depth: 2 });
    expect(result.isError).toBe(true);
    expect(textOf(result).split('\n')).toStrictEqual([
      "The input for list_journeys isn't valid, so nothing was done. Fix it and call list_journeys again.",
      'input: Unrecognized key: "depth"',
    ]);
  });

  it('says how to start journeymapper when the local server has stopped', async () => {
    // A second local server, stopped before the call; the one the other tests use stays up.
    const stopped = await startSeededServer();
    const { url } = stopped;
    await stopped.close();

    const result = await callWith(createLocalApi(url), {});

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(networkMessage(url));
    expect(textOf(result)).toBe(
      `Can't reach journeymapper at ${url}. Start it in the journeymapper folder with pnpm dev or pnpm start, then try again.`,
    );
  });
});

describe('tools/list', () => {
  it('shows the four read tools in order, with their titles and read-only annotations', async () => {
    const { tools } = await connected.client.listTools();
    const read = tools.filter((tool) =>
      ['list_journeys', 'get_blueprint_context', 'get_element_detail', 'lint_blueprint'].includes(
        tool.name,
      ),
    );

    expect(read.map((tool) => [tool.name, tool.title, tool.annotations])).toStrictEqual([
      ['list_journeys', 'List services and journeys', { readOnlyHint: true, openWorldHint: false }],
      ['get_blueprint_context', 'Read a blueprint', { readOnlyHint: true, openWorldHint: false }],
      [
        'get_element_detail',
        'Read an element in detail',
        { readOnlyHint: true, openWorldHint: false },
      ],
      ['lint_blueprint', 'Lint a journey', { readOnlyHint: true, openWorldHint: false }],
    ]);
  });

  it('describes list_journeys for Claude, with a strict empty input', async () => {
    const { tools } = await connected.client.listTools();
    const tool = tools.find((candidate) => candidate.name === 'list_journeys');

    expect(tool?.description).toMatch(/Call this first/);
    expect(tool?.description).toMatch(/only reads: nothing changes/);
    expect(tool?.inputSchema).toMatchObject({
      type: 'object',
      properties: {},
      additionalProperties: false,
    });
  });
});

describe('listJourneysSentence', () => {
  it.each([
    [0, 0, 'No services yet.'],
    [1, 1, '1 service, 1 journey.'],
    [1, 2, '1 service, 2 journeys.'],
    [2, 3, '2 services, 3 journeys.'],
    [1, 0, '1 service, 0 journeys.'],
  ])('says %i services and %i journeys in plain words', (services, journeys, sentence) => {
    expect(listJourneysSentence(services, journeys)).toBe(sentence);
  });
});
