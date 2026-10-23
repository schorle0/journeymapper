import { describeCommands } from '@journeymapper/model';
import type { Decision, Id, Proposal } from '@journeymapper/model';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLocalApi, networkMessage } from '../api.js';
import type {
  ApiError,
  DecisionResponse,
  FlowResponse,
  LocalApi,
  ProposalResponse,
  StateResponse,
} from '../api.js';
import { createMcpServer } from '../server.js';
import {
  connectClient,
  fakeApi,
  postAsApp,
  readCommandsFixture,
  releaseFrailtyWithSources,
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
import { decisionSentence, unknownDecisionMessage } from './get-decision.js';
import type { GetDecisionResult } from './get-decision.js';

// `get_decision` (DECISION-CONTRACT 5.2) against a real seeded local server, through a real MCP
// client: an open proposal found by its id (the seed's, and the fixture proposal from the three
// branches) with its lines, its review (the next version, conflicts, checks, the draft's
// unreleased changes, the suggested loop and what blocks a merge) and nothing decided yet; a
// decided proposal found by its own id and by its decision's id, with the version a merge released;
// a declined one; an investigated one that is still open; the id that is neither; plain errors, the
// server unreachable, and that every call leaves the blueprint, the branches and the decision flow
// alone (the MCP rule, part 4).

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
    // Reading a proposal leaves the log, the state, the branches and the flow exactly as they were.
    expect(before.lastSeq).toBeGreaterThan(0);
    expect(snapshotStore(local.store)).toStrictEqual(before);
    expect(snapshotBranches(local.store)).toStrictEqual(branchesBefore);
    expect(snapshotFlow(local.store)).toStrictEqual(flowBefore);
  } finally {
    await connected.close();
    await local.close();
  }
});

const UNKNOWN_ID = `01J${'Z'.repeat(23)}`;
const INPUT_ERROR =
  "The input for get_decision isn't valid, so nothing was done. Fix it and call get_decision again.";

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

async function getCall(id: Id): Promise<CallToolResult> {
  return await connected.client.callTool({ name: 'get_decision', arguments: { id } });
}

/** What a call gave. */
function gotOf(result: CallToolResult): GetDecisionResult {
  expect(result.isError, textOf(result)).toBeFalsy();
  return result.structuredContent as GetDecisionResult;
}

function proposalOf(id: Id): Proposal {
  const proposal = local.store.getProposal(id);
  if (proposal === undefined) {
    throw new Error(`The store has no proposal ${id}.`);
  }
  return proposal;
}

/** The ids of the branches behind the seed's pharmacy gap, in the order `list_gaps` gives them. */
async function pharmacyGapBranchIds(): Promise<Id[]> {
  const answer = await connected.client.callTool({
    name: 'list_gaps',
    arguments: { journeyId: frailtyId() },
  });
  const { gaps } = answer.structuredContent as {
    gaps: { title: string; gap: { branchIds: Id[] } }[];
  };
  const gap = gaps.find((view) => view.title === 'Call the pharmacy about medicines');
  if (gap === undefined) {
    throw new Error('The seed has no pharmacy gap.');
  }
  return gap.gap.branchIds;
}

/** Files the fixture from the three branches through the tool, then moves the checks on. */
async function fileFromTheThree(): Promise<Id> {
  const fixture = readCommandsFixture('proposal-pharmacy-commands.json');
  const result = await connected.client.callTool({
    name: 'propose_change',
    arguments: {
      journeyId: frailtyId(),
      title: 'Call the pharmacy when the medicines at home do not match the list',
      rationale: 'Three branches say so.',
      source: { kind: 'branches', branchIds: await pharmacyGapBranchIds() },
      commands: fixture.commands,
    },
  });
  expect(result.isError, textOf(result)).toBeFalsy();
  branchesBefore = snapshotBranches(local.store);
  flowBefore = snapshotFlow(local.store);
  return (result.structuredContent as { proposalId: Id }).proposalId;
}

/** What the app does to the draft: runs `commands` on the frailty journey as a person would. */
async function editDraft(commands: unknown[]): Promise<void> {
  const answer = await postAsApp(local, '/api/commands', { journeyId: frailtyId(), commands });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  before = snapshotStore(local.store);
}

