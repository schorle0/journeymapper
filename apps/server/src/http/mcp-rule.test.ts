import fc from 'fast-check';
import {
  BLUEPRINT_COMMAND_TYPES,
  emptySnapshot,
  RECORD_COMMAND_TYPES,
  WORKSPACE_COMMAND_TYPES,
} from '@journeymapper/model';
import type { Actor, Command, Id, JourneySnapshot, LaneKind } from '@journeymapper/model';
import { arbIntents, fixtureId, runIntents } from '@journeymapper/model/testing';
import type { Intent, IntentStep } from '@journeymapper/model/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadSeed } from '../seed/load.js';
import { BlueprintStore } from '../store/index.js';
import type { StateResponse } from './routes.js';
import { startServer } from './server.js';
import type { RunningServer } from './server.js';
import type { FileSuggestionResponse } from './suggestions.js';
import { getJson, postJson } from './testing.js';

// The MCP rule (MCP contract 6, part 2): a command that arrives through MCP never changes the
// draft or the official version directly; it becomes a suggestion. The MCP server can only file
// suggestions, so this file checks, through HTTP, that filing any suggestion (valid, invalid or
// randomly generated) leaves `GET /api/state` exactly as it was and the log's last seq unchanged,
// every time. Accepting from the app afterwards does change the draft, which shows these checks
// can see a change.

const NOW = '2026-10-17T12:00:00.000Z';
const CLOCK = '2026-10-18T09:30:00.000Z';
const CLAUDE: Actor = { kind: 'assistant', client: 'claude-code' };

/** Each property must finish within a minute, even on a busy machine. */
const PROPERTY_TIMEOUT_MS = 60_000;
const NUM_RUNS = 50;
/** The longest suggestion the generator makes, in intents. */
const MAX_INTENTS = 12;

let store: BlueprintStore;
let server: RunningServer;
let serviceId: Id;
let frailty: Id;
let lanes: Record<LaneKind, Id>;
/** The blueprint before anything was filed: what every check compares with. */
let before: { state: StateResponse; lastSeq: number | undefined; entries: number };

function defined<T>(value: T | undefined, what: string): T {
  if (value === undefined) {
    throw new Error(`Expected ${what}.`);
  }
  return value;
}

async function getState(): Promise<StateResponse> {
  const { status, body } = await getJson(`${server.url}/api/state`);
  expect(status).toBe(200);
  return body as StateResponse;
}

/** The blueprint as the API and the log show it now. */
async function blueprint(): Promise<typeof before> {
  const log = store.readLog();
  return { state: await getState(), lastSeq: log.at(-1)?.seq, entries: log.length };
}

/** Files through HTTP as the MCP server does: JSON, no Origin. */
function file(body: unknown): Promise<{ status: number; body: unknown }> {
  return postJson(`${server.url}/api/suggestions`, body);
}

beforeAll(async () => {
  store = BlueprintStore.open(':memory:');
  const loaded = loadSeed(store, { now: NOW });
  if (!loaded.ok) {
    throw new Error(loaded.error.message);
  }
  serviceId = loaded.value.serviceId;
  frailty = defined(loaded.value.journeyIds.frailty, 'the frailty journey');
  lanes = Object.fromEntries(
    Object.values(defined(store.getJourney(frailty), 'the journey').draft.lanes).map((lane) => [
      lane.kind,
      lane.id,
    ]),
  ) as Record<LaneKind, Id>;
  server = await startServer({ store, port: 0, now: () => CLOCK });
  before = await blueprint();
});

afterAll(async () => {
  await server.close();
  store.close();
});

// --- Turning a random run into draft commands --------------------------------------------------

type Obj = Record<string, unknown>;

function asObj(value: unknown): Obj {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Expected an object.');
  }
  return value as Obj;
}

/** The field holding the entity a command creates, for the commands that create one. */
const CREATED_FIELD: Partial<Record<Command['type'], string>> = {
  addStage: 'stage',
  addLane: 'lane',
  addElement: 'element',
  linkElements: 'link',
  addOutcome: 'outcome',
  addDetailPage: 'page',
  addHardLimit: 'hardLimit',
  setPurpose: 'purpose',
};

/** Replaces every string found in `map`, at any depth, except under `freshness`. */
function replaceIds(value: unknown, map: ReadonlyMap<string, string>): unknown {
  if (typeof value === 'string') {
    return map.get(value) ?? value;
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => replaceIds(item, map));
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        key === 'freshness' ? item : replaceIds(item, map),
      ]),
    );
  }
  return value;
}

/**
 * The successful steps of a run as Claude would write them: each created id becomes a
 * placeholder, and every later use of that id the same placeholder. `setPurpose` on a journey
 * that has a purpose leaves its id out, which means the existing one (R2).
 */
