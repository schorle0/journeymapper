import {
  applyAll,
  emptySnapshot,
  isId,
  lint,
  LOCAL_USER,
  resolveDraft,
} from '@journeymapper/model';
import type { Command, Id, JourneySnapshot, LaneKind, Suggestion } from '@journeymapper/model';
import { fixtureId } from '@journeymapper/model/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { loadSeed } from '../seed/load.js';
import { BlueprintStore } from '../store/index.js';
import type { ErrorBody } from './respond.js';
import type { StateResponse, WriteResponse } from './routes.js';
import { startServer } from './server.js';
import type { RunningServer } from './server.js';
import type {
  AcceptSuggestionResponse,
  FileSuggestionResponse,
  SuggestionListResponse,
  SuggestionResponse,
} from './suggestions.js';
import { MAX_SOURCE_TEXT_LENGTH } from './suggestions.js';
import { getJson, postJson, rawRequest } from './testing.js';
import { MAX_BODY_BYTES } from './body.js';

// The suggestion routes against a real server on a free port (MCP contract 5.1, 5.2 and 5.4):
// filing from draft commands, listing and reading, accepting ticked lines and rejecting from the
// app only, every success and error shape, and that filing never touches the draft or the log.

const NOW = '2026-10-17T12:00:00.000Z';
const CLOCK = '2026-10-18T09:30:00.000Z';
const DEV_ORIGIN = 'http://localhost:5173';
const CLAUDE = { kind: 'assistant', client: 'claude-code' } as const;

interface Setup {
  store: BlueprintStore;
  server: RunningServer;
  url: string;
  /** The server's own Origin, as the app sends it. */
  origin: string;
  serviceId: Id;
  /** The seed's main journey and its child journey. */
  frailty: Id;
  medicines: Id;
  /** How many log entries the seed wrote. */
  entries: number;
  /** The frailty journey's lanes, by kind. */
  lanes: Record<LaneKind, Id>;
}

let setup: Setup;
/** The server's clock; tests move it to file suggestions at different times. */
let clock = CLOCK;

function defined<T>(value: T | undefined, what: string): T {
  if (value === undefined) {
    throw new Error(`Expected ${what}.`);
  }
  return value;
}

async function start(): Promise<Setup> {
  const store = BlueprintStore.open(':memory:');
  const loaded = loadSeed(store, { now: NOW });
  if (!loaded.ok) {
    throw new Error(loaded.error.message);
  }
  const frailty = defined(loaded.value.journeyIds.frailty, 'the frailty journey');
  const medicines = defined(loaded.value.journeyIds.medicines, 'the medicines journey');
  const draft = defined(store.getJourney(frailty), 'the journey').draft;
  const lanes = Object.fromEntries(
    Object.values(draft.lanes).map((lane) => [lane.kind, lane.id]),
  ) as Record<LaneKind, Id>;
  const server = await startServer({
    store,
    port: 0,
    now: () => clock,
    extraOrigins: [DEV_ORIGIN],
  });
  return {
    store,
    server,
    url: server.url,
    origin: `http://127.0.0.1:${server.port}`,
    serviceId: loaded.value.serviceId,
    frailty,
    medicines,
    entries: loaded.value.entries,
    lanes,
  };
}

beforeEach(async () => {
  clock = CLOCK;
  setup = await start();
});

afterEach(async () => {
  await setup.server.close();
  setup.store.close();
});

function errorOf(body: unknown): ErrorBody['error'] {
  return (body as ErrorBody).error;
}

function draftOf(journeyId: Id): JourneySnapshot {
  return defined(setup.store.getJourney(journeyId), `the journey ${journeyId}`).draft;
}

/** Two draft commands for the seed journey: a stage at the end, and an element in it. */
function settleIn(): unknown[] {
  return [
    { type: 'addStage', stage: { id: '$settle', name: 'Settle in' } },
    {
      type: 'addElement',
      element: {
        id: '$call',
        title: 'Call the family',
        type: 'action',
        stageId: '$settle',
        laneId: setup.lanes.frontstage,
      },
    },
  ];
}

/** Three draft commands for a new journey: a stage, a lane and an element in them. */
const ARRIVE_HOME: unknown[] = [
  { type: 'addStage', stage: { id: '$arrive', name: 'Arrive home' } },
  { type: 'addLane', lane: { id: '$family', kind: 'person', name: 'Family' } },
  {
    type: 'addElement',
    element: {
      id: '$unpack',
      title: 'Unpack the bags',
      type: 'action',
      stageId: '$arrive',
      laneId: '$family',
    },
  },
];

function fileBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    client: 'claude-code',
    target: { journeyId: setup.frailty },
    commands: settleIn(),
    ...overrides,
  };
}

