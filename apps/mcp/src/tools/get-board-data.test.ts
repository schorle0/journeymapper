import { boardData } from '@journeymapper/model';
import type { BoardData, Id } from '@journeymapper/model';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLocalApi, networkMessage } from '../api.js';
import type { BoardResponse, LocalApi } from '../api.js';
import { createMcpServer } from '../server.js';
import {
  connectClient,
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
import { boardSentence, boardUrlOf } from './get-board-data.js';
import type { GetBoardDataResult } from './get-board-data.js';

// `get_board_data` (DECISION-CONTRACT 5.2, 2.7) against a real seeded local server, through a real
// MCP client: the board of the frailty journey as the model works it out from the store (the
// metrics, the top gaps, the investigation, the proposal waiting and no decision yet), the
// medicines journey's board with its past decision, the board after Claude's summary is written
// and after a person decides, a journey with no official version, plain errors, the server
// unreachable, and that every call leaves the blueprint, the branches and the decision flow alone
// (the MCP rule, part 4).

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
    // Reading the board leaves the log, the state, the branches and the flow exactly as they were.
    expect(before.lastSeq).toBeGreaterThan(0);
    expect(snapshotStore(local.store)).toStrictEqual(before);
    expect(snapshotBranches(local.store)).toStrictEqual(branchesBefore);
    expect(snapshotFlow(local.store)).toStrictEqual(flowBefore);
  } finally {
    await connected.close();
    await local.close();
  }
});

const UNKNOWN_ID = `01J${'Z'.repeat(23)}`;
const FRAILTY_NAME = 'Frailty pathway, end to end (demo)';
const MEDICINES_NAME = 'Medication reconciliation (demo)';
const INPUT_ERROR =
  "The input for get_board_data isn't valid, so nothing was done. Fix it and call get_board_data again.";

function idOf(ids: Record<string, Id>, key: string): Id {
  const id = ids[key];
  if (id === undefined) {
    throw new Error(`The seed has no "${key}".`);
  }
  return id;
}

function frailtyId(): Id {
  return idOf(local.seed.journeyIds, 'frailty');
}

