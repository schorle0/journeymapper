import { describeCommands } from '@journeymapper/model';
import type { Branch, Id, Version } from '@journeymapper/model';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLocalApi, networkMessage } from '../api.js';
import type { BranchListResponse, BranchQuery, LocalApi, StateResponse } from '../api.js';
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
import { unknownJourneyMessage } from './lint-blueprint.js';
import { branchesSentence, missingBaseMessage } from './list-branches.js';
import type { ListBranchesResult, ListedBranch } from './list-branches.js';

// `list_branches` (DECISION-CONTRACT 5.2) against a real seeded local server, through a real MCP
// client: the seed's three shared branches newest first with their role, account, stage name and
// lines, the `branchIds` filter, the branches it never lists (waiting accounts, drafts and private
// branches, even when named), a branch of the local user's own that is shared, branches that go
// into a proposal and then out of it, a journey with none, plain errors, the server unreachable,
// and that every call leaves the blueprint, the branches and the decision flow alone (the MCP
// rule, part 4).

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
    // Listing branches leaves the log, the state, the branches and the flow exactly as they were.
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
  "The input for list_branches isn't valid, so nothing was done. Fix it and call list_branches again.";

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

function branchOf(id: Id): Branch {
  const branch = local.store.getBranch(id);
  if (branch === undefined) {
    throw new Error(`The store has no branch ${id}.`);
  }
  return branch;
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

async function listCall(args: Record<string, unknown>): Promise<CallToolResult> {
  return await connected.client.callTool({ name: 'list_branches', arguments: args });
}

/** The branches a call listed. */
function branchesOf(result: CallToolResult): ListedBranch[] {
  expect(result.isError, textOf(result)).toBeFalsy();
  return (result.structuredContent as ListBranchesResult).branches;
}

/** The seed's three shared branches, newest first, as the store has them. */
function seedShared(): Branch[] {
  return local.store
    .listBranches({ status: 'shared' })
    .filter((branch) => branch.journeyId === frailtyId());
}

/** The version a branch is written against. */
function baseOf(branch: Branch): Version {
  const version = local.store.getVersion(branch.baseVersionId);
  if (version === undefined) {
    throw new Error(`The store has no version ${branch.baseVersionId}.`);
  }
  return version;
}

/** What `describeCommands` says a branch's commands do on its base version: the lines it lists. */
function linesOf(branch: Branch): { line: number; text: string }[] {
  const state = local.store.state();
  const names = {
    metrics: Object.fromEntries(
      Object.values(state.journeys[branch.journeyId]?.records.metrics ?? {}).map((metric) => [
        metric.id,
        metric.name,
      ]),
    ),
    journeys: Object.fromEntries(
      Object.values(state.journeys).map((journey) => [
        journey.draft.journey.id,
        journey.draft.journey.name,
      ]),
    ),
  };
  return describeCommands(baseOf(branch).snapshot, branch.commands, names).map((text, index) => ({
    line: index + 1,
    text,
  }));
}

/** Files the pharmacy proposal from the three shared branches, as `propose_change` does. */
async function fileFromTheThree(): Promise<Id[]> {
  const ids = seedShared().map((branch) => branch.id);
  const fixture = readCommandsFixture('proposal-pharmacy-commands.json');
  const result = await connected.client.callTool({
    name: 'propose_change',
    arguments: {
      journeyId: frailtyId(),
      title: 'Call the pharmacy',
      rationale: 'Three branches say so.',
      source: { kind: 'branches', branchIds: ids },
      commands: fixture.commands,
    },
  });
  expect(result.isError, textOf(result)).toBeFalsy();
  // That write moved the branches and the flow, so the checks of this test start from here.
  branchesBefore = snapshotBranches(local.store);
  flowBefore = snapshotFlow(local.store);
  return ids;
}

/** What a person does in My step and Claude does in the chat: a draft branch of the local user's. */
async function ownDraftBranch(): Promise<Id> {
  const saved = await postAsApp(local, '/api/branches', {
    journeyId: frailtyId(),
    authorRole: 'Ward nurse',
    text: 'I phone the family the day before they go home.',
  });
  expect(saved.status, JSON.stringify(saved.body)).toBe(201);
  const id = (saved.body as { branch: { id: Id } }).branch.id;
  const fixture = readCommandsFixture('account-branch-commands.json');
  const recorded = await connected.client.callTool({
    name: 'record_branch',
    arguments: { branchId: id, commands: fixture.commands },
  });
  expect(recorded.isError, textOf(recorded)).toBeFalsy();
  return id;
}

describe('list_branches for the seed', () => {
  it("lists the frailty journey's three shared branches, newest first, with role, account, stage and lines", async () => {
    const shared = seedShared();
    expect(shared).toHaveLength(3);
    expect(shared.map((branch) => branch.createdAt)).toStrictEqual(
      shared
        .map((branch) => branch.createdAt)
        .toSorted()
        .reverse(),
    );

    const result = await listCall({ journeyId: frailtyId() });

    const branches = branchesOf(result);
    expect(branches.map((branch) => branch.id)).toStrictEqual(shared.map((branch) => branch.id));
    expect(branches.map((branch) => branch.authorRole).toSorted()).toStrictEqual([
      'Community nurse',
      'GP',
      'Home care worker',
    ]);
    const nurse = branchOf(idOf(local.seed.branchIds, 'nurse'));
    expect(branches.find((branch) => branch.id === nurse.id)).toStrictEqual({
      id: nurse.id,
      journeyId: frailtyId(),
      journeyName: FRAILTY_NAME,
      authorRole: 'Community nurse',
      status: 'shared',
      createdAt: nurse.createdAt,
      baseVersion: { id: idOf(local.seed.versionIds, 'frailty'), number: 1 },
      account: {
        text: nurse.account.text,
        stageId: nurse.account.stageId,
        stageName: 'Cared for',
      },
      lines: linesOf(nurse),
    });
    expect(nurse.account.text).toMatch(/^I visit older people in their own homes/);
    // Every branch has one line per command, as its author sees them, and no id in any of them.
    for (const branch of branches) {
      const stored = branchOf(branch.id);
      expect(branch.lines).toStrictEqual(linesOf(stored));
      expect(branch.lines).toHaveLength(stored.commands.length);
      expect(JSON.stringify(branch.lines)).not.toMatch(/[0-9A-Z]{26}/);
    }
    expect(branches.map((branch) => branch.lines.length).toSorted()).toStrictEqual([4, 5, 6]);
    expect(textOf(result)).toBe(
      `3 branches in '${FRAILTY_NAME}': 3 shared.\n\n${JSON.stringify(result.structuredContent, null, 2)}`,
    );
  });

  it('never shows who the author is: a role, and no author, name or user id', async () => {
    const branches = branchesOf(await listCall({ journeyId: frailtyId() }));

    for (const branch of branches) {
      expect(Object.keys(branch).toSorted()).toStrictEqual([
        'account',
        'authorRole',
        'baseVersion',
        'createdAt',
        'id',
        'journeyId',
        'journeyName',
        'lines',
        'status',
      ]);
    }
    expect(JSON.stringify(branches)).not.toContain('userId');
  });

  it("leaves out the seed's waiting account, a branch that isn't shared", async () => {
    const pending = idOf(local.seed.branchIds, 'pending-account');
    expect(branchOf(pending).status).toBe('pending');

    const branches = branchesOf(await listCall({ journeyId: frailtyId() }));

    expect(branches.map((branch) => branch.id)).not.toContain(pending);
    expect(branches.map((branch) => branch.authorRole)).not.toContain('Carer support worker');
  });

  it("names things as the branch's base version does, not as the draft does now", async () => {
    const handOver = Object.values(
      local.store.state().journeys[frailtyId()]?.draft.elements ?? {},
    ).find((element) => element.title === 'Hand over to home care');
    if (handOver === undefined) {
      throw new Error('The seed has no such step.');
    }
    const worker = branchOf(idOf(local.seed.branchIds, 'home-care-worker'));
    const linesBefore = branchesOf(await listCall({ journeyId: frailtyId() })).find(
      (branch) => branch.id === worker.id,
    )?.lines;
    // A person renames the step in the draft; version 1, which the branch is written against, still
    // calls it what it did.
    const renamed = await postAsApp(local, '/api/commands', {
      journeyId: frailtyId(),
      commands: [
        {
          type: 'updateElement',
          elementId: handOver.id,
          patch: { title: 'Hand over to the agency' },
        },
      ],
    });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
    before = snapshotStore(local.store);

    const lines = branchesOf(await listCall({ journeyId: frailtyId() })).find(
      (branch) => branch.id === worker.id,
    )?.lines;

    expect(lines).toStrictEqual(linesBefore);
    expect(lines?.[0]?.text).toMatch(/^Change 'Hand over to home care': /);
    expect(JSON.stringify(lines)).not.toContain('Hand over to the agency');
  });

  it('answers a journey with no shared branches with an empty list', async () => {
    const result = await listCall({ journeyId: idOf(local.seed.journeyIds, 'medicines') });

    expect(branchesOf(result)).toStrictEqual([]);
    expect(textOf(result)).toBe(
      "No shared or proposed branches in 'Medication reconciliation (demo)'.\n\n" +
        '{\n  "branches": []\n}',
    );
  });

  it('answers a journey id it does not know with a plain error', async () => {
    const result = await listCall({ journeyId: UNKNOWN_ID });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(textOf(result)).toBe(unknownJourneyMessage(UNKNOWN_ID));
    expect(textOf(result)).toBe(
      `There is no journey with the id ${UNKNOWN_ID}. Call list_journeys to see the journeys and their ids.`,
    );
  });
});

describe('list_branches with branchIds', () => {
  it('lists only the branches it names, in the order of the server and not of the call', async () => {
    const [newest, middle, oldest] = seedShared();
    if (newest === undefined || middle === undefined || oldest === undefined) {
      throw new Error('The seed has three shared branches.');
    }

    const result = await listCall({
      journeyId: frailtyId(),
      branchIds: [oldest.id, newest.id],
    });

    expect(branchesOf(result).map((branch) => branch.id)).toStrictEqual([newest.id, oldest.id]);
    expect(sentenceOf(result)).toBe(`2 branches in '${FRAILTY_NAME}': 2 shared.`);
  });

  it('leaves out ids that are not branches, a waiting account and a branch of another journey, and says how many', async () => {
    const nurse = idOf(local.seed.branchIds, 'nurse');
    const pending = idOf(local.seed.branchIds, 'pending-account');

    const result = await listCall({
      journeyId: frailtyId(),
      branchIds: [nurse, pending, UNKNOWN_ID],
    });

    expect(branchesOf(result).map((branch) => branch.id)).toStrictEqual([nurse]);
    expect(sentenceOf(result)).toBe(
      `1 branch in '${FRAILTY_NAME}': 1 shared. 2 of the ids you named are not shared or proposed ` +
        'branches of this journey, so they are left out.',
    );

    // The same branch asked for under another journey is not that journey's.
    const other = await listCall({
      journeyId: idOf(local.seed.journeyIds, 'medicines'),
      branchIds: [nurse],
    });
    expect(branchesOf(other)).toStrictEqual([]);
    expect(sentenceOf(other)).toBe(
      "No shared or proposed branches in 'Medication reconciliation (demo)'. 1 of the ids you " +
        'named is not a shared or proposed branch of this journey, so it is left out.',
    );
  });

  it('counts an id named twice once', async () => {
    const nurse = idOf(local.seed.branchIds, 'nurse');

    const result = await listCall({ journeyId: frailtyId(), branchIds: [nurse, nurse] });

    expect(branchesOf(result).map((branch) => branch.id)).toStrictEqual([nurse]);
    expect(sentenceOf(result)).toBe(`1 branch in '${FRAILTY_NAME}': 1 shared.`);
  });
});

describe('list_branches and the branches of the local user', () => {
  it("never lists the local user's draft or private branch, even when named", async () => {
    const draft = await ownDraftBranch();
    branchesBefore = snapshotBranches(local.store);
    expect(branchOf(draft).status).toBe('draft');

    const listedDraft = await listCall({ journeyId: frailtyId(), branchIds: [draft] });
    expect(branchesOf(listedDraft)).toStrictEqual([]);
    expect(sentenceOf(listedDraft)).toContain('1 of the ids you named is not a shared or proposed');

    const saved = await postAsApp(local, `/api/branches/${draft}/save`, {});
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    branchesBefore = snapshotBranches(local.store);
    expect(branchOf(draft).status).toBe('private');

    const listedPrivate = await listCall({ journeyId: frailtyId(), branchIds: [draft] });
    const all = await listCall({ journeyId: frailtyId() });
    expect(branchesOf(listedPrivate)).toStrictEqual([]);
    expect(branchesOf(all).map((branch) => branch.id)).not.toContain(draft);
    expect(branchesOf(all)).toHaveLength(3);
  });

  it("lists the local user's own branch once they share it, first because it is newest, with its role", async () => {
    const draft = await ownDraftBranch();
    expect((await postAsApp(local, `/api/branches/${draft}/save`, {})).status).toBe(200);
    expect((await postAsApp(local, `/api/branches/${draft}/share`, {})).status).toBe(200);
    branchesBefore = snapshotBranches(local.store);
    expect(branchOf(draft).status).toBe('shared');

    const result = await listCall({ journeyId: frailtyId() });

    const branches = branchesOf(result);
    expect(branches).toHaveLength(4);
    expect(branches[0]).toMatchObject({
      id: draft,
      authorRole: 'Ward nurse',
      status: 'shared',
      createdAt: SEED_NOW,
    });
    expect(branches[0]?.lines).toHaveLength(5);
    expect(sentenceOf(result)).toBe(`4 branches in '${FRAILTY_NAME}': 4 shared.`);
  });
});

describe('list_branches and proposals', () => {
  it('lists the branches in a proposal as proposed, and says so', async () => {
    const ids = await fileFromTheThree();

    const result = await listCall({ journeyId: frailtyId() });

    const branches = branchesOf(result);
    expect(branches.map((branch) => branch.id).toSorted()).toStrictEqual(ids.toSorted());
    expect(branches.map((branch) => branch.status)).toStrictEqual([
      'proposed',
      'proposed',
      'proposed',
    ]);
    expect(sentenceOf(result)).toBe(`3 branches in '${FRAILTY_NAME}': 3 in a proposal.`);
  });

  it('says how many are shared and how many are in a proposal when it is both', async () => {
    const [first, second, third] = seedShared();
    if (first === undefined || second === undefined || third === undefined) {
      throw new Error('The seed has three shared branches.');
    }
    const fixture = readCommandsFixture('proposal-pharmacy-commands.json');
    const filed = await connected.client.callTool({
      name: 'propose_change',
      arguments: {
        journeyId: frailtyId(),
        title: 'Call the pharmacy',
        rationale: 'Two branches say so.',
        source: { kind: 'branches', branchIds: [first.id] },
        commands: fixture.commands,
      },
    });
    expect(filed.isError, textOf(filed)).toBeFalsy();
    branchesBefore = snapshotBranches(local.store);
    flowBefore = snapshotFlow(local.store);

    const result = await listCall({ journeyId: frailtyId() });

    expect(branchesOf(result).map((branch) => [branch.id, branch.status])).toStrictEqual([
      [first.id, 'proposed'],
      [second.id, 'shared'],
      [third.id, 'shared'],
    ]);
    expect(sentenceOf(result)).toBe(`3 branches in '${FRAILTY_NAME}': 2 shared, 1 in a proposal.`);
  });

  it('stops listing the branches of a proposal once a person declines it', async () => {
    const ids = await fileFromTheThree();
    const proposal = local.store
      .listProposals({ status: 'open' })
      .find((found) => found.source.kind === 'branches');
    if (proposal === undefined) {
      throw new Error('The store has no proposal from branches.');
    }
    const declined = await postAsApp(local, `/api/proposals/${proposal.id}/decide`, {
      outcome: 'decline',
      rationale: 'Not now.',
      loop: 'single',
    });
    expect(declined.status, JSON.stringify(declined.body)).toBe(200);
    branchesBefore = snapshotBranches(local.store);
    flowBefore = snapshotFlow(local.store);
    before = snapshotStore(local.store);
    expect(ids.map((id) => branchOf(id).status)).toStrictEqual([
      'declined',
      'declined',
      'declined',
    ]);

    const result = await listCall({ journeyId: frailtyId(), branchIds: ids });

    expect(branchesOf(result)).toStrictEqual([]);
    expect(sentenceOf(result)).toContain('3 of the ids you named are not shared or proposed');
  });
});

describe('list_branches with a stand-in server', () => {
  /** A `state` that answers with the seed's state. */
  function seededState(): LocalApi['state'] {
    const answer: StateResponse = { seq: 1, state: local.store.state() };
    return () => Promise.resolve({ ok: true, value: answer });
  }

  /** A `listBranches` that answers with `branches` and records what it was asked. */
  function listing(branches: Branch[], asked: BranchQuery[] = []): LocalApi['listBranches'] {
    const answer: BranchListResponse = { rev: 1, branches };
    return (query = {}) => {
      asked.push(query);
      return Promise.resolve({ ok: true, value: answer });
    };
  }

  async function callWith(api: LocalApi, args: Record<string, unknown>): Promise<CallToolResult> {
    const other = await connectClient(createMcpServer({ api, now: () => SEED_NOW }));
    try {
      return await other.client.callTool({ name: 'list_branches', arguments: args });
    } finally {
      await other.close();
    }
  }

  it("asks the server for the journey's branches only, with no status, and filters them itself", async () => {
    const asked: BranchQuery[] = [];
    const shared = seedShared();
    const others: Branch[] = (['pending', 'draft', 'private', 'merged', 'declined'] as const).map(
      (status, index) => ({
        ...branchOf(idOf(local.seed.branchIds, 'nurse')),
        id: `01J${String(index).padStart(23, '0')}`,
        status,
      }),
    );
    const elsewhere: Branch = {
      ...branchOf(idOf(local.seed.branchIds, 'gp')),
      id: `01J${'E'.repeat(23)}`,
      journeyId: idOf(local.seed.journeyIds, 'medicines'),
    };
    const api = fakeApi({
      state: seededState(),
      listBranches: listing([...others, elsewhere, ...shared], asked),
    });

    const result = await callWith(api, { journeyId: frailtyId() });

    expect(asked).toStrictEqual([{ journeyId: frailtyId() }]);
    expect(branchesOf(result).map((branch) => branch.id)).toStrictEqual(
      shared.map((branch) => branch.id),
    );
  });

  it('names the stage only when the stage id resolves in the base version', async () => {
    const known = branchOf(idOf(local.seed.branchIds, 'nurse'));
    const lost: Branch = {
      ...known,
      id: `01J${'L'.repeat(23)}`,
      account: { text: known.account.text, stageId: UNKNOWN_ID },
    };
    const bare: Branch = {
      ...known,
      id: `01J${'B'.repeat(23)}`,
      account: { text: known.account.text },
    };
    const api = fakeApi({ state: seededState(), listBranches: listing([lost, bare, known]) });

    const branches = branchesOf(await callWith(api, { journeyId: frailtyId() }));

    expect(branches.map((branch) => branch.account.stageId)).toStrictEqual([
      UNKNOWN_ID,
      undefined,
      known.account.stageId,
    ]);
    expect(branches.map((branch) => branch.account.stageName)).toStrictEqual([
      undefined,
      undefined,
      'Cared for',
    ]);
    expect(branches[0]?.account).not.toHaveProperty('stageName');
    expect(branches[1]?.account).not.toHaveProperty('stageId');
  });

  it('names a metric and a child journey in the lines, from the records and the journeys of the state', async () => {
    const known = branchOf(idOf(local.seed.branchIds, 'nurse'));
    const state = local.store.state();
    const journey = state.journeys[frailtyId()];
    const metric = Object.values(journey?.records.metrics ?? {})[0];
    const outcome = Object.values(baseOf(known).snapshot.outcomes)[0];
    const element = Object.values(baseOf(known).snapshot.elements)[0];
    if (metric === undefined || outcome === undefined || element === undefined) {
      throw new Error('The seed has a metric, an outcome and a step.');
    }
    const measuring: Branch = {
      ...known,
      commands: [
        { type: 'attachMetric', outcomeId: outcome.id, metricId: metric.id },
        {
          type: 'attachChildJourney',
          elementId: element.id,
          childJourneyId: idOf(local.seed.journeyIds, 'medicines'),
        },
      ],
    };
    const api = fakeApi({ state: seededState(), listBranches: listing([measuring]) });

    const [listed] = branchesOf(await callWith(api, { journeyId: frailtyId() }));

    // The outcome's statement is clipped to 60 characters; the metric and the journey are named.
    expect(listed?.lines).toHaveLength(2);
    expect(listed?.lines[0]?.text).toMatch(/^Measure '.+' with '/);
    expect(listed?.lines[0]?.text.endsWith(` with '${metric.name}'`)).toBe(true);
    expect(listed?.lines[1]).toStrictEqual({
      line: 2,
      text: `Blueprint '${element.title}' with the journey 'Medication reconciliation (demo)'`,
    });
  });

  it('says plainly when a branch is based on a version the server does not hold', async () => {
    const known = branchOf(idOf(local.seed.branchIds, 'nurse'));
    const orphan: Branch = { ...known, baseVersionId: UNKNOWN_ID };
    const api = fakeApi({ state: seededState(), listBranches: listing([orphan]) });

    const result = await callWith(api, { journeyId: frailtyId() });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(missingBaseMessage(known.id, UNKNOWN_ID));
    expect(textOf(result)).toBe(
      `The branch ${known.id} is based on the version ${UNKNOWN_ID}, which journeymapper doesn't hold, so it can't be listed. Ask the person to check it in the app.`,
    );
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
    'answers with the server error when the branches cannot be read because %s',
    async (_why, error) => {
      const api = fakeApi({
        state: seededState(),
        listBranches: () => Promise.resolve({ ok: false, error }),
      });

      const result = await callWith(api, { journeyId: frailtyId() });

      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(error.message);
    },
  );

  it('answers a state that cannot be read with the server error, not a partial list', async () => {
    const api = fakeApi({
      listBranches: listing(seedShared()),
      state: () =>
        Promise.resolve({
          ok: false,
          error: { status: 500, code: 'INTERNAL', message: 'The store failed.' },
        }),
    });

    const result = await callWith(api, { journeyId: frailtyId() });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('The store failed.');
  });

  it('says how to start journeymapper when the local server has stopped', async () => {
    const stopped = await startSeededServer();
    const { url } = stopped;
    await stopped.close();

    const result = await callWith(createLocalApi(url), { journeyId: frailtyId() });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      `Can't reach journeymapper at ${url}. Start it in the journeymapper folder with pnpm dev or pnpm start, then try again.`,
    );
  });
});

describe('list_branches input', () => {
  it.each<[string, () => Record<string, unknown>, string[]]>([
    ['no journey', () => ({}), ['journeyId: Invalid input: expected string, received undefined']],
    [
      'a journey id that is not an id',
      () => ({ journeyId: 'frailty' }),
      ['journeyId: must be a 26-character ULID'],
    ],
    [
      'an empty list of branch ids',
      () => ({ journeyId: frailtyId(), branchIds: [] }),
      ['branchIds: must name at least one branch, or be left out'],
    ],
    [
      'branch ids that are not ids',
      () => ({ journeyId: frailtyId(), branchIds: ['nurse', 3] }),
      [
        'branchIds[0]: must be a 26-character ULID',
        'branchIds[1]: Invalid input: expected string, received number',
      ],
    ],
    [
      'a status the tool does not take',
      () => ({ journeyId: frailtyId(), status: 'shared' }),
      ['input: Unrecognized key: "status"'],
    ],
  ])('answers %s with every problem in plain words', async (_what, args, issues) => {
    const result = await listCall(args());

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(textOf(result).split('\n')).toStrictEqual([INPUT_ERROR, ...issues]);
  });
});

describe('tools/list', () => {
  it('shows list_branches with its title, a read-only annotation and a described input', async () => {
    const { tools } = await connected.client.listTools();
    const tool = tools.find((candidate) => candidate.name === 'list_branches');

    expect(tool?.title).toBe('List shared branches');
    expect(tool?.annotations).toStrictEqual({ readOnlyHint: true, openWorldHint: false });
    expect(tool?.description).toContain('list_gaps');
    expect(tool?.description).toContain('branchIds');
    expect(tool?.description).toContain(
      'Private branches, drafts and accounts still waiting are never listed',
    );
    expect(tool?.description).toMatch(/only reads: nothing changes/);
    expect(tool?.inputSchema).toMatchObject({
      type: 'object',
      required: ['journeyId'],
      additionalProperties: false,
      properties: {
        journeyId: { type: 'string', description: expect.any(String) as unknown },
        branchIds: {
          type: 'array',
          minItems: 1,
          description: expect.any(String) as unknown,
        },
      },
    });
  });
});

describe('branchesSentence', () => {
  const shared = { status: 'shared' } as const;
  const proposed = { status: 'proposed' } as const;

  it.each([
    [[shared, shared, shared], 'Frailty pathway', 0, "3 branches in 'Frailty pathway': 3 shared."],
    [[shared], 'Frailty pathway', 0, "1 branch in 'Frailty pathway': 1 shared."],
    [[proposed], 'Frailty pathway', 0, "1 branch in 'Frailty pathway': 1 in a proposal."],
    [
      [shared, proposed, proposed],
      'Frailty pathway',
      0,
      "3 branches in 'Frailty pathway': 1 shared, 2 in a proposal.",
    ],
    [[], 'Frailty pathway', 0, "No shared or proposed branches in 'Frailty pathway'."],
    [[], undefined, 0, 'No shared or proposed branches in the journey.'],
    [
      [shared],
      'Frailty pathway',
      1,
      "1 branch in 'Frailty pathway': 1 shared. 1 of the ids you named is not a shared or " +
        'proposed branch of this journey, so it is left out.',
    ],
    [
      [shared],
      'Frailty pathway',
      3,
      "1 branch in 'Frailty pathway': 1 shared. 3 of the ids you named are not shared or " +
        'proposed branches of this journey, so they are left out.',
    ],
  ])('says %j for %s with %i left out in plain words', (branches, name, leftOut, sentence) => {
    expect(branchesSentence(branches, name, leftOut)).toBe(sentence);
  });
});
