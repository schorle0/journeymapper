import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';

import { apply, applyAll } from '../apply/index.js';
import { encodeUlid } from '../ids.js';
import {
  BLUEPRINT_COMMAND_TYPES,
  CommandSchema,
  RECORD_COMMAND_TYPES,
  WORKSPACE_COMMAND_TYPES,
} from '../schemas/commands.js';
import { cellElementIds } from '../snapshot.js';
import {
  deepFreeze,
  detailedJourneyCommands,
  entityAt,
  fixedFreshness,
  fixtureBinding,
  fixtureId,
  IDS,
  RICH_IDS,
  richJourneyCommands,
  richJourneySnapshot,
  smallJourneyCommands,
  smallJourneySnapshot,
  VISUAL_IDS,
  visualJourneyCommands,
  visualJourneySnapshot,
} from '../testing/index.js';
import type { Actor, Command, Id, JourneySnapshot } from '../types.js';
import {
  DraftCommandSchema,
  IdOrPlaceholderSchema,
  MAX_SUGGESTION_COMMANDS,
  PLACEHOLDER_PATTERN,
  PlaceholderSchema,
  resolveDraft,
  SUGGESTION_ISSUE_CODES,
  SuggestionIssueSchema,
} from './draft.js';
import type { ResolveContext, SuggestionIssue } from './draft.js';

// Unit tests for draft commands and resolveDraft (docs/MCP-CONTRACT.md sections 3.1 to 3.3).

const S = smallJourneySnapshot;
const R = richJourneySnapshot;
const { arrive, assess, goHome } = IDS.stages;
const { patient, ward, agent } = IDS.lanes;
const E = IDS.elements;

const NOW = '2026-10-18T09:30:00.000Z';
const CLAUDE: Actor = { kind: 'assistant', client: 'claude-code' };
const CLAUDE_FRESHNESS = { verifiedAt: NOW, verifiedBy: CLAUDE };
const TYPE_LIST = BLUEPRINT_COMMAND_TYPES.join(', ');

/** Ids minted for the tests: their own time range, apart from fixture and generated ids. */
function mintedId(n: number): Id {
  return encodeUlid(2_100_000_000_000 + n, new Uint8Array(10));
}

/** A context whose `newId` mints `mintedId(0)`, `mintedId(1)`, … and records what it drew. */
function setup(): { ctx: ResolveContext; drawn: Id[] } {
  const drawn: Id[] = [];
  const ctx: ResolveContext = {
    newId: () => {
      const id = mintedId(drawn.length);
      drawn.push(id);
      return id;
    },
    now: NOW,
    actor: CLAUDE,
  };
  return { ctx, drawn };
}

interface Resolved {
  commands: Command[];
  ids: Record<string, Id>;
  after: JourneySnapshot;
  drawn: Id[];
}

function resolved(base: JourneySnapshot, drafts: unknown): Resolved {
  const { ctx, drawn } = setup();
  const result = resolveDraft(base, drafts, ctx);
  if (!result.ok) {
    throw new Error(`Expected success:\n${result.issues.map((i) => i.message).join('\n')}`);
  }
  return { ...result, drawn };
}

function problems(
  base: JourneySnapshot,
  drafts: unknown,
): { issues: SuggestionIssue[]; drawn: Id[] } {
  const { ctx, drawn } = setup();
  const result = resolveDraft(base, drafts, ctx);
  if (result.ok) {
    throw new Error('Expected issues, but the draft resolved.');
  }
  return { issues: result.issues, drawn };
}

function stageDraft(name: string, fields: Record<string, unknown> = {}): Record<string, unknown> {
  return { type: 'addStage', stage: { name, ...fields } };
}

function laneDraft(name: string, fields: Record<string, unknown> = {}): Record<string, unknown> {
  return { type: 'addLane', lane: { kind: 'frontstage', name, ...fields } };
}

function elementDraft(
  title: string,
  fields: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    type: 'addElement',
    element: { stageId: assess, laneId: ward, type: 'action', title, ...fields },
  };
}

function rename(stageId: string, name: string): Record<string, unknown> {
  return { type: 'renameStage', stageId, name };
}

function commandAt<T extends Command['type']>(
  commands: readonly Command[],
  index: number,
  type: T,
): Extract<Command, { type: T }> {
  const command = commands[index];
  if (command?.type !== type) {
    throw new Error(`Command ${index} isn't ${type}.`);
  }
  return command as Extract<Command, { type: T }>;
}

// --- Placeholders ------------------------------------------------------------------------------

describe('placeholders', () => {
  it('match "$", a letter, then up to 63 letters, digits, "_" or "-"', () => {
    for (const valid of ['$assess', '$call-family', '$a', '$A_1-b', `$${'a'.repeat(64)}`]) {
      expect(PLACEHOLDER_PATTERN.test(valid), valid).toBe(true);
      expect(PlaceholderSchema.safeParse(valid).success, valid).toBe(true);
    }
    for (const invalid of [
      '$',
      '$1a',
      'assess',
      '$a b',
      `$${'a'.repeat(65)}`,
      '$é',
      '$-a',
      S.journey.id,
    ]) {
      expect(PLACEHOLDER_PATTERN.test(invalid), invalid).toBe(false);
      expect(PlaceholderSchema.safeParse(invalid).success, invalid).toBe(false);
    }
  });

  it('IdOrPlaceholderSchema takes a ULID or a placeholder, with one plain message otherwise', () => {
    expect(IdOrPlaceholderSchema.safeParse(assess).success).toBe(true);
    expect(IdOrPlaceholderSchema.safeParse('$assess').success).toBe(true);
    for (const invalid of ['stage-1', assess.toLowerCase(), '', '$', `${assess}x`]) {
      const result = IdOrPlaceholderSchema.safeParse(invalid);
      expect(result.success, invalid).toBe(false);
      expect(result.error?.issues.map((issue) => issue.message)).toEqual([
        'must be a 26-character ULID or a placeholder such as "$assess"',
      ]);
    }
  });
});

// --- Draft command schema ----------------------------------------------------------------------

