import {
  blueprintContext,
  isId,
  journeyBrief,
  LOCAL_USER,
  newId,
  stageBrief,
} from '@journeymapper/model';
import type {
  AnyCommand,
  BlueprintContext,
  ContextDepth,
  ContextFocus,
  Id,
  JourneyContext1,
  JourneySnapshot,
  Version,
  WorkspaceState,
} from '@journeymapper/model';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createLocalApi, networkMessage } from '../api.js';
import { createMcpServer } from '../server.js';
import {
  connectClient,
  createJourneyThroughApi,
  fakeApi,
  postAsApp,
  SEED_NOW,
  snapshotBranches,
  snapshotStore,
  startSeededServer,
} from '../testing.js';
import type { BranchesSnapshot, ConnectedClient, SeededServer, StoreSnapshot } from '../testing.js';
import { contextSentence, noVersionMessage } from './get-blueprint-context.js';

// `get_blueprint_context` (MCP-CONTRACT 7.5) against a real seeded local server, through a real
// MCP client: every depth, focus, the model's own errors, plain input errors, the server
// unreachable, the official version (BRANCH-CONTRACT 5: what a branch is written against, and
// `NO_VERSION` for a journey without one), the brief at depths 1 to 4 (DEPTH-CONTRACT 5: the
// model's `stageBrief` or `journeyBrief` of the snapshot the call read), and that every call
// leaves the blueprint alone (section 6, part 4).

const FRAILTY_NAME = 'Frailty pathway, end to end (demo)';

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
    // Every call in every test leaves the log and the state, with every version, and the
    // branches exactly as they were.
    expect(before.lastSeq).toBeGreaterThan(0);
    expect(snapshotStore(local.store)).toStrictEqual(before);
    expect(snapshotBranches(local.store)).toStrictEqual(branchesBefore);
  } finally {
    await connected.close();
    await local.close();
  }
});

function journeyIdOf(key: string): Id {
  const id = local.seed.journeyIds[key];
  if (id === undefined) {
    throw new Error(`The seed has no journey "${key}".`);
  }
  return id;
}

/** The frailty journey's id, and the id of the stage, lane or element with this name or title. */
function frailty(): {
  journeyId: Id;
  stageId: (name: string) => Id;
  laneId: (name: string) => Id;
  elementId: (title: string) => Id;
} {
  const journeyId = journeyIdOf('frailty');
  const draft = local.store.getJourney(journeyId)?.draft;
  if (draft === undefined) {
    throw new Error('The store has no frailty journey.');
  }
  const find = (found: { id: Id } | undefined, what: string): Id => {
    if (found === undefined) {
      throw new Error(`The frailty journey has no ${what}.`);
    }
    return found.id;
  };
  return {
    journeyId,
    stageId: (name) =>
      find(
        Object.values(draft.stages).find((stage) => stage.name === name),
        `stage "${name}"`,
      ),
    laneId: (name) =>
      find(
        Object.values(draft.lanes).find((lane) => lane.name === name),
        `lane "${name}"`,
      ),
    elementId: (title) =>
      find(
        Object.values(draft.elements).find((element) => element.title === title),
        `element "${title}"`,
      ),
  };
}

/** What the model gives for the seeded state, which the tool must return unchanged. */
function modelContext(
  input: { depth: ContextDepth; journeyId?: Id; focus?: ContextFocus },
  now = SEED_NOW,
): BlueprintContext {
  const result = blueprintContext(local.store.state(), input, now);
  if (!result.ok) {
    throw new Error(`The model refused the input: ${result.error.message}`);
  }
  return result.context;
}

/** The frailty draft as the store holds it now. */
function frailtyDraft(): JourneySnapshot {
  const draft = local.store.getJourney(journeyIdOf('frailty'))?.draft;
  if (draft === undefined) {
    throw new Error('The store has no frailty journey.');
  }
  return draft;
}

/** The model's brief of one stage of `snapshot`, with the clock the tool counts stale sources by. */
function stageBriefOf(snapshot: JourneySnapshot, stageId: Id, now = SEED_NOW): string {
  const result = stageBrief(snapshot, stageId, now);
  if (!result.ok) {
    throw new Error(`The model has no brief for the stage: ${result.error.message}`);
  }
  return result.brief;
}

/** The `brief` of a result, which has to be a string. */
function briefOf(result: CallToolResult): string {
  const { brief } = result.structuredContent as { brief?: unknown };
  if (typeof brief !== 'string') {
    throw new Error(
      `The result has no brief: ${JSON.stringify(Object.keys(result.structuredContent ?? {}))}`,
    );
  }
  return brief;
}

async function contextCall(args: Record<string, unknown>): Promise<CallToolResult> {
  return await connected.client.callTool({
    name: 'get_blueprint_context',
    arguments: args,
  });
}

function textOf(result: CallToolResult): string {
  expect(result.content).toHaveLength(1);
  const [block] = result.content;
  if (block?.type !== 'text') {
    throw new Error('Expected one text block.');
  }
  return block.text;
}

function sentenceOf(result: CallToolResult): string {
  return textOf(result).split('\n')[0] ?? '';
}

const INVALID_INPUT =
  "The input for get_blueprint_context isn't valid, so nothing was done. Fix it and call get_blueprint_context again.";

