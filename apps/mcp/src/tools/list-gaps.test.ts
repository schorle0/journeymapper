import type { GapView, Id } from '@journeymapper/model';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLocalApi, networkMessage } from '../api.js';
import type { GapsResponse, LocalApi, StateResponse } from '../api.js';
import { createMcpServer } from '../server.js';
import {
  connectClient,
  createJourneyThroughApi,
  fakeApi,
  postAsApp,
  readCommandsFixture,
  SEED_NOW,
  snapshotBranches,
  snapshotStore,
  startSeededServer,
} from '../testing.js';
import type { BranchesSnapshot, ConnectedClient, SeededServer, StoreSnapshot } from '../testing.js';
import { gapsSentence } from './list-gaps.js';
import type { ListGapsResult } from './list-gaps.js';

// `list_gaps` (BRANCH-CONTRACT 5) against a real seeded local server, through a real MCP client:
// the seed's seven gaps for the frailty journey with the extra step first, a journey with a
// version and no shared branches, a journey with no version, the gaps changing when a recorded
// branch is saved and shared in the app, plain errors, the server unreachable, and that every
// call leaves the blueprint and the branches alone (the MCP rule, part 4).

const FRAILTY_NAME = 'Frailty pathway, end to end (demo)';
const MEDICINES_NAME = 'Medication reconciliation (demo)';
const UNKNOWN_ID = `01J${'Z'.repeat(23)}`;
const VERSION_ID = '01JABCDEFGHJKMNPQRSTVWXYZ1';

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
    // Listing gaps leaves the log, the state and the branches exactly as they were.
    expect(before.lastSeq).toBeGreaterThan(0);
    expect(snapshotStore(local.store)).toStrictEqual(before);
  } finally {
    await connected.close();
    await local.close();
  }
});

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

function sentenceOf(result: CallToolResult): string {
  return textOf(result).split('\n')[0] ?? '';
}

async function gapsCall(args: Record<string, unknown>): Promise<CallToolResult> {
  return await connected.client.callTool({ name: 'list_gaps', arguments: args });
}

function gapsOf(result: CallToolResult): ListGapsResult {
  expect(result.isError, textOf(result)).toBeFalsy();
  return result.structuredContent as ListGapsResult;
}

/** Calls `list_gaps` through a client of a server that uses `api`. */
async function callWith(api: LocalApi, args: Record<string, unknown>): Promise<CallToolResult> {
  const other = await connectClient(createMcpServer({ api, now: () => SEED_NOW }));
  try {
    return await other.client.callTool({ name: 'list_gaps', arguments: args });
  } finally {
    await other.close();
  }
}

/** What the gaps of each seed gap say, written from the seed's plan, not from the tool. */
const SEED_GAPS = [
  {
    kind: 'extra',
    stageName: 'Return home',
    roles: ['Community nurse', 'GP', 'Home care worker'],
    reachedThreshold: true,
  },
  {
    kind: 'missing',
    stageName: 'Access care',
    title: 'Book transport to the clinic',
    roles: ['Community nurse', 'GP'],
    reachedThreshold: false,
  },
  {
    kind: 'moved',
    stageName: 'Cared for',
    title: 'Check medicines at home',
    roles: ['Community nurse', 'Home care worker'],
    reachedThreshold: false,
  },
  {
    kind: 'differs',
    stageName: 'Cared for',
    title: 'Visit at home each week',
    roles: ['Community nurse'],
    reachedThreshold: false,
  },
  {
    kind: 'differs',
    stageName: 'Cared for',
    title: 'Reconcile the medicines list',
    roles: ['GP'],
    reachedThreshold: false,
  },
  {
    kind: 'differs',
    stageName: 'Return home',
    title: 'Hand over to home care',
    roles: ['Home care worker'],
    reachedThreshold: false,
  },
  {
    kind: 'differs',
    stageName: 'Return home',
    title: 'Fit equipment at home',
    roles: ['Home care worker'],
    reachedThreshold: false,
  },
] as const;