async function file(body: unknown): Promise<{ status: number; body: unknown }> {
  return postJson(`${setup.url}/api/suggestions`, body);
}

/** Files a valid suggestion and returns it. */
async function fileValid(overrides: Record<string, unknown> = {}): Promise<FileSuggestionResponse> {
  const response = await file(fileBody(overrides));
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return response.body as FileSuggestionResponse;
}

/** Accepts lines as the app does, with its Origin unless told otherwise. */
function accept(
  id: Id,
  body: unknown,
  headers: Record<string, string> = { Origin: setup.origin },
): Promise<{ status: number; body: unknown }> {
  return postJson(`${setup.url}/api/suggestions/${id}/accept`, body, headers);
}

/** Rejects as the app does: no body, with its Origin unless told otherwise. */
async function reject(
  id: Id,
  headers: Record<string, string> = { Origin: setup.origin },
): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`${setup.url}/api/suggestions/${id}/reject`, {
    method: 'POST',
    headers,
  });
  return { status: response.status, body: await response.json() };
}

async function getState(): Promise<StateResponse> {
  const { status, body } = await getJson(`${setup.url}/api/state`);
  expect(status).toBe(200);
  return body as StateResponse;
}

/** The workspace and the log as they are now, to check a request changed neither. */
async function blueprint(): Promise<{ state: StateResponse; lastSeq: number | undefined }> {
  return { state: await getState(), lastSeq: setup.store.readLog().at(-1)?.seq };
}

describe('POST /api/suggestions files a valid suggestion', () => {
  it('for the seed journey: the suggestion, its ids, summary lines and lint', async () => {
    const before = await blueprint();
    const sourceText = 'After the ward, someone calls the family to say she is on her way.';
    const response = await file(fileBody({ sourceText }));
    expect(response.status).toBe(201);
    const { suggestion, ids, lintAfter } = response.body as FileSuggestionResponse;

    // Each placeholder got a fresh id of its own.
    expect(Object.keys(ids).sort()).toStrictEqual(['$call', '$settle']);
    const stageId = defined(ids.$settle, 'the stage id');
    const elementId = defined(ids.$call, 'the element id');
    expect(isId(stageId) && isId(elementId) && stageId !== elementId).toBe(true);

    const draft = draftOf(setup.frailty);
    const commands: Command[] = [
      {
        type: 'addStage',
        stage: {
          id: stageId,
          name: 'Settle in',
          intendedOutcome: '',
          order: draft.journey.stageIds.length,
        },
      },
      {
        type: 'addElement',
        element: {
          id: elementId,
          title: 'Call the family',
          type: 'action',
          stageId,
          laneId: setup.lanes.frontstage,
          slot: 0,
          freshness: { verifiedAt: CLOCK, verifiedBy: CLAUDE },
        },
      },
    ];
    const expected: Suggestion = {
      id: suggestion.id,
      journeyId: setup.frailty,
      target: { kind: 'draft' },
      commands,
      summary: [
        "Add the stage 'Settle in' after 'Return home'",
        "Add 'Call the family' in Frontstage, Settle in",
      ],
      source: CLAUDE,
      sourceText,
      status: 'pending',
      createdAt: CLOCK,
    };
    expect(suggestion).toStrictEqual(expected);
    expect(isId(suggestion.id)).toBe(true);
    expect(setup.store.getSuggestion(suggestion.id)).toStrictEqual(expected);

    // Lint of the draft with every line accepted: the new stage and element are flagged.
    const evidence = defined(setup.store.getJourney(setup.frailty), 'the journey').records.evidence;
    const applied = applyAll(draft, commands, CLAUDE);
    if (!applied.ok) {
      throw new Error(applied.error.message);
    }
    expect(lintAfter).toStrictEqual(lint(applied.snapshot, { evidence, now: CLOCK }));
    expect(lintAfter).toContainEqual(
      expect.objectContaining({ rule: 'stage-without-intended-outcome', targetId: stageId }),
    );
    expect(lintAfter).toContainEqual(
      expect.objectContaining({ rule: 'element-without-owner', targetId: elementId }),
    );

    // Nothing but the suggestions table changed.
    expect(await blueprint()).toStrictEqual(before);
  });

  it('for a new journey in the seed service, with the name trimmed', async () => {
    const before = await blueprint();
    const response = await file({
      client: 'claude-desktop',
      target: { newJourney: { serviceId: setup.serviceId, name: '  Coming home  ' } },
      commands: ARRIVE_HOME,
    });
    expect(response.status).toBe(201);
    const { suggestion, ids, lintAfter } = response.body as FileSuggestionResponse;

    // The journey gets its id now, but exists only once the suggestion is accepted.
    const { journeyId } = suggestion;
    expect(isId(journeyId)).toBe(true);
    expect(before.state.state.journeys[journeyId]).toBeUndefined();
    expect(suggestion.target).toStrictEqual({
      kind: 'newJourney',
      serviceId: setup.serviceId,
      name: 'Coming home',
    });
    expect(suggestion.source).toStrictEqual({ kind: 'assistant', client: 'claude-desktop' });
    expect(suggestion).not.toHaveProperty('sourceText');
    expect(Object.keys(ids).sort()).toStrictEqual(['$arrive', '$family', '$unpack']);
    expect(suggestion.summary).toStrictEqual([
      "Add the stage 'Arrive home'",
      "Add the person lane 'Family'",
      "Add 'Unpack the bags' in Family, Arrive home",
    ]);

    const base = emptySnapshot({
      id: journeyId,
      serviceId: setup.serviceId,
      name: 'Coming home',
      stageIds: [],
      laneIds: [],
      gapThreshold: 3,
    });
    const applied = applyAll(base, suggestion.commands, CLAUDE);
    if (!applied.ok) {
      throw new Error(applied.error.message);
    }
    expect(applied.snapshot.journey.stageIds).toStrictEqual([ids.$arrive]);
    expect(applied.snapshot.journey.laneIds).toStrictEqual([ids.$family]);
    expect(Object.keys(applied.snapshot.elements)).toStrictEqual([ids.$unpack]);
    expect(lintAfter).toStrictEqual(lint(applied.snapshot, { evidence: {}, now: CLOCK }));
    expect(lintAfter.length).toBeGreaterThan(0);

    expect(await blueprint()).toStrictEqual(before);
  });

  it('keeps a sourceText of exactly 200,000 characters, and an empty one', async () => {
    const longest = 'a'.repeat(MAX_SOURCE_TEXT_LENGTH);
    expect((await fileValid({ sourceText: longest })).suggestion.sourceText).toBe(longest);
    expect((await fileValid({ sourceText: '' })).suggestion.sourceText).toBe('');
  });

  it('accepts a client of 1 and of 64 characters', async () => {
    expect((await fileValid({ client: 'x' })).suggestion.source).toStrictEqual({
      kind: 'assistant',
      client: 'x',
    });
    const longest = 'c'.repeat(64);
    expect((await fileValid({ client: longest })).suggestion.source).toStrictEqual({
      kind: 'assistant',
      client: longest,
    });
  });
});