/** What the app does to a proposal: decides it as the local user. */
async function decide(id: Id, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const answer = await postAsApp(local, `/api/proposals/${id}/decide`, body);
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  before = snapshotStore(local.store);
  branchesBefore = snapshotBranches(local.store);
  flowBefore = snapshotFlow(local.store);
  return answer.body as Record<string, unknown>;
}

describe('get_decision for an open proposal', () => {
  it("gives the seed's proposal of Claude's with its lines, and a review that says a merge would release version 2", async () => {
    const id = local.seed.flow.proposalIds.open;
    const stored = proposalOf(id);

    const result = await getCall(id);

    const got = gotOf(result);
    const { impact, ...withoutImpact } = stored;
    expect(impact.conflicts).toStrictEqual([]);
    expect(got.proposal).toStrictEqual({
      ...withoutImpact,
      lines: [
        {
          line: 1,
          text: "Change 'Draft the call summary': set the description to 'The assistant drafts a short summary of the call. The duty …'",
          conflict: null,
        },
      ],
    });
    expect(got.proposal).not.toHaveProperty('impact');
    expect(got.review).toStrictEqual({
      nextVersion: 2,
      conflicts: [],
      checksAfter: stored.impact.lintAfter.length,
      sourceChanges: [],
      unreleased: [],
      suggestedLoop: 'double',
      blocked: null,
    });
    expect(got.decisions).toStrictEqual([]);
    expect(got.versions).toStrictEqual([]);
    expect(got.investigations).toStrictEqual([]);
    expect(textOf(result)).toBe(
      "The proposal 'Have the duty nurse sign off every call summary' is open with 1 line; it " +
        `would release version 2.\n\n${JSON.stringify(result.structuredContent, null, 2)}`,
    );
  });

  it('gives the fixture proposal from the three branches filed through propose_change, getting it back as it was filed', async () => {
    const id = await fileFromTheThree();
    const stored = proposalOf(id);
    const official = local.store.getVersion(idOf(local.seed.versionIds, 'frailty'));
    if (official === undefined) {
      throw new Error('The seed has no version 1.');
    }

    const result = await getCall(id);

    const got = gotOf(result);
    expect(got.proposal).toMatchObject({
      id,
      journeyId: frailtyId(),
      baseVersionId: official.id,
      title: 'Call the pharmacy when the medicines at home do not match the list',
      source: { kind: 'branches', branchIds: await pharmacyGapBranchIds() },
      status: 'open',
      createdAt: SEED_NOW,
    });
    expect(got.proposal.commands).toStrictEqual(stored.commands);
    expect(got.proposal.lines).toStrictEqual([
      {
        line: 1,
        text: "Add 'Call the pharmacy about medicines' in Backstage, Return home",
        conflict: null,
      },
      {
        line: 2,
        text: "Link 'Call the pharmacy about medicines' to 'Start the home care visits'",
        conflict: null,
      },
    ]);
    // What the lines say is what the model says of the commands against the draft, which here is
    // version 1 because nothing has been changed.
    expect(got.proposal.lines.map((line) => line.text)).toStrictEqual(
      describeCommands(official.snapshot, stored.commands),
    );
    expect(got.review).toStrictEqual({
      nextVersion: 2,
      conflicts: [],
      checksAfter: 4,
      sourceChanges: [],
      unreleased: [],
      suggestedLoop: 'double',
      blocked: null,
    });
    expect(sentenceOf(result)).toBe(
      "The proposal 'Call the pharmacy when the medicines at home do not match the list' is open " +
        'with 2 lines; it would release version 2.',
    );
  });

  it("is the same by the seed's proposal id and gives one line in the singular", async () => {
    expect(sentenceOf(await getCall(local.seed.flow.proposalIds.open))).toMatch(
      /is open with 1 line;/,
    );
  });

  it('shows a line that no longer fits the draft with its conflict, and says it cannot be merged yet', async () => {
    const id = local.seed.flow.proposalIds.open;
    const stored = proposalOf(id);
    const [command] = stored.commands;
    if (command?.type !== 'updateElement') {
      throw new Error("The seed's proposal changes one step.");
    }
    // A person removes the step the proposal changes from the draft.
    await editDraft([{ type: 'removeElement', elementId: command.elementId }]);

    const result = await getCall(id);

    const got = gotOf(result);
    const message =
      'Couldn\'t change an element: the element "Draft the call summary" can\'t be found in the ' +
      'current draft. It may have been removed or replaced since this change was written. Check ' +
      'the draft, then make the change by hand if it still matters.';
    expect(got.proposal.lines).toStrictEqual([
      {
        line: 1,
        text: "Change an element: set the description to 'The assistant drafts a short summary of the call. The duty …'",
        conflict: message,
      },
    ]);
    expect(got.review?.conflicts).toStrictEqual([`Line 1: ${message}`]);
    expect(got.review?.blocked).toBe(
      'Resolve the conflict first: remove the line that conflicts, or change the draft so it applies.',
    );
    expect(sentenceOf(result)).toBe(
      "The proposal 'Have the duty nurse sign off every call summary' is open with 1 line; it can't be merged yet.",
    );
  });

  it("lists the draft's unreleased changes that a merge would release too", async () => {
    const routine = Object.values(
      local.store.state().journeys[frailtyId()]?.draft.elements ?? {},
    ).find((element) => element.title === 'Keep up daily routines');
    if (routine === undefined) {
      throw new Error('The seed has no such step.');
    }
    await editDraft([
      {
        type: 'updateElement',
        elementId: routine.id,
        patch: { title: 'Keep up the daily routines' },
      },
    ]);

    const got = gotOf(await getCall(local.seed.flow.proposalIds.open));

    expect(got.review?.unreleased).toStrictEqual([
      "Change 'Keep up daily routines': rename it 'Keep up the daily routines'",
    ]);
    expect(got.review?.blocked).toBeNull();
    expect(got.review?.suggestedLoop).toBe('double');
  });

  it('answers the same by a proposal that is open and was investigated: still open, with the decision and its investigation', async () => {
    const id = local.seed.flow.proposalIds.open;
    const decided = await decide(id, {
      outcome: 'investigate',
      rationale: 'We need to know more.',
      loop: 'single',
      investigation: { hypothesis: 'Nurses may already sign off.', ownerRole: 'Duty nurse' },
    });
    const decision = decided.decision as Decision;
    const investigation = decided.investigation as { id: Id };

    const byProposal = gotOf(await getCall(id));
    const byDecision = gotOf(await getCall(decision.id));

    expect(byDecision).toStrictEqual(byProposal);
    expect(byProposal.proposal.status).toBe('open');
    expect(byProposal.review).not.toBeNull();
    expect(byProposal.decisions).toStrictEqual([decision]);
    expect(byProposal.versions).toStrictEqual([]);
    expect(byProposal.investigations.map((found) => found.id)).toStrictEqual([investigation.id]);
    expect(byProposal.investigations[0]).toMatchObject({
      hypothesis: 'Nurses may already sign off.',
      ownerRole: 'Duty nurse',
      status: 'open',
    });
  });
});