describe('DraftCommandSchema', () => {
  it('is a union over exactly the 39 blueprint commands', () => {
    expect(DraftCommandSchema.options.map((option) => option.shape.type.value)).toEqual([
      ...BLUEPRINT_COMMAND_TYPES,
    ]);
  });

  it('accepts every command of the fixtures as it is', () => {
    for (const command of [
      ...smallJourneyCommands,
      ...detailedJourneyCommands,
      ...richJourneyCommands,
    ]) {
      expect(CommandSchema.safeParse(command).success).toBe(true);
      expect(DraftCommandSchema.safeParse(command).success, command.type).toBe(true);
    }
  });

  it('R1: accepts a placeholder in every reference field and id list', () => {
    const drafts: unknown[] = [
      { type: 'renameStage', stageId: '$s', name: 'Assess' },
      { type: 'moveStage', stageId: '$s', toIndex: 0 },
      { type: 'removeStage', stageId: '$s', cascade: true },
      { type: 'moveLane', laneId: '$l', toIndex: 0 },
      { type: 'removeLane', laneId: '$l' },
      elementDraft('Call', { stageId: '$s', laneId: '$l', childJourneyId: '$j' }),
      { type: 'updateElement', elementId: '$e', patch: { title: 'Call' } },
      { type: 'moveElement', elementId: '$e', stageId: '$s', laneId: '$l', slot: 0 },
      { type: 'removeElement', elementId: '$e' },
      { type: 'linkElements', link: { from: '$e', to: '$f', kind: 'flow' } },
      { type: 'unlinkElements', linkId: '$k' },
      { type: 'setIntendedOutcome', stageId: '$s', intendedOutcome: '' },
      {
        type: 'addOutcome',
        outcome: { stageId: '$s', level: 'person', statement: 'x', metricIds: ['$m'] },
      },
      { type: 'removeOutcome', outcomeId: '$o' },
      { type: 'attachMetric', outcomeId: '$o', metricId: '$m' },
      { type: 'detachMetric', outcomeId: '$o', metricId: '$m' },
      { type: 'verifyElement', elementId: '$e' },
      { type: 'bindAgent', elementId: '$e', binding: fixtureBinding },
      { type: 'unbindAgent', elementId: '$e' },
      { type: 'addHardLimit', hardLimit: { text: 'Never alone', appliesTo: ['$e', '$s', assess] } },
      { type: 'removeHardLimit', hardLimitId: '$h' },
      { type: 'addDetailPage', page: { elementId: '$e', kind: 'note', title: 'Notes', body: '' } },
      { type: 'updateDetailPage', pageId: '$p', patch: { body: 'More' } },
      { type: 'removeDetailPage', pageId: '$p' },
      { type: 'attachChildJourney', elementId: '$e', childJourneyId: '$j' },
      { type: 'detachChildJourney', elementId: '$e' },
    ];
    for (const draft of drafts) {
      const result = DraftCommandSchema.safeParse(draft);
      expect(result.error?.issues ?? [], JSON.stringify(draft)).toEqual([]);
    }
  });

  it('R2: accepts a placeholder or nothing as the id of what a command creates', () => {
    const created: unknown[] = [
      stageDraft('Assess', { id: '$assess' }),
      stageDraft('Assess'),
      laneDraft('Ward', { id: '$ward' }),
      laneDraft('Ward'),
      elementDraft('Call', { id: '$call' }),
      elementDraft('Call'),
      {
        type: 'linkElements',
        link: { id: '$link', from: E.admissionCheck, to: E.leaveWard, kind: 'flow' },
      },
      { type: 'linkElements', link: { from: E.admissionCheck, to: E.leaveWard, kind: 'flow' } },
      {
        type: 'addOutcome',
        outcome: { id: '$o', stageId: assess, level: 'business', statement: '' },
      },
      { type: 'addOutcome', outcome: { stageId: assess, level: 'business', statement: '' } },
      {
        type: 'addDetailPage',
        page: { id: '$p', elementId: E.leaveWard, kind: 'manual', title: 'How', body: '' },
      },
      {
        type: 'addDetailPage',
        page: { elementId: E.leaveWard, kind: 'manual', title: 'How', body: '' },
      },
      { type: 'addHardLimit', hardLimit: { id: '$h', text: 'Never alone', appliesTo: [] } },
      { type: 'addHardLimit', hardLimit: { text: 'Never alone', appliesTo: [] } },
      {
        type: 'setPurpose',
        purpose: { id: '$purpose', identity: 'a', intent: 'b', operations: 'c' },
      },
      { type: 'setPurpose', purpose: { identity: 'a', intent: 'b', operations: 'c' } },
    ];
    for (const draft of created) {
      expect(DraftCommandSchema.safeParse(draft).success, JSON.stringify(draft)).toBe(true);
    }
  });

  it('R3: accepts left-out positions for new stages, lanes and elements and for moveElement only', () => {
    expect(DraftCommandSchema.safeParse(stageDraft('Assess')).success).toBe(true);
    expect(DraftCommandSchema.safeParse(laneDraft('Ward')).success).toBe(true);
    expect(DraftCommandSchema.safeParse(elementDraft('Call')).success).toBe(true);
    expect(
      DraftCommandSchema.safeParse({
        type: 'moveElement',
        elementId: E.leaveWard,
        stageId: assess,
        laneId: ward,
      }).success,
    ).toBe(true);
    // moveStage.toIndex and moveLane.toIndex stay required.
    expect(DraftCommandSchema.safeParse({ type: 'moveStage', stageId: assess }).success).toBe(
      false,
    );
    expect(DraftCommandSchema.safeParse({ type: 'moveLane', laneId: ward }).success).toBe(false);
  });

  it('R4: accepts left-out freshness on addElement, addDetailPage and verifyElement only', () => {
    expect(DraftCommandSchema.safeParse(elementDraft('Call')).success).toBe(true);
    expect(
      DraftCommandSchema.safeParse({
        type: 'addDetailPage',
        page: { elementId: E.leaveWard, kind: 'note', title: 'Notes', body: '' },
      }).success,
    ).toBe(true);
    expect(
      DraftCommandSchema.safeParse({ type: 'verifyElement', elementId: E.leaveWard }).success,
    ).toBe(true);
    // A freshness that is given must be whole.
    expect(
      DraftCommandSchema.safeParse({
        type: 'verifyElement',
        elementId: E.leaveWard,
        freshness: { verifiedAt: NOW },
      }).success,
    ).toBe(false);
  });

  it('R5: accepts a left-out intended outcome, metric list, audience and refs', () => {
    const draft = DraftCommandSchema.safeParse({
      type: 'addOutcome',
      outcome: { stageId: assess, level: 'person', statement: 'Home safely' },
    });
    expect(draft.success).toBe(true);
    expect(DraftCommandSchema.safeParse(stageDraft('Assess')).success).toBe(true);
    expect(
      DraftCommandSchema.safeParse({
        type: 'addDetailPage',
        page: {
          elementId: E.leaveWard,
          kind: 'note',
          title: 'Notes',
          body: '',
          freshness: fixedFreshness,
        },
      }).success,
    ).toBe(true);
  });

  it('keeps everything else as strict as the command schemas', () => {
    const rejected: unknown[] = [
      { ...stageDraft('Assess'), colour: 'red' }, // unknown key on the command
      stageDraft('Assess', { colour: 'red' }), // unknown key inside
      stageDraft('   '), // blank name
      stageDraft('Assess', { order: -1 }),
      elementDraft('Call', { detailIds: [] }), // new elements never carry detailIds
      elementDraft('Call', { slot: 1.5 }),
      { type: 'updateElement', elementId: E.leaveWard, patch: {} }, // a patch must set something
      { type: 'renameStage', stageId: 'stage-1', name: 'Assess' },
      { type: 'addHardLimit', hardLimit: { text: 'x', appliesTo: ['$e', '$e'] } }, // a set
      {
        type: 'addOutcome',
        outcome: { stageId: assess, level: 'person', statement: 'x', metricIds: [assess, assess] },
      },
      { type: 'moveStage', stageId: assess, toIndex: 0, extra: true },
    ];
    for (const draft of rejected) {
      expect(DraftCommandSchema.safeParse(draft).success, JSON.stringify(draft)).toBe(false);
    }
  });

  it('rejects record and workspace commands', () => {
    const evidence = {
      type: 'addEvidence',
      evidence: {
        id: fixtureId(500),
        attachedTo: E.leaveWard,
        strength: 'anecdote',
        summary: 'A nurse said so.',
        source: 'Interview',
        addedBy: CLAUDE,
        addedAt: NOW,
      },
    };
    const service = {
      type: 'createService',
      service: { id: fixtureId(501), name: 'Care', audience: '' },
    };
    const journey = {
      type: 'createJourney',
      journey: { id: fixtureId(502), serviceId: IDS.service, name: 'Discharge' },
    };
    for (const draft of [
      evidence,
      service,
      journey,
      { type: 'removeMetric', metricId: fixtureId(503) },
    ]) {
      expect(DraftCommandSchema.safeParse(draft).success, draft.type).toBe(false);
    }
  });

  it('converts to JSON Schema, with descriptions Claude reads', () => {
    const json = z.toJSONSchema(DraftCommandSchema);
    const text = JSON.stringify(json);
    const bytes = utf8Length(text);
    (globalThis as unknown as { console: { info: (line: string) => void } }).console.info(
      `DraftCommandSchema as JSON Schema: ${bytes} bytes (${(bytes / 1024).toFixed(1)} KB)`,
    );
    expect(bytes).toBeLessThan(60 * 1024);

    const members =
      (json as { oneOf?: { description?: string }[]; description?: string }).oneOf ?? [];
    expect(members).toHaveLength(39);
    expect(json.description).toMatch(/placeholder/);
    for (const member of members) {
      expect(member.description).toBeTypeOf('string');
    }
    expect(text).toContain('Give a placeholder such as \\"$assess\\"');
    expect(text).toContain('Leave it out to put it at the end.');
    expect(text).toContain('verified by you');
  });

  it('says "this call" in the id fields, never "suggestion": suggest_changes, record_branch and propose_change all advertise it', () => {
    const text = JSON.stringify(z.toJSONSchema(DraftCommandSchema));
    expect(text).toContain('so later commands in this call can refer to it');
    expect(text).toContain('the placeholder an earlier command in this call defined for one');
    expect(text).not.toMatch(/suggestion/i);
  });
});