describe('get_blueprint_context', () => {
  it('returns the service overview at depth 0, with every journey named and its health', async () => {
    const { journeyId } = frailty();
    const expected = modelContext({ depth: 0 });

    const result = await contextCall({ depth: 0 });

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toStrictEqual(expected);
    expect(result.structuredContent).not.toHaveProperty('brief');
    expect(expected.depth).toBe(0);
    expect(textOf(result)).toBe(
      `The service overview: 1 service.\n\n${JSON.stringify(expected, null, 2)}`,
    );
    expect(result.structuredContent).toMatchObject({
      depth: 0,
      services: [
        {
          id: local.seed.serviceId,
          name: 'Frailty pathway (demo)',
          journeys: [
            { id: journeyId, name: FRAILTY_NAME, stageCount: 5, laneCount: 6, elementCount: 28 },
            { id: journeyIdOf('medicines'), name: 'Medication reconciliation (demo)' },
          ],
        },
      ],
    });
  });

  it.each([1, 2, 3, 4] as const)(
    "returns the model's depth %i projection of the frailty journey and its brief, counted in the sentence",
    async (depth) => {
      const { journeyId } = frailty();
      const expected = {
        ...modelContext({ depth, journeyId }),
        brief: journeyBrief(frailtyDraft()),
      };

      const result = await contextCall({ depth, journeyId });

      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toStrictEqual(expected);
      expect(textOf(result)).toBe(
        `'${FRAILTY_NAME}' at depth ${depth}: 5 stages, 6 lanes, 28 elements.\n\n${JSON.stringify(expected, null, 2)}`,
      );
      expect(result.structuredContent).toMatchObject({
        depth,
        version: 'draft',
        journey: { id: journeyId, name: FRAILTY_NAME },
      });
    },
  );

  it('ignores the journey at depth 0, as the model does', async () => {
    const result = await contextCall({ depth: 0, journeyId: journeyIdOf('medicines') });
    expect(result.structuredContent).toStrictEqual(modelContext({ depth: 0 }));
  });

  it('adds what each depth adds', async () => {
    const { journeyId, elementId } = frailty();
    const reconcileId = elementId('Reconcile the medicines list');
    const sharedRecordId = elementId('Open the shared care record');

    const two = (await contextCall({ depth: 2, journeyId })).structuredContent as {
      elements: { id: Id; childJourneyId?: Id; detailCount: number }[];
      outcomes: unknown[];
      purpose?: unknown;
    };
    expect(two.elements.find((element) => element.id === reconcileId)).toMatchObject({
      childJourneyId: journeyIdOf('medicines'),
      detailCount: 0,
    });
    expect(two.elements.find((element) => element.id === sharedRecordId)).toMatchObject({
      detailCount: 1,
    });
    expect(two.outcomes.length).toBeGreaterThan(0);
    expect(two.purpose).toBeDefined();

    const four = (await contextCall({ depth: 4, journeyId })).structuredContent as {
      detailPages: { elementId: Id; title: string }[];
      childJourneys: { elementId: Id; journeyId: Id; name: string }[];
      metrics: unknown[];
    };
    expect(four.detailPages).toMatchObject([
      { elementId: sharedRecordId, title: 'How the shared care record connects' },
    ]);
    expect(four.childJourneys).toStrictEqual([
      {
        elementId: reconcileId,
        journeyId: journeyIdOf('medicines'),
        name: 'Medication reconciliation (demo)',
        stageCount: 3,
        elementCount: expect.any(Number) as unknown,
      },
    ]);
    expect(four.metrics.length).toBeGreaterThan(0);
  });

  it('reads the draft by default: depth 1, version draft', async () => {
    const { journeyId } = frailty();

    const result = await contextCall({ journeyId });

    expect(result.structuredContent).toStrictEqual({
      ...modelContext({ depth: 1, journeyId }),
      brief: journeyBrief(frailtyDraft()),
    });
    expect(result.structuredContent).toMatchObject({ depth: 1, version: 'draft' });
    expect(sentenceOf(result)).toBe(
      `'${FRAILTY_NAME}' at depth 1: 5 stages, 6 lanes, 28 elements.`,
    );
    const explicit = await contextCall({ journeyId, version: 'draft', depth: 1 });
    expect(explicit.structuredContent).toStrictEqual(result.structuredContent);
  });

  it("counts freshness to the MCP process's clock", async () => {
    const { journeyId } = frailty();
    const later = '2027-04-17T12:00:00.000Z';
    const laterClient = await connectClient(
      createMcpServer({ api: createLocalApi(local.url), now: () => later }),
    );
    try {
      const result = await laterClient.client.callTool({
        name: 'get_blueprint_context',
        arguments: { depth: 2, journeyId },
      });

      const brief = journeyBrief(frailtyDraft());
      expect(result.structuredContent).toStrictEqual({
        ...modelContext({ depth: 2, journeyId }, later),
        brief,
      });
      expect(result.structuredContent).not.toStrictEqual({
        ...modelContext({ depth: 2, journeyId }),
        brief,
      });
    } finally {
      await laterClient.close();
    }
  });

  describe('with a focus', () => {
    it("narrows to a stage's elements, lists every stage and lane, and names the stage", async () => {
      const { journeyId, stageId } = frailty();
      const focus = { kind: 'stage', id: stageId('Access care') } as const;
      const expected = {
        ...modelContext({ depth: 2, journeyId, focus }),
        brief: stageBriefOf(frailtyDraft(), focus.id),
      };

      const result = await contextCall({ depth: 2, journeyId, focus });

      expect(result.structuredContent).toStrictEqual(expected);
      expect(sentenceOf(result)).toBe(
        `'${FRAILTY_NAME}' at depth 2: 5 stages, 6 lanes, 7 elements. Focused on the stage 'Access care'.`,
      );
      expect(result.structuredContent).toMatchObject({ focus });
    });

    it("narrows to a lane's elements and names the lane", async () => {
      const { journeyId, laneId } = frailty();
      const focus = { kind: 'lane', id: laneId('Frontstage') } as const;

      const result = await contextCall({ depth: 1, journeyId, focus });

      expect(result.structuredContent).toStrictEqual({
        ...modelContext({ depth: 1, journeyId, focus }),
        brief: journeyBrief(frailtyDraft()),
      });
      expect(sentenceOf(result)).toBe(
        `'${FRAILTY_NAME}' at depth 1: 5 stages, 6 lanes, 9 elements. Focused on the lane 'Frontstage'.`,
      );
    });

    it('narrows to one element and names it by its title, finding the journey from the focus alone', async () => {
      const { elementId, stageId } = frailty();
      const focus = { kind: 'element', id: elementId('Reconcile the medicines list') } as const;

      const result = await contextCall({ depth: 3, focus });

      // The element is in "Cared for", so its brief is that stage's.
      expect(result.structuredContent).toStrictEqual({
        ...modelContext({ depth: 3, journeyId: journeyIdOf('frailty'), focus }),
        brief: stageBriefOf(frailtyDraft(), stageId('Cared for')),
      });
      expect(sentenceOf(result)).toBe(
        `'${FRAILTY_NAME}' at depth 3: 5 stages, 6 lanes, 1 element. Focused on the element 'Reconcile the medicines list'.`,
      );
    });

    it('takes every element for a journey focus and names the journey', async () => {
      const { journeyId } = frailty();
      const focus = { kind: 'journey', id: journeyId } as const;

      const result = await contextCall({ depth: 1, focus });

      expect(result.structuredContent).toStrictEqual({
        ...modelContext({ depth: 1, focus }),
        brief: journeyBrief(frailtyDraft()),
      });
      expect(sentenceOf(result)).toBe(
        `'${FRAILTY_NAME}' at depth 1: 5 stages, 6 lanes, 28 elements. Focused on the journey '${FRAILTY_NAME}'.`,
      );
    });

    it('keeps one service at depth 0 and names it', async () => {
      const focus = { kind: 'service', id: local.seed.serviceId } as const;

      const result = await contextCall({ depth: 0, focus });

      expect(result.structuredContent).toStrictEqual(modelContext({ depth: 0, focus }));
      expect(sentenceOf(result)).toBe(
        "The service overview: 1 service. Focused on the service 'Frailty pathway (demo)'.",
      );
    });

    it('says nothing about a focus that depth 0 ignores', async () => {
      const { stageId } = frailty();
      const focus = { kind: 'stage', id: stageId('Access care') } as const;

      const result = await contextCall({ depth: 0, focus });

      expect(result.structuredContent).toStrictEqual(modelContext({ depth: 0 }));
      expect(sentenceOf(result)).toBe('The service overview: 1 service.');
    });
  });

  describe("answers the model's plain errors", () => {
    it('for a journey id that names no journey', async () => {
      const unknown = `01J${'Z'.repeat(23)}`;
      expect(isId(unknown)).toBe(true);

      const result = await contextCall({ journeyId: unknown });

      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(
        `There is no journey with the id ${unknown}. Check the id and send the command again.`,
      );
    });

    it('for a focus that names nothing', async () => {
      const unknown = `01J${'Z'.repeat(23)}`;

      const result = await contextCall({
        depth: 2,
        journeyId: frailty().journeyId,
        focus: { kind: 'stage', id: unknown },
      });

      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(
        `There is no stage with the id ${unknown}. Check the id and send the command again.`,
      );
    });

    it('for a service focus that names no service, where a journey id is not one', async () => {
      const { journeyId } = frailty();

      const result = await contextCall({ depth: 0, focus: { kind: 'service', id: journeyId } });

      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(
        `There is no service with the id ${journeyId}. Check the id and send the command again.`,
      );
    });

    it('for a depth that needs a journey when none is given', async () => {
      const result = await contextCall({ depth: 2 });

      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(
        'Say which journey: give journeyId, or a focus on a journey, stage, lane or element.',
      );
    });

    it('for a journey and a focus that sit in different journeys', async () => {
      const { stageId, journeyId } = frailty();

      const result = await contextCall({
        depth: 2,
        journeyId: journeyIdOf('medicines'),
        focus: { kind: 'stage', id: stageId('Access care') },
      });

      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(
        'The journeyId names the journey "Medication reconciliation (demo)", but the focus (the stage "Access care") ' +
          `is in the journey "${FRAILTY_NAME}". Use journeyId ${journeyId}, or leave journeyId out.`,
      );
    });

    it('for a service focus below depth 0', async () => {
      const result = await contextCall({
        depth: 2,
        journeyId: frailty().journeyId,
        focus: { kind: 'service', id: local.seed.serviceId },
      });

      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(
        'A focus on a service only works at depth 0. At depths 1 to 4, focus on a journey, stage, lane or element, or leave the focus out.',
      );
    });
  });

  it.each([
    [
      'a word as the journey id',
      { journeyId: 'frailty' },
      'journeyId: must be a 26-character ULID',
    ],
    [
      'a number as the journey id',
      { journeyId: 42 },
      'journeyId: Invalid input: expected string, received number',
    ],
    ['a depth of 5', { depth: 5 }, 'depth: must be 0, 1, 2, 3 or 4'],
    ['a depth of -1', { depth: -1 }, 'depth: must be 0, 1, 2, 3 or 4'],
    ['a depth as text', { depth: '2' }, 'depth: must be 0, 1, 2, 3 or 4'],
    ['a depth of 1.5', { depth: 1.5 }, 'depth: must be 0, 1, 2, 3 or 4'],
    ['an unknown key', { colour: 'red' }, 'input: Unrecognized key: "colour"'],
    ['a released version', { version: 'released' }, 'version: must be draft or official'],
    ['a version as a number', { version: 1 }, 'version: must be draft or official'],
    [
      'a focus with a malformed id',
      { focus: { kind: 'stage', id: 'x' } },
      'focus.id: must be a 26-character ULID',
    ],
    [
      'a focus without an id',
      { focus: { kind: 'stage' } },
      'focus.id: Invalid input: expected string, received undefined',
    ],
    [
      'a focus of an unknown kind',
      { focus: { kind: 'region', id: `01J${'A'.repeat(23)}` } },
      'focus.kind: Invalid option: expected one of "service"|"journey"|"stage"|"lane"|"element"',
    ],
    [
      'an unknown key in the focus',
      { focus: { kind: 'stage', id: `01J${'A'.repeat(23)}`, name: 'Access care' } },
      'focus: Unrecognized key: "name"',
    ],
  ])('answers %s with a plain input error', async (_what, args, issue) => {
    const result = await contextCall(args);

    expect(result.isError).toBe(true);
    // A depth of 5 comes with a bad journey id too in the table, so check the line we care about.
    const lines = textOf(result).split('\n');
    expect(lines[0]).toBe(INVALID_INPUT);
    expect(lines.slice(1)).toContain(issue);
  });

  it('lists every problem with the input, one line each', async () => {
    const result = await contextCall({ depth: 5, journeyId: 'x', extra: true });

    expect(result.isError).toBe(true);
    expect(textOf(result).split('\n')).toStrictEqual([
      INVALID_INPUT,
      'depth: must be 0, 1, 2, 3 or 4',
      'journeyId: must be a 26-character ULID',
      'input: Unrecognized key: "extra"',
    ]);
  });

  it('says how to start journeymapper when the local server has stopped', async () => {
    // A second local server, stopped before the call; the one the other tests use stays up.
    const stopped = await startSeededServer();
    const { url } = stopped;
    const journeyId = Object.values(stopped.seed.journeyIds)[0];
    await stopped.close();
    const offline = await connectClient(
      createMcpServer({ api: createLocalApi(url), now: () => SEED_NOW }),
    );

    try {
      const result = await offline.client.callTool({
        name: 'get_blueprint_context',
        arguments: { depth: 2, journeyId },
      });

      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(networkMessage(url));
      expect(textOf(result)).toBe(
        `Can't reach journeymapper at ${url}. Start it in the journeymapper folder with pnpm dev or pnpm start, then try again.`,
      );
    } finally {
      await offline.close();
    }
  });
});