describe('get_decision for a decided proposal', () => {
  it("gives the seed's merged proposal by its id, with the decision, the version it released and no review", async () => {
    const id = local.seed.flow.proposalIds.release;

    const result = await getCall(id);

    const got = gotOf(result);
    const decision = local.store.getDecision(local.seed.flow.decisionId);
    expect(got.proposal).toMatchObject({
      id,
      journeyId: idOf(local.seed.journeyIds, 'medicines'),
      title: 'Release the reviewed checklist',
      source: { kind: 'person' },
      commands: [],
      status: 'decided',
      lines: [],
    });
    expect(got.proposal).not.toHaveProperty('impact');
    expect(got.review).toBeNull();
    expect(got.decisions).toStrictEqual([decision]);
    expect(got.decisions[0]).toMatchObject({ outcome: 'merge', loop: 'double' });
    expect(got.versions).toStrictEqual([
      { id: local.seed.flow.versionId, number: 2, releasedAt: SEED_NOW },
    ]);
    expect(got.investigations).toStrictEqual([]);
    expect(sentenceOf(result)).toBe(
      "The proposal 'Release the reviewed checklist' was merged into version 2.",
    );
  });

  it('gives the same by the id of the decision made on it', async () => {
    const byProposal = gotOf(await getCall(local.seed.flow.proposalIds.release));

    const byDecision = gotOf(await getCall(local.seed.flow.decisionId));

    expect(byDecision).toStrictEqual(byProposal);
    expect(byDecision.proposal.id).toBe(local.seed.flow.proposalIds.release);
  });

  it('gives a declined proposal with its lines as they read against the version it was written for', async () => {
    const id = local.seed.flow.proposalIds.open;
    const decided = await decide(id, {
      outcome: 'decline',
      rationale: 'Not now.',
      loop: 'single',
    });
    const decision = decided.decision as Decision;
    const base = local.store.getVersion(proposalOf(id).baseVersionId);
    if (base === undefined) {
      throw new Error('The proposal has no base version.');
    }

    const result = await getCall(id);

    const got = gotOf(result);
    expect(got.proposal.status).toBe('decided');
    expect(got.review).toBeNull();
    expect(got.proposal.lines.map((line) => line.text)).toStrictEqual(
      describeCommands(base.snapshot, proposalOf(id).commands),
    );
    expect(got.proposal.lines.every((line) => line.conflict === null)).toBe(true);
    expect(got.decisions).toStrictEqual([decision]);
    expect(got.versions).toStrictEqual([]);
    expect(got.investigations).toStrictEqual([]);
    expect(sentenceOf(result)).toBe(
      "The proposal 'Have the duty nurse sign off every call summary' was declined.",
    );
  });

  it('gives only the decisions made on this proposal, not those made on another proposal of the same journey', async () => {
    const declinedId = local.seed.flow.proposalIds.open;
    const declined = await decide(declinedId, {
      outcome: 'decline',
      rationale: 'Not now.',
      loop: 'single',
    });
    const otherId = await fileFromTheThree();

    const other = gotOf(await getCall(otherId));
    const first = gotOf(await getCall(declinedId));

    // Both proposals are on the frailty journey, whose flow holds the one decision.
    expect(local.store.listDecisions({ journeyId: frailtyId() })).toHaveLength(1);
    expect(other.decisions).toStrictEqual([]);
    expect(other.versions).toStrictEqual([]);
    expect(first.decisions).toStrictEqual([declined.decision]);
  });

  it('names things in a decided proposal as its base version does, though the draft has moved on since', async () => {
    const id = local.seed.flow.proposalIds.open;
    const [command] = proposalOf(id).commands;
    if (command?.type !== 'updateElement') {
      throw new Error("The seed's proposal changes one step.");
    }
    await decide(id, { outcome: 'decline', rationale: 'Not now.', loop: 'single' });
    const before = gotOf(await getCall(id)).proposal.lines;
    // A person renames the step in the draft; version 1, which the proposal was written against,
    // still calls it what it did.
    await editDraft([
      { type: 'updateElement', elementId: command.elementId, patch: { title: 'Sum up the call' } },
    ]);

    const after = gotOf(await getCall(id)).proposal.lines;

    expect(after).toStrictEqual(before);
    expect(after[0]?.text).toMatch(/^Change 'Draft the call summary': /);
    expect(after[0]?.conflict).toBeNull();
  });

  it('gives a proposal a person merged in the app, with its new version, newest decision first', async () => {
    const id = await fileFromTheThree();
    // The draft already holds the version 1 steps, so merging the proposal releases version 2.
    const decided = await decide(id, {
      outcome: 'merge',
      rationale: 'The three agree.',
      loop: 'double',
      note: 'Version 2: the pharmacy call',
    });
    const version = decided.version as { id: Id; number: number; releasedAt: string };
    expect(version.number).toBe(2);

    const result = await getCall(id);

    const got = gotOf(result);
    expect(got.proposal.status).toBe('decided');
    expect(got.review).toBeNull();
    expect(got.versions).toStrictEqual([
      { id: version.id, number: 2, releasedAt: version.releasedAt },
    ]);
    expect(got.decisions.map((found) => found.outcome)).toStrictEqual(['merge']);
    expect(sentenceOf(result)).toBe(
      "The proposal 'Call the pharmacy when the medicines at home do not match the list' was merged " +
        'into version 2.',
    );
  });
});

