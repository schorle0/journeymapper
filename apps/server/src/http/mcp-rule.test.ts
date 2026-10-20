import fc from 'fast-check';
import {
  BLUEPRINT_COMMAND_TYPES,
  emptySnapshot,
  RECORD_COMMAND_TYPES,
  WORKSPACE_COMMAND_TYPES,
} from '@journeymapper/model';
import type { Actor, Command, Id, JourneySnapshot, LaneKind } from '@journeymapper/model';
import { arbIntents, fixtureId, IDS, runIntents } from '@journeymapper/model/testing';
import type { Intent, IntentStep } from '@journeymapper/model/testing';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { loadSeed } from '../seed/load.js';
import { BlueprintStore } from '../store/index.js';
import type { GapsResponse } from './gaps.js';
import type { AddEvidenceResponse } from './journey-flow.js';
import type { FileProposalResponse } from './proposals.js';
import type { StateResponse } from './routes.js';
import { startServer } from './server.js';
import type { RunningServer } from './server.js';
import type { FileSuggestionResponse } from './suggestions.js';
import {
  callTheFamily,
  everythingIn,
  getJson,
  insertedBranch,
  postJson,
  storedProposal,
  WORLD,
  worldStore,
} from './testing.js';

// The MCP rule (MCP contract 6, part 2): a command that arrives through MCP never changes the
// draft or the official version directly; it becomes a suggestion. The MCP server can only file
// suggestions, so this file checks, through HTTP, that filing any suggestion (valid, invalid or
// randomly generated) leaves `GET /api/state` exactly as it was and the log's last seq unchanged,
// every time. Accepting from the app afterwards does change the draft, which shows these checks
// can see a change.
//
// From M4 (DECISION-CONTRACT 5.1) the rule reads: a command that arrives through MCP never changes
// the draft or an official version; it becomes a suggestion, a branch or a proposal that a person
// accepts, saves, shares or decides on in the app. Claude writes three things directly, each marked
// as its own: evidence, gap labels and the board summary. The last describe checks that, as the
// MCP client sends its requests (JSON, no Origin): editing and deciding proposals, opening and
// moving investigations and clearing the summary are refused and write nothing, and each thing
// Claude may write changes only its own table.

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

// --- The MCP rule from M4 (DECISION-CONTRACT 5.1) ----------------------------------------------