describe('list_gaps', () => {
  it("returns the seed's seven gaps for the frailty journey, the extra step first", async () => {
    const result = await gapsCall({ journeyId: frailtyId() });

    const { versionId, gaps } = gapsOf(result);
    expect(versionId).toBe(idOf(local.seed.versionIds, 'frailty'));
    expect(gaps).toHaveLength(7);
    expect(
      gaps.map((view) => ({
        kind: view.gap.kind,
        stageName: view.stageName,
        roles: view.roles.toSorted(),
        reachedThreshold: view.reachedThreshold,
      })),
    ).toStrictEqual(
      SEED_GAPS.map(({ kind, stageName, roles, reachedThreshold }) => ({
        kind,
        stageName,
        roles: [...roles],
        reachedThreshold,
      })),
    );
    // The titles of the gaps that name an element; the extra step names the first branch's.
    expect(gaps.slice(1).map((view) => view.title)).toStrictEqual(
      SEED_GAPS.slice(1).map((gap) => ('title' in gap ? gap.title : '')),
    );
    expect(gaps[0]?.title).toMatch(/\S/);
    // Most branches first: three, then two, two, then the single ones.
    expect(gaps.map((view) => view.gap.branchIds.length)).toStrictEqual([3, 2, 2, 1, 1, 1, 1]);
    // Every gap is the journey's, and its branches are the seed's shared ones.
    const shared = new Set(
      local.store.listBranches({ status: 'shared' }).map((branch) => branch.id),
    );
    for (const view of gaps) {
      expect(view.gap.journeyId).toBe(frailtyId());
      expect(view.gap.branchIds.every((id) => shared.has(id))).toBe(true);
      expect(view.roles).toHaveLength(view.gap.branchIds.length);
    }
    // The extra step has no element of its own; the others do.
    expect(gaps[0]?.gap.elementId).toBeUndefined();
    expect(gaps.slice(1).every((view) => view.gap.elementId !== undefined)).toBe(true);
  });

  it('answers what the gaps route answers, and says how many are ready for a proposal', async () => {
    const route = await createLocalApi(local.url).gaps(frailtyId());
    if (!route.ok) {
      throw new Error(`The gaps route failed: ${route.error.message}`);
    }

    const result = await gapsCall({ journeyId: frailtyId() });

    expect(result.structuredContent).toStrictEqual(route.value);
    expect(textOf(result)).toBe(
      `7 gaps in '${FRAILTY_NAME}' on version 1; 1 is ready for a proposal.\n\n` +
        JSON.stringify(route.value, null, 2),
    );
  });

  it('says there are no gaps for a journey with a version and no shared branches', async () => {
    const medicinesId = idOf(local.seed.journeyIds, 'medicines');

    const result = await gapsCall({ journeyId: medicinesId });

    // The seed's past decision made version 2 the medicines journey's official version.
    expect(result.structuredContent).toStrictEqual({
      versionId: local.seed.flow.versionId,
      gaps: [],
    });
    expect(sentenceOf(result)).toBe(`No gaps in '${MEDICINES_NAME}' on version 2 yet.`);
  });

  it('says a journey with no official version has no gaps, and what to do about it', async () => {
    const unversioned = await createJourneyThroughApi(local, 'Draft only');
    before = snapshotStore(local.store);

    const result = await gapsCall({ journeyId: unversioned });

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toStrictEqual({ versionId: null, gaps: [] });
    expect(sentenceOf(result)).toBe(
      "'Draft only' has no official version yet, so it has no gaps. " +
        'Ask the person to release version 1 in My step.',
    );
  });

  it('shows a branch Claude recorded once its author has saved and shared it in the app', async () => {
    // Claude records the fixture against the pending account; the author saves, then shares.
    const fixture = readCommandsFixture('account-branch-commands.json');
    const pending = idOf(local.seed.branchIds, 'pending-account');
    const recorded = await connected.client.callTool({
      name: 'record_branch',
      arguments: { branchId: pending, commands: fixture.commands },
    });
    expect(recorded.isError, textOf(recorded)).toBeFalsy();
    const draftGaps = gapsOf(await gapsCall({ journeyId: frailtyId() })).gaps;
    // A draft branch is private: it makes no gap yet.
    expect(draftGaps).toHaveLength(7);

    expect((await postAsApp(local, `/api/branches/${pending}/save`, {})).status).toBe(200);
    expect((await postAsApp(local, `/api/branches/${pending}/share`, {})).status).toBe(200);

    const { gaps } = gapsOf(await gapsCall({ journeyId: frailtyId() }));
    // The new extra step and the changed description of "Call the family" are new gaps, and the
    // branch joins the one that already had the home care worker's hand-over.
    expect(gaps).toHaveLength(9);
    const handOver = gaps.find((view) => view.title === 'Hand over to home care');
    expect(handOver?.roles.toSorted()).toStrictEqual(['Carer support worker', 'Home care worker']);
    expect(gaps.map((view) => view.title)).toContain('Call the family');
    expect(gaps.filter((view) => view.roles.includes('Carer support worker'))).toHaveLength(3);
    const extra = gaps.filter((view) => view.gap.kind === 'extra');
    expect(extra.map((view) => view.gap.branchIds.length).toSorted()).toStrictEqual([1, 3]);
    expect(extra.find((view) => view.gap.branchIds.length === 1)?.title).toBe(
      'Do a last check before the decision',
    );
    // Sharing wrote the branches table only.
    expect(snapshotBranches(local.store).rev).toBeGreaterThan(branchesBefore.rev);
  });

  it("answers a journey id it does not know with the server's plain error", async () => {
    const result = await gapsCall({ journeyId: UNKNOWN_ID });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(textOf(result)).toBe(
      `There is no journey with the id ${UNKNOWN_ID}. Check the id and try again.`,
    );
  });

  it.each([
    ['no journey id', {}, ['journeyId: Invalid input: expected string, received undefined']],
    [
      'a journey id that is not an id',
      { journeyId: 'frailty' },
      ['journeyId: must be a 26-character ULID'],
    ],
    [
      'a key the tool does not take',
      { journeyId: UNKNOWN_ID, status: 'shared' },
      ['input: Unrecognized key: "status"'],
    ],
  ])('answers %s with every problem in plain words', async (_what, args, issues) => {
    const result = await gapsCall(args);

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(textOf(result).split('\n')).toStrictEqual([
      "The input for list_gaps isn't valid, so nothing was done. Fix it and call list_gaps again.",
      ...issues,
    ]);
  });

  it('says how to start journeymapper when the local server has stopped', async () => {
    const stopped = await startSeededServer();
    const { url } = stopped;
    await stopped.close();

    const result = await callWith(createLocalApi(url), { journeyId: UNKNOWN_ID });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(networkMessage(url));
  });
});

