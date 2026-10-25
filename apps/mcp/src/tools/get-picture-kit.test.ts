import type { WorkspaceState } from '@journeymapper/model';
import { emptyRecords } from '@journeymapper/model';
import {
  fixtureCast,
  IDS,
  smallJourneySnapshot,
  visualJourneySnapshot,
} from '@journeymapper/model/testing';
import { describeKit, expressionFor } from '@journeymapper/scenes/recipe';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLocalApi, networkMessage } from '../api.js';
import { createMcpServer } from '../server.js';
import {
  connectClient,
  fakeApi,
  SEED_NOW,
  snapshotBranches,
  snapshotFlow,
  snapshotStore,
  startSeededServer,
} from '../testing.js';
import type { ConnectedClient, SeededServer } from '../testing.js';
import { feelingRule, PICTURE_KIT_SUMMARY, pictureKitSentence } from './get-picture-kit.js';
import type { GetPictureKitResult } from './get-picture-kit.js';
import { unknownJourneyMessage } from './lint-blueprint.js';

// `get_picture_kit` (VISUAL-CONTRACT 6): the kit's own vocabulary and recipe schema, the journey's
// draft cast with each look, and the rule that a feeling gives the subject a face. Against a
// workspace held in memory, so the cast is exact, and against a real seeded server, for the
// plain errors and that the call changes nothing.

function workspace(...journeys: WorkspaceState['journeys'][string]['draft'][]): WorkspaceState {
  return {
    services: {},
    journeys: Object.fromEntries(
      journeys.map((draft) => [draft.journey.id, { draft, records: emptyRecords() }]),
    ),
    versions: {},
  };
}

async function connectTo(state: WorkspaceState): Promise<ConnectedClient> {
  return await connectClient(
    createMcpServer({
      api: fakeApi({ state: () => Promise.resolve({ ok: true, value: { seq: 1, state } }) }),
      now: () => SEED_NOW,
    }),
  );
}

function textOf(result: CallToolResult): string {
  expect(result.content).toHaveLength(1);
  const [block] = result.content;
  if (block?.type !== 'text') {
    throw new Error('Expected one text block.');
  }
  return block.text;
}

function structuredOf(result: CallToolResult): GetPictureKitResult {
  expect(result.isError, textOf(result)).toBeFalsy();
  return result.structuredContent as GetPictureKitResult;
}

async function kitCall(
  client: ConnectedClient,
  args: Record<string, unknown> = {},
): Promise<CallToolResult> {
  return await client.client.callTool({ name: 'get_picture_kit', arguments: args });
}

const OTHER_JOURNEY = {
  ...smallJourneySnapshot,
  journey: { ...smallJourneySnapshot.journey, id: IDS.service, name: 'Another journey' },
};

describe('get_picture_kit on a journey with a cast', () => {
  let connected: ConnectedClient;

  beforeEach(async () => {
    connected = await connectTo(workspace(visualJourneySnapshot));
  });

  afterEach(async () => {
    await connected.close();
  });

  it("returns the kit's vocabulary and schema as the kit gives them, the journey and its cast by name, and the rule", async () => {
    const result = await kitCall(connected, { journeyId: IDS.journey });

    const structured = structuredOf(result);
    expect(structured.kit).toStrictEqual(describeKit());
    expect(structured.journeyId).toBe(IDS.journey);
    expect(structured.journeyName).toBe(visualJourneySnapshot.journey.name);
    expect(structured.cast).toStrictEqual(
      [fixtureCast.amara, fixtureCast.femi, fixtureCast.grace].map(({ id, name, role, look }) => ({
        id,
        name,
        role,
        look,
      })),
    );
    expect(structured.feelingRule).toStrictEqual(feelingRule());
    // The vocabulary carries the recipe's JSON Schema, which Claude writes against.
    expect(structured.kit.schema).toMatchObject({ type: 'object' });
    expect(Object.keys(structured.kit.settings)).toContain('kitchen');
  });

  it('says it in a sentence and a summary line, then the vocabulary and the cast as compact JSON', async () => {
    const result = await kitCall(connected, { journeyId: IDS.journey });

    const lines = textOf(result).split('\n');
    // Two lines of words, a blank line, and the JSON on one line with no indentation.
    expect(lines).toHaveLength(4);
    const [first, summary, blank, json] = lines;
    expect(first).toBe(
      `The picture kit, version ${describeKit().kit}. '${visualJourneySnapshot.journey.name}' has 3 people in its cast: Amara, Femi, Grace.`,
    );
    expect(summary).toBe(PICTURE_KIT_SUMMARY);
    expect(summary).toContain('-2 upset, -1 worried, 0 neutral, +1 content, +2 happy');
    expect(summary).toContain('it is in the structured result');
    expect(blank).toBe('');
    expect(json).toBe(JSON.stringify(JSON.parse(json ?? '')));
  });

  it('leaves the recipe schema and the feeling rule out of the text, and keeps everything in the structured result', async () => {
    const result = await kitCall(connected, { journeyId: IDS.journey });
    const structured = structuredOf(result);
    const json = JSON.parse(textOf(result).split('\n')[3] ?? '') as Record<string, unknown>;

    // The text: the vocabulary without its schema, then the journey and its cast.
    const { schema, ...vocabulary } = describeKit();
    expect(json).toStrictEqual({
      kit: vocabulary,
      journeyId: IDS.journey,
      journeyName: visualJourneySnapshot.journey.name,
      cast: structured.cast,
    });
    expect(json.kit).not.toHaveProperty('schema');
    expect(json).not.toHaveProperty('feelingRule');
    expect(textOf(result)).not.toContain(JSON.stringify(schema));
    // The structured result keeps all of it.
    expect(structured.kit).toStrictEqual({ ...vocabulary, schema });
    expect(structured.kit.schema).toMatchObject({ type: 'object' });
    expect(structured.feelingRule).toStrictEqual(feelingRule());
  });

  it('is far smaller than the same result with indentation and the schema', async () => {
    const result = await kitCall(connected, { journeyId: IDS.journey });
    const compact = Buffer.byteLength(textOf(result), 'utf8');
    const before = Buffer.byteLength(
      `sentence\n\n${JSON.stringify(structuredOf(result), null, 2)}`,
      'utf8',
    );

    console.info(`get_picture_kit's text is ${compact} bytes, was ${before}.`);
    expect(compact).toBeLessThan(before / 2);
  });

  it('reads the cast of the only journey when none is named', async () => {
    const result = await kitCall(connected);

    expect(structuredOf(result).journeyId).toBe(IDS.journey);
    expect(structuredOf(result).cast?.map((member) => member.name)).toStrictEqual([
      'Amara',
      'Femi',
      'Grace',
    ]);
  });

  it('gives each look as the journey holds it, so a recipe can be written for the person', async () => {
    const structured = structuredOf(await kitCall(connected, { journeyId: IDS.journey }));
    const grace = structured.cast?.find((member) => member.name === 'Grace');
    expect(grace?.look).toStrictEqual(fixtureCast.grace.look);
  });
});

