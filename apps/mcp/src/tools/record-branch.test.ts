import { readFileSync } from 'node:fs';

import {
  BLUEPRINT_COMMAND_TYPES,
  branchSnapshot,
  checkInvariants,
  isId,
  LOCAL_USER,
  MAX_SUGGESTION_COMMANDS,
} from '@journeymapper/model';
import type { Branch, Command, Id } from '@journeymapper/model';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLocalApi } from '../api.js';
import type { LocalApi, RecordBranchRequest, RecordBranchResponse } from '../api.js';
import { createMcpServer } from '../server.js';
import {
  connectClient,
  connectModernClient,
  createJourneyThroughApi,
  fakeApi,
  postAsApp,
  postWithoutOrigin,
  readCommandsFixture,
  readFixture,
  SEED_NOW,
  snapshotBranches,
  snapshotStore,
  startSeededServer,
} from '../testing.js';
import type { BranchesSnapshot, ConnectedClient, SeededServer, StoreSnapshot } from '../testing.js';
import { MISSING_TOLD_FIELD_MESSAGE, ONE_BRANCH_MESSAGE, recordSentence } from './record-branch.js';

// `record_branch` (BRANCH-CONTRACT 5) against a real seeded local server, through a real MCP
// client: recording the fixture against the seed's pending account and against an account told in
// the chat, the sentence and the result, the server's own problems with the commands word for
// word, branches in the wrong status and journeys with no official version, every input error,
// the client's name in the freshness of what Claude adds, and the MCP rule: the draft, the log and
// the official versions never change (part 4), only the branches table moves, and the routes that
// save, share or discard a branch refuse the MCP client because it sends no `Origin`.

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
    // Every call in every test leaves the log and the state, with every version, exactly as they
    // were: recording writes the branches table only.
    expect(before.lastSeq).toBeGreaterThan(0);
    expect(snapshotStore(local.store)).toStrictEqual(before);
  } finally {
    await connected.close();
    await local.close();
  }
});

const UNKNOWN_ID = `01J${'Z'.repeat(23)}`;
const FRAILTY_NAME = 'Frailty pathway, end to end (demo)';
const INPUT_ERROR =
  "The input for record_branch isn't valid, so nothing was done. Fix it and call record_branch again.";
const REVIEW_PATH = '/my-step?branch=';

/** The fixture: draft commands for the nurse account against the seed's version 1. */
const FIXTURE = readCommandsFixture('account-branch-commands.json') as {
  journeyId: Id;
  authorRole: string;
  commands: Command[];
};
const ACCOUNT_TEXT = readFixture('account-nurse.md');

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

function pendingId(): Id {
  return idOf(local.seed.branchIds, 'pending-account');
}

function branchOf(id: Id): Branch {
  const branch = local.store.getBranch(id);
  if (branch === undefined) {
    throw new Error(`The store has no branch ${id}.`);
  }
  return branch;
}

