import type { Evidence, Id, LogEntry } from '@journeymapper/model';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLocalApi } from '../api.js';
import type {
  AddEvidenceRequest,
  AddEvidenceResponse,
  FlowResponse,
  LocalApi,
  StateResponse,
} from '../api.js';
import { createMcpServer } from '../server.js';
import {
  connectClient,
  connectModernClient,
  fakeApi,
  postAsApp,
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
import {
  evidenceSentence,
  STRENGTH_MESSAGE,
  TESTED_MESSAGE,
  UNKNOWN_TARGET,
} from './add-evidence.js';
import type { AddEvidenceResult } from './add-evidence.js';
import type { ListGapsResult } from './list-gaps.js';

// `add_evidence` (DECISION-CONTRACT 5.2, 4.3, D22) against a real seeded local server, through a
// real MCP client: evidence of every strength Claude may give, attached to a step, a stage, a gap,
// a proposal, a decision and an investigation, the sentence that names what it was attached to,
// the evidence read back as Claude's, `tested` refused before the server is asked, the server's
// own problems in plain words, every input error, the server unreachable, and the MCP rule (5.1):
// the one thing it writes is exactly one log entry, an `addEvidence` by the assistant, and every
// draft, every version, every branch and the whole decision flow stay exactly as they were.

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
    // Evidence writes the log and the evidence records only: no branch, no part of the flow and
    // no suggestion moves, in any test.
    expect(snapshotBranches(local.store)).toStrictEqual(branchesBefore);
    expect(snapshotFlow(local.store)).toStrictEqual(flowBefore);
    expect(local.store.suggestionsRev()).toBe(0);
  } finally {
    await connected.close();
    await local.close();
  }
});

const UNKNOWN_ID = `01J${'Z'.repeat(23)}`;
const FRAILTY_NAME = 'Frailty pathway, end to end (demo)';
const INPUT_ERROR =
  "The input for add_evidence isn't valid, so nothing was done. Fix it and call add_evidence again.";
const SUMMARY = 'Four in five calls were answered on the first ring.';
const SOURCE = 'Ward audit, March';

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