/** The length of a string in UTF-8 bytes. */
function utf8Length(text: string): number {
  let bytes = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

// --- Issues ------------------------------------------------------------------------------------

describe('SuggestionIssueSchema', () => {
  it('takes the seven issue codes and the model error codes', () => {
    for (const code of [...SUGGESTION_ISSUE_CODES, 'NOT_FOUND', 'AGENT_LANE_REQUIRED']) {
      expect(
        SuggestionIssueSchema.safeParse({ index: 3, path: 'element.stageId', code, message: 'x' })
          .success,
        code,
      ).toBe(true);
    }
    expect(
      SuggestionIssueSchema.safeParse({ index: null, path: '', code: 'EMPTY', message: 'x' })
        .success,
    ).toBe(true);
  });

  it('is strict', () => {
    const issue = { index: 0, path: '', code: 'EMPTY', message: 'x' };
    expect(SuggestionIssueSchema.safeParse({ ...issue, code: 'BROKEN' }).success).toBe(false);
    expect(SuggestionIssueSchema.safeParse({ ...issue, extra: 1 }).success).toBe(false);
    expect(SuggestionIssueSchema.safeParse({ ...issue, index: -1 }).success).toBe(false);
    expect(SuggestionIssueSchema.safeParse({ ...issue, index: 1.5 }).success).toBe(false);
  });

  it('matches the SuggestionIssue type', () => {
    expectTypeOf<z.infer<typeof SuggestionIssueSchema>>().toEqualTypeOf<SuggestionIssue>();
  });
});

// --- Pass 1: the list --------------------------------------------------------------------------

describe('resolveDraft, pass 1: the list', () => {
  it('EMPTY for anything but a list', () => {
    for (const input of [{}, 'addStage', null, undefined, 42, { commands: [] }]) {
      expect(problems(S, input).issues).toEqual([
        {
          index: null,
          path: '',
          code: 'EMPTY',
          message: "The commands aren't a list. Send them as a list of 1 to 500 draft commands.",
        },
      ]);
    }
  });

  it('EMPTY for an empty list', () => {
    expect(problems(S, []).issues).toEqual([
      {
        index: null,
        path: '',
        code: 'EMPTY',
        message: 'The suggestion has no commands. Send a list of 1 to 500 draft commands.',
      },
    ]);
  });

  it('TOO_MANY above 500, without looking at the commands', () => {
    const { issues, drawn } = problems(
      S,
      Array.from({ length: 501 }, () => null),
    );
    expect(issues).toEqual([
      {
        index: null,
        path: '',
        code: 'TOO_MANY',
        message:
          'The suggestion has 501 commands, and one suggestion can hold at most 500. Split the work into several suggestions.',
      },
    ]);
    expect(drawn).toEqual([]);
  });

  it('takes exactly 500', () => {
    expect(MAX_SUGGESTION_COMMANDS).toBe(500);
    const drafts = Array.from({ length: 500 }, (_, n) => rename(assess, `Assess ${n}`));
    const result = resolved(S, drafts);
    expect(result.commands).toHaveLength(500);
    expect(entityAt(result.after.stages, assess).name).toBe('Assess 499');
  });
});

// --- Pass 2: each command on its own -----------------------------------------------------------

describe('resolveDraft, pass 2: each command on its own', () => {
  it('NOT_ALLOWED for a record command, as in the contract', () => {
    const evidence = {
      type: 'addEvidence',
      evidence: { id: fixtureId(500), attachedTo: E.leaveWard },
    };
    expect(problems(S, [rename(assess, 'Assess needs'), evidence]).issues).toEqual([
      {
        index: 1,
        path: '',
        code: 'NOT_ALLOWED',
        message: `Command 2 (addEvidence): evidence can't go in a suggestion. A suggestion holds blueprint commands only: ${TYPE_LIST}.`,
      },
    ]);
  });

  it('NOT_ALLOWED for every record and workspace command', () => {
    const drafts = [...RECORD_COMMAND_TYPES, ...WORKSPACE_COMMAND_TYPES].map((type) => ({ type }));
    const { issues } = problems(S, drafts);
    expect(issues.map((issue) => [issue.index, issue.code, issue.path])).toEqual(
      drafts.map((_, index) => [index, 'NOT_ALLOWED', '']),
    );
    expect(issues.map((issue) => issue.message.split(':')[0])).toEqual([
      'Command 1 (addEvidence)',
      'Command 2 (removeEvidence)',
      'Command 3 (addMetric)',
      'Command 4 (removeMetric)',
      'Command 5 (setMetricSeries)',
      'Command 6 (createService)',
      'Command 7 (createJourney)',
      'Command 8 (releaseVersion)',
    ]);
    expect(issues[3]?.message).toBe(
      `Command 4 (removeMetric): a metric can't go in a suggestion. A suggestion holds blueprint commands only: ${TYPE_LIST}.`,
    );
    expect(issues[6]?.message).toBe(
      `Command 7 (createJourney): a new journey can't go in a suggestion. A suggestion holds blueprint commands only: ${TYPE_LIST}. ` +
        'To propose a whole new journey, send the suggestion with newJourney.',
    );
  });

  it('INVALID_DRAFT for an unknown, missing or non-string type, or a value that is no command', () => {
    const { issues } = problems(S, [
      { type: 'addStep', step: {} },
      { stage: { name: 'Assess' } },
      { type: 5 },
      'addStage',
      null,
      [],
    ]);
    expect(issues).toEqual([
      {
        index: 0,
        path: 'type',
        code: 'INVALID_DRAFT',
        message: `Command 1, type: "addStep" isn't a draft command type. Use one of: ${TYPE_LIST}.`,
      },
      {
        index: 1,
        path: 'type',
        code: 'INVALID_DRAFT',
        message: `Command 2, type: is missing. Use one of: ${TYPE_LIST}.`,
      },
      {
        index: 2,
        path: 'type',
        code: 'INVALID_DRAFT',
        message: `Command 3, type: must be a string. Use one of: ${TYPE_LIST}.`,
      },
      ...[3, 4, 5].map((index) => ({
        index,
        path: '',
        code: 'INVALID_DRAFT',
        message: `Command ${index + 1}: isn't a command. Send an object with a type, one of: ${TYPE_LIST}.`,
      })),
    ]);
  });

  it('INVALID_DRAFT for each schema issue, with its path', () => {
    const { issues } = problems(S, [
      {
        type: 'addElement',
        element: { stageId: 'stage-1', laneId: ward, type: 'action', title: '  ', colour: 'red' },
      },
    ]);
    expect(issues).toHaveLength(3);
    expect(issues).toEqual(
      expect.arrayContaining([
        {
          index: 0,
          path: 'element.stageId',
          code: 'INVALID_DRAFT',
          message:
            'Command 1 (addElement), element.stageId: must be a 26-character ULID or a placeholder such as "$assess".',
        },
        {
          index: 0,
          path: 'element.title',
          code: 'INVALID_DRAFT',
          message: 'Command 1 (addElement), element.title: must not be blank.',
        },
        {
          index: 0,
          path: 'element',
          code: 'INVALID_DRAFT',
          message:
            'Command 1 (addElement), element: "colour" isn\'t a field here. Check the spelling, or leave it out.',
        },
      ]),
    );
  });

  it('says a required field is missing, and names unknown fields on the command itself', () => {
    const { issues } = problems(S, [
      { type: 'addStage', stage: {} },
      { type: 'moveStage', stageId: assess, toIndex: 0, to: 1, at: 2 },
      { type: 'addLane', lane: { kind: 'robots', name: 'Bots' } },
    ]);
    expect(issues).toEqual([
      {
        index: 0,
        path: 'stage.name',
        code: 'INVALID_DRAFT',
        message: 'Command 1 (addStage), stage.name: is required, but it is missing.',
      },
      {
        index: 1,
        path: '',
        code: 'INVALID_DRAFT',
        message:
          'Command 2 (moveStage): "to", "at" aren\'t fields here. Check the spelling, or leave them out.',
      },
      {
        index: 2,
        path: 'lane.kind',
        code: 'INVALID_DRAFT',
        message:
          'Command 3 (addLane "Bots"), lane.kind: Invalid option: expected one of "person"|"frontstage"|"backstage"|"support"|"data"|"agent".',
      },
    ]);
  });

  it('reports every command with a problem at once, and stops before placeholders and applying', () => {
    const { issues, drawn } = problems(S, [
      stageDraft('Assess', { id: '$assess' }),
      { type: 'addEvidence' },
      elementDraft('Call', { stageId: '$nowhere' }), // a placeholder issue: pass 3 never runs
      stageDraft(''),
      rename(fixtureId(999), 'Gone'), // an apply issue: pass 4 never runs
      { type: 'frobnicate' },
    ]);
    expect(issues.map((issue) => [issue.index, issue.code, issue.path])).toEqual([
      [1, 'NOT_ALLOWED', ''],
      [3, 'INVALID_DRAFT', 'stage.name'],
      [5, 'INVALID_DRAFT', 'type'],
    ]);
    expect(drawn).toEqual([]);
  });
});

// --- Pass 3: placeholders ----------------------------------------------------------------------

describe('resolveDraft, pass 3: placeholders', () => {
  it('UNKNOWN_PLACEHOLDER for one never defined, as in the contract', () => {
    const { issues } = problems(S, [
      stageDraft('Assess', { id: '$assess' }),
      laneDraft('Family', { id: '$family' }),
      rename(arrive, 'Arrive on the ward'),
      elementDraft('Call the family', { stageId: '$return', laneId: '$family' }),
    ]);
    expect(issues).toEqual([
      {
        index: 3,
        path: 'element.stageId',
        code: 'UNKNOWN_PLACEHOLDER',
        message:
          'Command 4 (addElement "Call the family"), element.stageId: "$return" isn\'t defined by an earlier command. ' +
          'Define it first, for example in addStage as stage.id "$return", or use the id of an existing stage from get_blueprint_context.',
      },
    ]);
  });

  it('WRONG_PLACEHOLDER_KIND for one of the wrong kind, as in the contract', () => {
    const { issues } = problems(S, [
      stageDraft('Assess', { id: '$assess' }),
      laneDraft('Family', { id: '$family' }),
      elementDraft('Call the family', { id: '$call', stageId: '$assess', laneId: '$family' }),
      rename(arrive, 'Arrive'),
      rename(goHome, 'Go home'),
      { type: 'linkElements', link: { from: '$call', to: '$assess', kind: 'flow' } },
    ]);
    expect(issues).toEqual([
      {
        index: 5,
        path: 'link.to',
        code: 'WRONG_PLACEHOLDER_KIND',
        message:
          'Command 6 (linkElements), link.to: "$assess" is a stage, but link.to needs an element.',
      },
    ]);
  });

  it('UNKNOWN_PLACEHOLDER for one used before a later command defines it', () => {
    const { issues } = problems(S, [
      elementDraft('Call', { stageId: '$return' }),
      stageDraft('Return home', { id: '$return' }),
      elementDraft('Book', { laneId: '$return' }),
      elementDraft('Ring', { laneId: '$later' }),
      laneDraft('Later', { id: '$later' }),
    ]);
    expect(issues).toEqual([
      {
        index: 0,
        path: 'element.stageId',
        code: 'UNKNOWN_PLACEHOLDER',
        message:
          'Command 1 (addElement "Call"), element.stageId: "$return" isn\'t defined by an earlier command: command 2 defines it. ' +
          'Put command 2 before this one, or use the id of an existing stage from get_blueprint_context.',
      },
      {
        index: 2,
        path: 'element.laneId',
        code: 'WRONG_PLACEHOLDER_KIND',
        message:
          'Command 3 (addElement "Book"), element.laneId: "$return" is a stage, but element.laneId needs a lane.',
      },
      {
        index: 3,
        path: 'element.laneId',
        code: 'UNKNOWN_PLACEHOLDER',
        message:
          'Command 4 (addElement "Ring"), element.laneId: "$later" isn\'t defined by an earlier command: command 5 defines it. ' +
          'Put command 5 before this one, or use the id of an existing lane from get_blueprint_context.',
      },
    ]);
  });

  it('UNKNOWN_PLACEHOLDER when a later command defines it as something else, or the command itself does', () => {
    const { issues } = problems(S, [
      elementDraft('Call', { stageId: '$x' }),
      laneDraft('X', { id: '$x' }),
      { type: 'linkElements', link: { id: '$self', from: '$self', to: E.leaveWard, kind: 'flow' } },
    ]);
    expect(issues.map((issue) => [issue.index, issue.code, issue.path, issue.message])).toEqual([
      [
        0,
        'UNKNOWN_PLACEHOLDER',
        'element.stageId',
        'Command 1 (addElement "Call"), element.stageId: "$x" isn\'t defined by an earlier command, and command 2 defines it as a lane, but element.stageId needs a stage.',
      ],
      [
        2,
        'UNKNOWN_PLACEHOLDER',
        'link.from',
        'Command 3 (linkElements), link.from: "$self" is the id this command creates, so it can\'t also be used here. ' +
          'Define it in an earlier command, or use the id of an existing element from get_blueprint_context.',
      ],
    ]);
  });

  it('UNKNOWN_PLACEHOLDER where a metric or a journey id goes', () => {
    const { issues } = problems(S, [
      {
        type: 'addOutcome',
        outcome: {
          id: '$o',
          stageId: assess,
          level: 'person',
          statement: 'Safe',
          metricIds: [RICH_IDS.metrics.delays, '$m'],
        },
      },
      { type: 'attachMetric', outcomeId: '$o', metricId: '$m' },
      { type: 'attachChildJourney', elementId: E.leaveWard, childJourneyId: '$home' },
      elementDraft('Settle in', { childJourneyId: '$home' }),
    ]);
    const metric =
      '"$m" is a placeholder, but {field} needs the id of an existing metric, and no command in a suggestion creates metrics. ' +
      "Use an existing metric's id from get_blueprint_context.";
    const journey =
      '"$home" is a placeholder, but {field} needs the id of an existing journey, and no command in a suggestion creates journeys. ' +
      "Use an existing journey's id from list_journeys.";
    expect(issues).toEqual([
      {
        index: 0,
        path: 'outcome.metricIds.1',
        code: 'UNKNOWN_PLACEHOLDER',
        message: `Command 1 (addOutcome "Safe"), outcome.metricIds.1: ${metric.replace('{field}', 'outcome.metricIds')}`,
      },
      {
        index: 1,
        path: 'metricId',
        code: 'UNKNOWN_PLACEHOLDER',
        message: `Command 2 (attachMetric), metricId: ${metric.replace('{field}', 'metricId')}`,
      },
      {
        index: 2,
        path: 'childJourneyId',
        code: 'UNKNOWN_PLACEHOLDER',
        message: `Command 3 (attachChildJourney), childJourneyId: ${journey.replace('{field}', 'childJourneyId')}`,
      },
      {
        index: 3,
        path: 'element.childJourneyId',
        code: 'UNKNOWN_PLACEHOLDER',
        message: `Command 4 (addElement "Settle in"), element.childJourneyId: ${journey.replace('{field}', 'element.childJourneyId')}`,
      },
    ]);
  });

  it('DUPLICATE_PLACEHOLDER at the second definition', () => {
    const { issues } = problems(S, [
      stageDraft('Assess', { id: '$assess' }),
      rename('$assess', 'Assess needs'),
      stageDraft('Assess again', { id: '$assess' }),
      elementDraft('Call', { id: '$assess' }),
    ]);
    expect(issues).toEqual([
      {
        index: 2,
        path: 'stage.id',
        code: 'DUPLICATE_PLACEHOLDER',
        message:
          'Command 3 (addStage "Assess again"), stage.id: "$assess" is already defined by command 1, and a placeholder can be defined only once. ' +
          'Give this stage a placeholder of its own, or leave stage.id out.',
      },
      {
        index: 3,
        path: 'element.id',
        code: 'DUPLICATE_PLACEHOLDER',
        message:
          'Command 4 (addElement "Call"), element.id: "$assess" is already defined by command 1, and a placeholder can be defined only once. ' +
          'Give this element a placeholder of its own, or leave element.id out.',
      },
    ]);
  });

  it('checks hard limits against elements and stages', () => {
    const { issues } = problems(S, [
      { type: 'setPurpose', purpose: { identity: 'a', intent: 'b', operations: 'c' } },
      {
        type: 'linkElements',
        link: { id: '$link', from: E.admissionCheck, to: E.leaveWard, kind: 'flow' },
      },
      {
        type: 'addHardLimit',
        hardLimit: {
          text: 'Never discharge anyone alone at night',
          appliesTo: [assess, '$link', '$gone'],
        },
      },
    ]);
    const prefix = 'Command 3 (addHardLimit "Never discharge anyone alone at night")';
    expect(issues).toEqual([
      {
        index: 2,
        path: 'hardLimit.appliesTo.1',
        code: 'WRONG_PLACEHOLDER_KIND',
        message: `${prefix}, hardLimit.appliesTo.1: "$link" is a link, but hardLimit.appliesTo needs an element or a stage.`,
      },
      {
        index: 2,
        path: 'hardLimit.appliesTo.2',
        code: 'UNKNOWN_PLACEHOLDER',
        message:
          `${prefix}, hardLimit.appliesTo.2: "$gone" isn't defined by an earlier command. Define it first, for example ` +
          'in addElement as element.id "$gone" or in addStage as stage.id "$gone", or use the id of an existing element or stage from get_blueprint_context.',
      },
    ]);
  });

  it('reports every placeholder problem at once, and never applies or draws an id', () => {
    const { issues, drawn } = problems(S, [
      rename(fixtureId(999), 'Gone'), // would fail in pass 4
      rename('$a', 'A'),
      rename('$b', 'B'),
      { type: 'removeOutcome', outcomeId: '$c' },
      stageDraft('One', { id: '$one' }),
      stageDraft('Two', { id: '$one' }),
    ]);
    expect(issues.map((issue) => [issue.index, issue.code, issue.path])).toEqual([
      [1, 'UNKNOWN_PLACEHOLDER', 'stageId'],
      [2, 'UNKNOWN_PLACEHOLDER', 'stageId'],
      [3, 'UNKNOWN_PLACEHOLDER', 'outcomeId'],
      [5, 'DUPLICATE_PLACEHOLDER', 'stage.id'],
    ]);
    expect(drawn).toEqual([]);
  });
});

// --- Pass 4: applying --------------------------------------------------------------------------

describe('resolveDraft, pass 4: applying', () => {
  it("gives the model's code and message, as in the contract", () => {
    const before = Array.from({ length: 8 }, (_, n) => rename(arrive, `Arrive ${n}`));
    const ride = elementDraft('Book a ride', {
      id: '$ride',
      type: 'agentTask',
      laneId: ward,
      agent: fixtureBinding,
    });
    const { issues, drawn } = problems(S, [...before, ride]);

    const command: Command = {
      type: 'addElement',
      element: {
        id: drawn[0] ?? '',
        stageId: assess,
        laneId: ward,
        slot: 2,
        type: 'agentTask',
        title: 'Book a ride',
        agent: fixtureBinding,
        freshness: CLAUDE_FRESHNESS,
      },
    };
    const own = apply(S, command, CLAUDE);
    if (own.ok) {
      throw new Error('The agent task should be refused.');
    }
    expect(own.error.code).toBe('AGENT_LANE_REQUIRED');
    expect(issues).toEqual([
      {
        index: 8,
        path: '',
        code: 'AGENT_LANE_REQUIRED',
        message: `Command 9 (addElement "Book a ride"): ${own.error.message}`,
      },
    ]);
    expect(own.error.message).toMatch(/^The element "Book a ride" is an agent task/);
  });

  it('goes on after a rejection from the unchanged snapshot, and reports every rejection', () => {
    const { issues } = problems(S, [
      stageDraft('First', { id: '$first', order: 0 }),
      stageDraft('Far away', { id: '$far', order: 99 }), // fails: 4 stages by now
      stageDraft('Second', { id: '$second', order: 5 }), // fails: still 4 stages
      stageDraft('Last', { order: 4 }), // fine: the failed ones changed nothing
      rename(fixtureId(999), 'Gone'),
    ]);
    expect(issues).toEqual([
      {
        index: 1,
        path: '',
        code: 'INVALID_POSITION',
        message:
          'Command 2 (addStage "Far away"): The stage "Far away" can\'t go at position 99: the journey has 4 stages, so use a position from 0 to 4.',
      },
      {
        index: 2,
        path: '',
        code: 'INVALID_POSITION',
        message:
          'Command 3 (addStage "Second"): The stage "Second" can\'t go at position 5: the journey has 4 stages, so use a position from 0 to 4.',
      },
      {
        index: 4,
        path: '',
        code: 'NOT_FOUND',
        message: `Command 5 (renameStage "Gone"): There is no stage with the id ${fixtureId(999)}. Check the id and send the command again.`,
      },
    ]);
  });

  it('adds "This is because command N failed." to a NOT_FOUND for what a failed command was to create', () => {
    const { issues } = problems(S, [
      stageDraft('Return home', { id: '$return', order: 99 }),
      elementDraft('Call the family', { stageId: '$return' }),
      rename('$return', 'Back home'),
    ]);
    expect(issues).toEqual([
      {
        index: 0,
        path: '',
        code: 'INVALID_POSITION',
        message:
          'Command 1 (addStage "Return home"): The stage "Return home" can\'t go at position 99: the journey has 3 stages, so use a position from 0 to 3.',
      },
      {
        index: 1,
        path: '',
        code: 'NOT_FOUND',
        message:
          'Command 2 (addElement "Call the family"): There is no stage with the id $return. Check the id and send the command again. ' +
          'This is because command 1 failed.',
      },
      {
        index: 2,
        path: '',
        code: 'NOT_FOUND',
        message:
          'Command 3 (renameStage "Back home"): There is no stage with the id $return. Check the id and send the command again. ' +
          'This is because command 1 failed.',
      },
    ]);
  });

  it('adds the note for a created ULID too, and writes the ULID as it was given', () => {
    const id = fixtureId(700);
    const { issues } = problems(S, [
      stageDraft('Return home', { id, order: 99 }),
      rename(id, 'Back home'),
    ]);
    expect(issues[1]).toEqual({
      index: 1,
      path: '',
      code: 'NOT_FOUND',
      message: `Command 2 (renameStage "Back home"): There is no stage with the id ${id}. Check the id and send the command again. This is because command 1 failed.`,
    });
  });

  it('leaves the note out when the missing id was not to be created by a failed command', () => {
    const { issues } = problems(S, [
      stageDraft('Return home', { id: '$return', order: 99 }), // fails
      rename(fixtureId(999), 'Gone'), // another id
      stageDraft('Settle', { id: '$settle' }),
      { type: 'removeStage', stageId: '$settle' },
      rename('$settle', 'Settled'), // created fine, then removed
      laneDraft('Family', { id: '$family', order: 99 }), // fails, but not NOT_FOUND below
      elementDraft('Ring', { laneId: '$family' }), // NOT_FOUND for the lane: note
    ]);
    expect(issues.map((issue) => [issue.index, issue.code])).toEqual([
      [0, 'INVALID_POSITION'],
      [1, 'NOT_FOUND'],
      [4, 'NOT_FOUND'],
      [5, 'INVALID_POSITION'],
      [6, 'NOT_FOUND'],
    ]);
    expect(issues[1]?.message).not.toContain('This is because');
    expect(issues[2]?.message).toBe(
      'Command 5 (renameStage "Settled"): There is no stage with the id $settle. Check the id and send the command again.',
    );
    expect(issues[4]?.message).toBe(
      'Command 7 (addElement "Ring"): There is no lane with the id $family. Check the id and send the command again. This is because command 6 failed.',
    );
  });

  it('writes every minted id back as its placeholder', () => {
    const { issues, drawn } = problems(R, [
      {
        type: 'setPurpose',
        purpose: { id: '$purpose', identity: 'a', intent: 'b', operations: 'c' },
      },
    ]);
    expect(drawn).toHaveLength(1);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.code).toBe('PURPOSE_ID_MISMATCH');
    expect(issues[0]?.message).toMatch(/^Command 1 \(setPurpose\): /);
    expect(issues[0]?.message).toContain("can't use the id $purpose.");
    expect(issues[0]?.message).toContain(RICH_IDS.purpose);
    expect(issues[0]?.message).not.toContain(drawn[0] ?? '?');
  });

  it('labels outcomes and hard limits by their first 40 characters', () => {
    const statement = 'The person and their family know the plan, and who to call.';
    const text = 'Nobody leaves the ward without a named carer or a confirmed alternative.';
    const { issues } = problems(S, [
      { type: 'addOutcome', outcome: { stageId: fixtureId(999), level: 'person', statement } },
      { type: 'addHardLimit', hardLimit: { text, appliesTo: [] } },
      {
        type: 'addDetailPage',
        page: { elementId: fixtureId(998), kind: 'note', title: 'Script', body: '' },
      },
      laneDraft('Family', { order: 9 }),
    ]);
    expect(issues.map((issue) => issue.message.split(': ')[0])).toEqual([
      `Command 1 (addOutcome "${statement.slice(0, 40)}")`,
      `Command 2 (addHardLimit "${text.slice(0, 40)}")`,
      'Command 3 (addDetailPage "Script")',
      'Command 4 (addLane "Family")',
    ]);
    expect(issues.map((issue) => issue.code)).toEqual([
      'NOT_FOUND',
      'NO_PURPOSE',
      'NOT_FOUND',
      'INVALID_POSITION',
    ]);
  });
});