/** The state with the draft of journey `journeyId` replaced by `draft`: what the model reads. */
function withDraft(state: WorkspaceState, journeyId: Id, draft: JourneySnapshot): WorkspaceState {
  const journey = state.journeys[journeyId];
  if (journey === undefined) {
    throw new Error(`The state has no journey ${journeyId}.`);
  }
  return { ...state, journeys: { ...state.journeys, [journeyId]: { ...journey, draft } } };
}

/** Version 1 of the frailty journey, as released with the seed. */
function frailtyVersion1(): Version {
  const version = local.store.state().versions[local.seed.versionIds.frailty ?? ''];
  if (version === undefined) {
    throw new Error('The seed has no version 1 of the frailty journey.');
  }
  return version;
}

/** What the model gives for version 1 of the frailty journey, which the tool says is official. */
function officialModelContext(input: {
  depth: ContextDepth;
  journeyId?: Id;
  focus?: ContextFocus;
}): BlueprintContext {
  const { journeyId } = frailty();
  const state = withDraft(local.store.state(), journeyId, frailtyVersion1().snapshot);
  const result = blueprintContext(state, input, SEED_NOW);
  if (!result.ok) {
    throw new Error(`The model refused the input: ${result.error.message}`);
  }
  return result.context;
}

/** Changes the frailty draft the way the app does, so it no longer equals version 1. */
async function changeFrailtyDraft(commands: AnyCommand[]): Promise<void> {
  const answer = await postAsApp(local, '/api/commands', {
    journeyId: frailty().journeyId,
    commands,
  });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  before = snapshotStore(local.store);
}