/** The lines the fixture's commands read as, from the snapshot the content tests keep. */
function fixtureLines(): string[] {
  const text = readFileSync(
    new URL('../content/__snapshots__/account-branch-summary.txt', import.meta.url),
    'utf8',
  );
  return text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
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

async function recordCall(
  args: Record<string, unknown>,
  client: ConnectedClient = connected,
): Promise<CallToolResult> {
  return await client.client.callTool({ name: 'record_branch', arguments: args });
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

/** The fixture's commands for the pending account: its `branchId` and the commands. */
function forPending(): { branchId: Id; commands: Command[] } {
  return { branchId: pendingId(), commands: FIXTURE.commands };
}

/** The fixture's commands for an account told in the chat. */
function forTold(): Record<string, unknown> {
  return {
    journeyId: FIXTURE.journeyId,
    authorRole: FIXTURE.authorRole,
    account: { text: ACCOUNT_TEXT },
    commands: FIXTURE.commands,
  };
}

/** Asks the server what recording `body` answers, without the MCP tool: for its error codes. */
async function serverAnswer(body: RecordBranchRequest): ReturnType<LocalApi['recordBranch']> {
  return await createLocalApi(local.url).recordBranch(body);
}

describe('record_branch for an account waiting in My step', () => {
  it("records the fixture against the seed's pending account: it becomes a draft with the resolved commands", async () => {
    const before1 = branchOf(pendingId());
    expect(before1.status).toBe('pending');
    expect(before1.commands).toStrictEqual([]);
    const frailtyBefore = structuredClone(local.store.getJourney(frailtyId()));
    const versionBefore = structuredClone(local.store.getVersion(before1.baseVersionId));

    const result = await recordCall(forPending());

    const structured = structuredOf(result);
    const reviewUrl = `${local.url}${REVIEW_PATH}${pendingId()}`;
    expect(structured).toStrictEqual({
      branchId: pendingId(),
      journeyId: frailtyId(),
      journeyName: FRAILTY_NAME,
      status: 'draft',
      lines: fixtureLines().map((text, index) => ({ line: index + 1, text })),
      ids: { '$last-check': expect.stringMatching(/^[0-9A-Z]{26}$/) as unknown },
      reviewUrl,
    });
    expect(fixtureLines()).toHaveLength(5);

    // The branch is now a draft, still the same account by the same person, with the commands.
    const stored = branchOf(pendingId());
    expect(stored).toStrictEqual({
      ...before1,
      status: 'draft',
      commands: stored.commands,
    });
    expect(stored.commands.map((command) => command.type)).toStrictEqual([
      'addElement',
      'linkElements',
      'updateElement',
      'updateElement',
      'linkElements',
    ]);

    // The placeholder became a real id, used where Claude used it; the rest is as written.
    const added = stored.commands[0];
    const link = stored.commands[1];
    if (added?.type !== 'addElement' || link?.type !== 'linkElements') {
      throw new Error('Expected an addElement and a linkElements.');
    }
    const newId = structured.ids as Record<string, Id>;
    expect(added.element.id).toBe(newId['$last-check']);
    expect(isId(added.element.id)).toBe(true);
    expect(link.link.from).toBe(newId['$last-check']);
    expect(isId(link.link.id)).toBe(true);
    expect(stored.commands.slice(2, 4)).toStrictEqual(FIXTURE.commands.slice(2, 4));
    // Freshness the commands left out is the assistant that wrote them, at the server's time.
    expect(added.element.freshness).toStrictEqual({
      verifiedAt: SEED_NOW,
      verifiedBy: { kind: 'assistant', client: 'claude-code' },
    });

    // They apply to version 1, the branch's base, and the result keeps every invariant.
    const built = branchSnapshot(local.store.state(), stored);
    if (!built.ok) {
      throw new Error(`The branch doesn't apply: ${built.error.message}`);
    }
    expect(checkInvariants(built.snapshot)).toStrictEqual([]);
    expect(
      Object.values(built.snapshot.elements).some(
        (element) => element.title === 'Do a last check before the decision',
      ),
    ).toBe(true);

    // Nothing but the branches table moved: the draft and the official version are untouched.
    expect(local.store.getJourney(frailtyId())).toStrictEqual(frailtyBefore);
    expect(local.store.getVersion(before1.baseVersionId)).toStrictEqual(versionBefore);
    expect(
      Object.values(local.store.getJourney(frailtyId())?.draft.elements ?? {}).some(
        (element) => element.title === 'Do a last check before the decision',
      ),
    ).toBe(false);
  });

  it('moves only the branches table: its rev goes up by one and only this branch changed', async () => {
    expect(branchesBefore.branches).toHaveLength(4);

    structuredOf(await recordCall(forPending()));

    const after = snapshotBranches(local.store);
    expect(after.rev).toBe(branchesBefore.rev + 1);
    expect(after.branches).toHaveLength(4);
    const changed = after.branches.filter(
      (branch) =>
        !branchesBefore.branches.some((old) => JSON.stringify(old) === JSON.stringify(branch)),
    );
    expect(changed.map((branch) => [branch.id, branch.status])).toStrictEqual([
      [pendingId(), 'draft'],
    ]);
  });

  it('says what it did and where the author reviews it', async () => {
    const result = await recordCall(forPending());

    structuredOf(result);
    const reviewUrl = `${local.url}${REVIEW_PATH}${pendingId()}`;
    expect(sentenceOf(result)).toBe(
      `Recorded a draft branch with 5 changes for '${FRAILTY_NAME}'. ` +
        `The author reviews it in My step before saving or sharing: ${reviewUrl}`,
    );
    const [, blank, ...json] = textOf(result).split('\n');
    expect(blank).toBe('');
    expect(json.join('\n')).toBe(JSON.stringify(result.structuredContent, null, 2));
  });

  it('leaves the account pending no more: list_pending_accounts then lists none', async () => {
    const listed = async (): Promise<unknown> =>
      (await connected.client.callTool({ name: 'list_pending_accounts', arguments: {} }))
        .structuredContent;
    await expect(listed()).resolves.toMatchObject({ accounts: [{ branchId: pendingId() }] });

    structuredOf(await recordCall(forPending()));

    expect(await listed()).toStrictEqual({ accounts: [] });
  });

  it('records a draft branch again, replacing its commands', async () => {
    structuredOf(await recordCall(forPending()));
    const afterFirst = snapshotBranches(local.store);
    const firstCommands = branchOf(pendingId()).commands;

    const second = await recordCall({
      branchId: pendingId(),
      commands: FIXTURE.commands.slice(2, 4),
    });

    const structured = structuredOf(second);
    expect(structured.lines).toStrictEqual(
      fixtureLines()
        .slice(2, 4)
        .map((text, index) => ({ line: index + 1, text })),
    );
    expect(structured.ids).toStrictEqual({});
    expect(sentenceOf(second)).toMatch(/^Recorded a draft branch with 2 changes for /);
    expect(branchOf(pendingId()).commands).toStrictEqual(FIXTURE.commands.slice(2, 4));
    expect(branchOf(pendingId()).commands).not.toStrictEqual(firstCommands);
    expect(snapshotBranches(local.store).rev).toBe(afterFirst.rev + 1);
    expect(branchOf(pendingId()).status).toBe('draft');
  });

  it('counts a single change in the singular', async () => {
    const result = await recordCall({
      branchId: pendingId(),
      commands: [FIXTURE.commands[2]],
    });

    expect(sentenceOf(result)).toMatch(/^Recorded a draft branch with 1 change for /);
  });

  it("answers a branch that does not exist with the server's plain error, and records nothing", async () => {
    const body: RecordBranchRequest = {
      client: 'claude-code',
      branchId: UNKNOWN_ID,
      commands: FIXTURE.commands,
    };
    const answer = await serverAnswer(body);
    if (answer.ok) {
      throw new Error('The server recorded a branch that does not exist.');
    }

    const result = await recordCall({ branchId: UNKNOWN_ID, commands: FIXTURE.commands });

    expect(answer.error).toMatchObject({ status: 422, code: 'NOT_FOUND' });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(textOf(result)).toBe(answer.error.message);
    expect(snapshotBranches(local.store)).toStrictEqual(branchesBefore);
  });

  it('answers a branch that is shared with WRONG_STATUS in plain words, and records nothing', async () => {
    const shared = idOf(local.seed.branchIds, 'nurse');
    expect(branchOf(shared).status).toBe('shared');
    const answer = await serverAnswer({
      client: 'claude-code',
      branchId: shared,
      commands: FIXTURE.commands,
    });
    if (answer.ok) {
      throw new Error('The server recorded over a shared branch.');
    }

    const result = await recordCall({ branchId: shared, commands: FIXTURE.commands });

    expect(answer.error).toMatchObject({ status: 409, code: 'WRONG_STATUS' });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(answer.error.message);
    expect(textOf(result)).toMatch(/\S/);
    expect(snapshotBranches(local.store)).toStrictEqual(branchesBefore);
  });
});

describe('record_branch for an account told in the chat', () => {
  it("records a new draft branch by the local user, on the journey's official version", async () => {
    const result = await recordCall({
      ...forTold(),
      account: { text: ACCOUNT_TEXT, stageId: stageOfFrailty('Return home') },
    });

    const structured = structuredOf(result);
    const newBranchId = String(structured.branchId);
    expect(isId(newBranchId)).toBe(true);
    expect(newBranchId).not.toBe(pendingId());
    expect(structured).toMatchObject({
      journeyId: frailtyId(),
      journeyName: FRAILTY_NAME,
      status: 'draft',
      reviewUrl: `${local.url}${REVIEW_PATH}${newBranchId}`,
    });
    expect(structured.lines).toStrictEqual(
      fixtureLines().map((text, index) => ({ line: index + 1, text })),
    );

    // A new branch is the local user's, on version 1, with the account as told and no name shown.
    expect(branchOf(newBranchId)).toStrictEqual({
      id: newBranchId,
      journeyId: frailtyId(),
      baseVersionId: idOf(local.seed.versionIds, 'frailty'),
      author: LOCAL_USER,
      authorRole: 'Ward nurse',
      showName: false,
      account: { text: ACCOUNT_TEXT, stageId: stageOfFrailty('Return home') },
      commands: branchOf(newBranchId).commands,
      status: 'draft',
      createdAt: SEED_NOW,
    });
    expect(branchOf(newBranchId).commands).toHaveLength(5);
    // The seed's own branches, the pending account included, stay as they were.
    const after = snapshotBranches(local.store);
    expect(after.rev).toBe(branchesBefore.rev + 1);
    expect(after.branches).toHaveLength(5);
    expect(after.branches.filter((branch) => branch.id !== newBranchId)).toStrictEqual(
      branchesBefore.branches,
    );
  });

  it('records an account that names no stage, with only the role and the words', async () => {
    const result = await recordCall(forTold());

    const stored = branchOf(String(structuredOf(result).branchId));
    expect(stored.account).toStrictEqual({ text: ACCOUNT_TEXT });
    expect(stored.authorRole).toBe('Ward nurse');
  });

  it.each([
    ['claude-code', 'claude-code'],
    ['claude-ai', 'claude-desktop'],
  ])(
    'records a client called %s as %s in the freshness of what Claude adds',
    async (clientName, client) => {
      const named = await connectClient(
        createMcpServer({ api: createLocalApi(local.url), now: () => SEED_NOW }),
        clientName,
      );
      try {
        const result = await recordCall(forTold(), named);

        const added = branchOf(String(structuredOf(result).branchId)).commands[0];
        if (added?.type !== 'addElement') {
          throw new Error('Expected an addElement first.');
        }
        expect(added.element.freshness.verifiedBy).toStrictEqual({ kind: 'assistant', client });
        // Who the branch belongs to does not depend on who structured it.
        expect(branchOf(String(structuredOf(result).branchId)).author).toStrictEqual(LOCAL_USER);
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
      const result = await recordCall(forTold(), modern);

      const added = branchOf(String(structuredOf(result).branchId)).commands[0];
      if (added?.type !== 'addElement') {
        throw new Error('Expected an addElement first.');
      }
      expect(added.element.freshness.verifiedBy).toStrictEqual({
        kind: 'assistant',
        client: 'claude-desktop',
      });
    } finally {
      await modern.close();
    }
  });

  it("answers an unknown journey with the server's plain error, and records nothing", async () => {
    const body = { ...forTold(), journeyId: UNKNOWN_ID };
    const answer = await serverAnswer({
      client: 'claude-code',
      journeyId: UNKNOWN_ID,
      authorRole: FIXTURE.authorRole,
      account: { text: ACCOUNT_TEXT },
      commands: FIXTURE.commands,
    });
    if (answer.ok) {
      throw new Error('The server recorded a branch for an unknown journey.');
    }

    const result = await recordCall(body);

    expect(answer.error).toMatchObject({ status: 422, code: 'NOT_FOUND' });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(answer.error.message);
    expect(snapshotBranches(local.store)).toStrictEqual(branchesBefore);
  });

  it('answers a stage that is not in the official version in plain words, and records nothing', async () => {
    const result = await recordCall({
      ...forTold(),
      account: { text: ACCOUNT_TEXT, stageId: UNKNOWN_ID },
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/\S/);
    expect(textOf(result)).toContain(UNKNOWN_ID);
    expect(snapshotBranches(local.store)).toStrictEqual(branchesBefore);
  });

  it('answers a journey with no official version with NO_VERSION in plain words, and records nothing', async () => {
    // A journey a person just created has a draft and no version.
    const unversioned = await createJourneyThroughApi(local, 'Draft only');
    before = snapshotStore(local.store);
    branchesBefore = snapshotBranches(local.store);
    const body = {
      journeyId: unversioned,
      authorRole: 'Ward nurse',
      account: { text: ACCOUNT_TEXT },
      commands: [{ type: 'addStage', stage: { name: 'Arrive' } }],
    };
    const answer = await serverAnswer({ client: 'claude-code', ...body });
    if (answer.ok) {
      throw new Error('The server recorded a branch on a journey with no version.');
    }

    const result = await recordCall(body);

    expect(answer.error).toMatchObject({ status: 409, code: 'NO_VERSION' });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      '"Draft only" has no official version yet. Release version 1 first.',
    );
    expect(snapshotBranches(local.store)).toStrictEqual(branchesBefore);
  });
});

describe('record_branch with commands the server refuses', () => {
  /** Four commands with two problems: a stage placeholder nothing defines, and a link to a stage. */
  function brokenCommands(): unknown[] {
    const first = FIXTURE.commands[0];
    const laneId = first?.type === 'addElement' ? first.element.laneId : '';
    return [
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
    ];
  }

  it('answers INVALID_BRANCH with every issue, naming the placeholders as written, and records nothing', async () => {
    const answer = await serverAnswer({
      client: 'claude-code',
      branchId: pendingId(),
      commands: brokenCommands(),
    });
    if (answer.ok) {
      throw new Error('The server recorded commands that cannot work.');
    }
    expect(answer.error).toMatchObject({ status: 422, code: 'INVALID_BRANCH' });
    expect(answer.error.issues).toHaveLength(2);

    const result = await recordCall({ branchId: pendingId(), commands: brokenCommands() });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(textOf(result).split('\n')).toStrictEqual([
      'The branch has 2 problems, so nothing was recorded. Fix them and send it again.',
      'Command 2 (addElement "Call the family"), element.stageId: "$return" isn\'t defined by an ' +
        'earlier command. Define it first, for example in addStage as stage.id "$return", or use ' +
        'the id of an existing stage from get_blueprint_context.',
      'Command 4 (linkElements), link.to: "$assess" is a stage, but link.to needs an element.',
    ]);
    // The server's issues, word for word.
    expect(textOf(result).split('\n')).toStrictEqual([
      answer.error.message,
      ...(answer.error.issues ?? []).map((issue) => issue.message),
    ]);
    // Nothing was recorded: the account is still waiting, with no commands.
    expect(snapshotBranches(local.store)).toStrictEqual(branchesBefore);
    expect(branchOf(pendingId()).status).toBe('pending');
  });

  it('answers a single problem in the singular', async () => {
    const result = await recordCall({
      branchId: pendingId(),
      commands: [{ type: 'addStage', stage: { name: 'Arrive', colour: 'red' } }],
    });

    expect(result.isError).toBe(true);
    const lines = textOf(result).split('\n');
    expect(lines[0]).toBe(
      'The branch has 1 problem, so nothing was recorded. Fix it and send it again.',
    );
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/^Command 1 \(addStage "Arrive"\)/);
    expect(snapshotBranches(local.store)).toStrictEqual(branchesBefore);
  });

  it('answers a record command that does not belong in a branch, and records nothing', async () => {
    const result = await recordCall({
      branchId: pendingId(),
      commands: [{ type: 'addEvidence', evidence: {} }],
    });

    expect(result.isError).toBe(true);
    expect(textOf(result).split('\n')[0]).toBe(
      'The branch has 1 problem, so nothing was recorded. Fix it and send it again.',
    );
    // The server names what is being recorded: a branch, not a suggestion.
    expect(textOf(result).split('\n')[1]).toBe(
      "Command 1 (addEvidence): evidence can't go in a branch. A branch holds blueprint commands " +
        `only: ${BLUEPRINT_COMMAND_TYPES.join(', ')}.`,
    );
    expect(textOf(result)).not.toMatch(/suggestion/i);
    expect(snapshotBranches(local.store)).toStrictEqual(branchesBefore);
  });
});

describe('record_branch input', () => {
  const COMMAND = FIXTURE.commands[2];

  it.each<[string, () => Record<string, unknown>, string[]]>([
    ['neither form of identity', () => ({ commands: [COMMAND] }), [`input: ${ONE_BRANCH_MESSAGE}`]],
    [
      'both forms of identity',
      () => ({ branchId: pendingId(), journeyId: frailtyId(), commands: [COMMAND] }),
      [`input: ${ONE_BRANCH_MESSAGE}`],
    ],
    [
      'a branchId with an account',
      () => ({ branchId: pendingId(), account: { text: 'Words.' }, commands: [COMMAND] }),
      [`input: ${ONE_BRANCH_MESSAGE}`],
    ],
    [
      'a journeyId alone',
      () => ({ journeyId: frailtyId(), commands: [COMMAND] }),
      [`authorRole: ${MISSING_TOLD_FIELD_MESSAGE}`, `account: ${MISSING_TOLD_FIELD_MESSAGE}`],
    ],
    [
      'a journeyId and a role with no account',
      () => ({ journeyId: frailtyId(), authorRole: 'Ward nurse', commands: [COMMAND] }),
      [`account: ${MISSING_TOLD_FIELD_MESSAGE}`],
    ],
    [
      'an account with no journey or role',
      () => ({ account: { text: 'Words.' }, commands: [COMMAND] }),
      [`journeyId: ${MISSING_TOLD_FIELD_MESSAGE}`, `authorRole: ${MISSING_TOLD_FIELD_MESSAGE}`],
    ],
    [
      'no commands, and no identity',
      () => ({ commands: [] }),
      ['commands: must hold at least one command', `input: ${ONE_BRANCH_MESSAGE}`],
    ],
    [
      'no commands for a branch that exists',
      () => ({ branchId: pendingId(), commands: [] }),
      ['commands: must hold at least one command'],
    ],
    [
      'more commands than a branch may hold',
      () => ({ branchId: pendingId(), commands: Array.from({ length: 501 }, () => COMMAND) }),
      [
        `commands: can hold at most ${MAX_SUGGESTION_COMMANDS} commands; record only the ` +
          `differences that matter most, in ${MAX_SUGGESTION_COMMANDS} commands or fewer`,
      ],
    ],
    [
      'a role that is blank',
      () => ({
        journeyId: frailtyId(),
        authorRole: '   ',
        account: { text: 'Words.' },
        commands: [COMMAND],
      }),
      ['authorRole: must not be blank'],
    ],
    [
      'an account that is blank',
      () => ({
        journeyId: frailtyId(),
        authorRole: 'Ward nurse',
        account: { text: '  ' },
        commands: [COMMAND],
      }),
      ['account.text: must not be blank'],
    ],
    [
      'an account that is too long',
      () => ({
        journeyId: frailtyId(),
        authorRole: 'Ward nurse',
        account: { text: 'a'.repeat(20_001) },
        commands: [COMMAND],
      }),
      ['account.text: can be at most 20,000 characters; send only the part the branch comes from'],
    ],
    [
      'ids that are not ids',
      () => ({ branchId: 'pending', commands: [COMMAND] }),
      ['branchId: must be a 26-character ULID'],
    ],
    [
      'a stage id that is not an id',
      () => ({
        journeyId: frailtyId(),
        authorRole: 'Ward nurse',
        account: { text: 'Words.', stageId: 'return home' },
        commands: [COMMAND],
      }),
      ['account.stageId: must be a 26-character ULID'],
    ],
    [
      'a key the tool does not take',
      () => ({ branchId: pendingId(), commands: [COMMAND], sourceText: 'Words.' }),
      ['input: Unrecognized key: "sourceText"'],
    ],
    [
      'commands that are not a list',
      () => ({ branchId: pendingId(), commands: 'addStage' }),
      ['commands: Invalid input: expected array, received string'],
    ],
  ])(
    'answers %s with every problem in plain words, and records nothing',
    async (_what, args, issues) => {
      const result = await recordCall(args());

      expect(result.isError).toBe(true);
      expect(result.structuredContent).toBeUndefined();
      expect(textOf(result).split('\n')).toStrictEqual([INPUT_ERROR, ...issues]);
      expect(snapshotBranches(local.store)).toStrictEqual(branchesBefore);
    },
  );

  it('checks only the envelope: a command that is not a command goes to the server as written', async () => {
    const result = await recordCall({ branchId: pendingId(), commands: ['addStage', 42, null] });

    expect(result.isError).toBe(true);
    const lines = textOf(result).split('\n');
    expect(lines[0]).toBe(
      'The branch has 3 problems, so nothing was recorded. Fix them and send it again.',
    );
    expect(lines.slice(1).map((line) => /^Command \d/.exec(line)?.[0])).toStrictEqual([
      'Command 1',
      'Command 2',
      'Command 3',
    ]);
  });
});

describe('record_branch and the MCP rule: Claude records, the author saves and shares', () => {
  const ROUTES = ['save', 'share', 'discard', 'undo', 'commands'] as const;

  it.each(ROUTES)(
    'refuses a client with no Origin on /api/branches/:id/%s, and changes nothing',
    async (route) => {
      const recorded = structuredOf(await recordCall(forPending()));
      const id = String(recorded.branchId);
      const afterRecording = snapshotBranches(local.store);
      expect(branchOf(id).status).toBe('draft');

      const answer = await postWithoutOrigin(
        local,
        `/api/branches/${id}/${route}`,
        route === 'commands' ? { commands: [] } : {},
      );

      expect(answer.status).toBe(403);
      expect(answer.body).toStrictEqual({
        error: {
          code: 'FORBIDDEN',
          message: `Branches are saved, changed and shared in the app. Open ${local.url}/my-step.`,
        },
      });
      expect(snapshotBranches(local.store)).toStrictEqual(afterRecording);
      expect(branchOf(id).status).toBe('draft');
    },
  );

  it('refuses saving an account with no Origin: only the app saves one', async () => {
    const answer = await postWithoutOrigin(local, '/api/branches', {
      journeyId: frailtyId(),
      authorRole: 'Ward nurse',
      text: 'Words.',
    });

    expect(answer.status).toBe(403);
    expect(snapshotBranches(local.store)).toStrictEqual(branchesBefore);
  });

  it('lets the app do what Claude cannot: with the Origin, the same save works', async () => {
    const id = String(structuredOf(await recordCall(forPending())).branchId);

    const saved = await postAsApp(local, `/api/branches/${id}/save`, {});

    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(branchOf(id).status).toBe('private');
  });

  it('has no tool that saves, shares or discards a branch, and the API client has no such request', async () => {
    const { tools } = await connected.client.listTools();
    const names = tools.map((tool) => tool.name);
    for (const name of names) {
      expect(name).not.toMatch(/save|share|discard|publish|accept|release/);
    }
    // The seven requests of M3, and the eight M4 adds (DECISION-CONTRACT 5.1): none of them saves,
    // shares or discards a branch.
    expect(Object.keys(createLocalApi(local.url)).toSorted()).toStrictEqual([
      'addEvidence',
      'baseUrl',
      'board',
      'fileProposal',
      'fileSuggestion',
      'flow',
      'gaps',
      'getDecision',
      'getProposal',
      'health',
      'labelGaps',
      'listBranches',
      'listSuggestions',
      'picture',
      'recordBranch',
      'render',
      'setNarrative',
      'state',
    ]);
  });
});

describe('record_branch with a stand-in server', () => {
  const JOURNEY = '01JABCDEFGHJKMNPQRSTVWXYZ0';
  const BRANCH = '01JABCDEFGHJKMNPQRSTVWXYZ1';
  const COMMANDS = [{ type: 'addStage', stage: { id: '$assess', name: 'Assess' } }];

  /** A recorded branch for `JOURNEY`, as the server would answer it. */
  function recordedOn(sent: RecordBranchRequest[]): LocalApi['recordBranch'] {
    return (body) => {
      sent.push(body);
      const branch: Branch = {
        id: BRANCH,
        journeyId: JOURNEY,
        baseVersionId: UNKNOWN_ID,
        author: LOCAL_USER,
        authorRole: 'Ward nurse',
        showName: false,
        account: { text: 'Words.' },
        commands: [],
        status: 'draft',
        createdAt: SEED_NOW,
      };
      const answer: RecordBranchResponse = {
        branch,
        ids: { $assess: UNKNOWN_ID },
        lines: ["Add the stage 'Assess'"],
        reviewUrl: `http://127.0.0.1:4280/my-step?branch=${BRANCH}`,
      };
      return Promise.resolve({ ok: true, value: answer });
    };
  }

  async function callWith(api: LocalApi, args: Record<string, unknown>): Promise<CallToolResult> {
    const other = await connectClient(createMcpServer({ api, now: () => SEED_NOW }));
    try {
      return await other.client.callTool({ name: 'record_branch', arguments: args });
    } finally {
      await other.close();
    }
  }

  it('sends the client and the commands as written, in the form it was given, and nothing else', async () => {
    const sent: RecordBranchRequest[] = [];
    const api = fakeApi({ recordBranch: recordedOn(sent) });

    await callWith(api, { branchId: BRANCH, commands: COMMANDS });
    await callWith(api, {
      journeyId: JOURNEY,
      authorRole: 'Ward nurse',
      account: { text: 'Words.', stageId: UNKNOWN_ID },
      commands: COMMANDS,
    });
    await callWith(api, {
      journeyId: JOURNEY,
      authorRole: 'Ward nurse',
      account: { text: 'Words.' },
      commands: COMMANDS,
    });

    expect(sent).toStrictEqual([
      { client: 'claude-code', branchId: BRANCH, commands: COMMANDS },
      {
        client: 'claude-code',
        journeyId: JOURNEY,
        authorRole: 'Ward nurse',
        account: { text: 'Words.', stageId: UNKNOWN_ID },
        commands: COMMANDS,
      },
      {
        client: 'claude-code',
        journeyId: JOURNEY,
        authorRole: 'Ward nurse',
        account: { text: 'Words.' },
        commands: COMMANDS,
      },
    ]);
  });

  it("still answers, naming 'the journey', when the journey's name can't be read after recording", async () => {
    const api = fakeApi({ recordBranch: recordedOn([]) });

    const result = await callWith(api, { branchId: BRANCH, commands: COMMANDS });

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toStrictEqual({
      branchId: BRANCH,
      journeyId: JOURNEY,
      journeyName: 'the journey',
      status: 'draft',
      lines: [{ line: 1, text: "Add the stage 'Assess'" }],
      ids: { $assess: UNKNOWN_ID },
      reviewUrl: `http://127.0.0.1:4280/my-step?branch=${BRANCH}`,
    });
    expect(sentenceOf(result)).toBe(
      'Recorded a draft branch with 1 change for the journey. The author reviews it in My ' +
        `step before saving or sharing: http://127.0.0.1:4280/my-step?branch=${BRANCH}`,
    );
  });

  it("passes any other server error through as it is, with the server's issues", async () => {
    const issues = [
      { index: 0, path: 'stage', code: 'INVALID_DRAFT' as const, message: 'Command 1 is wrong.' },
    ];
    const api = fakeApi({
      recordBranch: () =>
        Promise.resolve({
          ok: false,
          error: {
            status: 422,
            code: 'INVALID_BRANCH',
            message: 'The branch has a problem.',
            issues,
          },
        }),
    });

    const result = await callWith(api, { branchId: BRANCH, commands: COMMANDS });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('The branch has a problem.\nCommand 1 is wrong.');
  });

  it('says how to start journeymapper when the local server has stopped', async () => {
    const stopped = await startSeededServer();
    const { url } = stopped;
    await stopped.close();

    const result = await callWith(createLocalApi(url), { branchId: BRANCH, commands: COMMANDS });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      `Can't reach journeymapper at ${url}. Start it in the journeymapper folder with pnpm dev or pnpm start, then try again.`,
    );
  });
});

