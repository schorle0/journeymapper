import { isId, lint } from '@journeymapper/model';
import type { Id, JourneyState } from '@journeymapper/model';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLocalApi, networkMessage } from '../api.js';
import { createMcpServer } from '../server.js';
import { connectClient, SEED_NOW, snapshotStore, startSeededServer } from '../testing.js';
import type { ConnectedClient, SeededServer, StoreSnapshot } from '../testing.js';
import { lintSentence, unknownJourneyMessage } from './lint-blueprint.js';

// `lint_blueprint` (MCP-CONTRACT 7.5) against a real seeded local server, through a real MCP
// client: the seed's warnings, plain errors, the server unreachable, and that every call leaves
// the blueprint alone (section 6, part 4).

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

function journeyOf(id: Id): JourneyState {
  const journey = local.store.getJourney(id);
  if (journey === undefined) {
    throw new Error(`The store has no journey ${id}.`);
  }
  return journey;
}

async function lintCall(args: Record<string, unknown>): Promise<CallToolResult> {
  return await connected.client.callTool({
    name: 'lint_blueprint',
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

describe('lint_blueprint', () => {
  it("returns exactly the seed journey's three lint warnings", async () => {
    const journeyId = journeyIdOf('frailty');
    const { draft, records } = journeyOf(journeyId);
    const expected = lint(draft, { evidence: records.evidence, now: SEED_NOW });
    expect(expected).toHaveLength(3);

    const result = await lintCall({ journeyId });

    expect(result.isError).toBeFalsy();
    const structured = {
      journeyId,
      journeyName: draft.journey.name,
      issues: expected,
    };
    expect(result.structuredContent).toStrictEqual(structured);
    expect(textOf(result)).toBe(
      `'${draft.journey.name}' has 3 lint warnings.\n\n${JSON.stringify(structured, null, 2)}`,
    );
  });

  it('says so when a journey has no warnings', async () => {
    const journeyId = journeyIdOf('medicines');
    const { draft } = journeyOf(journeyId);

    const result = await lintCall({ journeyId });

    expect(result.structuredContent).toStrictEqual({
      journeyId,
      journeyName: draft.journey.name,
      issues: [],
    });
    expect(textOf(result).split('\n')[0]).toBe(`'${draft.journey.name}' has no lint warnings.`);
  });

  it('answers an unknown journey id with a plain error', async () => {
    const unknown = `01J${'Z'.repeat(23)}`;
    expect(isId(unknown)).toBe(true);

    const result = await lintCall({ journeyId: unknown });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      `There is no journey with the id ${unknown}. Call list_journeys to see the journeys and their ids.`,
    );
    expect(textOf(result)).toBe(unknownJourneyMessage(unknown));
  });

  it('answers a service id with the same plain error, as it is not a journey', async () => {
    const result = await lintCall({ journeyId: local.seed.serviceId });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(unknownJourneyMessage(local.seed.serviceId));
  });

  it.each([
    ['a word', { journeyId: 'frailty' }, 'journeyId: must be a 26-character ULID'],
    ['a number', { journeyId: 42 }, 'journeyId: Invalid input: expected string, received number'],
    ['nothing', {}, 'journeyId: Invalid input: expected string, received undefined'],
  ])('answers %s as the journey id with a plain error', async (_what, args, issue) => {
    const result = await lintCall(args);

    expect(result.isError).toBe(true);
    expect(textOf(result).split('\n')).toStrictEqual([
      "The input for lint_blueprint isn't valid, so nothing was done. Fix it and call lint_blueprint again.",
      issue,
    ]);
  });

  it('answers an unknown input key with a plain error', async () => {
    const result = await lintCall({ journeyId: journeyIdOf('frailty'), depth: 2 });
    expect(result.isError).toBe(true);
    expect(textOf(result).split('\n')[1]).toBe('input: Unrecognized key: "depth"');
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
      const result = await offline.client.callTool({
        name: 'lint_blueprint',
        arguments: { journeyId: journeyIdOf('frailty') },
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

describe('lintSentence', () => {
  it.each([
    [0, "'Hospital discharge' has no lint warnings."],
    [1, "'Hospital discharge' has 1 lint warning."],
    [3, "'Hospital discharge' has 3 lint warnings."],
  ])('counts %i warnings in plain words', (count, sentence) => {
    expect(lintSentence('Hospital discharge', count)).toBe(sentence);
  });
});
