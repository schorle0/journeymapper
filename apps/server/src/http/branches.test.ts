import { describeCommands, LOCAL_USER } from '@journeymapper/model';
import type { Branch, Command, Id } from '@journeymapper/model';
import { fixtureId, IDS } from '@journeymapper/model/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { BlueprintStore } from '../store/index.js';
import type { BranchListResponse, BranchResponse, RecordBranchResponse } from './branches.js';
import type { ErrorBody } from './respond.js';
import { startServer } from './server.js';
import type { RunningServer } from './server.js';
import {
  addAction,
  getJson,
  insertedBranch,
  postJson,
  rawRequest,
  WORLD,
  worldStore,
} from './testing.js';

// The branch routes against a real server on a free port (BRANCH-CONTRACT 4): saving an account,
// recording Claude's draft commands, adjusting, undoing, saving, sharing and discarding, reading
// with the visibility rule, every error status and code, and the rule that only the app writes
// anything but a recording.

const CLOCK = '2026-10-20T09:30:00.000Z';
const DEV_ORIGIN = 'http://localhost:5173';
const { arrive, goHome } = IDS.stages;
const { ward, patient } = IDS.lanes;
const { admissionCheck, bookTransport, leaveWard } = IDS.elements;

const ONLY_THE_AUTHOR = 'Only the author can change a branch.';
const SHARED_BRANCH = "A shared branch can't change.";

let store: BlueprintStore;
let server: RunningServer;
let origin: string;
/** The server's clock; tests move it to write at different times. */
let clock = CLOCK;

beforeEach(async () => {
  clock = CLOCK;
  store = worldStore({ release: true });
  server = await startServer({
    store,
    port: 0,
    now: () => clock,
    pollMs: 60_000,
    extraOrigins: [DEV_ORIGIN],
  });
  origin = `http://127.0.0.1:${server.port}`;
});

afterEach(async () => {
  await server.close();
  store.close();
});

function errorOf(body: unknown): ErrorBody['error'] {
  return (body as ErrorBody).error;
}

function defined<T>(value: T | undefined, what: string): T {
  if (value === undefined) {
    throw new Error(`Expected ${what}.`);
  }
  return value;
}

/** A POST with a JSON body, with the app's Origin unless told otherwise. */
function post(
  path: string,
  body: unknown,
  headers: Record<string, string> = { Origin: origin },
): Promise<{ status: number; body: unknown }> {
  return postJson(`${server.url}${path}`, body, headers);
}

/** A POST with no body, as undo, save, share and discard are sent. */
async function postNothing(
  path: string,
  headers: Record<string, string> = { Origin: origin },
): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`${server.url}${path}`, { method: 'POST', headers });
  return { status: response.status, body: await response.json() };
}

/** What the log, the state and the branches table hold, to check a request changed none of them. */
function everything(): unknown {
  return {
    log: store.readLog(),
    state: store.state(),
    branches: store.branchesSince(0),
    discards: store.discardedBranchesSince(0),
    rev: store.branchesRev(),
  };
}

/** Draft commands against version 1: a new action, linked to "Book transport", which only v1 has. */
function phoneHome(): unknown[] {
  return [
    {
      type: 'addElement',
      element: { id: '$phone', stageId: arrive, laneId: ward, type: 'action', title: 'Phone home' },
    },
    { type: 'linkElements', link: { from: '$phone', to: bookTransport, kind: 'flow' } },
  ];
}

function accountBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    journeyId: WORLD.discharge,
    authorRole: 'Ward nurse',
    text: 'We ring the family first, and only then book the ride.',
    stageId: arrive,
    ...overrides,
  };
}

function recordNewBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    client: 'claude-code',
    journeyId: WORLD.discharge,
    authorRole: 'Ward nurse',
    account: { text: 'We ring the family first.', stageId: arrive },
    commands: phoneHome(),
    ...overrides,
  };
}

/** Saves an account as the app does and returns the pending branch. */
async function saveAccount(overrides: Record<string, unknown> = {}): Promise<Branch> {
  const response = await post('/api/branches', accountBody(overrides));
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return (response.body as BranchResponse).branch;
}

/** Records a new branch as Claude does, with no Origin, and returns the whole response. */
async function recordNew(overrides: Record<string, unknown> = {}): Promise<RecordBranchResponse> {
  const response = await post('/api/branches/record', recordNewBody(overrides), {});
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return response.body as RecordBranchResponse;
}

/** A draft branch of the local user. */
async function draft(): Promise<Branch> {
  return (await recordNew()).branch;
}