describe('get_picture_kit on a journey without a cast, or with several journeys', () => {
  it('says there is no cast yet and how to add one', async () => {
    const connected = await connectTo(workspace(smallJourneySnapshot));
    try {
      const result = await kitCall(connected);
      expect(structuredOf(result).cast).toStrictEqual([]);
      expect(textOf(result).split('\n')[0]).toBe(
        `The picture kit, version ${describeKit().kit}. '${smallJourneySnapshot.journey.name}' has no cast yet: add the people the pictures need with addCastMember in the same suggestion as the recipes that name them.`,
      );
    } finally {
      await connected.close();
    }
  });

  it('gives the kit alone, and says to name a journey, when there are several and none is named', async () => {
    const connected = await connectTo(workspace(visualJourneySnapshot, OTHER_JOURNEY));
    try {
      const result = await kitCall(connected);
      const structured = structuredOf(result);
      expect(structured.kit).toStrictEqual(describeKit());
      expect(structured).not.toHaveProperty('journeyId');
      expect(structured).not.toHaveProperty('journeyName');
      expect(structured).not.toHaveProperty('cast');
      expect(structured.feelingRule).toStrictEqual(feelingRule());
      const lines = textOf(result).split('\n');
      expect(lines[0]).toBe(
        `The picture kit, version ${describeKit().kit}. Give journeyId to read a journey's cast.`,
      );
      expect(lines[1]).toBe(PICTURE_KIT_SUMMARY);
      const json = JSON.parse(lines[3] ?? '') as Record<string, unknown>;
      expect(Object.keys(json)).toStrictEqual(['kit']);
    } finally {
      await connected.close();
    }
  });

  it('gives the kit alone when journeymapper holds no journey', async () => {
    const connected = await connectTo(workspace());
    try {
      const structured = structuredOf(await kitCall(connected));
      expect(structured).not.toHaveProperty('cast');
    } finally {
      await connected.close();
    }
  });

  it('reads the cast of the journey named when there are several', async () => {
    const connected = await connectTo(workspace(visualJourneySnapshot, OTHER_JOURNEY));
    try {
      const named = structuredOf(await kitCall(connected, { journeyId: IDS.service }));
      expect(named.journeyName).toBe('Another journey');
      expect(named.cast).toStrictEqual([]);
    } finally {
      await connected.close();
    }
  });

  it('does not take the id of a step for the id of a journey', async () => {
    const connected = await connectTo(workspace(visualJourneySnapshot));
    try {
      const result = await kitCall(connected, { journeyId: IDS.elements.leaveWard });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(unknownJourneyMessage(IDS.elements.leaveWard));
    } finally {
      await connected.close();
    }
  });
});

