import { audit, emptyRecords, isId, officialVersion } from '@journeymapper/model';
import type {
  AuditFinding,
  Command,
  Id,
  JourneySnapshot,
  JourneyState,
  Version,
  WorkspaceState,
} from '@journeymapper/model';
import {
  deepFreeze,
  FIXED_AT,
  fixedActor,
  fixtureId,
  IDS,
  mustApplyAll,
  SOURCE_IDS,
  sourcedJourneySnapshot,
  STALE_CHECKED_AT,
} from '@journeymapper/model/testing';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLocalApi, networkMessage } from '../api.js';
import { createMcpServer } from '../server.js';
import {
  connectClient,
  createJourneyThroughApi,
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
  auditBody,
  auditSentence,
  SAY_WHICH_JOURNEY_MESSAGE,
  targetNameOf,
} from './audit-blueprint.js';
import type { AuditBlueprintResult, NamedFinding } from './audit-blueprint.js';
import { noVersionMessage } from './get-blueprint-context.js';
import { unknownJourneyMessage } from './lint-blueprint.js';

// `audit_blueprint` (CONTEXT-CONTRACT 3.3): the journey's lint warnings ranked by the model's
// `audit`, with each target named, grouped by tier in the text block, through a real MCP client.
// Against a real seeded local server: the seed's own findings, the draft against the official
// version, the plain errors, the server unreachable, and that every call leaves the blueprint, the
// branches and the decision flow alone (section 6, part 4). Against a workspace held in memory:
// a journey built from the model's fixtures plus commands so that all nine rules fire, in all
// four tiers, with every kind of target.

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
    // Every call in every test leaves the log, the state with every version, the branches and the
    // decision flow exactly as they were.
    expect(before.lastSeq).toBeGreaterThan(0);
    expect(snapshotStore(local.store)).toStrictEqual(before);
    expect(snapshotBranches(local.store)).toStrictEqual(branchesBefore);
    expect(snapshotFlow(local.store)).toStrictEqual(flowBefore);
    expect(local.store.suggestionsRev()).toBe(0);
  } finally {
    await connected.close();
    await local.close();
  }
});

const FRAILTY_NAME = 'Frailty pathway, end to end (demo)';
const UNKNOWN_ID = `01J${'Z'.repeat(23)}`;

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

/** The id of the step with this title in a snapshot. */
function stepId(snapshot: JourneySnapshot, title: string): Id {
  const found = Object.values(snapshot.elements).find((element) => element.title === title);
  if (found === undefined) {
    throw new Error(`The journey has no step "${title}".`);
  }
  return found.id;
}

function stageIdOf(snapshot: JourneySnapshot, name: string): Id {
  const found = Object.values(snapshot.stages).find((stage) => stage.name === name);
  if (found === undefined) {
    throw new Error(`The journey has no stage "${name}".`);
  }
  return found.id;
}

async function auditCall(
  args: Record<string, unknown>,
  client: ConnectedClient = connected,
): Promise<CallToolResult> {
  return await client.client.callTool({ name: 'audit_blueprint', arguments: args });
}

function textOf(result: CallToolResult): string {
  expect(result.content).toHaveLength(1);
  const [block] = result.content;
  if (block?.type !== 'text') {
    throw new Error('Expected one text block.');
  }
  return block.text;
}

/** The structured result of a call that must have succeeded. */
function structuredOf(result: CallToolResult): AuditBlueprintResult {
  expect(result.isError, textOf(result)).toBeFalsy();
  const structured: unknown = result.structuredContent;
  if (typeof structured !== 'object' || structured === null) {
    throw new Error('Expected a structured result.');
  }
  return structured as AuditBlueprintResult;
}

/** A finding as the model gives it: without the name of its target, which this tool adds. */
function modelFinding(finding: NamedFinding): AuditFinding {
  const { targetName, ...model } = finding;
  expect(targetName).not.toBe('');
  return model;
}

/** Changes the frailty draft the way the app does, so it no longer equals version 1. */
async function changeFrailtyDraft(commands: Command[]): Promise<void> {
  const answer = await postAsApp(local, '/api/commands', {
    journeyId: journeyIdOf('frailty'),
    commands,
  });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  before = snapshotStore(local.store);
}