describe('POST /api/branches saves an account', () => {
  it('201 with a pending branch on the official version, by the local user', async () => {
    const before = { log: store.readLog(), state: store.state() };
    clock = '2026-10-20T10:00:00.000Z';
    const response = await post('/api/branches', accountBody());
    expect(response.status).toBe(201);
    const { branch } = response.body as BranchResponse;
    expect(branch).toStrictEqual({
      id: branch.id,
      journeyId: WORLD.discharge,
      baseVersionId: WORLD.version,
      author: LOCAL_USER,
      authorRole: 'Ward nurse',
      showName: false,
      account: { text: 'We ring the family first, and only then book the ride.', stageId: arrive },
      commands: [],
      status: 'pending',
      createdAt: '2026-10-20T10:00:00.000Z',
    });
    expect(branch.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(store.getBranch(branch.id)).toStrictEqual(branch);
    // Only the branches table moved.
    expect({ log: store.readLog(), state: store.state() }).toStrictEqual(before);
    expect(store.branchesRev()).toBe(1);
  });

  it('leaves the stage out when the account names none', async () => {
    const response = await post('/api/branches', {
      journeyId: WORLD.discharge,
      authorRole: 'GP',
      text: 'Notes arrive late.',
    });
    expect(response.status).toBe(201);
    const { branch } = response.body as BranchResponse;
    expect(branch.account).toStrictEqual({ text: 'Notes arrive late.' });
  });

  it('gives each account a branch of its own', async () => {
    const first = await saveAccount();
    const second = await saveAccount({ authorRole: 'GP' });
    expect(first.id).not.toBe(second.id);
    expect(store.listBranches().map((branch) => branch.id)).toStrictEqual([second.id, first.id]);
  });

  it.each([
    ['an array', []],
    ['text', 'hello'],
    ['null', null],
    ['no journeyId', { authorRole: 'Nurse', text: 'x' }],
    ['a journeyId that is a number', accountBody({ journeyId: 7 })],
    ['no authorRole', { journeyId: WORLD.discharge, text: 'x' }],
    ['an authorRole that is null', accountBody({ authorRole: null })],
    ['no text', { journeyId: WORLD.discharge, authorRole: 'Nurse' }],
    ['text that is a list', accountBody({ text: ['a'] })],
    ['a stageId that is a number', accountBody({ stageId: 3 })],
    ['a stageId that is null', accountBody({ stageId: null })],
    ['a key the server does not use', accountBody({ showName: true })],
  ])('400 BAD_REQUEST for a body with %s', async (_what, body) => {
    const before = everything();
    const response = await post('/api/branches', body);
    expect(response.status).toBe(400);
    expect(errorOf(response.body).code).toBe('BAD_REQUEST');
    expect(errorOf(response.body).message).toContain('"journeyId"');
    expect(everything()).toStrictEqual(before);
  });

  it('400 for a body that is not JSON, and 415 for one not sent as JSON', async () => {
    const broken = await rawRequest(server.port, {
      method: 'POST',
      path: '/api/branches',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: '{"journeyId":',
    });
    expect(broken.status).toBe(400);
    const plain = await rawRequest(server.port, {
      method: 'POST',
      path: '/api/branches',
      headers: { 'Content-Type': 'text/plain', Origin: origin },
      body: '{}',
    });
    expect(plain.status).toBe(415);
    expect(store.branchesRev()).toBe(0);
  });

  it("422 with the store's code and message, and 409 where the contract says so", async () => {
    const cases: [string, Record<string, unknown>, number, string, string][] = [
      [
        'a journey that does not exist',
        accountBody({ journeyId: fixtureId(99), stageId: undefined }),
        422,
        'NOT_FOUND',
        `There is no journey with the id ${fixtureId(99)}. Check the id and try again.`,
      ],
      [
        'a journey with no official version',
        accountBody({ journeyId: WORLD.medication, stageId: undefined }),
        409,
        'NO_VERSION',
        '"Medication" has no official version yet. Release version 1 first.',
      ],
      [
        'a stage the version does not have',
        accountBody({ stageId: fixtureId(98) }),
        422,
        'NOT_FOUND',
        `There is no stage with the id ${fixtureId(98)} in version 1 of "Discharge". Choose a stage of the official version.`,
      ],
      [
        'a blank role',
        accountBody({ authorRole: '  ' }),
        422,
        'INVALID_COMMAND',
        'The role is blank. Say whose account this is by their role, for example "Community nurse".',
      ],
      [
        'a blank account',
        accountBody({ text: '\n ' }),
        422,
        'INVALID_COMMAND',
        'The account is blank. Write how the work really goes, then send it again.',
      ],
      [
        'an account that is too long',
        accountBody({ text: 'x'.repeat(20_001) }),
        422,
        'INVALID_COMMAND',
        'The account has 20,001 characters, and the most is 20,000. Shorten it, then send it again.',
      ],
    ];
    for (const [what, body, status, code, message] of cases) {
      const before = everything();
      const response = await post('/api/branches', body);
      expect(response.status, what).toBe(status);
      expect(errorOf(response.body), what).toStrictEqual({ code, message });
      expect(everything(), what).toStrictEqual(before);
    }
  });
});

describe('POST /api/branches/record: a new branch', () => {
  it('records a draft branch for the local user and answers branch, ids, lines and the review link', async () => {
    clock = '2026-10-20T10:00:00.000Z';
    const before = { log: store.readLog(), state: store.state() };
    const response = await recordNew();
    const { branch, ids, lines, reviewUrl } = response;

    expect(Object.keys(response).sort()).toStrictEqual(['branch', 'ids', 'lines', 'reviewUrl']);
    expect(branch).toMatchObject({
      journeyId: WORLD.discharge,
      baseVersionId: WORLD.version,
      // The account is the local user's; Claude only structures it.
      author: LOCAL_USER,
      authorRole: 'Ward nurse',
      showName: false,
      account: { text: 'We ring the family first.', stageId: arrive },
      status: 'draft',
      createdAt: '2026-10-20T10:00:00.000Z',
    });
    expect(Object.keys(ids)).toStrictEqual(['$phone']);
    const phone = defined(ids.$phone, 'an id for $phone');
    expect(branch.commands).toHaveLength(2);
    expect(branch.commands[0]).toMatchObject({
      type: 'addElement',
      element: {
        id: phone,
        title: 'Phone home',
        // Freshness says who wrote it: the assistant, at the server's time.
        freshness: {
          verifiedAt: '2026-10-20T10:00:00.000Z',
          verifiedBy: { kind: 'assistant', client: 'claude-code' },
        },
      },
    });
    expect(branch.commands[1]).toMatchObject({
      type: 'linkElements',
      link: { from: phone, to: bookTransport, kind: 'flow' },
    });
    expect(store.getBranch(branch.id)).toStrictEqual(branch);

    // The lines are the model's, against the official version, which still has "Book transport".
    const version = defined(store.getVersion(WORLD.version), 'version 1');
    expect(lines).toStrictEqual(
      describeCommands(version.snapshot, branch.commands, {
        metrics: {},
        journeys: { [WORLD.discharge]: 'Discharge', [WORLD.medication]: 'Medication' },
      }),
    );
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(typeof line).toBe('string');
      expect(line).not.toMatch(/[0-9A-HJKMNP-TV-Z]{26}/);
    }
    expect(lines).toStrictEqual([
      "Add 'Phone home' in Ward staff, Arrive",
      "Link 'Phone home' to 'Book transport'",
    ]);
    expect(reviewUrl).toBe(`${server.url}/my-step?branch=${branch.id}`);

    // Only the branches table moved.
    expect({ log: store.readLog(), state: store.state() }).toStrictEqual(before);
    expect(store.branchesRev()).toBe(1);
  });

  it('works without an Origin header, with the dev server’s, and with the app’s', async () => {
    for (const headers of [{}, { Origin: DEV_ORIGIN }, { Origin: origin }] as Record<
      string,
      string
    >[]) {
      const response = await post('/api/branches/record', recordNewBody(), headers);
      expect(response.status, JSON.stringify(headers)).toBe(200);
    }
    expect(store.listBranches()).toHaveLength(3);
  });

  it('403 from a page at another origin, and writes nothing', async () => {
    const before = everything();
    const response = await post('/api/branches/record', recordNewBody(), {
      Origin: 'http://evil.example',
    });
    expect(response.status).toBe(403);
    expect(errorOf(response.body).code).toBe('FORBIDDEN');
    expect(everything()).toStrictEqual(before);
  });

  it('puts the address the client used in the review link', async () => {
    const raw = await rawRequest(server.port, {
      method: 'POST',
      path: '/api/branches/record',
      headers: { 'Content-Type': 'application/json', Host: `LocalHost:${server.port}` },
      body: JSON.stringify(recordNewBody()),
    });
    expect(raw.status, raw.body).toBe(200);
    const { branch, reviewUrl } = JSON.parse(raw.body) as RecordBranchResponse;
    expect(reviewUrl).toBe(`http://localhost:${server.port}/my-step?branch=${branch.id}`);
  });

  it('records the client name it is given, up to 64 characters', async () => {
    const response = await recordNew({ client: 'c'.repeat(64) });
    expect(response.branch.commands[0]).toMatchObject({
      element: { freshness: { verifiedBy: { kind: 'assistant', client: 'c'.repeat(64) } } },
    });
  });

  it('leaves the stage out when the account names none', async () => {
    const { branch } = await recordNew({ account: { text: 'Only the text.' } });
    expect(branch.account).toStrictEqual({ text: 'Only the text.' });
  });

  it('records a branch whose commands are valid on version 1 but not on the draft', async () => {
    // "Book transport" was removed from the draft after the release; the branch is about v1.
    const { branch } = await recordNew({
      commands: [
        { type: 'updateElement', elementId: bookTransport, patch: { title: 'Book the ride' } },
      ],
    });
    expect(branch.commands).toStrictEqual([
      { type: 'updateElement', elementId: bookTransport, patch: { title: 'Book the ride' } },
    ]);
  });
});

