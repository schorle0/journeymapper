import { BLUEPRINT_COMMAND_TYPES, isId, lint, previewSuggestion } from '@journeymapper/model';
import type { Id, JourneyState, Suggestion } from '@journeymapper/model';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLocalApi, networkMessage } from '../api.js';
import type { FileSuggestionRequest, LocalApi } from '../api.js';
import { createMcpServer } from '../server.js';
import {
  connectClient,
  connectModernClient,
  fakeApi,
  readCommandsFixture,
  readFixture,
  SEED_NOW,
  snapshotStore,
  startSeededServer,
} from '../testing.js';
import type { ConnectedClient, SeededServer, StoreSnapshot } from '../testing.js';
import { ONE_TARGET_MESSAGE, reviewUrlOf, suggestSentence } from './suggest-changes.js';

// `suggest_changes` (MCP-CONTRACT 7.5) against a real seeded local server, through a real MCP
// client: filing on a journey's draft and as a new journey, the sentence and the result, the
// suggestion then listed by `list_suggestions`, every input error, the server's own problems
// with the commands word for word, unknown journeys and services, the server unreachable, the
// client's name as the suggestion's source, and that every call leaves the blueprint alone
// (section 6, part 4): filing writes the suggestions table only.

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

const UNKNOWN_ID = `01J${'Z'.repeat(23)}`;
/** The 30 draft command types, as the server lists them. */
const DRAFT_TYPES = BLUEPRINT_COMMAND_TYPES.join(', ');
const FRAILTY_NAME = 'Frailty pathway, end to end (demo)';
const INPUT_ERROR =
  "The input for suggest_changes isn't valid, so nothing was done. Fix it and call suggest_changes again.";

function frailtyId(): Id {
  const id = local.seed.journeyIds.frailty;
  if (id === undefined) {
    throw new Error('The seed has no frailty journey.');
  }
  return id;
}

function journeyOf(id: Id): JourneyState {
  const journey = local.store.getJourney(id);
  if (journey === undefined) {
    throw new Error(`The store has no journey ${id}.`);
  }
  return journey;
}

/** The id of the frailty journey's lane called `name`. */
function laneIdOf(name: string): Id {
  const lane = Object.values(journeyOf(frailtyId()).draft.lanes).find(
    (found) => found.name === name,
  );
  if (lane === undefined) {
    throw new Error(`The frailty journey has no lane "${name}".`);
  }
  return lane.id;
}

/** The id of the frailty journey's element called `title`. */
function elementIdOf(title: string): Id {
  const element = Object.values(journeyOf(frailtyId()).draft.elements).find(
    (found) => found.title === title,
  );
  if (element === undefined) {
    throw new Error(`The frailty journey has no element "${title}".`);
  }
  return element.id;
}

