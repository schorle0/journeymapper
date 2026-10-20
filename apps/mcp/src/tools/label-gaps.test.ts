import type { GapLabel, Id } from '@journeymapper/model';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLocalApi } from '../api.js';
import type { GapLabelsResponse, GapsResponse, LabelGapsRequest, LocalApi } from '../api.js';
import { createMcpServer } from '../server.js';
import {
  connectClient,
  connectModernClient,
  fakeApi,
  SEED_NOW,
  snapshotBranches,
  snapshotFlow,
  snapshotStore,
  startSeededServer,
} from '../testing.js';
import type {
  BranchesSnapshot,
  ConnectedClient,
  FlowSnapshot,
  SeededServer,
  StoreSnapshot,
} from '../testing.js';
import { labelSentence, MAX_LABELS_PER_CALL, UNKNOWN_GAP_TITLE } from './label-gaps.js';
import type { LabelGapsResult } from './label-gaps.js';
import type { ListGapsResult } from './list-gaps.js';

// `label_gaps` (DECISION-CONTRACT 5.2, D33) against a real seeded local server, through a real MCP
// client: three of the seed's gaps labelled in two groups, a label replaced, the labels as the
// server saved them (trimmed, by the assistant, with the client's name), the server's own problems
// in plain words with nothing written, every input error, the server unreachable, and the MCP rule
// (5.1): a label changes the gap labels table and nothing else: not the log, the state, a version,
// a branch, a proposal, an investigation or a board summary.

let local: SeededServer;
let connected: ConnectedClient;
let before: StoreSnapshot;
let branchesBefore: BranchesSnapshot;
let flowBefore: FlowSnapshot;

beforeEach(async () => {
  local = await startSeededServer();
  connected = await connectClient(
    createMcpServer({ api: createLocalApi(local.url), now: () => SEED_NOW }),
  );
  before = snapshotStore(local.store);
  branchesBefore = snapshotBranches(local.store);
  flowBefore = snapshotFlow(local.store);
});

afterEach(async () => {
  try {
    // Labelling leaves the log and the state, with every draft and version, and the branches
    // exactly as they were, and moves no part of the flow but the gap labels.
    expect(before.lastSeq).toBeGreaterThan(0);
    expect(snapshotStore(local.store)).toStrictEqual(before);
    expect(snapshotBranches(local.store)).toStrictEqual(branchesBefore);
    const after = snapshotFlow(local.store);
    expect({ ...after, rev: 0, gapLabels: [] }).toStrictEqual({
      ...flowBefore,
      rev: 0,
      gapLabels: [],
    });
    expect(local.store.suggestionsRev()).toBe(0);
  } finally {
    await connected.close();
    await local.close();
  }
});

const UNKNOWN_ID = `01J${'Z'.repeat(23)}`;
const FRAILTY_NAME = 'Frailty pathway, end to end (demo)';
const INPUT_ERROR =
  "The input for label_gaps isn't valid, so nothing was done. Fix it and call label_gaps again.";

function idOf(ids: Record<string, Id>, key: string): Id {
  const id = ids[key];
  if (id === undefined) {
    throw new Error(`The seed has no "${key}".`);
  }
  return id;
}

function frailtyId(): Id {
  return idOf(local.seed.journeyIds, 'frailty');
}

function textOf(result: CallToolResult): string {
  expect(result.content).toHaveLength(1);
  const [block] = result.content;
  if (block?.type !== 'text') {
    throw new Error('Expected one text block.');
  }
  return block.text;
}

/** The first line of a tool's text: its sentence. */
function sentenceOf(result: CallToolResult): string {
  return textOf(result).split('\n')[0] ?? '';
}

async function labelCall(
  args: Record<string, unknown>,
  client: ConnectedClient = connected,
): Promise<CallToolResult> {
  return await client.client.callTool({ name: 'label_gaps', arguments: args });
}

/** The structured result of a call that must have succeeded. */
function structuredOf(result: CallToolResult): LabelGapsResult {
  expect(result.isError, textOf(result)).toBeFalsy();
  return result.structuredContent as LabelGapsResult;
}

