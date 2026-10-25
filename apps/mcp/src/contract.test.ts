import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import {
  applyAll,
  blueprintContext,
  boardData,
  checkInvariants,
  elementDetail,
  emptySnapshot,
  journeyBrief,
  previewSuggestion,
  stageBrief,
} from '@journeymapper/model';
import type { Id, JourneyList, JourneySnapshot, Proposal, Suggestion } from '@journeymapper/model';
import { fixtureId } from '@journeymapper/model/testing';
import { describeKit } from '@journeymapper/scenes/recipe';
import { McpServer } from '@modelcontextprotocol/server';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { createLocalApi } from './api.js';
import { MODELLING_GUIDE } from './content/guide.js';
import { fenced } from './content/rules.js';
import { toolResult } from './format.js';
import { createMcpServer, registerToolDefinition, runTool } from './server.js';
import {
  connectClient,
  createJourneyThroughApi,
  postAsApp,
  postWithoutOrigin,
  readCommandsFixture,
  readFixture,
  SEED_NOW,
  snapshotBranches,
  snapshotFlow,
  snapshotStore,
  startSeededServer,
} from './testing.js';
import type {
  BranchesSnapshot,
  ConnectedClient,
  FlowSnapshot,
  SeededServer,
  StoreSnapshot,
} from './testing.js';
import { TESTED_MESSAGE } from './tools/add-evidence.js';
import { auditBody } from './tools/audit-blueprint.js';
import type { AuditBlueprintResult } from './tools/audit-blueprint.js';
import { unknownDecisionMessage } from './tools/get-decision.js';
import { unknownStepMessage } from './tools/get-picture.js';
import { TOOLS } from './tools/index.js';
import type { ToolDefinition } from './tools/index.js';
import { unknownJourneyMessage } from './tools/lint-blueprint.js';
import type { ListGapsResult } from './tools/list-gaps.js';
import { ONE_BRANCH_MESSAGE } from './tools/record-branch.js';
import { ONE_TARGET_MESSAGE } from './tools/suggest-changes.js';

// The MCP contract tests (MCP-CONTRACT 9, BRANCH-CONTRACT 5, DECISION-CONTRACT 5.1 and 5.2), each
// against a fresh seeded local server through a real MCP client: every tool with valid input,
// invalid input and a refusal in plain words, with the MCP rule checked after every single call
// (section 6, part 4, as DECISION-CONTRACT 5.1 extends it): a read tool leaves the log, the state,
// the branches and the decision flow exactly as they were; `suggest_changes` moves the suggestions
// table only, `record_branch` the branches table only, `propose_change` the proposals table and
// its branches' status only, `label_gaps` and `set_board_narrative` their own tables only, and
// `add_evidence` appends exactly one entry by the assistant. The fixtures and the guide's worked
// example filed through `suggest_changes`; the pharmacy proposal fixture filed through
// `propose_change` from the three branches behind the seed's gap, read back with `get_decision` and
// first in `list_open_decisions`; the `map_document` and `draft_proposal` prompts followed end to
// end with no model, the tests playing Claude's part; the routes only the app may call refusing
// the MCP client; and section 6, part 1: only `api.ts` calls `fetch`, and it knows exactly seventeen
// requests. Last, that a tool's `advertisedSchema` is what `tools/list` shows while its
// `inputSchema` is what gets checked, and that no advertised schema passes 60 KB.

let local: SeededServer;
let connected: ConnectedClient;
/** The seed's gaps as `list_gaps` gives them, most branches first: what `label_gaps` needs. */
let seedGaps: { id: Id; title: string; branchIds: Id[] }[];

beforeEach(async () => {
  local = await startSeededServer();
  connected = await connectClient(
    createMcpServer({ api: createLocalApi(local.url), now: () => SEED_NOW }),
  );
  const listed = await connected.client.callTool({
    name: 'list_gaps',
    arguments: { journeyId: local.seed.journeyIds.frailty },
  });
  seedGaps = (listed.structuredContent as ListGapsResult).gaps.map((view) => ({
    id: view.gap.id,
    title: view.title,
    branchIds: view.gap.branchIds,
  }));
});

afterEach(async () => {
  await connected.close();
  await local.close();
});

const UNKNOWN_ID = `01J${'Z'.repeat(23)}`;
/** A picture id and a render key: 64 lower-case hex characters. */
const HASH = 'ab'.repeat(32);
const FRAILTY_NAME = 'Frailty pathway, end to end (demo)';