describe("get_blueprint_context with version 'official'", () => {
  it.each([1, 2, 3, 4] as const)(
    "returns version 1's depth %i projection and its brief, saying it is the official version",
    async (depth) => {
      const { journeyId } = frailty();
      const expected = {
        ...officialModelContext({ depth, journeyId }),
        version: 'official',
        brief: journeyBrief(frailtyVersion1().snapshot),
      };

      const result = await contextCall({ depth, journeyId, version: 'official' });

      expect(result.isError, textOf(result)).toBeFalsy();
      expect(result.structuredContent).toStrictEqual(expected);
      expect(textOf(result)).toBe(
        `'${FRAILTY_NAME}' at depth ${depth}, official version 1: 5 stages, 6 lanes, 28 elements.` +
          `\n\n${JSON.stringify(expected, null, 2)}`,
      );
      expect(result.structuredContent).toMatchObject({
        depth,
        version: 'official',
        journey: { id: journeyId, name: FRAILTY_NAME },
      });
    },
  );

  it('reads depth 1 by default, like the draft', async () => {
    const { journeyId } = frailty();

    const result = await contextCall({ journeyId, version: 'official' });

    expect(result.structuredContent).toMatchObject({ depth: 1, version: 'official' });
    expect(sentenceOf(result)).toBe(
      `'${FRAILTY_NAME}' at depth 1, official version 1: 5 stages, 6 lanes, 28 elements.`,
    );
  });

  it('keeps showing version 1 after the draft moves on, while the draft read shows the change', async () => {
    const { journeyId, stageId } = frailty();
    const accessCare = stageId('Access care');
    const original = frailtyVersion1().snapshot.stages[accessCare]?.name;
    expect(original).toBe('Access care');
    await changeFrailtyDraft([
      { type: 'renameStage', stageId: accessCare, name: 'Get care' },
      { type: 'removeStage', stageId: stageId('Return home'), cascade: true },
    ]);

    const official = await contextCall({ depth: 1, journeyId, version: 'official' });
    const draft = await contextCall({ depth: 1, journeyId, version: 'draft' });

    const stagesOf = (result: CallToolResult): string[] =>
      (result.structuredContent as { stages: { name: string }[] }).stages.map(
        (stage) => stage.name,
      );
    expect(stagesOf(official)).toStrictEqual([
      'Stay well',
      'Access care',
      'Cared for',
      'Manage change',
      'Return home',
    ]);
    expect(stagesOf(draft)).toStrictEqual(['Stay well', 'Get care', 'Cared for', 'Manage change']);
    expect(official.structuredContent).toStrictEqual({
      ...officialModelContext({ depth: 1, journeyId }),
      version: 'official',
      brief: journeyBrief(frailtyVersion1().snapshot),
    });
    // The brief follows the snapshot the call read: version 1's stages, not the draft's.
    expect(briefOf(official)).toContain('- Access care: ');
    expect(briefOf(official)).toContain('- Return home: ');
    expect(briefOf(draft)).toBe(journeyBrief(frailtyDraft()));
    expect(briefOf(draft)).toContain('- Get care: ');
    expect(briefOf(draft)).not.toContain('Return home');
    expect(sentenceOf(official)).toContain('official version 1: 5 stages');
    expect(sentenceOf(draft)).not.toContain('official');
  });

  it('finds a stage that only the official version has, when the draft has moved on', async () => {
    const { journeyId, stageId } = frailty();
    const returnHome = stageId('Return home');
    await changeFrailtyDraft([{ type: 'removeStage', stageId: returnHome, cascade: true }]);
    const focus = { kind: 'stage', id: returnHome } as const;

    const official = await contextCall({ depth: 2, journeyId, focus, version: 'official' });
    const draft = await contextCall({ depth: 2, journeyId, focus });

    expect(official.isError, textOf(official)).toBeFalsy();
    expect(official.structuredContent).toStrictEqual({
      ...officialModelContext({ depth: 2, journeyId, focus }),
      version: 'official',
      brief: stageBriefOf(frailtyVersion1().snapshot, returnHome),
    });
    expect(briefOf(official).startsWith('# Return home\n\nPart of ')).toBe(true);
    const elements = (official.structuredContent as { elements: { stageId: Id }[] }).elements;
    expect(elements.length).toBeGreaterThan(0);
    expect(elements.every((element) => element.stageId === returnHome)).toBe(true);
    expect(sentenceOf(official)).toMatch(
      /, official version 1: 5 stages, 6 lanes, \d+ elements\. Focused on the stage 'Return home'\.$/,
    );
    // The draft no longer has the stage, so the same focus is the model's plain NOT_FOUND there.
    expect(draft.isError).toBe(true);
    expect(textOf(draft)).toMatch(/\S/);
  });

  it('finds the journey from a focus alone, with no journey id', async () => {
    const { journeyId, elementId, stageId } = frailty();
    const focus = { kind: 'element', id: elementId('Reconcile the medicines list') } as const;

    const result = await contextCall({ depth: 2, focus, version: 'official' });

    expect(result.structuredContent).toStrictEqual({
      ...officialModelContext({ depth: 2, journeyId, focus }),
      version: 'official',
      brief: stageBriefOf(frailtyVersion1().snapshot, stageId('Cared for')),
    });
  });

  it('says NO_VERSION in plain words for a journey that has no official version, and reads its draft', async () => {
    const unversioned = await createJourneyThroughApi(local, 'Draft only');
    before = snapshotStore(local.store);
    branchesBefore = snapshotBranches(local.store);

    const official = await contextCall({ depth: 1, journeyId: unversioned, version: 'official' });
    const byFocus = await contextCall({
      depth: 2,
      focus: { kind: 'journey', id: unversioned },
      version: 'official',
    });
    const draft = await contextCall({ depth: 1, journeyId: unversioned });

    for (const result of [official, byFocus]) {
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toBeUndefined();
      expect(textOf(result)).toBe(
        '"Draft only" has no official version yet. Ask the person to release version 1 in My step.',
      );
      expect(textOf(result)).toBe(noVersionMessage('Draft only'));
    }
    expect(draft.isError).toBeFalsy();
    expect(draft.structuredContent).toMatchObject({
      version: 'draft',
      journey: { id: unversioned },
    });
  });

  it('gives the same plain errors as the draft for an id that is not found, or no journey at all', async () => {
    const unknown = `01J${'Z'.repeat(23)}`;
    for (const args of [
      { depth: 1, journeyId: unknown },
      { depth: 1 },
      { depth: 2, focus: { kind: 'stage', id: unknown } },
      {
        depth: 2,
        focus: { kind: 'service', id: local.seed.serviceId },
        journeyId: frailty().journeyId,
      },
    ]) {
      const draft = await contextCall(args);
      const official = await contextCall({ ...args, version: 'official' });

      expect(official.isError, JSON.stringify(args)).toBe(true);
      expect(textOf(official), JSON.stringify(args)).toBe(textOf(draft));
    }
  });

  it('makes no difference at depth 0, where there is no journey to read: it shows the draft either way', async () => {
    const { stageId } = frailty();
    await changeFrailtyDraft([
      { type: 'renameStage', stageId: stageId('Access care'), name: 'Get care' },
    ]);

    const draft = await contextCall({ depth: 0 });
    const official = await contextCall({ depth: 0, version: 'official' });

    expect(official.structuredContent).toStrictEqual(draft.structuredContent);
    expect(official.structuredContent).toStrictEqual(modelContext({ depth: 0 }));
    expect(official.structuredContent).not.toHaveProperty('brief');
    expect(JSON.stringify(official.structuredContent)).toContain('Get care');
    expect(sentenceOf(official)).toBe('The service overview: 1 service.');
  });

  it('counts freshness to the MCP process clock, as the draft does', async () => {
    const { journeyId } = frailty();
    const later = '2027-04-17T12:00:00.000Z';
    const laterClient = await connectClient(
      createMcpServer({ api: createLocalApi(local.url), now: () => later }),
    );
    try {
      const result = await laterClient.client.callTool({
        name: 'get_blueprint_context',
        arguments: { depth: 2, journeyId, version: 'official' },
      });

      const state = withDraft(local.store.state(), journeyId, frailtyVersion1().snapshot);
      const expected = blueprintContext(state, { depth: 2, journeyId }, later);
      if (!expected.ok) {
        throw new Error(expected.error.message);
      }
      const brief = journeyBrief(frailtyVersion1().snapshot);
      expect(result.structuredContent).toStrictEqual({
        ...expected.context,
        version: 'official',
        brief,
      });
      expect(result.structuredContent).not.toStrictEqual({
        ...officialModelContext({ depth: 2, journeyId }),
        version: 'official',
        brief,
      });
    } finally {
      await laterClient.close();
    }
  });
});