// --- Success -----------------------------------------------------------------------------------

describe('resolveDraft, success', () => {
  const drafts: unknown[] = [
    stageDraft('Return home', { id: '$return', intendedOutcome: 'Settled at home' }),
    laneDraft('Family', { id: '$family', kind: 'person' }),
    elementDraft('Call the family', { id: '$call', stageId: '$return', laneId: '$family' }),
    elementDraft('Book transport home', { stageId: '$return', laneId: ward, type: 'handoff' }),
    {
      type: 'linkElements',
      link: { id: '$call-link', from: E.bookTransport, to: '$call', kind: 'handoff' },
    },
    {
      type: 'addOutcome',
      outcome: { id: '$settled', stageId: '$return', level: 'person', statement: 'Settled' },
    },
    { type: 'attachMetric', outcomeId: '$settled', metricId: RICH_IDS.metrics.delays },
    {
      type: 'setPurpose',
      purpose: { identity: 'We help', intent: 'Safely', operations: 'Together' },
    },
    {
      type: 'addHardLimit',
      hardLimit: { id: '$carer', text: 'A named carer', appliesTo: ['$call', '$return'] },
    },
    {
      type: 'addDetailPage',
      page: {
        id: '$script',
        elementId: '$call',
        kind: 'manual',
        title: 'Script',
        body: 'Say hello.',
      },
    },
    { type: 'updateElement', elementId: '$call', patch: { ownerRole: 'Ward nurse' } },
    { type: 'moveElement', elementId: E.leaveWard, stageId: '$return', laneId: '$family' },
    { type: 'removeHardLimit', hardLimitId: '$carer' },
  ];

  it('gives real commands that pass CommandSchema and replay to `after`', () => {
    const result = resolved(S, drafts);
    expect(result.commands).toHaveLength(drafts.length);
    for (const command of result.commands) {
      expect(CommandSchema.safeParse(command).success).toBe(true);
    }
    const replay = applyAll(S, result.commands, CLAUDE);
    expect(replay.ok).toBe(true);
    expect(replay.ok && replay.snapshot).toStrictEqual(result.after);
  });

  it('gives each placeholder one id, used everywhere, and `ids` maps exactly the placeholders', () => {
    const result = resolved(S, drafts);
    const { ids, commands } = result;
    expect(Object.keys(ids).sort()).toEqual(
      ['$call', '$call-link', '$carer', '$family', '$return', '$script', '$settled'].sort(),
    );
    const id = (placeholder: string): Id => {
      const value = ids[placeholder];
      if (value === undefined) {
        throw new Error(`No id for ${placeholder}.`);
      }
      return value;
    };
    expect(commandAt(commands, 0, 'addStage').stage.id).toBe(id('$return'));
    expect(commandAt(commands, 1, 'addLane').lane.id).toBe(id('$family'));
    expect(commandAt(commands, 2, 'addElement').element).toMatchObject({
      id: id('$call'),
      stageId: id('$return'),
      laneId: id('$family'),
    });
    expect(commandAt(commands, 3, 'addElement').element.stageId).toBe(id('$return'));
    expect(commandAt(commands, 4, 'linkElements').link).toMatchObject({
      id: id('$call-link'),
      to: id('$call'),
    });
    expect(commandAt(commands, 5, 'addOutcome').outcome).toMatchObject({
      id: id('$settled'),
      stageId: id('$return'),
    });
    expect(commandAt(commands, 6, 'attachMetric').outcomeId).toBe(id('$settled'));
    expect(commandAt(commands, 8, 'addHardLimit').hardLimit).toMatchObject({
      id: id('$carer'),
      appliesTo: [id('$call'), id('$return')],
    });
    expect(commandAt(commands, 9, 'addDetailPage').page).toMatchObject({
      id: id('$script'),
      elementId: id('$call'),
    });
    expect(commandAt(commands, 10, 'updateElement').elementId).toBe(id('$call'));
    expect(commandAt(commands, 11, 'moveElement')).toMatchObject({
      stageId: id('$return'),
      laneId: id('$family'),
    });
    expect(commandAt(commands, 12, 'removeHardLimit').hardLimitId).toBe(id('$carer'));

    // Every placeholder got a fresh id, and nothing else is in `ids`.
    expect(new Set(Object.values(ids)).size).toBe(7);
    for (const value of Object.values(ids)) {
      expect(result.drawn).toContain(value);
    }
    // The element and the purpose with no id still got fresh ids, which no placeholder names.
    expect(result.drawn).toHaveLength(9);
    const transport = commandAt(commands, 3, 'addElement').element.id;
    const purpose = commandAt(commands, 7, 'setPurpose').purpose.id;
    expect(result.drawn).toContain(transport);
    expect(result.drawn).toContain(purpose);
    expect(Object.values(ids)).not.toContain(transport);
    expect(Object.values(ids)).not.toContain(purpose);
  });

  it('draws ids in the order they are first needed', () => {
    const result = resolved(S, [
      stageDraft('A', { id: '$a' }),
      stageDraft('B'),
      rename('$a', 'A again'),
      laneDraft('C', { id: '$c' }),
      elementDraft('D', { stageId: '$a', laneId: '$c' }),
      elementDraft('E', { id: '$e', stageId: '$a', laneId: '$c' }),
    ]);
    expect(result.drawn).toEqual([0, 1, 2, 3, 4].map(mintedId));
    expect(result.ids).toEqual({
      $a: mintedId(0),
      $c: mintedId(2),
      $e: mintedId(4),
    });
    expect(commandAt(result.commands, 1, 'addStage').stage.id).toBe(mintedId(1));
    expect(commandAt(result.commands, 4, 'addElement').element.id).toBe(mintedId(3));
  });

  it('keeps ULIDs given for new entities as they are', () => {
    const id = fixtureId(700);
    const result = resolved(S, [stageDraft('Return home', { id }), rename(id, 'Back home')]);
    expect(result.drawn).toEqual([]);
    expect(result.ids).toEqual({});
    expect(entityAt(result.after.stages, id).name).toBe('Back home');
  });

  it('is pure: frozen inputs, the same result twice', () => {
    const input = deepFreeze(structuredCopy(drafts));
    const base = deepFreeze(S);
    const first = setup();
    const second = setup();
    const a = resolveDraft(base, input, deepFreeze(first.ctx));
    const b = resolveDraft(base, input, deepFreeze(second.ctx));
    expect(a.ok).toBe(true);
    expect(a).toStrictEqual(b);
    expect(input).toStrictEqual(drafts);
  });
});