function medicinesId(): Id {
  return idOf(local.seed.journeyIds, 'medicines');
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

async function boardCall(journeyId: Id): Promise<CallToolResult> {
  return await connected.client.callTool({ name: 'get_board_data', arguments: { journeyId } });
}

/** What a call gave. */
function gotOf(result: CallToolResult): GetBoardDataResult {
  expect(result.isError, textOf(result)).toBeFalsy();
  return result.structuredContent as GetBoardDataResult;
}

/** What the model works out for the journey from what the store holds: the independent oracle. */
function expectedBoard(journeyId: Id): BoardData {
  const built = boardData({
    state: local.store.state(),
    journeyId,
    branches: local.store.listBranches(),
    proposals: local.store.listProposals(),
    decisions: local.store.listDecisions(),
    investigations: local.store.listInvestigations(),
    narrative: local.store.getNarrative(journeyId) ?? null,
    labels: local.store.listGapLabels(journeyId),
  });
  if (!built.ok) {
    throw new Error(`The model has no board: ${built.error.message}`);
  }
  return built.board;
}

describe('get_board_data for the seed', () => {
  it("gives the frailty journey's board as the model works it out, with the link to the page", async () => {
    const result = await boardCall(frailtyId());

    const got = gotOf(result);
    expect(got.board).toStrictEqual(expectedBoard(frailtyId()));
    expect(got.boardUrl).toBe(`${local.url}/board?journey=${frailtyId()}`);
    expect(Object.keys(got).toSorted()).toStrictEqual(['board', 'boardUrl']);
    expect(textOf(result).split('\n').slice(2).join('\n')).toBe(
      JSON.stringify(result.structuredContent, null, 2),
    );
  });

  it('shows what the seed says: the official version, two synthetic metrics, the top five of seven gaps, one investigation and one proposal waiting', async () => {
    const { board } = gotOf(await boardCall(frailtyId()));

    expect(board.journey).toStrictEqual({
      id: frailtyId(),
      name: FRAILTY_NAME,
      serviceName: 'Frailty pathway (demo)',
    });
    expect(board.official).toStrictEqual({
      id: idOf(local.seed.versionIds, 'frailty'),
      number: 1,
      releasedAt: SEED_NOW,
    });
    expect(board.narrative).toBeNull();
    expect(
      board.metrics.person.map((metric) => [metric.name, metric.synthetic, metric.status]),
    ).toStrictEqual([['People who feel safe at home after leaving hospital', true, 'off-target']]);
    expect(board.metrics.business.map((metric) => [metric.name, metric.synthetic])).toStrictEqual([
      ['Emergency admissions for people with frailty', true],
    ]);
    expect(board.gapCount).toBe(7);
    expect(board.gaps).toHaveLength(5);
    expect(board.gaps[0]).toMatchObject({
      title: 'Call the pharmacy about medicines',
      reachedThreshold: true,
    });
    expect(board.investigations.map((investigation) => investigation.id)).toStrictEqual([
      local.seed.flow.investigationId,
    ]);
    expect(board.waiting.map((waiting) => [waiting.proposal.id, waiting.state])).toStrictEqual([
      [local.seed.flow.proposalIds.open, 'waiting'],
    ]);
    // The seed's past decision is on the medicines journey, so the frailty board has none yet.
    expect(board.lastDecisions).toStrictEqual([]);
  });

  it("gives the medicines journey's board with its past decision and version 2", async () => {
    const { board, boardUrl } = gotOf(await boardCall(medicinesId()));

    expect(board).toStrictEqual(expectedBoard(medicinesId()));
    expect(boardUrl).toBe(`${local.url}/board?journey=${medicinesId()}`);
    expect(board.official).toMatchObject({ id: local.seed.flow.versionId, number: 2 });
    expect(board.lastDecisions).toHaveLength(1);
    expect(board.lastDecisions[0]).toMatchObject({
      proposalTitle: 'Release the reviewed checklist',
      versionNumber: 2,
      decision: { id: local.seed.flow.decisionId, outcome: 'merge', loop: 'double' },
    });
    expect(board.waiting).toStrictEqual([]);
    expect(board.investigations).toStrictEqual([]);
  });

  it('says what the data holds in one sentence, and that no summary is written yet', async () => {
    const frailty = await boardCall(frailtyId());
    const medicines = await boardCall(medicinesId());

    expect(sentenceOf(frailty)).toBe(
      `Board data for '${FRAILTY_NAME}' on version 1: 2 metrics, 7 gaps, 1 open investigation, ` +
        '1 decision waiting. It has no summary yet.',
    );
    expect(sentenceOf(medicines)).toMatch(
      new RegExp(`^Board data for '${MEDICINES_NAME.replace(/[()]/g, '\\$&')}' on version 2: `),
    );
  });

  it('gives a journey with no official version an empty board and says so', async () => {
    const draftOnly = await createJourneyThroughApi(local, 'Draft only');
    before = snapshotStore(local.store);

    const result = await boardCall(draftOnly);

    const { board } = gotOf(result);
    expect(board.official).toBeNull();
    expect(board.gapCount).toBe(0);
    expect(board).toStrictEqual(expectedBoard(draftOnly));
    expect(sentenceOf(result)).toBe(
      "Board data for 'Draft only' with no official version: 0 metrics, 0 gaps, 0 open investigations, 0 decisions waiting. It has no summary yet.",
    );
  });
});

describe('get_board_data as the board changes', () => {
  it("shows Claude's summary once it is written, and drops the note that there is none", async () => {
    const written = await connected.client.callTool({
      name: 'set_board_narrative',
      arguments: { journeyId: frailtyId(), text: 'The journey is off target on both measures.' },
    });
    expect(written.isError, textOf(written)).toBeFalsy();
    flowBefore = snapshotFlow(local.store);

    const result = await boardCall(frailtyId());

    const { board } = gotOf(result);
    expect(board.narrative).toStrictEqual({
      journeyId: frailtyId(),
      text: 'The journey is off target on both measures.',
      author: { kind: 'assistant', client: 'claude-code' },
      writtenAt: SEED_NOW,
    });
    expect(board).toStrictEqual(expectedBoard(frailtyId()));
    expect(sentenceOf(result)).toBe(
      `Board data for '${FRAILTY_NAME}' on version 1: 2 metrics, 7 gaps, 1 open investigation, 1 decision waiting.`,
    );
  });

  it('shows the gaps with the proposal that answers them and the labels Claude wrote', async () => {
    const [first] = (
      (
        await connected.client.callTool({
          name: 'list_gaps',
          arguments: { journeyId: frailtyId() },
        })
      ).structuredContent as { gaps: { gap: { id: Id; branchIds: Id[] } }[] }
    ).gaps;
    if (first === undefined) {
      throw new Error('The seed has gaps.');
    }
    const fixture = readCommandsFixture('proposal-pharmacy-commands.json');
    const proposed = await connected.client.callTool({
      name: 'propose_change',
      arguments: {
        journeyId: frailtyId(),
        title: 'Call the pharmacy',
        rationale: 'Three say so.',
        source: { kind: 'branches', branchIds: first.gap.branchIds },
        commands: fixture.commands,
      },
    });
    const labelled = await connected.client.callTool({
      name: 'label_gaps',
      arguments: {
        journeyId: frailtyId(),
        labels: [{ gapId: first.gap.id, label: 'Medicines checks' }],
      },
    });
    expect(proposed.isError, textOf(proposed)).toBeFalsy();
    expect(labelled.isError, textOf(labelled)).toBeFalsy();
    branchesBefore = snapshotBranches(local.store);
    flowBefore = snapshotFlow(local.store);

    const result = await boardCall(frailtyId());

    const { board } = gotOf(result);
    expect(board.gaps[0]).toMatchObject({
      label: 'Medicines checks',
      proposalIds: [(proposed.structuredContent as { proposalId: Id }).proposalId],
    });
    expect(board.waiting).toHaveLength(2);
    expect(board).toStrictEqual(expectedBoard(frailtyId()));
    expect(sentenceOf(result)).toContain('2 decisions waiting');
  });

  it('moves a declined proposal from waiting to the last decisions', async () => {
    const declined = await postAsApp(
      local,
      `/api/proposals/${local.seed.flow.proposalIds.open}/decide`,
      { outcome: 'decline', rationale: 'Not now.', loop: 'single' },
    );
    expect(declined.status, JSON.stringify(declined.body)).toBe(200);
    flowBefore = snapshotFlow(local.store);

    const { board } = gotOf(await boardCall(frailtyId()));

    expect(board.waiting).toStrictEqual([]);
    expect(
      board.lastDecisions.map((last) => [last.proposalTitle, last.decision.outcome]),
    ).toStrictEqual([['Have the duty nurse sign off every call summary', 'decline']]);
    expect(board.lastDecisions[0]).not.toHaveProperty('versionNumber');
    expect(board).toStrictEqual(expectedBoard(frailtyId()));
  });
});

describe('get_board_data refused', () => {
  it("answers an unknown journey with the server's plain error", async () => {
    const answer = await createLocalApi(local.url).board(UNKNOWN_ID);
    if (answer.ok) {
      throw new Error('The server drew a board for a journey that does not exist.');
    }

    const result = await boardCall(UNKNOWN_ID);

    expect(answer.error).toMatchObject({ status: 422, code: 'NOT_FOUND' });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(textOf(result)).toBe(answer.error.message);
    expect(textOf(result)).toContain(`There is no journey with the id ${UNKNOWN_ID}.`);
  });

  it.each<[string, Record<string, unknown>, string[]]>([
    ['no journey', {}, ['journeyId: Invalid input: expected string, received undefined']],
    [
      'a journey id that is not an id',
      { journeyId: 'frailty' },
      ['journeyId: must be a 26-character ULID'],
    ],
    [
      'a key the tool does not take',
      { journeyId: UNKNOWN_ID, depth: 2 },
      ['input: Unrecognized key: "depth"'],
    ],
  ])('answers %s with every problem in plain words', async (_what, args, issues) => {
    const result = await connected.client.callTool({ name: 'get_board_data', arguments: args });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(textOf(result).split('\n')).toStrictEqual([INPUT_ERROR, ...issues]);
  });
});

describe('get_board_data with a stand-in server', () => {
  async function callWith(api: LocalApi, journeyId: Id): Promise<CallToolResult> {
    const other = await connectClient(createMcpServer({ api, now: () => SEED_NOW }));
    try {
      return await other.client.callTool({ name: 'get_board_data', arguments: { journeyId } });
    } finally {
      await other.close();
    }
  }

  it('makes the link from the address it is told, and gives the board as the server drew it', async () => {
    const board = expectedBoard(frailtyId());
    const asked: Id[] = [];
    const api = fakeApi({
      baseUrl: 'http://127.0.0.1:5555',
      board: (journeyId) => {
        asked.push(journeyId);
        const answer: BoardResponse = { board };
        return Promise.resolve({ ok: true, value: answer });
      },
    });

    const result = await callWith(api, frailtyId());

    expect(asked).toStrictEqual([frailtyId()]);
    expect(gotOf(result)).toStrictEqual({
      board,
      boardUrl: `http://127.0.0.1:5555/board?journey=${frailtyId()}`,
    });
  });

  it('passes a server error through as it is', async () => {
    const api = fakeApi({
      board: () =>
        Promise.resolve({
          ok: false,
          error: { status: 500, code: 'INTERNAL', message: 'The store failed.' },
        }),
    });

    const result = await callWith(api, frailtyId());

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('The store failed.');
  });

  it.each([
    [
      'the server cannot be reached',
      { status: 0, code: 'NETWORK', message: networkMessage('http://127.0.0.1:4280') },
    ],
    [
      'the server is older and has no such route',
      {
        status: 404,
        code: 'NOT_FOUND',
        message: 'There is no API route at /api/journeys/X/board.',
      },
    ],
  ])(
    'answers with the server error when the board cannot be read because %s',
    async (_why, error) => {
      const api = fakeApi({ board: () => Promise.resolve({ ok: false, error }) });

      const result = await callWith(api, frailtyId());

      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(error.message);
    },
  );

  it('says how to start journeymapper when the local server has stopped', async () => {
    const stopped = await startSeededServer();
    const { url } = stopped;
    await stopped.close();

    const result = await callWith(createLocalApi(url), frailtyId());

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      `Can't reach journeymapper at ${url}. Start it in the journeymapper folder with pnpm dev or pnpm start, then try again.`,
    );
  });
});