describe('the rule that a feeling gives a face', () => {
  it('lists the expression each score gives, from the kit', () => {
    const rule = feelingRule();
    expect(rule.expressions).toStrictEqual({
      '-2': 'upset',
      '-1': 'worried',
      '0': 'neutral',
      '1': 'content',
      '2': 'happy',
    });
    for (const score of [-2, -1, 0, 1, 2] as const) {
      expect(rule.expressions[`${score}`]).toBe(expressionFor(score));
    }
  });

  it('says whose face, what overrides it and what to do in a recipe', () => {
    const { rule } = feelingRule();
    expect(rule).toContain("A step's feeling sets the expression of its recipe's subject");
    expect(rule).toContain("the recipe's first person when it has none");
    expect(rule).toContain('a person whose expression the recipe sets itself');
    expect(rule).toContain('without an expression for its subject');
  });
});

describe('pictureKitSentence', () => {
  const kit = describeKit();

  it.each([
    [
      undefined,
      undefined,
      `The picture kit, version ${kit.kit}. Give journeyId to read a journey's cast.`,
    ],
    [
      'Frailty',
      [],
      `The picture kit, version ${kit.kit}. 'Frailty' has no cast yet: add the people the pictures need with addCastMember in the same suggestion as the recipes that name them.`,
    ],
    [
      'Frailty',
      [{ id: '1', name: 'Grace', role: 'Older person', look: {} }],
      `The picture kit, version ${kit.kit}. 'Frailty' has 1 person in its cast: Grace.`,
    ],
    [
      'Frailty',
      [
        { id: '1', name: 'Grace', role: 'Older person', look: {} },
        { id: '2', name: 'Amara', role: 'Carer', look: {} },
      ],
      `The picture kit, version ${kit.kit}. 'Frailty' has 2 people in its cast: Grace, Amara.`,
    ],
  ] as const)('writes %j with %j', (name, cast, expected) => {
    expect(pictureKitSentence(kit, name, cast)).toBe(expected);
  });
});

describe('get_picture_kit against a real seeded server', () => {
  let local: SeededServer;
  let connected: ConnectedClient;

  beforeEach(async () => {
    local = await startSeededServer();
    connected = await connectClient(
      createMcpServer({ api: createLocalApi(local.url), now: () => SEED_NOW }),
    );
  });

  afterEach(async () => {
    await connected.close();
    await local.close();
  });

  it('is read-only and changes nothing, for the blueprint, the branches or the decision flow', async () => {
    const store = snapshotStore(local.store);
    const branches = snapshotBranches(local.store);
    const flow = snapshotFlow(local.store);
    const journeyId = local.seed.journeyIds.frailty;

    const result = await kitCall(connected, { journeyId });
    await kitCall(connected);
    await kitCall(connected, { journeyId: 'frailty' });

    expect(structuredOf(result).kit).toStrictEqual(describeKit());
    expect(snapshotStore(local.store)).toStrictEqual(store);
    expect(snapshotBranches(local.store)).toStrictEqual(branches);
    expect(snapshotFlow(local.store)).toStrictEqual(flow);
    expect(local.store.suggestionsRev()).toBe(0);
  });

  it('says what it can not read in plain words', async () => {
    const unknown = `01J${'Z'.repeat(23)}`;

    const missing = await kitCall(connected, { journeyId: unknown });
    const bad = await kitCall(connected, { journeyId: 'frailty' });
    const extra = await kitCall(connected, { journeyId: local.seed.journeyIds.frailty, depth: 2 });

    expect(missing.isError).toBe(true);
    expect(textOf(missing)).toBe(unknownJourneyMessage(unknown));
    expect(bad.isError).toBe(true);
    expect(textOf(bad).split('\n')).toStrictEqual([
      "The input for get_picture_kit isn't valid, so nothing was done. Fix it and call get_picture_kit again.",
      'journeyId: must be a 26-character ULID',
    ]);
    expect(extra.isError).toBe(true);
    expect(textOf(extra).split('\n')[1]).toBe('input: Unrecognized key: "depth"');
  });

  it('is advertised as a read tool that reaches nothing outside the computer', async () => {
    const { tools } = await connected.client.listTools();
    const tool = tools.find((candidate) => candidate.name === 'get_picture_kit');
    expect(tool?.annotations).toMatchObject({ readOnlyHint: true, openWorldHint: false });
    expect(tool?.title).toBe('Read the picture kit');
    expect(tool?.inputSchema).toMatchObject({
      type: 'object',
      additionalProperties: false,
      properties: {
        journeyId: {
          type: 'string',
          description: expect.stringContaining('list_journeys') as unknown,
        },
      },
    });
    expect(tool?.description).toContain('addCastMember');
  });
});

describe('get_picture_kit with the server unreachable', () => {
  it('says so, as every tool does', async () => {
    const connected = await connectClient(createMcpServer({ api: fakeApi(), now: () => SEED_NOW }));
    try {
      const result = await kitCall(connected);
      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(networkMessage('http://127.0.0.1:4280'));
    } finally {
      await connected.close();
    }
  });
});