/** A deep copy of plain JSON data. */
function structuredCopy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

// --- Positions (R3) ----------------------------------------------------------------------------

describe('resolveDraft, left-out positions', () => {
  it('put new stages at the end of the list as each command is reached', () => {
    const result = resolved(S, [stageDraft('A'), stageDraft('B', { order: 0 }), stageDraft('C')]);
    expect(
      result.commands.map((command) => command.type === 'addStage' && command.stage.order),
    ).toEqual([3, 0, 5]);
    const names = result.after.journey.stageIds.map((id) => entityAt(result.after.stages, id).name);
    expect(names).toEqual(['B', 'Arrive', 'Assess', 'Go home', 'A', 'C']);
  });

  it('put new lanes at the end of the list', () => {
    const result = resolved(S, [laneDraft('A'), laneDraft('B')]);
    expect(
      result.commands.map((command) => command.type === 'addLane' && command.lane.order),
    ).toEqual([3, 4]);
    expect(result.after.journey.laneIds.slice(0, 3)).toEqual([patient, ward, agent]);
  });

  it('put new elements at the end of their cell', () => {
    const result = resolved(S, [
      elementDraft('Third in the cell'),
      elementDraft('Fourth in the cell'),
      stageDraft('Return home', { id: '$return' }),
      elementDraft('First in a new cell', { stageId: '$return' }),
      elementDraft('Second in a new cell', { stageId: '$return' }),
      elementDraft('Squeezed in first', { slot: 0 }),
    ]);
    const slots = result.commands.flatMap((command) =>
      command.type === 'addElement' ? [command.element.slot] : [],
    );
    expect(slots).toEqual([2, 3, 0, 1, 0]);
    expect(cellElementIds(result.after.elements, assess, ward)).toHaveLength(5);
  });

  it('put a moved element at the end of the target cell, not counting itself', () => {
    const result = resolved(S, [
      { type: 'moveElement', elementId: E.admissionCheck, stageId: assess, laneId: ward },
      { type: 'moveElement', elementId: E.assessFrailty, stageId: assess, laneId: ward },
      elementDraft('Last'),
      { type: 'moveElement', elementId: E.leaveWard, stageId: arrive, laneId: patient },
    ]);
    const slots = result.commands.map((command) =>
      command.type === 'moveElement' ? command.slot : null,
    );
    // 2 others in the target cell; then 2 others besides itself, within its own cell; then the
    // element added at slot 3; then (arrive, patient), which holds 1 other element.
    expect(slots).toEqual([2, 2, null, 1]);
    expect(cellElementIds(result.after.elements, assess, ward)).toEqual([
      E.bookTransport,
      E.admissionCheck,
      E.assessFrailty,
      commandAt(result.commands, 2, 'addElement').element.id,
    ]);
  });
});