describe('POST /api/suggestions turns down what it cannot file', () => {
  /** Checks a request filed nothing and changed nothing. */
  async function expectNothingFiled(before: Awaited<ReturnType<typeof blueprint>>): Promise<void> {
    expect(setup.store.listSuggestions()).toStrictEqual([]);
    expect(setup.store.suggestionsRev()).toBe(0);
    expect(await blueprint()).toStrictEqual(before);
  }

  it('422 INVALID_SUGGESTION with every issue, placeholders named as sent', async () => {
    const before = await blueprint();
    const commands = [
      { type: 'addStage', stage: { id: '$assess', name: 'Assess' } },
      {
        type: 'addElement',
        element: {
          id: '$call',
          title: 'Call the family',
          type: 'action',
          stageId: '$return',
          laneId: setup.lanes.frontstage,
        },
      },
      { type: 'linkElements', link: { id: '$link', from: '$call', to: '$assess', kind: 'flow' } },
    ];
    const response = await file(fileBody({ commands }));
    expect(response.status).toBe(422);
    const error = errorOf(response.body);
    expect(error.code).toBe('INVALID_SUGGESTION');
    expect(error.message).toBe(
      'The suggestion has 2 problems, so nothing was filed. Fix them and send it again.',
    );
    expect(error).not.toHaveProperty('index');

    // Exactly what the model says about these commands, whatever ids it would have minted.
    let minted = 0;
    const resolved = resolveDraft(draftOf(setup.frailty), commands, {
      newId: () => fixtureId(9000 + (minted += 1)),
      now: CLOCK,
      actor: CLAUDE,
    });
    if (resolved.ok) {
      throw new Error('Expected the draft to have problems.');
    }
    expect(error.issues).toStrictEqual(resolved.issues);
    const issues = defined(error.issues, 'the issues');
    expect(issues.map(({ index, path, code }) => ({ index, path, code }))).toStrictEqual([
      { index: 1, path: 'element.stageId', code: 'UNKNOWN_PLACEHOLDER' },
      { index: 2, path: 'link.to', code: 'WRONG_PLACEHOLDER_KIND' },
    ]);
    expect(issues[0]?.message).toContain('"$return"');
    expect(issues[0]?.message).toMatch(/^Command 2 \(addElement "Call the family"\)/);
    expect(issues[1]?.message).toContain('"$assess"');
    await expectNothingFiled(before);
  });

  it('422 INVALID_SUGGESTION says "1 problem" for one, and covers each pass', async () => {
    const before = await blueprint();
    const evidence = {
      type: 'addEvidence',
      evidence: {
        id: fixtureId(800),
        attachedTo: setup.lanes.person,
        strength: 'tested',
        summary: 'A trial.',
        source: 'Ward',
        addedBy: LOCAL_USER,
        addedAt: CLOCK,
      },
    };
    const cases: [string, unknown[], string][] = [
      ['a record command', [evidence], 'NOT_ALLOWED'],
      ['no commands', [], 'EMPTY'],
      ['an unknown type', [{ type: 'paintItBlue' }], 'INVALID_DRAFT'],
      [
        'a stage that does not exist',
        [{ type: 'renameStage', stageId: fixtureId(801), name: 'X' }],
        'NOT_FOUND',
      ],
    ];
    for (const [what, commands, code] of cases) {
      const response = await file(fileBody({ commands }));
      expect(response.status, what).toBe(422);
      const error = errorOf(response.body);
      expect(error.code, what).toBe('INVALID_SUGGESTION');
      expect(error.message, what).toBe(
        'The suggestion has 1 problem, so nothing was filed. Fix it and send it again.',
      );
      expect(
        error.issues?.map((issue) => issue.code),
        what,
      ).toStrictEqual([code]);
    }
    await expectNothingFiled(before);
  });

  it('422 NOT_FOUND for a journey or a service that does not exist', async () => {
    const before = await blueprint();
    const missing = fixtureId(802);
    // `constructor` is on every object's prototype; it must not count as a journey.
    for (const journeyId of [missing, 'constructor', '__proto__', '']) {
      const response = await file(fileBody({ target: { journeyId } }));
      expect(response.status, journeyId).toBe(422);
      expect(errorOf(response.body).code).toBe('NOT_FOUND');
      expect(errorOf(response.body).message).toContain(
        `There is no journey with the id ${journeyId}.`,
      );
    }
    const service = await file(
      fileBody({
        target: { newJourney: { serviceId: missing, name: 'Coming home' } },
        commands: ARRIVE_HOME,
      }),
    );
    expect(service.status).toBe(422);
    expect(errorOf(service.body).code).toBe('NOT_FOUND');
    expect(errorOf(service.body).message).toContain(`There is no service with the id ${missing}`);
    await expectNothingFiled(before);
  });

  it.each<[string, unknown]>([
    ['a list', []],
    ['null', null],
    ['a string', 'suggest this'],
    ['a key it does not use', { ...{ client: 'claude-code', commands: [] }, target: {}, extra: 1 }],
    ['no client', { target: { journeyId: fixtureId(1) }, commands: [] }],
    ['a client that is a number', { client: 7, target: { journeyId: fixtureId(1) }, commands: [] }],
    ['an empty client', { client: '', target: { journeyId: fixtureId(1) }, commands: [] }],
    [
      'a client of 65 characters',
      { client: 'c'.repeat(65), target: { journeyId: fixtureId(1) }, commands: [] },
    ],
    ['no target', { client: 'claude-code', commands: [] }],
    ['a target that is a string', { client: 'claude-code', target: fixtureId(1), commands: [] }],
    ['an empty target', { client: 'claude-code', target: {}, commands: [] }],
    [
      'a target with both kinds',
      {
        client: 'claude-code',
        target: { journeyId: fixtureId(1), newJourney: { serviceId: fixtureId(2), name: 'X' } },
        commands: [],
      },
    ],
    [
      'a journeyId that is a number',
      { client: 'claude-code', target: { journeyId: 7 }, commands: [] },
    ],
    [
      'a new journey with another key',
      {
        client: 'claude-code',
        target: { newJourney: { serviceId: fixtureId(2), name: 'X', audience: 'Y' } },
        commands: [],
      },
    ],
    [
      'a new journey without a service',
      { client: 'claude-code', target: { newJourney: { name: 'X' } }, commands: [] },
    ],
    ['no commands', { client: 'claude-code', target: { journeyId: fixtureId(1) } }],
    [
      'commands that are not a list',
      {
        client: 'claude-code',
        target: { journeyId: fixtureId(1) },
        commands: { type: 'addStage' },
      },
    ],
    [
      'a sourceText that is not text',
      { client: 'claude-code', target: { journeyId: fixtureId(1) }, commands: [], sourceText: 7 },
    ],
  ])('400 BAD_REQUEST for a body with %s, saying the shape', async (_, body) => {
    const before = await blueprint();
    const response = await file(body);
    expect(response.status).toBe(400);
    const error = errorOf(response.body);
    expect(error.code).toBe('BAD_REQUEST');
    expect(error.message).toMatch(/client|target|commands|sourceText/);
    await expectNothingFiled(before);
  });

  it('400 BAD_REQUEST for a new journey with a blank name', async () => {
    const before = await blueprint();
    for (const name of ['', '   ', 7]) {
      const response = await file(
        fileBody({
          target: { newJourney: { serviceId: setup.serviceId, name } },
          commands: ARRIVE_HOME,
        }),
      );
      expect(response.status, String(name)).toBe(400);
      expect(errorOf(response.body)).toStrictEqual({
        code: 'BAD_REQUEST',
        message:
          "target.newJourney.name must be the new journey's name, and it can't be blank. " +
          'Give it a short name, such as "Hospital discharge".',
      });
    }
    await expectNothingFiled(before);
  });

  it('400 BAD_REQUEST for a sourceText over 200,000 characters', async () => {
    const before = await blueprint();
    const response = await file(fileBody({ sourceText: 'a'.repeat(MAX_SOURCE_TEXT_LENGTH + 1) }));
    expect(response.status).toBe(400);
    expect(errorOf(response.body)).toStrictEqual({
      code: 'BAD_REQUEST',
      message:
        'sourceText can be at most 200,000 characters, and this one has 200,001. ' +
        'Send the part the suggestion comes from.',
    });
    await expectNothingFiled(before);
  });

  it('400 for a body that is not JSON, 415 for one not sent as JSON, 413 over 1 MiB', async () => {
    const before = await blueprint();
    const broken = await fetch(`${setup.url}/api/suggestions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"client": "claude-code", "commands": [',
    });
    expect(broken.status).toBe(400);
    expect(errorOf(await broken.json()).code).toBe('BAD_REQUEST');

    const text = await fetch(`${setup.url}/api/suggestions`, {
      method: 'POST',
      body: JSON.stringify(fileBody()),
    });
    expect(text.status).toBe(415);
    expect(errorOf(await text.json()).code).toBe('UNSUPPORTED_MEDIA_TYPE');

    const large = await file(fileBody({ sourceText: 'x'.repeat(MAX_BODY_BYTES) }));
    expect(large.status).toBe(413);
    expect(errorOf(large.body).code).toBe('PAYLOAD_TOO_LARGE');
    await expectNothingFiled(before);
  });

  it('403 for a foreign Origin, as for every write', async () => {
    const before = await blueprint();
    const response = await postJson(`${setup.url}/api/suggestions`, fileBody(), {
      Origin: 'https://evil.example',
    });
    expect(response.status).toBe(403);
    expect(errorOf(response.body).code).toBe('FORBIDDEN');
    await expectNothingFiled(before);
  });
});

describe('GET /api/suggestions', () => {
  async function list(query = ''): Promise<SuggestionListResponse> {
    const { status, body } = await getJson(`${setup.url}/api/suggestions${query}`);
    expect(status).toBe(200);
    return body as SuggestionListResponse;
  }

  it('gives rev 0 and no suggestions when there are none', async () => {
    expect(await list()).toStrictEqual({ rev: 0, suggestions: [] });
  });

  it('lists newest first, filters by status and journey, and gives the rev', async () => {
    clock = '2026-10-18T09:00:00.000Z';
    const first = (await fileValid()).suggestion;
    clock = '2026-10-18T10:00:00.000Z';
    const second = (
      await fileValid({
        target: { newJourney: { serviceId: setup.serviceId, name: 'Coming home' } },
        commands: ARRIVE_HOME,
      })
    ).suggestion;
    clock = '2026-10-18T11:00:00.000Z';
    const third = (await fileValid()).suggestion;
    expect((await reject(first.id)).status).toBe(200);
    const rejected = { ...first, status: 'rejected' };

    expect(await list()).toStrictEqual({ rev: 4, suggestions: [third, second, rejected] });
    expect(await list('?status=')).toStrictEqual({
      rev: 4,
      suggestions: [third, second, rejected],
    });
    expect(await list('?status=pending')).toStrictEqual({ rev: 4, suggestions: [third, second] });
    expect(await list('?status=rejected')).toStrictEqual({ rev: 4, suggestions: [rejected] });
    expect(await list('?status=accepted')).toStrictEqual({ rev: 4, suggestions: [] });
    expect(await list(`?journeyId=${setup.frailty}`)).toStrictEqual({
      rev: 4,
      suggestions: [third, rejected],
    });
    expect(await list(`?status=pending&journeyId=${second.journeyId}`)).toStrictEqual({
      rev: 4,
      suggestions: [second],
    });
    expect(await list(`?journeyId=${setup.medicines}`)).toStrictEqual({ rev: 4, suggestions: [] });
    expect(await list('?journeyId=')).toStrictEqual(await list());
  });

  it.each(['open', 'Pending', 'all', 'pending,rejected'])(
    '400 BAD_REQUEST for status=%s',
    async (status) => {
      const response = await fetch(`${setup.url}/api/suggestions?status=${status}`);
      expect(response.status).toBe(400);
      const error = errorOf(await response.json());
      expect(error.code).toBe('BAD_REQUEST');
      expect(error.message).toContain('status must be pending, accepted, partly or rejected');
    },
  );

  it('answers HEAD with the headers only', async () => {
    const response = await rawRequest(setup.server.port, {
      method: 'HEAD',
      path: '/api/suggestions',
    });
    expect(response.status).toBe(200);
    expect(response.body).toBe('');
    expect(response.headers['content-type']).toBe('application/json; charset=utf-8');
  });
});

describe('GET /api/suggestions/:id', () => {
  it('gives the suggestion', async () => {
    const { suggestion } = await fileValid();
    const { status, body } = await getJson(`${setup.url}/api/suggestions/${suggestion.id}`);
    expect(status).toBe(200);
    expect(body).toStrictEqual({ suggestion } satisfies SuggestionResponse);
  });

  it('404 NOT_FOUND for an unknown id; 404 NO_ROUTE without one', async () => {
    const missing = fixtureId(803);
    const response = await getJson(`${setup.url}/api/suggestions/${missing}`);
    expect(response.status).toBe(404);
    expect(errorOf(response.body)).toStrictEqual({
      code: 'NOT_FOUND',
      message: `There is no suggestion with the id ${missing}. Check the id and try again.`,
    });
    for (const path of ['/api/suggestions/', `/api/suggestions/${missing}/more`]) {
      const route = await getJson(`${setup.url}${path}`);
      expect(route.status, path).toBe(404);
      expect(errorOf(route.body).code).toBe('NO_ROUTE');
    }
  });

  it('405 METHOD_NOT_ALLOWED for the wrong method, with Allow', async () => {
    const { suggestion } = await fileValid();
    const cases: [string, string, string][] = [
      ['DELETE', '/api/suggestions', 'GET, HEAD, POST'],
      ['POST', `/api/suggestions/${suggestion.id}`, 'GET, HEAD'],
      ['GET', `/api/suggestions/${suggestion.id}/accept`, 'POST'],
      ['GET', `/api/suggestions/${suggestion.id}/reject`, 'POST'],
    ];
    for (const [method, path, allow] of cases) {
      const response = await rawRequest(setup.server.port, { method, path });
      expect(response.status, `${method} ${path}`).toBe(405);
      expect(response.headers.allow).toBe(allow);
      expect(errorOf(JSON.parse(response.body)).code).toBe('METHOD_NOT_ALLOWED');
    }
  });
});

describe('POST /api/suggestions/:id/accept', () => {
  it('applies every line as one change by the local user, with the suggestion as its source', async () => {
    const { suggestion } = await fileValid();
    const base = draftOf(setup.frailty);
    const response = await accept(suggestion.id, { lines: [1, 0] });
    expect(response.status).toBe(200);
    const body = response.body as AcceptSuggestionResponse;
    expect(body.suggestion).toStrictEqual({ ...suggestion, status: 'accepted' });
    const [stage, element] = [
      defined(suggestion.commands[0], 'the first command'),
      defined(suggestion.commands[1], 'the second command'),
    ];
    if (stage.type !== 'addStage' || element.type !== 'addElement') {
      throw new Error('Expected addStage then addElement.');
    }
    const write: WriteResponse = {
      seq: setup.entries + 1,
      journeyId: setup.frailty,
      kind: 'do',
      events: [
        { type: 'added', entity: 'stage', id: stage.stage.id },
        { type: 'added', entity: 'element', id: element.element.id },
      ],
      undo: { canUndo: true, canRedo: false },
    };
    expect(body.writes).toStrictEqual([write]);

    const entry = setup.store.readLog().at(-1);
    expect(entry).toMatchObject({
      seq: setup.entries + 1,
      journeyId: setup.frailty,
      kind: 'do',
      actor: LOCAL_USER,
      at: CLOCK,
      commands: suggestion.commands,
      source: { kind: 'suggestion', suggestionId: suggestion.id },
    });
    const applied = applyAll(base, suggestion.commands, LOCAL_USER);
    if (!applied.ok) {
      throw new Error(applied.error.message);
    }
    expect((await getState()).state.journeys[setup.frailty]?.draft).toStrictEqual(applied.snapshot);
  });

  it('applies only the ticked lines, as partly accepted', async () => {
    const { suggestion } = await fileValid();
    const response = await accept(suggestion.id, { lines: [0] });
    expect(response.status).toBe(200);
    const body = response.body as AcceptSuggestionResponse;
    expect(body.suggestion.status).toBe('partly');
    expect(body.writes).toHaveLength(1);
    expect(setup.store.readLog().at(-1)?.commands).toStrictEqual([suggestion.commands[0]]);
  });

  it('creates a new journey first: two writes, the workspace one with no undo state', async () => {
    const { suggestion, ids } = await fileValid({
      target: { newJourney: { serviceId: setup.serviceId, name: 'Coming home' } },
      commands: ARRIVE_HOME,
    });
    const response = await accept(suggestion.id, { lines: [0, 1, 2] }, { Origin: DEV_ORIGIN });
    expect(response.status).toBe(200);
    const body = response.body as AcceptSuggestionResponse;
    expect(body.suggestion.status).toBe('accepted');
    expect(body.writes).toStrictEqual([
      {
        seq: setup.entries + 1,
        journeyId: null,
        kind: 'do',
        events: [{ type: 'added', entity: 'journey', id: suggestion.journeyId }],
        undo: null,
      },
      {
        seq: setup.entries + 2,
        journeyId: suggestion.journeyId,
        kind: 'do',
        events: [
          { type: 'added', entity: 'stage', id: defined(ids.$arrive, 'the stage id') },
          { type: 'added', entity: 'lane', id: defined(ids.$family, 'the lane id') },
          { type: 'added', entity: 'element', id: defined(ids.$unpack, 'the element id') },
        ],
        undo: { canUndo: true, canRedo: false },
      },
    ] satisfies WriteResponse[]);
    const journey = (await getState()).state.journeys[suggestion.journeyId];
    expect(journey?.draft.journey.name).toBe('Coming home');
    expect(journey?.draft.journey.stageIds).toStrictEqual([ids.$arrive]);
  });

  it('409 NOT_PENDING once it has been decided', async () => {
    const { suggestion } = await fileValid();
    expect((await accept(suggestion.id, { lines: [0, 1] })).status).toBe(200);
    const entries = setup.store.readLog().length;
    const again = await accept(suggestion.id, { lines: [0, 1] });
    expect(again.status).toBe(409);
    expect(errorOf(again.body)).toStrictEqual({
      code: 'NOT_PENDING',
      message: 'This suggestion was already accepted.',
    });
    const rejected = await reject(suggestion.id);
    expect(rejected.status).toBe(409);
    expect(errorOf(rejected.body).code).toBe('NOT_PENDING');
    expect(setup.store.readLog()).toHaveLength(entries);
  });

  it("422 with the store's code, message and index for lines it can't accept", async () => {
    const { suggestion } = await fileValid();
    const before = await blueprint();
    const cases: [unknown[], string][] = [
      [[], 'INVALID_COMMAND'],
      [[2], 'INVALID_COMMAND'],
      [['0'], 'INVALID_COMMAND'],
      [[0, 0], 'INVALID_COMMAND'],
    ];
    for (const [lines, code] of cases) {
      const response = await accept(suggestion.id, { lines });
      expect(response.status, JSON.stringify(lines)).toBe(422);
      expect(errorOf(response.body).code).toBe(code);
    }
    // The element's line needs the stage's: alone it can't apply, and the error says which line.
    const alone = await accept(suggestion.id, { lines: [1] });
    expect(alone.status).toBe(422);
    const error = errorOf(alone.body);
    expect(error.code).toBe('NOT_FOUND');
    expect(error.index).toBe(1);
    expect(error.message).toMatch(/^Line 2 \('Add 'Call the family' in Frontstage, Settle in'\)/);

    const missing = await accept(fixtureId(804), { lines: [0] });
    expect(missing.status).toBe(422);
    expect(errorOf(missing.body).code).toBe('NOT_FOUND');

    expect(await blueprint()).toStrictEqual(before);
    expect(setup.store.getSuggestion(suggestion.id)?.status).toBe('pending');
  });

  it.each<[string, unknown]>([
    ['a list', [0]],
    ['null', null],
    ['no lines', {}],
    ['lines that are not a list', { lines: 0 }],
    ['a key it does not use', { lines: [0], note: 'all good' }],
  ])('400 BAD_REQUEST for a body with %s', async (_, body) => {
    const { suggestion } = await fileValid();
    const before = await blueprint();
    const response = await accept(suggestion.id, body);
    expect(response.status).toBe(400);
    expect(errorOf(response.body).code).toBe('BAD_REQUEST');
    expect(errorOf(response.body).message).toContain('"lines"');
    expect(await blueprint()).toStrictEqual(before);
  });

  it('413 PAYLOAD_TOO_LARGE for a body over 1 MiB', async () => {
    const { suggestion } = await fileValid();
    const response = await accept(suggestion.id, {
      lines: [0],
      padding: 'x'.repeat(MAX_BODY_BYTES),
    });
    expect(response.status).toBe(413);
    expect(setup.store.getSuggestion(suggestion.id)?.status).toBe('pending');
  });
});

describe('POST /api/suggestions/:id/reject', () => {
  it('rejects it and writes nothing else, with no body or {}', async () => {
    const first = (await fileValid()).suggestion;
    const second = (await fileValid()).suggestion;
    const before = await blueprint();

    const response = await reject(first.id);
    expect(response.status).toBe(200);
    expect(response.body).toStrictEqual({
      suggestion: { ...first, status: 'rejected' },
    } satisfies SuggestionResponse);

    const empty = await postJson(
      `${setup.url}/api/suggestions/${second.id}/reject`,
      {},
      {
        Origin: setup.origin,
      },
    );
    expect(empty.status).toBe(200);
    expect((empty.body as SuggestionResponse).suggestion.status).toBe('rejected');
    expect(await blueprint()).toStrictEqual(before);
    expect(setup.store.suggestionsRev()).toBe(4);
  });

  it.each<[string, unknown]>([
    ['a key', { reason: 'not now' }],
    ['a list', []],
    ['null', null],
  ])('400 BAD_REQUEST for a body with %s', async (_, body) => {
    const { suggestion } = await fileValid();
    const response = await postJson(`${setup.url}/api/suggestions/${suggestion.id}/reject`, body, {
      Origin: setup.origin,
    });
    expect(response.status).toBe(400);
    expect(errorOf(response.body).code).toBe('BAD_REQUEST');
    expect(setup.store.getSuggestion(suggestion.id)?.status).toBe('pending');
  });

  it('422 NOT_FOUND for an unknown suggestion', async () => {
    const response = await reject(fixtureId(805));
    expect(response.status).toBe(422);
    expect(errorOf(response.body).code).toBe('NOT_FOUND');
  });
});

describe('only the app accepts or rejects (MCP contract 5.4)', () => {
  const appMessage = (port: number): string =>
    `Suggestions are accepted or rejected in the app. Open http://127.0.0.1:${port}/ and use ` +
    'the Suggestions panel.';

  it('403 FORBIDDEN without an Origin, writing nothing; filing needs none', async () => {
    // Filing with no Origin works: it's how the MCP server calls it.
    const { suggestion } = await fileValid();
    const before = await blueprint();
    const rev = setup.store.suggestionsRev();

    const accepted = await accept(suggestion.id, { lines: [0, 1] }, {});
    expect(accepted.status).toBe(403);
    expect(errorOf(accepted.body)).toStrictEqual({
      code: 'FORBIDDEN',
      message: appMessage(setup.server.port),
    });
    const rejected = await reject(suggestion.id, {});
    expect(rejected.status).toBe(403);
    expect(errorOf(rejected.body)).toStrictEqual({
      code: 'FORBIDDEN',
      message: appMessage(setup.server.port),
    });
    // Even a body that would be wrong gets the Origin answer first.
    expect((await accept(suggestion.id, 'junk', {})).status).toBe(403);

    expect(await blueprint()).toStrictEqual(before);
    expect(setup.store.suggestionsRev()).toBe(rev);
    expect(setup.store.getSuggestion(suggestion.id)?.status).toBe('pending');
  });

  it('403 FORBIDDEN for a foreign Origin, as for every write', async () => {
    const { suggestion } = await fileValid();
    const before = await blueprint();
    for (const origin of [
      'https://evil.example',
      'null',
      `https://127.0.0.1:${setup.server.port}`,
    ]) {
      const accepted = await accept(suggestion.id, { lines: [0] }, { Origin: origin });
      expect(accepted.status, origin).toBe(403);
      expect(errorOf(accepted.body).message).toContain("doesn't take requests from pages at");
      expect((await reject(suggestion.id, { Origin: origin })).status, origin).toBe(403);
    }
    expect(await blueprint()).toStrictEqual(before);
    expect(setup.store.getSuggestion(suggestion.id)?.status).toBe('pending');
  });

  it("works with each of the app's origins", async () => {
    const { port } = setup.server;
    const origins = [
      `http://127.0.0.1:${port}`,
      `http://localhost:${port}`,
      `http://[::1]:${port}`,
      DEV_ORIGIN,
    ];
    for (const origin of origins) {
      const { suggestion } = await fileValid();
      expect((await reject(suggestion.id, { Origin: origin })).status, origin).toBe(200);
    }
    for (const origin of origins) {
      const { suggestion } = await fileValid();
      expect((await accept(suggestion.id, { lines: [0] }, { Origin: origin })).status, origin).toBe(
        200,
      );
    }
  });
});
