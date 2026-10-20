import { LOCAL_USER, newId } from '@journeymapper/model';
import type { Branch, Decision, Id, Proposal } from '@journeymapper/model';
import { fixtureId, IDS } from '@journeymapper/model/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { BlueprintStore } from '../store/index.js';
import type {
  DecideProposalResponse,
  DecisionResponse,
  EditProposalResponse,
  FileProposalResponse,
  ProposalResponse,
} from './proposals.js';
import type { ErrorBody } from './respond.js';
import { startServer } from './server.js';
import type { RunningServer } from './server.js';
import {
  callTheFamily,
  everythingIn,
  getJson,
  insertedBranch,
  postJson,
  rawRequest,
  storedProposal,
  WORLD,
  worldStore,
} from './testing.js';

// The proposal and decision routes against a real server on a free port (DECISION-CONTRACT 4.1
// and 4.2): Claude files a proposal without an Origin, a person files their own in the app, and
// editing and deciding are the app's. Every status and code with the store's words, the rule that
// a hidden branch answers like a missing one, and what each write leaves alone.

const CLOCK = '2026-10-20T09:30:00.000Z';
const DEV_ORIGIN = 'http://localhost:5173';
const { ward } = IDS.lanes;
const { admissionCheck, bookTransport } = IDS.elements;

const DECISIONS_ARE_THE_APPS = (port: number): string =>
  `Decisions are made in the app. Open http://127.0.0.1:${port}/ and use the Decisions panel.`;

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

/** Claude's body for `POST /api/proposals`: no Origin goes with it. */
function claudeBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    client: 'claude-code',
    journeyId: WORLD.discharge,
    title: 'Call the family first',
    rationale: 'Three people say the family is rung before the ride is booked.',
    commands: callTheFamily(),
    ...overrides,
  };
}

/** The app's body for `POST /api/proposals`: a person's proposal to release the draft. */
function appBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    journeyId: WORLD.discharge,
    title: 'Release the draft',
    rationale: 'The draft has what the ward does now.',
    ...overrides,
  };
}

/** Files as Claude does, with no Origin, and returns the whole response. */
async function fileAsClaude(
  overrides: Record<string, unknown> = {},
): Promise<FileProposalResponse> {
  const response = await post('/api/proposals', claudeBody(overrides), {});
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return response.body as FileProposalResponse;
}

/** A shared branch of someone else, on version 1. */
function sharedBranch(n: number, role = 'GP'): Branch {
  return insertedBranch(store, {
    id: fixtureId(500 + n),
    role,
    status: 'shared',
    createdAt: `2026-10-19T0${n}:00:00.000Z`,
    commands: [{ type: 'removeElement', elementId: admissionCheck }],
  });
}

/** The proposal as it is in the store. */
function stored(id: Id): Proposal {
  return defined(store.getProposal(id), 'the proposal in the store');
}