/** The server's first line for a suggestion it refused (MCP-CONTRACT 5.2). */
function problemsHeader(count: number): string {
  return count === 1
    ? 'The suggestion has 1 problem, so nothing was filed. Fix it and send it again.'
    : `The suggestion has ${count} problems, so nothing was filed. Fix them and send it again.`;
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

async function suggestCall(
  args: Record<string, unknown>,
  client: ConnectedClient = connected,
): Promise<CallToolResult> {
  return await client.client.callTool({ name: 'suggest_changes', arguments: args });
}

/** The structured result of a call that must have succeeded. */
function structuredOf(result: CallToolResult): Record<string, unknown> {
  expect(result.isError, textOf(result)).toBeFalsy();
  const structured: unknown = result.structuredContent;
  if (typeof structured !== 'object' || structured === null) {
    throw new Error('Expected a structured result.');
  }
  return structured as Record<string, unknown>;
}

/** The one suggestion the store holds. */
function onlySuggestion(): Suggestion {
  const suggestions = local.store.listSuggestions();
  expect(suggestions).toHaveLength(1);
  const [suggestion] = suggestions;
  if (suggestion === undefined) {
    throw new Error('The store holds no suggestion.');
  }
  return suggestion;
}

/** A one-stage new journey in the seed's service. */
function oneStage(name: string, stage: Record<string, unknown> = { name: 'Assess' }) {
  return {
    newJourney: { serviceId: local.seed.serviceId, name },
    commands: [{ type: 'addStage', stage }],
  };
}

const ACCOUNT = readCommandsFixture('account-commands.json');
const ACCOUNT_TEXT = readFixture('account-nurse.md');
const DISCHARGE = readCommandsFixture('discharge-commands.json');

describe('suggest_changes', () => {
  it("files the commands as one pending suggestion on the journey's draft and says where to review it", async () => {
    const journeyId = frailtyId();
    expect(ACCOUNT.journeyId).toBe(journeyId);

    const result = await suggestCall({
      journeyId,
      commands: ACCOUNT.commands,
      sourceText: ACCOUNT_TEXT,
    });

    const structured = structuredOf(result);
    const suggestion = onlySuggestion();
    expect(suggestion).toMatchObject({
      journeyId,
      target: { kind: 'draft' },
      status: 'pending',
      source: { kind: 'assistant', client: 'claude-code' },
      sourceText: ACCOUNT_TEXT,
      createdAt: SEED_NOW,
    });
    expect(suggestion.summary).toHaveLength(5);

    // What the server worked out: the placeholder's id, and lint with every line accepted.
    const [addElement] = suggestion.commands;
    if (addElement?.type !== 'addElement') {
      throw new Error('Expected the first command to add the element.');
    }
    const { draft, records } = journeyOf(journeyId);
    const preview = previewSuggestion(draft, suggestion.commands, null, suggestion.source);
    expect(preview.failed).toStrictEqual([]);
    const lintAfter = lint(preview.after, { evidence: records.evidence, now: SEED_NOW });
    // The seed's stale source stays: the suggestion doesn't touch it.
    expect(lintAfter).toHaveLength(3);

    const reviewUrl = `${local.url}/?suggestion=${suggestion.id}`;
    const expected = {
      suggestionId: suggestion.id,
      journeyId,
      journeyName: FRAILTY_NAME,
      status: 'pending',
      lines: suggestion.summary.map((text, index) => ({ line: index + 1, text })),
      ids: { '$last-check': addElement.element.id },
      lintAfter,
      reviewUrl,
    };
    expect(structured).toStrictEqual(expected);
    expect(textOf(result)).toBe(
      `Filed a suggestion with 5 lines for '${FRAILTY_NAME}'. Nothing changes until the person ` +
        `accepts it in the app: ${reviewUrl} If every line were accepted, lint would warn about ` +
        `3 things; see lintAfter.\n\n${JSON.stringify(expected, null, 2)}`,
    );
    expect(expected.lines[0]).toStrictEqual({
      line: 1,
      text: "Add 'Do a last check before the decision' in Backstage, Return home",
    });
  });

  it('files a whole new journey, named as given, with the id the journey will get', async () => {
    const result = await suggestCall(DISCHARGE);

    const structured = structuredOf(result);
    const suggestion = onlySuggestion();
    expect(suggestion.target).toStrictEqual({
      kind: 'newJourney',
      serviceId: local.seed.serviceId,
      name: 'Leaving hospital',
    });
    expect(isId(suggestion.journeyId)).toBe(true);
    expect(local.store.getJourney(suggestion.journeyId)).toBeUndefined();
    expect(structured).toMatchObject({
      suggestionId: suggestion.id,
      journeyId: suggestion.journeyId,
      journeyName: 'Leaving hospital',
      status: 'pending',
      reviewUrl: reviewUrlOf(local.url, suggestion.id),
    });
    expect(structured.lines).toHaveLength(DISCHARGE.commands.length);
    expect(Object.keys(structured.ids as object)).toContain('$prepare');
    expect(sentenceOf(result)).toMatch(
      new RegExp(
        `^Filed a suggestion with ${DISCHARGE.commands.length} lines for 'Leaving hospital'\\. ` +
          'Nothing changes until the person accepts it in the app: ',
      ),
    );
  });

  it('is then listed by list_suggestions, pending, with the same lines', async () => {
    const filed = structuredOf(await suggestCall({ journeyId: frailtyId(), ...ACCOUNT }));

    const listed = await connected.client.callTool({ name: 'list_suggestions', arguments: {} });

    const suggestion = onlySuggestion();
    expect(listed.isError).toBeFalsy();
    expect(listed.structuredContent).toStrictEqual({
      suggestions: [
        {
          id: filed.suggestionId,
          journeyId: frailtyId(),
          journeyName: FRAILTY_NAME,
          target: { kind: 'draft' },
          status: 'pending',
          createdAt: SEED_NOW,
          source: { kind: 'assistant', client: 'claude-code' },
          lineCount: 5,
          lines: suggestion.summary,
        },
      ],
    });
    expect((filed.lines as { text: string }[]).map((line) => line.text)).toStrictEqual(
      suggestion.summary,
    );
  });

  it('counts 1 line and 1 thing in the singular, with the name as the server trimmed it', async () => {
    const result = await suggestCall(oneStage('  Repeat prescription  '));

    const suggestion = onlySuggestion();
    expect(sentenceOf(result)).toBe(
      `Filed a suggestion with 1 line for 'Repeat prescription'. Nothing changes until the ` +
        `person accepts it in the app: ${reviewUrlOf(local.url, suggestion.id)} If every line ` +
        'were accepted, lint would warn about 1 thing; see lintAfter.',
    );
    expect(structuredOf(result)).toMatchObject({
      journeyName: 'Repeat prescription',
      lines: [{ line: 1, text: "Add the stage 'Assess'" }],
      ids: {},
    });
  });

  it('says nothing about lint when lint would have nothing to say', async () => {
    const result = await suggestCall(
      oneStage('Repeat prescription', {
        id: '$ask',
        name: 'Ask for the repeat',
        intendedOutcome: 'The person knows when the medicines will be ready.',
      }),
    );

    const suggestion = onlySuggestion();
    expect(structuredOf(result)).toMatchObject({
      lintAfter: [],
      ids: { $ask: expect.any(String) as unknown },
    });
    expect(sentenceOf(result)).toBe(
      "Filed a suggestion with 1 line for 'Repeat prescription'. Nothing changes until the " +
        `person accepts it in the app: ${reviewUrlOf(local.url, suggestion.id)}`,
    );
  });

  it('leaves an empty sourceText out of the suggestion', async () => {
    structuredOf(await suggestCall({ ...oneStage('Repeat prescription'), sourceText: '' }));
    expect(onlySuggestion()).not.toHaveProperty('sourceText');
  });

  it.each([
    ['no target', () => ({ commands: ACCOUNT.commands }), [`input: ${ONE_TARGET_MESSAGE}`]],
    [
      'both targets',
      () => ({
        journeyId: frailtyId(),
        newJourney: { serviceId: local.seed.serviceId, name: 'Leaving hospital' },
        commands: ACCOUNT.commands,
      }),
      [`input: ${ONE_TARGET_MESSAGE}`],
    ],
    [
      'an empty command list',
      () => ({ journeyId: frailtyId(), commands: [] }),
      ['commands: must hold at least one command'],
    ],
    [
      'more than 500 commands',
      () => ({
        journeyId: frailtyId(),
        commands: Array.from({ length: 501 }, (_, index) => ({
          type: 'addStage',
          stage: { name: `Stage ${index + 1}` },
        })),
      }),
      ['commands: can hold at most 500 commands; split the job into suggestions of 500 or fewer'],
    ],
    [
      'commands that are not a list',
      () => ({ journeyId: frailtyId(), commands: { type: 'addStage' } }),
      ['commands: Invalid input: expected array, received object'],
    ],
    ['a blank new-journey name', () => oneStage('   '), ['newJourney.name: must not be blank']],
    [
      'a new journey without a service',
      () => ({ newJourney: { name: 'Leaving hospital' }, commands: ACCOUNT.commands }),
      ['newJourney.serviceId: Invalid input: expected string, received undefined'],
    ],
    [
      'a journey id that is a word',
      () => ({ journeyId: 'frailty', commands: ACCOUNT.commands }),
      ['journeyId: must be a 26-character ULID'],
    ],
    [
      'a source text over 200,000 characters',
      () => ({ ...oneStage('Leaving hospital'), sourceText: 'x'.repeat(200_001) }),
      [
        'sourceText: can be at most 200,000 characters; leave it out, or send only the part the suggestion comes from',
      ],
    ],
    [
      'an unknown key',
      () => ({ journeyId: frailtyId(), commands: ACCOUNT.commands, depth: 2 }),
      ['input: Unrecognized key: "depth"'],
    ],
  ])(
    'answers %s with a plain input error of its own and files nothing',
    async (_what, args, issues) => {
      const result = await suggestCall(args());

      expect(result.isError).toBe(true);
      expect(textOf(result).split('\n')).toStrictEqual([INPUT_ERROR, ...issues]);
      expect(local.store.listSuggestions()).toStrictEqual([]);
    },
  );

  // The tool checks only the envelope; every problem inside a command comes back from the
  // server's resolveDraft, as `Command N (type "label")`, the way the modelling guide teaches.
  it.each([
    [
      'a command with a key it does not have',
      () => [{ type: 'addStage', stage: { name: 'Assess', colour: 'red' } }],
      [
        'Command 1 (addStage "Assess"), stage: "colour" isn\'t a field here. Check the spelling, or leave it out.',
      ],
    ],
    [
      'a command without part of its payload',
      () => [
        { type: 'addStage', stage: { id: '$assess', name: 'Assess' } },
        { type: 'renameStage', stageId: '$assess' },
      ],
      ['Command 2 (renameStage), name: is required, but it is missing.'],
    ],
    [
      'an id that is neither a ULID nor a placeholder',
      () => [{ type: 'removeStage', stageId: 'assess' }],
      [
        'Command 1 (removeStage), stageId: must be a 26-character ULID or a placeholder such as "$assess".',
      ],
    ],
    [
      'a word as a journey id inside a command',
      () => [
        {
          type: 'attachChildJourney',
          elementId: elementIdOf('Call the family'),
          childJourneyId: 'medicines',
        },
      ],
      [
        'Command 1 (attachChildJourney), childJourneyId: must be a 26-character ULID or a placeholder such as "$assess".',
      ],
    ],
    [
      'a record command, which a suggestion cannot hold',
      () => [{ type: 'addEvidence', evidence: {} }],
      [
        `Command 1 (addEvidence): evidence can't go in a suggestion. A suggestion holds blueprint commands only: ${DRAFT_TYPES}.`,
      ],
    ],
    [
      'a command type that does not exist',
      () => [{ type: 'addStep', step: { name: 'Assess' } }],
      [`Command 1, type: "addStep" isn't a draft command type. Use one of: ${DRAFT_TYPES}.`],
    ],
    [
      'several bad commands, every one at once',
      () => [
        { type: 'addStage', stage: { name: 'Assess', colour: 'red' } },
        { type: 'addStage', stage: { name: 'Plan' } },
        { type: 'removeStage', stageId: 'assess' },
        { type: 'addEvidence', evidence: {} },
      ],
      [
        'Command 1 (addStage "Assess"), stage: "colour" isn\'t a field here. Check the spelling, or leave it out.',
        'Command 3 (removeStage), stageId: must be a 26-character ULID or a placeholder such as "$assess".',
        `Command 4 (addEvidence): evidence can't go in a suggestion. A suggestion holds blueprint commands only: ${DRAFT_TYPES}.`,
      ],
    ],
  ])("answers %s with the server's problems and files nothing", async (_what, commands, issues) => {
    const result = await suggestCall({ journeyId: frailtyId(), commands: commands() });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(textOf(result).split('\n')).toStrictEqual([problemsHeader(issues.length), ...issues]);
    expect(local.store.listSuggestions()).toStrictEqual([]);
  });

  it("answers the server's problems with every issue, naming the placeholders as written, and files nothing", async () => {
    const laneId = laneIdOf('Backstage');
    const result = await suggestCall({
      journeyId: frailtyId(),
      commands: [
        { type: 'addStage', stage: { id: '$assess', name: 'Assess' } },
        {
          type: 'addElement',
          element: { stageId: '$return', laneId, type: 'action', title: 'Call the family' },
        },
        {
          type: 'addElement',
          element: { id: '$check', stageId: '$assess', laneId, type: 'action', title: 'Check' },
        },
        { type: 'linkElements', link: { from: '$check', to: '$assess', kind: 'flow' } },
      ],
    });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(textOf(result).split('\n')).toStrictEqual([
      'The suggestion has 2 problems, so nothing was filed. Fix them and send it again.',
      'Command 2 (addElement "Call the family"), element.stageId: "$return" isn\'t defined by an ' +
        'earlier command. Define it first, for example in addStage as stage.id "$return", or use ' +
        'the id of an existing stage from get_blueprint_context.',
      'Command 4 (linkElements), link.to: "$assess" is a stage, but link.to needs an element.',
    ]);
    expect(local.store.listSuggestions()).toStrictEqual([]);
  });

  it("answers a command the draft refuses with the server's one problem", async () => {
    const result = await suggestCall({
      journeyId: frailtyId(),
      commands: [{ type: 'removeStage', stageId: UNKNOWN_ID }],
    });

    expect(result.isError).toBe(true);
    const lines = textOf(result).split('\n');
    expect(lines[0]).toBe(
      'The suggestion has 1 problem, so nothing was filed. Fix it and send it again.',
    );
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/^Command 1 \(removeStage\)/);
    expect(local.store.listSuggestions()).toStrictEqual([]);
  });

  it("answers an unknown journey with the server's plain error", async () => {
    const result = await suggestCall({ journeyId: UNKNOWN_ID, commands: ACCOUNT.commands });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      `There is no journey with the id ${UNKNOWN_ID}. Check the id, for example with ` +
        'list_journeys, and send the suggestion again.',
    );
    expect(local.store.listSuggestions()).toStrictEqual([]);
  });

  it("answers an unknown service with the server's plain error", async () => {
    const result = await suggestCall({
      newJourney: { serviceId: UNKNOWN_ID, name: 'Leaving hospital' },
      commands: DISCHARGE.commands,
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      `There is no service with the id ${UNKNOWN_ID}, so the new journey "Leaving hospital" has ` +
        'nowhere to go. Check the id, for example with list_journeys, and send the suggestion again.',
    );
    expect(local.store.listSuggestions()).toStrictEqual([]);
  });

  it('says how to start journeymapper when the local server has stopped', async () => {
    // A second local server, stopped before the call; the one the other tests use stays up.
    const stopped = await startSeededServer();
    const { url } = stopped;
    await stopped.close();
    const offline = await connectClient(
      createMcpServer({ api: createLocalApi(url), now: () => SEED_NOW }),
    );

    try {
      const result = await suggestCall({ journeyId: frailtyId(), ...ACCOUNT }, offline);

      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(networkMessage(url));
      expect(textOf(result)).toBe(
        `Can't reach journeymapper at ${url}. Start it in the journeymapper folder with pnpm dev or pnpm start, then try again.`,
      );
    } finally {
      await offline.close();
    }
  });

  it.each([
    ['claude-code', 'claude-code'],
    ['claude-ai', 'claude-desktop'],
  ])(
    'records a client called %s as %s, which list_suggestions reads back',
    async (clientName, client) => {
      const named = await connectClient(
        createMcpServer({ api: createLocalApi(local.url), now: () => SEED_NOW }),
        clientName,
      );
      try {
        structuredOf(await suggestCall(DISCHARGE, named));

        const listed = await named.client.callTool({ name: 'list_suggestions', arguments: {} });

        expect(listed.structuredContent).toMatchObject({
          suggestions: [{ source: { kind: 'assistant', client } }],
        });
        expect(onlySuggestion().source).toStrictEqual({ kind: 'assistant', client });
      } finally {
        await named.close();
      }
    },
  );

  it('records claude-ai as claude-desktop on the 2026-07-28 protocol too', async () => {
    const modern = await connectModernClient(
      () => createMcpServer({ api: createLocalApi(local.url), now: () => SEED_NOW }),
      'claude-ai',
    );
    try {
      structuredOf(await suggestCall(DISCHARGE, modern));
      expect(onlySuggestion().source).toStrictEqual({
        kind: 'assistant',
        client: 'claude-desktop',
      });
    } finally {
      await modern.close();
    }
  });
});