describe('audit_blueprint on the seed', () => {
  it("returns the model's ranked findings for the frailty draft, each with the name of its step and stage", async () => {
    const journeyId = journeyIdOf('frailty');
    const { draft, records } = journeyOf(journeyId);
    const expected = audit(draft, records, SEED_NOW);
    expect(expected.map((finding) => [finding.tier, finding.rule])).toStrictEqual([
      [2, 'handoff-without-link'],
      [2, 'decision-on-weak-evidence'],
      [2, 'step-at-risk'],
      [3, 'source-stale'],
      [3, 'element-not-verified'],
    ]);

    const result = await auditCall({ journeyId });

    const structured = structuredOf(result);
    expect(structured).toStrictEqual({
      journeyId,
      version: 'draft',
      counts: { 1: 0, 2: 3, 3: 2, 4: 0 },
      findings: expected.map((finding, index) => ({
        ...finding,
        targetName: [
          '"Hand over to home care" in Return home',
          '"Decide if they are ready to go home" in Return home',
          '"Visit the same day" in Manage change',
          '"Decide if they are ready to go home" in Return home',
          '"Book transport to the clinic" in Access care',
        ][index],
      })),
    });
    // The findings are the model's, word for word: its message, its fix, its target.
    expect(structured.findings.map(modelFinding)).toStrictEqual(expected);
  });

  it('writes the text block tier by tier, only the tiers that have findings, each finding numbered, with its target and its fix', async () => {
    const journeyId = journeyIdOf('frailty');
    const { draft } = journeyOf(journeyId);
    const handoff = stepId(draft, 'Hand over to home care');
    const decision = stepId(draft, 'Decide if they are ready to go home');
    const sameDay = stepId(draft, 'Visit the same day');
    const transport = stepId(draft, 'Book transport to the clinic');

    const result = await auditCall({ journeyId });

    expect(textOf(result)).toBe(
      [
        `'${FRAILTY_NAME}' has 5 audit findings: 3 in tier 2, 2 in tier 3.`,
        '',
        'Tier 2: Ownership and hand-offs (3)',
        '',
        '1. The handoff "Hand over to home care" doesn\'t lead to anything. Link it to the element that receives it.',
        `   About: the step "Hand over to home care" in Return home (element ${handoff})`,
        '   Fix: Link the handoff to the step that receives it.',
        '',
        '2. "Decide if they are ready to go home" is a decision backed only by anecdote. Add stronger evidence or test it.',
        `   About: the step "Decide if they are ready to go home" in Return home (element ${decision})`,
        '   Fix: Add stronger evidence, or test the decision.',
        '',
        '3. "Visit the same day" is at risk.',
        `   About: the step "Visit the same day" in Manage change (element ${sameDay})`,
        '   Fix: Find out why, and open an investigation if it needs one.',
        '',
        'Tier 3: Freshness (2)',
        '',
        '4. The source "Local hospital discharge policy" on "Decide if they are ready to go home" hasn\'t been checked for 150 days. Check that it still holds, then mark it as checked.',
        `   About: the step "Decide if they are ready to go home" in Return home (element ${decision})`,
        '   Fix: Check the source still holds, then mark it as checked.',
        '',
        '5. "Book transport to the clinic" hasn\'t been verified for 120 days. Ask its owner to confirm it still holds.',
        `   About: the step "Book transport to the clinic" in Access care (element ${transport})`,
        '   Fix: Ask the owner to confirm the step still holds.',
      ].join('\n'),
    );
  });

  it('says so, in a sentence, when a journey has nothing to fix', async () => {
    const journeyId = journeyIdOf('medicines');

    const result = await auditCall({ journeyId });

    expect(structuredOf(result)).toStrictEqual({
      journeyId,
      version: 'draft',
      counts: { 1: 0, 2: 0, 3: 0, 4: 0 },
      findings: [],
    });
    expect(textOf(result)).toBe("'Medication reconciliation (demo)' has no audit findings.");
  });

  it("counts to the MCP process's clock, as lint does", async () => {
    const journeyId = journeyIdOf('medicines');
    const later = '2027-06-17T12:00:00.000Z';
    const laterClient = await connectClient(
      createMcpServer({ api: createLocalApi(local.url), now: () => later }),
    );
    try {
      const now = structuredOf(await auditCall({ journeyId }));
      const result = await auditCall({ journeyId }, laterClient);

      const { draft, records } = journeyOf(journeyId);
      const expected = audit(draft, records, later);
      expect(expected.length).toBeGreaterThan(0);
      expect(now.findings).toHaveLength(0);
      expect(structuredOf(result).findings.map((finding) => finding.message)).toStrictEqual(
        expected.map((finding) => finding.message),
      );
      expect(structuredOf(result).counts[3]).toBe(expected.length);
    } finally {
      await laterClient.close();
    }
  });
});

