import {
  applyAll,
  BLUEPRINT_COMMAND_TYPES,
  isId,
  lint,
  LOCAL_USER,
  MAX_PROPOSAL_COMMANDS,
  newId,
} from '@journeymapper/model';
import type { Branch, Command, Id, Proposal, WorkspaceState } from '@journeymapper/model';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLocalApi } from '../api.js';
import type { FileProposalRequest, FileProposalResponse, LocalApi } from '../api.js';
import { createMcpServer } from '../server.js';
import {
  connectClient,
  connectModernClient,
  createJourneyThroughApi,
  fakeApi,
  postAsApp,
  postWithoutOrigin,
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
import type { ListGapsResult } from './list-gaps.js';
import { impactIn, proposeSentence } from './propose-change.js';
import type { ProposeChangeResult } from './propose-change.js';

// `propose_change` (DECISION-CONTRACT 5.2) against a real seeded local server, through a real MCP
// client: filing the fixture from the three branches behind the seed's pharmacy gap, a proposal of
// Claude's own, the sentence and the result with its impact in names, the server's own problems
// with the commands word for word, branches in the wrong status and journeys with no official
// version, every input error, the client's name in the freshness of what Claude adds, and the MCP
// rule (5.1): the draft, the log and every version never change, only the proposals table and the
// named branches' status move, and the routes that edit or decide a proposal, open an
// investigation or remove the board summary refuse the MCP client because it sends no `Origin`.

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
    // Every call in every test leaves the log and the state, with every version and every draft,
    // exactly as they were: filing writes the proposals table and a branch's status only.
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
  "The input for propose_change isn't valid, so nothing was done. Fix it and call propose_change again.";
const DECISIONS_ONLY_IN_THE_APP = (): string =>
  `Decisions are made in the app. Open ${local.url}/ and use the Decisions panel.`;
const PHARMACY_TITLE = 'Call the pharmacy about medicines';

/** The fixture: draft commands for the seed's three-branch gap, against version 1. */
const FIXTURE = readCommandsFixture('proposal-pharmacy-commands.json') as {
  journeyId: Id;
  commands: Command[];
};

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

function proposalOf(id: Id): Proposal {
  const proposal = local.store.getProposal(id);
  if (proposal === undefined) {
    throw new Error(`The store has no proposal ${id}.`);
  }
  return proposal;
}

function branchOf(id: Id): Branch {
  const branch = local.store.getBranch(id);
  if (branch === undefined) {
    throw new Error(`The store has no branch ${id}.`);
  }
  return branch;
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

async function proposeCall(
  args: Record<string, unknown>,
  client: ConnectedClient = connected,
): Promise<CallToolResult> {
  return await client.client.callTool({ name: 'propose_change', arguments: args });
}

/** The structured result of a call that must have succeeded. */
function structuredOf(result: CallToolResult): ProposeChangeResult {
  expect(result.isError, textOf(result)).toBeFalsy();
  const structured: unknown = result.structuredContent;
  if (typeof structured !== 'object' || structured === null) {
    throw new Error('Expected a structured result.');
  }
  return structured as ProposeChangeResult;
}

/** The ids of the three branches behind the seed's pharmacy gap, as `list_gaps` gives them. */
async function pharmacyBranchIds(): Promise<Id[]> {
  const answer = await connected.client.callTool({
    name: 'list_gaps',
    arguments: { journeyId: frailtyId() },
  });
  const { gaps } = answer.structuredContent as ListGapsResult;
  const gap = gaps.find((view) => view.title === PHARMACY_TITLE);
  if (gap === undefined) {
    throw new Error('The seed has no pharmacy gap.');
  }
  return gap.gap.branchIds;
}

/** The pharmacy proposal as Claude files it from the three branches: the fixture's commands. */
async function pharmacyCall(): Promise<Record<string, unknown>> {
  return {
    journeyId: frailtyId(),
    title: 'Call the pharmacy when the medicines at home do not match the list',
    rationale:
      'The community nurse, the home care worker and the GP each say they ring the pharmacy ' +
      'before the home care visits start. This adds the step once.',
    source: { kind: 'branches', branchIds: await pharmacyBranchIds() },
    commands: FIXTURE.commands,
  };
}

/** Claude's own proposal: the fixture's commands with no source. */
function ownCall(): Record<string, unknown> {
  return {
    journeyId: frailtyId(),
    title: 'Call the pharmacy',
    rationale: 'One step the plan leaves out.',
    commands: FIXTURE.commands,
  };
}

/** Asks the server what filing `body` answers, without the MCP tool: for its error codes. */
async function serverAnswer(body: FileProposalRequest): ReturnType<LocalApi['fileProposal']> {
  return await createLocalApi(local.url).fileProposal(body);
}

/** What changed between two copies of the branches table: each branch's id and new status. */
function changedBranches(from: BranchesSnapshot, to: BranchesSnapshot): [Id, Branch['status']][] {
  return to.branches
    .filter(
      (branch) => !from.branches.some((old) => JSON.stringify(old) === JSON.stringify(branch)),
    )
    .map((branch) => [branch.id, branch.status]);
}

describe('propose_change from the three shared branches behind the pharmacy gap', () => {
  it('files the fixture as an open proposal against version 1, with its lines and its impact in names', async () => {
    const branchIds = await pharmacyBranchIds();
    expect(branchIds).toHaveLength(3);

    const result = await proposeCall(await pharmacyCall());

    const structured = structuredOf(result);
    const reviewUrl = `${local.url}/?proposal=${structured.proposalId}`;
    expect(structured).toStrictEqual({
      proposalId: expect.stringMatching(/^[0-9A-Z]{26}$/) as unknown,
      journeyId: frailtyId(),
      journeyName: FRAILTY_NAME,
      status: 'open',
      baseVersion: { id: idOf(local.seed.versionIds, 'frailty'), number: 1 },
      lines: [
        { line: 1, text: "Add 'Call the pharmacy about medicines' in Backstage, Return home" },
        {
          line: 2,
          text: "Link 'Call the pharmacy about medicines' to 'Start the home care visits'",
        },
      ],
      ids: { '$call-pharmacy': expect.stringMatching(/^[0-9A-Z]{26}$/) as unknown },
      impact: {
        stages: ['Return home'],
        elements: expect.arrayContaining([PHARMACY_TITLE, 'Start the home care visits']) as unknown,
        roles: ['Community nurse', 'Home care worker'],
        agents: [],
        outcomes: ['People feel safe and looked after in their first weeks back at home.'],
        conflicts: [],
        // The seed's five warnings: the proposal adds a verified, owned, linked step and no more.
        checksAfter: 5,
        sourceChanges: [],
      },
      reviewUrl,
    });
    expect(structured.impact.elements).toHaveLength(2);

    // The proposal as stored: open, on the official version, from the three branches, with the
    // placeholder made a real id that the link uses.
    const stored = proposalOf(structured.proposalId);
    expect(stored).toMatchObject({
      journeyId: frailtyId(),
      baseVersionId: idOf(local.seed.versionIds, 'frailty'),
      title: 'Call the pharmacy when the medicines at home do not match the list',
      source: { kind: 'branches', branchIds },
      evidenceIds: [],
      status: 'open',
      createdAt: SEED_NOW,
    });
    const [added, link] = stored.commands;
    if (added?.type !== 'addElement' || link?.type !== 'linkElements') {
      throw new Error('Expected an addElement and a linkElements.');
    }
    const created = idOf(structured.ids, '$call-pharmacy');
    expect(isId(created)).toBe(true);
    expect(added.element.id).toBe(created);
    expect(link.link.from).toBe(created);
    expect(added.element.freshness).toStrictEqual({
      verifiedAt: SEED_NOW,
      verifiedBy: { kind: 'assistant', client: 'claude-code' },
    });

    // The draft and the official version don't have the step: only the proposal does.
    const titles = (snapshot: { elements: Record<string, { title: string }> }): string[] =>
      Object.values(snapshot.elements).map((element) => element.title);
    expect(
      titles(local.store.state().journeys[frailtyId()]?.draft ?? { elements: {} }),
    ).not.toContain(PHARMACY_TITLE);
    const official = local.store.getVersion(idOf(local.seed.versionIds, 'frailty'));
    expect(titles(official?.snapshot ?? { elements: {} })).not.toContain(PHARMACY_TITLE);
  });

  it('counts what lint would say after it from the model, not from the tool', async () => {
    const structured = structuredOf(await proposeCall(await pharmacyCall()));

    const journey = local.store.state().journeys[frailtyId()];
    if (journey === undefined) {
      throw new Error('The store has no frailty journey.');
    }
    const applied = applyAll(journey.draft, proposalOf(structured.proposalId).commands, {
      kind: 'assistant',
      client: 'claude-code',
    });
    if (!applied.ok) {
      throw new Error(`The commands don't apply: ${applied.error.message}`);
    }
    const warnings = lint(applied.snapshot, { evidence: journey.records.evidence, now: SEED_NOW });
    expect(structured.impact.checksAfter).toBe(warnings.length);
    expect(structured.impact.checksAfter).toBe(
      proposalOf(structured.proposalId).impact.lintAfter.length,
    );
  });

  it('moves only the proposals table and the three branches: they become proposed, and nothing else in the flow changes', async () => {
    const branchIds = await pharmacyBranchIds();
    expect(branchesBefore.branches.filter((branch) => branch.status === 'shared')).toHaveLength(3);

    const structured = structuredOf(await proposeCall(await pharmacyCall()));

    // The three branches, and only them, are now proposed.
    const after = snapshotBranches(local.store);
    expect(after.rev).toBeGreaterThan(branchesBefore.rev);
    expect(changedBranches(branchesBefore, after).toSorted()).toStrictEqual(
      branchIds.map((id): [Id, Branch['status']] => [id, 'proposed']).toSorted(),
    );
    for (const id of branchIds) {
      expect(branchOf(id)).toStrictEqual({
        ...branchesBefore.branches.find((branch) => branch.id === id),
        status: 'proposed',
      });
    }
    // The seed's pending account is untouched.
    expect(branchOf(idOf(local.seed.branchIds, 'pending-account')).status).toBe('pending');

    // In the flow, one proposal was added, and no decision, investigation, summary or label moved.
    const flow = snapshotFlow(local.store);
    expect(flow.rev).toBe(flowBefore.rev + 1);
    expect(flow.proposals.map((proposal) => proposal.id).toSorted()).toStrictEqual(
      [...flowBefore.proposals.map((proposal) => proposal.id), structured.proposalId].toSorted(),
    );
    expect(
      flow.proposals.filter((proposal) => proposal.id !== structured.proposalId),
    ).toStrictEqual(flowBefore.proposals);
    expect(flow.decisions).toStrictEqual(flowBefore.decisions);
    expect(flow.investigations).toStrictEqual(flowBefore.investigations);
    expect(flow.narratives).toStrictEqual(flowBefore.narratives);
    expect(flow.gapLabels).toStrictEqual(flowBefore.gapLabels);
    expect(local.store.suggestionsRev()).toBe(0);
  });

  it('says what it did and where a person decides', async () => {
    const result = await proposeCall(await pharmacyCall());

    const { proposalId } = structuredOf(result);
    expect(sentenceOf(result)).toBe(
      `Filed a proposal with 2 lines for '${FRAILTY_NAME}'. ` +
        `A person decides on it in the app: ${local.url}/?proposal=${proposalId}`,
    );
    const [, blank, ...json] = textOf(result).split('\n');
    expect(blank).toBe('');
    expect(json.join('\n')).toBe(JSON.stringify(result.structuredContent, null, 2));
  });

  it('counts a single line in the singular', async () => {
    const result = await proposeCall({ ...ownCall(), commands: [FIXTURE.commands[0]] });

    expect(sentenceOf(result)).toMatch(/^Filed a proposal with 1 line for /);
    expect(structuredOf(result).lines).toHaveLength(1);
  });

  it('answers a second proposal for branches already in one with WRONG_STATUS, and files nothing', async () => {
    structuredOf(await proposeCall(await pharmacyCall()));
    const afterFirst = snapshotFlow(local.store);
    const branchesAfterFirst = snapshotBranches(local.store);
    const body: FileProposalRequest = {
      client: 'claude-code',
      journeyId: frailtyId(),
      title: 'Again',
      rationale: 'Again.',
      source: { kind: 'branches', branchIds: await pharmacyBranchIds() },
      commands: FIXTURE.commands,
    };
    const answer = await serverAnswer(body);
    if (answer.ok) {
      throw new Error('The server filed a second proposal for the same branches.');
    }

    const result = await proposeCall({ ...(await pharmacyCall()), title: 'Again' });

    expect(answer.error).toMatchObject({ status: 409, code: 'WRONG_STATUS' });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(textOf(result)).toBe(answer.error.message);
    expect(textOf(result)).toBe("The GP's branch is already in a proposal.");
    expect(snapshotFlow(local.store)).toStrictEqual(afterFirst);
    expect(snapshotBranches(local.store)).toStrictEqual(branchesAfterFirst);
  });
});

describe('propose_change for a proposal of Claude’s own', () => {
  it('defaults the source to assistant, and moves the proposals table only', async () => {
    const result = await proposeCall(ownCall());

    const structured = structuredOf(result);
    expect(proposalOf(structured.proposalId).source).toStrictEqual({ kind: 'assistant' });
    expect(structured.lines).toHaveLength(2);
    // No branch is named, so no branch changes.
    expect(snapshotBranches(local.store)).toStrictEqual(branchesBefore);
    const flow = snapshotFlow(local.store);
    expect(flow.proposals).toHaveLength(flowBefore.proposals.length + 1);
    expect({ ...flow, rev: 0, proposals: [] }).toStrictEqual({
      ...flowBefore,
      rev: 0,
      proposals: [],
    });
  });

  it('takes an explicit assistant source just the same', async () => {
    const result = await proposeCall({ ...ownCall(), source: { kind: 'assistant' } });

    expect(proposalOf(structuredOf(result).proposalId).source).toStrictEqual({ kind: 'assistant' });
  });

  it('rests the proposal on evidence of the journey when it is named', async () => {
    const journey = local.store.state().journeys[frailtyId()];
    const evidenceIds = Object.keys(journey?.records.evidence ?? {}).slice(0, 2);
    expect(evidenceIds).toHaveLength(2);

    const result = await proposeCall({ ...ownCall(), evidenceIds });

    expect(proposalOf(structuredOf(result).proposalId).evidenceIds).toStrictEqual(evidenceIds);
  });

  it('answers evidence that is not the journey’s with the server’s plain error, and files nothing', async () => {
    const result = await proposeCall({ ...ownCall(), evidenceIds: [UNKNOWN_ID] });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      `There is no evidence with the id ${UNKNOWN_ID} in "${FRAILTY_NAME}". ` +
        'Add it with add_evidence first, or leave it out.',
    );
    expect(snapshotFlow(local.store)).toStrictEqual(flowBefore);
  });

  it.each([
    ['claude-code', 'claude-code'],
    ['claude-ai', 'claude-desktop'],
  ])(
    'writes a client called %s as %s in the freshness of what Claude adds',
    async (clientName, client) => {
      const named = await connectClient(
        createMcpServer({ api: createLocalApi(local.url), now: () => SEED_NOW }),
        clientName,
      );
      try {
        const result = await proposeCall(ownCall(), named);

        const added = proposalOf(structuredOf(result).proposalId).commands[0];
        if (added?.type !== 'addElement') {
          throw new Error('Expected an addElement first.');
        }
        expect(added.element.freshness.verifiedBy).toStrictEqual({ kind: 'assistant', client });
      } finally {
        await named.close();
      }
    },
  );

  it('writes claude-ai as claude-desktop on the 2026-07-28 protocol too', async () => {
    const modern = await connectModernClient(
      () => createMcpServer({ api: createLocalApi(local.url), now: () => SEED_NOW }),
      'claude-ai',
    );
    try {
      const result = await proposeCall(ownCall(), modern);

      const added = proposalOf(structuredOf(result).proposalId).commands[0];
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
});

describe('propose_change refused by the server', () => {
  async function expectRefused(
    args: Record<string, unknown>,
    status: number,
    code: string,
    message: string,
  ): Promise<void> {
    const answer = await serverAnswer({
      client: 'claude-code',
      ...(args as object),
    } as FileProposalRequest);
    if (answer.ok) {
      throw new Error('The server filed a proposal it should have refused.');
    }

    const result = await proposeCall(args);

    expect(answer.error).toMatchObject({ status, code });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(textOf(result)).toBe(answer.error.message);
    expect(textOf(result)).toBe(message);
    // Nothing was filed, and no branch moved.
    expect(snapshotFlow(local.store)).toStrictEqual(flowBefore);
    expect(snapshotBranches(local.store)).toStrictEqual(branchesBefore);
  }

  it('answers an unknown journey with NOT_FOUND in plain words', async () => {
    await expectRefused(
      { ...ownCall(), journeyId: UNKNOWN_ID },
      422,
      'NOT_FOUND',
      `There is no journey with the id ${UNKNOWN_ID}. Check the id and try again.`,
    );
  });

  it('answers a journey with no official version with NO_VERSION in plain words', async () => {
    // A journey a person just created has a draft and no version.
    const unversioned = await createJourneyThroughApi(local, 'Draft only');
    before = snapshotStore(local.store);
    branchesBefore = snapshotBranches(local.store);
    flowBefore = snapshotFlow(local.store);

    await expectRefused(
      { ...ownCall(), journeyId: unversioned },
      409,
      'NO_VERSION',
      '"Draft only" has no official version yet. Release version 1 first.',
    );
  });

  it('answers a branch that does not exist with NOT_FOUND in plain words', async () => {
    await expectRefused(
      { ...ownCall(), source: { kind: 'branches', branchIds: [UNKNOWN_ID] } },
      422,
      'NOT_FOUND',
      `There is no branch with the id ${UNKNOWN_ID}. Check the id and try again.`,
    );
  });

  it('answers a branch that is not shared with WRONG_STATUS, naming its author by role', async () => {
    const pending = idOf(local.seed.branchIds, 'pending-account');
    await expectRefused(
      { ...ownCall(), source: { kind: 'branches', branchIds: [pending] } },
      409,
      'WRONG_STATUS',
      "The Carer support worker's branch isn't shared yet.",
    );
  });

  it('answers a branch from another journey with the same words as one it cannot find, naming nothing private', async () => {
    const nurse = idOf(local.seed.branchIds, 'nurse');
    const medicines = idOf(local.seed.journeyIds, 'medicines');
    const answer = await serverAnswer({
      client: 'claude-code',
      journeyId: medicines,
      title: 'T',
      rationale: 'R',
      source: { kind: 'branches', branchIds: [nurse] },
      commands: [{ type: 'addStage', stage: { name: 'Assess' } }],
    });
    if (answer.ok) {
      throw new Error('The server filed a proposal on another journey’s branch.');
    }

    const result = await proposeCall({
      journeyId: medicines,
      title: 'T',
      rationale: 'R',
      source: { kind: 'branches', branchIds: [nurse] },
      commands: [{ type: 'addStage', stage: { name: 'Assess' } }],
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(answer.error.message);
    expect(snapshotFlow(local.store)).toStrictEqual(flowBefore);
    expect(snapshotBranches(local.store)).toStrictEqual(branchesBefore);
  });
});

describe('propose_change with commands the server refuses', () => {
  /** Three commands with two problems: a stage placeholder nothing defines, and a link to a stage. */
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

  it('answers INVALID_PROPOSAL with every issue, naming the placeholders as written, and files nothing', async () => {
    const answer = await serverAnswer({
      client: 'claude-code',
      ...(ownCall() as Omit<FileProposalRequest, 'client'>),
      commands: brokenCommands(),
    });
    if (answer.ok) {
      throw new Error('The server filed commands that cannot work.');
    }
    expect(answer.error).toMatchObject({ status: 422, code: 'INVALID_PROPOSAL' });
    expect(answer.error.issues).toHaveLength(2);

    const result = await proposeCall({ ...ownCall(), commands: brokenCommands() });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(textOf(result).split('\n')).toStrictEqual([
      'The proposal has 2 problems, so nothing was filed. Fix them and send it again.',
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
    expect(snapshotFlow(local.store)).toStrictEqual(flowBefore);
    expect(snapshotBranches(local.store)).toStrictEqual(branchesBefore);
  });

  it('answers a single problem in the singular', async () => {
    const result = await proposeCall({
      ...ownCall(),
      commands: [{ type: 'addStage', stage: { name: 'Arrive', colour: 'red' } }],
    });

    expect(result.isError).toBe(true);
    const lines = textOf(result).split('\n');
    expect(lines[0]).toBe(
      'The proposal has 1 problem, so nothing was filed. Fix it and send it again.',
    );
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/^Command 1 \(addStage "Arrive"\)/);
    expect(snapshotFlow(local.store)).toStrictEqual(flowBefore);
  });

  it('answers a record command that does not belong in a proposal, naming a proposal and not a suggestion', async () => {
    const result = await proposeCall({
      ...ownCall(),
      commands: [{ type: 'addEvidence', evidence: {} }],
    });

    expect(result.isError).toBe(true);
    expect(textOf(result).split('\n')).toStrictEqual([
      'The proposal has 1 problem, so nothing was filed. Fix it and send it again.',
      "Command 1 (addEvidence): evidence can't go in a proposal. A proposal holds blueprint " +
        `commands only: ${BLUEPRINT_COMMAND_TYPES.join(', ')}.`,
    ]);
    expect(textOf(result)).not.toMatch(/suggestion|branch/i);
    expect(snapshotFlow(local.store)).toStrictEqual(flowBefore);
  });

  it('files nothing and moves no branch when the commands are wrong, even with branches named', async () => {
    const result = await proposeCall({
      ...(await pharmacyCall()),
      commands: [{ type: 'addStage', stage: { name: 'Arrive', colour: 'red' } }],
    });

    expect(result.isError).toBe(true);
    expect(snapshotBranches(local.store)).toStrictEqual(branchesBefore);
    expect(snapshotFlow(local.store)).toStrictEqual(flowBefore);
  });
});

describe('propose_change input', () => {
  const COMMAND = FIXTURE.commands[0];
  const SOURCE_PROBLEM =
    'must be { "kind": "branches", "branchIds": [...] } or { "kind": "assistant" }; a person ' +
    'files their own proposals in the app';

  /** A call that is right in every way, which each case spoils in one. */
  function valid(): Record<string, unknown> {
    return {
      journeyId: frailtyId(),
      title: 'A change',
      rationale: 'Because.',
      commands: [COMMAND],
    };
  }

  it.each<[string, () => Record<string, unknown>, string[]]>([
    [
      'no commands, no title, no rationale and no journey',
      () => ({ commands: [] }),
      [
        'journeyId: Invalid input: expected string, received undefined',
        'title: Invalid input: expected string, received undefined',
        'rationale: Invalid input: expected string, received undefined',
        'commands: must hold at least one command',
      ],
    ],
    [
      'no commands',
      () => ({ ...valid(), commands: [] }),
      ['commands: must hold at least one command'],
    ],
    [
      'more commands than a proposal may hold',
      () => ({
        ...valid(),
        commands: Array.from({ length: MAX_PROPOSAL_COMMANDS + 1 }, () => COMMAND),
      }),
      [
        `commands: can hold at most ${MAX_PROPOSAL_COMMANDS} commands; propose only the changes ` +
          `that matter most, in ${MAX_PROPOSAL_COMMANDS} commands or fewer`,
      ],
    ],
    [
      'commands that are not a list',
      () => ({ ...valid(), commands: 'addStage' }),
      ['commands: Invalid input: expected array, received string'],
    ],
    [
      'a journey id that is not an id',
      () => ({ ...valid(), journeyId: 'frailty' }),
      ['journeyId: must be a 26-character ULID'],
    ],
    ['a title that is blank', () => ({ ...valid(), title: '   ' }), ['title: must not be blank']],
    [
      'a title that is too long',
      () => ({ ...valid(), title: 'a'.repeat(121) }),
      ['title: can be at most 120 characters; say what changes in fewer words'],
    ],
    [
      'a rationale that is blank',
      () => ({ ...valid(), rationale: '' }),
      ['rationale: must not be blank'],
    ],
    [
      'a rationale that is too long',
      () => ({ ...valid(), rationale: 'a'.repeat(20_001) }),
      ['rationale: can be at most 20,000 characters; keep to what the person needs to decide'],
    ],
    [
      'a source that is a person',
      () => ({ ...valid(), source: { kind: 'person', userId: UNKNOWN_ID } }),
      [`source.kind: ${SOURCE_PROBLEM}`],
    ],
    [
      'a source that is only a word',
      () => ({ ...valid(), source: 'branches' }),
      [`source: ${SOURCE_PROBLEM}`],
    ],
    [
      'a branches source with no branches',
      () => ({ ...valid(), source: { kind: 'branches', branchIds: [] } }),
      ['source.branchIds: must name at least one branch'],
    ],
    [
      'a branches source with an id that is not an id',
      () => ({ ...valid(), source: { kind: 'branches', branchIds: ['nurse'] } }),
      ['source.branchIds[0]: must be a 26-character ULID'],
    ],
    [
      'a branches source with no branchIds',
      () => ({ ...valid(), source: { kind: 'branches' } }),
      ['source.branchIds: Invalid input: expected array, received undefined'],
    ],
    [
      'an assistant source with a key it does not take',
      () => ({ ...valid(), source: { kind: 'assistant', branchIds: [UNKNOWN_ID] } }),
      ['source: Unrecognized key: "branchIds"'],
    ],
    [
      'evidence ids that are not ids',
      () => ({ ...valid(), evidenceIds: ['strong'] }),
      ['evidenceIds[0]: must be a 26-character ULID'],
    ],
    [
      'a key the tool does not take',
      () => ({ ...valid(), sourceText: 'Words.' }),
      ['input: Unrecognized key: "sourceText"'],
    ],
  ])(
    'answers %s with every problem in plain words, and files nothing',
    async (_what, args, issues) => {
      const result = await proposeCall(args());

      expect(result.isError).toBe(true);
      expect(result.structuredContent).toBeUndefined();
      expect(textOf(result).split('\n')).toStrictEqual([INPUT_ERROR, ...issues]);
      expect(snapshotFlow(local.store)).toStrictEqual(flowBefore);
      expect(snapshotBranches(local.store)).toStrictEqual(branchesBefore);
    },
  );

  it('checks only the envelope: a command that is not a command goes to the server as written', async () => {
    const result = await proposeCall({ ...valid(), commands: ['addStage', 42, null] });

    expect(result.isError).toBe(true);
    const lines = textOf(result).split('\n');
    expect(lines[0]).toBe(
      'The proposal has 3 problems, so nothing was filed. Fix them and send it again.',
    );
    expect(lines.slice(1).map((line) => /^Command \d/.exec(line)?.[0])).toStrictEqual([
      'Command 1',
      'Command 2',
      'Command 3',
    ]);
  });

  it('takes a title of exactly 120 characters and files it', async () => {
    const result = await proposeCall({ ...valid(), title: 'a'.repeat(120) });

    expect(proposalOf(structuredOf(result).proposalId).title).toHaveLength(120);
  });
});

describe('propose_change and the MCP rule: Claude files, a person decides', () => {
  it.each<[string, string, () => Record<string, unknown>]>([
    ['edit', 'edit', () => ({ title: 'Changed' })],
    ['decide', 'decide', () => ({ outcome: 'merge', rationale: 'Because.', loop: 'double' })],
  ])(
    'refuses a client with no Origin on /api/proposals/:id/%s, and changes nothing',
    async (_name, route, body) => {
      const { proposalId } = structuredOf(await proposeCall(await pharmacyCall()));
      const afterFiling = snapshotFlow(local.store);
      const branchesAfterFiling = snapshotBranches(local.store);

      const answer = await postWithoutOrigin(
        local,
        `/api/proposals/${proposalId}/${route}`,
        body(),
      );

      expect(answer.status).toBe(403);
      expect(answer.body).toStrictEqual({
        error: { code: 'FORBIDDEN', message: DECISIONS_ONLY_IN_THE_APP() },
      });
      expect(snapshotFlow(local.store)).toStrictEqual(afterFiling);
      expect(snapshotBranches(local.store)).toStrictEqual(branchesAfterFiling);
      expect(proposalOf(proposalId).status).toBe('open');
    },
  );

  it('refuses a client with no Origin when it opens an investigation or moves one, and changes nothing', async () => {
    const investigation = local.seed.flow.investigationId;

    const opened = await postWithoutOrigin(local, '/api/investigations', {
      journeyId: frailtyId(),
      gapId: '0000000000T9A1QXYW5CQ90113',
      hypothesis: 'Words.',
      ownerRole: 'Pharmacist',
    });
    const moved = await postWithoutOrigin(local, `/api/investigations/${investigation}/status`, {
      status: 'closed',
    });

    for (const answer of [opened, moved]) {
      expect(answer.status).toBe(403);
      expect(answer.body).toStrictEqual({
        error: { code: 'FORBIDDEN', message: DECISIONS_ONLY_IN_THE_APP() },
      });
    }
    expect(snapshotFlow(local.store)).toStrictEqual(flowBefore);
  });

  it('refuses a person’s proposal with no Origin: the body without a client is the app’s', async () => {
    const answer = await postWithoutOrigin(local, '/api/proposals', {
      journeyId: frailtyId(),
      title: 'Release the draft',
      rationale: 'Words.',
    });

    expect(answer.status).toBe(403);
    expect(answer.body).toStrictEqual({
      error: { code: 'FORBIDDEN', message: DECISIONS_ONLY_IN_THE_APP() },
    });
    expect(snapshotFlow(local.store)).toStrictEqual(flowBefore);
  });

  it('lets the app do what Claude cannot: with the Origin, the same edit works', async () => {
    const { proposalId } = structuredOf(await proposeCall(await pharmacyCall()));

    const edited = await postAsApp(local, `/api/proposals/${proposalId}/edit`, {
      title: 'Changed by a person',
    });

    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(proposalOf(proposalId).title).toBe('Changed by a person');
  });

  it('has no tool that edits, decides or investigates, and the API client has no such request', async () => {
    const { tools } = await connected.client.listTools();
    for (const { name } of tools) {
      expect(name).not.toMatch(
        /decide|merge|decline|edit|accept|release|save|share|discard|investigat/,
      );
    }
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

describe('propose_change with a stand-in server', () => {
  const JOURNEY = '01JABCDEFGHJKMNPQRSTVWXYZ0';
  const VERSION = '01JABCDEFGHJKMNPQRSTVWXYZ1';
  const PROPOSAL = '01JABCDEFGHJKMNPQRSTVWXYZ2';
  const STAGE = '01JABCDEFGHJKMNPQRSTVWXYZ3';
  const COMMANDS = [{ type: 'addStage', stage: { id: '$assess', name: 'Assess' } }];

  /** A filed proposal for `JOURNEY`, as the server would answer it, with the impact given. */
  function filedOn(
    sent: FileProposalRequest[],
    impact: Partial<Proposal['impact']> = {},
  ): LocalApi['fileProposal'] {
    return (body) => {
      sent.push(body);
      const proposal: Proposal = {
        id: PROPOSAL,
        journeyId: JOURNEY,
        baseVersionId: VERSION,
        title: body.title,
        source: { kind: 'assistant' },
        commands: [
          { type: 'addStage', stage: { id: STAGE, name: 'Assess', intendedOutcome: '', order: 0 } },
        ],
        rationale: body.rationale,
        evidenceIds: [],
        impact: {
          stagesTouched: [STAGE],
          elementsTouched: [],
          rolesTouched: [],
          agentsTouched: [],
          outcomesTouched: [],
          lintAfter: [],
          conflicts: [],
          ...impact,
        },
        status: 'open',
        createdAt: SEED_NOW,
      };
      const answer: FileProposalResponse = {
        proposal,
        ids: { $assess: STAGE },
        lines: ["Add the stage 'Assess'"],
        reviewUrl: `http://127.0.0.1:4280/?proposal=${PROPOSAL}`,
      };
      return Promise.resolve({ ok: true, value: answer });
    };
  }

  async function callWith(api: LocalApi, args: Record<string, unknown>): Promise<CallToolResult> {
    const other = await connectClient(createMcpServer({ api, now: () => SEED_NOW }));
    try {
      return await other.client.callTool({ name: 'propose_change', arguments: args });
    } finally {
      await other.close();
    }
  }

  const BASE_ARGS = { journeyId: JOURNEY, title: 'T', rationale: 'R', commands: COMMANDS };

  it('sends the client and everything as written, with the assistant source it defaulted, and nothing else', async () => {
    const sent: FileProposalRequest[] = [];
    const api = fakeApi({ fileProposal: filedOn(sent) });
    const branchIds = [UNKNOWN_ID];

    await callWith(api, BASE_ARGS);
    await callWith(api, {
      ...BASE_ARGS,
      source: { kind: 'branches', branchIds },
      evidenceIds: [VERSION],
    });

    expect(sent).toStrictEqual([
      {
        client: 'claude-code',
        journeyId: JOURNEY,
        title: 'T',
        rationale: 'R',
        source: { kind: 'assistant' },
        commands: COMMANDS,
      },
      {
        client: 'claude-code',
        journeyId: JOURNEY,
        title: 'T',
        rationale: 'R',
        source: { kind: 'branches', branchIds },
        commands: COMMANDS,
        evidenceIds: [VERSION],
      },
    ]);
  });

  it("still answers, naming 'the journey' and what it can, when the state can't be read after filing", async () => {
    const api = fakeApi({
      fileProposal: filedOn([], {
        stagesTouched: [STAGE, UNKNOWN_ID],
        elementsTouched: [UNKNOWN_ID],
        outcomesTouched: [UNKNOWN_ID],
        rolesTouched: ['Community nurse'],
        conflicts: [{ commandIndex: 1, kind: 'rejected', message: 'It does not fit.' }],
        lintAfter: [
          {
            rule: 'element-not-verified',
            severity: 'warning',
            targetKind: 'element',
            targetId: UNKNOWN_ID,
            message: 'm',
          },
        ],
      }),
    });

    const result = await callWith(api, BASE_ARGS);

    expect(result.isError).toBeFalsy();
    // The stage the proposal adds is named by its own command; the rest read as what they are.
    expect(result.structuredContent).toStrictEqual({
      proposalId: PROPOSAL,
      journeyId: JOURNEY,
      journeyName: 'the journey',
      status: 'open',
      baseVersion: { id: VERSION },
      lines: [{ line: 1, text: "Add the stage 'Assess'" }],
      ids: { $assess: STAGE },
      impact: {
        stages: ['Assess', 'a stage'],
        elements: ['a step'],
        roles: ['Community nurse'],
        agents: [],
        outcomes: ['an outcome'],
        conflicts: ['Line 2: It does not fit.'],
        checksAfter: 1,
      },
      reviewUrl: `http://127.0.0.1:4280/?proposal=${PROPOSAL}`,
    });
    expect(sentenceOf(result)).toBe(
      'Filed a proposal with 1 line for the journey. A person decides on it in the app: ' +
        `http://127.0.0.1:4280/?proposal=${PROPOSAL}`,
    );
  });

  it("passes any other server error through as it is, with the server's issues", async () => {
    const issues = [
      { index: 0, path: 'stage', code: 'INVALID_DRAFT' as const, message: 'Command 1 is wrong.' },
    ];
    const api = fakeApi({
      fileProposal: () =>
        Promise.resolve({
          ok: false,
          error: {
            status: 422,
            code: 'INVALID_PROPOSAL',
            message: 'The proposal has a problem.',
            issues,
          },
        }),
    });

    const result = await callWith(api, BASE_ARGS);

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('The proposal has a problem.\nCommand 1 is wrong.');
  });

  it('says how to start journeymapper when the local server has stopped', async () => {
    const stopped = await startSeededServer();
    const { url } = stopped;
    await stopped.close();

    const result = await callWith(createLocalApi(url), BASE_ARGS);

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      `Can't reach journeymapper at ${url}. Start it in the journeymapper folder with pnpm dev or pnpm start, then try again.`,
    );
  });
});

describe('tools/list', () => {
  it('shows propose_change with its title, annotations and a described, strict input', async () => {
    const { tools } = await connected.client.listTools();
    const tool = tools.find((candidate) => candidate.name === 'propose_change');

    expect(tool?.title).toBe('Propose a change');
    expect(tool?.annotations).toStrictEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });
    expect(tool?.description).toContain('journeymapper://guide/modelling');
    expect(tool?.description).toContain('OFFICIAL version');
    expect(tool?.description).toContain('version "official"');
    expect(tool?.description).toContain('shared branches');
    expect(tool?.description).toContain('list_gaps');
    expect(tool?.description).toContain('list_branches');
    expect(tool?.description).toContain('decide on in the journeymapper app');
    expect(tool?.description).toContain("You can't decide it");
    expect(tool?.description).toContain('Put the whole proposal in one call');
    expect(tool?.inputSchema).toMatchObject({
      type: 'object',
      required: ['journeyId', 'title', 'rationale', 'commands'],
      additionalProperties: false,
      properties: {
        journeyId: { type: 'string', description: expect.any(String) as unknown },
        title: { type: 'string', maxLength: 120, description: expect.any(String) as unknown },
        rationale: { type: 'string', description: expect.any(String) as unknown },
        source: { default: { kind: 'assistant' }, description: expect.any(String) as unknown },
        evidenceIds: { type: 'array', description: expect.any(String) as unknown },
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
    const tool = tools.find((candidate) => candidate.name === 'propose_change');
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
    console.info(`propose_change advertises a ${size}-byte input schema.`);
    expect(size).toBeLessThan(60_000);
  });
});

describe('proposeSentence', () => {
  const URL_ = 'http://127.0.0.1:4280/?proposal=P';

  it.each([
    [3, 'Frailty pathway', "Filed a proposal with 3 lines for 'Frailty pathway'."],
    [1, 'Frailty pathway', "Filed a proposal with 1 line for 'Frailty pathway'."],
    [2, undefined, 'Filed a proposal with 2 lines for the journey.'],
  ])('says %i lines for %s in plain words', (count, name, start) => {
    expect(proposeSentence(count, name, URL_)).toBe(
      `${start} A person decides on it in the app: ${URL_}`,
    );
  });
});

describe('propose_change and sources', () => {
  /** The frailty step has two sources in version 2; a proposal against it changes all three ways. */
  async function proposeSourceChanges(): Promise<CallToolResult> {
    const { stepId, policyId, guidanceId } = await releaseFrailtyWithSources(local);
    before = snapshotStore(local.store);
    flowBefore = snapshotFlow(local.store);
    return await proposeCall({
      journeyId: frailtyId(),
      title: 'Keep the sources up to date',
      rationale: 'The policy was renamed, the guidance is gone and the SOP is new.',
      commands: [
        {
          type: 'updateSource',
          sourceId: policyId,
          patch: {
            label: 'Local discharge policy v4',
            freshness: {
              verifiedAt: SEED_NOW,
              verifiedBy: { kind: 'assistant', client: 'claude-code' },
            },
          },
        },
        { type: 'removeSource', sourceId: guidanceId },
        {
          type: 'addSource',
          elementId: stepId,
          source: { id: '$sop', label: 'Medicines reconciliation procedure' },
        },
      ],
    });
  }

  it('says in impact.sourceChanges, in the model’s words, what the proposal does to the sources of a step', async () => {
    const result = await proposeSourceChanges();

    const structured = structuredOf(result);
    expect(structured.baseVersion.number).toBe(2);
    expect(structured.lines).toHaveLength(3);
    expect(structured.impact.sourceChanges).toStrictEqual([
      'Sources on "Draft the call summary": 1 added, 1 removed, 1 changed',
    ]);
    // The same line, as the text block has it in its JSON.
    expect(textOf(result)).toContain(
      '"sourceChanges": [\n      "Sources on \\"Draft the call summary\\": 1 added, 1 removed, 1 changed"\n    ]',
    );
  });

  it('leaves it empty when the proposal changes no source, and out when the state could not be read', async () => {
    const none = structuredOf(await proposeCall(ownCall()));
    expect(none.impact.sourceChanges).toStrictEqual([]);

    const proposal = proposalOf(none.proposalId);
    expect(impactIn(proposal, local.store.state()).sourceChanges).toStrictEqual([]);
    expect(impactIn(proposal, undefined)).not.toHaveProperty('sourceChanges');
  });

  it('names the step as the draft the proposal is replayed on has it, and counts only what the proposal itself changes', async () => {
    const { stepId, guidanceId } = await releaseFrailtyWithSources(local);
    // The draft moves on after the release: its own change to a source is not the proposal's.
    const other = Object.values(
      local.store.state().journeys[frailtyId()]?.draft.elements ?? {},
    ).find((element) => element.title === 'Open the shared care record');
    const moved = await postAsApp(local, '/api/commands', {
      journeyId: frailtyId(),
      commands: [
        { type: 'updateElement', elementId: stepId, patch: { title: 'Draft the call note' } },
        {
          type: 'addSource',
          elementId: other?.id,
          source: {
            id: newId(),
            label: 'Sharing agreement',
            freshness: { verifiedAt: SEED_NOW, verifiedBy: LOCAL_USER },
          },
        },
      ],
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    before = snapshotStore(local.store);
    flowBefore = snapshotFlow(local.store);

    const result = await proposeCall({
      journeyId: frailtyId(),
      title: 'Drop the guidance',
      rationale: 'It is gone.',
      commands: [{ type: 'removeSource', sourceId: guidanceId }],
    });

    expect(structuredOf(result).impact.sourceChanges).toStrictEqual([
      'Sources on "Draft the call note": 1 removed',
    ]);
  });
});

describe('impactIn', () => {
  /** The pharmacy proposal as the server filed it, and the workspace it was filed in. */
  async function filed(): Promise<{ proposal: Proposal; state: WorkspaceState }> {
    const structured = structuredOf(await proposeCall(await pharmacyCall()));
    return { proposal: proposalOf(structured.proposalId), state: local.store.state() };
  }

  it('names a step as the official version does, then as the draft does, then by the command that adds it', async () => {
    const { proposal, state } = await filed();
    const [added, link] = proposal.commands;
    if (added?.type !== 'addElement' || link?.type !== 'linkElements') {
      throw new Error('Expected an addElement and a linkElements.');
    }
    const startId = link.link.to;
    const journey = state.journeys[frailtyId()];
    const official = state.versions[proposal.baseVersionId];
    if (journey === undefined || official === undefined) {
      throw new Error('The workspace has no frailty journey or version.');
    }

    // As filed: the step that exists is named by version 1, the one the proposal adds by its command.
    const names = impactIn(proposal, state).elements;
    expect(names).toHaveLength(2);
    expect(names).toContain('Start the home care visits');
    expect(names).toContain(PHARMACY_TITLE);

    // The draft renames the step, and the official version is still the name that counts.
    const renamed = structuredClone(state);
    const draftStep = renamed.journeys[frailtyId()]?.draft.elements[startId];
    if (draftStep === undefined) {
      throw new Error('The draft has no such step.');
    }
    draftStep.title = 'Start the visits (renamed in the draft)';
    expect(impactIn(proposal, renamed).elements).toContain('Start the home care visits');

    // A step only the draft has is named by the draft, and one nothing names reads as a step.
    const draftOnly = structuredClone(state);
    const gone = structuredClone(official.snapshot.elements[startId]);
    if (gone === undefined) {
      throw new Error('Version 1 has no such step.');
    }
    delete draftOnly.versions[proposal.baseVersionId]?.snapshot.elements[startId];
    expect(impactIn(proposal, draftOnly).elements).toContain('Start the home care visits');
    delete draftOnly.journeys[frailtyId()]?.draft.elements[startId];
    expect(impactIn(proposal, draftOnly).elements).toContain('a step');
    expect(impactIn(proposal, undefined).elements.toSorted()).toStrictEqual([
      PHARMACY_TITLE,
      'a step',
    ]);
  });

  it('gives the stages, outcomes, roles and agents by name, and the conflicts with their line numbers', async () => {
    const { proposal, state } = await filed();
    const stage = Object.values(state.versions[proposal.baseVersionId]?.snapshot.stages ?? {}).find(
      (found) => found.name === 'Return home',
    );
    const outcome = Object.values(
      state.versions[proposal.baseVersionId]?.snapshot.outcomes ?? {},
    ).find((found) => found.stageId === stage?.id);
    if (stage === undefined || outcome === undefined) {
      throw new Error('Version 1 has no Return home stage or outcome.');
    }
    const impact: Proposal['impact'] = {
      stagesTouched: [stage.id],
      elementsTouched: [],
      rolesTouched: ['GP', 'Nurse'],
      agentsTouched: ['Intake assistant'],
      outcomesTouched: [outcome.id],
      lintAfter: [],
      conflicts: [
        { commandIndex: 0, kind: 'missing-target', message: 'The step is gone.' },
        { commandIndex: 4, kind: 'slot-taken', message: 'The slot is taken.' },
      ],
    };

    expect(impactIn({ ...proposal, impact }, state)).toStrictEqual({
      stages: ['Return home'],
      elements: [],
      roles: ['GP', 'Nurse'],
      agents: ['Intake assistant'],
      outcomes: [outcome.statement],
      conflicts: ['Line 1: The step is gone.', 'Line 5: The slot is taken.'],
      checksAfter: 0,
      sourceChanges: [],
    });
  });
});