function toDrafts(steps: readonly IntentStep[]): Obj[] {
  const toPlaceholder = new Map<Id, string>();
  return steps
    .filter((step) => step.result.ok)
    .map((step, index) => {
      const { command, before: snapshot } = step;
      const draft = { ...asObj(replaceIds(command, toPlaceholder)) };
      const field = CREATED_FIELD[command.type];
      if (field !== undefined) {
        const entity = { ...asObj(draft[field]) };
        const id = asObj(asObj(command)[field]).id;
        if (typeof id !== 'string') {
          throw new Error(`${command.type} has no created id.`);
        }
        if (command.type === 'setPurpose' && snapshot.purpose?.id === id) {
          delete entity.id;
        } else {
          const placeholder = `$c${index}`;
          toPlaceholder.set(id, placeholder);
          entity.id = placeholder;
        }
        draft[field] = entity;
      }
      return draft;
    });
}

// --- What is filed -----------------------------------------------------------------------------

/** One filing: a valid suggestion, or one broken in some way. */
type Filing =
  | { kind: 'draft'; intents: Intent[]; sourceText: string | null }
  | { kind: 'newJourney'; intents: Intent[]; name: string }
  | { kind: 'junkCommands'; intents: Intent[]; junk: unknown[]; at: number }
  | { kind: 'junkTarget'; intents: Intent[]; target: unknown }
  | { kind: 'missingTarget'; intents: Intent[]; newJourney: boolean }
  | { kind: 'junkBody'; body: unknown };

const ALL_COMMAND_TYPES: readonly string[] = [
  ...BLUEPRINT_COMMAND_TYPES,
  ...RECORD_COMMAND_TYPES,
  ...WORKSPACE_COMMAND_TYPES,
];

/** Junk that looks a little like a command, or nothing like one. */
const arbJunkCommand: fc.Arbitrary<unknown> = fc.oneof(
  fc.jsonValue(),
  fc.record(
    {
      type: fc.oneof(fc.constantFrom(...ALL_COMMAND_TYPES), fc.string()),
      stageId: fc.oneof(fc.string(), fc.constant('$nowhere'), fc.constant(fixtureId(1))),
      name: fc.jsonValue(),
      element: fc.jsonValue(),
    },
    { requiredKeys: ['type'] },
  ),
);

const arbFilingIntents = arbIntents({ minLength: 1, maxLength: MAX_INTENTS });

const arbFiling: fc.Arbitrary<Filing> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant<'draft'>('draft'),
      intents: arbFilingIntents,
      sourceText: fc.option(fc.string({ maxLength: 40 })),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'newJourney'>('newJourney'),
      intents: arbFilingIntents,
      name: fc.string({ maxLength: 12 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'junkCommands'>('junkCommands'),
      intents: arbFilingIntents,
      junk: fc.array(arbJunkCommand, { minLength: 1, maxLength: 3 }),
      at: fc.nat({ max: MAX_INTENTS }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant<'junkTarget'>('junkTarget'),
      intents: arbFilingIntents,
      target: fc.jsonValue(),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant<'missingTarget'>('missingTarget'),
      intents: arbFilingIntents,
      newJourney: fc.boolean(),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant<'junkBody'>('junkBody'), body: fc.jsonValue() }),
  },
);

/** The draft commands a random run gives, against the seed journey or an empty new one. */
function draftsFor(intents: readonly Intent[], newJourney: boolean): Obj[] {
  const base: JourneySnapshot = newJourney
    ? emptySnapshot({
        id: fixtureId(990),
        serviceId,
        name: 'New',
        stageIds: [],
        laneIds: [],
        gapThreshold: 3,
      })
    : defined(store.getJourney(frailty), 'the journey').draft;
  return toDrafts(runIntents(base, intents, CLAUDE));
}

/** The request body for a filing. */
function bodyOf(filing: Filing): unknown {
  switch (filing.kind) {
    case 'draft':
      return {
        client: 'claude-code',
        target: { journeyId: frailty },
        commands: draftsFor(filing.intents, false),
        ...(filing.sourceText === null ? {} : { sourceText: filing.sourceText }),
      };
    case 'newJourney':
      return {
        client: 'claude-desktop',
        target: { newJourney: { serviceId, name: filing.name } },
        commands: draftsFor(filing.intents, true),
      };
    case 'junkCommands': {
      const commands: unknown[] = draftsFor(filing.intents, false);
      commands.splice(filing.at % (commands.length + 1), 0, ...filing.junk);
      return { client: 'claude-code', target: { journeyId: frailty }, commands };
    }
    case 'junkTarget':
      return {
        client: 'claude-code',
        target: filing.target,
        commands: draftsFor(filing.intents, false),
      };
    case 'missingTarget':
      return {
        client: 'claude-code',
        target: filing.newJourney
          ? { newJourney: { serviceId: fixtureId(991), name: 'Nowhere' } }
          : { journeyId: fixtureId(992) },
        commands: draftsFor(filing.intents, filing.newJourney),
      };
    case 'junkBody':
      return filing.body;
  }
}

