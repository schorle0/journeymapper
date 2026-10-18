import { elementDetail, isId } from '@journeymapper/model';
import type {
  DetailPage,
  ElementDetail,
  Id,
  JourneySnapshot,
  WorkspaceState,
} from '@journeymapper/model';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLocalApi, networkMessage } from '../api.js';
import { createMcpServer } from '../server.js';
import { connectClient, fakeApi, SEED_NOW, snapshotStore, startSeededServer } from '../testing.js';
import type { ConnectedClient, SeededServer, StoreSnapshot } from '../testing.js';
import { elementDetailSentence } from './get-element-detail.js';

// `get_element_detail` (MCP-CONTRACT 7.5) against a real seeded local server, through a real MCP
// client: elements with a detail page, with a child journey and with neither, the model's own
// error, plain input errors, the server unreachable, and that every call leaves the blueprint
// alone (section 6, part 4).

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

/** The frailty journey's draft in the seeded store. */
function frailtyDraft(): JourneySnapshot {
  const draft = local.store.getJourney(journeyIdOf('frailty'))?.draft;
  if (draft === undefined) {
    throw new Error('The store has no frailty journey.');
  }
  return draft;
}

function elementIdOf(title: string): Id {
  const element = Object.values(frailtyDraft().elements).find((found) => found.title === title);
  if (element === undefined) {
    throw new Error(`The frailty journey has no element "${title}".`);
  }
  return element.id;
}

/** What the model gives for the seeded state, which the tool must return unchanged. */
function modelDetail(elementId: Id): ElementDetail {
  const result = elementDetail(local.store.state(), elementId);
  if (!result.ok) {
    throw new Error(`The model refused the input: ${result.error.message}`);
  }
  return result.detail;
}