/** What `frailty()` gives: the journey's id and finders for its stages, lanes and elements. */
type Frailty = ReturnType<typeof frailty>;

/**
 * The focus kinds that decide which brief a call returns, each with the stage whose brief is
 * expected. The stage is written out here from the seed, not worked out the way the tool does:
 * a stage focus gives that stage's brief, an element focus the brief of the stage the element is
 * in, and a journey focus, a lane focus or no focus the journey's, which has no stage.
 */
interface BriefCase {
  what: string;
  focus?: (seed: Frailty) => ContextFocus;
  stage?: (seed: Frailty) => Id;
}

const BRIEF_CASES: readonly BriefCase[] = [
  { what: 'no focus' },
  { what: 'a journey focus', focus: ({ journeyId }) => ({ kind: 'journey', id: journeyId }) },
  { what: 'a lane focus', focus: ({ laneId }) => ({ kind: 'lane', id: laneId('Frontstage') }) },
  {
    what: 'a stage focus',
    focus: ({ stageId }) => ({ kind: 'stage', id: stageId('Access care') }),
    stage: ({ stageId }) => stageId('Access care'),
  },
  {
    what: 'an element focus in Access care',
    focus: ({ elementId }) => ({ kind: 'element', id: elementId('Draft the call summary') }),
    stage: ({ stageId }) => stageId('Access care'),
  },
  {
    what: 'an element focus in Cared for',
    focus: ({ elementId }) => ({ kind: 'element', id: elementId('Reconcile the medicines list') }),
    stage: ({ stageId }) => stageId('Cared for'),
  },
];

/** Every case at every depth that has a brief, as `it.each` rows: what, depth, the case. */
const BRIEF_ROWS = BRIEF_CASES.flatMap((briefCase) =>
  ([1, 2, 3, 4] as const).map((depth) => [briefCase.what, depth, briefCase] as const),
);