describe('POST /api/branches/record: a branch that exists', () => {
  it('turns a pending branch into a draft, keeping its id, author and account', async () => {
    const pending = await saveAccount();
    clock = '2026-10-20T11:00:00.000Z';
    const response = await post(
      '/api/branches/record',
      { client: 'claude-desktop', branchId: pending.id, commands: phoneHome() },
      {},
    );
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const recorded = response.body as RecordBranchResponse;
    expect(recorded.branch).toMatchObject({
      id: pending.id,
      author: pending.author,
      authorRole: pending.authorRole,
      account: pending.account,
      createdAt: pending.createdAt,
      status: 'draft',
    });
    expect(recorded.branch.commands).toHaveLength(2);
    expect(recorded.branch.commands[0]).toMatchObject({
      element: {
        freshness: {
          verifiedAt: '2026-10-20T11:00:00.000Z',
          verifiedBy: { kind: 'assistant', client: 'claude-desktop' },
        },
      },
    });
    expect(recorded.reviewUrl).toBe(`${server.url}/my-step?branch=${pending.id}`);
    expect(recorded.lines).toHaveLength(2);
    expect(store.getBranch(pending.id)).toStrictEqual(recorded.branch);
  });

  it('records a draft again, replacing its commands', async () => {
    const { branch } = await recordNew();
    const response = await post(
      '/api/branches/record',
      {
        client: 'claude-code',
        branchId: branch.id,
        commands: [{ type: 'removeElement', elementId: bookTransport }],
      },
      {},
    );
    expect(response.status).toBe(200);
    const again = (response.body as RecordBranchResponse).branch;
    expect(again.id).toBe(branch.id);
    expect(again.commands).toStrictEqual([{ type: 'removeElement', elementId: bookTransport }]);
    expect(again.status).toBe('draft');
  });

  it('409 WRONG_STATUS for a branch that is private or shared, and 422 NOT_FOUND for none', async () => {
    const mine = await draft();
    expect((await postNothing(`/api/branches/${mine.id}/save`)).status).toBe(200);
    const body = { client: 'claude-code', branchId: mine.id, commands: phoneHome() };
    const privateOne = await post('/api/branches/record', body, {});
    expect(privateOne.status).toBe(409);
    expect(errorOf(privateOne.body)).toStrictEqual({
      code: 'WRONG_STATUS',
      message: 'Only a pending or draft branch can be recorded, and this one is private.',
    });

    const sharedOne = insertedBranch(store, {
      id: fixtureId(310),
      role: 'GP',
      status: 'shared',
    });
    const before = everything();
    const shared = await post('/api/branches/record', { ...body, branchId: sharedOne.id }, {});
    expect(shared.status).toBe(409);
    expect(errorOf(shared.body).code).toBe('WRONG_STATUS');

    const missing = await post('/api/branches/record', { ...body, branchId: fixtureId(99) }, {});
    expect(missing.status).toBe(422);
    expect(errorOf(missing.body)).toStrictEqual({
      code: 'NOT_FOUND',
      message: `There is no branch with the id ${fixtureId(99)}. Check the id and try again.`,
    });
    expect(everything()).toStrictEqual(before);
    expect(store.getBranch(mine.id)?.status).toBe('private');
  });
});