describe('list_gaps with a stand-in server', () => {
  /** A `gaps` that answers with the real gaps of the frailty journey. */
  async function realGaps(): Promise<GapsResponse> {
    const route = await createLocalApi(local.url).gaps(frailtyId());
    if (!route.ok) {
      throw new Error(route.error.message);
    }
    return route.value;
  }

  it('still answers, naming the journey and version plainly, when the state cannot be read', async () => {
    const answer = await realGaps();
    const api = fakeApi({ gaps: () => Promise.resolve({ ok: true, value: answer }) });

    const result = await callWith(api, { journeyId: frailtyId() });

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toStrictEqual(answer);
    expect(sentenceOf(result)).toBe(
      '7 gaps in the journey on the official version; 1 is ready for a proposal.',
    );
  });

  it("asks the server for the journey's gaps, and for nothing else but the state", async () => {
    const asked: Id[] = [];
    const stateAnswer: StateResponse = { seq: before.lastSeq, state: local.store.state() };
    const api = fakeApi({
      gaps: (journeyId) => {
        asked.push(journeyId);
        return Promise.resolve({ ok: true, value: { versionId: VERSION_ID, gaps: [] } });
      },
      state: () => Promise.resolve({ ok: true, value: stateAnswer }),
    });

    const result = await callWith(api, { journeyId: frailtyId() });

    expect(asked).toStrictEqual([frailtyId()]);
    // A version the state does not hold is left unnumbered rather than guessed.
    expect(sentenceOf(result)).toBe(`No gaps in '${FRAILTY_NAME}' on the official version yet.`);
  });

  it('passes any other server error through as it is', async () => {
    const api = fakeApi({
      gaps: () =>
        Promise.resolve({
          ok: false,
          error: { status: 500, code: 'INTERNAL', message: 'The store failed.' },
        }),
    });

    const result = await callWith(api, { journeyId: frailtyId() });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('The store failed.');
  });
});