describe('the MCP rule from M4: what only the app may write, and what Claude writes directly', () => {
  const { admissionCheck } = IDS.elements;
  const { arrive } = IDS.stages;
  /** A branch id for each of the three roles, shared before the server starts. */
  const BRANCHES = [fixtureId(500), fixtureId(501), fixtureId(502)] as const;

  let world: BlueprintStore;
  let worldServer: RunningServer;
  let origin: string;
  /** An open proposal, an open investigation and a board summary: what the app-only routes act on. */
  let proposalId: Id;
  let investigationId: Id;

  /** Claude's requests as the MCP server sends them: JSON, and no `Origin`. */
  function claude(path: string, body: unknown): Promise<{ status: number; body: unknown }> {
    return postJson(`${worldServer.url}${path}`, body);
  }

  beforeEach(async () => {
    world = worldStore({ release: true });
    for (const [index, id] of BRANCHES.entries()) {
      insertedBranch(world, {
        id,
        role: ['GP', 'Carers', 'Porter'][index] ?? 'Role',
        status: 'shared',
        createdAt: `2026-10-18T0${index}:00:00.000Z`,
        commands: [{ type: 'removeElement', elementId: admissionCheck }],
      });
    }
    proposalId = storedProposal(world, {
      source: { kind: 'branches', branchIds: [BRANCHES[0]] },
    }).id;
    const opened = world.openInvestigation(
      { journeyId: WORLD.discharge, elementId: admissionCheck, hypothesis: 'h', ownerRole: 'r' },
      NOW,
      fixtureId(960),
    );
    if (!opened.ok) {
      throw new Error(opened.error.message);
    }
    investigationId = opened.value.id;
    expect(world.setNarrative(WORLD.discharge, 'A summary.', CLAUDE, NOW).ok).toBe(true);
    worldServer = await startServer({ store: world, port: 0, now: () => CLOCK, pollMs: 60_000 });
    origin = `http://127.0.0.1:${worldServer.port}`;
  });

  afterEach(async () => {
    await worldServer.close();
    world.close();
  });

  /** The requests only the app may make, each valid against what `beforeEach` built. */
  function appOnly(): [string, string, unknown][] {
    return [
      ['edit a proposal', `/api/proposals/${proposalId}/edit`, { title: 'Changed by Claude' }],
      ['remove a proposal’s lines', `/api/proposals/${proposalId}/edit`, { removeLines: [0] }],
      [
        'merge a proposal',
        `/api/proposals/${proposalId}/decide`,
        { outcome: 'merge', rationale: 'Yes.', loop: 'single' },
      ],
      [
        'decline a proposal',
        `/api/proposals/${proposalId}/decide`,
        { outcome: 'decline', rationale: 'No.', loop: 'single' },
      ],
      [
        'investigate from a proposal',
        `/api/proposals/${proposalId}/decide`,
        {
          outcome: 'investigate',
          rationale: 'Look.',
          loop: 'single',
          investigation: { hypothesis: 'h', ownerRole: 'r' },
        },
      ],
      [
        'file a person’s proposal',
        '/api/proposals',
        { journeyId: WORLD.discharge, title: 'Release', rationale: 'Because.' },
      ],
      [
        'open an investigation',
        '/api/investigations',
        {
          journeyId: WORLD.discharge,
          elementId: admissionCheck,
          hypothesis: 'h',
          ownerRole: 'r',
        },
      ],
      [
        'move an investigation',
        `/api/investigations/${investigationId}/status`,
        { status: 'reporting' },
      ],
      ['clear the board summary', `/api/journeys/${WORLD.discharge}/narrative/clear`, {}],
    ];
  }

  it('refuses every one with no Origin, as the MCP client sends them, and writes nothing', async () => {
    const before = everythingIn(world);
    for (const [what, path, body] of appOnly()) {
      const response = await claude(path, body);
      expect(response.status, what).toBe(403);
      expect(everythingIn(world), what).toStrictEqual(before);
    }
  });

  it('refuses every one from another origin too, and writes nothing', async () => {
    const before = everythingIn(world);
    for (const [what, path, body] of appOnly()) {
      const response = await postJson(`${worldServer.url}${path}`, body, {
        Origin: 'http://evil.example',
      });
      expect(response.status, what).toBe(403);
      expect(everythingIn(world), what).toStrictEqual(before);
    }
  });

  it('refuses them whatever the body: random JSON with no Origin is a 403 and changes nothing', async () => {
    const before = everythingIn(world);
    await fc.assert(
      fc.asyncProperty(
        // A body without a client on `POST /api/proposals` is the app's, and so is refused too; a
        // body that isn't an object is no proposal at all, so that route is left to its own tests.
        fc.constantFrom(
          ...appOnly().flatMap(([, path]) => (path === '/api/proposals' ? [] : [path])),
        ),
        fc.jsonValue(),
        async (path, body) => {
          const response = await claude(path, body);
          // A body that is not JSON-parseable never gets this far; these are all valid JSON.
          expect(response.status).toBe(403);
          expect(everythingIn(world)).toStrictEqual(before);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('and the app’s own Origin does write them, so the checks can see a change', async () => {
    const before = everythingIn(world);
    const log = before.log.length;
    for (const [what, path, body] of appOnly()) {
      if (path === '/api/proposals') {
        // A person's proposal needs a draft that differs from the official version, and the merge
        // before it released the draft. `proposals.test.ts` files one.
        continue;
      }
      // Deciding closes the proposal, so a fresh one is needed for each of the three decisions.
      const fresh = path.endsWith('/decide') || path.endsWith('/edit');
      const target = fresh ? storedProposal(world).id : proposalId;
      const response = await postJson(
        `${worldServer.url}${fresh ? path.replace(proposalId, target) : path}`,
        body,
        { Origin: origin },
      );
      expect(response.status, `${what}: ${JSON.stringify(response.body)}`).toBeLessThan(300);
    }
    const after = everythingIn(world);
    expect(after).not.toStrictEqual(before);
    // The merge wrote the log, and nothing Claude is allowed to do ever does that.
    expect(after.log.length).toBeGreaterThan(log);
    expect(after.flow.decisions.length).toBe(3);
    expect(after.flow.narratives).toStrictEqual([]);
  });

  it('files a proposal from Claude that changes only the proposals table and its branches’ statuses', async () => {
    const before = everythingIn(world);
    const response = await claude('/api/proposals', {
      client: 'claude-code',
      journeyId: WORLD.discharge,
      title: 'Drop the check',
      rationale: 'Three roles say it is skipped.',
      source: { kind: 'branches', branchIds: [BRANCHES[1], BRANCHES[2]] },
      commands: [{ type: 'removeElement', elementId: admissionCheck }],
    });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    const { proposal } = response.body as FileProposalResponse;

    const after = everythingIn(world);
    // No draft, version, log entry or suggestion.
    expect(after.log).toStrictEqual(before.log);
    expect(after.state).toStrictEqual(before.state);
    expect(after.suggestions).toStrictEqual(before.suggestions);
    // Of the flow, only the proposals table: one more proposal.
    expect(after.flow).toStrictEqual({
      ...before.flow,
      rev: before.flow.rev + 1,
      proposals: [proposal, ...before.flow.proposals],
    });
    // Of the branches, only the two it names, and only their status.
    expect(after.discards).toStrictEqual(before.discards);
    const beforeByid = new Map(before.branches.map(({ branch }) => [branch.id, branch]));
    for (const { branch } of after.branches) {
      const was = beforeByid.get(branch.id);
      const named = branch.id === BRANCHES[1] || branch.id === BRANCHES[2];
      expect(branch, branch.id).toStrictEqual(named ? { ...was, status: 'proposed' } : was);
    }
    expect(after.branchesRev).toBe(before.branchesRev + 2);
  });

  it('files a proposal from Claude with no branches without touching a branch at all', async () => {
    const before = everythingIn(world);
    const response = await claude('/api/proposals', {
      client: 'claude-code',
      journeyId: WORLD.discharge,
      title: 'Call the family first',
      rationale: 'Say so.',
      commands: callTheFamily(),
    });
    expect(response.status).toBe(201);
    const after = everythingIn(world);
    expect(after.log).toStrictEqual(before.log);
    expect(after.state).toStrictEqual(before.state);
    expect(after.branches).toStrictEqual(before.branches);
    expect(after.branchesRev).toBe(before.branchesRev);
    expect(after.flow.proposals).toHaveLength(before.flow.proposals.length + 1);
  });

  it('adds Claude’s evidence as exactly one log entry, by the assistant, and changes no draft and no version', async () => {
    const before = everythingIn(world);
    const response = await claude(`/api/journeys/${WORLD.discharge}/evidence`, {
      client: 'claude-code',
      attachedTo: arrive,
      strength: 'qualitative',
      summary: 'Interviews with six nurses.',
      source: 'Ward interviews',
    });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    const { evidence } = response.body as AddEvidenceResponse;

    const after = everythingIn(world);
    expect(after.log).toHaveLength(before.log.length + 1);
    const entry = defined(after.log.at(-1), 'the new entry');
    expect(entry.actor).toStrictEqual(CLAUDE);
    expect(entry.commands).toStrictEqual([{ type: 'addEvidence', evidence }]);
    expect(entry.kind).toBe('do');
    expect(after.log.slice(0, -1)).toStrictEqual(before.log);

    const was = defined(before.state.journeys[WORLD.discharge], 'the journey');
    const now = defined(after.state.journeys[WORLD.discharge], 'the journey');
    expect(now.draft).toStrictEqual(was.draft);
    expect(after.state.versions).toStrictEqual(before.state.versions);
    expect(now.records.evidence).toStrictEqual({
      ...was.records.evidence,
      [evidence.id]: evidence,
    });
    expect(after.suggestions).toStrictEqual(before.suggestions);
    expect(after.branches).toStrictEqual(before.branches);
    expect(after.flow).toStrictEqual(before.flow);
  });

  it('refuses tested evidence and evidence for what does not exist, and writes nothing', async () => {
    const before = everythingIn(world);
    for (const body of [
      { strength: 'tested' },
      { attachedTo: fixtureId(99) },
      { summary: '' },
      { source: ' ' },
    ]) {
      const response = await claude(`/api/journeys/${WORLD.discharge}/evidence`, {
        client: 'claude-code',
        attachedTo: arrive,
        strength: 'anecdote',
        summary: 'Someone said so.',
        source: 'A huddle',
        ...body,
      });
      expect(response.status, JSON.stringify(body)).toBe(422);
    }
    expect(everythingIn(world)).toStrictEqual(before);
  });

  it('writes gap labels and the board summary into their own tables and nothing else', async () => {
    const gaps = (
      (await getJson(`${worldServer.url}/api/journeys/${WORLD.discharge}/gaps`))
        .body as GapsResponse
    ).gaps;
    const gapId = defined(gaps[0], 'a gap').gap.id;
    const before = everythingIn(world);

    const labelled = await claude(`/api/journeys/${WORLD.discharge}/gap-labels`, {
      client: 'claude-code',
      labels: [{ gapId, label: 'Admission' }],
    });
    expect(labelled.status, JSON.stringify(labelled.body)).toBe(200);
    const written = await claude(`/api/journeys/${WORLD.discharge}/narrative`, {
      client: 'claude-desktop',
      text: 'A new summary.',
    });
    expect(written.status).toBe(200);

    const after = everythingIn(world);
    expect(after.log).toStrictEqual(before.log);
    expect(after.state).toStrictEqual(before.state);
    expect(after.suggestions).toStrictEqual(before.suggestions);
    expect(after.branches).toStrictEqual(before.branches);
    expect(after.discards).toStrictEqual(before.discards);
    expect(after.branchesRev).toBe(before.branchesRev);
    // Of the flow: the proposals, decisions and investigations are as they were.
    expect(after.flow.proposals).toStrictEqual(before.flow.proposals);
    expect(after.flow.decisions).toStrictEqual(before.flow.decisions);
    expect(after.flow.investigations).toStrictEqual(before.flow.investigations);
    expect(
      after.flow.labels.map((label) => [label.gapId, label.label, label.author]),
    ).toStrictEqual([[gapId, 'Admission', CLAUDE]]);
    expect(after.flow.narratives).toHaveLength(1);
    expect(after.flow.narratives[0]).toMatchObject({
      text: 'A new summary.',
      author: { kind: 'assistant', client: 'claude-desktop' },
    });
    expect(after.flow.rev).toBe(before.flow.rev + 2);
  });

  describe('for randomly generated requests', () => {
    /** The official version's snapshot, which a proposal's commands are written against. */
    function official() {
      return defined(world.getVersion(WORLD.version), 'version 1').snapshot;
    }

    const arbProposalBody = fc
      .record({
        intents: arbFilingIntents,
        junk: fc.array(arbJunkCommand, { maxLength: 2 }),
        at: fc.nat({ max: MAX_INTENTS }),
      })
      .map(({ intents, junk, at }) => {
        const commands: unknown[] = toDrafts(runIntents(official(), intents, CLAUDE));
        commands.splice(at % (commands.length + 1), 0, ...junk);
        return {
          client: 'claude-code',
          journeyId: WORLD.discharge,
          title: 'Random',
          rationale: 'Generated.',
          commands,
        };
      });

    it(
      'file proposals, valid and invalid, that never change a draft, a version or the log',
      async () => {
        const tally: Record<number, number> = {};
        await fc.assert(
          fc.asyncProperty(fc.oneof(arbProposalBody, fc.jsonValue()), async (body) => {
            // The arbitraries read the world as it is, so each run starts from the same state.
            const before = everythingIn(world);
            const response = await claude('/api/proposals', body);
            tally[response.status] = (tally[response.status] ?? 0) + 1;
            // A body that isn't Claude's is the app's, which a client without an Origin may not send.
            expect([201, 400, 403, 422]).toContain(response.status);
            const after = everythingIn(world);
            expect(after.log).toStrictEqual(before.log);
            expect(after.state).toStrictEqual(before.state);
            expect(after.suggestions).toStrictEqual(before.suggestions);
            expect(after.branches).toStrictEqual(before.branches);
            expect(after.flow.decisions).toStrictEqual(before.flow.decisions);
            expect(after.flow.investigations).toStrictEqual(before.flow.investigations);
            expect(after.flow.narratives).toStrictEqual(before.flow.narratives);
            expect(after.flow.proposals.length).toBe(
              before.flow.proposals.length + (response.status === 201 ? 1 : 0),
            );
          }),
          { numRuns: NUM_RUNS },
        );
        // The runs filed some proposals and turned some down, so both paths were checked.
        expect(tally[201] ?? 0).toBeGreaterThan(0);
        expect((tally[400] ?? 0) + (tally[403] ?? 0) + (tally[422] ?? 0)).toBeGreaterThan(0);
      },
      PROPERTY_TIMEOUT_MS,
    );

    it(
      'write labels, summaries and evidence that never change a draft or a version',
      async () => {
        await fc.assert(
          fc.asyncProperty(
            fc.constantFrom('narrative', 'gap-labels', 'evidence'),
            fc.jsonValue(),
            fc.boolean(),
            async (route, junk, withClient) => {
              const before = everythingIn(world);
              const body =
                typeof junk === 'object' && junk !== null && !Array.isArray(junk)
                  ? { ...(withClient ? { client: 'claude-code' } : {}), ...junk }
                  : junk;
              const response = await claude(`/api/journeys/${WORLD.discharge}/${route}`, body);
              expect([200, 201, 400, 422]).toContain(response.status);
              const after = everythingIn(world);
              // Only evidence may write the log, and then exactly one entry that adds evidence.
              const entries = after.log.length - before.log.length;
              expect(entries).toBe(route === 'evidence' && response.status === 201 ? 1 : 0);
              if (entries === 1) {
                expect(after.log.at(-1)?.commands.map((command) => command.type)).toStrictEqual([
                  'addEvidence',
                ]);
                expect(after.log.at(-1)?.actor.kind).toBe('assistant');
              }
              expect(after.state.versions).toStrictEqual(before.state.versions);
              expect(after.state.journeys[WORLD.discharge]?.draft).toStrictEqual(
                before.state.journeys[WORLD.discharge]?.draft,
              );
              expect(after.suggestions).toStrictEqual(before.suggestions);
              expect(after.branches).toStrictEqual(before.branches);
              expect(after.flow.proposals).toStrictEqual(before.flow.proposals);
              expect(after.flow.decisions).toStrictEqual(before.flow.decisions);
              expect(after.flow.investigations).toStrictEqual(before.flow.investigations);
            },
          ),
          { numRuns: NUM_RUNS },
        );
      },
      PROPERTY_TIMEOUT_MS,
    );
  });
});