describe('get_decision for an id that is neither', () => {
  it('answers an id that is not a proposal or a decision with a plain error', async () => {
    const result = await getCall(UNKNOWN_ID);

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(textOf(result)).toBe(unknownDecisionMessage(UNKNOWN_ID));
    expect(textOf(result)).toBe(
      `There is no proposal or decision with the id ${UNKNOWN_ID}. Call list_open_decisions to see the open proposals and their ids.`,
    );
  });

  it('answers the id of something else in the workspace in the same words', async () => {
    const result = await getCall(frailtyId());

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(unknownDecisionMessage(frailtyId()));
  });
});

describe('get_decision with a stand-in server', () => {
  /** A request that fails with `error`. */
  function failing(error: ApiError): () => Promise<{ ok: false; error: ApiError }> {
    return () => Promise.resolve({ ok: false, error });
  }

  function seededState(): LocalApi['state'] {
    const answer: StateResponse = { seq: 1, state: local.store.state() };
    return () => Promise.resolve({ ok: true, value: answer });
  }

  function seededFlow(asked: unknown[] = []): LocalApi['flow'] {
    const answer: FlowResponse = {
      rev: 1,
      proposals: local.store.listProposals(),
      decisions: local.store.listDecisions(),
      investigations: local.store.listInvestigations(),
      narratives: [],
      gapLabels: [],
    };
    return (query = {}) => {
      asked.push(query);
      return Promise.resolve({ ok: true, value: answer });
    };
  }

  async function callWith(api: LocalApi, id: Id): Promise<CallToolResult> {
    const other = await connectClient(createMcpServer({ api, now: () => SEED_NOW }));
    try {
      return await other.client.callTool({ name: 'get_decision', arguments: { id } });
    } finally {
      await other.close();
    }
  }

  const NOT_FOUND: ApiError = {
    status: 404,
    code: 'NOT_FOUND',
    message: 'There is nothing there.',
  };
  const BROKEN: ApiError = { status: 500, code: 'INTERNAL', message: 'The store failed.' };

  it("tries the proposal route first, and the decision route only when the proposal isn't found", async () => {
    const calls: string[] = [];
    const proposal = proposalOf(local.seed.flow.proposalIds.release);
    const decision = local.store.getDecision(local.seed.flow.decisionId) as Decision;
    const api = fakeApi({
      state: seededState(),
      flow: seededFlow(),
      getProposal: (id) => {
        calls.push(`proposal ${id}`);
        const answer: ProposalResponse = { proposal };
        return Promise.resolve(
          id === proposal.id ? { ok: true, value: answer } : { ok: false, error: NOT_FOUND },
        );
      },
      getDecision: (id) => {
        calls.push(`decision ${id}`);
        const answer: DecisionResponse = { decision, proposal };
        return Promise.resolve(
          id === decision.id ? { ok: true, value: answer } : { ok: false, error: NOT_FOUND },
        );
      },
    });

    await callWith(api, proposal.id);
    await callWith(api, decision.id);
    const neither = await callWith(api, UNKNOWN_ID);

    expect(calls).toStrictEqual([
      `proposal ${proposal.id}`,
      `proposal ${decision.id}`,
      `decision ${decision.id}`,
      `proposal ${UNKNOWN_ID}`,
      `decision ${UNKNOWN_ID}`,
    ]);
    expect(textOf(neither)).toBe(unknownDecisionMessage(UNKNOWN_ID));
  });

  it("asks the flow of the proposal's journey only", async () => {
    const asked: unknown[] = [];
    const proposal = proposalOf(local.seed.flow.proposalIds.release);
    const api = fakeApi({
      state: seededState(),
      flow: seededFlow(asked),
      getProposal: () => Promise.resolve({ ok: true, value: { proposal } }),
    });

    await callWith(api, proposal.id);

    expect(asked).toStrictEqual([{ journeyId: proposal.journeyId }]);
  });

  it('passes a failure that is not a missing id through as it is, from either route', async () => {
    const proposal = proposalOf(local.seed.flow.proposalIds.release);
    const first = await callWith(
      fakeApi({ state: seededState(), flow: seededFlow(), getProposal: failing(BROKEN) }),
      proposal.id,
    );
    const second = await callWith(
      fakeApi({
        state: seededState(),
        flow: seededFlow(),
        getProposal: failing(NOT_FOUND),
        getDecision: failing(BROKEN),
      }),
      proposal.id,
    );

    expect([first.isError, second.isError]).toStrictEqual([true, true]);
    expect([textOf(first), textOf(second)]).toStrictEqual([BROKEN.message, BROKEN.message]);
  });

  it.each([
    [
      'the server cannot be reached',
      { status: 0, code: 'NETWORK', message: networkMessage('http://127.0.0.1:4280') },
    ],
    [
      'the server is older and has no such route',
      { status: 404, code: 'NOT_FOUND', message: 'There is no API route at /api/flow.' },
    ],
  ])(
    'answers with the server error when the flow cannot be read because %s',
    async (_why, error) => {
      const proposal = proposalOf(local.seed.flow.proposalIds.release);
      const api = fakeApi({
        state: seededState(),
        flow: failing(error),
        getProposal: () => Promise.resolve({ ok: true, value: { proposal } }),
      });

      const result = await callWith(api, proposal.id);

      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(error.message);
    },
  );

  it('answers a state that cannot be read with the server error, not a partial answer', async () => {
    const proposal = proposalOf(local.seed.flow.proposalIds.release);
    const api = fakeApi({
      state: failing(BROKEN),
      flow: seededFlow(),
      getProposal: () => Promise.resolve({ ok: true, value: { proposal } }),
    });

    const result = await callWith(api, proposal.id);

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(BROKEN.message);
  });

  it('says plainly when the version a decided proposal was written against is gone', async () => {
    const proposal = proposalOf(local.seed.flow.proposalIds.release);
    const lost: Proposal = { ...proposal, baseVersionId: UNKNOWN_ID };
    const api = fakeApi({
      state: seededState(),
      flow: seededFlow(),
      getProposal: () => Promise.resolve({ ok: true, value: { proposal: lost } }),
    });

    const result = await callWith(api, proposal.id);

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('The version this proposal was written against is gone.');
  });

  it("answers an open proposal the model can't review with the model's plain message", async () => {
    const proposal = proposalOf(local.seed.flow.proposalIds.open);
    const lost: Proposal = { ...proposal, baseVersionId: UNKNOWN_ID };
    const api = fakeApi({
      state: seededState(),
      flow: seededFlow(),
      getProposal: () => Promise.resolve({ ok: true, value: { proposal: lost } }),
    });

    const result = await callWith(api, proposal.id);

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('The version this proposal was written against is gone.');
  });

  it('says how to start journeymapper when the local server has stopped', async () => {
    const stopped = await startSeededServer();
    const { url } = stopped;
    await stopped.close();

    const result = await callWith(createLocalApi(url), local.seed.flow.proposalIds.open);

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      `Can't reach journeymapper at ${url}. Start it in the journeymapper folder with pnpm dev or pnpm start, then try again.`,
    );
  });
});

