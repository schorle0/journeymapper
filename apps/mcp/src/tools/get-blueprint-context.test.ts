import { blueprintContext, isId } from '@journeymapper/model';
import type {
  BlueprintContext,
  ContextDepth,
  ContextFocus,
  Id,
  JourneyContext1,
} from '@journeymapper/model';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLocalApi, networkMessage } from '../api.js';
import { createMcpServer } from '../server.js';
import { connectClient, SEED_NOW, snapshotStore, startSeededServer } from '../testing.js';
import type { ConnectedClient, SeededServer, StoreSnapshot } from '../testing.js';
import { contextSentence } from './get-blueprint-context.js';

// `get_blueprint_context` (MCP-CONTRACT 7.5) against a real seeded local server, through a real
// MCP client: every depth, focus, the model's own errors, plain input errors, the server
// unreachable, and that every call leaves the blueprint alone (section 6, part 4).

const FRAILTY_NAME = 'Frailty pathway, end to end (demo)';

let local: SeededServer;
let connected: ConnectedClient;
let before: StoreSnapshot;

beforeEach(async () => {
  local = await startSeededServer();
  connected = await connectClient(
    createMcpServer({ api: createLocalApi(local.url), now: () => SEED_NOW }),
  );
  before = snapshotStore(local.store);
});

afterEach(async () => {
  try {
    // Every call in every test leaves the log and the state exactly as they were.
    expect(before.lastSeq).toBeGreaterThan(0);
    expect(snapshotStore(local.store)).toStrictEqual(before);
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
            { id: journeyId, name: FRAILTY_NAME, stageCount: 5, laneCount: 6, elementCount: 27 },
            { id: journeyIdOf('medicines'), name: 'Medication reconciliation (demo)' },
          ],
        },
      ],
    });
  });

  it.each([1, 2, 3, 4] as const)(
    "returns the model's depth %i projection of the frailty journey, counted in the sentence",
    async (depth) => {
      const { journeyId } = frailty();
      const expected = modelContext({ depth, journeyId });

      const result = await contextCall({ depth, journeyId });

      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toStrictEqual(expected);
      expect(textOf(result)).toBe(
        `'${FRAILTY_NAME}' at depth ${depth}: 5 stages, 6 lanes, 27 elements.\n\n${JSON.stringify(expected, null, 2)}`,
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

    expect(result.structuredContent).toStrictEqual(modelContext({ depth: 1, journeyId }));
    expect(result.structuredContent).toMatchObject({ depth: 1, version: 'draft' });
    expect(sentenceOf(result)).toBe(
      `'${FRAILTY_NAME}' at depth 1: 5 stages, 6 lanes, 27 elements.`,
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

      expect(result.structuredContent).toStrictEqual(modelContext({ depth: 2, journeyId }, later));
      expect(result.structuredContent).not.toStrictEqual(modelContext({ depth: 2, journeyId }));
    } finally {
      await laterClient.close();
    }
  });

  describe('with a focus', () => {
    it("narrows to a stage's elements, lists every stage and lane, and names the stage", async () => {
      const { journeyId, stageId } = frailty();
      const focus = { kind: 'stage', id: stageId('Access care') } as const;
      const expected = modelContext({ depth: 2, journeyId, focus });

      const result = await contextCall({ depth: 2, journeyId, focus });

      expect(result.structuredContent).toStrictEqual(expected);
      expect(sentenceOf(result)).toBe(
        `'${FRAILTY_NAME}' at depth 2: 5 stages, 6 lanes, 6 elements. Focused on the stage 'Access care'.`,
      );
      expect(result.structuredContent).toMatchObject({ focus });
    });

    it("narrows to a lane's elements and names the lane", async () => {
      const { journeyId, laneId } = frailty();
      const focus = { kind: 'lane', id: laneId('Frontstage') } as const;

      const result = await contextCall({ depth: 1, journeyId, focus });

      expect(result.structuredContent).toStrictEqual(modelContext({ depth: 1, journeyId, focus }));
      expect(sentenceOf(result)).toBe(
        `'${FRAILTY_NAME}' at depth 1: 5 stages, 6 lanes, 8 elements. Focused on the lane 'Frontstage'.`,
      );
    });

    it('narrows to one element and names it by its title, finding the journey from the focus alone', async () => {
      const { elementId } = frailty();
      const focus = { kind: 'element', id: elementId('Reconcile the medicines list') } as const;

      const result = await contextCall({ depth: 3, focus });

      expect(result.structuredContent).toStrictEqual(
        modelContext({ depth: 3, journeyId: journeyIdOf('frailty'), focus }),
      );
      expect(sentenceOf(result)).toBe(
        `'${FRAILTY_NAME}' at depth 3: 5 stages, 6 lanes, 1 element. Focused on the element 'Reconcile the medicines list'.`,
      );
    });

    it('takes every element for a journey focus and names the journey', async () => {
      const { journeyId } = frailty();
      const focus = { kind: 'journey', id: journeyId } as const;

      const result = await contextCall({ depth: 1, focus });

      expect(result.structuredContent).toStrictEqual(modelContext({ depth: 1, focus }));
      expect(sentenceOf(result)).toBe(
        `'${FRAILTY_NAME}' at depth 1: 5 stages, 6 lanes, 27 elements. Focused on the journey '${FRAILTY_NAME}'.`,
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
    ['a released version', { version: 'released' }, 'version: Invalid input: expected "draft"'],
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
        version: { const: 'draft', default: 'draft' },
      },
    });
    expect(tool?.inputSchema).not.toHaveProperty('required');
  });

  it('describes each depth, the focus rule and the draft-only rule in the input', async () => {
    const { tools } = await connected.client.listTools();
    const tool = tools.find((candidate) => candidate.name === 'get_blueprint_context');
    const properties = tool?.inputSchema.properties as Record<string, { description?: string }>;

    const depth = properties.depth?.description ?? '';
    for (const part of ['0:', '1 (the default):', '2:', '3:', '4:']) {
      expect(depth, part).toContain(part);
    }
    expect(properties.focus?.description).toMatch(/Stages and lanes are always all listed/);
    expect(properties.version?.description).toMatch(/Only the draft can be read so far/);
    for (const [field, schema] of Object.entries(properties)) {
      expect(schema, field).toHaveProperty('description');
    }
  });
});

describe('contextSentence', () => {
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
      `'${FRAILTY_NAME}' at depth 1: 5 stages, 6 lanes, 27 elements. Focused on the lane ${elsewhere.id}.`,
    );
  });
});