describe('tools/list', () => {
  it('shows record_branch with its title, annotations and a described, strict input', async () => {
    const { tools } = await connected.client.listTools();
    const tool = tools.find((candidate) => candidate.name === 'record_branch');

    expect(tool?.title).toBe('Record a branch');
    expect(tool?.annotations).toStrictEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });
    expect(tool?.description).toContain('journeymapper://guide/modelling');
    expect(tool?.description).toContain('official version');
    expect(tool?.description).toContain('version "official"');
    expect(tool?.description).toContain("can't save or share it");
    expect(tool?.description).toContain('Put the whole branch in one call');
    expect(tool?.inputSchema).toMatchObject({
      type: 'object',
      required: ['commands'],
      additionalProperties: false,
      properties: {
        branchId: { type: 'string', description: expect.any(String) as unknown },
        journeyId: { type: 'string', description: expect.any(String) as unknown },
        authorRole: { type: 'string', description: expect.any(String) as unknown },
        account: {
          type: 'object',
          additionalProperties: false,
          required: ['text'],
          description: expect.any(String) as unknown,
        },
        commands: {
          type: 'array',
          minItems: 1,
          maxItems: 500,
          description: expect.stringContaining('OFFICIAL version') as unknown,
        },
      },
    });
  });

  it('advertises the full draft schema for every command, though the tool checks only the envelope', async () => {
    const { tools } = await connected.client.listTools();
    const tool = tools.find((candidate) => candidate.name === 'record_branch');
    const commands = tool?.inputSchema.properties?.commands as
      { items?: { oneOf?: unknown[]; anyOf?: unknown[] } } | undefined;
    const members = (commands?.items?.oneOf ?? commands?.items?.anyOf ?? []) as {
      properties?: { type?: { const?: string } };
    }[];

    expect(members).toHaveLength(39);
    expect(members.map((member) => member.properties?.type?.const)).toStrictEqual(
      BLUEPRINT_COMMAND_TYPES,
    );
    expect(members.map((member) => member.properties?.type?.const)).toContain('addElement');
    expect(tool?.inputSchema.properties).not.toHaveProperty('sourceText');
    const size = Buffer.byteLength(JSON.stringify(tool?.inputSchema), 'utf8');
    console.info(`record_branch advertises a ${size}-byte input schema.`);
    expect(size).toBeLessThan(60_000);
  });
});

describe('recordSentence', () => {
  const URL_ = 'http://127.0.0.1:4280/my-step?branch=B';

  it.each([
    [8, 'Frailty pathway', "Recorded a draft branch with 8 changes for 'Frailty pathway'."],
    [1, 'Frailty pathway', "Recorded a draft branch with 1 change for 'Frailty pathway'."],
    [2, undefined, 'Recorded a draft branch with 2 changes for the journey.'],
  ])('says %i changes for %s in plain words', (count, name, start) => {
    expect(recordSentence(count, name, URL_)).toBe(
      `${start} The author reviews it in My step before saving or sharing: ${URL_}`,
    );
  });
});

/** The id of the frailty journey's official stage called `name`. */
function stageOfFrailty(name: string): Id {
  const snapshot = (): Record<string, { id: Id; name: string }> =>
    local.store.state().versions[idOf(local.seed.versionIds, 'frailty')]?.snapshot.stages ?? {};
  const stage = Object.values(snapshot()).find((found) => found.name === name);
  if (stage === undefined) {
    throw new Error(`Version 1 of the frailty journey has no stage "${name}".`);
  }
  return stage.id;
}