describe('get_decision input', () => {
  it.each<[string, Record<string, unknown>, string[]]>([
    ['no id', {}, ['id: Invalid input: expected string, received undefined']],
    ['an id that is not an id', { id: 'release' }, ['id: must be a 26-character ULID']],
    [
      'a key the tool does not take',
      { id: UNKNOWN_ID, journeyId: UNKNOWN_ID },
      ['input: Unrecognized key: "journeyId"'],
    ],
  ])('answers %s with every problem in plain words', async (_what, args, issues) => {
    const result = await connected.client.callTool({ name: 'get_decision', arguments: args });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(textOf(result).split('\n')).toStrictEqual([INPUT_ERROR, ...issues]);
  });
});

describe('get_decision and sources', () => {
  /** Files a proposal against version 2, whose step has two sources, that changes all three ways. */
  async function fileSourceChanges(): Promise<{ id: Id; guidanceId: Id }> {
    const { stepId, policyId, guidanceId } = await releaseFrailtyWithSources(local);
    before = snapshotStore(local.store);
    branchesBefore = snapshotBranches(local.store);
    flowBefore = snapshotFlow(local.store);
    const result = await connected.client.callTool({
      name: 'propose_change',
      arguments: {
        journeyId: frailtyId(),
        title: 'Keep the sources up to date',
        rationale: 'The policy was renamed, the guidance is gone and the SOP is new.',
        commands: [
          {
            type: 'updateSource',
            sourceId: policyId,
            patch: { label: 'Local discharge policy v4' },
          },
          { type: 'removeSource', sourceId: guidanceId },
          {
            type: 'addSource',
            elementId: stepId,
            source: { id: '$sop', label: 'Medicines reconciliation procedure' },
          },
        ],
      },
    });
    expect(result.isError, textOf(result)).toBeFalsy();
    flowBefore = snapshotFlow(local.store);
    return { id: (result.structuredContent as { proposalId: Id }).proposalId, guidanceId };
  }

  it('says in review.sourceChanges what a merge would do to the sources of a step, as the model words it', async () => {
    const { id } = await fileSourceChanges();

    const got = gotOf(await getCall(id));

    expect(got.review?.sourceChanges).toStrictEqual([
      'Sources on "Draft the call summary": 1 added, 1 removed, 1 changed',
    ]);
    expect(got.review?.unreleased).toStrictEqual([]);
    expect(got.review?.blocked).toBeNull();
  });

  it("counts the proposal's own changes only: a source the draft has already removed is a conflict, and the draft's own change is listed as unreleased", async () => {
    const { id, guidanceId } = await fileSourceChanges();
    // After the proposal was filed, a person removes the guidance from the draft themselves.
    await editDraft([{ type: 'removeSource', sourceId: guidanceId }]);

    const got = gotOf(await getCall(id));

    expect(got.review?.conflicts).toHaveLength(1);
    expect(got.review?.conflicts[0]).toMatch(/^Line 2: /u);
    // The removal is the draft's own, so only the proposal's other two changes are counted.
    expect(got.review?.sourceChanges).toStrictEqual([
      'Sources on "Draft the call summary": 1 added, 1 changed',
    ]);
    expect(got.review?.unreleased).toStrictEqual([
      expect.stringContaining('Remove the source') as unknown,
    ]);
  });

  it('leaves it empty for a proposal that changes no source, and has none once it is decided', async () => {
    const open = gotOf(await getCall(local.seed.flow.proposalIds.open));
    expect(open.review?.sourceChanges).toStrictEqual([]);

    const decided = gotOf(await getCall(local.seed.flow.proposalIds.release));
    expect(decided.review).toBeNull();
  });
});