describe('POST /api/branches/record: commands that do not resolve', () => {
  it('422 INVALID_BRANCH with every issue, and records nothing', async () => {
    const pending = await saveAccount();
    const before = everything();
    const response = await post(
      '/api/branches/record',
      {
        client: 'claude-code',
        branchId: pending.id,
        commands: [
          { type: 'removeElement', elementId: fixtureId(97) },
          {
            type: 'addElement',
            element: { id: '$x', stageId: fixtureId(96), laneId: ward, type: 'action', title: 'X' },
          },
        ],
      },
      {},
    );
    expect(response.status).toBe(422);
    const error = errorOf(response.body);
    expect(error.code).toBe('INVALID_BRANCH');
    expect(error.message).toBe(
      'The branch has 2 problems, so nothing was recorded. Fix them and send it again.',
    );
    expect(error.issues).toHaveLength(2);
    expect(error.issues?.map((issue) => issue.index)).toStrictEqual([0, 1]);
    for (const issue of error.issues ?? []) {
      expect(issue.message).toMatch(/^Command [12] /);
      expect(issue.code).toBe('NOT_FOUND');
    }
    expect(error.index).toBeUndefined();
    expect(everything()).toStrictEqual(before);
    expect(store.getBranch(pending.id)?.status).toBe('pending');
  });

  it('says "1 problem" for one, for a new branch too', async () => {
    const before = everything();
    const response = await post(
      '/api/branches/record',
      recordNewBody({ commands: [{ type: 'removeElement', elementId: fixtureId(97) }] }),
      {},
    );
    expect(response.status).toBe(422);
    expect(errorOf(response.body).message).toBe(
      'The branch has 1 problem, so nothing was recorded. Fix it and send it again.',
    );
    expect(errorOf(response.body).issues).toHaveLength(1);
    expect(everything()).toStrictEqual(before);
  });

  it('422 INVALID_BRANCH for commands that are empty, or not draft commands at all', async () => {
    for (const commands of [[], [{ type: 'nope' }], [42], [{ type: 'createService' }]]) {
      const response = await post('/api/branches/record', recordNewBody({ commands }), {});
      expect(response.status, JSON.stringify(commands)).toBe(422);
      expect(errorOf(response.body).code).toBe('INVALID_BRANCH');
      expect(errorOf(response.body).issues?.length).toBeGreaterThan(0);
    }
    expect(store.branchesRev()).toBe(0);
  });

  it('422 for the other store rejections, and 409 NO_VERSION for a journey with no version', async () => {
    const cases: [string, Record<string, unknown>, number, string][] = [
      [
        'an unknown journey',
        { journeyId: fixtureId(99), account: { text: 'x' } },
        422,
        'NOT_FOUND',
      ],
      [
        'a journey with no official version',
        { journeyId: WORLD.medication, account: { text: 'x' } },
        409,
        'NO_VERSION',
      ],
      ['an unknown stage', { account: { text: 'x', stageId: fixtureId(95) } }, 422, 'NOT_FOUND'],
      ['a blank role', { authorRole: ' ' }, 422, 'INVALID_COMMAND'],
      ['a blank account', { account: { text: ' ' } }, 422, 'INVALID_COMMAND'],
    ];
    for (const [what, overrides, status, code] of cases) {
      const response = await post('/api/branches/record', recordNewBody(overrides), {});
      expect(response.status, what).toBe(status);
      expect(errorOf(response.body).code, what).toBe(code);
    }
    expect(store.branchesRev()).toBe(0);
  });
});

describe('POST /api/branches/record: the body', () => {
  const existing = { client: 'claude-code', branchId: fixtureId(1), commands: [] };

  it.each([
    ['an array', []],
    ['text', 'hello'],
    ['no client', { branchId: fixtureId(1), commands: [] }],
    ['a client that is empty', { ...existing, client: '' }],
    ['a client of 65 characters', { ...existing, client: 'c'.repeat(65) }],
    ['a client that is a number', { ...existing, client: 7 }],
    ['neither a branchId nor a journeyId', { client: 'claude-code', commands: [] }],
    ['both a branchId and a journeyId', { ...existing, journeyId: WORLD.discharge }],
    ['a branchId with an authorRole', { ...existing, authorRole: 'GP' }],
    ['a branchId with an account', { ...existing, account: { text: 'x' } }],
    ['a branchId that is a number', { ...existing, branchId: 5 }],
    ['no commands', { client: 'claude-code', branchId: fixtureId(1) }],
    ['commands that are not a list', { ...existing, commands: 'removeElement' }],
    ['commands that are an object', { ...existing, commands: {} }],
    ['a key the server does not use', { ...existing, target: 'x' }],
    ['a journeyId without an authorRole', { ...recordNewBody(), authorRole: undefined }],
    ['a journeyId without an account', { ...recordNewBody(), account: undefined }],
    ['an account that is text', recordNewBody({ account: 'We ring first.' })],
    ['an account that is a list', recordNewBody({ account: [] })],
    ['an account without text', recordNewBody({ account: { stageId: arrive } })],
    [
      'an account with a key the server does not use',
      recordNewBody({ account: { text: 'x', y: 1 } }),
    ],
    ['an account whose stageId is a number', recordNewBody({ account: { text: 'x', stageId: 1 } })],
    ['a journeyId that is a number', recordNewBody({ journeyId: 1 })],
    ['an authorRole that is a number', recordNewBody({ authorRole: 1 })],
  ])('400 BAD_REQUEST for a body with %s', async (_what, body) => {
    const before = everything();
    const response = await post('/api/branches/record', body, {});
    expect(response.status).toBe(400);
    expect(errorOf(response.body).code).toBe('BAD_REQUEST');
    expect(errorOf(response.body).message).toContain('"client"');
    expect(everything()).toStrictEqual(before);
  });

  it('400 for a body that is not JSON, and 415 for one not sent as JSON', async () => {
    const broken = await rawRequest(server.port, {
      method: 'POST',
      path: '/api/branches/record',
      headers: { 'Content-Type': 'application/json' },
      body: '[',
    });
    expect(broken.status).toBe(400);
    const plain = await rawRequest(server.port, {
      method: 'POST',
      path: '/api/branches/record',
      headers: { 'Content-Type': 'text/plain' },
      body: '{}',
    });
    expect(plain.status).toBe(415);
  });

  it('413 for a body over 1 MiB', async () => {
    const response = await post(
      '/api/branches/record',
      recordNewBody({ account: { text: 'x'.repeat(1024 * 1024) } }),
      {},
    );
    expect(response.status).toBe(413);
    expect(store.branchesRev()).toBe(0);
  });
});

