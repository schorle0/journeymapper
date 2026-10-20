import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  blueprintContext,
  checkInvariants,
  elementDetail,
  emptySnapshot,
  previewSuggestion,
} from '@journeymapper/model';
import type { Id, JourneyList, JourneySnapshot, Suggestion } from '@journeymapper/model';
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
  postWithoutOrigin,
  readCommandsFixture,
  readFixture,
  SEED_NOW,
  snapshotBranches,
  snapshotStore,
  startSeededServer,
} from './testing.js';
import type { ConnectedClient, SeededServer } from './testing.js';
import { TOOLS } from './tools/index.js';
import type { ToolDefinition } from './tools/index.js';
import { unknownJourneyMessage } from './tools/lint-blueprint.js';
import { ONE_BRANCH_MESSAGE } from './tools/record-branch.js';
import { ONE_TARGET_MESSAGE } from './tools/suggest-changes.js';

// The MCP contract tests (MCP-CONTRACT 9, BRANCH-CONTRACT 5), each against a fresh seeded local
// server through a real MCP client: every tool with valid input, invalid input and a refusal in
// plain words, with the log's last seq and the state checked after every single call (section 6,
// part 4); `record_branch` moving the branches table only; the fixtures and the guide's worked
// example filed through `suggest_changes`; the `map_document` prompt followed end to end with no
// model, the tests playing Claude's part; and section 6, part 1: only `api.ts` calls `fetch`, and
// it knows exactly seven requests. Last, that a tool's `advertisedSchema` is what `tools/list`
// shows while its `inputSchema` is what gets checked.

let local: SeededServer;
let connected: ConnectedClient;

beforeEach(async () => {
  local = await startSeededServer();
  connected = await connectClient(
    createMcpServer({ api: createLocalApi(local.url), now: () => SEED_NOW }),
  );
});

afterEach(async () => {
  await connected.close();
  await local.close();
});

const UNKNOWN_ID = `01J${'Z'.repeat(23)}`;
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
  invalid: Record<string, unknown>;
  /** Every input problem the invalid call is told about, one per line. */
  issues: string[];
  /** Well-formed input naming something that doesn't exist, and the plain error it gets. */
  refused?: () => { args: Record<string, unknown>; message: string };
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
    sentence: () => `'${FRAILTY_NAME}' at depth 2: 5 stages, 6 lanes, 27 elements.`,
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
            ' If every line were accepted, lint would warn about 2 things; see lintAfter.',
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
  },
  lint_blueprint: {
    valid: () => ({ journeyId: frailtyId() }),
    sentence: () => `'${FRAILTY_NAME}' has 3 lint warnings.`,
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
};