/** The seed's gaps as `list_gaps` gives them: the ids and titles to label, most branches first. */
async function seedGaps(): Promise<{ id: Id; title: string }[]> {
  const answer = await connected.client.callTool({
    name: 'list_gaps',
    arguments: { journeyId: frailtyId() },
  });
  return (answer.structuredContent as ListGapsResult).gaps.map((view) => ({
    id: view.gap.id,
    title: view.title,
  }));
}

/** The labels in the store for the frailty journey, by gap id. */
function storedLabels(): GapLabel[] {
  return local.store.listGapLabels(frailtyId()).toSorted((a, b) => a.gapId.localeCompare(b.gapId));
}

describe('label_gaps for the seed gaps', () => {
  it('labels three gaps in two groups, in the order sent, with the title of each', async () => {
    const gaps = await seedGaps();
    expect(gaps).toHaveLength(7);
    const [pharmacy, transport, medicines] = gaps;
    if (pharmacy === undefined || transport === undefined || medicines === undefined) {
      throw new Error('The seed has seven gaps.');
    }

    const result = await labelCall({
      journeyId: frailtyId(),
      labels: [
        { gapId: medicines.id, label: 'Medicines checks' },
        { gapId: pharmacy.id, label: '  Medicines checks ' },
        { gapId: transport.id, label: 'Getting there' },
      ],
    });

    expect(structuredOf(result)).toStrictEqual({
      journeyId: frailtyId(),
      journeyName: FRAILTY_NAME,
      labels: [
        { gapId: medicines.id, label: 'Medicines checks', title: 'Check medicines at home' },
        {
          gapId: pharmacy.id,
          label: 'Medicines checks',
          title: 'Call the pharmacy about medicines',
        },
        { gapId: transport.id, label: 'Getting there', title: 'Book transport to the clinic' },
      ],
    });
    expect(sentenceOf(result)).toBe(`Labelled 3 gaps in 2 groups for '${FRAILTY_NAME}'.`);
    const [, blank, ...json] = textOf(result).split('\n');
    expect(blank).toBe('');
    expect(json.join('\n')).toBe(JSON.stringify(result.structuredContent, null, 2));
  });

  it("saves each label as Claude's, trimmed, at the server's time, and moves only the labels table", async () => {
    const [first, second] = await seedGaps();
    if (first === undefined || second === undefined) {
      throw new Error('The seed has gaps.');
    }

    structuredOf(
      await labelCall({
        journeyId: frailtyId(),
        labels: [
          { gapId: first.id, label: '  Medicines checks  ' },
          { gapId: second.id, label: 'Getting there' },
        ],
      }),
    );

    expect(storedLabels()).toStrictEqual(
      [
        {
          gapId: first.id,
          journeyId: frailtyId(),
          label: 'Medicines checks',
          author: { kind: 'assistant', client: 'claude-code' },
          labelledAt: SEED_NOW,
        },
        {
          gapId: second.id,
          journeyId: frailtyId(),
          label: 'Getting there',
          author: { kind: 'assistant', client: 'claude-code' },
          labelledAt: SEED_NOW,
        },
      ].toSorted((a, b) => a.gapId.localeCompare(b.gapId)),
    );
    // Each label is a write of its own: the flow's rev moved on by two, and the afterEach shows
    // that nothing but the labels moved.
    expect(snapshotFlow(local.store).rev).toBe(flowBefore.rev + 2);
    expect(snapshotFlow(local.store).gapLabels).toHaveLength(2);
  });

  it('shows on the board page the labels it wrote, which is how a person sees the group', async () => {
    const [first, second] = await seedGaps();
    if (first === undefined || second === undefined) {
      throw new Error('The seed has gaps.');
    }
    structuredOf(
      await labelCall({
        journeyId: frailtyId(),
        labels: [
          { gapId: first.id, label: 'Medicines checks' },
          { gapId: second.id, label: 'Medicines checks' },
        ],
      }),
    );

    const board = await connected.client.callTool({
      name: 'get_board_data',
      arguments: { journeyId: frailtyId() },
    });

    const { gaps } = (board.structuredContent as { board: { gaps: { label?: string }[] } }).board;
    expect(gaps.slice(0, 2).map((gap) => gap.label)).toStrictEqual([
      'Medicines checks',
      'Medicines checks',
    ]);
    expect(gaps[2]).not.toHaveProperty('label');
  });

  it("replaces a gap's label with a new one and returns only the labels of this call", async () => {
    const [first, second] = await seedGaps();
    if (first === undefined || second === undefined) {
      throw new Error('The seed has gaps.');
    }
    structuredOf(
      await labelCall({
        journeyId: frailtyId(),
        labels: [
          { gapId: first.id, label: 'Old label' },
          { gapId: second.id, label: 'Kept label' },
        ],
      }),
    );

    const result = await labelCall({
      journeyId: frailtyId(),
      labels: [{ gapId: first.id, label: 'New label' }],
    });

    expect(structuredOf(result).labels).toStrictEqual([
      { gapId: first.id, label: 'New label', title: first.title },
    ]);
    expect(sentenceOf(result)).toBe(`Labelled 1 gap in 1 group for '${FRAILTY_NAME}'.`);
    expect(storedLabels().map((label) => [label.gapId, label.label])).toStrictEqual(
      [
        [first.id, 'New label'],
        [second.id, 'Kept label'],
      ].toSorted((a, b) => (a[0] ?? '').localeCompare(b[0] ?? '')),
    );
  });

  it('counts the groups by the labels as saved, so labels that differ only in spaces are one group', async () => {
    const [first, second] = await seedGaps();
    if (first === undefined || second === undefined) {
      throw new Error('The seed has gaps.');
    }

    const result = await labelCall({
      journeyId: frailtyId(),
      labels: [
        { gapId: first.id, label: 'Medicines' },
        { gapId: second.id, label: ' Medicines ' },
      ],
    });

    expect(sentenceOf(result)).toBe(`Labelled 2 gaps in 1 group for '${FRAILTY_NAME}'.`);
  });

  it('labels every one of the seven gaps in one call', async () => {
    const gaps = await seedGaps();

    const result = await labelCall({
      journeyId: frailtyId(),
      labels: gaps.map((gap, index) => ({ gapId: gap.id, label: `Group ${index % 3}` })),
    });

    expect(structuredOf(result).labels.map((label) => label.title)).toStrictEqual(
      gaps.map((gap) => gap.title),
    );
    expect(sentenceOf(result)).toBe(`Labelled 7 gaps in 3 groups for '${FRAILTY_NAME}'.`);
    expect(storedLabels()).toHaveLength(7);
  });

  it.each([
    ['claude-code', 'claude-code'],
    ['claude-ai', 'claude-desktop'],
  ])('records a client called %s as %s on the label', async (clientName, client) => {
    const [first] = await seedGaps();
    const named = await connectClient(
      createMcpServer({ api: createLocalApi(local.url), now: () => SEED_NOW }),
      clientName,
    );
    try {
      await labelCall(
        { journeyId: frailtyId(), labels: [{ gapId: first?.id, label: 'Medicines' }] },
        named,
      );

      expect(storedLabels().map((label) => label.author)).toStrictEqual([
        { kind: 'assistant', client },
      ]);
    } finally {
      await named.close();
    }
  });

  it('records claude-ai as claude-desktop on the 2026-07-28 protocol too', async () => {
    const [first] = await seedGaps();
    const modern = await connectModernClient(
      () => createMcpServer({ api: createLocalApi(local.url), now: () => SEED_NOW }),
      'claude-ai',
    );
    try {
      await labelCall(
        { journeyId: frailtyId(), labels: [{ gapId: first?.id, label: 'Medicines' }] },
        modern,
      );

      expect(storedLabels().map((label) => label.author)).toStrictEqual([
        { kind: 'assistant', client: 'claude-desktop' },
      ]);
    } finally {
      await modern.close();
    }
  });
});