describe('the brief (DEPTH-CONTRACT 5)', () => {
  it.each(BRIEF_ROWS)(
    'is the model brief of the snapshot the call read, for %s at depth %i: the draft by default, version 1 for official',
    async (_what, depth, briefCase) => {
      const seed = frailty();
      const focus = briefCase.focus?.(seed);
      const stageId = briefCase.stage?.(seed);
      // Move the draft on, so that the draft and version 1 say different things in every case:
      // two stages are renamed (which every stage brief and the journey brief show) and one goes.
      await changeFrailtyDraft([
        { type: 'renameStage', stageId: seed.stageId('Access care'), name: 'Get care' },
        { type: 'renameStage', stageId: seed.stageId('Cared for'), name: 'Looked after' },
        { type: 'removeStage', stageId: seed.stageId('Return home'), cascade: true },
      ]);
      const draft = frailtyDraft();
      const official = frailtyVersion1().snapshot;
      const expectedDraft =
        stageId === undefined ? journeyBrief(draft) : stageBriefOf(draft, stageId);
      const expectedOfficial =
        stageId === undefined ? journeyBrief(official) : stageBriefOf(official, stageId);
      expect(expectedDraft).not.toBe(expectedOfficial);
      const args = { depth, journeyId: seed.journeyId, ...(focus === undefined ? {} : { focus }) };

      const fromDraft = await contextCall(args);
      const fromOfficial = await contextCall({ ...args, version: 'official' });

      expect(fromDraft.isError, textOf(fromDraft)).toBeFalsy();
      expect(fromOfficial.isError, textOf(fromOfficial)).toBeFalsy();
      expect(briefOf(fromDraft)).toBe(expectedDraft);
      expect(briefOf(fromOfficial)).toBe(expectedOfficial);
      // The brief is added to what the model gives and nothing else changes.
      expect(fromDraft.structuredContent).toStrictEqual({
        ...modelContext({ depth, journeyId: seed.journeyId, focus }),
        brief: expectedDraft,
      });
      expect(fromOfficial.structuredContent).toStrictEqual({
        ...officialModelContext({ depth, journeyId: seed.journeyId, focus }),
        version: 'official',
        brief: expectedOfficial,
      });
      // The brief names things in words and never by id.
      for (const brief of [briefOf(fromDraft), briefOf(fromOfficial)]) {
        expect(brief).not.toMatch(/\b01[0-9A-Z]{24}\b/u);
      }
    },
  );

  it('has no brief at depth 0, with or without a focus, and whichever version is asked for', async () => {
    const { stageId } = frailty();
    const calls: Record<string, unknown>[] = [
      { depth: 0 },
      { depth: 0, focus: { kind: 'service', id: local.seed.serviceId } },
      { depth: 0, focus: { kind: 'stage', id: stageId('Access care') } },
      { depth: 0, version: 'official' },
    ];
    for (const args of calls) {
      const result = await contextCall(args);

      expect(result.isError, JSON.stringify(args)).toBeFalsy();
      expect(result.structuredContent, JSON.stringify(args)).not.toHaveProperty('brief');
      expect(textOf(result), JSON.stringify(args)).not.toContain('"brief"');
    }
  });

  it('keeps the text block a sentence, a blank line and the result as JSON, with the brief in it', async () => {
    const { stageId } = frailty();
    const focus = { kind: 'stage', id: stageId('Access care') };

    for (const version of ['draft', 'official']) {
      const result = await contextCall({
        depth: 3,
        focus,
        version,
        journeyId: frailty().journeyId,
      });

      const text = textOf(result);
      const split = text.indexOf('\n\n');
      expect(text.slice(0, split), version).toBe(sentenceOf(result));
      expect(JSON.parse(text.slice(split + 2)), version).toStrictEqual(result.structuredContent);
      expect(text.slice(split + 2), version).toBe(
        JSON.stringify(result.structuredContent, null, 2),
      );
      expect(text, version).toContain('"brief": "# Access care\\n\\nPart of ');
    }
  });

  it('is the stage brief for a stage focus: what an agent there follows, including when to escalate and the hard limits', async () => {
    const { journeyId, stageId } = frailty();

    const result = await contextCall({
      depth: 1,
      journeyId,
      focus: { kind: 'stage', id: stageId('Access care') },
    });

    const brief = briefOf(result);
    expect(brief.startsWith(`# Access care\n\nPart of ${FRAILTY_NAME}.\n\n## Purpose\n`)).toBe(
      true,
    );
    for (const heading of [
      'Purpose',
      'What good looks like',
      'Who does what',
      'Agents',
      'When to escalate',
      'Hard limits',
      'Hand-offs',
    ]) {
      expect(brief, heading).toContain(`\n## ${heading}\n`);
    }
    expect(brief).toContain(
      '- Intake assistant, on "Draft the call summary": suggests; a person decides and acts. Accountable: Clinical lead. Escalates to: Duty nurse.',
    );
    expect(brief).toContain('"Draft the call summary" escalates to "Decide how urgent it is".');
    expect(brief).toContain('- An agent never makes a clinical decision');
  });

  it('is the journey brief for a journey focus, a lane focus and no focus: the stages, roles, agents and hard limits', async () => {
    const { journeyId, laneId } = frailty();

    for (const focus of [
      undefined,
      { kind: 'journey', id: journeyId },
      { kind: 'lane', id: laneId('Frontstage') },
    ]) {
      const result = await contextCall({
        depth: 2,
        journeyId,
        ...(focus === undefined ? {} : { focus }),
      });

      const brief = briefOf(result);
      expect(brief.startsWith(`# ${FRAILTY_NAME}\n\n## Purpose\n`), JSON.stringify(focus)).toBe(
        true,
      );
      for (const heading of ['Stages', 'Roles', 'Agents', 'Hard limits']) {
        expect(brief, heading).toContain(`\n## ${heading}\n`);
      }
      expect(brief).not.toContain('\n## When to escalate\n');
      expect(brief).toContain('- Return home: ');
      expect(brief).toContain(
        '- Intake assistant, on "Draft the call summary" in Access care: suggests; a person decides and acts.',
      );
    }
  });

  it('says what went wrong in plain words, and files nothing, when an element is in a stage that is not there', async () => {
    const seed = frailty();
    const state = structuredClone(local.store.state());
    const element =
      state.journeys[seed.journeyId]?.draft.elements[seed.elementId('Draft the call summary')];
    if (element === undefined) {
      throw new Error('The seed has no such element.');
    }
    const missing = `01J${'Z'.repeat(23)}`;
    element.stageId = missing;
    const broken = await connectClient(
      createMcpServer({
        api: fakeApi({ state: () => Promise.resolve({ ok: true, value: { seq: 1, state } }) }),
        now: () => SEED_NOW,
      }),
    );
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const result = await broken.client.callTool({
        name: 'get_blueprint_context',
        arguments: {
          depth: 2,
          focus: { kind: 'element', id: seed.elementId('Draft the call summary') },
        },
      });

      expect(result.isError).toBe(true);
      expect(result.structuredContent).toBeUndefined();
      expect(textOf(result)).toBe(
        `get_blueprint_context failed inside journeymapper's MCP server, so it did nothing. Try again; if it fails again, tell the person what happened. The error was: There is no stage with the id ${missing}. Check the id and send the command again.`,
      );
      expect(logged).toHaveBeenCalledTimes(1);
    } finally {
      logged.mockRestore();
      await broken.close();
    }
  });
});