describe('tools/list', () => {
  it('shows get_board_data with its title, a read-only annotation and a described input', async () => {
    const { tools } = await connected.client.listTools();
    const tool = tools.find((candidate) => candidate.name === 'get_board_data');

    expect(tool?.title).toBe('Get board data');
    expect(tool?.annotations).toStrictEqual({ readOnlyHint: true, openWorldHint: false });
    expect(tool?.description).toContain('boardUrl');
    expect(tool?.description).toContain('set_board_narrative');
    expect(tool?.description).toContain('synthetic');
    expect(tool?.description).toMatch(/only reads: nothing changes/);
    expect(tool?.inputSchema).toMatchObject({
      type: 'object',
      required: ['journeyId'],
      additionalProperties: false,
      properties: { journeyId: { type: 'string', description: expect.any(String) as unknown } },
    });
  });
});

describe('boardUrlOf and boardSentence', () => {
  it('builds the link to the board page from the server address and the journey id', () => {
    expect(boardUrlOf('http://127.0.0.1:4280', 'J')).toBe('http://127.0.0.1:4280/board?journey=J');
  });

  const board = (patch: Partial<BoardData>): BoardData => ({
    journey: { id: 'J', name: 'Frailty pathway', serviceName: 'Service' },
    official: { id: 'V', number: 3, releasedAt: SEED_NOW },
    narrative: null,
    metrics: { person: [], business: [] },
    gaps: [],
    gapCount: 0,
    investigations: [],
    waiting: [],
    lastDecisions: [],
    ...patch,
  });

  it.each<[string, Partial<BoardData>, string]>([
    [
      'nothing on it',
      {},
      "Board data for 'Frailty pathway' on version 3: 0 metrics, 0 gaps, 0 open investigations, 0 decisions waiting. It has no summary yet.",
    ],
    [
      'one of each',
      {
        metrics: { person: [{} as never], business: [] },
        gapCount: 1,
        investigations: [{} as never],
        waiting: [{} as never],
        narrative: {
          journeyId: 'J',
          text: 'T',
          author: { kind: 'assistant', client: 'c' },
          writtenAt: SEED_NOW,
        },
      },
      "Board data for 'Frailty pathway' on version 3: 1 metric, 1 gap, 1 open investigation, 1 decision waiting.",
    ],
    [
      'metrics of both kinds and every gap counted, not only the five listed',
      { metrics: { person: [{} as never, {} as never], business: [{} as never] }, gapCount: 12 },
      "Board data for 'Frailty pathway' on version 3: 3 metrics, 12 gaps, 0 open investigations, 0 decisions waiting. It has no summary yet.",
    ],
    [
      'no official version',
      { official: null },
      "Board data for 'Frailty pathway' with no official version: 0 metrics, 0 gaps, 0 open investigations, 0 decisions waiting. It has no summary yet.",
    ],
  ])('says a board with %s in plain words', (_what, patch, sentence) => {
    expect(boardSentence(board(patch))).toBe(sentence);
  });
});