describe('label_gaps refused by the server', () => {
  async function expectRefused(
    args: Record<string, unknown>,
    status: number,
    code: string,
    message: string,
  ): Promise<void> {
    const answer = await createLocalApi(local.url).labelGaps(
      args.journeyId as Id,
      { client: 'claude-code', labels: args.labels } as LabelGapsRequest,
    );
    if (answer.ok) {
      throw new Error('The server labelled what it should have refused.');
    }

    const result = await labelCall(args);

    expect(answer.error).toMatchObject({ status, code });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(textOf(result)).toBe(answer.error.message);
    expect(textOf(result)).toBe(message);
    // Nothing was written, not even the labels before the one that was wrong.
    expect(snapshotFlow(local.store)).toStrictEqual(flowBefore);
  }

  it('answers a gap that is not a gap of the journey now with NOT_FOUND in plain words, and labels none', async () => {
    const [first] = await seedGaps();

    await expectRefused(
      {
        journeyId: frailtyId(),
        labels: [
          { gapId: first?.id, label: 'Fine' },
          { gapId: UNKNOWN_ID, label: 'Not a gap' },
        ],
      },
      422,
      'NOT_FOUND',
      `There is no gap with the id ${UNKNOWN_ID} in "${FRAILTY_NAME}" now.`,
    );
  });

  it('answers a gap named twice with INVALID_COMMAND, naming the repeat by its position', async () => {
    const [first] = await seedGaps();

    await expectRefused(
      {
        journeyId: frailtyId(),
        labels: [
          { gapId: first?.id, label: 'One' },
          { gapId: first?.id, label: 'Two' },
        ],
      },
      422,
      'INVALID_COMMAND',
      `labels[1] repeats the gap ${first?.id ?? ''}. Give each gap one label.`,
    );
  });

  it('answers an unknown journey with NOT_FOUND in plain words', async () => {
    const [first] = await seedGaps();

    await expectRefused(
      { journeyId: UNKNOWN_ID, labels: [{ gapId: first?.id, label: 'Fine' }] },
      422,
      'NOT_FOUND',
      `There is no journey with the id ${UNKNOWN_ID}. Check the id and try again.`,
    );
  });

  it('answers a gap of another journey as not a gap of this one', async () => {
    const [first] = await seedGaps();
    const medicines = idOf(local.seed.journeyIds, 'medicines');

    await expectRefused(
      { journeyId: medicines, labels: [{ gapId: first?.id, label: 'Fine' }] },
      422,
      'NOT_FOUND',
      `There is no gap with the id ${first?.id ?? ''} in "Medication reconciliation (demo)" now.`,
    );
  });
});