// --- Sources (CONTEXT-CONTRACT 2.4 and 2.5) ----------------------------------------------------

/** The step the sources below are on, and the two other steps that get one each. */
const SOURCED_STEP = 'Draft the call summary';

/** How many steps of the frailty seed already have sources, written by hand from the seed. */
const SEED_STEPS_WITH_SOURCES = 6;

/** A source checked a fortnight before the seed's clock, and one checked 169 days before it. */
const FRESH_CHECKED = '2026-10-03T12:00:00.000Z';
const STALE_CHECKED = '2026-05-01T12:00:00.000Z';

/** The frailty draft with sources on its steps: a fresh one, a stale one and one with no location. */
async function addFrailtySources(): Promise<{ elementId: Id; staleId: Id; freshId: Id }> {
  const { elementId } = frailty();
  const stepId = elementId(SOURCED_STEP);
  const freshId = newId();
  const staleId = newId();
  const bareId = newId();
  await changeFrailtyDraft([
    {
      type: 'addSource',
      elementId: stepId,
      source: {
        id: freshId,
        label: 'Local discharge policy',
        system: 'SharePoint',
        url: 'https://example.org/policies/discharge',
        freshness: { verifiedAt: FRESH_CHECKED, verifiedBy: LOCAL_USER },
      },
    },
    {
      type: 'addSource',
      elementId: stepId,
      source: {
        id: staleId,
        label: 'Frailty register guidance',
        system: 'Notion',
        freshness: { verifiedAt: STALE_CHECKED, verifiedBy: LOCAL_USER },
      },
    },
    {
      type: 'addSource',
      elementId: elementId('Open the shared care record'),
      source: {
        id: bareId,
        label: 'Information-sharing agreement',
        freshness: { verifiedAt: STALE_CHECKED, verifiedBy: LOCAL_USER },
      },
    },
  ]);
  return { elementId: stepId, staleId, freshId };
}

describe('sources in the context and the brief', () => {
  it('shows each step its sources at depth 3, with stale as the model says it, and none before depth 3', async () => {
    const { journeyId } = frailty();
    const { elementId, staleId, freshId } = await addFrailtySources();

    const three = await contextCall({ depth: 3, journeyId });
    const two = await contextCall({ depth: 2, journeyId });

    expect(three.isError, textOf(three)).toBeFalsy();
    const elements = (
      three.structuredContent as {
        elements: { id: Id; sources: { id: Id; label: string; stale: boolean }[] }[];
      }
    ).elements;
    const sourced = elements.find((element) => element.id === elementId);
    expect(sourced?.sources).toStrictEqual([
      {
        id: freshId,
        label: 'Local discharge policy',
        system: 'SharePoint',
        url: 'https://example.org/policies/discharge',
        freshness: { verifiedAt: FRESH_CHECKED, verifiedBy: LOCAL_USER, days: 14 },
        stale: false,
      },
      {
        id: staleId,
        label: 'Frailty register guidance',
        system: 'Notion',
        freshness: { verifiedAt: STALE_CHECKED, verifiedBy: LOCAL_USER, days: 169 },
        stale: true,
      },
    ]);
    // A step with no source has an empty list, and the whole result is the model's own. Six steps
    // have sources in the seed (seed/src/frailty.ts), and this test gives two more of its own.
    expect(elements.filter((element) => element.sources.length === 0).length).toBe(
      elements.length - (SEED_STEPS_WITH_SOURCES + 2),
    );
    expect(three.structuredContent).toStrictEqual({
      ...modelContext({ depth: 3, journeyId }),
      brief: journeyBrief(frailtyDraft()),
    });
    // Depth 2 doesn't have them.
    expect(JSON.stringify(two.structuredContent)).not.toContain('"sources"');
  });

  it("ends the line of a stale source in a stage brief with how long it has not been checked, counted to the tool's clock", async () => {
    const { journeyId, stageId } = frailty();
    await addFrailtySources();
    const focus = { kind: 'stage', id: stageId('Access care') } as const;

    const result = await contextCall({ depth: 1, journeyId, focus });

    const brief = briefOf(result);
    expect(brief).toContain('\n## Sources\n');
    // The fresh source is plain; the stale one, which has no location, says how long: 169 days
    // from 1 May to 17 October.
    expect(brief).toContain(
      `- "${SOURCED_STEP}": Local discharge policy (SharePoint, https://example.org/policies/discharge); ` +
        'Frailty register guidance (Notion), not checked for 169 days',
    );
    expect(brief).toBe(stageBriefOf(frailtyDraft(), focus.id));
    // A source can't be stale without a clock, so the model's brief with none has no suffix, and
    // this one is the brief with the call's.
    const withoutClock = stageBrief(frailtyDraft(), focus.id);
    if (!withoutClock.ok) {
      throw new Error(withoutClock.error.message);
    }
    expect(withoutClock.brief).not.toContain('not checked for');
    expect(brief).not.toBe(withoutClock.brief);
    // A stage with no source says so: Manage change is the one stage the seed gives none.
    const other = await contextCall({
      depth: 1,
      journeyId,
      focus: { kind: 'stage', id: stageId('Manage change') },
    });
    expect(briefOf(other)).toContain('\n## Sources\nNo sources are recorded.');
    expect(briefOf(other)).not.toContain('not checked for');
  });

  it("counts the days to the tool's clock, so a later clock gives a bigger number and turns a source stale", async () => {
    const { journeyId, elementId } = frailty();
    const later = '2026-12-17T12:00:00.000Z';
    await addFrailtySources();
    const focus = { kind: 'element', id: elementId(SOURCED_STEP) } as const;
    const laterClient = await connectClient(
      createMcpServer({ api: createLocalApi(local.url), now: () => later }),
    );
    try {
      const result = await laterClient.client.callTool({
        name: 'get_blueprint_context',
        arguments: { depth: 2, journeyId, focus },
      });

      // 1 May to 17 December is 230 days. The policy, checked on 3 October, is 75 days old: not
      // stale yet, so its line has no suffix.
      expect(briefOf(result)).toContain(
        `- "${SOURCED_STEP}": Local discharge policy (SharePoint, https://example.org/policies/discharge); ` +
          'Frailty register guidance (Notion), not checked for 230 days',
      );
    } finally {
      await laterClient.close();
    }
  });

  it("marks a stale source in the official version's stage brief too", async () => {
    const { journeyId, stageId, elementId } = frailty();
    const state = structuredClone(local.store.state());
    const version = state.versions[local.seed.versionIds.frailty ?? ''];
    const step = version?.snapshot.elements[elementId(SOURCED_STEP)];
    if (version === undefined || step === undefined) {
      throw new Error('The seed has no version 1 with that step.');
    }
    step.sources = [
      {
        id: newId(),
        label: 'Frailty register guidance',
        system: 'Notion',
        freshness: { verifiedAt: STALE_CHECKED, verifiedBy: LOCAL_USER },
      },
    ];
    const fake = await connectClient(
      createMcpServer({
        api: fakeApi({ state: () => Promise.resolve({ ok: true, value: { seq: 1, state } }) }),
        now: () => SEED_NOW,
      }),
    );
    try {
      const result = await fake.client.callTool({
        name: 'get_blueprint_context',
        arguments: {
          depth: 1,
          journeyId,
          focus: { kind: 'stage', id: stageId('Access care') },
          version: 'official',
        },
      });

      expect(result.isError, textOf(result)).toBeFalsy();
      expect(briefOf(result)).toContain(
        `- "${SOURCED_STEP}": Frailty register guidance (Notion), not checked for 169 days`,
      );
      expect(briefOf(result)).toBe(
        stageBriefOf(version.snapshot, stageId('Access care'), SEED_NOW),
      );
    } finally {
      await fake.close();
    }
  });
});

