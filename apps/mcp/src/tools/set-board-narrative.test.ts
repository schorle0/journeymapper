import type { BoardNarrative, Id } from '@journeymapper/model';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLocalApi } from '../api.js';
import type { LocalApi, NarrativeResponse, SetNarrativeRequest } from '../api.js';
import { createMcpServer } from '../server.js';
import {
  connectClient,
  connectModernClient,
  fakeApi,
  postAsApp,
  postWithoutOrigin,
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
import { narrativeSentence } from './set-board-narrative.js';
import type { SetBoardNarrativeResult } from './set-board-narrative.js';

// `set_board_narrative` (DECISION-CONTRACT 5.2, D33) against a real seeded local server, through a
// real MCP client: a summary written for the frailty journey and then replaced, as the server
// saved it (trimmed, by the assistant, with the client's name), the link to the board page, the
// summary read back through `get_board_data`, the server's own problems in plain words, every input
// error, the server unreachable, and the MCP rule (5.1): writing the summary changes the board
// summaries table and nothing else, and removing it is the app's, which a client with no `Origin`
// is refused.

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
    // Writing the summary leaves the log and the state, with every draft and version, and the
    // branches exactly as they were, and moves no part of the flow but the summaries.
    expect(before.lastSeq).toBeGreaterThan(0);
    expect(snapshotStore(local.store)).toStrictEqual(before);
    expect(snapshotBranches(local.store)).toStrictEqual(branchesBefore);
    const after = snapshotFlow(local.store);
    expect({ ...after, rev: 0, narratives: [] }).toStrictEqual({
      ...flowBefore,
      rev: 0,
      narratives: [],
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
  "The input for set_board_narrative isn't valid, so nothing was done. Fix it and call set_board_narrative again.";
const TEXT =
  'The journey is off target on both measures, both marked synthetic. The biggest gap is a step ' +
  'three branches add. One proposal waits for a decision.';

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

function narrativeOf(journeyId: Id): BoardNarrative | undefined {
  return local.store.getNarrative(journeyId);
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

async function narrateCall(
  args: Record<string, unknown>,
  client: ConnectedClient = connected,
): Promise<CallToolResult> {
  return await client.client.callTool({ name: 'set_board_narrative', arguments: args });
}

/** The structured result of a call that must have succeeded. */
function structuredOf(result: CallToolResult): SetBoardNarrativeResult {
  expect(result.isError, textOf(result)).toBeFalsy();
  return result.structuredContent as SetBoardNarrativeResult;
}

describe('set_board_narrative for the frailty journey', () => {
  it("writes the summary as Claude's, at the server's time, and gives it back with the link to the board page", async () => {
    expect(narrativeOf(frailtyId())).toBeUndefined();

    const result = await narrateCall({ journeyId: frailtyId(), text: TEXT });

    const boardUrl = `${local.url}/board?journey=${frailtyId()}`;
    expect(structuredOf(result)).toStrictEqual({
      journeyId: frailtyId(),
      journeyName: FRAILTY_NAME,
      narrative: {
        journeyId: frailtyId(),
        text: TEXT,
        author: { kind: 'assistant', client: 'claude-code' },
        writtenAt: SEED_NOW,
      },
      boardUrl,
    });
    expect(narrativeOf(frailtyId())).toStrictEqual(structuredOf(result).narrative);
    expect(sentenceOf(result)).toBe(
      `Wrote the board summary for '${FRAILTY_NAME}'. It shows on the board page, marked as Claude's: ${boardUrl}`,
    );
    const [, blank, ...json] = textOf(result).split('\n');
    expect(blank).toBe('');
    expect(json.join('\n')).toBe(JSON.stringify(result.structuredContent, null, 2));
  });

  it('moves only the board summaries table: one summary, one write, and no other journey has one', async () => {
    structuredOf(await narrateCall({ journeyId: frailtyId(), text: TEXT }));

    const flow = snapshotFlow(local.store);
    expect(flow.rev).toBe(flowBefore.rev + 1);
    expect(flow.narratives.map((narrative) => narrative.journeyId)).toStrictEqual([frailtyId()]);
    expect(flow.gapLabels).toStrictEqual(flowBefore.gapLabels);
    expect(flow.proposals).toStrictEqual(flowBefore.proposals);
  });

  it('trims the text as the server saves it, and counts it after trimming', async () => {
    const result = await narrateCall({ journeyId: frailtyId(), text: `  \n${TEXT}\n  ` });

    expect(structuredOf(result).narrative.text).toBe(TEXT);
    expect(narrativeOf(frailtyId())?.text).toBe(TEXT);
  });

  it('replaces the summary the journey had: there is one per journey, and the result is the new one', async () => {
    structuredOf(await narrateCall({ journeyId: frailtyId(), text: 'The first summary.' }));

    const result = await narrateCall({ journeyId: frailtyId(), text: 'The second summary.' });

    expect(structuredOf(result).narrative.text).toBe('The second summary.');
    expect(snapshotFlow(local.store).narratives).toHaveLength(1);
    expect(narrativeOf(frailtyId())?.text).toBe('The second summary.');
  });

  it("gives a journey its own summary: writing the medicines journey's leaves the frailty journey's alone", async () => {
    structuredOf(await narrateCall({ journeyId: frailtyId(), text: 'The frailty summary.' }));

    const result = await narrateCall({
      journeyId: idOf(local.seed.journeyIds, 'medicines'),
      text: 'The medicines summary.',
    });

    expect(sentenceOf(result)).toMatch(
      /^Wrote the board summary for 'Medication reconciliation \(demo\)'\./,
    );
    expect(narrativeOf(frailtyId())?.text).toBe('The frailty summary.');
    expect(snapshotFlow(local.store).narratives).toHaveLength(2);
  });

  it('shows on the board page data as the summary, which is how a person reads it', async () => {
    structuredOf(await narrateCall({ journeyId: frailtyId(), text: TEXT }));

    const board = await connected.client.callTool({
      name: 'get_board_data',
      arguments: { journeyId: frailtyId() },
    });

    expect(
      (board.structuredContent as { board: { narrative: BoardNarrative | null } }).board.narrative,
    ).toStrictEqual(narrativeOf(frailtyId()));
  });

  it('takes a summary of exactly 4,000 characters', async () => {
    const result = await narrateCall({ journeyId: frailtyId(), text: 'a'.repeat(4000) });

    expect(structuredOf(result).narrative.text).toHaveLength(4000);
  });

  it.each([
    ['claude-code', 'claude-code'],
    ['claude-ai', 'claude-desktop'],
  ])('records a client called %s as %s on the summary', async (clientName, client) => {
    const named = await connectClient(
      createMcpServer({ api: createLocalApi(local.url), now: () => SEED_NOW }),
      clientName,
    );
    try {
      await narrateCall({ journeyId: frailtyId(), text: TEXT }, named);

      expect(narrativeOf(frailtyId())?.author).toStrictEqual({ kind: 'assistant', client });
    } finally {
      await named.close();
    }
  });

  it('records claude-ai as claude-desktop on the 2026-07-28 protocol too', async () => {
    const modern = await connectModernClient(
      () => createMcpServer({ api: createLocalApi(local.url), now: () => SEED_NOW }),
      'claude-ai',
    );
    try {
      await narrateCall({ journeyId: frailtyId(), text: TEXT }, modern);

      expect(narrativeOf(frailtyId())?.author).toStrictEqual({
        kind: 'assistant',
        client: 'claude-desktop',
      });
    } finally {
      await modern.close();
    }
  });
});

describe('set_board_narrative refused', () => {
  it('answers an unknown journey with NOT_FOUND in plain words, and writes nothing', async () => {
    const answer = await createLocalApi(local.url).setNarrative(UNKNOWN_ID, {
      client: 'claude-code',
      text: TEXT,
    });
    if (answer.ok) {
      throw new Error('The server wrote a summary for a journey that does not exist.');
    }

    const result = await narrateCall({ journeyId: UNKNOWN_ID, text: TEXT });

    expect(answer.error).toMatchObject({ status: 422, code: 'NOT_FOUND' });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(textOf(result)).toBe(answer.error.message);
    expect(textOf(result)).toBe(
      `There is no journey with the id ${UNKNOWN_ID}. Check the id and try again.`,
    );
    expect(snapshotFlow(local.store)).toStrictEqual(flowBefore);
  });

  it('answers a summary that is only spaces as blank, and a longer one as too long, writing nothing', async () => {
    const blank = await narrateCall({ journeyId: frailtyId(), text: ' \n ' });
    const long = await narrateCall({ journeyId: frailtyId(), text: 'a'.repeat(4001) });

    expect(blank.isError).toBe(true);
    expect(textOf(blank).split('\n')).toStrictEqual([INPUT_ERROR, 'text: must not be blank']);
    expect(long.isError).toBe(true);
    expect(textOf(long).split('\n')).toStrictEqual([
      INPUT_ERROR,
      'text: can be at most 4,000 characters; the board summary is meant to be short',
    ]);
    expect(snapshotFlow(local.store)).toStrictEqual(flowBefore);
  });
});

describe('set_board_narrative input', () => {
  it.each<[string, Record<string, unknown>, string[]]>([
    [
      'nothing at all',
      {},
      [
        'journeyId: Invalid input: expected string, received undefined',
        'text: Invalid input: expected string, received undefined',
      ],
    ],
    [
      'a journey id that is not an id',
      { journeyId: 'frailty', text: TEXT },
      ['journeyId: must be a 26-character ULID'],
    ],
    [
      'text that is not text',
      { journeyId: UNKNOWN_ID, text: 7 },
      ['text: Invalid input: expected string, received number'],
    ],
    [
      'a key the tool does not take',
      { journeyId: UNKNOWN_ID, text: TEXT, author: 'me' },
      ['input: Unrecognized key: "author"'],
    ],
  ])(
    'answers %s with every problem in plain words, and writes nothing',
    async (_what, args, issues) => {
      const result = await narrateCall(args);

      expect(result.isError).toBe(true);
      expect(result.structuredContent).toBeUndefined();
      expect(textOf(result).split('\n')).toStrictEqual([INPUT_ERROR, ...issues]);
      expect(snapshotFlow(local.store)).toStrictEqual(flowBefore);
    },
  );
});

describe('set_board_narrative and the MCP rule: Claude writes the summary, a person removes it', () => {
  const REMOVED_IN_THE_APP = 'The board summary is removed in the app.';

  it('refuses a client with no Origin when it removes the summary, and leaves it as it was', async () => {
    structuredOf(await narrateCall({ journeyId: frailtyId(), text: TEXT }));
    const written = snapshotFlow(local.store);

    const answer = await postWithoutOrigin(
      local,
      `/api/journeys/${frailtyId()}/narrative/clear`,
      {},
    );

    expect(answer.status).toBe(403);
    expect(answer.body).toStrictEqual({
      error: { code: 'FORBIDDEN', message: REMOVED_IN_THE_APP },
    });
    expect(snapshotFlow(local.store)).toStrictEqual(written);
    expect(narrativeOf(frailtyId())?.text).toBe(TEXT);
  });

  it('lets the app do what Claude cannot: with the Origin, the same removal works', async () => {
    structuredOf(await narrateCall({ journeyId: frailtyId(), text: TEXT }));

    const answer = await postAsApp(local, `/api/journeys/${frailtyId()}/narrative/clear`, {});

    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(narrativeOf(frailtyId())).toBeUndefined();
  });

  it('has no tool that removes a summary, and writes only with the summary route', async () => {
    const { tools } = await connected.client.listTools();
    expect(
      tools.map((tool) => tool.name).filter((name) => /clear|remove|delete/.test(name)),
    ).toStrictEqual([]);
  });
});

describe('set_board_narrative with a stand-in server', () => {
  const JOURNEY = '01JABCDEFGHJKMNPQRSTVWXYZ0';

  function written(sent: [Id, SetNarrativeRequest][]): LocalApi['setNarrative'] {
    return (journeyId, body) => {
      sent.push([journeyId, body]);
      const answer: NarrativeResponse = {
        narrative: {
          journeyId,
          text: body.text.trim(),
          author: { kind: 'assistant', client: body.client },
          writtenAt: SEED_NOW,
        },
      };
      return Promise.resolve({ ok: true, value: answer });
    };
  }

  async function callWith(api: LocalApi, args: Record<string, unknown>): Promise<CallToolResult> {
    const other = await connectClient(createMcpServer({ api, now: () => SEED_NOW }));
    try {
      return await other.client.callTool({ name: 'set_board_narrative', arguments: args });
    } finally {
      await other.close();
    }
  }

  it('sends the client and the text as written, to the journey it was given, and nothing else', async () => {
    const sent: [Id, SetNarrativeRequest][] = [];
    const api = fakeApi({ setNarrative: written(sent) });

    await callWith(api, { journeyId: JOURNEY, text: ' Spaced. ' });

    expect(sent).toStrictEqual([[JOURNEY, { client: 'claude-code', text: ' Spaced. ' }]]);
  });

  it("still answers, naming 'the journey', when the journey's name can't be read after writing", async () => {
    const api = fakeApi({ baseUrl: 'http://127.0.0.1:5555', setNarrative: written([]) });

    const result = await callWith(api, { journeyId: JOURNEY, text: 'A summary.' });

    expect(structuredOf(result)).toStrictEqual({
      journeyId: JOURNEY,
      journeyName: 'the journey',
      narrative: {
        journeyId: JOURNEY,
        text: 'A summary.',
        author: { kind: 'assistant', client: 'claude-code' },
        writtenAt: SEED_NOW,
      },
      boardUrl: `http://127.0.0.1:5555/board?journey=${JOURNEY}`,
    });
    expect(sentenceOf(result)).toBe(
      "Wrote the board summary for the journey. It shows on the board page, marked as Claude's: " +
        `http://127.0.0.1:5555/board?journey=${JOURNEY}`,
    );
  });

  it('passes any other server error through as it is', async () => {
    const api = fakeApi({
      setNarrative: () =>
        Promise.resolve({
          ok: false,
          error: { status: 500, code: 'INTERNAL', message: 'The store failed.' },
        }),
    });

    const result = await callWith(api, { journeyId: JOURNEY, text: 'A summary.' });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('The store failed.');
  });

  it('says how to start journeymapper when the local server has stopped', async () => {
    const stopped = await startSeededServer();
    const { url } = stopped;
    await stopped.close();

    const result = await callWith(createLocalApi(url), { journeyId: JOURNEY, text: 'A summary.' });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      `Can't reach journeymapper at ${url}. Start it in the journeymapper folder with pnpm dev or pnpm start, then try again.`,
    );
  });
});

describe('tools/list', () => {
  it('shows set_board_narrative with its title, annotations and a described, strict input', async () => {
    const { tools } = await connected.client.listTools();
    const tool = tools.find((candidate) => candidate.name === 'set_board_narrative');

    expect(tool?.title).toBe('Write the board summary');
    expect(tool?.annotations).toStrictEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });
    expect(tool?.description).toContain('get_board_data');
    expect(tool?.description).toContain('about 150 words');
    expect(tool?.description).toContain('synthetic');
    expect(tool?.description).toContain('replaces the old');
    expect(tool?.inputSchema).toMatchObject({
      type: 'object',
      required: ['journeyId', 'text'],
      additionalProperties: false,
      properties: {
        journeyId: { type: 'string', description: expect.any(String) as unknown },
        text: { type: 'string', maxLength: 4000, description: expect.any(String) as unknown },
      },
    });
  });
});

describe('narrativeSentence', () => {
  const URL_ = 'http://127.0.0.1:4280/board?journey=J';

  it.each([
    ['Frailty pathway', "Wrote the board summary for 'Frailty pathway'."],
    [undefined, 'Wrote the board summary for the journey.'],
  ])('says the summary for %s in plain words', (name, start) => {
    expect(narrativeSentence(name, URL_)).toBe(
      `${start} It shows on the board page, marked as Claude's: ${URL_}`,
    );
  });
});