describe('label_gaps input', () => {
  const GAP = '0000000000T9A1QXYW5CQ90113';

  it.each<[string, () => Record<string, unknown>, string[]]>([
    [
      'no journey and no labels',
      () => ({}),
      [
        'journeyId: Invalid input: expected string, received undefined',
        'labels: Invalid input: expected array, received undefined',
      ],
    ],
    [
      'an empty list of labels',
      () => ({ journeyId: frailtyId(), labels: [] }),
      ['labels: must hold at least one label'],
    ],
    [
      `more than ${MAX_LABELS_PER_CALL} labels`,
      () => ({
        journeyId: frailtyId(),
        labels: Array.from({ length: MAX_LABELS_PER_CALL + 1 }, () => ({ gapId: GAP, label: 'A' })),
      }),
      [`labels: can hold at most ${MAX_LABELS_PER_CALL} labels; send the rest in another call`],
    ],
    [
      'a journey id that is not an id',
      () => ({ journeyId: 'frailty', labels: [{ gapId: GAP, label: 'A' }] }),
      ['journeyId: must be a 26-character ULID'],
    ],
    [
      'a gap id that is not an id',
      () => ({ journeyId: frailtyId(), labels: [{ gapId: 'pharmacy', label: 'A' }] }),
      ['labels[0].gapId: must be a 26-character ULID'],
    ],
    [
      'a label that is blank',
      () => ({ journeyId: frailtyId(), labels: [{ gapId: GAP, label: '  ' }] }),
      ['labels[0].label: must not be blank'],
    ],
    [
      'a label that is too long',
      () => ({ journeyId: frailtyId(), labels: [{ gapId: GAP, label: 'a'.repeat(61) }] }),
      ['labels[0].label: can be at most 60 characters; use a few plain words'],
    ],
    [
      'a label with a key it does not take',
      () => ({ journeyId: frailtyId(), labels: [{ gapId: GAP, label: 'A', title: 'B' }] }),
      ['labels[0]: Unrecognized key: "title"'],
    ],
    [
      'labels that are not a list',
      () => ({ journeyId: frailtyId(), labels: { gapId: GAP, label: 'A' } }),
      ['labels: Invalid input: expected array, received object'],
    ],
    [
      'a key the tool does not take',
      () => ({ journeyId: frailtyId(), labels: [{ gapId: GAP, label: 'A' }], replace: true }),
      ['input: Unrecognized key: "replace"'],
    ],
  ])(
    'answers %s with every problem in plain words, and labels nothing',
    async (_what, args, issues) => {
      const result = await labelCall(args());

      expect(result.isError).toBe(true);
      expect(result.structuredContent).toBeUndefined();
      expect(textOf(result).split('\n')).toStrictEqual([INPUT_ERROR, ...issues]);
      expect(snapshotFlow(local.store)).toStrictEqual(flowBefore);
    },
  );

  it('takes a label of exactly 60 characters, and exactly 100 labels past the envelope', async () => {
    const [first] = await seedGaps();
    const exact = await labelCall({
      journeyId: frailtyId(),
      labels: [{ gapId: first?.id, label: 'a'.repeat(60) }],
    });
    expect(structuredOf(exact).labels[0]?.label).toHaveLength(60);

    // A hundred labels pass the envelope; the server then says the first gap isn't one.
    const hundred = await labelCall({
      journeyId: frailtyId(),
      labels: Array.from({ length: MAX_LABELS_PER_CALL }, () => ({
        gapId: UNKNOWN_ID,
        label: 'A',
      })),
    });
    expect(hundred.isError).toBe(true);
    expect(textOf(hundred)).toBe(
      `There is no gap with the id ${UNKNOWN_ID} in "${FRAILTY_NAME}" now.`,
    );
  });
});

