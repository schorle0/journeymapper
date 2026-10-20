import { LOCAL_USER, newId } from '@journeymapper/model';
import type { Id, Investigation } from '@journeymapper/model';
import { fixtureId, IDS } from '@journeymapper/model/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { BlueprintStore } from '../store/index.js';
import type { GapsResponse } from './gaps.js';
import type { InvestigationResponse } from './investigations.js';
import type { ErrorBody } from './respond.js';
import { startServer } from './server.js';
import type { RunningServer } from './server.js';
import {
  everythingIn,
  getJson,
  insertedBranch,
  postJson,
  rawRequest,
  storedProposal,
  WORLD,
  worldStore,
} from './testing.js';

// The investigation routes against a real server on a free port (DECISION-CONTRACT 4.1 and 3.2):
// opening one from a gap, an element or both, moving it from open to reporting to closed, every
// error status and code with the store's words, and the rule that both are the app's.

const CLOCK = '2026-10-20T09:30:00.000Z';
const DEV_ORIGIN = 'http://localhost:5173';
const { admissionCheck, bookTransport } = IDS.elements;

const DECISIONS_ARE_THE_APPS = (port: number): string =>
  `Decisions are made in the app. Open http://127.0.0.1:${port}/ and use the Decisions panel.`;

let store: BlueprintStore;
let server: RunningServer;
let origin: string;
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

function openBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    journeyId: WORLD.discharge,
    elementId: admissionCheck,
    hypothesis: 'Nobody checks the admission on the doorstep.',
    ownerRole: 'Ward manager',
    ...overrides,
  };
}

/** Opens one as the app does and returns it. */
async function open(overrides: Record<string, unknown> = {}): Promise<Investigation> {
  const response = await post('/api/investigations', openBody(overrides));
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return (response.body as InvestigationResponse).investigation;
}

/** One shared branch that removes the admission check: a gap "missing" on that element. */
async function aGap(): Promise<Id> {
  insertedBranch(store, {
    id: fixtureId(500),
    role: 'GP',
    status: 'shared',
    commands: [{ type: 'removeElement', elementId: admissionCheck }],
  });
  const response = await getJson(`${server.url}/api/journeys/${WORLD.discharge}/gaps`);
  const { gaps } = response.body as GapsResponse;
  return defined(gaps[0], 'a gap').gap.id;
}