describe('POST /api/branches/:id/commands adjusts by hand', () => {
  it('appends the commands to a draft branch, as one change', async () => {
    const mine = await draft();
    const extra: Command[] = [
      { type: 'removeElement', elementId: leaveWard },
      addAction(fixtureId(401), 'Say goodbye', goHome, patient, 0),
    ];
    const response = await post(`/api/branches/${mine.id}/commands`, { commands: extra });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const { branch } = response.body as BranchResponse;
    expect(Object.keys(response.body as object)).toStrictEqual(['branch']);
    expect(branch.commands).toStrictEqual([...mine.commands, ...extra]);
    expect(branch.status).toBe('draft');
    expect(store.getBranch(mine.id)).toStrictEqual(branch);
  });

  it('turns a pending branch into a draft, and keeps a private branch private', async () => {
    const pending = await saveAccount();
    const one: Command[] = [{ type: 'removeElement', elementId: leaveWard }];
    const first = await post(`/api/branches/${pending.id}/commands`, { commands: one });
    expect((first.body as BranchResponse).branch.status).toBe('draft');

    const privateOne = await draft();
    await postNothing(`/api/branches/${privateOne.id}/save`);
    const second = await post(`/api/branches/${privateOne.id}/commands`, { commands: one });
    expect(second.status).toBe(200);
    expect((second.body as BranchResponse).branch.status).toBe('private');
  });

  it("422 with the model's code, message and index when a command does not apply, and nothing is added", async () => {
    const mine = await draft();
    const before = everything();
    const response = await post(`/api/branches/${mine.id}/commands`, {
      commands: [
        { type: 'removeElement', elementId: leaveWard },
        { type: 'removeElement', elementId: fixtureId(97) },
      ],
    });
    expect(response.status).toBe(422);
    const error = errorOf(response.body);
    expect(error.code).toBe('NOT_FOUND');
    expect(error.index).toBe(1);
    expect(error.message.length).toBeGreaterThan(0);
    expect(everything()).toStrictEqual(before);
  });

  it('422 with the model’s code for commands that are not branch commands, and for none', async () => {
    const mine = await draft();
    const before = everything();
    const cases: [unknown[], string][] = [
      [[], 'INVALID_COMMAND'],
      [[{ type: 'nope' }], 'INVALID_COMMAND'],
      [[{ type: 'removeElement' }], 'INVALID_COMMAND'],
      [[7], 'INVALID_COMMAND'],
      // A workspace command is not a journey command, so a branch can't hold it.
      [
        [{ type: 'createService', service: { id: fixtureId(5), name: 'X', audience: 'Y' } }],
        'WRONG_SCOPE',
      ],
    ];
    for (const [commands, code] of cases) {
      const response = await post(`/api/branches/${mine.id}/commands`, { commands });
      expect(response.status, JSON.stringify(commands)).toBe(422);
      expect(errorOf(response.body).code, JSON.stringify(commands)).toBe(code);
    }
    expect(everything()).toStrictEqual(before);
  });

  it('409 WRONG_STATUS for a shared branch, and for someone else’s shared branch', async () => {
    const mine = await draft();
    await postNothing(`/api/branches/${mine.id}/share`);
    const someone = insertedBranch(store, { id: fixtureId(311), role: 'GP', status: 'shared' });
    for (const [id, message] of [
      [mine.id, SHARED_BRANCH],
      [someone.id, ONLY_THE_AUTHOR],
    ] as const) {
      const before = everything();
      const response = await post(`/api/branches/${id}/commands`, {
        commands: [{ type: 'removeElement', elementId: leaveWard }],
      });
      expect(response.status).toBe(409);
      expect(errorOf(response.body)).toStrictEqual({ code: 'WRONG_STATUS', message });
      expect(everything()).toStrictEqual(before);
    }
  });

  it.each([
    ['an array', []],
    ['no commands', {}],
    ['commands that are not a list', { commands: 'x' }],
    ['a key the server does not use', { commands: [], note: 'x' }],
  ])('400 BAD_REQUEST for a body with %s', async (_what, body) => {
    const mine = await draft();
    const before = everything();
    const response = await post(`/api/branches/${mine.id}/commands`, body);
    expect(response.status).toBe(400);
    expect(errorOf(response.body).code).toBe('BAD_REQUEST');
    expect(errorOf(response.body).message).toContain('"commands"');
    expect(everything()).toStrictEqual(before);
  });
});

describe('POST /api/branches/:id/undo', () => {
  it('removes the last command, with no body or {}', async () => {
    const mine = await draft();
    const first = await postNothing(`/api/branches/${mine.id}/undo`);
    expect(first.status).toBe(200);
    expect((first.body as BranchResponse).branch.commands).toStrictEqual(mine.commands.slice(0, 1));
    const second = await post(`/api/branches/${mine.id}/undo`, {});
    expect(second.status).toBe(200);
    expect((second.body as BranchResponse).branch.commands).toStrictEqual([]);
    expect((second.body as BranchResponse).branch.status).toBe('draft');
    expect(store.getBranch(mine.id)).toStrictEqual((second.body as BranchResponse).branch);
  });

  it('422 NOT_FOUND when there is nothing to undo', async () => {
    const pending = await saveAccount();
    const before = everything();
    const response = await postNothing(`/api/branches/${pending.id}/undo`);
    expect(response.status).toBe(422);
    expect(errorOf(response.body)).toStrictEqual({
      code: 'NOT_FOUND',
      message: 'There is nothing to undo in this branch.',
    });
    expect(everything()).toStrictEqual(before);
  });

  it('409 for a shared branch, 400 for a body that is not empty', async () => {
    const mine = await draft();
    const body = await post(`/api/branches/${mine.id}/undo`, { commands: [] });
    expect(body.status).toBe(400);
    expect(errorOf(body.body).code).toBe('BAD_REQUEST');
    expect(errorOf(body.body).message).toBe(
      'Undoing a branch change takes no request body, or an empty one: {}.',
    );
    await postNothing(`/api/branches/${mine.id}/share`);
    const shared = await postNothing(`/api/branches/${mine.id}/undo`);
    expect(shared.status).toBe(409);
    expect(errorOf(shared.body)).toStrictEqual({ code: 'WRONG_STATUS', message: SHARED_BRANCH });
  });
});