describe('suggest_changes with a stand-in server', () => {
  const JOURNEY = '01JABCDEFGHJKMNPQRSTVWXYZ0';
  const SUGGESTION = '01JABCDEFGHJKMNPQRSTVWXYZ1';

  /** A filed suggestion for `JOURNEY`'s draft, as the server would answer it. */
  function filedOn(sent: FileSuggestionRequest[]): LocalApi['fileSuggestion'] {
    return (body) => {
      sent.push(body);
      const suggestion: Suggestion = {
        id: SUGGESTION,
        journeyId: JOURNEY,
        target: { kind: 'draft' },
        commands: [],
        summary: ["Add the stage 'Assess'", "Add the stage 'Plan'"],
        source: { kind: 'assistant', client: body.client },
        status: 'pending',
        createdAt: SEED_NOW,
      };
      return Promise.resolve({ ok: true, value: { suggestion, ids: {}, lintAfter: [] } });
    };
  }

  async function callWith(api: LocalApi, args: Record<string, unknown>): Promise<CallToolResult> {
    const other = await connectClient(createMcpServer({ api, now: () => SEED_NOW }));
    try {
      return await other.client.callTool({ name: 'suggest_changes', arguments: args });
    } finally {
      await other.close();
    }
  }

  const COMMANDS = [
    { type: 'addStage', stage: { id: '$assess', name: 'Assess' } },
    { type: 'addStage', stage: { name: 'Plan' } },
  ];

  it('sends the client, the target, the commands as written and the source text, and nothing else', async () => {
    const sent: FileSuggestionRequest[] = [];
    const api = fakeApi({ fileSuggestion: filedOn(sent) });

    await callWith(api, { journeyId: JOURNEY, commands: COMMANDS, sourceText: 'An account.' });
    await callWith(api, {
      newJourney: { serviceId: JOURNEY, name: 'Leaving hospital' },
      commands: COMMANDS,
    });

    expect(sent).toStrictEqual([
      {
        client: 'claude-code',
        target: { journeyId: JOURNEY },
        commands: COMMANDS,
        sourceText: 'An account.',
      },
      {
        client: 'claude-code',
        target: { newJourney: { serviceId: JOURNEY, name: 'Leaving hospital' } },
        commands: COMMANDS,
      },
    ]);
  });

  it("still answers, naming 'the journey', when the journey's name can't be read after filing", async () => {
    const api = fakeApi({ fileSuggestion: filedOn([]) });

    const result = await callWith(api, { journeyId: JOURNEY, commands: COMMANDS });

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      suggestionId: SUGGESTION,
      journeyName: 'the journey',
      reviewUrl: `http://127.0.0.1:4280/?suggestion=${SUGGESTION}`,
    });
    expect(sentenceOf(result)).toBe(
      'Filed a suggestion with 2 lines for the journey. Nothing changes until the person ' +
        `accepts it in the app: http://127.0.0.1:4280/?suggestion=${SUGGESTION}`,
    );
  });

  it("passes any other server error through as it is, with the server's issues", async () => {
    const api = fakeApi({
      fileSuggestion: () =>
        Promise.resolve({
          ok: false,
          error: { status: 500, code: 'INTERNAL', message: 'The store failed.' },
        }),
    });

    const result = await callWith(api, { journeyId: JOURNEY, commands: COMMANDS });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('The store failed.');
  });
});