/** `text` as a pattern that matches exactly it. */
function literally(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function frailtyId(): Id {
  const id = local.seed.journeyIds.frailty;
  if (id === undefined) {
    throw new Error('The seed has no frailty journey.');
  }
  return id;
}

function frailtyDraft(): JourneySnapshot {
  const draft = local.store.getJourney(frailtyId())?.draft;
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

function textOf(result: CallToolResult): string {
  expect(result.content).toHaveLength(1);
  const [block] = result.content;
  if (block?.type !== 'text') {
    throw new Error('Expected one text block.');
  }
  return block.text;
}

/**
 * Calls a tool through the MCP client and checks that the call left the log's last seq and the
 * whole state exactly as they were (MCP-CONTRACT section 6, part 4).
 */
async function callChecked(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
  const before = snapshotStore(local.store);
  expect(before.lastSeq).toBeGreaterThan(0);
  const result = await connected.client.callTool({ name, arguments: args });
  expect(snapshotStore(local.store), `${name} changed the blueprint`).toStrictEqual(before);
  return result;
}

/** Every table a tool call may move, as it is now. */
interface Tables {
  store: StoreSnapshot;
  branches: BranchesSnapshot;
  flow: FlowSnapshot;
  suggestions: Suggestion[];
}

function snapshotTables(): Tables {
  return {
    store: snapshotStore(local.store),
    branches: snapshotBranches(local.store),
    flow: snapshotFlow(local.store),
    suggestions: structuredClone(local.store.listSuggestions()),
  };
}

/** What a call can move: the log, the state, and each table the MCP rule names (5.1). */
type Moved =
  | 'log'
  | 'state'
  | 'branches'
  | 'suggestions'
  | 'proposals'
  | 'decisions'
  | 'investigations'
  | 'narratives'
  | 'labels';

/** The tables that differ between two takes, in a fixed order. */
function movedBetween(a: Tables, b: Tables): Moved[] {
  const differs: [Moved, boolean][] = [
    ['log', a.store.lastSeq !== b.store.lastSeq],
    ['state', !isDeepStrictEqual(a.store.state, b.store.state)],
    ['branches', !isDeepStrictEqual(a.branches, b.branches)],
    ['suggestions', !isDeepStrictEqual(a.suggestions, b.suggestions)],
    ['proposals', !isDeepStrictEqual(a.flow.proposals, b.flow.proposals)],
    ['decisions', !isDeepStrictEqual(a.flow.decisions, b.flow.decisions)],
    ['investigations', !isDeepStrictEqual(a.flow.investigations, b.flow.investigations)],
    ['narratives', !isDeepStrictEqual(a.flow.narratives, b.flow.narratives)],
    ['labels', !isDeepStrictEqual(a.flow.gapLabels, b.flow.gapLabels)],
  ];
  return differs.flatMap(([name, changed]) => (changed ? [name] : []));
}

/**
 * Calls a tool through the MCP client and says which tables the call moved (DECISION-CONTRACT
 * 5.1): the rule is that each tool moves exactly the ones it is allowed to, and no more.
 */
async function callMoving(
  name: string,
  args: Record<string, unknown>,
): Promise<{ result: CallToolResult; moved: Moved[] }> {
  const before = snapshotTables();
  expect(before.store.lastSeq).toBeGreaterThan(0);
  const result = await connected.client.callTool({ name, arguments: args });
  return { result, moved: movedBetween(before, snapshotTables()) };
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

// --- Every tool --------------------------------------------------------------------------------

const ACCOUNT = readCommandsFixture('account-commands.json');
const BRANCH = readCommandsFixture('account-branch-commands.json');
const PROPOSAL = readCommandsFixture('proposal-pharmacy-commands.json');

/** The seed's pharmacy gap: the one three shared branches make, and the first `list_gaps` gives. */
function pharmacyGap(): { id: Id; title: string; branchIds: Id[] } {
  const gap = seedGaps.find((found) => found.title === 'Call the pharmacy about medicines');
  if (gap === undefined) {
    throw new Error('The seed has no pharmacy gap.');
  }
  return gap;
}

/** The pharmacy proposal as Claude files it: the fixture's commands, from the gap's three branches. */
function pharmacyProposalCall(): Record<string, unknown> {
  return {
    journeyId: frailtyId(),
    title: 'Call the pharmacy when the medicines at home do not match the list',
    rationale:
      'The community nurse, the home care worker and the GP each say they ring the pharmacy ' +
      'before the home care visits start. This adds the step once.',
    source: { kind: 'branches', branchIds: pharmacyGap().branchIds },
    commands: PROPOSAL.commands,
  };
}

function pendingAccountId(): Id {
  const id = local.seed.branchIds['pending-account'];
  if (id === undefined) {
    throw new Error('The seed has no pending account.');
  }
  return id;
}

/** One tool's three calls: valid input, invalid input, and input the model or server refuses. */
interface ToolCase {
  valid: () => Record<string, unknown>;
  /** The sentence the valid call answers with, or a pattern for it. */
  sentence: () => string | RegExp;
  /**
   * What follows the sentence and the blank line in the text block, from the structured result:
   * the result as JSON with two-space indents unless a tool writes its text another way.
   */
  body?: (structured: Record<string, unknown>) => string;
  /** Lines of words between the sentence and the blank line, for a tool that writes more than one. */
  summaryLines?: number;
  invalid: Record<string, unknown>;
  /** Every input problem the invalid call is told about, one per line. */
  issues: string[];
  /** Well-formed input naming something that doesn't exist, and the plain error it gets. */
  refused?: () => { args: Record<string, unknown>; message: string };
  /**
   * Which tables the valid call moves (DECISION-CONTRACT 5.1); none for a tool that only reads.
   * An invalid or refused call moves nothing at all.
   */
  moves?: Moved[];
}

const TOOL_CASES: Record<string, ToolCase> = {
  list_journeys: {
    valid: () => ({}),
    sentence: () => '1 service, 2 journeys.',
    invalid: { depth: 2 },
    issues: ['input: Unrecognized key: "depth"'],
  },
  get_blueprint_context: {
    valid: () => ({ depth: 2, journeyId: frailtyId() }),
    sentence: () => `'${FRAILTY_NAME}' at depth 2: 5 stages, 6 lanes, 28 elements.`,
    invalid: { depth: 7 },
    issues: ['depth: must be 0, 1, 2, 3 or 4'],
    refused: () => {
      const result = blueprintContext(
        local.store.state(),
        { depth: 1, journeyId: UNKNOWN_ID },
        SEED_NOW,
      );
      if (result.ok) {
        throw new Error('The model found the unknown journey.');
      }
      return { args: { depth: 1, journeyId: UNKNOWN_ID }, message: result.error.message };
    },
  },
  get_element_detail: {
    valid: () => ({ elementId: elementIdOf('Reconcile the medicines list') }),
    sentence: () => /^'Reconcile the medicines list' has .+ and a child journey, '.+'\.$/,
    invalid: { elementId: 'reconcile' },
    issues: ['elementId: must be a 26-character ULID'],
    refused: () => {
      const result = elementDetail(local.store.state(), UNKNOWN_ID);
      if (result.ok) {
        throw new Error('The model found the unknown element.');
      }
      return { args: { elementId: UNKNOWN_ID }, message: result.error.message };
    },
  },
  list_suggestions: {
    valid: () => ({ status: 'pending', journeyId: frailtyId() }),
    sentence: () => 'No suggestions yet.',
    invalid: { status: 'maybe' },
    issues: ['status: must be pending, accepted, partly or rejected'],
  },
  suggest_changes: {
    valid: () => ({ journeyId: frailtyId(), commands: ACCOUNT.commands }),
    sentence: () =>
      new RegExp(
        '^' +
          literally(
            `Filed a suggestion with 5 lines for '${FRAILTY_NAME}'. Nothing changes until the ` +
              `person accepts it in the app: ${local.url}/?suggestion=`,
          ) +
          '[0-9A-Z]{26}' +
          literally(
            ' If every line were accepted, lint would warn about 4 things; see lintAfter.',
          ) +
          '$',
      ),
    // Every problem at once: no commands, and no target.
    invalid: { commands: [] },
    issues: ['commands: must hold at least one command', `input: ${ONE_TARGET_MESSAGE}`],
    refused: () => ({
      args: { journeyId: UNKNOWN_ID, commands: ACCOUNT.commands },
      message:
        `There is no journey with the id ${UNKNOWN_ID}. Check the id, for example with ` +
        'list_journeys, and send the suggestion again.',
    }),
    moves: ['suggestions'],
  },
  lint_blueprint: {
    valid: () => ({ journeyId: frailtyId() }),
    sentence: () => `'${FRAILTY_NAME}' has 5 lint warnings.`,
    invalid: { journeyId: 'frailty' },
    issues: ['journeyId: must be a 26-character ULID'],
    refused: () => ({
      args: { journeyId: UNKNOWN_ID },
      message: unknownJourneyMessage(UNKNOWN_ID),
    }),
  },
  list_pending_accounts: {
    valid: () => ({ journeyId: frailtyId() }),
    sentence: () => '1 pending account.',
    invalid: { journeyId: 'frailty' },
    issues: ['journeyId: must be a 26-character ULID'],
  },
  record_branch: {
    valid: () => ({ branchId: pendingAccountId(), commands: BRANCH.commands }),
    sentence: () =>
      new RegExp(
        '^' +
          literally(
            `Recorded a draft branch with 5 changes for '${FRAILTY_NAME}'. The author reviews ` +
              `it in My step before saving or sharing: ${local.url}/my-step?branch=`,
          ) +
          '[0-9A-Z]{26}$',
      ),
    // Every problem at once: no commands, and no branch or journey.
    invalid: { commands: [] },
    issues: ['commands: must hold at least one command', `input: ${ONE_BRANCH_MESSAGE}`],
    refused: () => ({
      args: { branchId: UNKNOWN_ID, commands: BRANCH.commands },
      message: `There is no branch with the id ${UNKNOWN_ID}. Check the id and try again.`,
    }),
    moves: ['branches'],
  },
  list_gaps: {
    valid: () => ({ journeyId: frailtyId() }),
    sentence: () => `7 gaps in '${FRAILTY_NAME}' on version 1; 1 is ready for a proposal.`,
    invalid: { journeyId: 'frailty' },
    issues: ['journeyId: must be a 26-character ULID'],
    refused: () => ({
      args: { journeyId: UNKNOWN_ID },
      message: `There is no journey with the id ${UNKNOWN_ID}. Check the id and try again.`,
    }),
  },
  list_branches: {
    valid: () => ({ journeyId: frailtyId() }),
    sentence: () => `3 branches in '${FRAILTY_NAME}': 3 shared.`,
    // Every problem at once: no journey, and an empty list of branches.
    invalid: { branchIds: [] },
    issues: [
      'journeyId: Invalid input: expected string, received undefined',
      'branchIds: must name at least one branch, or be left out',
    ],
    refused: () => ({
      args: { journeyId: UNKNOWN_ID },
      message: unknownJourneyMessage(UNKNOWN_ID),
    }),
  },
  propose_change: {
    valid: pharmacyProposalCall,
    sentence: () =>
      new RegExp(
        '^' +
          literally(
            `Filed a proposal with 2 lines for '${FRAILTY_NAME}'. A person decides on it in the ` +
              `app: ${local.url}/?proposal=`,
          ) +
          '[0-9A-Z]{26}$',
      ),
    // Every problem at once: no journey, no title, no rationale and no commands.
    invalid: { commands: [] },
    issues: [
      'journeyId: Invalid input: expected string, received undefined',
      'title: Invalid input: expected string, received undefined',
      'rationale: Invalid input: expected string, received undefined',
      'commands: must hold at least one command',
    ],
    refused: () => ({
      args: { ...pharmacyProposalCall(), journeyId: UNKNOWN_ID },
      message: `There is no journey with the id ${UNKNOWN_ID}. Check the id and try again.`,
    }),
    // The proposals table, and the status of the three branches it answers.
    moves: ['branches', 'proposals'],
  },
  list_open_decisions: {
    valid: () => ({ journeyId: frailtyId() }),
    sentence: () => '1 open proposal, 1 open investigation.',
    invalid: { journeyId: 'frailty' },
    issues: ['journeyId: must be a 26-character ULID'],
  },
  get_decision: {
    valid: () => ({ id: local.seed.flow.proposalIds.open }),
    sentence: () =>
      "The proposal 'Have the duty nurse sign off every call summary' is open with 1 line; it " +
      'would release version 2.',
    invalid: { id: 'release' },
    issues: ['id: must be a 26-character ULID'],
    refused: () => ({ args: { id: UNKNOWN_ID }, message: unknownDecisionMessage(UNKNOWN_ID) }),
  },
  label_gaps: {
    valid: () => ({
      journeyId: frailtyId(),
      labels: seedGaps.slice(0, 3).map((gap) => ({ gapId: gap.id, label: 'Medicines checks' })),
    }),
    sentence: () => `Labelled 3 gaps in 1 group for '${FRAILTY_NAME}'.`,
    invalid: { labels: [] },
    issues: [
      'journeyId: Invalid input: expected string, received undefined',
      'labels: must hold at least one label',
    ],
    refused: () => ({
      args: { journeyId: frailtyId(), labels: [{ gapId: UNKNOWN_ID, label: 'Medicines checks' }] },
      message: `There is no gap with the id ${UNKNOWN_ID} in "${FRAILTY_NAME}" now.`,
    }),
    moves: ['labels'],
  },
  add_evidence: {
    valid: () => ({
      journeyId: frailtyId(),
      attachedTo: elementIdOf('Reconcile the medicines list'),
      strength: 'quantitative',
      summary: 'A comparison of records found that lists disagree for the same person.',
      source: 'Ward audit, March',
    }),
    sentence: () =>
      "Added quantitative evidence to 'Reconcile the medicines list'. It shows as Claude's.",
    // Tested evidence is a person's: refused before the server is asked, with every other gap.
    invalid: { strength: 'tested' },
    issues: [
      'journeyId: Invalid input: expected string, received undefined',
      'attachedTo: Invalid input: expected string, received undefined',
      `strength: ${TESTED_MESSAGE}`,
      'summary: Invalid input: expected string, received undefined',
      'source: Invalid input: expected string, received undefined',
    ],
    refused: () => ({
      args: {
        journeyId: frailtyId(),
        attachedTo: UNKNOWN_ID,
        strength: 'anecdote',
        summary: 'One account.',
        source: 'A conversation',
      },
      message:
        `There is nothing with the id ${UNKNOWN_ID} in "${FRAILTY_NAME}" that evidence can ` +
        'attach to.',
    }),
    // One entry in the log, and the evidence record in the state.
    moves: ['log', 'state'],
  },
  get_board_data: {
    valid: () => ({ journeyId: frailtyId() }),
    sentence: () =>
      `Board data for '${FRAILTY_NAME}' on version 1: 2 metrics, 7 gaps, 1 open investigation, ` +
      '1 decision waiting. It has no summary yet.',
    invalid: { journeyId: 'frailty' },
    issues: ['journeyId: must be a 26-character ULID'],
    refused: () => {
      const built = boardData({
        state: local.store.state(),
        journeyId: UNKNOWN_ID,
        branches: [],
        proposals: [],
        decisions: [],
        investigations: [],
        narrative: null,
        labels: [],
      });
      if (built.ok) {
        throw new Error('The model drew a board for the unknown journey.');
      }
      return { args: { journeyId: UNKNOWN_ID }, message: built.error.message };
    },
  },
  set_board_narrative: {
    valid: () => ({ journeyId: frailtyId(), text: 'The journey is off target on both measures.' }),
    sentence: () =>
      `Wrote the board summary for '${FRAILTY_NAME}'. It shows on the board page, marked as ` +
      `Claude's: ${local.url}/board?journey=${frailtyId()}`,
    invalid: { text: '' },
    issues: [
      'journeyId: Invalid input: expected string, received undefined',
      'text: must not be blank',
    ],
    refused: () => ({
      args: { journeyId: UNKNOWN_ID, text: 'A summary.' },
      message: `There is no journey with the id ${UNKNOWN_ID}. Check the id and try again.`,
    }),
    moves: ['narratives'],
  },
  audit_blueprint: {
    valid: () => ({ journeyId: frailtyId() }),
    sentence: () => `'${FRAILTY_NAME}' has 5 audit findings: 3 in tier 2, 2 in tier 3.`,
    // The text block groups the findings by tier, so it is the model's ranking in words, not JSON.
    body: (structured) => {
      const { findings } = structured as unknown as AuditBlueprintResult;
      // Every finding names what it is about, and the text says it.
      for (const finding of findings) {
        expect(finding.targetName).toMatch(/\S/u);
      }
      return auditBody(findings);
    },
    invalid: { journeyId: 'frailty' },
    issues: ['journeyId: must be a 26-character ULID'],
    refused: () => ({
      args: { journeyId: UNKNOWN_ID },
      message: unknownJourneyMessage(UNKNOWN_ID),
    }),
  },
  get_picture_kit: {
    valid: () => ({ journeyId: frailtyId() }),
    // The cast is whatever the journey holds, so the sentence is checked by its shape.
    sentence: () =>
      new RegExp(
        '^' +
          literally(`The picture kit, version ${describeKit().kit}. '${FRAILTY_NAME}' `) +
          '(has no cast yet: .+|has \\d+ (person|people) in its cast: .+)\\.$',
      ),
    // The text is the sentence, a summary line, a blank line and the result as compact JSON
    // without the recipe's schema or the feeling rule, which the summary states.
    summaryLines: 1,
    body: (structured) => {
      const { schema, ...vocabulary } = structured.kit as Record<string, unknown>;
      expect(schema).toMatchObject({ type: 'object' });
      const rest = Object.entries(structured).filter(
        ([key]) => key !== 'kit' && key !== 'feelingRule',
      );
      return JSON.stringify({ kit: vocabulary, ...Object.fromEntries(rest) });
    },
    invalid: { journeyId: 'frailty' },
    issues: ['journeyId: must be a 26-character ULID'],
    refused: () => ({
      args: { journeyId: UNKNOWN_ID },
      message: unknownJourneyMessage(UNKNOWN_ID),
    }),
  },
  get_picture: {
    // A backstage step, which the demo gives no picture: the answer is the sentence and the result.
    valid: () => ({ elementId: elementIdOf('Reconcile the medicines list') }),
    sentence: () => /^'Reconcile the medicines list' has no picture\. A picture is a scene /u,
    invalid: { elementId: 'reconcile' },
    issues: ['elementId: must be a 26-character ULID'],
    refused: () => ({
      args: { elementId: UNKNOWN_ID },
      message: unknownStepMessage(UNKNOWN_ID, 'draft'),
    }),
  },
};

describe('every tool', () => {
  it('covers all twenty tools, in the order tools/list shows them', async () => {
    const { tools } = await connected.client.listTools();
    expect(tools.map((tool) => tool.name)).toStrictEqual([
      'list_journeys',
      'get_blueprint_context',
      'get_element_detail',
      'list_suggestions',
      'suggest_changes',
      'lint_blueprint',
      'list_pending_accounts',
      'record_branch',
      'list_gaps',
      'list_branches',
      'propose_change',
      'list_open_decisions',
      'get_decision',
      'label_gaps',
      'add_evidence',
      'get_board_data',
      'set_board_narrative',
      'audit_blueprint',
      'get_picture_kit',
      'get_picture',
    ]);
    expect(TOOLS.map((tool) => tool.name)).toStrictEqual(tools.map((tool) => tool.name));
    expect(Object.keys(TOOL_CASES)).toStrictEqual(tools.map((tool) => tool.name));
  });

  describe.each(Object.keys(TOOL_CASES))('%s', (name) => {
    const toolCase = (): ToolCase => {
      const found = TOOL_CASES[name];
      if (found === undefined) {
        throw new Error(`No case for ${name}.`);
      }
      return found;
    };

    it('answers valid input with its sentence and its result as JSON, and moves only what the MCP rule allows it', async () => {
      const { valid, sentence, moves = [] } = toolCase();

      const { result, moved } = await callMoving(name, valid());

      expect(moved, `${name} moved the wrong tables`).toStrictEqual(moves);
      const structured = structuredOf(result);
      const { summaryLines = 0 } = toolCase();
      const [first, ...afterFirst] = textOf(result).split('\n');
      const [blank, ...json] = afterFirst.slice(summaryLines);
      const expected = sentence();
      if (typeof expected === 'string') {
        expect(first).toBe(expected);
      } else {
        expect(first).toMatch(expected);
      }
      expect(blank).toBe('');
      const { body = (found: Record<string, unknown>) => JSON.stringify(found, null, 2) } =
        toolCase();
      expect(json.join('\n')).toBe(body(structured));
    });

    it('answers invalid input with a plain error, and changes nothing', async () => {
      const { invalid, issues } = toolCase();

      const { result, moved } = await callMoving(name, invalid);

      expect(moved).toStrictEqual([]);
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toBeUndefined();
      expect(textOf(result).split('\n')).toStrictEqual([
        `The input for ${name} isn't valid, so nothing was done. Fix it and call ${name} again.`,
        ...issues,
      ]);
    });
  });

  // list_journeys takes no ids, and list_suggestions and list_pending_accounts list nothing for
  // an id they don't know.
  it.each(Object.keys(TOOL_CASES).filter((name) => TOOL_CASES[name]?.refused !== undefined))(
    '%s answers input naming something that does not exist in plain words, and changes nothing',
    async (name) => {
      const refused = TOOL_CASES[name]?.refused;
      if (refused === undefined) {
        throw new Error(`No refusal for ${name}.`);
      }
      const { args, message } = refused();

      const { result, moved } = await callMoving(name, args);

      expect(moved).toStrictEqual([]);
      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(message);
    },
  );

  it('list_suggestions answers a journey id it does not know with an empty list, and changes nothing', async () => {
    const result = await callChecked('list_suggestions', { journeyId: UNKNOWN_ID });
    expect(structuredOf(result)).toStrictEqual({ suggestions: [] });
  });

  it('leaves every command in suggest_changes to the server, which names each problem as Command N', async () => {
    const result = await callChecked('suggest_changes', {
      journeyId: frailtyId(),
      commands: [
        { type: 'addEvidence', evidence: {} },
        { type: 'addStage', stage: { id: '$assess', name: 'Assess', colour: 'red' } },
      ],
    });

    expect(result.isError).toBe(true);
    const lines = textOf(result).split('\n');
    expect(lines[0]).toBe(
      'The suggestion has 2 problems, so nothing was filed. Fix them and send it again.',
    );
    expect(lines.slice(1).map((line) => /^Command \d+ \([A-Za-z]+/.exec(line)?.[0])).toStrictEqual([
      'Command 1 (addEvidence',
      'Command 2 (addStage',
    ]);
    expect(local.store.listSuggestions()).toStrictEqual([]);
  });

  it('files through suggest_changes into the suggestions table only', async () => {
    const branches = snapshotBranches(local.store);

    const result = await callChecked('suggest_changes', {
      journeyId: frailtyId(),
      commands: ACCOUNT.commands,
    });

    const { suggestionId } = structuredOf(result);
    expect(local.store.listSuggestions().map((suggestion) => suggestion.id)).toStrictEqual([
      suggestionId,
    ]);
    expect(local.store.suggestionsRev()).toBe(1);
    expect(snapshotBranches(local.store)).toStrictEqual(branches);
  });

  it('records through record_branch into the branches table only: its rev goes up and the branch is now a draft', async () => {
    const branches = snapshotBranches(local.store);
    expect(branches.branches.find((branch) => branch.id === pendingAccountId())?.status).toBe(
      'pending',
    );

    const result = await callChecked('record_branch', {
      branchId: pendingAccountId(),
      commands: BRANCH.commands,
    });

    expect(structuredOf(result).branchId).toBe(pendingAccountId());
    const after = snapshotBranches(local.store);
    expect(after.rev).toBe(branches.rev + 1);
    expect(after.branches.find((branch) => branch.id === pendingAccountId())?.status).toBe('draft');
    expect(after.branches.filter((branch) => branch.id !== pendingAccountId())).toStrictEqual(
      branches.branches.filter((branch) => branch.id !== pendingAccountId()),
    );
    // The suggestions table did not move, and the draft is as it was (callChecked checked the
    // state, with every version, and the log).
    expect(local.store.suggestionsRev()).toBe(0);
    expect(local.store.listSuggestions()).toStrictEqual([]);
  });

  it('names, for every tool, exactly the tables the MCP rule lets it move', () => {
    const table = Object.fromEntries(
      Object.entries(TOOL_CASES).map(([name, toolCase]) => [name, toolCase.moves ?? []]),
    );

    // Each tool's own table or tables, and nothing else: reading changes nothing at all.
    expect(table).toStrictEqual({
      list_journeys: [],
      get_blueprint_context: [],
      get_element_detail: [],
      list_suggestions: [],
      suggest_changes: ['suggestions'],
      lint_blueprint: [],
      list_pending_accounts: [],
      record_branch: ['branches'],
      list_gaps: [],
      list_branches: [],
      propose_change: ['branches', 'proposals'],
      list_open_decisions: [],
      get_decision: [],
      label_gaps: ['labels'],
      add_evidence: ['log', 'state'],
      get_board_data: [],
      set_board_narrative: ['narratives'],
      audit_blueprint: [],
      get_picture_kit: [],
      get_picture: [],
    });
  });

  it('never changes a draft or an official version, however many tools are called, one after another', async () => {
    const draftsBefore = structuredClone(
      Object.fromEntries(
        Object.entries(local.store.state().journeys).map(([id, journey]) => [id, journey.draft]),
      ),
    );
    const versionsBefore = structuredClone(local.store.state().versions);

    for (const name of Object.keys(TOOL_CASES)) {
      const toolCase = TOOL_CASES[name];
      if (toolCase === undefined) {
        continue;
      }
      await connected.client.callTool({ name, arguments: toolCase.valid() });
      await connected.client.callTool({ name, arguments: toolCase.invalid });
    }

    const after = local.store.state();
    expect(
      Object.fromEntries(
        Object.entries(after.journeys).map(([id, journey]) => [id, journey.draft]),
      ),
    ).toStrictEqual(draftsBefore);
    expect(after.versions).toStrictEqual(versionsBefore);
    // Every tool that writes did write: the one proposal, the labels, the summary and the evidence.
    expect(local.store.listProposals({ status: 'open' })).toHaveLength(2);
    expect(local.store.listGapLabels(frailtyId())).toHaveLength(3);
    expect(local.store.getNarrative(frailtyId())).toBeDefined();
  });

  it('files through propose_change into the proposals table and the branches it answers, and nothing else', async () => {
    const branches = snapshotBranches(local.store);
    const flow = snapshotFlow(local.store);
    const named = pharmacyGap().branchIds;
    expect(named).toHaveLength(3);

    const { result, moved } = await callMoving('propose_change', pharmacyProposalCall());

    const { proposalId } = structuredOf(result);
    expect(moved).toStrictEqual(['branches', 'proposals']);
    expect(
      snapshotBranches(local.store)
        .branches.filter((branch) => branch.status === 'proposed')
        .map((branch) => branch.id)
        .toSorted(),
    ).toStrictEqual([...named].toSorted());
    expect(
      snapshotBranches(local.store).branches.filter((branch) => !named.includes(branch.id)),
    ).toStrictEqual(branches.branches.filter((branch) => !named.includes(branch.id)));
    expect(local.store.listProposals().map((proposal) => proposal.id)).toContain(proposalId);
    expect(snapshotFlow(local.store).proposals).toHaveLength(flow.proposals.length + 1);
    expect(local.store.suggestionsRev()).toBe(0);
  });

  it('appends one entry by the assistant for add_evidence, an addEvidence and nothing else, and no draft or version changes', async () => {
    const before = snapshotStore(local.store);
    const args = TOOL_CASES.add_evidence?.valid();
    if (args === undefined) {
      throw new Error('There is no add_evidence case.');
    }

    const result = await connected.client.callTool({ name: 'add_evidence', arguments: args });

    const { evidenceId } = structuredOf(result);
    const log = local.store.readLog();
    expect(log).toHaveLength(before.lastSeq + 1);
    const entry = log.at(-1);
    expect(entry).toMatchObject({
      kind: 'do',
      actor: { kind: 'assistant', client: 'claude-code' },
      journeyId: frailtyId(),
    });
    expect(entry?.commands.map((command) => command.type)).toStrictEqual(['addEvidence']);
    const after = local.store.state();
    expect(after.versions).toStrictEqual(before.state.versions);
    for (const [id, journey] of Object.entries(after.journeys)) {
      expect(journey.draft, id).toStrictEqual(before.state.journeys[id]?.draft);
    }
    expect(Object.keys(after.journeys[frailtyId()]?.records.evidence ?? {})).toContain(evidenceId);
  });

  it('reads version 1 with get_blueprint_context and version "official", and says NO_VERSION without one', async () => {
    const official = await callChecked('get_blueprint_context', {
      depth: 2,
      journeyId: frailtyId(),
      version: 'official',
    });

    expect(structuredOf(official)).toMatchObject({ depth: 2, version: 'official' });
    expect(textOf(official).split('\n')[0]).toBe(
      `'${FRAILTY_NAME}' at depth 2, official version 1: 5 stages, 6 lanes, 28 elements.`,
    );

    // A journey a person has just created has a draft and no version.
    const draftOnly = await createJourneyThroughApi(local, 'Draft only');
    const none = await callChecked('get_blueprint_context', {
      depth: 1,
      journeyId: draftOnly,
      version: 'official',
    });
    expect(none.isError).toBe(true);
    expect(textOf(none)).toBe(
      '"Draft only" has no official version yet. Ask the person to release version 1 in My step.',
    );
  });
});

// --- The brief (DEPTH-CONTRACT 5) --------------------------------------------------------------

describe('get_blueprint_context and its brief', () => {
  /** The id of the frailty stage with this name, and the model's brief of it. */
  function stageWithBrief(snapshot: JourneySnapshot, name: string): { id: Id; brief: string } {
    const stage = Object.values(snapshot.stages).find((found) => found.name === name);
    if (stage === undefined) {
      throw new Error(`The frailty journey has no stage "${name}".`);
    }
    // The tool counts stale sources to its own clock, which is the seed's.
    const result = stageBrief(snapshot, stage.id, SEED_NOW);
    if (!result.ok) {
      throw new Error(result.error.message);
    }
    return { id: stage.id, brief: result.brief };
  }

  it('returns the stage brief for a stage focus and the journey brief for none, at depths 1 to 4 and for both versions, and leaves the blueprint exactly as it was', async () => {
    const draft = frailtyDraft();
    const official = local.store.state().versions[local.seed.versionIds.frailty ?? '']?.snapshot;
    expect(official).toStrictEqual(draft);
    const accessCare = stageWithBrief(draft, 'Access care');

    for (const version of ['draft', 'official']) {
      for (const depth of [1, 2, 3, 4]) {
        const staged = await callChecked('get_blueprint_context', {
          depth,
          journeyId: frailtyId(),
          focus: { kind: 'stage', id: accessCare.id },
          version,
        });
        const whole = await callChecked('get_blueprint_context', {
          depth,
          journeyId: frailtyId(),
          version,
        });

        const where = `${version} at depth ${String(depth)}`;
        expect(structuredOf(staged).brief, where).toBe(accessCare.brief);
        expect(structuredOf(whole).brief, where).toBe(journeyBrief(draft));
        expect(accessCare.brief, where).not.toBe(journeyBrief(draft));
      }
    }
    // Depth 0 is the overview of every service, and has no brief.
    const overview = await callChecked('get_blueprint_context', { depth: 0 });
    expect(structuredOf(overview)).not.toHaveProperty('brief');
  });

  it('is described in the guide: the sections the guide lists for a stage brief are the ones the model writes', () => {
    const { brief } = stageWithBrief(frailtyDraft(), 'Cared for');
    const written = [...brief.matchAll(/^## (.+)$/gmu)].map((match) => match[1]);
    const start = MODELLING_GUIDE.indexOf('\n## Briefs and exports\n');
    expect(start).toBeGreaterThan(-1);
    // From the heading to the next one: later sections have bullets of their own.
    const next = MODELLING_GUIDE.indexOf('\n## ', start + 1);
    const guided = [
      ...MODELLING_GUIDE.slice(start, next === -1 ? undefined : next).matchAll(/^- `([^`]+)`: /gmu),
    ].map((match) => match[1]);

    expect(guided).toStrictEqual(written);
    // The eight of M5 and M7, then Status, Touchpoints and Feelings after Sources (B100).
    expect(written).toHaveLength(11);
    expect(written.slice(-4)).toStrictEqual(['Sources', 'Status', 'Touchpoints', 'Feelings']);
    // Its heading and its first line are the stage's name and its journey, as the guide says.
    expect(brief.startsWith(`# Cared for\n\nPart of ${FRAILTY_NAME}.\n`)).toBe(true);
  });
});

// --- The fixtures and the guide's worked example -----------------------------------------------

/** A snapshot of summary lines from `content/__snapshots__`, one per line. */
function summaryLines(name: string): string[] {
  const text = readFileSync(new URL(`./content/__snapshots__/${name}`, import.meta.url), 'utf8');
  return text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
}

/** What a suggestion is accepted on: its journey's draft, or an empty new journey (4.2). */
function baseOf(suggestion: Suggestion): JourneySnapshot {
  if (suggestion.target.kind === 'newJourney') {
    return emptySnapshot({
      id: suggestion.journeyId,
      serviceId: suggestion.target.serviceId,
      name: suggestion.target.name,
      stageIds: [],
      laneIds: [],
      gapThreshold: 3,
    });
  }
  const draft = local.store.getJourney(suggestion.journeyId)?.draft;
  if (draft === undefined) {
    throw new Error(`The store has no journey ${suggestion.journeyId}.`);
  }
  return draft;
}

/**
 * Files `call` through `suggest_changes` and checks what the person would be asked to accept:
 * one pending suggestion with exactly `lines`, the draft untouched, and a preview with every line
 * ticked that applies them all and keeps every invariant.
 */
async function fileAndCheck(call: Record<string, unknown>, lines: string[]): Promise<Suggestion> {
  const draftBefore = structuredClone(frailtyDraft());

  const result = await callChecked('suggest_changes', call);

  const structured = structuredOf(result);
  expect(structured.status).toBe('pending');
  expect(structured.lines).toStrictEqual(lines.map((text, index) => ({ line: index + 1, text })));
  expect(structured.reviewUrl).toBe(`${local.url}/?suggestion=${String(structured.suggestionId)}`);

  const suggestion = local.store.getSuggestion(String(structured.suggestionId));
  if (suggestion === undefined) {
    throw new Error('The suggestion was not filed.');
  }
  expect(suggestion.status).toBe('pending');
  expect(suggestion.summary).toStrictEqual(lines);
  expect(suggestion.source).toStrictEqual({ kind: 'assistant', client: 'claude-code' });
  expect(frailtyDraft()).toStrictEqual(draftBefore);

  const preview = previewSuggestion(
    baseOf(suggestion),
    suggestion.commands,
    null,
    suggestion.source,
  );
  expect(preview.failed).toStrictEqual([]);
  expect(preview.lines.map((line) => line.status)).toStrictEqual(lines.map(() => 'applied'));
  expect(checkInvariants(preview.after)).toStrictEqual([]);
  return suggestion;
}

describe('the fixtures, filed through suggest_changes', () => {
  it('files the discharge commands as a new journey, with the snapshot lines', async () => {
    const call = readCommandsFixture('discharge-commands.json');
    expect(call.newJourney).toStrictEqual({
      serviceId: local.seed.serviceId,
      name: 'Leaving hospital',
    });

    const suggestion = await fileAndCheck(
      { ...call, sourceText: readFixture('discharge-document.md') },
      summaryLines('discharge-summary.txt'),
    );

    expect(suggestion.target).toStrictEqual({
      kind: 'newJourney',
      serviceId: local.seed.serviceId,
      name: 'Leaving hospital',
    });
    expect(local.store.getJourney(suggestion.journeyId)).toBeUndefined();
  });

  it("files the nurse account's commands on the seed journey, with the snapshot lines", async () => {
    const call = readCommandsFixture('account-commands.json');
    expect(call.journeyId).toBe(frailtyId());

    const suggestion = await fileAndCheck(
      { ...call, sourceText: readFixture('account-nurse.md') },
      summaryLines('account-summary.txt'),
    );

    expect(suggestion.target).toStrictEqual({ kind: 'draft' });
    expect(suggestion.journeyId).toBe(frailtyId());
  });

  it("files the guide's worked example in the seed's service, with the snapshot lines", async () => {
    const example = guideWorkedExample();
    const newJourney = example.newJourney as { serviceId: string; name: string };
    expect(newJourney.serviceId).toBe('<the id of the service, from list_journeys>');

    const suggestion = await fileAndCheck(
      { ...example, newJourney: { ...newJourney, serviceId: local.seed.serviceId } },
      summaryLines('guide-example-summary.txt'),
    );

    expect(suggestion.target).toStrictEqual({
      kind: 'newJourney',
      serviceId: local.seed.serviceId,
      name: 'Repeat prescription',
    });
  });
});

/** The guide's worked example, `## 12. Worked example`, as the `suggest_changes` call it shows. */
function guideWorkedExample(): Record<string, unknown> {
  const heading = MODELLING_GUIDE.indexOf('\n## 12. Worked example\n');
  expect(heading).toBeGreaterThan(-1);
  const open = MODELLING_GUIDE.indexOf('\n```json\n', heading);
  expect(open).toBeGreaterThan(heading);
  const start = open + '\n```json\n'.length;
  const close = MODELLING_GUIDE.indexOf('\n```\n', start);
  expect(close).toBeGreaterThan(start);
  const parsed: unknown = JSON.parse(MODELLING_GUIDE.slice(start, close));
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error("The guide's worked example isn't a JSON object.");
  }
  return parsed as Record<string, unknown>;
}

// --- The proposal fixture ----------------------------------------------------------------------

describe('the pharmacy proposal fixture, filed through propose_change', () => {
  it('files the fixture from the three branches behind the seed’s pharmacy gap, gets it back with get_decision and sees it first in list_open_decisions', async () => {
    const gap = pharmacyGap();
    expect(gap.branchIds).toHaveLength(3);
    const branches = snapshotBranches(local.store);

    // Claude files it, with the three branches behind the gap as its source.
    const filed = await callMoving('propose_change', pharmacyProposalCall());

    expect(filed.moved).toStrictEqual(['branches', 'proposals']);
    const proposed = structuredOf(filed.result);
    const proposalId = String(proposed.proposalId);
    const stored = local.store.getProposal(proposalId);
    expect(stored).toMatchObject({
      journeyId: frailtyId(),
      baseVersionId: local.seed.versionIds.frailty,
      source: { kind: 'branches', branchIds: gap.branchIds },
      status: 'open',
      createdAt: SEED_NOW,
    });
    expect(proposed.reviewUrl).toBe(`${local.url}/?proposal=${proposalId}`);
    expect(proposed.baseVersion).toStrictEqual({ id: local.seed.versionIds.frailty, number: 1 });
    expect(proposed.lines).toStrictEqual([
      { line: 1, text: "Add 'Call the pharmacy about medicines' in Backstage, Return home" },
      { line: 2, text: "Link 'Call the pharmacy about medicines' to 'Start the home care visits'" },
    ]);
    // The three branches, and only them, became proposed.
    expect(
      snapshotBranches(local.store)
        .branches.filter((branch) => branch.status === 'proposed')
        .map((branch) => branch.id)
        .toSorted(),
    ).toStrictEqual([...gap.branchIds].toSorted());
    expect(branches.branches.filter((branch) => branch.status === 'proposed')).toStrictEqual([]);

    // A person's list gets it back with get_decision, as filed, open and with nothing decided.
    const got = (await callChecked('get_decision', { id: proposalId })).structuredContent as {
      proposal: Record<string, unknown> & {
        lines: { line: number; text: string; conflict: string | null }[];
      };
      review: Record<string, unknown> | null;
      decisions: unknown[];
      versions: unknown[];
      investigations: unknown[];
    };
    expect(got.proposal).toMatchObject({ id: proposalId, status: 'open', title: stored?.title });
    expect(got.proposal.commands).toStrictEqual(stored?.commands);
    expect(got.proposal.lines.map(({ line, text }) => ({ line, text }))).toStrictEqual(
      proposed.lines,
    );
    expect(got.proposal.lines.map((line) => line.conflict)).toStrictEqual([null, null]);
    expect(got.review).toStrictEqual({
      nextVersion: 2,
      conflicts: [],
      checksAfter: (proposed.impact as { checksAfter: number }).checksAfter,
      sourceChanges: [],
      unreleased: [],
      suggestedLoop: 'double',
      blocked: null,
    });
    expect([got.decisions, got.versions, got.investigations]).toStrictEqual([[], [], []]);

    // And it is first in the inbox: three branches behind it come before Claude's one with none.
    const listed = (await callChecked('list_open_decisions', {})).structuredContent as {
      proposals: {
        id: string;
        branchCount: number;
        roles: string[];
        state: string;
        lineCount: number;
      }[];
    };
    expect(listed.proposals.map((proposal) => proposal.id)).toStrictEqual([
      proposalId,
      local.seed.flow.proposalIds.open,
    ]);
    expect(listed.proposals[0]).toMatchObject({
      branchCount: 3,
      roles: ['GP', 'Community nurse', 'Home care worker'],
      state: 'waiting',
      lineCount: 2,
    });
  });

  it('shows up everywhere a person or Claude looks next: the journey list, the shared branches, the gap and the board', async () => {
    const proposalId = String(
      structuredOf((await callMoving('propose_change', pharmacyProposalCall())).result).proposalId,
    );

    const journeys = structuredOf(await callChecked('list_journeys', {})) as unknown as JourneyList;
    const branches = structuredOf(
      await callChecked('list_branches', { journeyId: frailtyId() }),
    ) as unknown as { branches: { status: string }[] };
    const board = structuredOf(
      await callChecked('get_board_data', { journeyId: frailtyId() }),
    ) as unknown as {
      board: {
        waiting: { proposal: { id: string } }[];
        gaps: { title: string; proposalIds?: string[] }[];
      };
    };

    expect(
      journeys.services
        .flatMap((service) => service.journeys)
        .map((journey) => [journey.name, (journey as { openProposals?: number }).openProposals]),
    ).toStrictEqual([
      [FRAILTY_NAME, 2],
      ['Medication reconciliation (demo)', 0],
    ]);
    expect(branches.branches.map((branch) => branch.status)).toStrictEqual([
      'proposed',
      'proposed',
      'proposed',
    ]);
    expect(board.board.waiting.map((waiting) => waiting.proposal.id)).toStrictEqual([
      proposalId,
      local.seed.flow.proposalIds.open,
    ]);
    expect(
      board.board.gaps.find((gap) => gap.title === 'Call the pharmacy about medicines'),
    ).toMatchObject({
      proposalIds: [proposalId],
    });
  });

  it('applies to the draft as it is: no conflicts, every invariant kept, and the new step in Backstage, Return home', async () => {
    const proposalId = String(
      structuredOf((await callMoving('propose_change', pharmacyProposalCall())).result).proposalId,
    );
    const proposal: Proposal | undefined = local.store.getProposal(proposalId);
    if (proposal === undefined) {
      throw new Error('The proposal was not filed.');
    }

    const applied = applyAll(frailtyDraft(), proposal.commands, {
      kind: 'assistant',
      client: 'claude-code',
    });

    if (!applied.ok) {
      throw new Error(`The commands don't apply: ${applied.error.message}`);
    }
    expect(checkInvariants(applied.snapshot)).toStrictEqual([]);
    const step = Object.values(applied.snapshot.elements).find(
      (element) => element.title === 'Call the pharmacy about medicines',
    );
    expect(step && applied.snapshot.stages[step.stageId]?.name).toBe('Return home');
    expect(step && applied.snapshot.lanes[step.laneId]?.kind).toBe('backstage');
    // The draft itself has no such step: only the proposal would add it.
    expect(
      Object.values(frailtyDraft().elements).some(
        (element) => element.title === 'Call the pharmacy about medicines',
      ),
    ).toBe(false);
  });
});

// --- The prompts end to end, without a model ---------------------------------------------------

describe('map_document, followed end to end without a model', () => {
  it('gives the rules, the guide and the document, then one suggest_changes call files it for review', async () => {
    const document = readFixture('discharge-document.md');

    // The person picks the prompt and pastes the document.
    const prompt = await connected.client.getPrompt({
      name: 'map_document',
      arguments: { document },
    });

    expect(prompt.messages).toHaveLength(3);
    const [rules, guide, material] = prompt.messages;
    if (
      rules?.content.type !== 'text' ||
      guide?.content.type !== 'resource' ||
      material?.content.type !== 'text' ||
      !('text' in guide.content.resource)
    ) {
      throw new Error('Expected a text message, an embedded text resource, then a text message.');
    }
    expect(prompt.messages.map((message) => message.role)).toStrictEqual(['user', 'user', 'user']);
    expect(rules.content.text).toContain('Propose a new journey in the closest service.');
    expect(rules.content.text).toContain('`newJourney` set to `{ serviceId, name }`');
    expect(rules.content.text).toContain('Make one `suggest_changes` call for the whole job');
    expect(rules.content.text).toContain('Pass the document, word for word, as `sourceText`');
    expect(guide.content.resource).toStrictEqual({
      uri: 'journeymapper://guide/modelling',
      mimeType: 'text/markdown',
      text: MODELLING_GUIDE,
    });
    expect(material.content.text).toBe(
      `The document to map is between the fences below.\n\n${fenced(document)}`,
    );

    // Claude's part, played by the fixture: read what is there, pick the closest service, then
    // file the whole job in one call with the document as its source text.
    const listed = structuredOf(await callChecked('list_journeys', {})) as unknown as JourneyList;
    const call = readCommandsFixture('discharge-commands.json');
    const { serviceId } = call.newJourney as { serviceId: string };
    expect(listed.services.map((service) => service.id)).toStrictEqual([serviceId]);

    const filed = await callChecked('suggest_changes', { ...call, sourceText: document });

    const structured = structuredOf(filed);
    const lines = summaryLines('discharge-summary.txt');
    const suggestionId = String(structured.suggestionId);
    const reviewUrl = `${local.url}/?suggestion=${suggestionId}`;
    expect(structured.reviewUrl).toBe(reviewUrl);
    expect(structured.lines).toStrictEqual(lines.map((text, index) => ({ line: index + 1, text })));
    expect(textOf(filed).split('\n')[0]).toMatch(
      new RegExp(
        '^' +
          literally(
            `Filed a suggestion with ${lines.length} lines for 'Leaving hospital'. Nothing ` +
              `changes until the person accepts it in the app: ${reviewUrl}`,
          ) +
          '( |$)',
      ),
    );
    expect(local.store.getSuggestion(suggestionId)).toMatchObject({
      status: 'pending',
      sourceText: document,
      source: { kind: 'assistant', client: 'claude-code' },
    });

    // What Claude tells the person next, it reads back from list_suggestions.
    const pending = structuredOf(await callChecked('list_suggestions', { status: 'pending' })) as {
      suggestions: { id: Id; journeyName: string; lineCount: number }[];
    };
    expect(pending.suggestions).toMatchObject([
      { id: suggestionId, journeyName: 'Leaving hospital', lineCount: lines.length },
    ]);
  });
});

describe('draft_proposal, followed end to end without a model', () => {
  it('gives the rules, the guide and no document, then list_gaps, list_branches, the official version and one propose_change call file the proposal for a person to decide', async () => {
    const gap = pharmacyGap();

    // The person picks the prompt and names the gap.
    const prompt = await connected.client.getPrompt({
      name: 'draft_proposal',
      arguments: { journeyId: frailtyId(), gapId: gap.id },
    });

    expect(prompt.messages).toHaveLength(3);
    const [rules, guide, material] = prompt.messages;
    if (
      rules?.content.type !== 'text' ||
      guide?.content.type !== 'resource' ||
      material?.content.type !== 'text' ||
      !('text' in guide.content.resource)
    ) {
      throw new Error('Expected a text message, an embedded text resource, then a text message.');
    }
    expect(prompt.messages.map((message) => message.role)).toStrictEqual(['user', 'user', 'user']);
    expect(rules.content.text).toContain(gap.id);
    expect(rules.content.text).toContain('`list_branches`');
    expect(rules.content.text).toContain('Make one `propose_change` call');
    expect(guide.content.resource).toStrictEqual({
      uri: 'journeymapper://guide/modelling',
      mimeType: 'text/markdown',
      text: MODELLING_GUIDE,
    });
    expect(material.content.text).toContain('No document came with this prompt.');

    // Claude's part, played by the tests: find the journey, read the gap, the branches behind it
    // and the official version, then file the fixture's commands in one call.
    const listed = structuredOf(await callChecked('list_journeys', {})) as unknown as JourneyList;
    expect(
      listed.services.flatMap((service) => service.journeys.map((journey) => journey.id)),
    ).toContain(frailtyId());
    const gaps = structuredOf(
      await callChecked('list_gaps', { journeyId: frailtyId() }),
    ) as unknown as ListGapsResult;
    const ready = gaps.gaps.find((view) => view.gap.id === gap.id);
    expect(ready?.reachedThreshold).toBe(true);
    const behind = structuredOf(
      await callChecked('list_branches', {
        journeyId: frailtyId(),
        branchIds: ready?.gap.branchIds,
      }),
    ) as unknown as {
      branches: { authorRole: string; account: { text: string }; lines: unknown[] }[];
    };
    expect(behind.branches.map((branch) => branch.authorRole).toSorted()).toStrictEqual([
      'Community nurse',
      'GP',
      'Home care worker',
    ]);
    expect(
      behind.branches.every((branch) => branch.account.text.length > 0 && branch.lines.length > 0),
    ).toBe(true);
    const official = structuredOf(
      await callChecked('get_blueprint_context', {
        depth: 2,
        journeyId: frailtyId(),
        version: 'official',
      }),
    ) as unknown as {
      stages: { id: string; name: string }[];
      lanes: { id: string; kind: string }[];
      elements: { id: string; title: string }[];
    };
    // The ids the fixture writes against are the official version's own.
    const [added, link] = PROPOSAL.commands as {
      element?: { stageId: string; laneId: string };
      link?: { to: string };
    }[];
    expect(official.stages.find((stage) => stage.id === added?.element?.stageId)?.name).toBe(
      'Return home',
    );
    expect(official.lanes.find((lane) => lane.id === added?.element?.laneId)?.kind).toBe(
      'backstage',
    );
    expect(official.elements.find((element) => element.id === link?.link?.to)?.title).toBe(
      'Start the home care visits',
    );

    const filed = await callMoving('propose_change', pharmacyProposalCall());

    expect(filed.moved).toStrictEqual(['branches', 'proposals']);
    const structured = structuredOf(filed.result);
    expect(structured.reviewUrl).toBe(`${local.url}/?proposal=${String(structured.proposalId)}`);
    expect(local.store.getProposal(String(structured.proposalId))?.source).toStrictEqual({
      kind: 'branches',
      branchIds: gap.branchIds,
    });
  });

  it('rests the proposal on evidence the person gave, which Claude adds first and then names in evidenceIds', async () => {
    const gap = pharmacyGap();
    // The person gave a real source: Claude adds it to the gap, then cites its id.
    const added = await connected.client.callTool({
      name: 'add_evidence',
      arguments: {
        journeyId: frailtyId(),
        attachedTo: gap.id,
        strength: 'qualitative',
        summary: 'Three people in three roles describe the same call to the pharmacy.',
        source: 'The three accounts shared in My step',
      },
    });
    const { evidenceId } = structuredOf(added);
    expect(textOf(added).split('\n')[0]).toBe(
      "Added qualitative evidence to the gap. It shows as Claude's.",
    );

    const filed = await callMoving('propose_change', {
      ...pharmacyProposalCall(),
      evidenceIds: [evidenceId],
    });

    expect(filed.moved).toStrictEqual(['branches', 'proposals']);
    const proposal = local.store.getProposal(String(structuredOf(filed.result).proposalId));
    expect(proposal?.evidenceIds).toStrictEqual([evidenceId]);
    expect(local.store.getJourney(frailtyId())?.records.evidence[String(evidenceId)]).toMatchObject(
      {
        attachedTo: gap.id,
        strength: 'qualitative',
        addedBy: { kind: 'assistant', client: 'claude-code' },
      },
    );
  });
});

// --- The MCP rule, part 1 ----------------------------------------------------------------------

describe('the MCP rule, part 1: the MCP server can only ask for seventeen things', () => {
  const SOURCE_DIR = dirname(fileURLToPath(import.meta.url));

  /** Every TypeScript file under `src`, relative to it, with forward slashes. */
  function sourceFiles(dir = SOURCE_DIR): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        return sourceFiles(path);
      }
      return entry.name.endsWith('.ts') ? [relative(SOURCE_DIR, path).replaceAll('\\', '/')] : [];
    });
  }

  it('has no fetch( in any file in apps/mcp/src but api.ts and the tests', () => {
    const files = sourceFiles().filter((file) => !file.endsWith('.test.ts'));
    expect(files).toContain('tools/suggest-changes.ts');
    expect(files).toContain('tools/list-suggestions.ts');
    expect(files).toContain('tools/record-branch.ts');
    expect(files).toContain('tools/list-pending-accounts.ts');
    expect(files).toContain('tools/list-gaps.ts');
    for (const tool of [
      'list-branches',
      'propose-change',
      'list-open-decisions',
      'get-decision',
      'label-gaps',
      'add-evidence',
      'get-board-data',
      'set-board-narrative',
    ]) {
      expect(files).toContain(`tools/${tool}.ts`);
    }

    const callers = files
      .filter((file) => file !== 'api.ts')
      .filter((file) => /\bfetch\s*\(/.test(readFileSync(join(SOURCE_DIR, file), 'utf8')));

    expect(callers).toStrictEqual([]);
    expect(readFileSync(join(SOURCE_DIR, 'api.ts'), 'utf8')).toMatch(/\bfetchImpl\(/);
  });

  it("names only the seventeen requests' methods and paths in api.ts", () => {
    const source = readFileSync(join(SOURCE_DIR, 'api.ts'), 'utf8');
    const methods = new Set(
      Array.from(source.matchAll(/'(GET|POST|PUT|PATCH|DELETE)'/g), (m) => m[1]),
    );
    const paths = new Set(Array.from(source.matchAll(/['`](\/api\/[A-Za-z/]*)/g), (m) => m[1]));

    expect([...methods].toSorted()).toStrictEqual(['GET', 'POST']);
    // `/api/journeys/`, `/api/proposals/`, `/api/decisions/`, `/api/pictures/` and `/api/renders/`
    // start a path whose id or key is spliced in.
    expect([...paths].toSorted()).toStrictEqual([
      '/api/branches',
      '/api/branches/record',
      '/api/decisions/',
      '/api/flow',
      '/api/health',
      '/api/journeys/',
      '/api/pictures/',
      '/api/proposals',
      '/api/proposals/',
      '/api/renders/',
      '/api/state',
      '/api/suggestions',
    ]);
    for (const tail of ['/gaps`', '/evidence`', '/narrative`', '/gap-labels`', '/board`']) {
      expect(source, tail).toContain(tail);
    }
  });

  it('makes exactly the seventeen requests: health, state, suggestions (read and file), branches (list and record), gaps, the flow, proposals (file and read), decisions, evidence, the narrative, gap labels, the board and the reads of a picture and a drawing', async () => {
    const sent: string[] = [];
    const fake = (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input : input.url,
      );
      sent.push(`${init?.method ?? 'GET'} ${url.pathname}`);
      return Promise.resolve(new Response('{}', { status: 200 }));
    };
    const api = createLocalApi('http://127.0.0.1:4280', fake);

    // Every method the client has, with every filter it takes.
    expect(Object.keys(api).toSorted()).toStrictEqual([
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
    await api.health();
    await api.state();
    await api.listSuggestions();
    await api.listSuggestions({ status: 'pending' });
    await api.listSuggestions({ journeyId: UNKNOWN_ID, status: 'rejected' });
    await api.fileSuggestion({
      client: 'claude-code',
      target: { journeyId: UNKNOWN_ID },
      commands: [],
    });
    await api.fileSuggestion({
      client: 'claude-desktop',
      target: { newJourney: { serviceId: UNKNOWN_ID, name: 'Leaving hospital' } },
      commands: [],
      sourceText: 'A document.',
    });
    await api.listBranches();
    await api.listBranches({ status: 'pending' });
    await api.listBranches({ journeyId: UNKNOWN_ID, status: 'shared' });
    await api.recordBranch({ client: 'claude-code', branchId: UNKNOWN_ID, commands: [] });
    await api.recordBranch({
      client: 'claude-desktop',
      journeyId: UNKNOWN_ID,
      authorRole: 'Ward nurse',
      account: { text: 'An account.', stageId: UNKNOWN_ID },
      commands: [],
    });
    await api.gaps(UNKNOWN_ID);
    await api.flow();
    await api.flow({ journeyId: UNKNOWN_ID });
    await api.fileProposal({
      client: 'claude-code',
      journeyId: UNKNOWN_ID,
      title: 'T',
      rationale: 'R',
      commands: [],
    });
    await api.getProposal(UNKNOWN_ID);
    await api.getDecision(UNKNOWN_ID);
    await api.addEvidence(UNKNOWN_ID, {
      client: 'claude-code',
      attachedTo: UNKNOWN_ID,
      strength: 'anecdote',
      summary: 'S',
      source: 'X',
    });
    await api.setNarrative(UNKNOWN_ID, { client: 'claude-code', text: 'T' });
    await api.labelGaps(UNKNOWN_ID, {
      client: 'claude-code',
      labels: [{ gapId: UNKNOWN_ID, label: 'L' }],
    });
    await api.board(UNKNOWN_ID);
    await api.picture(HASH);
    await api.render(HASH);

    expect(new Set(sent)).toStrictEqual(
      new Set([
        'GET /api/health',
        'GET /api/state',
        'GET /api/suggestions',
        'POST /api/suggestions',
        'GET /api/branches',
        'POST /api/branches/record',
        `GET /api/journeys/${UNKNOWN_ID}/gaps`,
        'GET /api/flow',
        'POST /api/proposals',
        `GET /api/proposals/${UNKNOWN_ID}`,
        `GET /api/decisions/${UNKNOWN_ID}`,
        `POST /api/journeys/${UNKNOWN_ID}/evidence`,
        `POST /api/journeys/${UNKNOWN_ID}/narrative`,
        `POST /api/journeys/${UNKNOWN_ID}/gap-labels`,
        `GET /api/journeys/${UNKNOWN_ID}/board`,
        `GET /api/pictures/${HASH}`,
        `GET /api/renders/${HASH}`,
      ]),
    );
  });

  it('cannot save, share, adjust or discard a branch: those routes refuse a client with no Origin, and the client has no request for them', async () => {
    const recorded = await callChecked('record_branch', {
      branchId: pendingAccountId(),
      commands: BRANCH.commands,
    });
    const id = String(structuredOf(recorded).branchId);
    const afterRecording = snapshotBranches(local.store);

    for (const route of ['save', 'share', 'discard', 'undo', 'commands']) {
      const answer = await postWithoutOrigin(
        local,
        `/api/branches/${id}/${route}`,
        route === 'commands' ? { commands: [] } : {},
      );
      expect(answer.status, route).toBe(403);
      expect(answer.body, route).toStrictEqual({
        error: {
          code: 'FORBIDDEN',
          message: `Branches are saved, changed and shared in the app. Open ${local.url}/my-step.`,
        },
      });
    }

    expect(snapshotBranches(local.store)).toStrictEqual(afterRecording);
    expect(local.store.getBranch(id)?.status).toBe('draft');
  });

  it('makes no other request through any tool, prompt or resource', async () => {
    const sent: string[] = [];
    const recording: typeof fetch = async (input, init) => {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input : input.url,
      );
      // An id is part of the path; the route is what counts.
      sent.push(
        `${init?.method ?? 'GET'} ${url.pathname
          .replace(/\/[0-9A-Z]{26}(?=\/|$)/g, '/:id')
          .replace(/\/[0-9a-f]{64}(?=\/|$)/g, '/:key')}`,
      );
      return await fetch(input, init);
    };
    // A step with a scene and a step with an image, so that get_picture reaches for both routes.
    const personSteps = Object.values(frailtyDraft().elements).filter(
      (element) => frailtyDraft().lanes[element.laneId]?.kind === 'person',
    );
    const [sceneStep, imageStep] = personSteps;
    if (sceneStep === undefined || imageStep === undefined) {
      throw new Error('The frailty journey has fewer than two person steps.');
    }
    const maya = fixtureId(201);
    const pictured = await postAsApp(local, '/api/commands', {
      journeyId: frailtyId(),
      commands: [
        {
          type: 'addCastMember',
          member: { id: maya, name: 'Maya', role: 'Patient', look: {} },
        },
        {
          type: 'updateElement',
          elementId: sceneStep.id,
          patch: {
            picture: {
              kind: 'scene',
              description: 'Maya phones the pharmacy.',
              recipe: {
                v: 1,
                setting: { kind: 'kitchen' },
                people: [{ who: maya, at: 'table.chair-left' }],
                props: [],
              },
            },
          },
        },
        {
          type: 'updateElement',
          elementId: imageStep.id,
          patch: {
            picture: {
              kind: 'image',
              imageId: local.store.putPicture(
                'image/png',
                Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0),
                SEED_NOW,
              ),
              description: 'A photograph.',
            },
          },
        },
      ],
    });
    expect(pictured.status, JSON.stringify(pictured.body)).toBe(200);
    const watched = await connectClient(
      createMcpServer({ api: createLocalApi(local.url, recording), now: () => SEED_NOW }),
    );
    try {
      for (const id of [sceneStep.id, imageStep.id]) {
        await watched.client.callTool({ name: 'get_picture', arguments: { elementId: id } });
      }
      for (const name of Object.keys(TOOL_CASES)) {
        const toolCase = TOOL_CASES[name];
        if (toolCase === undefined) {
          continue;
        }
        await watched.client.callTool({ name, arguments: toolCase.valid() });
        await watched.client.callTool({ name, arguments: toolCase.invalid });
      }
      // A decision's id finds its proposal by the decision route, after the proposal route.
      await watched.client.callTool({
        name: 'get_decision',
        arguments: { id: local.seed.flow.decisionId },
      });
      await watched.client.getPrompt({
        name: 'map_document',
        arguments: { document: readFixture('discharge-document.md') },
      });
      await watched.client.getPrompt({
        name: 'structure_account',
        arguments: { account: readFixture('account-nurse.md') },
      });
      for (const name of [
        'draft_proposal',
        'group_gaps',
        'write_board_summary',
        'audit_blueprint',
      ]) {
        await watched.client.getPrompt({ name, arguments: { journeyId: frailtyId() } });
      }
      await watched.client.readResource({ uri: 'journeymapper://guide/modelling' });
    } finally {
      await watched.close();
    }

    expect(sent.length).toBeGreaterThan(0);
    expect([...new Set(sent)].toSorted()).toStrictEqual(
      [
        'GET /api/state',
        'GET /api/suggestions',
        'POST /api/suggestions',
        'GET /api/branches',
        'POST /api/branches/record',
        'GET /api/journeys/:id/gaps',
        'GET /api/flow',
        'POST /api/proposals',
        'GET /api/proposals/:id',
        'GET /api/decisions/:id',
        'POST /api/journeys/:id/evidence',
        'POST /api/journeys/:id/narrative',
        'POST /api/journeys/:id/gap-labels',
        'GET /api/journeys/:id/board',
        'GET /api/pictures/:key',
        'GET /api/renders/:key',
      ].toSorted(),
    );
  });
});

describe('the MCP rule, part 5: deciding is the app’s, and the MCP client is refused', () => {
  const DECISIONS_ONLY_IN_THE_APP = (): string =>
    `Decisions are made in the app. Open ${local.url}/ and use the Decisions panel.`;

  /** Each route the app alone may call, with the body it would send and what it says when refused. */
  const APP_ONLY: [string, () => string, () => Record<string, unknown>, () => string][] = [
    [
      'POST /api/proposals/:id/edit',
      () => `/api/proposals/${local.seed.flow.proposalIds.open}/edit`,
      () => ({ title: 'Changed' }),
      DECISIONS_ONLY_IN_THE_APP,
    ],
    [
      'POST /api/proposals/:id/decide',
      () => `/api/proposals/${local.seed.flow.proposalIds.open}/decide`,
      () => ({ outcome: 'merge', rationale: 'Because.', loop: 'double' }),
      DECISIONS_ONLY_IN_THE_APP,
    ],
    [
      'POST /api/investigations',
      () => '/api/investigations',
      () => ({
        journeyId: frailtyId(),
        gapId: pharmacyGap().id,
        hypothesis: 'Words.',
        ownerRole: 'Pharmacist',
      }),
      DECISIONS_ONLY_IN_THE_APP,
    ],
    [
      'POST /api/investigations/:id/status',
      () => `/api/investigations/${local.seed.flow.investigationId}/status`,
      () => ({ status: 'closed' }),
      DECISIONS_ONLY_IN_THE_APP,
    ],
    [
      "POST /api/proposals, a person's own, with no client",
      () => '/api/proposals',
      () => ({ journeyId: frailtyId(), title: 'Release the draft', rationale: 'Words.' }),
      DECISIONS_ONLY_IN_THE_APP,
    ],
    [
      'POST /api/journeys/:id/narrative/clear',
      () => `/api/journeys/${frailtyId()}/narrative/clear`,
      () => ({}),
      () => 'The board summary is removed in the app.',
    ],
  ];

  it.each(APP_ONLY.map(([name]) => name))(
    'refuses a client with no Origin on %s, and writes nothing',
    async (name) => {
      const route = APP_ONLY.find(([found]) => found === name);
      if (route === undefined) {
        throw new Error(`No route ${name}.`);
      }
      const [, path, body, message] = route;
      // Claude writes a summary first, so a refused removal has something to leave in place.
      await callMoving('set_board_narrative', TOOL_CASES.set_board_narrative?.valid() ?? {});
      const before = snapshotTables();

      const answer = await postWithoutOrigin(local, path(), body());

      expect(answer.status).toBe(403);
      expect(answer.body).toStrictEqual({ error: { code: 'FORBIDDEN', message: message() } });
      expect(movedBetween(before, snapshotTables())).toStrictEqual([]);
      expect(local.store.getNarrative(frailtyId())).toBeDefined();
      expect(local.store.getProposal(local.seed.flow.proposalIds.open)?.status).toBe('open');
    },
  );

  it('has no tool for any of them: no tool decides, edits, investigates or removes', async () => {
    const { tools } = await connected.client.listTools();
    expect(
      tools
        .map((tool) => tool.name)
        .filter((name) =>
          /decide|merge|decline|edit|investigat|clear|remove|delete|release|accept|save|share|discard/.test(
            name,
          ),
        ),
    ).toStrictEqual([]);
  });
});

// --- What a tool advertises and what it checks -------------------------------------------------

describe("a tool's advertised schema", () => {
  /** A test-only tool that checks a loose list but shows Claude a list of words. */
  const looseTool: ToolDefinition = {
    name: 'fake_tool',
    title: 'Fake tool',
    description: 'A tool that only exists in this test.',
    inputSchema: z.strictObject({ items: z.array(z.unknown()).describe('Anything at all.') }),
    advertisedSchema: z.strictObject({
      items: z.array(z.string().describe('One word.')).describe('Words.'),
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
    handler: (input) => Promise.resolve(toolResult('Ran.', input)),
  };

  async function connectLoose(): Promise<ConnectedClient> {
    const server = new McpServer(
      { name: 'test', version: '0.0.0' },
      { capabilities: { tools: {} } },
    );
    registerToolDefinition(server, looseTool, {
      api: createLocalApi(local.url),
      now: () => SEED_NOW,
    });
    return await connectClient(server);
  }

  it('is what tools/list shows, while runTool checks the input against inputSchema', async () => {
    const loose = await connectLoose();
    try {
      const { tools } = await loose.client.listTools();
      expect(tools.map((tool) => tool.name)).toStrictEqual(['fake_tool']);
      expect(tools[0]?.inputSchema).toMatchObject({
        type: 'object',
        additionalProperties: false,
        properties: {
          items: {
            type: 'array',
            description: 'Words.',
            items: { type: 'string', description: 'One word.' },
          },
        },
      });

      // Input the advertised schema would refuse runs, because only inputSchema is checked.
      const ran = await loose.client.callTool({
        name: 'fake_tool',
        arguments: { items: [1, { not: 'a word' }] },
      });
      expect(ran.isError).toBeFalsy();
      expect(ran.structuredContent).toStrictEqual({ items: [1, { not: 'a word' }] });

      // Input inputSchema refuses gets the plain input error.
      const refused = await loose.client.callTool({
        name: 'fake_tool',
        arguments: { items: 'one word' },
      });
      expect(refused.isError).toBe(true);
      expect(textOf(refused).split('\n')).toStrictEqual([
        "The input for fake_tool isn't valid, so nothing was done. Fix it and call fake_tool again.",
        'items: Invalid input: expected array, received string',
      ]);
    } finally {
      await loose.close();
    }
  });

  it('runTool on its own checks inputSchema, never advertisedSchema', async () => {
    const ctx = {
      api: createLocalApi(local.url),
      now: () => SEED_NOW,
      client: () => 'claude-code',
    };

    const ran = await runTool(looseTool, { items: [42] }, ctx);
    const refused = await runTool(looseTool, { items: ['word'], extra: true }, ctx);

    expect(ran.isError).toBeFalsy();
    expect(ran.structuredContent).toStrictEqual({ items: [42] });
    expect(refused.isError).toBe(true);
    expect(textOf(refused).split('\n')[1]).toBe('input: Unrecognized key: "extra"');
  });

  it('leaves a tool without one showing its inputSchema', async () => {
    const { tools } = await connected.client.listTools();
    const lint = tools.find((tool) => tool.name === 'lint_blueprint');
    expect(lint?.inputSchema).toMatchObject({
      type: 'object',
      required: ['journeyId'],
      additionalProperties: false,
    });
    expect(
      TOOLS.filter((tool) => tool.advertisedSchema !== undefined).map((tool) => tool.name),
    ).toStrictEqual(['suggest_changes', 'record_branch', 'propose_change']);
  });

  it('keeps every advertised schema under 60 KB, and reports their sizes', async () => {
    const { tools } = await connected.client.listTools();
    const sizes = Object.fromEntries(
      TOOLS.filter((tool) => tool.advertisedSchema !== undefined).map((tool) => [
        tool.name,
        Buffer.byteLength(
          JSON.stringify(tools.find((listed) => listed.name === tool.name)?.inputSchema),
          'utf8',
        ),
      ]),
    );

    console.info(`Advertised input schema sizes in bytes: ${JSON.stringify(sizes)}`);
    expect(Object.keys(sizes)).toStrictEqual([
      'suggest_changes',
      'record_branch',
      'propose_change',
    ]);
    for (const [name, size] of Object.entries(sizes)) {
      expect(size, name).toBeLessThan(60_000);
    }
  });
});