describe('POST /api/branches/:id/save and /share', () => {
  it('saves a draft privately, then shares it', async () => {
    const mine = await draft();
    const saved = await postNothing(`/api/branches/${mine.id}/save`);
    expect(saved.status).toBe(200);
    expect(saved.body).toStrictEqual({ branch: { ...mine, status: 'private' } });
    const shared = await post(`/api/branches/${mine.id}/share`, {});
    expect(shared.status).toBe(200);
    expect(shared.body).toStrictEqual({ branch: { ...mine, status: 'shared' } });
    expect(store.getBranch(mine.id)?.status).toBe('shared');
  });

  it('shares a draft in one step', async () => {
    const mine = await draft();
    const shared = await postNothing(`/api/branches/${mine.id}/share`);
    expect(shared.status).toBe(200);
    expect((shared.body as BranchResponse).branch.status).toBe('shared');
  });

  it('409 WRONG_STATUS from the wrong status, with the store’s words', async () => {
    const pending = await saveAccount();
    const mine = await draft();
    await postNothing(`/api/branches/${mine.id}/save`);
    const sharedOne = await draft();
    await postNothing(`/api/branches/${sharedOne.id}/share`);

    const cases: [string, Id, 'save' | 'share', string][] = [
      [
        'saving a pending branch',
        pending.id,
        'save',
        'This branch is still an account waiting for Claude to structure it, so there is nothing to save yet.',
      ],
      [
        'sharing a pending branch',
        pending.id,
        'share',
        'This branch is still an account waiting for Claude to structure it, so there is nothing to share yet.',
      ],
      ['saving a private branch', mine.id, 'save', 'This branch is already saved privately.'],
      ['saving a shared branch', sharedOne.id, 'save', SHARED_BRANCH],
      ['sharing a shared branch', sharedOne.id, 'share', 'This branch is already shared.'],
    ];
    for (const [what, id, action, message] of cases) {
      const before = everything();
      const response = await postNothing(`/api/branches/${id}/${action}`);
      expect(response.status, what).toBe(409);
      expect(errorOf(response.body), what).toStrictEqual({ code: 'WRONG_STATUS', message });
      expect(everything(), what).toStrictEqual(before);
    }
  });

  it('409 for someone else’s shared branch', async () => {
    const someone = insertedBranch(store, { id: fixtureId(312), role: 'GP', status: 'shared' });
    const response = await postNothing(`/api/branches/${someone.id}/share`);
    expect(response.status).toBe(409);
    expect(errorOf(response.body).message).toBe(ONLY_THE_AUTHOR);
  });

  it('400 for a body that is not empty', async () => {
    const mine = await draft();
    const save = await post(`/api/branches/${mine.id}/save`, { status: 'private' });
    expect(save.status).toBe(400);
    expect(errorOf(save.body).message).toBe(
      'Saving a branch privately takes no request body, or an empty one: {}.',
    );
    const share = await post(`/api/branches/${mine.id}/share`, []);
    expect(share.status).toBe(400);
    expect(errorOf(share.body).message).toBe(
      'Sharing a branch takes no request body, or an empty one: {}.',
    );
    expect(store.getBranch(mine.id)?.status).toBe('draft');
  });
});

describe('POST /api/branches/:id/discard', () => {
  it('discards a pending, draft or private branch: 200 {}, and it is gone', async () => {
    const pending = await saveAccount();
    const mine = await draft();
    const privateOne = await draft();
    await postNothing(`/api/branches/${privateOne.id}/save`);
    for (const branch of [pending, mine, privateOne]) {
      const response = await postNothing(`/api/branches/${branch.id}/discard`);
      expect(response.status).toBe(200);
      expect(response.body).toStrictEqual({});
      const gone = await getJson(`${server.url}/api/branches/${branch.id}`);
      expect(gone.status).toBe(404);
      expect(store.getBranch(branch.id)).toBeUndefined();
    }
    expect(store.listBranches()).toStrictEqual([]);
    expect(store.discardedBranchesSince(0).map((discard) => discard.id)).toHaveLength(3);
    const list = await getJson(`${server.url}/api/branches`);
    expect((list.body as BranchListResponse).branches).toStrictEqual([]);
  });

  it('accepts {} as the body', async () => {
    const mine = await draft();
    const response = await post(`/api/branches/${mine.id}/discard`, {});
    expect(response.status).toBe(200);
  });

  it('409 for a shared branch, and a second discard is 422 NOT_FOUND', async () => {
    const mine = await draft();
    await postNothing(`/api/branches/${mine.id}/share`);
    const before = everything();
    const shared = await postNothing(`/api/branches/${mine.id}/discard`);
    expect(shared.status).toBe(409);
    expect(errorOf(shared.body)).toStrictEqual({
      code: 'WRONG_STATUS',
      message: "A shared branch can't be discarded.",
    });
    expect(everything()).toStrictEqual(before);

    const other = await draft();
    await postNothing(`/api/branches/${other.id}/discard`);
    const again = await postNothing(`/api/branches/${other.id}/discard`);
    expect(again.status).toBe(422);
    expect(errorOf(again.body).code).toBe('NOT_FOUND');
  });

  it('400 for a body that is not empty', async () => {
    const mine = await draft();
    const response = await post(`/api/branches/${mine.id}/discard`, { id: mine.id });
    expect(response.status).toBe(400);
    expect(errorOf(response.body).message).toBe(
      'Discarding a branch takes no request body, or an empty one: {}.',
    );
    expect(store.getBranch(mine.id)).toBeDefined();
  });
});