// --- Freshness and defaults (R4, R5) -----------------------------------------------------------

describe('resolveDraft, left-out freshness and defaults', () => {
  it('verify as the assistant, now, where freshness is left out', () => {
    const page = {
      type: 'addDetailPage',
      page: { elementId: E.leaveWard, kind: 'note', title: 'Notes', body: '' },
    };
    const result = resolved(S, [
      elementDraft('Call'),
      page,
      { type: 'verifyElement', elementId: E.leaveWard },
      elementDraft('Given', { freshness: fixedFreshness }),
    ]);
    expect(commandAt(result.commands, 0, 'addElement').element.freshness).toEqual(CLAUDE_FRESHNESS);
    expect(commandAt(result.commands, 1, 'addDetailPage').page.freshness).toEqual(CLAUDE_FRESHNESS);
    expect(commandAt(result.commands, 2, 'verifyElement').freshness).toEqual(CLAUDE_FRESHNESS);
    expect(commandAt(result.commands, 3, 'addElement').element.freshness).toEqual(fixedFreshness);
    expect(entityAt(result.after.elements, E.leaveWard).freshness).toEqual(CLAUDE_FRESHNESS);
  });

  it('fill the intended outcome, metric list, audience and refs with empty values', () => {
    const result = resolved(S, [
      stageDraft('Return home'),
      {
        type: 'addOutcome',
        outcome: { stageId: assess, level: 'operations', statement: 'Beds free' },
      },
      {
        type: 'addDetailPage',
        page: { elementId: E.leaveWard, kind: 'note', title: 'Notes', body: '' },
      },
    ]);
    expect(commandAt(result.commands, 0, 'addStage').stage.intendedOutcome).toBe('');
    expect(commandAt(result.commands, 1, 'addOutcome').outcome.metricIds).toEqual([]);
    expect(commandAt(result.commands, 2, 'addDetailPage').page).toMatchObject({
      audienceRoles: [],
      refs: [],
    });
  });

  it('take the existing purpose id for setPurpose without one', () => {
    const rich = resolved(R, [
      { type: 'setPurpose', purpose: { identity: 'a', intent: 'b', operations: 'c' } },
    ]);
    expect(rich.drawn).toEqual([]);
    expect(commandAt(rich.commands, 0, 'setPurpose').purpose.id).toBe(RICH_IDS.purpose);
    expect(rich.after.purpose?.identity).toBe('a');
    expect(rich.after.purpose?.hardLimits).toHaveLength(2);

    const small = resolved(S, [
      { type: 'setPurpose', purpose: { identity: 'a', intent: 'b', operations: 'c' } },
      { type: 'setPurpose', purpose: { identity: 'd', intent: 'e', operations: 'f' } },
    ]);
    expect(small.drawn).toEqual([mintedId(0)]);
    expect(commandAt(small.commands, 0, 'setPurpose').purpose.id).toBe(mintedId(0));
    expect(commandAt(small.commands, 1, 'setPurpose').purpose.id).toBe(mintedId(0));
    expect(small.after.purpose).toEqual({
      id: mintedId(0),
      identity: 'd',
      intent: 'e',
      operations: 'f',
      hardLimits: [],
    });
  });

  it('leave out optional fields that were left out, so commands are in canonical form', () => {
    const result = resolved(S, [
      stageDraft('Empty', { id: '$empty' }),
      elementDraft('Call', { description: undefined }),
      { type: 'removeStage', stageId: '$empty', cascade: undefined },
    ]);
    expect(Object.keys(commandAt(result.commands, 1, 'addElement').element).sort()).toEqual([
      'freshness',
      'id',
      'laneId',
      'slot',
      'stageId',
      'title',
      'type',
    ]);
    expect(result.commands[2]).toStrictEqual({ type: 'removeStage', stageId: result.ids.$empty });
    expect(result.after.journey.stageIds).toEqual([arrive, assess, goHome]);
  });
});

// --- The subject the messages name -------------------------------------------------------------

type Subject = NonNullable<ResolveContext['subject']>;

const SUBJECTS: readonly Subject[] = ['suggestion', 'branch', 'proposal'];

/** `resolveDraft`'s issues for `drafts` on the small journey, filed as `subject` (none: the default). */
function issuesAs(subject: Subject | undefined, drafts: unknown): SuggestionIssue[] {
  const { ctx } = setup();
  const result = resolveDraft(S, drafts, subject === undefined ? ctx : { ...ctx, subject });
  if (result.ok) {
    throw new Error('Expected issues, but the draft resolved.');
  }
  return result.issues;
}

/** One draft list for each message that names what is being filed. */
const NAMING_DRAFTS = {
  empty: [] as unknown[],
  tooMany: Array.from({ length: 501 }, () => null) as unknown[],
  record: [
    { type: 'addEvidence', evidence: { id: fixtureId(500), attachedTo: E.leaveWard } },
  ] as unknown[],
  workspace: [{ type: 'createJourney' }] as unknown[],
  metric: [{ type: 'attachMetric', outcomeId: fixtureId(504), metricId: '$m' }] as unknown[],
  journey: [
    { type: 'attachChildJourney', elementId: E.leaveWard, childJourneyId: '$home' },
  ] as unknown[],
};

type Naming = keyof typeof NAMING_DRAFTS;

/** The message of each, pinned in full for each subject: the words, the article, the plural. */
const NAMING_MESSAGES: Record<Subject, Record<Naming, string>> = {
  suggestion: {
    empty: 'The suggestion has no commands. Send a list of 1 to 500 draft commands.',
    tooMany:
      'The suggestion has 501 commands, and one suggestion can hold at most 500. Split the work into several suggestions.',
    record: `Command 1 (addEvidence): evidence can't go in a suggestion. A suggestion holds blueprint commands only: ${TYPE_LIST}.`,
    workspace:
      `Command 1 (createJourney): a new journey can't go in a suggestion. A suggestion holds blueprint commands only: ${TYPE_LIST}. ` +
      'To propose a whole new journey, send the suggestion with newJourney.',
    metric:
      'Command 1 (attachMetric), metricId: "$m" is a placeholder, but metricId needs the id of an existing metric, and no command in a suggestion creates metrics. ' +
      "Use an existing metric's id from get_blueprint_context.",
    journey:
      'Command 1 (attachChildJourney), childJourneyId: "$home" is a placeholder, but childJourneyId needs the id of an existing journey, and no command in a suggestion creates journeys. ' +
      "Use an existing journey's id from list_journeys.",
  },
  branch: {
    empty: 'The branch has no commands. Send a list of 1 to 500 draft commands.',
    tooMany:
      'The branch has 501 commands, and one branch can hold at most 500. Split the work into several branches.',
    record: `Command 1 (addEvidence): evidence can't go in a branch. A branch holds blueprint commands only: ${TYPE_LIST}.`,
    workspace: `Command 1 (createJourney): a new journey can't go in a branch. A branch holds blueprint commands only: ${TYPE_LIST}.`,
    metric:
      'Command 1 (attachMetric), metricId: "$m" is a placeholder, but metricId needs the id of an existing metric, and no command in a branch creates metrics. ' +
      "Use an existing metric's id from get_blueprint_context.",
    journey:
      'Command 1 (attachChildJourney), childJourneyId: "$home" is a placeholder, but childJourneyId needs the id of an existing journey, and no command in a branch creates journeys. ' +
      "Use an existing journey's id from list_journeys.",
  },
  proposal: {
    empty: 'The proposal has no commands. Send a list of 1 to 500 draft commands.',
    tooMany:
      'The proposal has 501 commands, and one proposal can hold at most 500. Split the work into several proposals.',
    record: `Command 1 (addEvidence): evidence can't go in a proposal. A proposal holds blueprint commands only: ${TYPE_LIST}.`,
    workspace: `Command 1 (createJourney): a new journey can't go in a proposal. A proposal holds blueprint commands only: ${TYPE_LIST}.`,
    metric:
      'Command 1 (attachMetric), metricId: "$m" is a placeholder, but metricId needs the id of an existing metric, and no command in a proposal creates metrics. ' +
      "Use an existing metric's id from get_blueprint_context.",
    journey:
      'Command 1 (attachChildJourney), childJourneyId: "$home" is a placeholder, but childJourneyId needs the id of an existing journey, and no command in a proposal creates journeys. ' +
      "Use an existing journey's id from list_journeys.",
  },
};

describe.each(SUBJECTS)('resolveDraft, the messages of a %s name it', (subject) => {
  it.each(Object.keys(NAMING_DRAFTS) as Naming[])('%s', (naming) => {
    const issues = issuesAs(subject, NAMING_DRAFTS[naming]);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.message).toBe(NAMING_MESSAGES[subject][naming]);
  });
});

