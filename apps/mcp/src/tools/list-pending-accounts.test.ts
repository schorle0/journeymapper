import type { Branch, Id } from '@journeymapper/model';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLocalApi, networkMessage } from '../api.js';
import type { BranchListResponse, LocalApi, StateResponse } from '../api.js';
import { createMcpServer } from '../server.js';
import {
  connectClient,
  fakeApi,
  postAsApp,
  SEED_NOW,
  snapshotBranches,
  snapshotStore,
  startSeededServer,
} from '../testing.js';
import type { BranchesSnapshot, ConnectedClient, SeededServer, StoreSnapshot } from '../testing.js';
import { missingVersionMessage, pendingAccountsSentence } from './list-pending-accounts.js';
import type { ListPendingAccountsResult } from './list-pending-accounts.js';

// `list_pending_accounts` (BRANCH-CONTRACT 5) against a real seeded local server, through a real
// MCP client: the seed's pending account with its journey, stage and version named, the journey
// filter, an account saved in the app after the seed, plain errors, the server unreachable, and
// that every call leaves the blueprint and the branches alone (the MCP rule, part 4).

const FRAILTY_NAME = 'Frailty pathway, end to end (demo)';
const MEDICINES_NAME = 'Medication reconciliation (demo)';
const UNKNOWN_ID = `01J${'Z'.repeat(23)}`;

let local: SeededServer;
let connected: ConnectedClient;
let before: StoreSnapshot;
let branchesBefore: BranchesSnapshot;

beforeEach(async () => {
  local = await startSeededServer();
  connected = await connectClient(
    createMcpServer({ api: createLocalApi(local.url), now: () => SEED_NOW }),
  );
  before = snapshotStore(local.store);
  branchesBefore = snapshotBranches(local.store);
});

afterEach(async () => {
  try {
    // Listing leaves the log, the state and the branches exactly as they were.
    expect(before.lastSeq).toBeGreaterThan(0);
    expect(snapshotStore(local.store)).toStrictEqual(before);
    expect(snapshotBranches(local.store)).toStrictEqual(branchesBefore);
  } finally {
    await connected.close();
    await local.close();
  }
});