function elementIdOf(title: string): Id {
  const element = Object.values(
    local.store.state().journeys[frailtyId()]?.draft.elements ?? {},
  ).find((found) => found.title === title);
  if (element === undefined) {
    throw new Error(`The frailty journey has no element "${title}".`);
  }
  return element.id;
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

async function evidenceCall(
  args: Record<string, unknown>,
  client: ConnectedClient = connected,
): Promise<CallToolResult> {
  return await client.client.callTool({ name: 'add_evidence', arguments: args });
}

/** The structured result of a call that must have succeeded. */
function structuredOf(result: CallToolResult): AddEvidenceResult {
  expect(result.isError, textOf(result)).toBeFalsy();
  return result.structuredContent as AddEvidenceResult;
}

/** A call that is right in every way, which each case spoils in one. */
function valid(): Record<string, unknown> {
  return {
    journeyId: frailtyId(),
    attachedTo: elementIdOf('Reconcile the medicines list'),
    strength: 'quantitative',
    summary: SUMMARY,
    source: SOURCE,
  };
}

/** The seed's gaps' ids, as `list_gaps` gives them. */
async function firstGapId(): Promise<Id> {
  const answer = await connected.client.callTool({
    name: 'list_gaps',
    arguments: { journeyId: frailtyId() },
  });
  const [first] = (answer.structuredContent as ListGapsResult).gaps;
  if (first === undefined) {
    throw new Error('The seed has gaps.');
  }
  return first.gap.id;
}

/**
 * Checks the MCP rule for evidence (DECISION-CONTRACT 5.1): the log has exactly one new entry, a
 * `do` by the assistant `client` holding one `addEvidence` and nothing else, and the state is
 * what it was with that one record added to the journey's evidence: every draft, every version
 * and every other record exactly as before.
 */
function expectOnlyEvidenceAdded(
  evidenceId: Id,
  journeyId: Id,
  client = 'claude-code',
): { entry: LogEntry; evidence: Evidence } {
  const log = local.store.readLog();
  expect(log).toHaveLength(before.lastSeq + 1);
  const entry = log.at(-1);
  if (entry === undefined) {
    throw new Error('The log is empty.');
  }
  expect(entry).toMatchObject({
    seq: before.lastSeq + 1,
    at: SEED_NOW,
    actor: { kind: 'assistant', client },
    journeyId,
    kind: 'do',
    targetSeq: null,
  });
  expect(entry.commands).toHaveLength(1);
  const [command] = entry.commands;
  if (command?.type !== 'addEvidence') {
    throw new Error('Expected one addEvidence.');
  }
  expect(command.evidence.id).toBe(evidenceId);
  expect(command.evidence.addedBy).toStrictEqual({ kind: 'assistant', client });
  expect(command.evidence.addedAt).toBe(SEED_NOW);
  expect(entry.inverse).toStrictEqual([{ type: 'removeEvidence', evidenceId }]);

  // The state after is the state before with that record, and nothing else.
  const expected = structuredClone(before.state);
  const journey = expected.journeys[journeyId];
  if (journey === undefined) {
    throw new Error('The journey is not in the state.');
  }
  journey.records.evidence[evidenceId] = command.evidence;
  expect(local.store.state()).toStrictEqual(expected);
  return { entry, evidence: command.evidence };
}

describe('add_evidence to a step', () => {
  it("adds quantitative evidence to 'Reconcile the medicines list', as one entry in the log by the assistant", async () => {
    const attachedTo = elementIdOf('Reconcile the medicines list');

    const result = await evidenceCall(valid());

    const structured = structuredOf(result);
    expect(structured).toStrictEqual({
      evidenceId: expect.stringMatching(/^[0-9A-Z]{26}$/) as unknown,
      journeyId: frailtyId(),
      attachedTo,
      strength: 'quantitative',
    });
    const { evidence } = expectOnlyEvidenceAdded(structured.evidenceId, frailtyId());
    expect(evidence).toStrictEqual({
      id: structured.evidenceId,
      attachedTo,
      strength: 'quantitative',
      summary: SUMMARY,
      source: SOURCE,
      addedBy: { kind: 'assistant', client: 'claude-code' },
      addedAt: SEED_NOW,
    });
    expect(sentenceOf(result)).toBe(
      "Added quantitative evidence to 'Reconcile the medicines list'. It shows as Claude's.",
    );
    const [, blank, ...json] = textOf(result).split('\n');
    expect(blank).toBe('');
    expect(json.join('\n')).toBe(JSON.stringify(result.structuredContent, null, 2));
  });

  it('leaves the draft and the official version as they were, so the draft still matches version 1', async () => {
    const draftBefore = structuredClone(local.store.getJourney(frailtyId())?.draft);
    const versionBefore = structuredClone(
      local.store.getVersion(idOf(local.seed.versionIds, 'frailty')),
    );

    structuredOf(await evidenceCall(valid()));

    expect(local.store.getJourney(frailtyId())?.draft).toStrictEqual(draftBefore);
    expect(local.store.getVersion(idOf(local.seed.versionIds, 'frailty'))).toStrictEqual(
      versionBefore,
    );
  });

  it("shows as Claude's when Claude reads the step back, beside the evidence that was there", async () => {
    const attachedTo = elementIdOf('Reconcile the medicines list');
    const structured = structuredOf(await evidenceCall({ ...valid(), strength: 'anecdote' }));
    before = snapshotStore(local.store);

    const context = await connected.client.callTool({
      name: 'get_blueprint_context',
      arguments: { depth: 3, journeyId: frailtyId(), focus: { kind: 'element', id: attachedTo } },
    });

    const { elements } = context.structuredContent as {
      elements: {
        id: Id;
        evidence?: {
          id: Id;
          strength: string;
          summary: string;
          source: string;
          addedBy: unknown;
        }[];
      }[];
    };
    const evidence = elements.find((element) => element.id === attachedTo)?.evidence ?? [];
    expect(evidence).toHaveLength(2);
    expect(evidence.find((found) => found.id === structured.evidenceId)).toMatchObject({
      strength: 'anecdote',
      summary: SUMMARY,
      source: SOURCE,
      addedBy: { kind: 'assistant', client: 'claude-code' },
    });
    expect(evidence.find((found) => found.id !== structured.evidenceId)?.addedBy).toMatchObject({
      kind: 'person',
    });
  });

  it.each([
    ['assumption', 'assumption-level'],
    ['anecdote', 'anecdotal'],
    ['qualitative', 'qualitative'],
    ['quantitative', 'quantitative'],
  ] as const)('adds %s evidence and says %s', async (strength, word) => {
    const result = await evidenceCall({ ...valid(), strength });

    const structured = structuredOf(result);
    expect(structured.strength).toBe(strength);
    expect(expectOnlyEvidenceAdded(structured.evidenceId, frailtyId()).evidence.strength).toBe(
      strength,
    );
    expect(sentenceOf(result)).toBe(
      `Added ${word} evidence to 'Reconcile the medicines list'. It shows as Claude's.`,
    );
  });

  it('adds a second piece to the same step as another entry, so each call is one entry', async () => {
    const first = structuredOf(await evidenceCall(valid()));
    before = snapshotStore(local.store);

    const second = structuredOf(await evidenceCall({ ...valid(), summary: 'Another count.' }));

    expect(second.evidenceId).not.toBe(first.evidenceId);
    expectOnlyEvidenceAdded(second.evidenceId, frailtyId());
    expect(Object.keys(local.store.getJourney(frailtyId())?.records.evidence ?? {})).toEqual(
      expect.arrayContaining([first.evidenceId, second.evidenceId]),
    );
  });

  it('takes a summary of exactly 2,000 characters and a source of exactly 500', async () => {
    const result = await evidenceCall({
      ...valid(),
      summary: 'a'.repeat(2000),
      source: 'b'.repeat(500),
    });

    const { evidence } = expectOnlyEvidenceAdded(structuredOf(result).evidenceId, frailtyId());
    expect([evidence.summary.length, evidence.source.length]).toStrictEqual([2000, 500]);
  });

  it.each([
    ['claude-code', 'claude-code'],
    ['claude-ai', 'claude-desktop'],
  ])(
    'records a client called %s as %s, in the log and on the evidence',
    async (clientName, client) => {
      const named = await connectClient(
        createMcpServer({ api: createLocalApi(local.url), now: () => SEED_NOW }),
        clientName,
      );
      try {
        const result = await evidenceCall(valid(), named);

        expectOnlyEvidenceAdded(structuredOf(result).evidenceId, frailtyId(), client);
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
      const result = await evidenceCall(valid(), modern);

      expectOnlyEvidenceAdded(structuredOf(result).evidenceId, frailtyId(), 'claude-desktop');
    } finally {
      await modern.close();
    }
  });
});

describe('add_evidence to what else evidence may attach to', () => {
  /** What the sentence calls each: the id, and the journey it belongs to. */
  const TARGETS: [string, () => Promise<Id> | Id, () => Id, string][] = [
    [
      'a stage',
      () => {
        const stage = Object.values(
          local.store.state().journeys[frailtyId()]?.draft.stages ?? {},
        )[0];
        if (stage === undefined) {
          throw new Error('The draft has no stage.');
        }
        return stage.id;
      },
      frailtyId,
      'the stage',
    ],
    ['a gap', firstGapId, frailtyId, 'the gap'],
    ['a proposal', () => local.seed.flow.proposalIds.open, frailtyId, 'the proposal'],
    [
      'a decision',
      () => local.seed.flow.decisionId,
      () => idOf(local.seed.journeyIds, 'medicines'),
      'the decision',
    ],
    ['an investigation', () => local.seed.flow.investigationId, frailtyId, 'the investigation'],
  ];

  it.each(TARGETS)(
    'attaches to %s and names it in the sentence',
    async (_what, attachedTo, journey, words) => {
      const result = await evidenceCall({
        ...valid(),
        journeyId: journey(),
        attachedTo: await attachedTo(),
      });

      const structured = structuredOf(result);
      expect(structured.attachedTo).toBe(await attachedTo());
      expectOnlyEvidenceAdded(structured.evidenceId, journey());
      expect(sentenceOf(result)).toBe(
        `Added quantitative evidence to ${words}. It shows as Claude's.`,
      );
    },
  );

  it('attaches to a step that only the official version has, and names it by its title there', async () => {
    // A person removes the step from the draft; version 1 still has it.
    const step = elementIdOf('Reconcile the medicines list');
    const args = valid();
    const removed = await postAsApp(local, '/api/commands', {
      journeyId: frailtyId(),
      commands: [{ type: 'removeElement', elementId: step }],
    });
    expect(removed.status, JSON.stringify(removed.body)).toBe(200);
    before = snapshotStore(local.store);

    const result = await evidenceCall({ ...args, attachedTo: step });

    expectOnlyEvidenceAdded(structuredOf(result).evidenceId, frailtyId());
    expect(sentenceOf(result)).toBe(
      "Added quantitative evidence to 'Reconcile the medicines list'. It shows as Claude's.",
    );
  });
});

describe('add_evidence refused', () => {
  it('refuses tested evidence before the server is asked, saying who can add it, and writes nothing', async () => {
    const result = await evidenceCall({ ...valid(), strength: 'tested' });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(textOf(result).split('\n')).toStrictEqual([INPUT_ERROR, `strength: ${TESTED_MESSAGE}`]);
    expect(TESTED_MESSAGE).toBe(
      "Claude can add evidence up to quantitative. Tested evidence comes from a person, so you can't add it: choose assumption, anecdote, qualitative or quantitative.",
    );
    expect(local.store.readLog()).toHaveLength(before.lastSeq);
    expect(snapshotStore(local.store)).toStrictEqual(before);
  });

  it("is refused by the server too, as a person's alone, if a client sends it anyway", async () => {
    const answer = await createLocalApi(local.url).addEvidence(frailtyId(), {
      client: 'claude-code',
      attachedTo: elementIdOf('Reconcile the medicines list'),
      strength: 'tested' as AddEvidenceRequest['strength'],
      summary: SUMMARY,
      source: SOURCE,
    });

    expect(answer).toMatchObject({
      ok: false,
      error: {
        status: 422,
        code: 'INVALID_COMMAND',
        message: 'Claude can add evidence up to quantitative. Tested evidence comes from a person.',
      },
    });
    expect(snapshotStore(local.store)).toStrictEqual(before);
  });

  it('answers a thing the journey does not have with NOT_FOUND in plain words, and writes nothing', async () => {
    const answer = await createLocalApi(local.url).addEvidence(frailtyId(), {
      client: 'claude-code',
      attachedTo: UNKNOWN_ID,
      strength: 'anecdote',
      summary: SUMMARY,
      source: SOURCE,
    });
    if (answer.ok) {
      throw new Error('The server attached evidence to nothing.');
    }

    const result = await evidenceCall({ ...valid(), attachedTo: UNKNOWN_ID });

    expect(answer.error).toMatchObject({ status: 422, code: 'NOT_FOUND' });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(textOf(result)).toBe(answer.error.message);
    expect(textOf(result)).toBe(
      `There is nothing with the id ${UNKNOWN_ID} in "${FRAILTY_NAME}" that evidence can attach to.`,
    );
    expect(snapshotStore(local.store)).toStrictEqual(before);
  });

  it('answers a step of another journey as nothing in this one, and writes nothing', async () => {
    const medicinesStep = Object.values(
      local.store.state().journeys[idOf(local.seed.journeyIds, 'medicines')]?.draft.elements ?? {},
    )[0];
    if (medicinesStep === undefined) {
      throw new Error('The medicines journey has no step.');
    }

    const result = await evidenceCall({ ...valid(), attachedTo: medicinesStep.id });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      `There is nothing with the id ${medicinesStep.id} in "${FRAILTY_NAME}" that evidence can attach to.`,
    );
    expect(snapshotStore(local.store)).toStrictEqual(before);
  });

  it('answers an unknown journey with NOT_FOUND in plain words, and writes nothing', async () => {
    const result = await evidenceCall({ ...valid(), journeyId: UNKNOWN_ID });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      `There is no journey with the id ${UNKNOWN_ID}. Check the id and try again.`,
    );
    expect(snapshotStore(local.store)).toStrictEqual(before);
  });
});