describe('resolveDraft, the subject', () => {
  it('is a suggestion when none is given, as every message always read', () => {
    for (const naming of Object.keys(NAMING_DRAFTS) as Naming[]) {
      const byDefault = issuesAs(undefined, NAMING_DRAFTS[naming]);
      expect(byDefault, naming).toStrictEqual(issuesAs('suggestion', NAMING_DRAFTS[naming]));
      expect(byDefault[0]?.message, naming).toBe(NAMING_MESSAGES.suggestion[naming]);
    }
  });

  it('gives the newJourney hint to a suggestion only', () => {
    for (const subject of SUBJECTS) {
      const message = issuesAs(subject, NAMING_DRAFTS.workspace)[0]?.message ?? '';
      expect(message.includes('newJourney'), subject).toBe(subject === 'suggestion');
      expect(message.endsWith(`${TYPE_LIST}.`), subject).toBe(subject !== 'suggestion');
    }
  });

  it('keeps the limit at 500 for all three', () => {
    for (const subject of SUBJECTS) {
      const { ctx } = setup();
      const exactly = Array.from({ length: 500 }, (_, n) => rename(assess, `Assess ${n}`));
      expect(resolveDraft(S, exactly, { ...ctx, subject }).ok, subject).toBe(true);
      const issues = issuesAs(
        subject,
        Array.from({ length: 501 }, () => null),
      );
      expect(
        issues.map((issue) => issue.code),
        subject,
      ).toEqual(['TOO_MANY']);
    }
  });

  it('changes no other message: the rest read the same for all three', () => {
    const batteries: [string, unknown, string[]][] = [
      ['not a list', { commands: [] }, ['EMPTY']],
      [
        'pass 2',
        [{ type: 'addStep', step: {} }, { type: 'addStage', stage: {} }, 'addStage'],
        ['INVALID_DRAFT', 'INVALID_DRAFT', 'INVALID_DRAFT'],
      ],
      [
        'pass 3',
        [
          rename('$ghost', 'Ghost'),
          stageDraft('Follow up', { id: '$a' }),
          stageDraft('Review', { id: '$a' }),
          { type: 'linkElements', link: { from: '$a', to: E.leaveWard, kind: 'flow' } },
        ],
        ['UNKNOWN_PLACEHOLDER', 'DUPLICATE_PLACEHOLDER', 'WRONG_PLACEHOLDER_KIND'],
      ],
      [
        'pass 4',
        [rename(fixtureId(999), 'Nobody'), { type: 'removeElement', elementId: fixtureId(998) }],
        ['NOT_FOUND', 'NOT_FOUND'],
      ],
    ];
    for (const [what, drafts, codes] of batteries) {
      const asSuggestion = issuesAs('suggestion', drafts);
      expect(
        asSuggestion.map((issue) => issue.code),
        what,
      ).toEqual(codes);
      for (const subject of SUBJECTS) {
        expect(issuesAs(subject, drafts), `${what}, as a ${subject}`).toStrictEqual(asSuggestion);
      }
    }
  });

  it('never says "suggestion" in the messages of a branch or a proposal', () => {
    const drafts: unknown[] = [
      ...Object.values(NAMING_DRAFTS),
      [
        { type: 'addEvidence' },
        { type: 'createJourney' },
        { type: 'addStep' },
        { type: 'addStage', stage: {} },
        rename('$ghost', 'Ghost'),
        { type: 'attachMetric', outcomeId: '$o', metricId: '$m' },
      ],
    ];
    for (const subject of ['branch', 'proposal'] as const) {
      for (const input of drafts) {
        for (const issue of issuesAs(subject, input)) {
          expect(issue.message, `${subject}: ${issue.message}`).not.toMatch(/suggestion/i);
        }
      }
    }
  });

  it('changes the words only: a clean draft resolves the same for all three', () => {
    const drafts = [stageDraft('Follow up', { id: '$follow' }), rename(assess, 'Assess needs')];
    const byDefault = resolved(S, drafts);
    for (const subject of SUBJECTS) {
      const { ctx, drawn } = setup();
      const result = resolveDraft(S, drafts, { ...ctx, subject });
      expect(result, subject).toStrictEqual({
        ok: true,
        commands: byDefault.commands,
        ids: byDefault.ids,
        after: byDefault.after,
      });
      expect(drawn, subject).toEqual(byDefault.drawn);
    }
  });
});

// --- Sources (D38, CONTEXT-CONTRACT 2.2) --------------------------------------------------------

describe('draft commands for sources', () => {
  const PERSON: Actor = { kind: 'person', userId: fixtureId(1) };
  const policy = {
    label: 'Discharge policy',
    url: 'https://example.org/policy',
    system: 'SharePoint',
  };

  it('R1: accepts a placeholder for the element and for the source', () => {
    for (const draft of [
      { type: 'addSource', elementId: '$call', source: { label: 'Policy' } },
      { type: 'updateSource', sourceId: '$policy', patch: { label: 'Policy v2' } },
      { type: 'removeSource', sourceId: '$policy' },
    ]) {
      const result = DraftCommandSchema.safeParse(draft);
      expect(result.error?.issues ?? [], JSON.stringify(draft)).toEqual([]);
    }
  });

  it('R2 and R4: a source may give a placeholder or no id, and leave out its freshness', () => {
    for (const source of [
      { ...policy, id: '$policy' },
      policy,
      { ...policy, id: fixtureId(170) },
    ]) {
      expect(
        DraftCommandSchema.safeParse({ type: 'addSource', elementId: E.leaveWard, source }).success,
      ).toBe(true);
      expect(
        DraftCommandSchema.safeParse(elementDraft('Call', { sources: [source] })).success,
      ).toBe(true);
    }
  });

  it('keeps the rest as strict as the command schemas', () => {
    const bad: unknown[] = [
      { type: 'addSource', elementId: E.leaveWard, source: { label: 'Two\nlines' } },
      { type: 'addSource', elementId: E.leaveWard, source: { label: 'P', colour: 'red' } },
      { type: 'addSource', elementId: E.leaveWard, source: { label: 'P' }, index: -1 },
      { type: 'updateSource', sourceId: '$policy', patch: {} },
      { type: 'updateSource', sourceId: '$policy', patch: { label: null } },
      elementDraft('Call', { sources: [] }),
    ];
    for (const draft of bad) {
      expect(DraftCommandSchema.safeParse(draft).success, JSON.stringify(draft)).toBe(false);
    }
    const { issues } = problems(S, [elementDraft('Call', { sources: [] })]);
    expect(issues).toEqual([
      {
        index: 0,
        path: 'element.sources',
        code: 'INVALID_DRAFT',
        message:
          'Command 1 (addElement "Call"), element.sources: must hold at least one source; leave sources out when there are none.',
      },
    ]);
  });

  it('resolves placeholders for sources, fills the freshness, and labels addSource by its label', () => {
    const result = resolved(S, [
      elementDraft('Call the family', {
        id: '$call',
        sources: [{ id: '$script', label: 'Call script' }, { label: 'Family contacts' }],
      }),
      { type: 'addSource', elementId: '$call', source: { ...policy, id: '$policy' }, index: 0 },
      { type: 'updateSource', sourceId: '$policy', patch: { label: 'Discharge policy v4' } },
      { type: 'updateSource', sourceId: '$script', patch: { freshness: CLAUDE_FRESHNESS } },
      { type: 'removeSource', sourceId: '$policy' },
    ]);
    const [call, script, contacts, added] = result.drawn;
    expect(result.ids).toEqual({ $call: call, $script: script, $policy: added });
    const element = commandAt(result.commands, 0, 'addElement').element;
    expect(element.sources).toEqual([
      { id: script, label: 'Call script', freshness: CLAUDE_FRESHNESS },
      { id: contacts, label: 'Family contacts', freshness: CLAUDE_FRESHNESS },
    ]);
    expect(commandAt(result.commands, 1, 'addSource')).toEqual({
      type: 'addSource',
      elementId: call,
      source: { ...policy, id: added, freshness: CLAUDE_FRESHNESS },
      index: 0,
    });
    expect(commandAt(result.commands, 4, 'removeSource').sourceId).toBe(added);
    expect(entityAt(result.after.elements, call ?? '').sources).toEqual([
      { id: script, label: 'Call script', freshness: CLAUDE_FRESHNESS },
      { id: contacts, label: 'Family contacts', freshness: CLAUDE_FRESHNESS },
    ]);
    const replay = applyAll(S, result.commands, CLAUDE);
    expect(replay.ok && replay.snapshot).toStrictEqual(result.after);
  });

  it('takes any freshness that is given, as verifyElement does', () => {
    const given = { verifiedAt: '2026-09-01T08:00:00.000Z', verifiedBy: PERSON };
    const result = resolved(S, [
      { type: 'addSource', elementId: E.leaveWard, source: { label: 'Policy', freshness: given } },
      { type: 'verifyElement', elementId: E.leaveWard, freshness: given },
    ]);
    expect(commandAt(result.commands, 0, 'addSource').source.freshness).toEqual(given);
    expect(commandAt(result.commands, 1, 'verifyElement').freshness).toEqual(given);
  });

  it('UNKNOWN_PLACEHOLDER and WRONG_PLACEHOLDER_KIND name sources in plain words', () => {
    const { issues } = problems(S, [
      elementDraft('Call', { id: '$call' }),
      { type: 'addSource', elementId: '$call', source: { id: '$policy', label: 'Policy' } },
      { type: 'removeSource', sourceId: '$nope' },
      { type: 'removeSource', sourceId: '$call' },
      { type: 'addSource', elementId: '$policy', source: { label: 'Other' } },
    ]);
    expect(issues).toEqual([
      {
        index: 2,
        path: 'sourceId',
        code: 'UNKNOWN_PLACEHOLDER',
        message:
          'Command 3 (removeSource), sourceId: "$nope" isn\'t defined by an earlier command. ' +
          'Define it first, for example in addSource as source.id "$nope", or use the id of an existing source from get_blueprint_context.',
      },
      {
        index: 3,
        path: 'sourceId',
        code: 'WRONG_PLACEHOLDER_KIND',
        message:
          'Command 4 (removeSource), sourceId: "$call" is an element, but sourceId needs a source.',
      },
      {
        index: 4,
        path: 'elementId',
        code: 'WRONG_PLACEHOLDER_KIND',
        message:
          'Command 5 (addSource "Other"), elementId: "$policy" is a source, but elementId needs an element.',
      },
    ]);
  });

  it('DUPLICATE_PLACEHOLDER for two sources with one placeholder', () => {
    const { issues } = problems(S, [
      elementDraft('Call', {
        sources: [
          { id: '$p', label: 'A' },
          { id: '$p', label: 'B' },
        ],
      }),
    ]);
    expect(issues).toEqual([
      {
        index: 0,
        path: 'element.sources.1.id',
        code: 'DUPLICATE_PLACEHOLDER',
        message:
          'Command 1 (addElement "Call"), element.sources.1.id: "$p" is already defined by command 1, and a placeholder can be defined only once. Give this source a placeholder of its own, or leave element.sources.1.id out.',
      },
    ]);
  });

  it("gives the model's code and message when applying fails, with ids written back", () => {
    const { issues } = problems(S, [
      { type: 'addSource', elementId: E.leaveWard, source: { id: '$policy', label: 'Policy' } },
      {
        type: 'addSource',
        elementId: E.admissionCheck,
        source: { id: fixtureId(170), label: 'A' },
      },
      {
        type: 'addSource',
        elementId: E.admissionCheck,
        source: { id: fixtureId(170), label: 'B' },
      },
      { type: 'updateSource', sourceId: fixtureId(171), patch: { label: 'x' } },
    ]);
    expect(issues).toEqual([
      {
        index: 2,
        path: '',
        code: 'DUPLICATE_ID',
        message: `Command 3 (addSource "B"): The id ${fixtureId(170)} is already used by the source "A" on the element "Admission check". Give the source "B" a new id.`,
      },
      {
        index: 3,
        path: '',
        code: 'NOT_FOUND',
        message: `Command 4 (updateSource): There is no source with the id ${fixtureId(171)}. Check the id and send the command again.`,
      },
    ]);
  });
});