describe('audit_blueprint, the draft and the official version', () => {
  it("audits the official version as it was released when 'official' is asked for, and the draft by default", async () => {
    const journeyId = journeyIdOf('frailty');
    const { draft } = journeyOf(journeyId);
    // The draft moves on: a stage loses its intended outcome and a hard limit applies to nothing.
    await changeFrailtyDraft([
      { type: 'setIntendedOutcome', stageId: stageIdOf(draft, 'Return home'), intendedOutcome: '' },
      {
        type: 'addHardLimit',
        hardLimit: { id: fixtureId(900), text: 'Nobody goes home alone.', appliesTo: [] },
      },
    ]);
    const moved = journeyOf(journeyId);
    const official = officialVersion(local.store.state(), journeyId);
    if (official === undefined) {
      throw new Error('The seed has no official version of the frailty journey.');
    }

    const fromDraft = await auditCall({ journeyId });
    const fromDraftExplicit = await auditCall({ journeyId, version: 'draft' });
    const fromOfficial = await auditCall({ journeyId, version: 'official' });

    expect(structuredOf(fromDraftExplicit)).toStrictEqual(structuredOf(fromDraft));
    expect(structuredOf(fromDraft).version).toBe('draft');
    expect(structuredOf(fromDraft).counts).toStrictEqual({ 1: 1, 2: 3, 3: 2, 4: 1 });
    expect(structuredOf(fromDraft).findings.map((finding) => finding.rule)).toStrictEqual(
      audit(moved.draft, moved.records, SEED_NOW).map((finding) => finding.rule),
    );
    expect(structuredOf(fromDraft).findings[0]).toMatchObject({
      tier: 1,
      rule: 'hard-limit-unattached',
      target: { kind: 'hardLimit', id: fixtureId(900) },
      targetName: 'Nobody goes home alone.',
    });
    expect(structuredOf(fromDraft).findings.at(-1)).toMatchObject({
      tier: 4,
      rule: 'stage-without-intended-outcome',
      target: { kind: 'stage', id: stageIdOf(draft, 'Return home') },
      targetName: 'Return home',
    });

    // The official version is version 1 as released: the seed's five findings and no more.
    expect(official.number).toBe(1);
    expect(structuredOf(fromOfficial)).toStrictEqual({
      journeyId,
      version: 'official',
      counts: { 1: 0, 2: 3, 3: 2, 4: 0 },
      findings: audit(official.snapshot, moved.records, SEED_NOW).map((finding) => ({
        ...finding,
        targetName: targetNameOf(official.snapshot, finding.target),
      })),
    });
    expect(textOf(fromOfficial).split('\n')[0]).toBe(
      `'${FRAILTY_NAME}', official version 1, has 5 audit findings: 3 in tier 2, 2 in tier 3.`,
    );
    expect(textOf(fromDraft).split('\n')[0]).toBe(
      `'${FRAILTY_NAME}' has 7 audit findings: 1 in tier 1, 3 in tier 2, 2 in tier 3, 1 in tier 4.`,
    );
  });

  it('says in plain words that a journey with no official version has none, and still audits its draft', async () => {
    const journeyId = await createJourneyThroughApi(local, 'A journey with no version');
    before = snapshotStore(local.store);

    const official = await auditCall({ journeyId, version: 'official' });
    const draft = await auditCall({ journeyId });

    expect(official.isError).toBe(true);
    expect(official.structuredContent).toBeUndefined();
    expect(textOf(official)).toBe(noVersionMessage('A journey with no version'));
    expect(textOf(official)).toBe(
      '"A journey with no version" has no official version yet. Ask the person to release version 1 in My step.',
    );
    expect(structuredOf(draft)).toStrictEqual({
      journeyId,
      version: 'draft',
      counts: { 1: 0, 2: 0, 3: 0, 4: 0 },
      findings: [],
    });
  });
});