describe('add_evidence input', () => {
  it.each<[string, () => Record<string, unknown>, string[]]>([
    [
      'nothing at all',
      () => ({}),
      [
        'journeyId: Invalid input: expected string, received undefined',
        'attachedTo: Invalid input: expected string, received undefined',
        `strength: ${STRENGTH_MESSAGE}`,
        'summary: Invalid input: expected string, received undefined',
        'source: Invalid input: expected string, received undefined',
      ],
    ],
    [
      'a journey id that is not an id',
      () => ({ ...valid(), journeyId: 'frailty' }),
      ['journeyId: must be a 26-character ULID'],
    ],
    [
      'an attachedTo that is not an id',
      () => ({ ...valid(), attachedTo: 'the pharmacy call' }),
      ['attachedTo: must be a 26-character ULID'],
    ],
    [
      'a strength that is not one',
      () => ({ ...valid(), strength: 'strong' }),
      [`strength: ${STRENGTH_MESSAGE}`],
    ],
    [
      'a strength with the wrong case, which is no strength',
      () => ({ ...valid(), strength: 'Tested' }),
      [`strength: ${STRENGTH_MESSAGE}`],
    ],
    [
      'a summary that is blank',
      () => ({ ...valid(), summary: '   ' }),
      ['summary: must not be blank'],
    ],
    [
      'a summary that is too long',
      () => ({ ...valid(), summary: 'a'.repeat(2001) }),
      ['summary: can be at most 2,000 characters; say only what the evidence shows'],
    ],
    ['a source that is blank', () => ({ ...valid(), source: '' }), ['source: must not be blank']],
    [
      'a source that is too long',
      () => ({ ...valid(), source: 'a'.repeat(501) }),
      ['source: can be at most 500 characters; name the source briefly'],
    ],
    [
      'a key the tool does not take',
      () => ({ ...valid(), addedBy: 'someone' }),
      ['input: Unrecognized key: "addedBy"'],
    ],
  ])(
    'answers %s with every problem in plain words, and writes nothing',
    async (_what, args, issues) => {
      const result = await evidenceCall(args());

      expect(result.isError).toBe(true);
      expect(result.structuredContent).toBeUndefined();
      expect(textOf(result).split('\n')).toStrictEqual([INPUT_ERROR, ...issues]);
      expect(snapshotStore(local.store)).toStrictEqual(before);
    },
  );
});