describe('every tool', () => {
  it('covers all nine tools, in the order tools/list shows them', async () => {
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

    it('answers valid input with its sentence and its result as JSON, and changes nothing', async () => {
      const { valid, sentence } = toolCase();

      const result = await callChecked(name, valid());

      const structured = structuredOf(result);
      const [first, blank, ...json] = textOf(result).split('\n');
      const expected = sentence();
      if (typeof expected === 'string') {
        expect(first).toBe(expected);
      } else {
        expect(first).toMatch(expected);
      }
      expect(blank).toBe('');
      expect(json.join('\n')).toBe(JSON.stringify(structured, null, 2));
    });

    it('answers invalid input with a plain error, and changes nothing', async () => {
      const { invalid, issues } = toolCase();

      const result = await callChecked(name, invalid);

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

      const result = await callChecked(name, args);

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

  it('leaves the branches table as it was for every tool but record_branch', async () => {
    const branches = snapshotBranches(local.store);

    for (const name of Object.keys(TOOL_CASES).filter((tool) => tool !== 'record_branch')) {
      const toolCase = TOOL_CASES[name];
      if (toolCase === undefined) {
        continue;
      }
      if (name === 'suggest_changes') {
        // Filing a suggestion writes the suggestions table; the branches are checked above.
        continue;
      }
      await callChecked(name, toolCase.valid());
      await callChecked(name, toolCase.invalid);
      expect(snapshotBranches(local.store), name).toStrictEqual(branches);
    }
  });

  it('reads version 1 with get_blueprint_context and version "official", and says NO_VERSION without one', async () => {
    const official = await callChecked('get_blueprint_context', {
      depth: 2,
      journeyId: frailtyId(),
      version: 'official',
    });

    expect(structuredOf(official)).toMatchObject({ depth: 2, version: 'official' });
    expect(textOf(official).split('\n')[0]).toBe(
      `'${FRAILTY_NAME}' at depth 2, official version 1: 5 stages, 6 lanes, 27 elements.`,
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

// --- The MCP rule, part 1 ----------------------------------------------------------------------

describe('the MCP rule, part 1: the MCP server can only ask for seven things', () => {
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

    const callers = files
      .filter((file) => file !== 'api.ts')
      .filter((file) => /\bfetch\s*\(/.test(readFileSync(join(SOURCE_DIR, file), 'utf8')));

    expect(callers).toStrictEqual([]);
    expect(readFileSync(join(SOURCE_DIR, 'api.ts'), 'utf8')).toMatch(/\bfetchImpl\(/);
  });

  it("names only the seven requests' methods and paths in api.ts", () => {
    const source = readFileSync(join(SOURCE_DIR, 'api.ts'), 'utf8');
    const methods = new Set(
      Array.from(source.matchAll(/'(GET|POST|PUT|PATCH|DELETE)'/g), (m) => m[1]),
    );
    const paths = new Set(Array.from(source.matchAll(/['`](\/api\/[A-Za-z/]*)/g), (m) => m[1]));

    expect([...methods].toSorted()).toStrictEqual(['GET', 'POST']);
    // `/api/journeys/` is the start of `/api/journeys/:id/gaps`, whose id is spliced in.
    expect([...paths].toSorted()).toStrictEqual([
      '/api/branches',
      '/api/branches/record',
      '/api/health',
      '/api/journeys/',
      '/api/state',
      '/api/suggestions',
    ]);
    expect(source).toContain('/gaps`');
  });

  it('makes exactly the seven requests: health, state, suggestions (read and file), branches (list and record) and gaps', async () => {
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
      'baseUrl',
      'fileSuggestion',
      'gaps',
      'health',
      'listBranches',
      'listSuggestions',
      'recordBranch',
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

    expect(new Set(sent)).toStrictEqual(
      new Set([
        'GET /api/health',
        'GET /api/state',
        'GET /api/suggestions',
        'POST /api/suggestions',
        'GET /api/branches',
        'POST /api/branches/record',
        `GET /api/journeys/${UNKNOWN_ID}/gaps`,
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
      // A journey's id is part of the gaps path; the route is what counts.
      sent.push(`${init?.method ?? 'GET'} ${url.pathname.replace(/\/[0-9A-Z]{26}\//, '/:id/')}`);
      return await fetch(input, init);
    };
    const watched = await connectClient(
      createMcpServer({ api: createLocalApi(local.url, recording), now: () => SEED_NOW }),
    );
    try {
      for (const name of Object.keys(TOOL_CASES)) {
        const toolCase = TOOL_CASES[name];
        if (toolCase === undefined) {
          continue;
        }
        await watched.client.callTool({ name, arguments: toolCase.valid() });
        await watched.client.callTool({ name, arguments: toolCase.invalid });
      }
      await watched.client.getPrompt({
        name: 'map_document',
        arguments: { document: readFixture('discharge-document.md') },
      });
      await watched.client.getPrompt({
        name: 'structure_account',
        arguments: { account: readFixture('account-nurse.md') },
      });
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
      ].toSorted(),
    );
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
    ).toStrictEqual(['suggest_changes', 'record_branch']);
  });
});