describe('label_gaps with a stand-in server', () => {
  const JOURNEY = '01JABCDEFGHJKMNPQRSTVWXYZ0';
  const GAP_A = '0000000000000000000000000A';
  const GAP_B = '0000000000000000000000000B';

  function written(
    sent: [Id, LabelGapsRequest][],
    saved: Partial<GapLabel>[],
  ): LocalApi['labelGaps'] {
    return (journeyId, body) => {
      sent.push([journeyId, body]);
      const answer: GapLabelsResponse = {
        labels: saved.map((label): GapLabel => ({
          gapId: GAP_A,
          journeyId: JOURNEY,
          label: 'Saved',
          author: { kind: 'assistant', client: 'claude-code' },
          labelledAt: SEED_NOW,
          ...label,
        })),
      };
      return Promise.resolve({ ok: true, value: answer });
    };
  }

  function gapsTitled(titles: Record<Id, string>): LocalApi['gaps'] {
    const answer: GapsResponse = {
      versionId: UNKNOWN_ID,
      gaps: Object.entries(titles).map(([id, title]) => ({
        gap: {
          id,
          journeyId: JOURNEY,
          stageId: UNKNOWN_ID,
          kind: 'extra',
          branchIds: [UNKNOWN_ID],
        },
        stageName: 'Stage',
        title,
        roles: ['GP'],
        reachedThreshold: false,
      })),
    };
    return () => Promise.resolve({ ok: true, value: answer });
  }

  async function callWith(api: LocalApi, args: Record<string, unknown>): Promise<CallToolResult> {
    const other = await connectClient(createMcpServer({ api, now: () => SEED_NOW }));
    try {
      return await other.client.callTool({ name: 'label_gaps', arguments: args });
    } finally {
      await other.close();
    }
  }

  const ARGS = {
    journeyId: JOURNEY,
    labels: [
      { gapId: GAP_B, label: ' Spaced ' },
      { gapId: GAP_A, label: 'Plain' },
    ],
  };

  it('sends the client and the labels as written, to the journey it was given, and nothing else', async () => {
    const sent: [Id, LabelGapsRequest][] = [];
    const api = fakeApi({ labelGaps: written(sent, []) });

    await callWith(api, ARGS);

    expect(sent).toStrictEqual([[JOURNEY, { client: 'claude-code', labels: ARGS.labels }]]);
  });

  it("returns the labels in the order sent, though the server sorts them by gap id, and leaves out a gap the server didn't write", async () => {
    const api = fakeApi({
      labelGaps: written(
        [],
        [
          { gapId: GAP_A, label: 'Plain' },
          { gapId: GAP_B, label: 'Spaced' },
          { gapId: UNKNOWN_ID, label: 'From an earlier call' },
        ],
      ),
      gaps: gapsTitled({ [GAP_A]: 'First gap', [GAP_B]: 'Second gap' }),
    });

    const result = await callWith(api, ARGS);

    expect(structuredOf(result).labels).toStrictEqual([
      { gapId: GAP_B, label: 'Spaced', title: 'Second gap' },
      { gapId: GAP_A, label: 'Plain', title: 'First gap' },
    ]);
    expect(sentenceOf(result)).toBe('Labelled 2 gaps in 2 groups for the journey.');
  });

  it("still answers, naming 'a gap' and 'the journey', when the gaps and the state can't be read after labelling", async () => {
    const api = fakeApi({
      labelGaps: written(
        [],
        [
          { gapId: GAP_A, label: 'Plain' },
          { gapId: GAP_B, label: 'Plain' },
        ],
      ),
    });

    const result = await callWith(api, ARGS);

    expect(structuredOf(result)).toStrictEqual({
      journeyId: JOURNEY,
      journeyName: 'the journey',
      labels: [
        { gapId: GAP_B, label: 'Plain', title: UNKNOWN_GAP_TITLE },
        { gapId: GAP_A, label: 'Plain', title: UNKNOWN_GAP_TITLE },
      ],
    });
    expect(UNKNOWN_GAP_TITLE).toBe('a gap');
    expect(sentenceOf(result)).toBe('Labelled 2 gaps in 1 group for the journey.');
  });

  it('passes any other server error through as it is', async () => {
    const api = fakeApi({
      labelGaps: () =>
        Promise.resolve({
          ok: false,
          error: { status: 500, code: 'INTERNAL', message: 'The store failed.' },
        }),
    });

    const result = await callWith(api, ARGS);

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('The store failed.');
  });

  it('says how to start journeymapper when the local server has stopped', async () => {
    const stopped = await startSeededServer();
    const { url } = stopped;
    await stopped.close();

    const result = await callWith(createLocalApi(url), ARGS);

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      `Can't reach journeymapper at ${url}. Start it in the journeymapper folder with pnpm dev or pnpm start, then try again.`,
    );
  });
});