describe('audit_blueprint answers in plain words', () => {
  it('names the journey that is not there', async () => {
    expect(isId(UNKNOWN_ID)).toBe(true);

    const result = await auditCall({ journeyId: UNKNOWN_ID });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(textOf(result)).toBe(
      `There is no journey with the id ${UNKNOWN_ID}. Call list_journeys to see the journeys and their ids.`,
    );
    expect(textOf(result)).toBe(unknownJourneyMessage(UNKNOWN_ID));
    // The official version of a journey that isn't there is the same plain error.
    const official = await auditCall({ journeyId: UNKNOWN_ID, version: 'official' });
    expect(textOf(official)).toBe(unknownJourneyMessage(UNKNOWN_ID));
  });

  it('answers a service id with the same error, as it is not a journey', async () => {
    const result = await auditCall({ journeyId: local.seed.serviceId });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(unknownJourneyMessage(local.seed.serviceId));
  });

  it('asks which journey when none is given and there is more than one', async () => {
    const result = await auditCall({});

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(SAY_WHICH_JOURNEY_MESSAGE);
    expect(textOf(result)).toBe(
      'Say which journey to audit: give journeyId. Call list_journeys to see the journeys and their ids.',
    );
  });

  it('audits the only journey when none is given and there is just one', async () => {
    const { draft, records } = journeyOf(journeyIdOf('frailty'));
    const state: WorkspaceState = {
      services: {},
      journeys: { [draft.journey.id]: { draft, records } },
      versions: {},
    };
    const single = await connectClient(
      createMcpServer({
        api: fakeApi({ state: () => Promise.resolve({ ok: true, value: { seq: 1, state } }) }),
        now: () => SEED_NOW,
      }),
    );
    try {
      const result = await auditCall({}, single);

      expect(structuredOf(result).journeyId).toBe(draft.journey.id);
      expect(structuredOf(result).counts).toStrictEqual({ 1: 0, 2: 3, 3: 2, 4: 0 });
    } finally {
      await single.close();
    }
  });

  it.each([
    ['a word', { journeyId: 'frailty' }, 'journeyId: must be a 26-character ULID'],
    ['a number', { journeyId: 42 }, 'journeyId: Invalid input: expected string, received number'],
    ['an unknown version', { version: 'latest' }, 'version: must be draft or official'],
    ['an unknown key', { depth: 2 }, 'input: Unrecognized key: "depth"'],
  ])('answers %s with a plain error listing the problem', async (_what, args, issue) => {
    const result = await auditCall(args);

    expect(result.isError).toBe(true);
    expect(textOf(result).split('\n')).toStrictEqual([
      "The input for audit_blueprint isn't valid, so nothing was done. Fix it and call audit_blueprint again.",
      issue,
    ]);
  });

  it('says how to start journeymapper when the local server has stopped', async () => {
    const stopped = await startSeededServer();
    const { url } = stopped;
    await stopped.close();
    const offline = await connectClient(
      createMcpServer({ api: createLocalApi(url), now: () => SEED_NOW }),
    );
    try {
      const result = await auditCall({ journeyId: journeyIdOf('frailty') }, offline);

      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(networkMessage(url));
    } finally {
      await offline.close();
    }
  });

  it('is listed as a read-only tool with its title and described input', async () => {
    const { tools } = await connected.client.listTools();
    const tool = tools.find((candidate) => candidate.name === 'audit_blueprint');

    expect(tool?.title).toBe('Audit a journey');
    expect(tool?.annotations).toStrictEqual({ readOnlyHint: true, openWorldHint: false });
    expect(tool?.inputSchema).toMatchObject({
      type: 'object',
      additionalProperties: false,
      properties: {
        journeyId: { type: 'string', description: expect.any(String) as unknown },
        version: { enum: ['draft', 'official'], description: expect.any(String) as unknown },
      },
    });
    expect(tool?.inputSchema.required ?? []).not.toContain('journeyId');
    for (const tier of [
      'Agents and hard limits',
      'Ownership and hand-offs',
      'Freshness',
      'Tidiness',
    ]) {
      expect(tool?.description, tier).toContain(tier);
    }
    expect(tool?.description).toContain('It only reads: nothing changes.');
  });
});