describe('tools/list', () => {
  it('shows list_gaps as a read-only tool with a described, required journeyId', async () => {
    const { tools } = await connected.client.listTools();
    const tool = tools.find((candidate) => candidate.name === 'list_gaps');

    expect(tool?.title).toBe('List gaps');
    expect(tool?.annotations).toStrictEqual({ readOnlyHint: true, openWorldHint: false });
    expect(tool?.description).toMatch(/official version/);
    expect(tool?.description).toMatch(/only reads: nothing changes/);
    expect(tool?.inputSchema).toMatchObject({
      type: 'object',
      required: ['journeyId'],
      additionalProperties: false,
      properties: { journeyId: { type: 'string', description: expect.any(String) as unknown } },
    });
  });
});

describe('gapsSentence', () => {
  /** A gap view that has or has not reached its threshold; nothing else is read. */
  function view(reachedThreshold: boolean): GapView {
    return {
      gap: {
        id: UNKNOWN_ID,
        journeyId: UNKNOWN_ID,
        stageId: UNKNOWN_ID,
        kind: 'missing',
        branchIds: [],
      },
      stageName: 'Arrive',
      title: 'Check',
      roles: [],
      reachedThreshold,
    };
  }

  it.each<[string, ListGapsResult, string | undefined, number | undefined, string]>([
    [
      'no version',
      { versionId: null, gaps: [] },
      'Frailty pathway',
      undefined,
      "'Frailty pathway' has no official version yet, so it has no gaps. Ask the person to release version 1 in My step.",
    ],
    [
      'no version and no name',
      { versionId: null, gaps: [] },
      undefined,
      undefined,
      'The journey has no official version yet, so it has no gaps. Ask the person to release version 1 in My step.',
    ],
    [
      'no gaps',
      { versionId: VERSION_ID, gaps: [] },
      'Frailty pathway',
      1,
      "No gaps in 'Frailty pathway' on version 1 yet.",
    ],
    [
      'one gap, not ready',
      { versionId: VERSION_ID, gaps: [view(false)] },
      'Frailty pathway',
      1,
      "1 gap in 'Frailty pathway' on version 1; none is ready for a proposal yet.",
    ],
    [
      'one gap, ready',
      { versionId: VERSION_ID, gaps: [view(true)] },
      'Frailty pathway',
      2,
      "1 gap in 'Frailty pathway' on version 2; 1 is ready for a proposal.",
    ],
    [
      'three gaps, two ready',
      { versionId: VERSION_ID, gaps: [view(true), view(false), view(true)] },
      'Frailty pathway',
      1,
      "3 gaps in 'Frailty pathway' on version 1; 2 are ready for a proposal.",
    ],
    [
      'no name and no number',
      { versionId: VERSION_ID, gaps: [view(false), view(false)] },
      undefined,
      undefined,
      '2 gaps in the journey on the official version; none is ready for a proposal yet.',
    ],
  ])('says %s in plain words', (_what, result, name, number, sentence) => {
    expect(gapsSentence(result, name, number)).toBe(sentence);
  });
});