async function detailCall(args: Record<string, unknown>): Promise<CallToolResult> {
  return await connected.client.callTool({
    name: 'get_element_detail',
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

/** Calls the tool through a server that reads `state` instead of the seeded server's. */
async function callWithState(state: WorkspaceState, elementId: Id): Promise<CallToolResult> {
  const api = fakeApi({ state: () => Promise.resolve({ ok: true, value: { seq: 1, state } }) });
  const other = await connectClient(createMcpServer({ api, now: () => SEED_NOW }));
  try {
    return await other.client.callTool({ name: 'get_element_detail', arguments: { elementId } });
  } finally {
    await other.close();
  }
}

const INVALID_INPUT =
  "The input for get_element_detail isn't valid, so nothing was done. Fix it and call get_element_detail again.";

describe('get_element_detail', () => {
  it('reads an element with a detail page and no child journey', async () => {
    const elementId = elementIdOf('Open the shared care record');
    const expected = modelDetail(elementId);

    const result = await detailCall({ elementId });

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toStrictEqual(expected);
    expect(textOf(result)).toBe(
      `'Open the shared care record' has 1 detail page and no child journey.\n\n${JSON.stringify(expected, null, 2)}`,
    );
    expect(result.structuredContent).toMatchObject({
      journeyId: journeyIdOf('frailty'),
      element: { id: elementId, title: 'Open the shared care record' },
      detailPages: [
        {
          elementId,
          kind: 'technical',
          title: 'How the shared care record connects',
          audienceRoles: ['Digital lead', 'Integration engineer'],
        },
      ],
    });
    expect(result.structuredContent).not.toHaveProperty('childJourney');
  });

  it('reads an element that opens a child journey and has no detail pages', async () => {
    const elementId = elementIdOf('Reconcile the medicines list');
    const expected = modelDetail(elementId);

    const result = await detailCall({ elementId });

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toStrictEqual(expected);
    expect(textOf(result)).toBe(
      `'Reconcile the medicines list' has no detail pages and a child journey, 'Medication reconciliation (demo)'.\n\n${JSON.stringify(expected, null, 2)}`,
    );
    expect(result.structuredContent).toMatchObject({
      detailPages: [],
      childJourney: {
        id: journeyIdOf('medicines'),
        name: 'Medication reconciliation (demo)',
        stages: [{ name: 'Gather' }, { name: 'Compare' }, { name: 'Agree' }],
      },
    });
  });

  it('reads an element with neither', async () => {
    const draft = frailtyDraft();
    const plain = Object.values(draft.elements).find(
      (element) =>
        element.childJourneyId === undefined &&
        !Object.values(draft.detailPages).some((page) => page.elementId === element.id),
    );
    expect(plain).toBeDefined();

    const result = await detailCall({ elementId: plain?.id });

    expect(result.structuredContent).toStrictEqual(modelDetail(plain?.id ?? ''));
    expect(textOf(result).split('\n')[0]).toBe(
      `'${plain?.title}' has no detail pages and no child journey.`,
    );
  });

  describe('with a state that has both, or several pages', () => {
    /** The seeded state with the shared-care-record page moved to the medicines element, plus a copy. */
    function withPages(copies: number): { state: WorkspaceState; elementId: Id } {
      const state = structuredClone(local.store.state());
      const draft = state.journeys[journeyIdOf('frailty')]?.draft;
      const elementId = elementIdOf('Reconcile the medicines list');
      const page = Object.values(draft?.detailPages ?? {})[0];
      if (draft === undefined || page === undefined) {
        throw new Error('The seed has no detail page.');
      }
      draft.detailPages = {};
      for (let copy = 0; copy < copies; copy += 1) {
        const id = `01J${String(copy).padStart(23, '0')}`;
        const moved: DetailPage = { ...page, id, elementId };
        draft.detailPages[id] = moved;
      }
      return { state, elementId };
    }

    it('says 1 detail page and a child journey', async () => {
      const { state, elementId } = withPages(1);

      const result = await callWithState(state, elementId);

      expect(result.isError).toBeFalsy();
      expect(textOf(result).split('\n')[0]).toBe(
        "'Reconcile the medicines list' has 1 detail page and a child journey, 'Medication reconciliation (demo)'.",
      );
    });

    it('says 2 detail pages, in id order', async () => {
      const { state, elementId } = withPages(2);

      const result = await callWithState(state, elementId);

      expect(textOf(result).split('\n')[0]).toBe(
        "'Reconcile the medicines list' has 2 detail pages and a child journey, 'Medication reconciliation (demo)'.",
      );
      expect(
        (result.structuredContent as ElementDetail).detailPages.map((page) => page.id),
      ).toStrictEqual([`01J${'0'.repeat(23)}`, `01J${'0'.repeat(22)}1`]);
    });
  });

  describe("answers the model's plain error", () => {
    it('for an element id that names no element', async () => {
      const unknown = `01J${'Z'.repeat(23)}`;
      expect(isId(unknown)).toBe(true);

      const result = await detailCall({ elementId: unknown });

      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(
        `There is no element with the id ${unknown}. Check the id and send the command again.`,
      );
    });

    it('for a journey id, which is not an element', async () => {
      const journeyId = journeyIdOf('frailty');

      const result = await detailCall({ elementId: journeyId });

      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(
        `There is no element with the id ${journeyId}. Check the id and send the command again.`,
      );
    });
  });

  it.each([
    ['a word as the element id', { elementId: 'shared' }, 'elementId: must be a 26-character ULID'],
    [
      'a number as the element id',
      { elementId: 42 },
      'elementId: Invalid input: expected string, received number',
    ],
    ['nothing', {}, 'elementId: Invalid input: expected string, received undefined'],
  ])('answers %s with a plain input error', async (_what, args, issue) => {
    const result = await detailCall(args);

    expect(result.isError).toBe(true);
    expect(textOf(result).split('\n')).toStrictEqual([INVALID_INPUT, issue]);
  });

  it('answers an unknown input key with a plain error', async () => {
    const result = await detailCall({
      elementId: elementIdOf('Open the shared care record'),
      depth: 4,
    });

    expect(result.isError).toBe(true);
    expect(textOf(result).split('\n')).toStrictEqual([
      INVALID_INPUT,
      'input: Unrecognized key: "depth"',
    ]);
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
        name: 'get_element_detail',
        arguments: { elementId: elementIdOf('Open the shared care record') },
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
  it('shows get_element_detail with its title, read-only annotations and described input', async () => {
    const { tools } = await connected.client.listTools();
    const tool = tools.find((candidate) => candidate.name === 'get_element_detail');

    expect(tool?.title).toBe('Read an element in detail');
    expect(tool?.annotations).toStrictEqual({ readOnlyHint: true, openWorldHint: false });
    expect(tool?.description).toMatch(/get_blueprint_context/);
    expect(tool?.description).toMatch(/only reads: nothing changes/);
    expect(tool?.inputSchema).toMatchObject({
      type: 'object',
      required: ['elementId'],
      additionalProperties: false,
      properties: {
        elementId: {
          type: 'string',
          pattern: expect.any(String) as unknown,
          description: expect.stringContaining('get_blueprint_context') as unknown,
        },
      },
    });
  });
});

describe('elementDetailSentence', () => {
  const element = {
    id: `01J${'E'.repeat(23)}`,
    title: 'Reconcile the medicines list',
    type: 'action',
    stageId: `01J${'S'.repeat(23)}`,
    laneId: `01J${'L'.repeat(23)}`,
  } as const;
  const page = (n: number): ElementDetail['detailPages'][number] => ({
    id: `01J${String(n).padStart(23, '0')}`,
    elementId: element.id,
    kind: 'technical',
    title: 'A page',
    body: 'Text.',
    audienceRoles: [],
    refs: [],
  });
  const child = {
    id: `01J${'C'.repeat(23)}`,
    name: 'Medicines review',
    stages: [],
    elementCount: 3,
  };
  const detail = (pages: number, withChild: boolean): ElementDetail => ({
    journeyId: `01J${'J'.repeat(23)}`,
    element,
    detailPages: Array.from({ length: pages }, (_, n) => page(n)),
    ...(withChild ? { childJourney: child } : {}),
  });

  it.each([
    [0, false, "'Reconcile the medicines list' has no detail pages and no child journey."],
    [1, false, "'Reconcile the medicines list' has 1 detail page and no child journey."],
    [
      1,
      true,
      "'Reconcile the medicines list' has 1 detail page and a child journey, 'Medicines review'.",
    ],
    [
      2,
      true,
      "'Reconcile the medicines list' has 2 detail pages and a child journey, 'Medicines review'.",
    ],
    [
      0,
      true,
      "'Reconcile the medicines list' has no detail pages and a child journey, 'Medicines review'.",
    ],
  ])('says %i pages and a child of %s in plain words', (pages, withChild, sentence) => {
    expect(elementDetailSentence(detail(pages, withChild))).toBe(sentence);
  });
});