// --- A journey that triggers all nine rules ----------------------------------------------------

const staleFreshness = { verifiedAt: STALE_CHECKED_AT, verifiedBy: fixedActor };
const NOWHERE_LIMIT = fixtureId(701);
const UNKNOWN_LIMIT = fixtureId(700);
const ASSESS_LIMIT = fixtureId(702);

/**
 * The model's sourced fixture journey, changed so that every one of the nine rules fires, most of
 * them more than once (the audit's own test does the same, and checks the model's order):
 *
 *   Arrive   (blank outcome)  Arrive on the ward (stale), Admission check (stale)
 *   Assess                    Ready to go home? (decision, stale source), Book transport
 *                             (handoff, delegated agent, no owner, no link),
 *                             Draft the discharge letter (autonomous agent, no escalation)
 *   Go home  (blank outcome)  Leave the ward (no owner, stale source)
 *
 * Two hard limits apply to nothing, and a third applies to the Assess stage, which puts a hard
 * limit over the two agents there.
 */
const everyRuleCommands: Command[] = [
  { type: 'setIntendedOutcome', stageId: IDS.stages.arrive, intendedOutcome: '' },
  { type: 'setIntendedOutcome', stageId: IDS.stages.goHome, intendedOutcome: '  ' },
  { type: 'verifyElement', elementId: IDS.elements.admissionCheck, freshness: staleFreshness },
  { type: 'verifyElement', elementId: IDS.elements.arriveOnWard, freshness: staleFreshness },
  { type: 'unlinkElements', linkId: IDS.links.transportToLeave },
  {
    type: 'bindAgent',
    elementId: IDS.elements.bookTransport,
    binding: {
      agentName: 'Transport booker',
      authority: 'delegated',
      escalatesTo: '',
      accountableRole: 'Discharge coordinator',
    },
  },
  {
    type: 'bindAgent',
    elementId: IDS.elements.draftLetter,
    binding: {
      agentName: 'Discharge letter drafter',
      authority: 'autonomous',
      escalatesTo: ' ',
      accountableRole: 'Consultant',
    },
  },
  {
    type: 'addHardLimit',
    hardLimit: { id: NOWHERE_LIMIT, text: 'Nobody goes home on a Friday night.', appliesTo: [] },
  },
  {
    type: 'addHardLimit',
    hardLimit: {
      id: UNKNOWN_LIMIT,
      text: 'Records are shared\n  only with consent.',
      appliesTo: [fixtureId(999)],
    },
  },
  {
    type: 'addHardLimit',
    hardLimit: {
      id: ASSESS_LIMIT,
      text: 'Nothing is booked without a named carer.',
      appliesTo: [IDS.stages.assess],
    },
  },
  {
    type: 'updateSource',
    sourceId: SOURCE_IDS.dischargePolicy,
    patch: { freshness: staleFreshness },
  },
];

const everyRuleSnapshot: JourneySnapshot = deepFreeze(
  mustApplyAll(sourcedJourneySnapshot, everyRuleCommands),
);

/** A workspace holding that journey as its draft and the plain sourced journey as version 1. */
function workspaceWithEveryRule(): WorkspaceState {
  const release: Version = {
    id: fixtureId(950),
    journeyId: IDS.journey,
    number: 1,
    snapshot: sourcedJourneySnapshot,
    note: 'Released with the sources.',
    releasedAt: FIXED_AT,
  };
  return {
    services: {},
    journeys: { [IDS.journey]: { draft: everyRuleSnapshot, records: emptyRecords() } },
    versions: { [release.id]: release },
  };
}