describe('tools/list', () => {
  it('shows get_blueprint_context with its title, read-only annotations and described input', async () => {
    const { tools } = await connected.client.listTools();
    const tool = tools.find((candidate) => candidate.name === 'get_blueprint_context');

    expect(tool?.title).toBe('Read a blueprint');
    expect(tool?.annotations).toStrictEqual({ readOnlyHint: true, openWorldHint: false });
    expect(tool?.description).toMatch(/list_journeys first/);
    expect(tool?.description).toMatch(/depth 2/);
    expect(tool?.description).toMatch(/only reads: nothing changes/);
    expect(tool?.inputSchema).toMatchObject({
      type: 'object',
      additionalProperties: false,
      properties: {
        depth: { enum: [0, 1, 2, 3, 4], default: 1 },
        journeyId: { type: 'string' },
        focus: {
          type: 'object',
          additionalProperties: false,
          required: ['kind', 'id'],
          properties: {
            kind: { enum: ['service', 'journey', 'stage', 'lane', 'element'] },
            id: { type: 'string' },
          },
        },
        version: { enum: ['draft', 'official'], default: 'draft' },
      },
    });
    expect(tool?.inputSchema).not.toHaveProperty('required');
    expect(tool?.description).toMatch(/with version official/);
    expect(tool?.description).toMatch(/Before you record a branch, read the official version/);
    expect(tool?.description).toContain(
      'At depths 1 to 4 the result also has a brief, the plain-language summary an agent working there should follow, including when to escalate and the hard limits: ' +
        "the stage's brief for a stage or element focus, otherwise the journey's.",
    );
  });

  it('describes each depth, the focus rule and the two versions in the input', async () => {
    const { tools } = await connected.client.listTools();
    const tool = tools.find((candidate) => candidate.name === 'get_blueprint_context');
    const properties = tool?.inputSchema.properties as Record<string, { description?: string }>;

    const depth = properties.depth?.description ?? '';
    for (const part of ['0:', '1 (the default):', '2:', '3:', '4:']) {
      expect(depth, part).toContain(part);
    }
    expect(properties.focus?.description).toMatch(/Stages and lanes are always all listed/);
    expect(properties.version?.description).toMatch(/draft \(the default\)/);
    expect(properties.version?.description).toMatch(/official is the journey's official version/);
    expect(properties.version?.description).toMatch(/no official version answers that it has none/);
    for (const [field, schema] of Object.entries(properties)) {
      expect(schema, field).toHaveProperty('description');
    }
  });
});

describe('contextSentence', () => {
  it('names the official version when it is given one', () => {
    const context = modelContext({ depth: 1, journeyId: frailty().journeyId });
    expect(contextSentence(context, undefined, 1)).toBe(
      `'${FRAILTY_NAME}' at depth 1, official version 1: 5 stages, 6 lanes, 28 elements.`,
    );
    expect(contextSentence(context, undefined, 3)).toBe(
      `'${FRAILTY_NAME}' at depth 1, official version 3: 5 stages, 6 lanes, 28 elements.`,
    );
  });

  /** The frailty journey at depth 1, which the sentence tests then cut down or refocus. */
  function depthOne(): JourneyContext1 {
    const context = modelContext({ depth: 1, journeyId: frailty().journeyId });
    if (context.depth !== 1) {
      throw new Error('Expected a depth 1 context.');
    }
    return context;
  }

  it('counts one of each in the singular and none as 0', () => {
    const context = depthOne();
    const one = {
      ...context,
      stages: context.stages.slice(0, 1),
      lanes: context.lanes.slice(0, 1),
      elements: context.elements.slice(0, 1),
    };
    expect(contextSentence(one)).toBe(`'${FRAILTY_NAME}' at depth 1: 1 stage, 1 lane, 1 element.`);
    expect(contextSentence({ ...context, stages: [], lanes: [], elements: [] })).toBe(
      `'${FRAILTY_NAME}' at depth 1: 0 stages, 0 lanes, 0 elements.`,
    );
  });

  it("names a focus the context doesn't hold by its kind and id", () => {
    const elsewhere = { kind: 'lane', id: `01J${'Z'.repeat(23)}` } as const;
    expect(contextSentence(depthOne(), elsewhere)).toBe(
      `'${FRAILTY_NAME}' at depth 1: 5 stages, 6 lanes, 28 elements. Focused on the lane ${elsewhere.id}.`,
    );
  });
});
