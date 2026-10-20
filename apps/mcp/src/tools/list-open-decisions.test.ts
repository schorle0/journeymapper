import type { Branch, Id, Investigation, Proposal } from '@journeymapper/model';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLocalApi, networkMessage } from '../api.js';
import type {
  BranchListResponse,
  FlowQuery,
  FlowResponse,
  LocalApi,
  StateResponse,
} from '../api.js';
import { createMcpServer } from '../server.js';
import {
  connectClient,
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
import type { ListGapsResult } from './list-gaps.js';
import { openDecisionsSentence } from './list-open-decisions.js';
import { GONE_JOURNEY_NAME } from './list-suggestions.js';
import type { ListOpenDecisionsResult } from './list-open-decisions.js';

// `list_open_decisions` (DECISION-CONTRACT 5.2) against a real seeded local server, through a real
// MCP client: the seed's one open proposal (Claude's) and one open investigation, the fixture
// proposal from the three branches listed first in the inbox's order, the journey filter, what
// leaves the list when a person decides or closes (the app's work, done here through the app's
// `Origin`), a proposal that is being investigated, plain errors, the server unreachable, and that
// every call leaves the blueprint, the branches and the decision flow alone (the MCP rule, part 4).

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
    // Listing leaves the log, the state, the branches and the flow exactly as they were.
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
const INPUT_ERROR =
  "The input for list_open_decisions isn't valid, so nothing was done. Fix it and call list_open_decisions again.";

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

async function listCall(args: Record<string, unknown> = {}): Promise<CallToolResult> {
  return await connected.client.callTool({ name: 'list_open_decisions', arguments: args });
}

/** What a call listed. */
function listedOf(result: CallToolResult): ListOpenDecisionsResult {
  expect(result.isError, textOf(result)).toBeFalsy();
  return result.structuredContent as ListOpenDecisionsResult;
}

function seedInvestigation(): Investigation {
  const investigation = local.store.getInvestigation(local.seed.flow.investigationId);
  if (investigation === undefined) {
    throw new Error('The seed has no investigation.');
  }
  return investigation;
}

/** The ids of the three shared branches behind the seed's pharmacy gap, newest first. */
function threeBranchIds(): Id[] {
  return local.store
    .listBranches({ status: 'shared' })
    .filter((branch) => branch.journeyId === frailtyId())
    .map((branch) => branch.id);
}

/** The ids of the branches behind the seed's pharmacy gap, in the order `list_gaps` gives them. */
async function pharmacyGapBranchIds(): Promise<Id[]> {
  const answer = await connected.client.callTool({
    name: 'list_gaps',
    arguments: { journeyId: frailtyId() },
  });
  const { gaps } = answer.structuredContent as ListGapsResult;
  const gap = gaps.find((view) => view.title === 'Call the pharmacy about medicines');
  if (gap === undefined) {
    throw new Error('The seed has no pharmacy gap.');
  }
  return gap.gap.branchIds;
}

/** Files the fixture from the three branches behind the gap, then moves the checks on. */
async function fileFromTheThree(): Promise<Id> {
  const fixture = readCommandsFixture('proposal-pharmacy-commands.json');
  const result = await connected.client.callTool({
    name: 'propose_change',
    arguments: {
      journeyId: frailtyId(),
      title: 'Call the pharmacy when the medicines at home do not match the list',
      rationale: 'Three branches say so.',
      source: { kind: 'branches', branchIds: await pharmacyGapBranchIds() },
      commands: fixture.commands,
    },
  });
  expect(result.isError, textOf(result)).toBeFalsy();
  branchesBefore = snapshotBranches(local.store);
  flowBefore = snapshotFlow(local.store);
  return (result.structuredContent as { proposalId: Id }).proposalId;
}

/** Files one more of Claude's own proposals, with the fixture's commands and no source. */
async function fileOwn(title: string): Promise<Id> {
  const fixture = readCommandsFixture('proposal-pharmacy-commands.json');
  const result = await connected.client.callTool({
    name: 'propose_change',
    arguments: {
      journeyId: frailtyId(),
      title,
      rationale: 'One step the plan leaves out.',
      commands: fixture.commands,
    },
  });
  expect(result.isError, textOf(result)).toBeFalsy();
  flowBefore = snapshotFlow(local.store);
  return (result.structuredContent as { proposalId: Id }).proposalId;
}

describe('list_open_decisions for the seed', () => {
  it("lists Claude's one open proposal and the one open investigation, with names and no commands", async () => {
    const result = await listCall();

    const investigation = seedInvestigation();
    expect(listedOf(result)).toStrictEqual({
      proposals: [
        {
          id: local.seed.flow.proposalIds.open,
          journeyId: frailtyId(),
          journeyName: FRAILTY_NAME,
          title: 'Have the duty nurse sign off every call summary',
          source: { kind: 'assistant' },
          roles: [],
          branchCount: 0,
          state: 'waiting',
          createdAt: SEED_NOW,
          lineCount: 1,
        },
      ],
      investigations: [
        {
          id: investigation.id,
          journeyId: frailtyId(),
          journeyName: FRAILTY_NAME,
          hypothesis: investigation.hypothesis,
          ownerRole: 'Pharmacist',
          status: 'open',
          dueAt: '2026-10-31T12:00:00.000Z',
          gapId: investigation.gapId,
          elementId: investigation.elementId,
          elementTitle: 'Check medicines at home',
        },
      ],
    });
    expect(investigation.hypothesis).toMatch(/^We think the pharmacist/);
    expect(textOf(result)).toBe(
      `1 open proposal, 1 open investigation.\n\n${JSON.stringify(result.structuredContent, null, 2)}`,
    );
    // No commands, no impact and no rationale: `get_decision` gives one in full.
    expect(JSON.stringify(result.structuredContent)).not.toContain('"commands"');
    expect(JSON.stringify(result.structuredContent)).not.toContain('"impact"');
  });

  it("leaves out the seed's decided proposal, which a merge closed, and its journey's past decision", async () => {
    const release = local.store.getProposal(local.seed.flow.proposalIds.release);
    expect(release?.status).toBe('decided');

    const listed = listedOf(await listCall());

    expect(listed.proposals.map((proposal) => proposal.id)).not.toContain(release?.id);
    expect(listed.proposals).toHaveLength(1);
  });

  it('filters by journey: the frailty journey has both, the medicines journey has none, an unknown journey has none', async () => {
    const frailty = await listCall({ journeyId: frailtyId() });
    const medicines = await listCall({ journeyId: idOf(local.seed.journeyIds, 'medicines') });
    const unknown = await listCall({ journeyId: UNKNOWN_ID });

    expect(listedOf(frailty).proposals).toHaveLength(1);
    expect(listedOf(frailty).investigations).toHaveLength(1);
    expect(listedOf(medicines)).toStrictEqual({ proposals: [], investigations: [] });
    expect(textOf(medicines)).toBe(
      'No open proposals or investigations.\n\n{\n  "proposals": [],\n  "investigations": []\n}',
    );
    expect(listedOf(unknown)).toStrictEqual({ proposals: [], investigations: [] });
  });

  it('answers a call that sends no arguments at all', async () => {
    const result = await connected.client.callTool({ name: 'list_open_decisions' });
    expect(listedOf(result).proposals).toHaveLength(1);
  });
});

describe('list_open_decisions and the inbox order', () => {
  it('lists the fixture proposal first: three branches come before none, and the roles follow the source', async () => {
    const id = await fileFromTheThree();

    const result = await listCall();

    const { proposals } = listedOf(result);
    expect(proposals.map((proposal) => proposal.id)).toStrictEqual([
      id,
      local.seed.flow.proposalIds.open,
    ]);
    const stored = local.store.getProposal(id);
    expect(proposals[0]).toStrictEqual({
      id,
      journeyId: frailtyId(),
      journeyName: FRAILTY_NAME,
      title: 'Call the pharmacy when the medicines at home do not match the list',
      source: stored?.source,
      roles: ['GP', 'Community nurse', 'Home care worker'],
      branchCount: 3,
      state: 'waiting',
      createdAt: SEED_NOW,
      lineCount: 2,
    });
    // The roles follow the order of the proposal's source, which is the gap's, not the branches' age.
    expect(stored?.source).toStrictEqual({
      kind: 'branches',
      branchIds: [
        idOf(local.seed.branchIds, 'gp'),
        idOf(local.seed.branchIds, 'nurse'),
        idOf(local.seed.branchIds, 'home-care-worker'),
      ],
    });
    expect(sentenceOf(result)).toBe('2 open proposals, 1 open investigation.');
  });

  it('puts proposals with as many branches behind them in the order of their id, the one the server made first', async () => {
    const own = await fileOwn('A second of Claude’s own');

    const { proposals } = listedOf(await listCall());

    // The same date, no branches behind either: the order is by id, the seed's before the new one.
    expect(proposals.map((proposal) => proposal.id)).toStrictEqual(
      [local.seed.flow.proposalIds.open, own].toSorted(),
    );
    expect(proposals.map((proposal) => proposal.branchCount)).toStrictEqual([0, 0]);
  });

  it('puts three branches before a proposal of one, and one before none, however they were filed', async () => {
    // Claude files its own first, then one from a single branch, then one from the other two.
    const own = await fileOwn('Claude’s own');
    const [first, ...rest] = threeBranchIds();
    const fixture = readCommandsFixture('proposal-pharmacy-commands.json');
    const file = async (branchIds: Id[], title: string): Promise<Id> => {
      const result = await connected.client.callTool({
        name: 'propose_change',
        arguments: {
          journeyId: frailtyId(),
          title,
          rationale: 'Because.',
          source: { kind: 'branches', branchIds },
          commands: fixture.commands,
        },
      });
      expect(result.isError, textOf(result)).toBeFalsy();
      return (result.structuredContent as { proposalId: Id }).proposalId;
    };
    const one = await file(first === undefined ? [] : [first], 'From one');
    const two = await file(rest, 'From two');
    branchesBefore = snapshotBranches(local.store);
    flowBefore = snapshotFlow(local.store);

    const { proposals } = listedOf(await listCall());

    expect(proposals.map((proposal) => [proposal.id, proposal.branchCount])).toStrictEqual([
      [two, 2],
      [one, 1],
      ...[local.seed.flow.proposalIds.open, own].toSorted().map((id): [Id, number] => [id, 0]),
    ]);
  });
});

describe('list_open_decisions and what a person decides in the app', () => {
  it('stops listing a proposal once a person declines it', async () => {
    const declined = await postAsApp(
      local,
      `/api/proposals/${local.seed.flow.proposalIds.open}/decide`,
      { outcome: 'decline', rationale: 'Not now.', loop: 'single' },
    );
    expect(declined.status, JSON.stringify(declined.body)).toBe(200);
    flowBefore = snapshotFlow(local.store);
    branchesBefore = snapshotBranches(local.store);
    before = snapshotStore(local.store);

    const result = await listCall();

    expect(listedOf(result).proposals).toStrictEqual([]);
    expect(sentenceOf(result)).toBe('1 open investigation.');
  });

  it('lists a proposal as investigating while the investigation its decision opened is open, and waiting once it is closed', async () => {
    const opened = await postAsApp(
      local,
      `/api/proposals/${local.seed.flow.proposalIds.open}/decide`,
      {
        outcome: 'investigate',
        rationale: 'We need to know more.',
        loop: 'single',
        investigation: { hypothesis: 'Nurses may already sign off.', ownerRole: 'Duty nurse' },
      },
    );
    expect(opened.status, JSON.stringify(opened.body)).toBe(200);
    const investigationId = (opened.body as { investigation: { id: Id } }).investigation.id;
    flowBefore = snapshotFlow(local.store);

    const investigating = listedOf(await listCall());

    expect(investigating.proposals.map((proposal) => proposal.state)).toStrictEqual([
      'investigating',
    ]);
    expect(
      investigating.investigations.map((investigation) => investigation.id).toSorted(),
    ).toStrictEqual([local.seed.flow.investigationId, investigationId].toSorted());
    const mine = investigating.investigations.find((found) => found.id === investigationId);
    // An investigation of no gap and no step has neither, and no due date.
    expect(mine).toStrictEqual({
      id: investigationId,
      journeyId: frailtyId(),
      journeyName: FRAILTY_NAME,
      hypothesis: 'Nurses may already sign off.',
      ownerRole: 'Duty nurse',
      status: 'open',
    });

    const closed = await postAsApp(local, `/api/investigations/${investigationId}/status`, {
      status: 'closed',
    });
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    flowBefore = snapshotFlow(local.store);

    const waiting = listedOf(await listCall());

    expect(waiting.proposals.map((proposal) => proposal.state)).toStrictEqual(['waiting']);
    expect(waiting.investigations.map((investigation) => investigation.id)).toStrictEqual([
      local.seed.flow.investigationId,
    ]);
  });

  it('lists an investigation that is reporting, and stops listing it once it is closed', async () => {
    const id = local.seed.flow.investigationId;
    expect(
      (await postAsApp(local, `/api/investigations/${id}/status`, { status: 'reporting' })).status,
    ).toBe(200);
    flowBefore = snapshotFlow(local.store);

    const reporting = listedOf(await listCall());
    expect(reporting.investigations.map((investigation) => investigation.status)).toStrictEqual([
      'reporting',
    ]);

    expect(
      (await postAsApp(local, `/api/investigations/${id}/status`, { status: 'closed' })).status,
    ).toBe(200);
    flowBefore = snapshotFlow(local.store);

    const closed = await listCall();
    expect(listedOf(closed).investigations).toStrictEqual([]);
    expect(sentenceOf(closed)).toBe('1 open proposal.');
  });
});

describe('list_open_decisions with a stand-in server', () => {
  function seededState(): LocalApi['state'] {
    const answer: StateResponse = { seq: 1, state: local.store.state() };
    return () => Promise.resolve({ ok: true, value: answer });
  }

  function flowOf(flow: Partial<FlowResponse>, asked: FlowQuery[] = []): LocalApi['flow'] {
    const answer: FlowResponse = {
      rev: 1,
      proposals: [],
      decisions: [],
      investigations: [],
      narratives: [],
      gapLabels: [],
      ...flow,
    };
    return (query = {}) => {
      asked.push(query);
      return Promise.resolve({ ok: true, value: answer });
    };
  }

  function branchesOf(branches: Branch[], asked: FlowQuery[] = []): LocalApi['listBranches'] {
    const answer: BranchListResponse = { rev: 1, branches };
    return (query = {}) => {
      asked.push({ ...(query.journeyId === undefined ? {} : { journeyId: query.journeyId }) });
      return Promise.resolve({ ok: true, value: answer });
    };
  }

  async function callWith(
    api: LocalApi,
    args: Record<string, unknown> = {},
  ): Promise<CallToolResult> {
    const other = await connectClient(createMcpServer({ api, now: () => SEED_NOW }));
    try {
      return await other.client.callTool({ name: 'list_open_decisions', arguments: args });
    } finally {
      await other.close();
    }
  }

  function proposalOn(journeyId: Id, patch: Partial<Proposal> = {}): Proposal {
    return {
      ...(local.store.getProposal(local.seed.flow.proposalIds.open) as Proposal),
      journeyId,
      ...patch,
    };
  }

  it('asks the server for the flow and the branches of the journey it is given, and of every journey when none is', async () => {
    const flowAsked: FlowQuery[] = [];
    const branchesAsked: FlowQuery[] = [];
    const api = fakeApi({
      state: seededState(),
      flow: flowOf({}, flowAsked),
      listBranches: branchesOf([], branchesAsked),
    });

    await callWith(api, {});
    await callWith(api, { journeyId: frailtyId() });

    expect(flowAsked).toStrictEqual([{}, { journeyId: frailtyId() }]);
    expect(branchesAsked).toStrictEqual([{}, { journeyId: frailtyId() }]);
  });

  it('skips a branch behind a proposal that the server does not show, though it still counts', async () => {
    const [first, second] = local.store.listBranches({ status: 'shared' });
    if (first === undefined || second === undefined) {
      throw new Error('The seed has shared branches.');
    }
    const proposal = proposalOn(frailtyId(), {
      id: `01J${'P'.repeat(23)}`,
      source: { kind: 'branches', branchIds: [first.id, UNKNOWN_ID, second.id] },
    });
    const api = fakeApi({
      state: seededState(),
      flow: flowOf({ proposals: [proposal] }),
      listBranches: branchesOf([second, first]),
    });

    const [listed] = listedOf(await callWith(api)).proposals;

    expect(listed?.roles).toStrictEqual([first.authorRole, second.authorRole]);
    expect(listed?.branchCount).toBe(3);
  });

  it('names a journey that is not in the workspace, and leaves a step it cannot find unnamed', async () => {
    const gone = `01J${'G'.repeat(23)}`;
    const investigation: Investigation = {
      ...seedInvestigation(),
      journeyId: gone,
      elementId: UNKNOWN_ID,
    };
    const api = fakeApi({
      state: seededState(),
      flow: flowOf({ proposals: [proposalOn(gone)], investigations: [investigation] }),
      listBranches: branchesOf([]),
    });

    const listed = listedOf(await callWith(api));

    expect(listed.proposals[0]?.journeyName).toBe(GONE_JOURNEY_NAME);
    expect(listed.investigations[0]).toMatchObject({
      journeyName: GONE_JOURNEY_NAME,
      elementId: UNKNOWN_ID,
    });
    expect(listed.investigations[0]).not.toHaveProperty('elementTitle');
  });

  it('names a step by the draft, or by the newest version that still has it when the draft lost it', async () => {
    const investigation = seedInvestigation();
    const elementId = investigation.elementId ?? UNKNOWN_ID;
    const renamed = structuredClone(local.store.state());
    const step = renamed.journeys[frailtyId()]?.draft.elements[elementId];
    if (step === undefined) {
      throw new Error('The draft has no such step.');
    }
    step.title = 'Renamed in the draft';
    const flow = flowOf({ investigations: [investigation] });

    const named = listedOf(
      await callWith(
        fakeApi({
          state: () => Promise.resolve({ ok: true, value: { seq: 1, state: renamed } }),
          flow,
          listBranches: branchesOf([]),
        }),
      ),
    );
    expect(named.investigations[0]?.elementTitle).toBe('Renamed in the draft');

    delete renamed.journeys[frailtyId()]?.draft.elements[elementId];
    const fromVersion = listedOf(
      await callWith(
        fakeApi({
          state: () => Promise.resolve({ ok: true, value: { seq: 1, state: renamed } }),
          flow,
          listBranches: branchesOf([]),
        }),
      ),
    );
    expect(fromVersion.investigations[0]?.elementTitle).toBe('Check medicines at home');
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
    'answers with the server error when the flow cannot be read because %s',
    async (_why, error) => {
      const api = fakeApi({
        state: seededState(),
        flow: () => Promise.resolve({ ok: false, error }),
        listBranches: branchesOf([]),
      });

      const result = await callWith(api);

      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(error.message);
    },
  );

  it('answers a state or branches that cannot be read with the server error, not a partial list', async () => {
    const failing = (
      message: string,
    ): { ok: false; error: { status: number; code: string; message: string } } => ({
      ok: false,
      error: { status: 500, code: 'INTERNAL', message },
    });
    const noState = fakeApi({
      state: () => Promise.resolve(failing('The state failed.')),
      flow: flowOf({}),
      listBranches: branchesOf([]),
    });
    const noBranches = fakeApi({
      state: seededState(),
      flow: flowOf({}),
      listBranches: () => Promise.resolve(failing('The branches failed.')),
    });

    const first = await callWith(noState);
    const second = await callWith(noBranches);

    expect([first.isError, second.isError]).toStrictEqual([true, true]);
    expect([textOf(first), textOf(second)]).toStrictEqual([
      'The state failed.',
      'The branches failed.',
    ]);
  });

  it('says how to start journeymapper when the local server has stopped', async () => {
    const stopped = await startSeededServer();
    const { url } = stopped;
    await stopped.close();

    const result = await callWith(createLocalApi(url));

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      `Can't reach journeymapper at ${url}. Start it in the journeymapper folder with pnpm dev or pnpm start, then try again.`,
    );
  });
});

describe('list_open_decisions input', () => {
  it.each<[string, Record<string, unknown>, string[]]>([
    [
      'a journey id that is not an id',
      { journeyId: 'frailty' },
      ['journeyId: must be a 26-character ULID'],
    ],
    ['a key the tool does not take', { status: 'open' }, ['input: Unrecognized key: "status"']],
  ])('answers %s with every problem in plain words', async (_what, args, issues) => {
    const result = await listCall(args);

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(textOf(result).split('\n')).toStrictEqual([INPUT_ERROR, ...issues]);
  });
});

describe('tools/list', () => {
  it('shows list_open_decisions with its title, a read-only annotation and a described input', async () => {
    const { tools } = await connected.client.listTools();
    const tool = tools.find((candidate) => candidate.name === 'list_open_decisions');

    expect(tool?.title).toBe('List open decisions');
    expect(tool?.annotations).toStrictEqual({ readOnlyHint: true, openWorldHint: false });
    expect(tool?.description).toContain('get_decision');
    expect(tool?.description).toContain('most branches behind them first');
    expect(tool?.description).toMatch(/only reads: nothing changes/);
    expect(tool?.inputSchema).toMatchObject({
      type: 'object',
      additionalProperties: false,
      properties: { journeyId: { type: 'string', description: expect.any(String) as unknown } },
    });
    expect(tool?.inputSchema).not.toHaveProperty('required');
  });
});

describe('openDecisionsSentence', () => {
  it.each([
    [0, 0, 'No open proposals or investigations.'],
    [1, 0, '1 open proposal.'],
    [0, 1, '1 open investigation.'],
    [2, 1, '2 open proposals, 1 open investigation.'],
    [1, 3, '1 open proposal, 3 open investigations.'],
  ])(
    'says %i proposals and %i investigations in plain words',
    (proposals, investigations, sentence) => {
      expect(openDecisionsSentence(proposals, investigations)).toBe(sentence);
    },
  );
});