describe('add_evidence and the MCP rule: Claude adds evidence, and nothing more', () => {
  it('advertises four strengths and no tested one: Claude gives evidence up to quantitative', async () => {
    const { tools } = await connected.client.listTools();
    const evidence = tools.find((tool) => tool.name === 'add_evidence');
    const strength = evidence?.inputSchema.properties?.strength as { enum?: string[] } | undefined;

    expect(strength?.enum).toStrictEqual(['assumption', 'anecdote', 'qualitative', 'quantitative']);
    expect(strength?.enum).not.toContain('tested');
  });

  it('needs no Origin: evidence is one of the three things Claude writes directly, and the log has the one entry', async () => {
    // `createLocalApi` never sends an `Origin`, as the MCP server's client never does.
    const answer = await createLocalApi(local.url).addEvidence(frailtyId(), {
      client: 'claude-code',
      attachedTo: elementIdOf('Reconcile the medicines list'),
      strength: 'qualitative',
      summary: SUMMARY,
      source: SOURCE,
    });

    if (!answer.ok) {
      throw new Error(`The server refused evidence with no Origin: ${answer.error.message}`);
    }
    expectOnlyEvidenceAdded(answer.value.evidence.id, frailtyId());
    expect(answer.value.write.seq).toBe(before.lastSeq + 1);
  });
});