describe('tools/list', () => {
  it('shows get_decision with its title, a read-only annotation and a described input', async () => {
    const { tools } = await connected.client.listTools();
    const tool = tools.find((candidate) => candidate.name === 'get_decision');

    expect(tool?.title).toBe('Get a proposal or decision');
    expect(tool?.annotations).toStrictEqual({ readOnlyHint: true, openWorldHint: false });
    expect(tool?.description).toContain('review');
    expect(tool?.description).toContain('checksAfter');
    expect(tool?.description).toContain('sourceChanges');
    expect(tool?.description).toContain('You never decide');
    expect(tool?.description).toMatch(/only reads: nothing changes/);
    expect(tool?.inputSchema).toMatchObject({
      type: 'object',
      required: ['id'],
      additionalProperties: false,
      properties: { id: { type: 'string', description: expect.any(String) as unknown } },
    });
  });
});

describe('decisionSentence', () => {
  const proposal = { title: 'Call the pharmacy', commands: [1, 2, 3] } as unknown as Proposal;
  const review = (blocked: string | null): GetDecisionResult['review'] => ({
    nextVersion: 4,
    conflicts: [],
    checksAfter: 0,
    sourceChanges: [],
    unreleased: [],
    suggestedLoop: 'single',
    blocked,
  });
  const base = { proposal: {}, decisions: [], versions: [], investigations: [] };

  it.each<[string, GetDecisionResult['review'], Partial<GetDecisionResult>, string]>([
    [
      'an open proposal that can be merged',
      review(null),
      {},
      "The proposal 'Call the pharmacy' is open with 3 lines; it would release version 4.",
    ],
    [
      'an open proposal that is blocked',
      review('Resolve the conflict first.'),
      {},
      "The proposal 'Call the pharmacy' is open with 3 lines; it can't be merged yet.",
    ],
    [
      'a merged proposal',
      null,
      {
        decisions: [{ outcome: 'merge' }] as Decision[],
        versions: [{ id: 'V', number: 4, releasedAt: SEED_NOW }],
      },
      "The proposal 'Call the pharmacy' was merged into version 4.",
    ],
    [
      'a merged proposal whose version is unknown',
      null,
      { decisions: [{ outcome: 'merge' }] as Decision[] },
      "The proposal 'Call the pharmacy' was merged.",
    ],
    [
      'a declined proposal',
      null,
      { decisions: [{ outcome: 'decline' }] as Decision[] },
      "The proposal 'Call the pharmacy' was declined.",
    ],
  ])('says %s in plain words', (_what, reviewed, rest, sentence) => {
    const result = { ...base, review: reviewed, ...rest } as unknown as GetDecisionResult;
    expect(decisionSentence(proposal, result)).toBe(sentence);
  });
});