describe('POST /api/investigations opens one', () => {
  it('201 with an open investigation on an element, opened now', async () => {
    clock = '2026-10-20T10:00:00.000Z';
    const before = everythingIn(store);
    const response = await post(
      '/api/investigations',
      openBody({ hypothesis: '  The ride is booked too early.  ' }),
    );
    expect(response.status).toBe(201);
    expect(Object.keys(response.body as object)).toStrictEqual(['investigation']);
    const { investigation } = response.body as InvestigationResponse;
    expect(investigation).toStrictEqual({
      id: investigation.id,
      journeyId: WORLD.discharge,
      elementId: admissionCheck,
      hypothesis: 'The ride is booked too early.',
      ownerRole: 'Ward manager',
      status: 'open',
      openedAt: '2026-10-20T10:00:00.000Z',
    });
    expect(investigation.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(store.getInvestigation(investigation.id)).toStrictEqual(investigation);

    // Only the investigations table moved.
    const after = everythingIn(store);
    expect(after.log).toStrictEqual(before.log);
    expect(after.state).toStrictEqual(before.state);
    expect(after.branches).toStrictEqual(before.branches);
    expect(after.flow).toStrictEqual({ ...before.flow, rev: 1, investigations: [investigation] });
  });

  it('keeps a due date, and takes an element only the official version has', async () => {
    // "Book transport" was removed from the draft after version 1; version 1 still has it.
    const investigation = await open({
      elementId: bookTransport,
      dueAt: '2026-11-03T12:00:00.000Z',
    });
    expect(investigation).toMatchObject({
      elementId: bookTransport,
      dueAt: '2026-11-03T12:00:00.000Z',
    });
  });

  it('opens one from a gap, on the gap’s element', async () => {
    const gapId = await aGap();
    const investigation = await open({ elementId: undefined, gapId });
    expect(investigation).toMatchObject({ gapId, elementId: admissionCheck, status: 'open' });
  });

  it('opens one from a gap and an element, with the element it is given', async () => {
    const gapId = await aGap();
    const investigation = await open({ gapId, elementId: bookTransport });
    expect(investigation).toMatchObject({ gapId, elementId: bookTransport });
  });

  it('gives each investigation an id of its own', async () => {
    const first = await open();
    const second = await open();
    expect(first.id).not.toBe(second.id);
    expect(store.listInvestigations().map((investigation) => investigation.id)).toStrictEqual([
      second.id,
      first.id,
    ]);
  });

  it.each([
    ['an array', []],
    ['text', 'hello'],
    ['null', null],
    ['no journeyId', openBody({ journeyId: undefined })],
    ['a journeyId that is a number', openBody({ journeyId: 7 })],
    ['no hypothesis', openBody({ hypothesis: undefined })],
    ['a hypothesis that is null', openBody({ hypothesis: null })],
    ['no ownerRole', openBody({ ownerRole: undefined })],
    ['an ownerRole that is a list', openBody({ ownerRole: ['a'] })],
    ['a gapId that is a number', openBody({ gapId: 3 })],
    ['an elementId that is null', openBody({ elementId: null })],
    ['a dueAt that is a number', openBody({ dueAt: 20261103 })],
    ['a key the server does not use', openBody({ status: 'reporting' })],
  ])('400 BAD_REQUEST for a body with %s', async (_what, body) => {
    const before = everythingIn(store);
    const response = await post('/api/investigations', body);
    expect(response.status).toBe(400);
    expect(errorOf(response.body).code).toBe('BAD_REQUEST');
    expect(errorOf(response.body).message).toContain('"hypothesis"');
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it('400 for a body that is not JSON, and 415 for one not sent as JSON', async () => {
    const broken = await rawRequest(server.port, {
      method: 'POST',
      path: '/api/investigations',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: '{"journeyId":',
    });
    expect(broken.status).toBe(400);
    const plain = await rawRequest(server.port, {
      method: 'POST',
      path: '/api/investigations',
      headers: { 'Content-Type': 'text/plain', Origin: origin },
      body: '{}',
    });
    expect(plain.status).toBe(415);
    expect(store.flowRev()).toBe(0);
  });

  it("422 with the store's code and message, and nothing written", async () => {
    const cases: [string, Record<string, unknown>, string, string][] = [
      [
        'a journey that does not exist',
        openBody({ journeyId: fixtureId(99) }),
        'NOT_FOUND',
        `There is no journey with the id ${fixtureId(99)}. Check the id and try again.`,
      ],
      [
        'neither a gap nor an element',
        openBody({ elementId: undefined }),
        'INVALID_COMMAND',
        'Say what to investigate: a gap, an element, or both. Send a gapId, an elementId or both.',
      ],
      [
        'a gap that does not exist',
        openBody({ elementId: undefined, gapId: fixtureId(98) }),
        'NOT_FOUND',
        `There is no gap with the id ${fixtureId(98)} in "Discharge" now.`,
      ],
      [
        'an element that does not exist',
        openBody({ elementId: fixtureId(97) }),
        'NOT_FOUND',
        `There is no element with the id ${fixtureId(97)} in the draft or the official version of "Discharge".`,
      ],
      [
        'a blank hypothesis',
        openBody({ hypothesis: '  ' }),
        'INVALID_COMMAND',
        'The hypothesis is blank. Say what you think is happening, and what would show it.',
      ],
      [
        'a hypothesis that is too long',
        openBody({ hypothesis: 'x'.repeat(2_001) }),
        'INVALID_COMMAND',
        'The hypothesis has 2,001 characters, and the most is 2,000. Shorten it, then send it again.',
      ],
      [
        'a blank owner role',
        openBody({ ownerRole: '' }),
        'INVALID_COMMAND',
        'The owner role is blank. Say who leads the investigation by their role, for example "Pharmacist".',
      ],
      [
        'a due date that is not a date',
        openBody({ dueAt: 'next week' }),
        'INVALID_COMMAND',
        'The due date "next week" isn\'t valid. Send an ISO 8601 datetime in UTC, for example 2026-11-03T12:00:00.000Z, or leave it out.',
      ],
    ];
    for (const [what, body, code, message] of cases) {
      const before = everythingIn(store);
      const response = await post('/api/investigations', body);
      expect(response.status, what).toBe(422);
      expect(errorOf(response.body), what).toStrictEqual({ code, message });
      expect(everythingIn(store), what).toStrictEqual(before);
    }
  });

  it('422 for a gap its branches no longer make: they were declined with their proposal', async () => {
    const gapId = await aGap();
    const proposal = storedProposal(store, {
      source: { kind: 'branches', branchIds: [fixtureId(500)] },
    });
    // A gap stays while its branches are in a proposal (B61).
    const stillThere = await post('/api/investigations', openBody({ elementId: undefined, gapId }));
    expect(stillThere.status).toBe(201);
    const declined = store.decideProposal(
      proposal.id,
      { outcome: 'decline', rationale: 'No.', loop: 'single' },
      LOCAL_USER,
      CLOCK,
      newId,
    );
    expect(declined.ok, JSON.stringify(declined)).toBe(true);
    const response = await post('/api/investigations', openBody({ elementId: undefined, gapId }));
    expect(response.status).toBe(422);
    expect(errorOf(response.body)).toStrictEqual({
      code: 'NOT_FOUND',
      message: `There is no gap with the id ${gapId} in "Discharge" now.`,
    });
  });
});

describe('POST /api/investigations/:id/status moves one', () => {
  it('moves open to reporting, and reporting to closed, and writes the investigations table only', async () => {
    const investigation = await open();
    const before = everythingIn(store);
    const reporting = await post(`/api/investigations/${investigation.id}/status`, {
      status: 'reporting',
    });
    expect(reporting.status, JSON.stringify(reporting.body)).toBe(200);
    expect(Object.keys(reporting.body as object)).toStrictEqual(['investigation']);
    expect((reporting.body as InvestigationResponse).investigation).toStrictEqual({
      ...investigation,
      status: 'reporting',
    });
    const closed = await post(`/api/investigations/${investigation.id}/status`, {
      status: 'closed',
    });
    expect(closed.status).toBe(200);
    expect((closed.body as InvestigationResponse).investigation.status).toBe('closed');
    expect(store.getInvestigation(investigation.id)?.status).toBe('closed');

    const after = everythingIn(store);
    expect(after.log).toStrictEqual(before.log);
    expect(after.state).toStrictEqual(before.state);
    expect(after.flow.rev).toBe(before.flow.rev + 2);
  });

  it('moves reporting back to open, since only a closed one is final', async () => {
    const investigation = await open();
    await post(`/api/investigations/${investigation.id}/status`, { status: 'reporting' });
    const reopened = await post(`/api/investigations/${investigation.id}/status`, {
      status: 'open',
    });
    expect(reopened.status).toBe(200);
    expect((reopened.body as InvestigationResponse).investigation.status).toBe('open');
  });

  it("409 WRONG_STATUS for a closed investigation or the status it already has, with the store's words", async () => {
    const reporting = await open();
    await post(`/api/investigations/${reporting.id}/status`, { status: 'reporting' });
    const closed = await open();
    await post(`/api/investigations/${closed.id}/status`, { status: 'closed' });
    const cases: [string, Id, string, string][] = [
      ['the same status', reporting.id, 'reporting', 'This investigation is already reporting.'],
      ['a closed one, to another status', closed.id, 'open', 'This investigation is closed.'],
      ['a closed one, to the same status', closed.id, 'closed', 'This investigation is closed.'],
    ];
    for (const [what, id, status, message] of cases) {
      const before = everythingIn(store);
      const response = await post(`/api/investigations/${id}/status`, { status });
      expect(response.status, what).toBe(409);
      expect(errorOf(response.body), what).toStrictEqual({ code: 'WRONG_STATUS', message });
      expect(everythingIn(store), what).toStrictEqual(before);
    }
  });

  it('422 NOT_FOUND for an investigation that does not exist, and 422 for a status it does not know', async () => {
    const investigation = await open();
    const before = everythingIn(store);
    const missing = await post(`/api/investigations/${fixtureId(99)}/status`, {
      status: 'reporting',
    });
    expect(missing.status).toBe(422);
    expect(errorOf(missing.body)).toStrictEqual({
      code: 'NOT_FOUND',
      message: `There is no investigation with the id ${fixtureId(99)}. Check the id and try again.`,
    });
    const unknown = await post(`/api/investigations/${investigation.id}/status`, {
      status: 'done',
    });
    expect(unknown.status).toBe(422);
    expect(errorOf(unknown.body)).toStrictEqual({
      code: 'INVALID_COMMAND',
      message: `An investigation can't be set to "done". Send "open", "reporting" or "closed".`,
    });
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it.each([
    ['an array', []],
    ['text', 'reporting'],
    ['null', null],
    ['an empty body', {}],
    ['a status that is a number', { status: 1 }],
    ['a status that is null', { status: null }],
    ['a key the server does not use', { status: 'reporting', note: 'x' }],
  ])('400 BAD_REQUEST for a body that is %s', async (_what, body) => {
    const investigation = await open();
    const before = everythingIn(store);
    const response = await post(`/api/investigations/${investigation.id}/status`, body);
    expect(response.status).toBe(400);
    expect(errorOf(response.body).code).toBe('BAD_REQUEST');
    expect(errorOf(response.body).message).toContain('"status"');
    expect(everythingIn(store)).toStrictEqual(before);
  });
});

describe('the app-only routes', () => {
  /** Each app route, as a call that would succeed on an open investigation with the app's Origin. */
  const routes: [
    string,
    (id: Id, headers: Record<string, string>) => Promise<{ status: number; body: unknown }>,
  ][] = [
    [
      'POST /api/investigations',
      (_id, headers) => post('/api/investigations', openBody(), headers),
    ],
    [
      'POST /api/investigations/:id/status',
      (id, headers) => post(`/api/investigations/${id}/status`, { status: 'reporting' }, headers),
    ],
  ];

  /** A fresh open investigation, written through the store so the route under test is the only call. */
  function stored(): Investigation {
    const opened = store.openInvestigation(
      {
        journeyId: WORLD.discharge,
        elementId: admissionCheck,
        hypothesis: 'It is too early.',
        ownerRole: 'Ward manager',
      },
      CLOCK,
      newId(),
    );
    if (!opened.ok) {
      throw new Error(opened.error.message);
    }
    return opened.value;
  }

  it.each(routes)('%s: 403 without an Origin header, and writes nothing', async (_name, call) => {
    const investigation = stored();
    const before = everythingIn(store);
    const response = await call(investigation.id, {});
    expect(response.status).toBe(403);
    expect(errorOf(response.body)).toStrictEqual({
      code: 'FORBIDDEN',
      message: DECISIONS_ARE_THE_APPS(server.port),
    });
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it.each(routes)('%s: 403 from another origin, and writes nothing', async (_name, call) => {
    const investigation = stored();
    const before = everythingIn(store);
    for (const wrong of ['http://evil.example', 'http://127.0.0.1:1']) {
      const response = await call(investigation.id, { Origin: wrong });
      expect(response.status, wrong).toBe(403);
      expect(errorOf(response.body).code, wrong).toBe('FORBIDDEN');
    }
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it.each(routes)(
    '%s: works with the app’s origin and with the dev server’s',
    async (_name, call) => {
      for (const allowed of [origin, DEV_ORIGIN]) {
        const investigation = stored();
        const response = await call(investigation.id, { Origin: allowed });
        expect(response.status, allowed).toBeLessThan(300);
      }
    },
  );

  it('is checked before the body is read and before the investigation is looked up', async () => {
    const opened = await post('/api/investigations', 'not even an object', {});
    expect(opened.status).toBe(403);
    const moved = await post(`/api/investigations/${fixtureId(99)}/status`, 'nope', {});
    expect(moved.status).toBe(403);
  });
});

describe('the route table', () => {
  it('405 for a method a route does not take, with Allow', async () => {
    const id = fixtureId(1);
    const cases: [string, string][] = [
      ['GET', '/api/investigations'],
      ['PUT', '/api/investigations'],
      ['GET', `/api/investigations/${id}/status`],
    ];
    for (const [method, path] of cases) {
      const response = await fetch(`${server.url}${path}`, {
        method,
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: method === 'GET' ? undefined : '{}',
      });
      expect(response.status, `${method} ${path}`).toBe(405);
      expect(response.headers.get('allow'), `${method} ${path}`).toBe('POST');
    }
  });

  it('404 NO_ROUTE for an investigation’s path with no id, or a verb it does not have', async () => {
    for (const path of [
      '/api/investigations//status',
      `/api/investigations/${fixtureId(1)}/close`,
    ]) {
      const response = await post(path, {});
      expect(response.status, path).toBe(404);
      expect(errorOf(response.body).code, path).toBe('NO_ROUTE');
    }
  });
});