describe('add_evidence with a stand-in server', () => {
  const JOURNEY = '01JABCDEFGHJKMNPQRSTVWXYZ0';
  const TARGET = '01JABCDEFGHJKMNPQRSTVWXYZ1';
  const EVIDENCE = '01JABCDEFGHJKMNPQRSTVWXYZ2';

  /** Evidence added to `JOURNEY`, as the server would answer it. */
  function addedOn(
    sent: [Id, AddEvidenceRequest][],
    strength: Evidence['strength'] = 'anecdote',
  ): LocalApi['addEvidence'] {
    return (journeyId, body) => {
      sent.push([journeyId, body]);
      const answer: AddEvidenceResponse = {
        evidence: {
          id: EVIDENCE,
          attachedTo: body.attachedTo,
          strength,
          summary: body.summary,
          source: body.source,
          addedBy: { kind: 'assistant', client: body.client },
          addedAt: SEED_NOW,
        },
        write: { seq: 1, journeyId },
      };
      return Promise.resolve({ ok: true, value: answer });
    };
  }

  function seededState(): LocalApi['state'] {
    const answer: StateResponse = { seq: 1, state: local.store.state() };
    return () => Promise.resolve({ ok: true, value: answer });
  }

  function seededFlow(): LocalApi['flow'] {
    const answer: FlowResponse = {
      rev: 1,
      proposals: local.store.listProposals(),
      decisions: local.store.listDecisions(),
      investigations: local.store.listInvestigations(),
      narratives: [],
      gapLabels: [],
    };
    return () => Promise.resolve({ ok: true, value: answer });
  }

  async function callWith(api: LocalApi, args: Record<string, unknown>): Promise<CallToolResult> {
    const other = await connectClient(createMcpServer({ api, now: () => SEED_NOW }));
    try {
      return await other.client.callTool({ name: 'add_evidence', arguments: args });
    } finally {
      await other.close();
    }
  }

  it('sends the client and the evidence as written, to the journey it was given, and nothing else', async () => {
    const sent: [Id, AddEvidenceRequest][] = [];
    const api = fakeApi({ addEvidence: addedOn(sent) });

    await callWith(api, {
      journeyId: JOURNEY,
      attachedTo: TARGET,
      strength: 'qualitative',
      summary: ' Spaced out. ',
      source: SOURCE,
    });

    expect(sent).toStrictEqual([
      [
        JOURNEY,
        {
          client: 'claude-code',
          attachedTo: TARGET,
          strength: 'qualitative',
          summary: ' Spaced out. ',
          source: SOURCE,
        },
      ],
    ]);
  });

  it("answers with what the server saved, and 'the item' when the state can't be read after adding", async () => {
    const api = fakeApi({ addEvidence: addedOn([], 'quantitative') });

    const result = await callWith(api, {
      journeyId: JOURNEY,
      attachedTo: TARGET,
      strength: 'anecdote',
      summary: 'S',
      source: 'X',
    });

    // The strength is the one the server saved, which is what the sentence says.
    expect(result.structuredContent).toStrictEqual({
      evidenceId: EVIDENCE,
      journeyId: JOURNEY,
      attachedTo: TARGET,
      strength: 'quantitative',
    });
    expect(UNKNOWN_TARGET).toBe('the item');
    expect(sentenceOf(result)).toBe(
      "Added quantitative evidence to the item. It shows as Claude's.",
    );
  });

  it("names the item when the flow can't be read for something that is not a step or a stage", async () => {
    const api = fakeApi({ addEvidence: addedOn([]), state: seededState() });

    const result = await callWith(api, {
      journeyId: JOURNEY,
      attachedTo: TARGET,
      strength: 'anecdote',
      summary: 'S',
      source: 'X',
    });

    expect(sentenceOf(result)).toBe("Added anecdotal evidence to the item. It shows as Claude's.");
  });

  it('names a step by its title without asking the flow at all', async () => {
    const step = elementIdOf('Reconcile the medicines list');
    // `flow` is left to answer NETWORK: a step never needs it.
    const api = fakeApi({ addEvidence: addedOn([]), state: seededState() });

    const result = await callWith(api, {
      journeyId: frailtyId(),
      attachedTo: step,
      strength: 'anecdote',
      summary: 'S',
      source: 'X',
    });

    expect(sentenceOf(result)).toBe(
      "Added anecdotal evidence to 'Reconcile the medicines list'. It shows as Claude's.",
    );
  });

  it('calls what the server accepted and the flow does not hold a gap', async () => {
    const api = fakeApi({ addEvidence: addedOn([]), state: seededState(), flow: seededFlow() });

    const result = await callWith(api, {
      journeyId: frailtyId(),
      attachedTo: TARGET,
      strength: 'anecdote',
      summary: 'S',
      source: 'X',
    });

    expect(sentenceOf(result)).toBe("Added anecdotal evidence to the gap. It shows as Claude's.");
  });

  it('passes any other server error through as it is', async () => {
    const api = fakeApi({
      addEvidence: () =>
        Promise.resolve({
          ok: false,
          error: { status: 500, code: 'INTERNAL', message: 'The store failed.' },
        }),
    });

    const result = await callWith(api, {
      journeyId: JOURNEY,
      attachedTo: TARGET,
      strength: 'anecdote',
      summary: 'S',
      source: 'X',
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('The store failed.');
  });

  it('says how to start journeymapper when the local server has stopped', async () => {
    const stopped = await startSeededServer();
    const { url } = stopped;
    await stopped.close();

    const result = await callWith(createLocalApi(url), {
      journeyId: JOURNEY,
      attachedTo: TARGET,
      strength: 'anecdote',
      summary: 'S',
      source: 'X',
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      `Can't reach journeymapper at ${url}. Start it in the journeymapper folder with pnpm dev or pnpm start, then try again.`,
    );
  });
});

describe('tools/list', () => {
  it('shows add_evidence with its title, annotations and a described, strict input', async () => {
    const { tools } = await connected.client.listTools();
    const tool = tools.find((candidate) => candidate.name === 'add_evidence');

    expect(tool?.title).toBe('Add evidence');
    expect(tool?.annotations).toStrictEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });
    expect(tool?.description).toContain('real source');
    expect(tool?.description).toContain('Never invent');
    expect(tool?.description).toContain('quantitative');
    expect(tool?.description).toContain('tested evidence comes from a person');
    expect(tool?.description).toContain('evidenceIds');
    expect(tool?.inputSchema).toMatchObject({
      type: 'object',
      required: ['journeyId', 'attachedTo', 'strength', 'summary', 'source'],
      additionalProperties: false,
      properties: {
        journeyId: { type: 'string', description: expect.any(String) as unknown },
        attachedTo: { type: 'string', description: expect.any(String) as unknown },
        strength: { type: 'string', description: expect.any(String) as unknown },
        summary: { type: 'string', maxLength: 2000, description: expect.any(String) as unknown },
        source: { type: 'string', maxLength: 500, description: expect.any(String) as unknown },
      },
    });
  });
});

describe('evidenceSentence', () => {
  it.each([
    [
      'quantitative',
      "'Call the pharmacy'",
      "Added quantitative evidence to 'Call the pharmacy'. It shows as Claude's.",
    ],
    ['qualitative', 'the gap', "Added qualitative evidence to the gap. It shows as Claude's."],
    ['anecdote', 'the proposal', "Added anecdotal evidence to the proposal. It shows as Claude's."],
    [
      'assumption',
      'the stage',
      "Added assumption-level evidence to the stage. It shows as Claude's.",
    ],
    ['tested', 'the decision', "Added tested evidence to the decision. It shows as Claude's."],
  ] as const)('says %s evidence on %s in plain words', (strength, target, sentence) => {
    expect(evidenceSentence(strength, target)).toBe(sentence);
  });
});