describe('unknown ids', () => {
  const missing = fixtureId(99);
  const message = `There is no branch with the id ${missing}. Check the id and try again.`;

  it('422 NOT_FOUND on every write that names a branch', async () => {
    const before = everything();
    const writes: [string, unknown][] = [
      [
        `/api/branches/${missing}/commands`,
        { commands: [{ type: 'removeElement', elementId: leaveWard }] },
      ],
      [`/api/branches/${missing}/undo`, undefined],
      [`/api/branches/${missing}/save`, undefined],
      [`/api/branches/${missing}/share`, undefined],
      [`/api/branches/${missing}/discard`, undefined],
    ];
    for (const [path, body] of writes) {
      const response = body === undefined ? await postNothing(path) : await post(path, body);
      expect(response.status, path).toBe(422);
      expect(errorOf(response.body), path).toStrictEqual({ code: 'NOT_FOUND', message });
    }
    expect(everything()).toStrictEqual(before);
  });

  it('404 NOT_FOUND on GET, for ids of every shape', async () => {
    for (const id of [missing, 'nope', '__proto__', 'constructor']) {
      const response = await getJson(`${server.url}/api/branches/${id}`);
      expect(response.status, id).toBe(404);
      expect(errorOf(response.body), id).toStrictEqual({
        code: 'NOT_FOUND',
        message: `There is no branch with the id ${id}. Check the id and try again.`,
      });
    }
  });

  it('404 NO_ROUTE for a path with no id', async () => {
    const response = await getJson(`${server.url}/api/branches/`);
    expect(response.status).toBe(404);
    expect(errorOf(response.body).code).toBe('NO_ROUTE');
    const deeper = await post(`/api/branches/${missing}/publish`, {});
    expect(deeper.status).toBe(404);
    expect(errorOf(deeper.body).code).toBe('NO_ROUTE');
  });
});

describe('the app-only routes', () => {
  /** Each app route, as a call that would succeed on a draft branch with the app's Origin. */
  const routes: [
    string,
    (id: Id, headers: Record<string, string>) => Promise<{ status: number; body: unknown }>,
  ][] = [
    ['POST /api/branches', (_id, headers) => post('/api/branches', accountBody(), headers)],
    [
      'POST /api/branches/:id/commands',
      (id, headers) =>
        post(
          `/api/branches/${id}/commands`,
          { commands: [{ type: 'removeElement', elementId: leaveWard }] },
          headers,
        ),
    ],
    [
      'POST /api/branches/:id/undo',
      (id, headers) => postNothing(`/api/branches/${id}/undo`, headers),
    ],
    [
      'POST /api/branches/:id/save',
      (id, headers) => postNothing(`/api/branches/${id}/save`, headers),
    ],
    [
      'POST /api/branches/:id/share',
      (id, headers) => postNothing(`/api/branches/${id}/share`, headers),
    ],
    [
      'POST /api/branches/:id/discard',
      (id, headers) => postNothing(`/api/branches/${id}/discard`, headers),
    ],
  ];

  it.each(routes)('%s: 403 without an Origin header, and writes nothing', async (_name, call) => {
    const mine = await draft();
    const before = everything();
    const response = await call(mine.id, {});
    expect(response.status).toBe(403);
    expect(errorOf(response.body)).toStrictEqual({
      code: 'FORBIDDEN',
      message: `Branches are saved, changed and shared in the app. Open http://127.0.0.1:${server.port}/my-step.`,
    });
    expect(everything()).toStrictEqual(before);
  });

  it.each(routes)('%s: 403 from another origin, and writes nothing', async (_name, call) => {
    const mine = await draft();
    const before = everything();
    for (const wrong of ['http://evil.example', 'http://127.0.0.1:1']) {
      const response = await call(mine.id, { Origin: wrong });
      expect(response.status, wrong).toBe(403);
      expect(errorOf(response.body).code, wrong).toBe('FORBIDDEN');
    }
    expect(everything()).toStrictEqual(before);
  });

  it.each(routes)(
    '%s: works with the app’s origin and with the dev server’s',
    async (_name, call) => {
      for (const allowed of [origin, DEV_ORIGIN]) {
        const mine = await draft();
        const response = await call(mine.id, { Origin: allowed });
        expect(response.status, allowed).toBeLessThan(300);
      }
    },
  );

  it('is checked before the body is read and before the branch is looked up', async () => {
    const response = await post('/api/branches/not-a-branch/commands', 'not even an object', {});
    expect(response.status).toBe(403);
    const unknown = await postNothing(`/api/branches/${fixtureId(99)}/share`, {});
    expect(unknown.status).toBe(403);
  });
});