async function connectToWorkspace(state: WorkspaceState): Promise<ConnectedClient> {
  return await connectClient(
    createMcpServer({
      api: fakeApi({ state: () => Promise.resolve({ ok: true, value: { seq: 1, state } }) }),
      now: () => FIXED_AT,
    }),
  );
}

describe('audit_blueprint on a journey that triggers all nine rules', () => {
  const NAMES = {
    bookTransport: '"Book transport" in Assess',
    draftLetter: '"Draft the discharge letter" in Assess',
    leaveWard: '"Leave the ward" in Go home',
    assessFrailty: '"Ready to go home?" in Assess',
    arriveOnWard: '"Arrive on the ward" in Arrive',
    admissionCheck: '"Admission check" in Arrive',
  };

  /** Each finding the audit must give for it: its tier, rule, the kind of its target and its name. */
  const EXPECTED = [
    [1, 'agent-without-escalation', 'element', NAMES.bookTransport],
    [1, 'agent-without-escalation', 'element', NAMES.draftLetter],
    [1, 'agent-free-under-hard-limit', 'element', NAMES.bookTransport],
    [1, 'agent-free-under-hard-limit', 'element', NAMES.draftLetter],
    [1, 'hard-limit-unattached', 'hardLimit', 'Nobody goes home on a Friday night.'],
    [1, 'hard-limit-unattached', 'hardLimit', 'Records are shared only with consent.'],
    [2, 'element-without-owner', 'element', NAMES.bookTransport],
    [2, 'element-without-owner', 'element', NAMES.leaveWard],
    [2, 'handoff-without-link', 'element', NAMES.bookTransport],
    [2, 'decision-on-weak-evidence', 'element', NAMES.assessFrailty],
    [3, 'source-stale', 'element', NAMES.assessFrailty],
    [3, 'source-stale', 'element', NAMES.leaveWard],
    [3, 'element-not-verified', 'element', NAMES.arriveOnWard],
    [3, 'element-not-verified', 'element', NAMES.admissionCheck],
    [4, 'stage-without-intended-outcome', 'stage', 'Arrive'],
    [4, 'stage-without-intended-outcome', 'stage', 'Go home'],
  ] as const;

  it('gives a finding in every tier, from all nine rules, in the model’s order, each with the name of what it is about', async () => {
    const state = workspaceWithEveryRule();
    const client = await connectToWorkspace(state);
    try {
      const result = await auditCall({ journeyId: IDS.journey }, client);

      const structured = structuredOf(result);
      expect(
        structured.findings.map((finding) => [
          finding.tier,
          finding.rule,
          finding.target.kind,
          finding.targetName,
        ]),
      ).toStrictEqual(EXPECTED.map((row) => [...row]));
      expect(structured.counts).toStrictEqual({ 1: 6, 2: 4, 3: 4, 4: 2 });
      expect(new Set(structured.findings.map((finding) => finding.rule)).size).toBe(9);
      expect(new Set(structured.findings.map((finding) => finding.tier))).toStrictEqual(
        new Set([1, 2, 3, 4]),
      );
      // The model's own ranking, with the names added: no finding is lost, changed or reordered.
      expect(structured.findings.map(modelFinding)).toStrictEqual(
        audit(everyRuleSnapshot, emptyRecords(), FIXED_AT),
      );
      expect(structured.findings.every((finding) => isId(finding.target.id))).toBe(true);
      // Nothing about the workspace changed.
      expect(state).toStrictEqual(workspaceWithEveryRule());
    } finally {
      await client.close();
    }
  });

  it('groups the text block by the four tiers, in order, numbering the findings from 1 across them', async () => {
    const client = await connectToWorkspace(workspaceWithEveryRule());
    try {
      const text = textOf(await auditCall({ journeyId: IDS.journey }, client));

      const lines = text.split('\n');
      expect(lines[0]).toBe(
        "'Hospital discharge' has 16 audit findings: 6 in tier 1, 4 in tier 2, 4 in tier 3, 2 in tier 4.",
      );
      expect(lines.filter((line) => line.startsWith('Tier '))).toStrictEqual([
        'Tier 1: Agents and hard limits (6)',
        'Tier 2: Ownership and hand-offs (4)',
        'Tier 3: Freshness (4)',
        'Tier 4: Tidiness (2)',
      ]);
      expect(
        lines.filter((line) => /^\d+\. /u.test(line)).map((line) => /^\d+/u.exec(line)?.[0]),
      ).toStrictEqual(Array.from({ length: 16 }, (_unused, index) => String(index + 1)));
      // Each tier's heading comes after the last finding of the tier above it and before its own
      // first: tier 1 holds findings 1 to 6, tier 2 7 to 10, tier 3 11 to 14 and tier 4 15 and 16.
      const row = (number: number): number =>
        lines.findIndex((line) => line.startsWith(`${number}. `));
      const headings = lines.flatMap((line, index) => (line.startsWith('Tier ') ? [index] : []));
      expect(headings).toHaveLength(4);
      [0, 6, 10, 14].forEach((already, tier) => {
        const heading = headings[tier] ?? -1;
        expect(heading, `tier ${tier + 1}`).toBeGreaterThan(already === 0 ? -1 : row(already));
        expect(heading, `tier ${tier + 1}`).toBeLessThan(row(already + 1));
      });
      // A step, a hard limit and a stage are each named in the text, with their fix. A hard
      // limit's text is on one line, although it was written on two.
      expect(text).toContain(
        [
          '5. The hard limit "Nobody goes home on a Friday night." applies to nothing in this journey. Attach it to the stages or elements it governs.',
          `   About: the hard limit "Nobody goes home on a Friday night." (hardLimit ${NOWHERE_LIMIT})`,
          '   Fix: Attach the hard limit to the stages or steps it governs.',
        ].join('\n'),
      );
      expect(text).toContain(
        [
          '6. The hard limit "Records are shared only with consent." applies to nothing in this journey. Attach it to the stages or elements it governs.',
          `   About: the hard limit "Records are shared only with consent." (hardLimit ${UNKNOWN_LIMIT})`,
          '   Fix: Attach the hard limit to the stages or steps it governs.',
        ].join('\n'),
      );
      // From the tenth finding on the lines under it are indented by the width of its number.
      expect(text).toContain(
        [
          '15. The stage "Arrive" has no intended outcome. Say what this stage should achieve.',
          `    About: the stage "Arrive" (stage ${IDS.stages.arrive})`,
          '    Fix: Say what the stage should achieve.',
        ].join('\n'),
      );
      expect(text).toContain(
        [
          '1. The agent on "Book transport" has no escalation. Say who it hands over to when it can\'t carry on.',
          `   About: the step "Book transport" in Assess (element ${IDS.elements.bookTransport})`,
          '   Fix: Name the role the agent escalates to.',
        ].join('\n'),
      );
      expect(text).toContain('   Fix: Check the source still holds, then mark it as checked.');
      expect(text).toContain(
        '   Fix: Check the agent stays within the hard limit, or lower its authority.',
      );
    } finally {
      await client.close();
    }
  });

  it('audits the official version of that workspace, which is the plain sourced journey', async () => {
    const state = workspaceWithEveryRule();
    const client = await connectToWorkspace(state);
    try {
      const official = await auditCall({ journeyId: IDS.journey, version: 'official' }, client);
      const draft = await auditCall({ journeyId: IDS.journey }, client);

      const expected = audit(sourcedJourneySnapshot, emptyRecords(), FIXED_AT);
      expect(expected.length).toBeGreaterThan(0);
      expect(expected.length).toBeLessThan(structuredOf(draft).findings.length);
      expect(structuredOf(official).version).toBe('official');
      expect(structuredOf(official).findings.map(modelFinding)).toStrictEqual(expected);
      expect(structuredOf(official).counts).not.toStrictEqual(structuredOf(draft).counts);
      expect(textOf(official).split('\n')[0]).toContain(', official version 1, has ');
    } finally {
      await client.close();
    }
  });
});