describe('tools/list', () => {
  it('shows label_gaps with its title, annotations and a described, strict input', async () => {
    const { tools } = await connected.client.listTools();
    const tool = tools.find((candidate) => candidate.name === 'label_gaps');

    expect(tool?.title).toBe('Label gaps');
    expect(tool?.annotations).toStrictEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });
    expect(tool?.description).toContain('list_gaps');
    expect(tool?.description).toContain('same label');
    expect(tool?.description).toContain('replaces');
    expect(tool?.description).toContain('show as yours');
    expect(tool?.inputSchema).toMatchObject({
      type: 'object',
      required: ['journeyId', 'labels'],
      additionalProperties: false,
      properties: {
        journeyId: { type: 'string', description: expect.any(String) as unknown },
        labels: {
          type: 'array',
          minItems: 1,
          maxItems: 100,
          description: expect.any(String) as unknown,
          items: {
            type: 'object',
            required: ['gapId', 'label'],
            additionalProperties: false,
            properties: {
              gapId: { type: 'string', description: expect.any(String) as unknown },
              label: { type: 'string', maxLength: 60, description: expect.any(String) as unknown },
            },
          },
        },
      },
    });
  });
});

describe('labelSentence', () => {
  it.each([
    [5, 2, 'Frailty pathway', "Labelled 5 gaps in 2 groups for 'Frailty pathway'."],
    [1, 1, 'Frailty pathway', "Labelled 1 gap in 1 group for 'Frailty pathway'."],
    [2, 1, undefined, 'Labelled 2 gaps in 1 group for the journey.'],
  ])('says %i gaps in %i groups for %s in plain words', (gaps, groups, name, sentence) => {
    expect(labelSentence(gaps, groups, name)).toBe(sentence);
  });
});