function idOf(ids: Record<string, Id>, key: string): Id {
  const id = ids[key];
  if (id === undefined) {
    throw new Error(`The seed has no "${key}".`);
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

function accountsOf(result: CallToolResult): ListPendingAccountsResult['accounts'] {
  expect(result.isError, textOf(result)).toBeFalsy();
  return (result.structuredContent as ListPendingAccountsResult).accounts;
}

async function listCall(args?: Record<string, unknown>): Promise<CallToolResult> {
  return await connected.client.callTool({ name: 'list_pending_accounts', arguments: args });
}

/** Calls `list_pending_accounts` through a client of a server that uses `api`. */
async function callWith(api: LocalApi, args?: Record<string, unknown>): Promise<CallToolResult> {
  const other = await connectClient(createMcpServer({ api, now: () => SEED_NOW }));
  try {
    return await other.client.callTool({ name: 'list_pending_accounts', arguments: args });
  } finally {
    await other.close();
  }
}

/** A `state` that answers with the seeded server's state. */
function seededState(): LocalApi['state'] {
  const answer: StateResponse = { seq: before.lastSeq, state: local.store.state() };
  return () => Promise.resolve({ ok: true, value: answer });
}

/** A `listBranches` that answers with `branches` and records what it was asked. */
function branchesOf(
  branches: Branch[],
  asked: Parameters<LocalApi['listBranches']>[0][] = [],
): LocalApi['listBranches'] {
  const answer: BranchListResponse = { rev: 1, branches };
  return (query) => {
    asked.push(query);
    return Promise.resolve({ ok: true, value: answer });
  };
}

function pendingBranch(): Branch {
  const branch = local.store.getBranch(idOf(local.seed.branchIds, 'pending-account'));
  if (branch === undefined) {
    throw new Error('The seed has no pending account.');
  }
  return branch;
}

describe('list_pending_accounts', () => {
  it("lists the seed's one pending account with its journey, stage and version named", async () => {
    const frailtyId = idOf(local.seed.journeyIds, 'frailty');
    const branch = pendingBranch();
    const stageId = branch.account.stageId;
    expect(stageId).toBeDefined();
    expect(branch.status).toBe('pending');

    const result = await listCall({});

    expect(accountsOf(result)).toStrictEqual([
      {
        branchId: branch.id,
        journeyId: frailtyId,
        journeyName: FRAILTY_NAME,
        authorRole: 'Carer support worker',
        stageId,
        stageName: 'Manage change',
        text: branch.account.text,
        createdAt: branch.createdAt,
        baseVersion: { id: idOf(local.seed.versionIds, 'frailty'), number: 1 },
      },
    ]);
    expect(branch.account.text).toMatch(/^I am a carer support worker/);
    expect(textOf(result)).toBe(
      `1 pending account.\n\n${JSON.stringify(result.structuredContent, null, 2)}`,
    );
  });

  it('lists only the pending branches: the seed has three shared ones it leaves out', async () => {
    expect(
      local.store
        .listBranches()
        .map((branch) => branch.status)
        .toSorted(),
    ).toStrictEqual(['pending', 'shared', 'shared', 'shared']);

    const accounts = accountsOf(await listCall({}));

    expect(accounts.map((account) => account.authorRole)).toStrictEqual(['Carer support worker']);
  });

  it('answers a call that sends no arguments at all', async () => {
    const result = await listCall();
    expect(accountsOf(result)).toHaveLength(1);
  });

  it('lists an account saved in the app after the seed, newest first, and filters by journey', async () => {
    // What a person does in My step: save an account against the medicines journey.
    const frailtyId = idOf(local.seed.journeyIds, 'frailty');
    const medicinesId = idOf(local.seed.journeyIds, 'medicines');
    const saved = await postAsApp(local, '/api/branches', {
      journeyId: medicinesId,
      authorRole: 'Community pharmacist',
      text: 'I phone the GP practice before I change a dose.',
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(201);
    const savedId = (saved.body as { branch: { id: Id } }).branch.id;
    // That write moved the branches table, so the checks of this test start from here.
    branchesBefore = snapshotBranches(local.store);
    before = snapshotStore(local.store);

    const all = accountsOf(await listCall({}));
    const medicines = accountsOf(await listCall({ journeyId: medicinesId }));
    const frailty = accountsOf(await listCall({ journeyId: frailtyId }));

    expect(all.map((account) => account.authorRole)).toStrictEqual([
      'Community pharmacist',
      'Carer support worker',
    ]);
    expect(medicines).toStrictEqual([
      {
        branchId: savedId,
        journeyId: medicinesId,
        journeyName: MEDICINES_NAME,
        authorRole: 'Community pharmacist',
        text: 'I phone the GP practice before I change a dose.',
        createdAt: SEED_NOW,
        // The seed's past decision made version 2 the medicines journey's official version.
        baseVersion: { id: local.seed.flow.versionId, number: 2 },
      },
    ]);
    // An account that names no stage has no stageId and no stageName.
    expect(medicines[0]).not.toHaveProperty('stageId');
    expect(medicines[0]).not.toHaveProperty('stageName');
    expect(frailty.map((account) => account.authorRole)).toStrictEqual(['Carer support worker']);
  });

  it('answers a journey id it does not know with an empty list', async () => {
    const result = await listCall({ journeyId: UNKNOWN_ID });
    expect(accountsOf(result)).toStrictEqual([]);
    expect(textOf(result)).toBe('No pending accounts.\n\n{\n  "accounts": []\n}');
  });

  it('asks the server for pending branches only, with the journey when given', async () => {
    const asked: Parameters<LocalApi['listBranches']>[0][] = [];
    const api = fakeApi({ state: seededState(), listBranches: branchesOf([], asked) });
    const journeyId = idOf(local.seed.journeyIds, 'frailty');

    await callWith(api, {});
    await callWith(api, { journeyId });

    expect(asked).toStrictEqual([{ status: 'pending' }, { status: 'pending', journeyId }]);
  });

  it('names the stage only when the stage id resolves in the base version', async () => {
    const known = pendingBranch();
    const lost: Branch = {
      ...known,
      id: `01J${'L'.repeat(23)}`,
      account: { text: known.account.text, stageId: UNKNOWN_ID },
    };
    const api = fakeApi({ state: seededState(), listBranches: branchesOf([lost, known]) });

    const accounts = accountsOf(await callWith(api, {}));

    expect(accounts.map((account) => account.stageId)).toStrictEqual([
      UNKNOWN_ID,
      known.account.stageId,
    ]);
    expect(accounts.map((account) => account.stageName)).toStrictEqual([
      undefined,
      'Manage change',
    ]);
    expect(accounts[0]).not.toHaveProperty('stageName');
  });

  it('says plainly when an account is based on a version the server does not hold', async () => {
    const known = pendingBranch();
    const orphan: Branch = { ...known, baseVersionId: UNKNOWN_ID };
    const api = fakeApi({ state: seededState(), listBranches: branchesOf([orphan]) });

    const result = await callWith(api, {});

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(missingVersionMessage(known.id, UNKNOWN_ID));
    expect(textOf(result)).toBe(
      `The pending account ${known.id} is based on the version ${UNKNOWN_ID}, which journeymapper doesn't hold, so it can't be listed. Ask the person to check it in My step.`,
    );
  });

  it('answers an unknown input key and a bad journey id with every problem in plain words', async () => {
    const result = await listCall({ journeyId: 'frailty', status: 'pending' });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(textOf(result).split('\n')).toStrictEqual([
      "The input for list_pending_accounts isn't valid, so nothing was done. Fix it and call list_pending_accounts again.",
      'journeyId: must be a 26-character ULID',
      'input: Unrecognized key: "status"',
    ]);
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

      const result = await callWith(api, {});

      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(error.message);
    },
  );

  it('answers a state that cannot be read with the server error, not a partial list', async () => {
    const api = fakeApi({
      listBranches: branchesOf([pendingBranch()]),
      state: () =>
        Promise.resolve({
          ok: false,
          error: { status: 500, code: 'INTERNAL', message: 'The store failed.' },
        }),
    });

    const result = await callWith(api, {});

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('The store failed.');
  });

  it('says how to start journeymapper when the local server has stopped', async () => {
    const stopped = await startSeededServer();
    const { url } = stopped;
    await stopped.close();

    const result = await callWith(createLocalApi(url), {});

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      `Can't reach journeymapper at ${url}. Start it in the journeymapper folder with pnpm dev or pnpm start, then try again.`,
    );
  });
});

describe('tools/list', () => {
  it('shows list_pending_accounts as a read-only tool with a described, optional journeyId', async () => {
    const { tools } = await connected.client.listTools();
    const tool = tools.find((candidate) => candidate.name === 'list_pending_accounts');

    expect(tool?.title).toBe('List pending accounts');
    expect(tool?.annotations).toStrictEqual({ readOnlyHint: true, openWorldHint: false });
    expect(tool?.description).toMatch(/structure them into a branch/);
    expect(tool?.description).toMatch(/only reads: nothing changes/);
    expect(tool?.inputSchema).toMatchObject({
      type: 'object',
      additionalProperties: false,
      properties: { journeyId: { type: 'string', description: expect.any(String) as unknown } },
    });
    expect(tool?.inputSchema.required).toBeUndefined();
  });
});

describe('pendingAccountsSentence', () => {
  it.each([
    [0, 'No pending accounts.'],
    [1, '1 pending account.'],
    [2, '2 pending accounts.'],
  ])('says %i accounts in plain words', (count, sentence) => {
    expect(pendingAccountsSentence(count)).toBe(sentence);
  });
});