// --- M8: touchpoints, the cast, and the new fields on a step ------------------------------------

describe('draft commands for touchpoints, the cast and pictures (M8)', () => {
  const V = visualJourneySnapshot;
  const sceneOf = (who: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    kind: 'scene',
    recipe: {
      v: 1,
      setting: { kind: 'kitchen' },
      people: [{ who, at: 'table' }],
      props: [],
      ...extra,
    },
    description: 'At the kitchen table.',
  });

  it('accepts every command of the visual fixture as it is', () => {
    for (const command of visualJourneyCommands) {
      expect(DraftCommandSchema.safeParse(command).success, command.type).toBe(true);
    }
  });

  it('R1: accepts a placeholder for a touchpoint, a cast member, and the people in a recipe', () => {
    for (const draft of [
      { type: 'updateTouchpoint', touchpointId: '$line', patch: { name: 'GP line' } },
      { type: 'removeTouchpoint', touchpointId: '$line' },
      { type: 'updateCastMember', memberId: '$grace', patch: { role: 'Older person' } },
      { type: 'removeCastMember', memberId: '$grace' },
      { type: 'updateElement', elementId: '$e', patch: { touchpointIds: ['$line', E.leaveWard] } },
      { type: 'updateElement', elementId: '$e', patch: { picture: sceneOf('$grace') } },
      elementDraft('Call', { touchpointIds: ['$line'], picture: sceneOf('$grace') }),
    ]) {
      const result = DraftCommandSchema.safeParse(draft);
      expect(result.error?.issues ?? [], JSON.stringify(draft)).toEqual([]);
    }
  });

  it('R2: a touchpoint or cast member may give a placeholder or no id, and a look may be left out', () => {
    for (const draft of [
      { type: 'addTouchpoint', touchpoint: { id: '$line', name: 'GP line', kind: 'channel' } },
      { type: 'addTouchpoint', touchpoint: { name: 'GP line', kind: 'channel' } },
      { type: 'addCastMember', member: { id: '$grace', name: 'Grace', role: 'Older person' } },
      { type: 'addCastMember', member: { name: 'Grace', role: 'Older person', look: {} } },
    ]) {
      expect(DraftCommandSchema.safeParse(draft).error?.issues ?? []).toEqual([]);
    }
  });

  it('keeps the rest as strict as the command schemas', () => {
    const bad: unknown[] = [
      { type: 'addTouchpoint', touchpoint: { name: 'GP line', kind: 'phone' } },
      { type: 'addTouchpoint', touchpoint: { name: ' ', kind: 'channel' } },
      { type: 'updateTouchpoint', touchpointId: '$line', patch: {} },
      { type: 'addCastMember', member: { name: 'Grace' } },
      { type: 'updateElement', elementId: E.leaveWard, patch: {} },
      { type: 'updateElement', elementId: E.leaveWard, patch: { touchpointIds: [] } },
      { type: 'updateElement', elementId: E.leaveWard, patch: { status: 'atrisk' } },
      { type: 'updateElement', elementId: E.leaveWard, patch: { picture: sceneOf('grace') } },
      { type: 'updateElement', elementId: E.leaveWard, patch: { colour: 'red' } },
      elementDraft('Call', { picture: { ...sceneOf('$grace'), description: '' } }),
    ];
    for (const draft of bad) {
      expect(DraftCommandSchema.safeParse(draft).success, JSON.stringify(draft)).toBe(false);
    }
  });

  it('resolves a new cast member and touchpoint in the same suggestion as the step that uses them', () => {
    const result = resolved(S, [
      { type: 'addCastMember', member: { id: '$grace', name: 'Grace', role: 'Older person' } },
      { type: 'addTouchpoint', touchpoint: { id: '$line', name: 'GP line', kind: 'channel' } },
      elementDraft('Ring the GP', {
        id: '$ring',
        laneId: patient,
        picture: sceneOf('$grace', { subject: '$grace', setting: { kind: 'hallway' } }),
        feeling: { score: -1, word: 'Worried', basis: 'anecdote' },
        touchpointIds: ['$line'],
      }),
      {
        type: 'updateElement',
        elementId: E.leaveWard,
        patch: { touchpointIds: ['$line'], status: 'planned', plannedFor: 'Q1 2027' },
      },
      { type: 'updateTouchpoint', touchpointId: '$line', patch: { ownerRole: 'Receptionist' } },
    ]);
    const [grace, line, ring] = result.drawn;
    expect(result.ids).toEqual({ $grace: grace, $line: line, $ring: ring });
    expect(commandAt(result.commands, 0, 'addCastMember').member).toEqual({
      id: grace,
      name: 'Grace',
      role: 'Older person',
      look: {},
    });
    const added = commandAt(result.commands, 2, 'addElement').element;
    expect(added.touchpointIds).toEqual([line]);
    expect(added.picture).toEqual({
      kind: 'scene',
      recipe: {
        v: 1,
        setting: { kind: 'hallway' },
        subject: grace,
        people: [{ who: grace, at: 'table' }],
        props: [],
      },
      description: 'At the kitchen table.',
    });
    expect(commandAt(result.commands, 3, 'updateElement').patch.touchpointIds).toEqual([line]);
    expect(commandAt(result.commands, 4, 'updateTouchpoint').touchpointId).toBe(line);
    const replay = applyAll(S, result.commands, CLAUDE);
    expect(replay.ok && replay.snapshot).toStrictEqual(result.after);
  });

  it('leaves a subject that is not a placeholder as it is: the kit checks it', () => {
    const result = resolved(V, [
      {
        type: 'updateElement',
        elementId: E.bookTransport,
        patch: { picture: sceneOf(VISUAL_IDS.cast.femi, { subject: 'whoever' }) },
      },
    ]);
    const patch = commandAt(result.commands, 0, 'updateElement').patch;
    expect(patch.picture?.kind === 'scene' && patch.picture.recipe.subject).toBe('whoever');
  });

  it('labels addTouchpoint and addCastMember by their names, and names their placeholders', () => {
    const { issues } = problems(S, [
      { type: 'addTouchpoint', touchpoint: { id: '$line', name: 'GP line', kind: 'channel' } },
      { type: 'addCastMember', member: { id: '$grace', name: 'Grace', role: 'Older person' } },
      { type: 'removeTouchpoint', touchpointId: '$grace' },
      { type: 'removeCastMember', memberId: '$nobody' },
      { type: 'updateElement', elementId: E.leaveWard, patch: { picture: sceneOf('$line') } },
    ]);
    expect(issues).toEqual([
      {
        index: 2,
        path: 'touchpointId',
        code: 'WRONG_PLACEHOLDER_KIND',
        message:
          'Command 3 (removeTouchpoint), touchpointId: "$grace" is a cast member, but touchpointId needs a touchpoint.',
      },
      {
        index: 3,
        path: 'memberId',
        code: 'UNKNOWN_PLACEHOLDER',
        message:
          'Command 4 (removeCastMember), memberId: "$nobody" isn\'t defined by an earlier command. ' +
          'Define it first, for example in addCastMember as member.id "$nobody", or use the id of an existing cast member from get_blueprint_context.',
      },
      {
        index: 4,
        path: 'patch.picture.recipe.people.0.who',
        code: 'WRONG_PLACEHOLDER_KIND',
        message:
          'Command 5 (updateElement), patch.picture.recipe.people.0.who: "$line" is a touchpoint, but patch.picture.recipe.people.who needs a cast member.',
      },
    ]);
  });

  it("gives the model's code and message when applying fails, with ids written back", () => {
    const { issues } = problems(V, [
      { type: 'addTouchpoint', touchpoint: { id: '$phone', name: 'ward PHONE', kind: 'channel' } },
      { type: 'updateElement', elementId: E.leaveWard, patch: { touchpointIds: ['$phone'] } },
      { type: 'removeCastMember', memberId: VISUAL_IDS.cast.femi },
      { type: 'updateElement', elementId: E.admissionCheck, patch: { plannedFor: 'Q2 2027' } },
    ]);
    expect(issues.map(({ index, code }) => [index, code])).toEqual([
      [0, 'DUPLICATE_NAME'],
      [1, 'NOT_FOUND'],
      [2, 'IN_USE'],
      [3, 'INVALID_VALUE'],
    ]);
    // The id minted for $phone is written back as the placeholder, and the note names the cause.
    expect(issues[1]?.message).toBe(
      'Command 2 (updateElement): There is no touchpoint with the id $phone. Check the id, or add ' +
        'the touchpoint with addTouchpoint before placing it on the element "Leave the ward". ' +
        'This is because command 1 failed.',
    );
  });

  it('describes the M8 fields and commands in the JSON Schema Claude reads', () => {
    const text = JSON.stringify(z.toJSONSchema(DraftCommandSchema));
    for (const phrase of [
      'touchpoint.id, member.id',
      'A picture of the step',
      'How the person feels at this step',
      'Only with status planned.',
      "Add a touchpoint to the journey's registry",
      "Add someone to the journey's cast",
    ]) {
      expect(text).toContain(phrase);
    }
  });
});