// --- The checks --------------------------------------------------------------------------------

describe('the MCP rule, part 2: filing changes nothing but the suggestions table', () => {
  it('for valid suggestions, bad shapes, bad draft commands and unknown targets', async () => {
    const stage = { type: 'addStage', stage: { id: '$settle', name: 'Settle in' } };
    const element = {
      type: 'addElement',
      element: {
        id: '$call',
        title: 'Call the family',
        type: 'action',
        stageId: '$settle',
        laneId: lanes.frontstage,
      },
    };
    const cases: [string, unknown, number][] = [
      [
        'a valid draft for the seed journey',
        { client: 'claude-code', target: { journeyId: frailty }, commands: [stage, element] },
        201,
      ],
      [
        'a valid new journey',
        {
          client: 'claude-desktop',
          target: { newJourney: { serviceId, name: 'Coming home' } },
          commands: [stage],
          sourceText: 'She goes home on Friday.',
        },
        201,
      ],
      ['a body that is not an object', ['addStage'], 400],
      [
        'commands that are not a list',
        { client: 'claude-code', target: { journeyId: frailty }, commands: stage },
        400,
      ],
      [
        'a key the server does not use',
        { client: 'claude-code', target: { journeyId: frailty }, commands: [stage], apply: true },
        400,
      ],
      [
        'draft commands with problems',
        { client: 'claude-code', target: { journeyId: frailty }, commands: [element] },
        422,
      ],
      [
        'a record command',
        {
          client: 'claude-code',
          target: { journeyId: frailty },
          commands: [{ type: 'addMetric', metric: { id: fixtureId(993) } }],
        },
        422,
      ],
      [
        'a workspace command',
        {
          client: 'claude-code',
          target: { journeyId: frailty },
          commands: [{ type: 'createService', service: { id: fixtureId(994), name: 'X' } }],
        },
        422,
      ],
      [
        'an unknown journey',
        { client: 'claude-code', target: { journeyId: fixtureId(995) }, commands: [stage] },
        422,
      ],
      [
        'an unknown service',
        {
          client: 'claude-code',
          target: { newJourney: { serviceId: fixtureId(996), name: 'Coming home' } },
          commands: [stage],
        },
        422,
      ],
    ];
    for (const [what, body, status] of cases) {
      const response = await file(body);
      expect(response.status, what).toBe(status);
      expect(await blueprint(), what).toStrictEqual(before);
    }
  });

  it(
    'for randomly generated filings, valid and invalid, every time',
    async () => {
      const tally: Record<number, number> = {};
      await fc.assert(
        fc.asyncProperty(arbFiling, async (filing) => {
          const response = await file(bodyOf(filing));
          tally[response.status] = (tally[response.status] ?? 0) + 1;
          expect([201, 400, 422]).toContain(response.status);
          expect(await blueprint()).toStrictEqual(before);
        }),
        { numRuns: NUM_RUNS },
      );
      // The runs filed some suggestions and turned some down, so both paths were checked.
      expect(tally[201] ?? 0).toBeGreaterThan(0);
      expect((tally[400] ?? 0) + (tally[422] ?? 0)).toBeGreaterThan(0);
    },
    PROPERTY_TIMEOUT_MS,
  );

  it('and accepting from the app does change the draft, so the checks can see a change', async () => {
    const filed = await file({
      client: 'claude-code',
      target: { journeyId: frailty },
      commands: [{ type: 'addStage', stage: { id: '$settle', name: 'Settle in' } }],
    });
    expect(filed.status).toBe(201);
    const { suggestion, ids } = filed.body as FileSuggestionResponse;
    expect(await blueprint()).toStrictEqual(before);

    // Without the app's Origin, nothing happens (part 3).
    const refused = await postJson(`${server.url}/api/suggestions/${suggestion.id}/accept`, {
      lines: [0],
    });
    expect(refused.status).toBe(403);
    expect(await blueprint()).toStrictEqual(before);

    const accepted = await postJson(
      `${server.url}/api/suggestions/${suggestion.id}/accept`,
      { lines: [0] },
      { Origin: `http://127.0.0.1:${server.port}` },
    );
    expect(accepted.status).toBe(200);
    const after = await blueprint();
    expect(after).not.toStrictEqual(before);
    expect(after.lastSeq).toBe((before.lastSeq ?? 0) + 1);
    expect(after.state.seq).toBe(before.state.seq + 1);
    const draft = after.state.state.journeys[frailty]?.draft;
    expect(draft?.journey.stageIds.at(-1)).toBe(ids.$settle);
    expect(draft).not.toStrictEqual(before.state.state.journeys[frailty]?.draft);
  });
});