// --- The helpers -------------------------------------------------------------------------------

describe('auditSentence', () => {
  const counts = (one: number, two: number, three: number, four: number) =>
    ({ 1: one, 2: two, 3: three, 4: four }) as const;

  it.each([
    [counts(0, 0, 0, 0), undefined, "'Hospital discharge' has no audit findings."],
    [counts(0, 0, 1, 0), undefined, "'Hospital discharge' has 1 audit finding: 1 in tier 3."],
    [
      counts(2, 0, 3, 1),
      undefined,
      "'Hospital discharge' has 6 audit findings: 2 in tier 1, 3 in tier 3, 1 in tier 4.",
    ],
    [
      counts(0, 2, 0, 0),
      2,
      "'Hospital discharge', official version 2, has 2 audit findings: 2 in tier 2.",
    ],
    [counts(0, 0, 0, 0), 2, "'Hospital discharge', official version 2, has no audit findings."],
  ])('says %j in plain words', (tiers, number, sentence) => {
    expect(auditSentence('Hospital discharge', tiers, number)).toBe(sentence);
  });
});

describe('auditBody', () => {
  const finding = (tier: 1 | 2, id: string): NamedFinding => ({
    tier,
    tierName: tier === 1 ? 'Agents and hard limits' : 'Ownership and hand-offs',
    rule: tier === 1 ? 'hard-limit-unattached' : 'element-without-owner',
    message: `Message ${id}.`,
    fix: `Fix ${id}.`,
    target: { kind: tier === 1 ? 'hardLimit' : 'stage', id },
    targetName: `Name ${id}`,
  });

  it('is empty without findings', () => {
    expect(auditBody([])).toBe('');
  });

  it('leaves out a tier with no findings and numbers the rest from 1', () => {
    expect(auditBody([finding(2, 'A'), finding(2, 'B')])).toBe(
      [
        'Tier 2: Ownership and hand-offs (2)',
        '',
        '1. Message A.',
        '   About: the stage "Name A" (stage A)',
        '   Fix: Fix A.',
        '',
        '2. Message B.',
        '   About: the stage "Name B" (stage B)',
        '   Fix: Fix B.',
      ].join('\n'),
    );
  });

  it('puts tier 1 first whatever order it is given', () => {
    const body = auditBody([finding(2, 'A'), finding(1, 'B')]);
    expect(body.indexOf('Tier 1:')).toBeLessThan(body.indexOf('Tier 2:'));
    expect(body).toContain('1. Message B.');
    expect(body).toContain('2. Message A.');
  });
});