describe('who sees which branches', () => {
  /** Someone else's branches in every status, and the local user's own. */
  function populate(): Record<string, Branch> {
    const out: Record<string, Branch> = {};
    const statuses = [
      'pending',
      'draft',
      'private',
      'shared',
      'proposed',
      'merged',
      'declined',
    ] as const;
    statuses.forEach((status, index) => {
      out[`other-${status}`] = insertedBranch(store, {
        id: fixtureId(500 + index),
        role: `Other ${status}`,
        status,
        createdAt: `2026-10-19T0${index}:00:00.000Z`,
      });
      out[`mine-${status}`] = insertedBranch(store, {
        id: fixtureId(520 + index),
        author: LOCAL_USER,
        role: `Mine ${status}`,
        status,
        createdAt: `2026-10-19T1${index}:00:00.000Z`,
      });
    });
    return out;
  }

  async function list(query = ''): Promise<BranchListResponse> {
    const response = await getJson(`${server.url}/api/branches${query}`);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return response.body as BranchListResponse;
  }

  it('lists the local user’s own branches in every status and others’ only once shared, newest first', async () => {
    const branches = populate();
    const body = await list();
    const roles = body.branches.map((branch) => branch.authorRole);
    expect(roles).toStrictEqual([
      'Mine declined', // 2026-10-19T16
      'Mine merged',
      'Mine proposed',
      'Mine shared',
      'Mine private',
      'Mine draft',
      'Mine pending', // 2026-10-19T10
      'Other declined', // 2026-10-19T06
      'Other merged',
      'Other proposed',
      'Other shared', // 2026-10-19T03
    ]);
    expect(body.rev).toBe(store.branchesRev());
    expect(body.rev).toBe(14);
    for (const hidden of ['other-pending', 'other-draft', 'other-private']) {
      expect(body.branches.map((branch) => branch.id)).not.toContain(branches[hidden]?.id);
    }
  });

  it('never shows another person’s private, draft or pending branch by id, or any trace of it in a list', async () => {
    const branches = populate();
    for (const status of ['pending', 'draft', 'private']) {
      const hidden = defined(branches[`other-${status}`], `the other ${status} branch`);
      const response = await getJson(`${server.url}/api/branches/${hidden.id}`);
      expect(response.status, status).toBe(404);
      expect(errorOf(response.body), status).toStrictEqual({
        code: 'NOT_FOUND',
        message: `There is no branch with the id ${hidden.id}. Check the id and try again.`,
      });
      const filtered = await list(`?status=${status}`);
      expect(
        filtered.branches.map((branch) => branch.authorRole),
        status,
      ).toStrictEqual([`Mine ${status}`]);
      expect(JSON.stringify(await list(`?journeyId=${WORLD.discharge}`))).not.toContain(hidden.id);
    }
  });

  it('shows others’ shared, proposed, merged and declined branches by id, and the local user’s own', async () => {
    const branches = populate();
    for (const status of ['shared', 'proposed', 'merged', 'declined']) {
      const other = defined(branches[`other-${status}`], 'a branch');
      const response = await getJson(`${server.url}/api/branches/${other.id}`);
      expect(response.status, status).toBe(200);
      expect(response.body, status).toStrictEqual({ branch: other });
    }
    for (const status of ['pending', 'draft', 'private', 'shared']) {
      const mine = defined(branches[`mine-${status}`], 'a branch');
      const response = await getJson(`${server.url}/api/branches/${mine.id}`);
      expect(response.status, status).toBe(200);
      expect(response.body, status).toStrictEqual({ branch: mine });
    }
  });

  it('filters by status and by journey', async () => {
    populate();
    const shared = await list('?status=shared');
    expect(shared.branches.map((branch) => branch.authorRole)).toStrictEqual([
      'Mine shared',
      'Other shared',
    ]);
    const other = await list(`?journeyId=${WORLD.medication}`);
    expect(other.branches).toStrictEqual([]);
    expect(other.rev).toBe(14);
    const both = await list(`?journeyId=${WORLD.discharge}&status=declined`);
    expect(both.branches).toHaveLength(2);
    const empty = await list('?status=&journeyId=');
    expect(empty.branches).toHaveLength(11);
  });

  it('400 for a status it does not know', async () => {
    const response = await getJson(`${server.url}/api/branches?status=secret`);
    expect(response.status).toBe(400);
    expect(errorOf(response.body).code).toBe('BAD_REQUEST');
    expect(errorOf(response.body).message).toContain(
      'pending, draft, private, shared, proposed, merged or declined',
    );
  });

  it('answers a write on a hidden branch as it answers one that does not exist, and writes nothing', async () => {
    const branches = populate();
    const hidden = defined(branches['other-draft'], 'the other draft branch');
    const before = everything();
    const missing = fixtureId(99);
    const writes: [string, unknown][] = [
      ['commands', { commands: [{ type: 'removeElement', elementId: leaveWard }] }],
      ['undo', undefined],
      ['save', undefined],
      ['share', undefined],
      ['discard', undefined],
    ];
    for (const [action, body] of writes) {
      const call = (id: Id) =>
        body === undefined
          ? postNothing(`/api/branches/${id}/${action}`)
          : post(`/api/branches/${id}/${action}`, body);
      const hiddenAnswer = await call(hidden.id);
      const missingAnswer = await call(missing);
      expect(hiddenAnswer.status, action).toBe(422);
      expect(errorOf(hiddenAnswer.body).code, action).toBe('NOT_FOUND');
      expect(JSON.stringify(hiddenAnswer.body).replace(hidden.id, missing), action).toBe(
        JSON.stringify(missingAnswer.body),
      );
    }
    expect(everything()).toStrictEqual(before);
  });

  it('does not record onto a branch that is hidden', async () => {
    const branches = populate();
    const hidden = defined(branches['other-pending'], 'the other pending branch');
    const before = everything();
    const response = await post(
      '/api/branches/record',
      { client: 'claude-code', branchId: hidden.id, commands: phoneHome() },
      {},
    );
    expect(response.status).toBe(422);
    expect(errorOf(response.body).code).toBe('NOT_FOUND');
    expect(everything()).toStrictEqual(before);
  });

  it('shows the local user a branch Claude recorded, and the branch others share once shared', async () => {
    const mine = await draft();
    expect((await list()).branches.map((branch) => branch.id)).toStrictEqual([mine.id]);
    const someone = insertedBranch(store, { id: fixtureId(330), role: 'GP', status: 'shared' });
    expect((await list()).branches.map((branch) => branch.id).sort()).toStrictEqual(
      [mine.id, someone.id].sort(),
    );
  });
});

describe('the route table', () => {
  it('405 for a method a route does not take, with Allow', async () => {
    const cases: [string, string, string][] = [
      ['PUT', '/api/branches', 'GET, HEAD, POST'],
      ['DELETE', `/api/branches/${fixtureId(1)}`, 'GET, HEAD'],
      ['GET', '/api/branches/record', 'POST'],
      ['GET', `/api/branches/${fixtureId(1)}/commands`, 'POST'],
      ['GET', `/api/branches/${fixtureId(1)}/share`, 'POST'],
      ['POST', `/api/journeys/${WORLD.discharge}/gaps`, 'GET, HEAD'],
    ];
    for (const [method, path, allow] of cases) {
      const response = await fetch(`${server.url}${path}`, {
        method,
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: method === 'GET' ? undefined : '{}',
      });
      expect(response.status, `${method} ${path}`).toBe(405);
      expect(response.headers.get('allow'), `${method} ${path}`).toBe(allow);
    }
  });

  it('answers HEAD on the list and on a branch', async () => {
    const mine = await draft();
    for (const path of ['/api/branches', `/api/branches/${mine.id}`]) {
      const response = await fetch(`${server.url}${path}`, { method: 'HEAD' });
      expect(response.status, path).toBe(200);
    }
  });

  it('keeps the other branch writes out of the draft and the log', async () => {
    const before = { log: store.readLog(), state: store.state() };
    const mine = await draft();
    await post(`/api/branches/${mine.id}/commands`, {
      commands: [{ type: 'removeElement', elementId: admissionCheck }],
    });
    await postNothing(`/api/branches/${mine.id}/undo`);
    await postNothing(`/api/branches/${mine.id}/save`);
    await postNothing(`/api/branches/${mine.id}/share`);
    const another = await saveAccount();
    await postNothing(`/api/branches/${another.id}/discard`);
    await post(
      '/api/branches/record',
      recordNewBody({ commands: [{ type: 'removeElement', elementId: leaveWard }] }),
      {},
    );
    expect({ log: store.readLog(), state: store.state() }).toStrictEqual(before);
  });
});
