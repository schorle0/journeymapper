import { emptyWorkspace, journeyList } from '@journeymapper/model';
import type { Branch, Id, Proposal, Suggestion, WorkspaceState } from '@journeymapper/model';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLocalApi, networkMessage } from '../api.js';
import type {
  ApiError,
  BranchListResponse,
  BranchQuery,
  FlowQuery,
  FlowResponse,
  LocalApi,
  StateResponse,
  SuggestionListResponse,
  SuggestionQuery,
} from '../api.js';
import { createMcpServer } from '../server.js';
import {
  connectClient,
  connectModernClient,
  createJourneyThroughApi,
  fakeApi,
  postAsApp,
  readCommandsFixture,
  SEED_NOW,
  snapshotBranches,
  snapshotFlow,
  snapshotStore,
  startSeededServer,
} from '../testing.js';
import type {
  BranchesSnapshot,
  ConnectedClient,
  FlowSnapshot,
  SeededServer,
  StoreSnapshot,
} from '../testing.js';
import {
  accountsUnreadableNote,
  listJourneysSentence,
  pendingUnreadableNote,
  proposalsUnreadableNote,
} from './list-journeys.js';
import type { ListedJourney, ListJourneysResult } from './list-journeys.js';

// `list_journeys` (MCP-CONTRACT 7.5, BRANCH-CONTRACT 5, DECISION-CONTRACT 5.2) against a real
// seeded local server, through a real MCP client: the seed's service and journeys with their
// official versions, pending accounts and open proposals, pending counts, the suggestions,
// branches or flow route missing or failing, plain errors, the server unreachable, and that every
// call leaves the blueprint, the branches and the decision flow alone (section 6, part 4).

let local: SeededServer;
let connected: ConnectedClient;
let before: StoreSnapshot;
let branchesBefore: BranchesSnapshot;
let flowBefore: FlowSnapshot;

beforeEach(async () => {
  local = await startSeededServer();
  connected = await connectClient(
    createMcpServer({ api: createLocalApi(local.url), now: () => SEED_NOW }),
  );
  before = snapshotStore(local.store);
  branchesBefore = snapshotBranches(local.store);
  flowBefore = snapshotFlow(local.store);
});