describe('targetNameOf', () => {
  it('names a step with its stage, a stage by its name and a hard limit by its text, each on one line', () => {
    expect(targetNameOf(everyRuleSnapshot, { kind: 'element', id: IDS.elements.leaveWard })).toBe(
      '"Leave the ward" in Go home',
    );
    expect(targetNameOf(everyRuleSnapshot, { kind: 'stage', id: IDS.stages.assess })).toBe(
      'Assess',
    );
    expect(targetNameOf(everyRuleSnapshot, { kind: 'hardLimit', id: UNKNOWN_LIMIT })).toBe(
      'Records are shared only with consent.',
    );
  });

  it('falls back to the kind and the id for a target the snapshot does not hold, and to the title for a step with no stage', () => {
    const missing = fixtureId(998);
    for (const kind of ['element', 'stage', 'hardLimit'] as const) {
      expect(targetNameOf(everyRuleSnapshot, { kind, id: missing })).toBe(`${kind} ${missing}`);
    }
    const orphan: JourneySnapshot = {
      ...everyRuleSnapshot,
      stages: {},
    };
    expect(targetNameOf(orphan, { kind: 'element', id: IDS.elements.leaveWard })).toBe(
      '"Leave the ward"',
    );
  });

  it('never reads a name from the prototype chain', () => {
    expect(targetNameOf(everyRuleSnapshot, { kind: 'stage', id: 'constructor' })).toBe(
      'stage constructor',
    );
  });
});