describe('tools/list', () => {
  it('shows suggest_changes with its title, annotations and a described, strict input', async () => {
    const { tools } = await connected.client.listTools();
    const tool = tools.find((candidate) => candidate.name === 'suggest_changes');

    expect(tool?.title).toBe('Suggest changes');
    expect(tool?.annotations).toStrictEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });
    expect(tool?.description).toContain('journeymapper://guide/modelling');
    expect(tool?.description).toContain('Nothing changes until they accept it');
    expect(tool?.description).toContain('Put the whole job in one call');
    expect(tool?.description).toContain('only exists once the person accepts it');
    expect(tool?.inputSchema).toMatchObject({
      type: 'object',
      required: ['commands'],
      additionalProperties: false,
      properties: {
        journeyId: { type: 'string', description: expect.any(String) as unknown },
        newJourney: {
          type: 'object',
          additionalProperties: false,
          required: ['serviceId', 'name'],
          description: expect.stringContaining('only exists once the person accepts') as unknown,
        },
        commands: {
          type: 'array',
          minItems: 1,
          maxItems: 500,
          description: expect.stringContaining('placeholder') as unknown,
        },
        sourceText: { type: 'string', maxLength: 200_000 },
      },
    });
  });

  it('still advertises the full draft schema for every command, though the tool checks only the envelope', async () => {
    const { tools } = await connected.client.listTools();
    const tool = tools.find((candidate) => candidate.name === 'suggest_changes');
    const commands = tool?.inputSchema.properties?.commands as
      { items?: { oneOf?: unknown[]; anyOf?: unknown[]; description?: string } } | undefined;
    const items = commands?.items;
    const members = (items?.oneOf ?? items?.anyOf ?? []) as {
      type?: string;
      additionalProperties?: boolean;
      description?: string;
      properties?: { type?: { const?: string } };
    }[];

    expect(items?.description).toContain('placeholder such as "$assess"');
    expect(members.map((member) => member.properties?.type?.const)).toStrictEqual([
      ...BLUEPRINT_COMMAND_TYPES,
    ]);
    for (const member of members) {
      const type = member.properties?.type?.const ?? '';
      expect(member.type, type).toBe('object');
      expect(member.additionalProperties, type).toBe(false);
      expect(member.description, type).toMatch(/\S/);
    }
    // The placeholder rules reach Claude in the schema itself (R1, R2).
    const addElement = JSON.stringify(
      members.find((member) => member.properties?.type?.const === 'addElement'),
    );
    expect(addElement).toContain('Give a placeholder such as \\"$call-family\\"');
  });

  it('advertises an input schema well under 60 KB', async () => {
    const { tools } = await connected.client.listTools();
    const tool = tools.find((candidate) => candidate.name === 'suggest_changes');
    const size = Buffer.byteLength(JSON.stringify(tool?.inputSchema), 'utf8');

    // MCP-CONTRACT 7.5: measured and reported; past 60 KB the builder stops and reports.
    console.info(`suggest_changes advertises a ${size}-byte input schema.`);
    expect(size).toBeGreaterThan(10_000);
    expect(size).toBeLessThan(60_000);
  });
});