describe('POST /api/proposals from Claude', () => {
  it('201 with an open assistant proposal on the official version, and its lines and review link', async () => {
    clock = '2026-10-20T10:00:00.000Z';
    const before = everythingIn(store);
    const response = await fileAsClaude({ title: '  Call the family first  ' });
    const { proposal, ids, lines, reviewUrl } = response;

    expect(Object.keys(response).sort()).toStrictEqual(['ids', 'lines', 'proposal', 'reviewUrl']);
    expect(proposal).toMatchObject({
      journeyId: WORLD.discharge,
      baseVersionId: WORLD.version,
      title: 'Call the family first',
      source: { kind: 'assistant' },
      rationale: 'Three people say the family is rung before the ride is booked.',
      evidenceIds: [],
      status: 'open',
      createdAt: '2026-10-20T10:00:00.000Z',
    });
    expect(proposal.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(Object.keys(ids)).toStrictEqual(['$call']);
    const call = defined(ids.$call, 'an id for $call');
    expect(proposal.commands).toHaveLength(1);
    expect(proposal.commands[0]).toMatchObject({
      type: 'addElement',
      element: {
        id: call,
        title: 'Call the family',
        // Freshness says who wrote it: the assistant, at the server's time.
        freshness: {
          verifiedAt: '2026-10-20T10:00:00.000Z',
          verifiedBy: { kind: 'assistant', client: 'claude-code' },
        },
      },
    });
    expect(lines).toStrictEqual(["Add 'Call the family' in Ward staff, Arrive"]);
    expect(reviewUrl).toBe(`${server.url}/?proposal=${proposal.id}`);
    expect(store.getProposal(proposal.id)).toStrictEqual(proposal);

    // Only the proposals table moved: the log, the state and the branches are as they were.
    const after = everythingIn(store);
    expect({ ...after, flow: undefined }).toStrictEqual({ ...before, flow: undefined });
    expect(after.flow).toStrictEqual({ ...before.flow, rev: 1, proposals: [proposal] });
  });

  it('files a proposal from branches, and sets those branches to proposed and no others', async () => {
    const first = sharedBranch(1, 'GP');
    const second = sharedBranch(2, 'Community nurse');
    const left = sharedBranch(3, 'Carer');
    const before = everythingIn(store);
    const { proposal } = await fileAsClaude({
      source: { kind: 'branches', branchIds: [first.id, second.id] },
    });

    expect(proposal.source).toStrictEqual({ kind: 'branches', branchIds: [first.id, second.id] });
    expect(store.getBranch(first.id)).toStrictEqual({ ...first, status: 'proposed' });
    expect(store.getBranch(second.id)).toStrictEqual({ ...second, status: 'proposed' });
    expect(store.getBranch(left.id)).toStrictEqual(left);
    // The branches moved, the log and the state did not.
    const after = everythingIn(store);
    expect(after.log).toStrictEqual(before.log);
    expect(after.state).toStrictEqual(before.state);
    expect(after.branchesRev).toBe(before.branchesRev + 2);
  });

  it('keeps the evidence it cites, and an empty list when it cites none', async () => {
    const written = store.execute(
      WORLD.discharge,
      [
        {
          type: 'addEvidence',
          evidence: {
            id: fixtureId(950),
            attachedTo: admissionCheck,
            strength: 'anecdote',
            summary: 'Two nurses said so.',
            source: 'Ward huddle',
            addedBy: { kind: 'assistant', client: 'claude-code' },
            addedAt: CLOCK,
          },
        },
      ],
      { kind: 'assistant', client: 'claude-code' },
      CLOCK,
    );
    expect(written.ok).toBe(true);
    const cited = await fileAsClaude({ evidenceIds: [fixtureId(950)] });
    expect(cited.proposal.evidenceIds).toStrictEqual([fixtureId(950)]);
    const bare = await fileAsClaude({ evidenceIds: undefined });
    expect(bare.proposal.evidenceIds).toStrictEqual([]);
  });

  it('works without an Origin header, with the dev server’s, and with the app’s', async () => {
    for (const headers of [{}, { Origin: DEV_ORIGIN }, { Origin: origin }] as Record<
      string,
      string
    >[]) {
      const response = await post('/api/proposals', claudeBody(), headers);
      expect(response.status, JSON.stringify(headers)).toBe(201);
    }
    expect(store.listProposals()).toHaveLength(3);
  });

  it('403 from a page at another origin, and writes nothing', async () => {
    const before = everythingIn(store);
    const response = await post('/api/proposals', claudeBody(), { Origin: 'http://evil.example' });
    expect(response.status).toBe(403);
    expect(errorOf(response.body).code).toBe('FORBIDDEN');
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it('puts the address the client used in the review link', async () => {
    const raw = await rawRequest(server.port, {
      method: 'POST',
      path: '/api/proposals',
      headers: { 'Content-Type': 'application/json', Host: `LocalHost:${server.port}` },
      body: JSON.stringify(claudeBody()),
    });
    expect(raw.status, raw.body).toBe(201);
    const { proposal, reviewUrl } = JSON.parse(raw.body) as FileProposalResponse;
    expect(reviewUrl).toBe(`http://localhost:${server.port}/?proposal=${proposal.id}`);
  });

  it('records the client name it is given, up to 64 characters', async () => {
    const { proposal } = await fileAsClaude({ client: 'c'.repeat(64) });
    expect(proposal.commands[0]).toMatchObject({
      element: { freshness: { verifiedBy: { kind: 'assistant', client: 'c'.repeat(64) } } },
    });
  });

  it.each([
    ['an array', []],
    ['text', 'hello'],
    ['null', null],
  ])(
    '400 BAD_REQUEST for a body that is %s, with or without an Origin, naming both shapes',
    async (_what, body) => {
      const before = everythingIn(store);
      for (const headers of [{}, { Origin: origin }] as Record<string, string>[]) {
        const response = await post('/api/proposals', body, headers);
        expect(response.status).toBe(400);
        expect(errorOf(response.body).code).toBe('BAD_REQUEST');
        expect(errorOf(response.body).message).toContain('"client"');
        expect(errorOf(response.body).message).toContain('to propose releasing the draft');
      }
      expect(everythingIn(store)).toStrictEqual(before);
    },
  );

  it.each([
    ['a client that is blank', claudeBody({ client: '' })],
    ['a client that is 65 characters', claudeBody({ client: 'c'.repeat(65) })],
    ['a client that is a number', claudeBody({ client: 7 })],
    ['no journeyId', claudeBody({ journeyId: undefined })],
    ['a journeyId that is a number', claudeBody({ journeyId: 7 })],
    ['no title', claudeBody({ title: undefined })],
    ['a title that is a list', claudeBody({ title: ['a'] })],
    ['no rationale', claudeBody({ rationale: undefined })],
    ['a rationale that is null', claudeBody({ rationale: null })],
    ['no commands', claudeBody({ commands: undefined })],
    ['commands that are not a list', claudeBody({ commands: callTheFamily()[0] })],
    ['evidenceIds that are not a list', claudeBody({ evidenceIds: 'e1' })],
    ['evidenceIds that are null', claudeBody({ evidenceIds: null })],
    ['a source that is text', claudeBody({ source: 'assistant' })],
    ['a source with no kind', claudeBody({ source: {} })],
    ['a source of a kind it does not know', claudeBody({ source: { kind: 'robot' } })],
    ['a branches source with no branchIds', claudeBody({ source: { kind: 'branches' } })],
    [
      'a branches source with branchIds that are not a list',
      claudeBody({ source: { kind: 'branches', branchIds: fixtureId(1) } }),
    ],
    [
      'an assistant source with branchIds',
      claudeBody({ source: { kind: 'assistant', branchIds: [] } }),
    ],
    [
      'a branches source with a key the server does not use',
      claudeBody({ source: { kind: 'branches', branchIds: [], userId: WORLD.other } }),
    ],
    ['a key the server does not use', claudeBody({ status: 'decided' })],
  ])('400 BAD_REQUEST for a body with %s', async (_what, body) => {
    const before = everythingIn(store);
    const response = await post('/api/proposals', body, {});
    expect(response.status).toBe(400);
    expect(errorOf(response.body).code).toBe('BAD_REQUEST');
    expect(errorOf(response.body).message).toContain('"commands"');
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it('400 for a person as the source: a person files their own in the app', async () => {
    const before = everythingIn(store);
    for (const source of [
      { kind: 'person' },
      { kind: 'person', userId: LOCAL_USER.userId },
      { kind: 'person', userId: WORLD.other },
    ]) {
      const response = await post('/api/proposals', claudeBody({ source, commands: [] }), {});
      expect(response.status).toBe(400);
      expect(errorOf(response.body)).toStrictEqual({
        code: 'BAD_REQUEST',
        message: expect.stringContaining("can't have a person as its source") as string,
      });
    }
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it('400 for a body that is not JSON, and 415 for one not sent as JSON', async () => {
    const broken = await rawRequest(server.port, {
      method: 'POST',
      path: '/api/proposals',
      headers: { 'Content-Type': 'application/json' },
      body: '{"client":',
    });
    expect(broken.status).toBe(400);
    const plain = await rawRequest(server.port, {
      method: 'POST',
      path: '/api/proposals',
      headers: { 'Content-Type': 'text/plain' },
      body: '{}',
    });
    expect(plain.status).toBe(415);
    expect(store.flowRev()).toBe(0);
  });

  it("422 with the store's code and message, and 409 where the contract says so", async () => {
    const own = insertedBranch(store, {
      id: fixtureId(540),
      author: LOCAL_USER,
      role: 'Ward nurse',
      status: 'private',
    });
    const proposed = insertedBranch(store, { id: fixtureId(541), role: 'GP', status: 'proposed' });
    const merged = insertedBranch(store, { id: fixtureId(542), role: 'Carers', status: 'merged' });
    const declined = insertedBranch(store, {
      id: fixtureId(543),
      role: 'Porter',
      status: 'declined',
    });
    const cases: [string, Record<string, unknown>, number, string, string][] = [
      [
        'a journey that does not exist',
        claudeBody({ journeyId: fixtureId(99) }),
        422,
        'NOT_FOUND',
        `There is no journey with the id ${fixtureId(99)}. Check the id and try again.`,
      ],
      [
        'a journey with no official version',
        claudeBody({ journeyId: WORLD.medication }),
        409,
        'NO_VERSION',
        '"Medication" has no official version yet. Release version 1 first.',
      ],
      [
        'a blank title',
        claudeBody({ title: '  ' }),
        422,
        'INVALID_PROPOSAL',
        'The title is blank. Give the proposal a short title that says what it changes.',
      ],
      [
        'a title that is too long',
        claudeBody({ title: 'x'.repeat(121) }),
        422,
        'INVALID_PROPOSAL',
        'The title has 121 characters, and the most is 120. Shorten it, then send it again.',
      ],
      [
        'a blank rationale',
        claudeBody({ rationale: '\n' }),
        422,
        'INVALID_PROPOSAL',
        'The rationale is blank. Say why the journey should change, and what that rests on.',
      ],
      [
        'evidence that is not in the journey',
        claudeBody({ evidenceIds: [fixtureId(951)] }),
        422,
        'NOT_FOUND',
        `There is no evidence with the id ${fixtureId(951)} in "Discharge". Add it with add_evidence first, or leave it out.`,
      ],
      [
        'a branch that does not exist',
        claudeBody({ source: { kind: 'branches', branchIds: [fixtureId(99)] } }),
        422,
        'NOT_FOUND',
        `There is no branch with the id ${fixtureId(99)}. Check the id and try again.`,
      ],
      [
        'a branches source with no branches',
        claudeBody({ source: { kind: 'branches', branchIds: [] } }),
        422,
        'INVALID_PROPOSAL',
        "A proposal from branches names at least one shared branch. Send their ids, or file it as the assistant's.",
      ],
      [
        'the local user’s own private branch',
        claudeBody({ source: { kind: 'branches', branchIds: [own.id] } }),
        409,
        'WRONG_STATUS',
        "The Ward nurse's branch is private.",
      ],
      [
        'a branch already in a proposal',
        claudeBody({ source: { kind: 'branches', branchIds: [proposed.id] } }),
        409,
        'WRONG_STATUS',
        "The GP's branch is already in a proposal.",
      ],
      [
        'a branch already merged',
        claudeBody({ source: { kind: 'branches', branchIds: [merged.id] } }),
        409,
        'WRONG_STATUS',
        "The Carers' branch was already merged.",
      ],
      [
        'a branch that was declined',
        claudeBody({ source: { kind: 'branches', branchIds: [declined.id] } }),
        409,
        'WRONG_STATUS',
        "The Porter's branch was declined.",
      ],
    ];
    for (const [what, body, status, code, message] of cases) {
      const before = everythingIn(store);
      const response = await post('/api/proposals', body, {});
      expect(response.status, what).toBe(status);
      expect(errorOf(response.body), what).toStrictEqual({ code, message });
      expect(everythingIn(store), what).toStrictEqual(before);
    }
  });

  it('409 for a branch on an older version than the official one', async () => {
    const old = sharedBranch(1, 'GP');
    // Merging a proposal makes version 2 official; the branch stays on version 1.
    const merged = store.decideProposal(
      storedProposal(store).id,
      { outcome: 'merge', rationale: 'Yes.', loop: 'single' },
      LOCAL_USER,
      CLOCK,
      newId,
    );
    expect(merged.ok, JSON.stringify(merged)).toBe(true);
    const before = everythingIn(store);
    const response = await post(
      '/api/proposals',
      claudeBody({ source: { kind: 'branches', branchIds: [old.id] } }),
      {},
    );
    expect(response.status).toBe(409);
    expect(errorOf(response.body)).toStrictEqual({
      code: 'WRONG_STATUS',
      message: "The GP's branch is on version 1, but the official version is 2.",
    });
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it('422 INVALID_PROPOSAL with every issue when the draft commands do not resolve', async () => {
    const before = everythingIn(store);
    const response = await post(
      '/api/proposals',
      claudeBody({
        commands: [
          {
            type: 'addElement',
            element: { id: '$a', stageId: fixtureId(97), laneId: ward, type: 'action', title: 'A' },
          },
          {
            type: 'addElement',
            element: { id: '$b', stageId: fixtureId(98), laneId: ward, type: 'action', title: 'B' },
          },
        ],
      }),
      {},
    );
    expect(response.status).toBe(422);
    const error = errorOf(response.body);
    expect(error.code).toBe('INVALID_PROPOSAL');
    expect(error.message).toBe(
      'The proposal has 2 problems, so nothing was filed. Fix them and send it again.',
    );
    expect(error.issues).toHaveLength(2);
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it('422 INVALID_PROPOSAL for no commands at all', async () => {
    const response = await post('/api/proposals', claudeBody({ commands: [] }), {});
    expect(response.status).toBe(422);
    expect(errorOf(response.body).code).toBe('INVALID_PROPOSAL');
    expect(store.flowRev()).toBe(0);
  });
});

describe('POST /api/proposals from Claude: which branches it may name', () => {
  const missing = fixtureId(99);

  it('answers a hidden branch as it answers one that does not exist, and writes nothing', async () => {
    const hiddenOnes = [
      insertedBranch(store, { id: fixtureId(510), role: 'Pending', status: 'pending' }),
      insertedBranch(store, { id: fixtureId(511), role: 'Draft', status: 'draft' }),
      insertedBranch(store, { id: fixtureId(512), role: 'Private', status: 'private' }),
    ];
    const visible = sharedBranch(4);
    const before = everythingIn(store);
    for (const hidden of hiddenOnes) {
      for (const branchIds of [[hidden.id], [visible.id, hidden.id]]) {
        const hiddenAnswer = await post(
          '/api/proposals',
          claudeBody({ source: { kind: 'branches', branchIds } }),
          {},
        );
        const missingAnswer = await post(
          '/api/proposals',
          claudeBody({
            source: {
              kind: 'branches',
              branchIds: branchIds.map((id) => (id === hidden.id ? missing : id)),
            },
          }),
          {},
        );
        expect(hiddenAnswer.status, hidden.authorRole).toBe(422);
        expect(errorOf(hiddenAnswer.body).code, hidden.authorRole).toBe('NOT_FOUND');
        expect(JSON.stringify(hiddenAnswer.body).replace(hidden.id, missing)).toBe(
          JSON.stringify(missingAnswer.body),
        );
      }
    }
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it('lets the local user name their own shared branch, and others’ shared ones', async () => {
    const mine = insertedBranch(store, {
      id: fixtureId(520),
      author: LOCAL_USER,
      role: 'Ward nurse',
      status: 'shared',
    });
    const theirs = sharedBranch(5);
    const { proposal } = await fileAsClaude({
      source: { kind: 'branches', branchIds: [mine.id, theirs.id] },
    });
    expect(proposal.source).toStrictEqual({ kind: 'branches', branchIds: [mine.id, theirs.id] });
  });
});

describe('POST /api/proposals from the app', () => {
  it('201 with a person’s proposal to release the draft, as the local user', async () => {
    clock = '2026-10-20T10:00:00.000Z';
    const before = everythingIn(store);
    const response = await post('/api/proposals', appBody({ title: ' Release the draft ' }));
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    const filed = response.body as FileProposalResponse;
    expect(filed.proposal).toStrictEqual({
      id: filed.proposal.id,
      journeyId: WORLD.discharge,
      baseVersionId: WORLD.version,
      title: 'Release the draft',
      source: { kind: 'person', userId: LOCAL_USER.userId },
      commands: [],
      rationale: 'The draft has what the ward does now.',
      evidenceIds: [],
      impact: filed.proposal.impact,
      status: 'open',
      createdAt: '2026-10-20T10:00:00.000Z',
    });
    expect(filed.ids).toStrictEqual({});
    expect(filed.lines).toStrictEqual([]);
    expect(filed.reviewUrl).toBe(`${server.url}/?proposal=${filed.proposal.id}`);
    expect(store.getProposal(filed.proposal.id)).toStrictEqual(filed.proposal);

    const after = everythingIn(store);
    expect(after.log).toStrictEqual(before.log);
    expect(after.state).toStrictEqual(before.state);
    expect(after.flow.rev).toBe(1);
  });

  it('works with the dev server’s Origin too', async () => {
    const response = await post('/api/proposals', appBody(), { Origin: DEV_ORIGIN });
    expect(response.status).toBe(201);
  });

  it('403 without an Origin header, with the words of the Decisions panel, and writes nothing', async () => {
    const before = everythingIn(store);
    const response = await post('/api/proposals', appBody(), {});
    expect(response.status).toBe(403);
    expect(errorOf(response.body)).toStrictEqual({
      code: 'FORBIDDEN',
      message: DECISIONS_ARE_THE_APPS(server.port),
    });
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it('403 from another origin, and writes nothing', async () => {
    const before = everythingIn(store);
    for (const wrong of ['http://evil.example', 'http://127.0.0.1:1']) {
      const response = await post('/api/proposals', appBody(), { Origin: wrong });
      expect(response.status, wrong).toBe(403);
      expect(errorOf(response.body).code, wrong).toBe('FORBIDDEN');
    }
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it('is checked before the body’s keys are: a body without a client is the app’s', async () => {
    const response = await post('/api/proposals', { journeyId: 7 }, {});
    expect(response.status).toBe(403);
    const withOrigin = await post('/api/proposals', { journeyId: 7 });
    expect(withOrigin.status).toBe(400);
  });

  it.each([
    ['no journeyId', appBody({ journeyId: undefined })],
    ['a journeyId that is a number', appBody({ journeyId: 7 })],
    ['no title', appBody({ title: undefined })],
    ['a title that is null', appBody({ title: null })],
    ['no rationale', appBody({ rationale: undefined })],
    ['commands', appBody({ commands: [] })],
    ['a source', appBody({ source: { kind: 'person' } })],
    ['evidenceIds', appBody({ evidenceIds: [] })],
    ['an empty body', {}],
  ])('400 BAD_REQUEST for a body with %s', async (_what, body) => {
    const before = everythingIn(store);
    const response = await post('/api/proposals', body);
    expect(response.status).toBe(400);
    expect(errorOf(response.body).code).toBe('BAD_REQUEST');
    expect(errorOf(response.body).message).toContain('to propose releasing the draft');
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it("422 and 409 with the store's words", async () => {
    const cases: [string, Record<string, unknown>, number, string, string][] = [
      [
        'a journey that does not exist',
        appBody({ journeyId: fixtureId(99) }),
        422,
        'NOT_FOUND',
        `There is no journey with the id ${fixtureId(99)}. Check the id and try again.`,
      ],
      [
        'a journey with no official version',
        appBody({ journeyId: WORLD.medication }),
        409,
        'NO_VERSION',
        '"Medication" has no official version yet. Release version 1 first.',
      ],
      [
        'a blank title',
        appBody({ title: ' ' }),
        422,
        'INVALID_PROPOSAL',
        'The title is blank. Give the proposal a short title that says what it changes.',
      ],
      [
        'a rationale that is too long',
        appBody({ rationale: 'x'.repeat(20_001) }),
        422,
        'INVALID_PROPOSAL',
        'The rationale has 20,001 characters, and the most is 20,000. Shorten it, then send it again.',
      ],
    ];
    for (const [what, body, status, code, message] of cases) {
      const before = everythingIn(store);
      const response = await post('/api/proposals', body);
      expect(response.status, what).toBe(status);
      expect(errorOf(response.body), what).toStrictEqual({ code, message });
      expect(everythingIn(store), what).toStrictEqual(before);
    }
  });

  it('409 NOTHING_TO_RELEASE when the draft is the same as the official version', async () => {
    // Undo the one change made after the release: the draft is then version 1.
    const undone = store.undo(WORLD.discharge, { kind: 'assistant', client: 'test-setup' }, CLOCK);
    expect(undone.ok, JSON.stringify(undone)).toBe(true);
    const before = everythingIn(store);
    const response = await post('/api/proposals', appBody());
    expect(response.status).toBe(409);
    expect(errorOf(response.body)).toStrictEqual({
      code: 'NOTHING_TO_RELEASE',
      message: 'The draft is the same as version 1, so there is nothing to propose.',
    });
    expect(everythingIn(store)).toStrictEqual(before);
  });
});

describe('GET /api/proposals/:id', () => {
  it('200 with the proposal, to any client', async () => {
    const proposal = storedProposal(store);
    const response = await getJson(`${server.url}/api/proposals/${proposal.id}`);
    expect(response.status).toBe(200);
    expect(response.body).toStrictEqual({ proposal } satisfies ProposalResponse);
    const head = await fetch(`${server.url}/api/proposals/${proposal.id}`, { method: 'HEAD' });
    expect(head.status).toBe(200);
  });

  it('404 NOT_FOUND for ids of every shape', async () => {
    for (const id of [fixtureId(99), 'nope', '__proto__', 'constructor']) {
      const response = await getJson(`${server.url}/api/proposals/${id}`);
      expect(response.status, id).toBe(404);
      expect(errorOf(response.body), id).toStrictEqual({
        code: 'NOT_FOUND',
        message: `There is no proposal with the id ${id}. Check the id and try again.`,
      });
    }
  });
});

describe('POST /api/proposals/:id/edit', () => {
  /** A proposal of three lines: a stage, an element in it (which needs it), and an unrelated one. */
  function threeLines(): Proposal {
    return storedProposal(store, {
      commands: [
        { type: 'addStage', stage: { id: '$late', name: 'Follow up' } },
        {
          type: 'addElement',
          element: { id: '$check', stageId: '$late', laneId: ward, type: 'action', title: 'Ring' },
        },
        ...callTheFamily(),
      ],
    });
  }

  it('changes the title and the rationale, and works the impact out again', async () => {
    const proposal = storedProposal(store);
    clock = '2026-10-20T11:00:00.000Z';
    const before = everythingIn(store);
    const response = await post(`/api/proposals/${proposal.id}/edit`, {
      title: '  Ring the family first ',
      rationale: 'The ward nurses agree.',
    });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const { proposal: edited, removed } = response.body as EditProposalResponse;
    expect(Object.keys(response.body as object).sort()).toStrictEqual(['proposal', 'removed']);
    expect(removed).toStrictEqual([]);
    expect(edited).toStrictEqual({
      ...proposal,
      title: 'Ring the family first',
      rationale: 'The ward nurses agree.',
    });
    expect(stored(proposal.id)).toStrictEqual(edited);
    const after = everythingIn(store);
    expect(after.log).toStrictEqual(before.log);
    expect(after.state).toStrictEqual(before.state);
    expect(after.flow.rev).toBe(before.flow.rev + 1);
  });

  it('removes a line with every line that needs it, and says which went', async () => {
    const proposal = threeLines();
    expect(proposal.commands).toHaveLength(3);
    const response = await post(`/api/proposals/${proposal.id}/edit`, { removeLines: [0] });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const body = response.body as EditProposalResponse;
    expect(body.removed).toStrictEqual([0, 1]);
    expect(body.proposal.commands).toStrictEqual([proposal.commands[2]]);
    expect(stored(proposal.id).commands).toHaveLength(1);
  });

  it('changes all three at once', async () => {
    const proposal = threeLines();
    const response = await post(`/api/proposals/${proposal.id}/edit`, {
      title: 'Only the call',
      rationale: 'Drop the new stage.',
      removeLines: [1, 0],
    });
    expect(response.status).toBe(200);
    const body = response.body as EditProposalResponse;
    expect(body.removed).toStrictEqual([0, 1]);
    expect(body.proposal.title).toBe('Only the call');
    expect(body.proposal.commands).toHaveLength(1);
  });

  it('keeps the branches proposed, and a person’s other proposals as they are', async () => {
    const branch = sharedBranch(1);
    const proposal = storedProposal(store, {
      source: { kind: 'branches', branchIds: [branch.id] },
    });
    const other = storedProposal(store, { title: 'Another' });
    const response = await post(`/api/proposals/${proposal.id}/edit`, { title: 'Changed' });
    expect(response.status).toBe(200);
    expect(store.getBranch(branch.id)?.status).toBe('proposed');
    expect(stored(other.id)).toStrictEqual(other);
  });

  it.each([
    ['an array', []],
    ['text', 'hello'],
    ['null', null],
    ['a title that is a number', { title: 7 }],
    ['a rationale that is null', { rationale: null }],
    ['removeLines that is not a list', { removeLines: 0 }],
    ['a key the server does not use', { title: 'x', loop: 'single' }],
  ])('400 BAD_REQUEST for a body that is %s', async (_what, body) => {
    const proposal = storedProposal(store);
    const before = everythingIn(store);
    const response = await post(`/api/proposals/${proposal.id}/edit`, body);
    expect(response.status).toBe(400);
    expect(errorOf(response.body).code).toBe('BAD_REQUEST');
    expect(errorOf(response.body).message).toContain('"removeLines"');
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it("422 and 409 with the store's words, and nothing written", async () => {
    const proposal = threeLines();
    const decided = storedProposal(store, { title: 'Decided' });
    const declined = store.decideProposal(
      decided.id,
      { outcome: 'decline', rationale: 'No.', loop: 'single' },
      LOCAL_USER,
      CLOCK,
      newId,
    );
    expect(declined.ok).toBe(true);
    const cases: [string, string, Record<string, unknown>, number, string, string][] = [
      [
        'a proposal that does not exist',
        fixtureId(99),
        { title: 'x' },
        422,
        'NOT_FOUND',
        `There is no proposal with the id ${fixtureId(99)}. Check the id and try again.`,
      ],
      [
        'a proposal that was decided',
        decided.id,
        { title: 'x' },
        409,
        'NOT_OPEN',
        'This proposal was already decided.',
      ],
      [
        'nothing to change',
        proposal.id,
        {},
        422,
        'INVALID_COMMAND',
        'There is nothing to change. Send a new title, a new rationale or the lines to remove.',
      ],
      [
        'a blank title',
        proposal.id,
        { title: ' ' },
        422,
        'INVALID_PROPOSAL',
        'The title is blank. Give the proposal a short title that says what it changes.',
      ],
      [
        'a blank rationale',
        proposal.id,
        { rationale: '' },
        422,
        'INVALID_PROPOSAL',
        'The rationale is blank. Say why the journey should change, and what that rests on.',
      ],
      [
        'no lines to remove',
        proposal.id,
        { removeLines: [] },
        422,
        'INVALID_COMMAND',
        'Choose at least one line to remove, or leave removeLines out to keep every line.',
      ],
      [
        'a line that is not there',
        proposal.id,
        { removeLines: [0, 3] },
        422,
        'INVALID_COMMAND',
        "removeLines[1] is 3, but this proposal's lines are 0 to 2. Send each line's 0-based position.",
      ],
      [
        'a line twice',
        proposal.id,
        { removeLines: [1, 1] },
        422,
        'INVALID_COMMAND',
        'removeLines[1] repeats the line 1. List each line once.',
      ],
    ];
    for (const [what, id, body, status, code, message] of cases) {
      const before = everythingIn(store);
      const response = await post(`/api/proposals/${id}/edit`, body);
      expect(response.status, what).toBe(status);
      expect(errorOf(response.body), what).toStrictEqual({ code, message });
      expect(everythingIn(store), what).toStrictEqual(before);
    }
  });
});

describe('POST /api/proposals/:id/decide', () => {
  const merge = { outcome: 'merge', rationale: 'Three people agree.', loop: 'double' } as const;

  it('merges: releases the next version with the decision, and answers with the log entries it wrote', async () => {
    const branch = sharedBranch(1);
    const proposal = storedProposal(store, {
      source: { kind: 'branches', branchIds: [branch.id] },
    });
    clock = '2026-10-20T12:00:00.000Z';
    const entries = store.readLog().length;
    const response = await post(`/api/proposals/${proposal.id}/decide`, {
      ...merge,
      note: ' Ring first ',
    });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const body = response.body as DecideProposalResponse;

    expect(body.decision).toMatchObject({
      proposalId: proposal.id,
      outcome: 'merge',
      rationale: 'Three people agree.',
      decidedBy: [LOCAL_USER.userId],
      loop: 'double',
      decidedAt: '2026-10-20T12:00:00.000Z',
      versionId: body.version?.id,
    });
    expect(body.proposal).toStrictEqual({ ...proposal, status: 'decided' });
    expect(body.version).toMatchObject({
      journeyId: WORLD.discharge,
      number: 2,
      note: 'Ring first',
      releasedAt: '2026-10-20T12:00:00.000Z',
      decisionId: body.decision.id,
    });
    expect(body.investigation).toBeUndefined();

    // Two entries, in seq order: the proposal's commands on the draft, then the release.
    expect(body.writes.map((write) => [write.seq, write.journeyId, write.kind])).toStrictEqual([
      [entries + 1, WORLD.discharge, 'do'],
      [entries + 2, null, 'do'],
    ]);
    expect(body.writes[0]?.undo).toStrictEqual({ canUndo: true, canRedo: false });
    expect(body.writes[1]?.undo).toBeNull();
    for (const write of body.writes) {
      expect(write.events.length).toBeGreaterThan(0);
    }
    const log = store.readLog(entries + 1);
    expect(log.map((entry) => entry.source)).toStrictEqual([
      { kind: 'decision', decisionId: body.decision.id },
      { kind: 'decision', decisionId: body.decision.id },
    ]);
    expect(log.map((entry) => entry.actor)).toStrictEqual([LOCAL_USER, LOCAL_USER]);

    // What it did: version 2 is official, the draft has the new step, the branch is merged.
    expect(store.getVersion(defined(body.version, 'a version').id)).toStrictEqual(body.version);
    expect(store.getDecision(body.decision.id)).toStrictEqual(body.decision);
    expect(stored(proposal.id).status).toBe('decided');
    expect(store.getBranch(branch.id)?.status).toBe('merged');
    const draft = defined(store.getJourney(WORLD.discharge), 'the journey').draft;
    expect(Object.values(draft.elements).map((element) => element.title)).toContain(
      'Call the family',
    );
  });

  it('merges with the proposal’s title as the note when none is given', async () => {
    const proposal = storedProposal(store);
    const response = await post(`/api/proposals/${proposal.id}/decide`, merge);
    expect(response.status).toBe(200);
    expect((response.body as DecideProposalResponse).version?.note).toBe('Call the family first');
  });

  it('declines: records the decision, closes the proposal, declines its branches and writes no log', async () => {
    const branch = sharedBranch(1);
    const proposal = storedProposal(store, {
      source: { kind: 'branches', branchIds: [branch.id] },
    });
    const before = everythingIn(store);
    const response = await post(`/api/proposals/${proposal.id}/decide`, {
      outcome: 'decline',
      rationale: 'Not now.',
      loop: 'single',
    });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const body = response.body as DecideProposalResponse;
    expect(Object.keys(body).sort()).toStrictEqual(['decision', 'proposal', 'writes']);
    expect(body.decision).toMatchObject({
      outcome: 'decline',
      loop: 'single',
      rationale: 'Not now.',
    });
    expect(body.decision.versionId).toBeUndefined();
    expect(body.proposal.status).toBe('decided');
    expect(body.writes).toStrictEqual([]);
    expect(store.getBranch(branch.id)?.status).toBe('declined');
    const after = everythingIn(store);
    expect(after.log).toStrictEqual(before.log);
    expect(after.state).toStrictEqual(before.state);
  });

  it('investigates: opens an investigation, and the proposal stays open with its branches proposed', async () => {
    const branch = sharedBranch(1);
    const proposal = storedProposal(store, {
      source: { kind: 'branches', branchIds: [branch.id] },
    });
    clock = '2026-10-20T13:00:00.000Z';
    const before = everythingIn(store);
    const response = await post(`/api/proposals/${proposal.id}/decide`, {
      outcome: 'investigate',
      rationale: 'We need to see the ward first.',
      loop: 'double',
      investigation: {
        hypothesis: ' The ride is booked too early. ',
        ownerRole: 'Ward manager',
        dueAt: '2026-11-03T12:00:00.000Z',
        elementId: admissionCheck,
      },
    });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const body = response.body as DecideProposalResponse;
    expect(body.proposal).toStrictEqual(proposal);
    expect(body.investigation).toStrictEqual({
      id: body.investigation?.id,
      journeyId: WORLD.discharge,
      elementId: admissionCheck,
      hypothesis: 'The ride is booked too early.',
      ownerRole: 'Ward manager',
      status: 'open',
      dueAt: '2026-11-03T12:00:00.000Z',
      openedAt: '2026-10-20T13:00:00.000Z',
    });
    expect(body.decision.investigationId).toBe(body.investigation?.id);
    expect(body.writes).toStrictEqual([]);
    expect(store.getBranch(branch.id)?.status).toBe('proposed');
    const after = everythingIn(store);
    expect(after.log).toStrictEqual(before.log);
    expect(after.state).toStrictEqual(before.state);
    // The proposal can be decided again, later (D34).
    const later = await post(`/api/proposals/${proposal.id}/decide`, merge);
    expect(later.status).toBe(200);
  });

  it("409 CONFLICTS when a line no longer fits the draft, with the model's words", async () => {
    // "Book transport" was removed from the draft after version 1, so renaming it conflicts.
    const proposal = storedProposal(store, {
      commands: [
        { type: 'updateElement', elementId: bookTransport, patch: { title: 'Book the ride' } },
      ],
    });
    const before = everythingIn(store);
    const response = await post(`/api/proposals/${proposal.id}/decide`, merge);
    expect(response.status).toBe(409);
    expect(errorOf(response.body)).toStrictEqual({
      code: 'CONFLICTS',
      message:
        'Resolve the conflict first: remove the line that conflicts, or change the draft so it applies.',
    });
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it('409 NOTHING_TO_RELEASE when the draft is the same as the official version', async () => {
    const proposal = ((await post('/api/proposals', appBody())).body as FileProposalResponse)
      .proposal;
    const undone = store.undo(WORLD.discharge, { kind: 'assistant', client: 'test-setup' }, CLOCK);
    expect(undone.ok, JSON.stringify(undone)).toBe(true);
    const before = everythingIn(store);
    const response = await post(`/api/proposals/${proposal.id}/decide`, merge);
    expect(response.status).toBe(409);
    expect(errorOf(response.body)).toStrictEqual({
      code: 'NOTHING_TO_RELEASE',
      message: 'Nothing to release: with this proposal the draft is the same as version 1.',
    });
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it('409 NOT_OPEN for a proposal that was decided, and writes nothing more', async () => {
    const proposal = storedProposal(store);
    expect((await post(`/api/proposals/${proposal.id}/decide`, merge)).status).toBe(200);
    const before = everythingIn(store);
    for (const body of [merge, { ...merge, outcome: 'decline' }]) {
      const again = await post(`/api/proposals/${proposal.id}/decide`, body);
      expect(again.status).toBe(409);
      expect(errorOf(again.body)).toStrictEqual({
        code: 'NOT_OPEN',
        message: 'This proposal was already decided.',
      });
    }
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it("422 with the store's words, and nothing written", async () => {
    const proposal = storedProposal(store);
    const investigate = {
      outcome: 'investigate',
      rationale: 'Look first.',
      loop: 'single',
      investigation: { hypothesis: 'The ride is early.', ownerRole: 'Ward manager' },
    };
    const cases: [string, string, Record<string, unknown>, string, string][] = [
      [
        'a proposal that does not exist',
        fixtureId(99),
        merge,
        'NOT_FOUND',
        `There is no proposal with the id ${fixtureId(99)}. Check the id and try again.`,
      ],
      [
        'a blank rationale',
        proposal.id,
        { ...merge, rationale: '  ' },
        'INVALID_COMMAND',
        'Write why you decided this.',
      ],
      [
        'a loop it does not know',
        proposal.id,
        { ...merge, loop: 'quadruple' },
        'INVALID_COMMAND',
        'The loop is "quadruple", but it must be "single", "double" or "triple".',
      ],
      [
        'a blank hypothesis',
        proposal.id,
        { ...investigate, investigation: { hypothesis: ' ', ownerRole: 'Ward manager' } },
        'INVALID_COMMAND',
        'The hypothesis is blank. Say what you think is happening, and what would show it.',
      ],
      [
        'a blank owner role',
        proposal.id,
        { ...investigate, investigation: { hypothesis: 'x', ownerRole: '' } },
        'INVALID_COMMAND',
        'The owner role is blank. Say who leads the investigation by their role, for example "Pharmacist".',
      ],
      [
        'a due date that is not a date',
        proposal.id,
        { ...investigate, investigation: { hypothesis: 'x', ownerRole: 'y', dueAt: 'tomorrow' } },
        'INVALID_COMMAND',
        'The due date "tomorrow" isn\'t valid. Send an ISO 8601 datetime in UTC, for example 2026-11-03T12:00:00.000Z, or leave it out.',
      ],
      [
        'an element that is not in the journey',
        proposal.id,
        {
          ...investigate,
          investigation: { hypothesis: 'x', ownerRole: 'y', elementId: fixtureId(98) },
        },
        'NOT_FOUND',
        `There is no element with the id ${fixtureId(98)} in the draft or the official version of "Discharge".`,
      ],
    ];
    for (const [what, id, body, code, message] of cases) {
      const before = everythingIn(store);
      const response = await post(`/api/proposals/${id}/decide`, body);
      expect(response.status, what).toBe(422);
      expect(errorOf(response.body), what).toStrictEqual({ code, message });
      expect(everythingIn(store), what).toStrictEqual(before);
    }
  });

  it.each([
    ['an array', []],
    ['text', 'hello'],
    ['null', null],
    ['an empty body', {}],
    ['no outcome', { rationale: 'x', loop: 'single' }],
    ['an outcome it does not know', { ...merge, outcome: 'approve' }],
    ['an outcome that is a number', { ...merge, outcome: 1 }],
    ['no rationale', { outcome: 'merge', loop: 'single' }],
    ['a rationale that is a list', { ...merge, rationale: ['x'] }],
    ['no loop', { outcome: 'merge', rationale: 'x' }],
    ['a loop that is a number', { ...merge, loop: 2 }],
    ['a note on a merge that is a number', { ...merge, note: 5 }],
    ['a note on a decline', { outcome: 'decline', rationale: 'x', loop: 'single', note: 'y' }],
    ['an investigation on a merge', { ...merge, investigation: {} }],
    [
      'an investigation on a decline',
      { outcome: 'decline', rationale: 'x', loop: 'single', investigation: {} },
    ],
    [
      'a note on an investigation',
      {
        outcome: 'investigate',
        rationale: 'x',
        loop: 'single',
        note: 'y',
        investigation: { hypothesis: 'h', ownerRole: 'r' },
      },
    ],
    [
      'an investigation outcome with no investigation',
      { outcome: 'investigate', rationale: 'x', loop: 'single' },
    ],
    [
      'an investigation that is not an object',
      { outcome: 'investigate', rationale: 'x', loop: 'single', investigation: 'look' },
    ],
    [
      'an investigation with no hypothesis',
      { outcome: 'investigate', rationale: 'x', loop: 'single', investigation: { ownerRole: 'r' } },
    ],
    [
      'an investigation with an owner role that is a number',
      {
        outcome: 'investigate',
        rationale: 'x',
        loop: 'single',
        investigation: { hypothesis: 'h', ownerRole: 3 },
      },
    ],
    [
      'an investigation with a due date that is a number',
      {
        outcome: 'investigate',
        rationale: 'x',
        loop: 'single',
        investigation: { hypothesis: 'h', ownerRole: 'r', dueAt: 5 },
      },
    ],
    [
      'an investigation with a key the server does not use',
      {
        outcome: 'investigate',
        rationale: 'x',
        loop: 'single',
        investigation: { hypothesis: 'h', ownerRole: 'r', gapId: fixtureId(1) },
      },
    ],
    ['a key the server does not use', { ...merge, status: 'decided' }],
  ])('400 BAD_REQUEST for a body with %s', async (_what, body) => {
    const proposal = storedProposal(store);
    const before = everythingIn(store);
    const response = await post(`/api/proposals/${proposal.id}/decide`, body);
    expect(response.status).toBe(400);
    expect(errorOf(response.body).code).toBe('BAD_REQUEST');
    expect(errorOf(response.body).message).toContain('"outcome"');
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it('400 names the outcomes there are for one it does not know, or none', async () => {
    const proposal = storedProposal(store);
    const before = everythingIn(store);
    for (const outcome of ['approve', 'Merge', '', 1, null, undefined]) {
      const response = await post(`/api/proposals/${proposal.id}/decide`, { ...merge, outcome });
      expect(response.status, String(outcome)).toBe(400);
      expect(errorOf(response.body).message, String(outcome)).toContain(
        'The request body needs outcome as "merge", "decline" or "investigate".',
      );
    }
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it('merges a second proposal, written against version 1, on the draft the first one left: version 3', async () => {
    const first = storedProposal(store);
    const second = storedProposal(store, {
      title: 'Second',
      commands: [
        {
          type: 'addElement',
          element: {
            id: '$porter',
            stageId: IDS.stages.goHome,
            laneId: IDS.lanes.patient,
            type: 'action',
            title: 'Ring the porter',
          },
        },
      ],
    });
    expect((await post(`/api/proposals/${first.id}/decide`, merge)).status).toBe(200);
    const response = await post(`/api/proposals/${second.id}/decide`, merge);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const body = response.body as DecideProposalResponse;
    expect(body.version?.number).toBe(3);
    expect(body.decision.proposalId).toBe(second.id);
    expect(store.listDecisions({ proposalId: second.id })).toStrictEqual([body.decision]);
  });
});

describe('GET /api/decisions/:id', () => {
  async function decide(proposal: Proposal, body: unknown): Promise<Decision> {
    const response = await post(`/api/proposals/${proposal.id}/decide`, body);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return (response.body as DecideProposalResponse).decision;
  }

  it('gives a merge with its proposal and the version it released', async () => {
    const proposal = storedProposal(store);
    const decision = await decide(proposal, {
      outcome: 'merge',
      rationale: 'Yes.',
      loop: 'single',
    });
    const response = await getJson(`${server.url}/api/decisions/${decision.id}`);
    expect(response.status).toBe(200);
    const body = response.body as DecisionResponse;
    expect(Object.keys(body).sort()).toStrictEqual(['decision', 'proposal', 'version']);
    expect(body.decision).toStrictEqual(decision);
    expect(body.proposal).toStrictEqual({ ...proposal, status: 'decided' });
    expect(body.version).toStrictEqual(
      store.getVersion(defined(decision.versionId, 'a version id')),
    );
    expect(body.version?.number).toBe(2);
  });

  it('gives a decline with its proposal only', async () => {
    const proposal = storedProposal(store);
    const decision = await decide(proposal, {
      outcome: 'decline',
      rationale: 'No.',
      loop: 'single',
    });
    const response = await getJson(`${server.url}/api/decisions/${decision.id}`);
    expect(response.status).toBe(200);
    expect(response.body).toStrictEqual({
      decision,
      proposal: { ...proposal, status: 'decided' },
    });
  });

  it('gives an investigation’s decision with the investigation it opened', async () => {
    const proposal = storedProposal(store);
    const decision = await decide(proposal, {
      outcome: 'investigate',
      rationale: 'Look.',
      loop: 'single',
      investigation: { hypothesis: 'Too early.', ownerRole: 'Ward manager' },
    });
    const response = await getJson(`${server.url}/api/decisions/${decision.id}`);
    expect(response.status).toBe(200);
    const body = response.body as DecisionResponse;
    expect(body.proposal).toStrictEqual(proposal);
    expect(body.investigation).toStrictEqual(
      store.getInvestigation(defined(decision.investigationId, 'an investigation id')),
    );
    expect(body.version).toBeUndefined();
  });

  it('404 NOT_FOUND for ids of every shape, and for a proposal’s id', async () => {
    const proposal = storedProposal(store);
    for (const id of [fixtureId(99), 'nope', '__proto__', 'constructor', proposal.id]) {
      const response = await getJson(`${server.url}/api/decisions/${id}`);
      expect(response.status, id).toBe(404);
      expect(errorOf(response.body), id).toStrictEqual({
        code: 'NOT_FOUND',
        message: `There is no decision with the id ${id}. Check the id and try again.`,
      });
    }
  });
});

describe('the app-only routes', () => {
  /** Each app route, as a call that would succeed on a fresh open proposal with the app's Origin. */
  const routes: [
    string,
    (id: Id, headers: Record<string, string>) => Promise<{ status: number; body: unknown }>,
  ][] = [
    ['POST /api/proposals', (_id, headers) => post('/api/proposals', appBody(), headers)],
    [
      'POST /api/proposals/:id/edit',
      (id, headers) => post(`/api/proposals/${id}/edit`, { title: 'Changed' }, headers),
    ],
    [
      'POST /api/proposals/:id/decide',
      (id, headers) =>
        post(
          `/api/proposals/${id}/decide`,
          { outcome: 'decline', rationale: 'No.', loop: 'single' },
          headers,
        ),
    ],
  ];

  it.each(routes)('%s: 403 without an Origin header, and writes nothing', async (_name, call) => {
    const proposal = storedProposal(store);
    const before = everythingIn(store);
    const response = await call(proposal.id, {});
    expect(response.status).toBe(403);
    expect(errorOf(response.body)).toStrictEqual({
      code: 'FORBIDDEN',
      message: DECISIONS_ARE_THE_APPS(server.port),
    });
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it.each(routes)('%s: 403 from another origin, and writes nothing', async (_name, call) => {
    const proposal = storedProposal(store);
    const before = everythingIn(store);
    for (const wrong of ['http://evil.example', 'http://127.0.0.1:1']) {
      const response = await call(proposal.id, { Origin: wrong });
      expect(response.status, wrong).toBe(403);
      expect(errorOf(response.body).code, wrong).toBe('FORBIDDEN');
    }
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it.each(routes)(
    '%s: works with the app’s origin and with the dev server’s',
    async (_name, call) => {
      for (const allowed of [origin, DEV_ORIGIN]) {
        const proposal = storedProposal(store);
        const response = await call(proposal.id, { Origin: allowed });
        expect(response.status, allowed).toBeLessThan(300);
      }
    },
  );

  it('is checked before the body is read and before the proposal is looked up', async () => {
    for (const path of [
      '/api/proposals/not-a-proposal/edit',
      '/api/proposals/not-a-proposal/decide',
    ]) {
      const response = await post(path, 'not even an object', {});
      expect(response.status, path).toBe(403);
    }
    const unknown = await post(`/api/proposals/${fixtureId(99)}/decide`, {}, {});
    expect(unknown.status).toBe(403);
  });
});

describe('the route table', () => {
  it('405 for a method a route does not take, with Allow', async () => {
    const id = fixtureId(1);
    const cases: [string, string, string][] = [
      ['PUT', '/api/proposals', 'POST'],
      ['GET', '/api/proposals', 'POST'],
      ['POST', `/api/proposals/${id}`, 'GET, HEAD'],
      ['GET', `/api/proposals/${id}/edit`, 'POST'],
      ['GET', `/api/proposals/${id}/decide`, 'POST'],
      ['POST', `/api/decisions/${id}`, 'GET, HEAD'],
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

  it('404 NO_ROUTE for a path with no id, or a verb it does not have', async () => {
    for (const path of [
      '/api/proposals//edit',
      '/api/decisions/',
      `/api/proposals/${fixtureId(1)}/merge`,
    ]) {
      const response = await post(path, {});
      expect(response.status, path).toBe(404);
      expect(errorOf(response.body).code, path).toBe('NO_ROUTE');
    }
  });
});