afterEach(async () => {
  try {
    // Every call in every test leaves the log, the state, the branches and the flow exactly as
    // they were, bar the one test that files a proposal itself and says so.
    expect(before.lastSeq).toBeGreaterThan(0);
    expect(snapshotStore(local.store)).toStrictEqual(before);
    expect(snapshotBranches(local.store)).toStrictEqual(branchesBefore);
    expect(snapshotFlow(local.store)).toStrictEqual(flowBefore);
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

/** A `listBranches` that answers with `branches` and records what it was asked. */
function branchesOf(branches: Branch[], asked: BranchQuery[] = []): LocalApi['listBranches'] {
  const answer: BranchListResponse = { rev: 1, branches };
  return (query = {}) => {
    asked.push(query);
    return Promise.resolve({ ok: true, value: answer });
  };
}

/**
 * What `list_journeys` must return for `state`: the model's list, and for each journey the
 * official version found by looking through the state's versions, and the pending accounts and
 * open proposals given.
 */
function expectedList(
  state: WorkspaceState,
  pendingSuggestions: Record<Id, number>,
  pendingAccounts: Record<Id, number> = {},
  openProposals: Record<Id, number> = {},
): ListJourneysResult {
  const { services } = journeyList(state, pendingSuggestions);
  return {
    services: services.map((service) => ({
      ...service,
      journeys: service.journeys.map((journey): ListedJourney => {
        const newest = Object.values(state.versions)
          .filter((version) => version.journeyId === journey.id)
          .toSorted((a, b) => b.number - a.number)[0];
        return {
          ...journey,
          officialVersion:
            newest === undefined
              ? null
              : { id: newest.id, number: newest.number, releasedAt: newest.releasedAt },
          pendingAccounts: pendingAccounts[journey.id] ?? 0,
          openProposals: openProposals[journey.id] ?? 0,
        };
      }),
    })),
  };
}

/** A branch, pending or not, for `journeyId`, which is all `list_journeys` reads from it. */
function branchFor(number: number, journeyId: Id, status: Branch['status']): Branch {
  return {
    id: `01J${String(number).padStart(23, '0')}`,
    journeyId,
    baseVersionId: `01J${'V'.repeat(23)}`,
    author: { kind: 'person', userId: `01J${'U'.repeat(23)}` },
    authorRole: 'Community nurse',
    showName: false,
    account: { text: 'Words.' },
    commands: [],
    status,
    createdAt: SEED_NOW,
  };
}

/** A proposal, open or not, for `journeyId`, which is all `list_journeys` reads from it. */
function proposalFor(number: number, journeyId: Id, status: Proposal['status']): Proposal {
  return {
    id: `01J${String(number).padStart(23, '0')}`,
    journeyId,
    baseVersionId: `01J${'V'.repeat(23)}`,
    title: 'A change',
    source: { kind: 'assistant' },
    commands: [],
    rationale: 'Words.',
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
    status,
    createdAt: SEED_NOW,
  };
}

/** A `flow` that answers with `proposals` and records what it was asked. */
function flowOf(proposals: Proposal[], asked: FlowQuery[] = []): LocalApi['flow'] {
  const answer: FlowResponse = {
    rev: 1,
    proposals,
    decisions: [],
    investigations: [],
    narratives: [],
    gapLabels: [],
  };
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
    // The seed's one pending account is the frailty journey's.
    // ... and the seed's one open proposal, Claude's, is the frailty journey's too.
    const expected = expectedList(local.store.state(), {}, { [frailtyId]: 1 }, { [frailtyId]: 1 });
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
      officialVersion: {
        id: idOf(local.seed.versionIds, 'frailty'),
        number: 1,
        releasedAt: SEED_NOW,
      },
      pendingAccounts: 1,
      openProposals: 1,
    });
    expect(service?.journeys[1]).toMatchObject({
      id: medicinesId,
      name: 'Medication reconciliation (demo)',
      pendingSuggestions: 0,
      // The seed's past decision made version 2 the medicines journey's official version.
      officialVersion: {
        id: local.seed.flow.versionId,
        number: 2,
        releasedAt: SEED_NOW,
      },
      pendingAccounts: 0,
      openProposals: 0,
      childOf: {
        journeyId: frailtyId,
        elementId: reconcile?.id,
        elementTitle: 'Reconcile the medicines list',
      },
    });
  });

  it('shows a journey with no official version as null, until the app releases version 1', async () => {
    const unversioned = await createJourneyThroughApi(local, 'Draft only');
    before = snapshotStore(local.store);
    const find = (result: CallToolResult): ListedJourney | undefined =>
      (result.structuredContent as ListJourneysResult).services
        .flatMap((service) => service.journeys)
        .find((journey) => journey.id === unversioned);

    const unreleased = find(await listCall({}));
    expect(unreleased).toMatchObject({
      name: 'Draft only',
      officialVersion: null,
      pendingAccounts: 0,
      openProposals: 0,
    });

    const released = await postAsApp(local, `/api/journeys/${unversioned}/versions`, {});
    expect(released.status, JSON.stringify(released.body)).toBe(200);
    before = snapshotStore(local.store);

    const listed = find(await listCall({}));
    expect(listed?.officialVersion).toStrictEqual({
      id: Object.values(local.store.state().versions).find(
        (version) => version.journeyId === unversioned,
      )?.id,
      number: 1,
      releasedAt: SEED_NOW,
    });
  });

  it('counts an account saved in the app after the seed, and only pending ones', async () => {
    const frailtyId = idOf(local.seed.journeyIds, 'frailty');
    const medicinesId = idOf(local.seed.journeyIds, 'medicines');
    const saved = await postAsApp(local, '/api/branches', {
      journeyId: medicinesId,
      authorRole: 'Community pharmacist',
      text: 'I phone the GP practice before I change a dose.',
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(201);
    branchesBefore = snapshotBranches(local.store);

    const result = await listCall({});

    // The seed's shared branches are not accounts waiting for Claude.
    expect(result.structuredContent).toStrictEqual(
      expectedList(
        local.store.state(),
        {},
        { [frailtyId]: 1, [medicinesId]: 1 },
        { [frailtyId]: 1 },
      ),
    );
  });

  it("asks the real server for pending suggestions, or says it couldn't while the route is missing", async () => {
    // The local server may be older than the MCP server and not have `GET /api/suggestions` yet:
    // the sentence must follow whatever the server actually answers.
    const asked = await createLocalApi(local.url).listSuggestions({ status: 'pending' });
    const note = asked.ok ? '' : pendingUnreadableNote(asked.error.message);

    const result = await listCall({});

    expect(result.isError).toBeFalsy();
    const frailtyId = idOf(local.seed.journeyIds, 'frailty');
    const expected = expectedList(local.store.state(), {}, { [frailtyId]: 1 }, { [frailtyId]: 1 });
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
      const frailtyId = idOf(local.seed.journeyIds, 'frailty');
      expect(result.structuredContent).toStrictEqual(
        expectedList(local.store.state(), {}, { [frailtyId]: 1 }, { [frailtyId]: 1 }),
      );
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
      listBranches: branchesOf([]),
      flow: flowOf([]),
    });

    const result = await callWith(api, {});

    expect(asked).toStrictEqual([{ status: 'pending' }]);
    const expected = expectedList(local.store.state(), { [frailtyId]: 2, [medicinesId]: 1 });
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
        listBranches: branchesOf([]),
        flow: flowOf([]),
      });

      const result = await callWith(api, {});

      expect(result.isError).toBeFalsy();
      const expected = expectedList(local.store.state(), {});
      expect(result.structuredContent).toStrictEqual(expected);
      expect(
        expected.services[0]?.journeys.map((journey) => journey.pendingSuggestions),
      ).toStrictEqual([0, 0]);
      expect(sentenceOf(result)).toBe(
        `1 service, 2 journeys. Pending suggestions couldn't be read: ${error.message}`,
      );
    },
  );

  it("counts only the pending accounts of each journey, from the server's branches", async () => {
    const frailtyId = idOf(local.seed.journeyIds, 'frailty');
    const medicinesId = idOf(local.seed.journeyIds, 'medicines');
    const asked: BranchQuery[] = [];
    const api = fakeApi({
      state: stateOf(local.store.state()),
      listSuggestions: suggestionsOf([]),
      listBranches: branchesOf(
        [
          branchFor(1, medicinesId, 'pending'),
          branchFor(2, frailtyId, 'pending'),
          branchFor(3, medicinesId, 'pending'),
          branchFor(4, frailtyId, 'draft'),
          branchFor(5, frailtyId, 'shared'),
          branchFor(6, `01J${'N'.repeat(23)}`, 'pending'),
        ],
        asked,
      ),
      flow: flowOf([]),
    });

    const result = await callWith(api, {});

    expect(asked).toStrictEqual([{ status: 'pending' }]);
    const expected = expectedList(local.store.state(), {}, { [frailtyId]: 1, [medicinesId]: 2 });
    expect(result.structuredContent).toStrictEqual(expected);
    expect(expected.services[0]?.journeys.map((journey) => journey.pendingAccounts)).toStrictEqual([
      1, 2,
    ]);
    expect(sentenceOf(result)).toBe('1 service, 2 journeys.');
  });

  it.each([
    [
      'the server cannot be reached',
      { status: 0, code: 'NETWORK', message: networkMessage('http://127.0.0.1:4280') },
    ],
    [
      'the server is older and has no such route',
      { status: 404, code: 'NOT_FOUND', message: 'There is no API route at /api/branches.' },
    ],
  ])(
    'still answers with every pending account 0 and says so when the accounts cannot be read because %s',
    async (_why, error) => {
      const api = fakeApi({
        state: stateOf(local.store.state()),
        listSuggestions: suggestionsOf([]),
        listBranches: failing(error),
        flow: flowOf([]),
      });

      const result = await callWith(api, {});

      expect(result.isError).toBeFalsy();
      const expected = expectedList(local.store.state(), {});
      expect(result.structuredContent).toStrictEqual(expected);
      expect(
        expected.services[0]?.journeys.map((journey) => journey.pendingAccounts),
      ).toStrictEqual([0, 0]);
      expect(sentenceOf(result)).toBe(
        `1 service, 2 journeys. Pending accounts couldn't be read: ${error.message}`,
      );
      expect(sentenceOf(result)).toBe(
        `1 service, 2 journeys.${accountsUnreadableNote(error.message)}`,
      );
    },
  );

  it('says all three when neither the suggestions, the accounts nor the proposals can be read', async () => {
    const error = { status: 0, code: 'NETWORK', message: 'Nothing answers.' };
    const api = fakeApi({
      state: stateOf(local.store.state()),
      listSuggestions: failing(error),
      listBranches: failing(error),
      flow: failing(error),
    });

    const result = await callWith(api, {});

    expect(result.isError).toBeFalsy();
    expect(sentenceOf(result)).toBe(
      "1 service, 2 journeys. Pending suggestions couldn't be read: Nothing answers." +
        " Pending accounts couldn't be read: Nothing answers." +
        " Open proposals couldn't be read: Nothing answers.",
    );
  });

  it('counts the open proposals of each journey from the flow, and not the decided ones', async () => {
    const frailtyId = idOf(local.seed.journeyIds, 'frailty');
    const medicinesId = idOf(local.seed.journeyIds, 'medicines');
    const asked: FlowQuery[] = [];
    const api = fakeApi({
      state: stateOf(local.store.state()),
      listSuggestions: suggestionsOf([]),
      listBranches: branchesOf([]),
      flow: flowOf(
        [
          proposalFor(1, medicinesId, 'open'),
          proposalFor(2, frailtyId, 'open'),
          proposalFor(3, medicinesId, 'open'),
          proposalFor(4, frailtyId, 'decided'),
          proposalFor(5, medicinesId, 'decided'),
          proposalFor(6, `01J${'N'.repeat(23)}`, 'open'),
        ],
        asked,
      ),
    });

    const result = await callWith(api, {});

    // Every journey's proposals in one request, with no filter.
    expect(asked).toStrictEqual([{}]);
    const expected = expectedList(
      local.store.state(),
      {},
      {},
      { [frailtyId]: 1, [medicinesId]: 2 },
    );
    expect(result.structuredContent).toStrictEqual(expected);
    expect(expected.services[0]?.journeys.map((journey) => journey.openProposals)).toStrictEqual([
      1, 2,
    ]);
    expect(sentenceOf(result)).toBe('1 service, 2 journeys.');
  });

  it.each([
    [
      'the server cannot be reached',
      { status: 0, code: 'NETWORK', message: networkMessage('http://127.0.0.1:4280') },
    ],
    [
      'the server is older and has no such route',
      { status: 404, code: 'NOT_FOUND', message: 'There is no API route at /api/flow.' },
    ],
  ])(
    'still answers with every open proposal 0 and says so when the flow cannot be read because %s',
    async (_why, error) => {
      const api = fakeApi({
        state: stateOf(local.store.state()),
        listSuggestions: suggestionsOf([]),
        listBranches: branchesOf([]),
        flow: failing(error),
      });

      const result = await callWith(api, {});

      expect(result.isError).toBeFalsy();
      const expected = expectedList(local.store.state(), {});
      expect(result.structuredContent).toStrictEqual(expected);
      expect(expected.services[0]?.journeys.map((journey) => journey.openProposals)).toStrictEqual([
        0, 0,
      ]);
      expect(sentenceOf(result)).toBe(
        `1 service, 2 journeys. Open proposals couldn't be read: ${error.message}`,
      );
      expect(sentenceOf(result)).toBe(
        `1 service, 2 journeys.${proposalsUnreadableNote(error.message)}`,
      );
    },
  );

  it("counts a proposal filed after the seed, from the real server's flow", async () => {
    const frailtyId = idOf(local.seed.journeyIds, 'frailty');
    // Claude's own proposal on the frailty journey: it writes the proposals table only, so the
    // checks after every test still hold (no branch is named, so no branch changes status).
    const filed = await createLocalApi(local.url).fileProposal({
      client: 'claude-code',
      journeyId: frailtyId,
      title: 'Call the pharmacy about medicines',
      rationale: 'Words.',
      commands: readCommandsFixture('proposal-pharmacy-commands.json').commands,
    });
    expect(filed.ok, JSON.stringify(filed)).toBe(true);
    flowBefore = snapshotFlow(local.store);

    const result = await listCall({});

    expect(result.structuredContent).toStrictEqual(
      expectedList(local.store.state(), {}, { [frailtyId]: 1 }, { [frailtyId]: 2 }),
    );
    expect(local.store.listProposals({ status: 'open' })).toHaveLength(2);
  });

  it('says there are no services yet for an empty workspace', async () => {
    const api = fakeApi({
      state: stateOf(emptyWorkspace()),
      listSuggestions: suggestionsOf([]),
      listBranches: branchesOf([]),
      flow: flowOf([]),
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
    expect(tool?.description).toMatch(/officialVersion/);
    expect(tool?.description).toMatch(/pendingAccounts/);
    expect(tool?.description).toMatch(/openProposals/);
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