describe('suggestSentence', () => {
  const REVIEW_URL = 'http://127.0.0.1:4280/?suggestion=01JABCDEFGHJKMNPQRSTVWXYZ1';

  it.each([
    [
      12,
      'Hospital discharge',
      3,
      `Filed a suggestion with 12 lines for 'Hospital discharge'. Nothing changes until the person accepts it in the app: ${REVIEW_URL} If every line were accepted, lint would warn about 3 things; see lintAfter.`,
    ],
    [
      1,
      'Hospital discharge',
      1,
      `Filed a suggestion with 1 line for 'Hospital discharge'. Nothing changes until the person accepts it in the app: ${REVIEW_URL} If every line were accepted, lint would warn about 1 thing; see lintAfter.`,
    ],
    [
      12,
      'Hospital discharge',
      0,
      `Filed a suggestion with 12 lines for 'Hospital discharge'. Nothing changes until the person accepts it in the app: ${REVIEW_URL}`,
    ],
    [
      2,
      undefined,
      0,
      `Filed a suggestion with 2 lines for the journey. Nothing changes until the person accepts it in the app: ${REVIEW_URL}`,
    ],
  ])(
    'says %i lines for %s with %i lint warnings in plain words',
    (lines, name, lintCount, text) => {
      expect(suggestSentence(lines, name, REVIEW_URL, lintCount)).toBe(text);
    },
  );
});
