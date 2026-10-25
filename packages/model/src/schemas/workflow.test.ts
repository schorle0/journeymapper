import { describe, expect, it } from 'vitest';
import type { z } from 'zod';

import type {
  Actor,
  BoardNarrative,
  Branch,
  Command,
  CommandError,
  Conflict,
  Decision,
  DomainEvent,
  Gap,
  GapLabel,
  ImpactSummary,
  InvariantViolation,
  Investigation,
  JourneySnapshot,
  LintIssue,
  Proposal,
  Suggestion,
  Version,
} from '../types.js';
import {
  BoardNarrativeSchema,
  BranchSchema,
  CommandErrorSchema,
  ConflictSchema,
  DecisionSchema,
  DomainEventSchema,
  EntityKindSchema,
  ErrorCodeSchema,
  GapLabelSchema,
  GapSchema,
  ImpactSummarySchema,
  InvariantViolationSchema,
  InvestigationSchema,
  LintIssueSchema,
  LintRuleSchema,
  MAX_ACCOUNT_LENGTH,
  MAX_GAP_LABEL_LENGTH,
  MAX_HYPOTHESIS_LENGTH,
  MAX_NARRATIVE_LENGTH,
  MAX_OWNER_ROLE_LENGTH,
  MAX_PROPOSAL_COMMANDS,
  MAX_PROPOSAL_TITLE_LENGTH,
  MAX_RATIONALE_LENGTH,
  ProposalSchema,
  SuggestionSchema,
  VersionSchema,
} from './workflow.js';

// --- Fixtures ----------------------------------------------------------------------------------

/** A valid ULID: `01HZZZ` plus 20 digits. */
const id = (n: number): string => `01HZZZ${String(n).padStart(20, '0')}`;

const AT = '2026-10-17T12:00:00.000Z';

const person: Actor = { kind: 'person', userId: id(1) };
const claude: Actor = { kind: 'assistant', client: 'claude-desktop' };

const commands: Command[] = [
  { type: 'renameStage', stageId: id(20), name: 'Arrive and register' },
  { type: 'setIntendedOutcome', stageId: id(20), intendedOutcome: 'Seen within 15 minutes' },
];

const lintIssue: LintIssue = {
  rule: 'element-without-owner',
  severity: 'warning',
  targetKind: 'element',
  targetId: id(30),
  message: '"Check in" has no owner role.',
};
const conflict: Conflict = {
  commandIndex: 1,
  kind: 'slot-taken',
  targetId: id(30),
  message: 'The slot was taken.',
};
const impact: ImpactSummary = {
  stagesTouched: [id(20)],
  elementsTouched: [id(30)],
  rolesTouched: ['Receptionist'],
  agentsTouched: [],
  outcomesTouched: [id(40)],
  lintAfter: [lintIssue],
  conflicts: [conflict],
};

const suggestion: Suggestion = {
  id: id(100),
  journeyId: id(11),
  target: { kind: 'draft' },
  commands,
  summary: ['Rename the stage', 'Set the intended outcome'],
  source: claude,
  sourceText: 'Notes from the ward round',
  status: 'pending',
  createdAt: AT,
};
const branch: Branch = {
  id: id(101),
  journeyId: id(11),
  baseVersionId: id(120),
  author: person,
  authorRole: 'Ward nurse',
  showName: false,
  account: { text: 'What really happens at 8am' },
  commands,
  status: 'shared',
  createdAt: AT,
};
const gap: Gap = {
  id: id(102),
  journeyId: id(11),
  stageId: id(20),
  elementId: id(30),
  kind: 'differs',
  branchIds: [id(101)],
};
const investigation: Investigation = {
  id: id(103),
  journeyId: id(11),
  gapId: id(102),
  elementId: id(30),
  hypothesis: 'Nights differ from days',
  ownerRole: 'Matron',
  status: 'open',
  dueAt: AT,
  openedAt: AT,
};
const proposal: Proposal = {
  id: id(104),
  journeyId: id(11),
  baseVersionId: id(120),
  title: 'Rename the arrival stage',
  source: { kind: 'branches', branchIds: [id(101)] },
  commands,
  rationale: 'Three nurses described the same thing.',
  evidenceIds: [id(80)],
  impact,
  status: 'open',
  createdAt: AT,
};
const decision: Decision = {
  id: id(105),
  proposalId: id(104),
  outcome: 'merge',
  rationale: 'The evidence is strong enough.',
  decidedBy: [id(1)],
  loop: 'double',
  decidedAt: AT,
  versionId: id(120),
  investigationId: id(103),
};
const narrative: BoardNarrative = {
  journeyId: id(11),
  text: 'Discharge is steady, but the pharmacy call still slips.',
  author: claude,
  writtenAt: AT,
};
const gapLabel: GapLabel = {
  gapId: id(102),
  journeyId: id(11),
  label: 'Medicines',
  author: claude,
  labelledAt: AT,
};
const snapshot: JourneySnapshot = {
  journey: {
    id: id(11),
    serviceId: id(10),
    name: 'Admission to home',
    stageIds: [],
    laneIds: [],
    gapThreshold: 3,
  },
  stages: {},
  lanes: {},
  elements: {},
  links: {},
  outcomes: {},
  detailPages: {},
};
const version: Version = {
  id: id(120),
  journeyId: id(11),
  number: 1,
  snapshot,
  note: 'First release',
  decisionId: id(105),
  releasedAt: AT,
};
const event: DomainEvent = { type: 'added', entity: 'hardLimit', id: id(60) };
const commandError: CommandError = {
  code: 'STAGE_NOT_EMPTY',
  message: 'The stage still holds elements.',
};
const violation: InvariantViolation = {
  code: 'slots-not-contiguous',
  message: 'The slots in a cell have a gap.',
  ids: [id(20), id(21)],
};

// --- Helpers -----------------------------------------------------------------------------------

interface Issue {
  path: string;
  code: string;
}

function issuesOf(schema: z.ZodType, value: unknown): Issue[] | null {
  const result = schema.safeParse(value);
  if (result.success) return null;
  return result.error.issues.map((issue) => ({ path: issue.path.join('.'), code: issue.code }));
}

/** A copy of an object without one key. */
function without(value: object, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));
}

function expectRejected(schema: z.ZodType, value: unknown, path?: string): void {
  const issues = issuesOf(schema, value);
  expect(issues).not.toBeNull();
  if (path !== undefined) {
    expect(issues?.map((issue) => issue.path)).toContain(path);
  }
}

// --- Tests -------------------------------------------------------------------------------------

describe('valid workflow types', () => {
  const cases: [string, z.ZodType, unknown][] = [
    ['Suggestion (draft)', SuggestionSchema, suggestion],
    [
      'Suggestion (branch, no sourceText)',
      SuggestionSchema,
      (() => {
        return {
          ...without(suggestion, 'sourceText'),
          target: { kind: 'branch', branchId: id(101) },
        };
      })(),
    ],
    ['Branch', BranchSchema, branch],
    [
      'Branch (pending, with the stage its account is about)',
      BranchSchema,
      {
        ...branch,
        status: 'pending',
        commands: [],
        account: { text: 'Nights differ', stageId: id(20) },
      },
    ],
    ['Gap', GapSchema, gap],
    ['Gap without element', GapSchema, { ...gap, elementId: undefined }],
    ['Investigation', InvestigationSchema, investigation],
    [
      'Investigation with only a hypothesis',
      InvestigationSchema,
      {
        id: id(103),
        journeyId: id(11),
        hypothesis: 'h',
        ownerRole: 'r',
        status: 'closed',
        openedAt: AT,
      },
    ],
    ['Proposal (branches)', ProposalSchema, proposal],
    ['Proposal (assistant)', ProposalSchema, { ...proposal, source: { kind: 'assistant' } }],
    [
      'Proposal (person)',
      ProposalSchema,
      { ...proposal, source: { kind: 'person', userId: id(1) } },
    ],
    ['ImpactSummary', ImpactSummarySchema, impact],
    ['Decision', DecisionSchema, decision],
    [
      'Decision without version or investigation',
      DecisionSchema,
      {
        id: id(105),
        proposalId: id(104),
        outcome: 'decline',
        rationale: 'Not enough evidence yet.',
        decidedBy: [id(1)],
        loop: 'single',
        decidedAt: AT,
      },
    ],
    ['Version', VersionSchema, version],
    ['Version without a decision', VersionSchema, without(version, 'decisionId')],
    ['BoardNarrative', BoardNarrativeSchema, narrative],
    ['GapLabel', GapLabelSchema, gapLabel],
    ['DomainEvent', DomainEventSchema, event],
    ['CommandError', CommandErrorSchema, commandError],
    ['LintIssue', LintIssueSchema, lintIssue],
    ['Conflict', ConflictSchema, conflict],
    [
      'Conflict without target',
      ConflictSchema,
      { commandIndex: 0, kind: 'rejected', message: 'No.' },
    ],
    ['InvariantViolation', InvariantViolationSchema, violation],
  ];

  it.each(cases)('%s parses', (_name, schema, value) => {
    expect(schema.safeParse(value).success).toBe(true);
  });

  it('keeps the data as given', () => {
    expect(SuggestionSchema.parse(suggestion)).toStrictEqual(suggestion);
    expect(ProposalSchema.parse(proposal)).toStrictEqual(proposal);
    expect(VersionSchema.parse(version)).toStrictEqual(version);
    expect(InvestigationSchema.parse(investigation)).toStrictEqual(investigation);
    expect(DecisionSchema.parse(decision)).toStrictEqual(decision);
    expect(BoardNarrativeSchema.parse(narrative)).toStrictEqual(narrative);
    expect(GapLabelSchema.parse(gapLabel)).toStrictEqual(gapLabel);
  });

  it('lists every error code, lint rule and entity kind of the contract', () => {
    expect(ErrorCodeSchema.options).toHaveLength(30);
    expect(LintRuleSchema.options).toHaveLength(10);
    expect(EntityKindSchema.options).toHaveLength(15);
  });

  it('knows the M8 error codes, lint rule and entity kinds (VISUAL-CONTRACT 2.2 to 2.4)', () => {
    for (const code of ['INVALID_VALUE', 'DUPLICATE_NAME', 'IN_USE']) {
      expect(ErrorCodeSchema.safeParse(code).success).toBe(true);
    }
    expect(LintRuleSchema.options.at(-1)).toBe('step-at-risk');
    for (const entity of ['touchpoint', 'castMember'] as const) {
      expect(DomainEventSchema.safeParse({ type: 'changed', entity, id: id(130) }).success).toBe(
        true,
      );
    }
  });

  it('knows the M3 error codes and the version entity', () => {
    for (const code of ['INVALID_BRANCH', 'NO_VERSION', 'WRONG_STATUS']) {
      expect(ErrorCodeSchema.safeParse(code).success).toBe(true);
    }
    expect(EntityKindSchema.safeParse('version').success).toBe(true);
    expect(
      DomainEventSchema.safeParse({ type: 'added', entity: 'version', id: id(120) }).success,
    ).toBe(true);
  });

  it('knows the M4 error codes', () => {
    for (const code of ['INVALID_PROPOSAL', 'NOT_OPEN', 'CONFLICTS', 'NOTHING_TO_RELEASE']) {
      expect(ErrorCodeSchema.safeParse(code).success).toBe(true);
    }
  });
});

describe('strict objects', () => {
  const cases: [string, z.ZodType, unknown][] = [
    ['Suggestion', SuggestionSchema, suggestion],
    ['Branch', BranchSchema, branch],
    ['Gap', GapSchema, gap],
    ['Investigation', InvestigationSchema, investigation],
    ['Proposal', ProposalSchema, proposal],
    ['ImpactSummary', ImpactSummarySchema, impact],
    ['Decision', DecisionSchema, decision],
    ['Version', VersionSchema, version],
    ['BoardNarrative', BoardNarrativeSchema, narrative],
    ['GapLabel', GapLabelSchema, gapLabel],
    ['DomainEvent', DomainEventSchema, event],
    ['CommandError', CommandErrorSchema, commandError],
    ['LintIssue', LintIssueSchema, lintIssue],
    ['Conflict', ConflictSchema, conflict],
    ['InvariantViolation', InvariantViolationSchema, violation],
  ];

  it.each(cases)('%s rejects an unknown key', (_name, schema, value) => {
    const issues = issuesOf(schema, { ...(value as object), unknownKey: 1 });
    expect(issues?.map((issue) => issue.code)).toContain('unrecognized_keys');
  });

  it('rejects an unknown key in nested objects', () => {
    expectRejected(BranchSchema, { ...branch, account: { text: 'x', extra: 1 } }, 'account');
    expectRejected(
      SuggestionSchema,
      { ...suggestion, target: { kind: 'draft', branchId: id(1) } },
      'target',
    );
    expectRejected(
      ProposalSchema,
      { ...proposal, source: { kind: 'assistant', userId: id(1) } },
      'source',
    );
    expectRejected(ProposalSchema, { ...proposal, impact: { ...impact, extra: [] } }, 'impact');
    expectRejected(
      BoardNarrativeSchema,
      { ...narrative, author: { ...claude, userId: id(1) } },
      'author',
    );
    expectRejected(GapLabelSchema, { ...gapLabel, author: { ...person, extra: 1 } }, 'author');
  });
});

describe('commands in suggestions, branches and proposals', () => {
  const record = {
    type: 'addEvidence',
    evidence: {
      id: id(80),
      attachedTo: id(30),
      strength: 'anecdote',
      summary: '',
      source: '',
      addedBy: person,
      addedAt: AT,
    },
  };
  const workspace = {
    type: 'createService',
    service: { id: id(10), name: 'S', audience: '' },
  };

  it.each([
    ['Suggestion', SuggestionSchema, suggestion],
    ['Branch', BranchSchema, branch],
    ['Proposal', ProposalSchema, proposal],
  ] as [string, z.ZodType, object][])(
    '%s carries blueprint commands only',
    (_name, schema, value) => {
      expectRejected(schema, { ...value, commands: [...commands, record] }, 'commands.2.type');
      expectRejected(schema, { ...value, commands: [workspace] }, 'commands.0.type');
      expectRejected(
        schema,
        { ...value, commands: [{ type: 'renameStage', stageId: id(20), name: ' ' }] },
        'commands.0.name',
      );
      expect(schema.safeParse({ ...value, commands: [] }).success).toBe(true);
    },
  );
});

describe('discriminated unions', () => {
  it('rejects an unknown target or source kind', () => {
    expectRejected(SuggestionSchema, { ...suggestion, target: { kind: 'tag' } }, 'target.kind');
    expectRejected(
      SuggestionSchema,
      { ...suggestion, target: { kind: 'branch' } },
      'target.branchId',
    );
    expectRejected(ProposalSchema, { ...proposal, source: { kind: 'robot' } }, 'source.kind');
    expectRejected(ProposalSchema, { ...proposal, source: { kind: 'person' } }, 'source.userId');
    expectRejected(
      ProposalSchema,
      { ...proposal, source: { kind: 'branches' } },
      'source.branchIds',
    );
  });
});

describe('branches (D28)', () => {
  it('parses a pending branch with account.stageId and keeps it as given', () => {
    const pending = {
      ...branch,
      status: 'pending',
      commands: [],
      account: { text: 'Nights differ from days', stageId: id(20) },
    };
    expect(BranchSchema.parse(pending)).toStrictEqual(pending);
  });

  it('parses every status, pending first', () => {
    for (const status of [
      'pending',
      'draft',
      'private',
      'shared',
      'proposed',
      'merged',
      'declined',
    ]) {
      expect(BranchSchema.safeParse({ ...branch, status }).success).toBe(true);
    }
  });

  it('accepts an account without a stage', () => {
    expect(BranchSchema.safeParse({ ...branch, account: { text: 'x' } }).success).toBe(true);
  });

  it.each(['', '   '])('rejects the blank authorRole %j', (authorRole) => {
    expectRejected(BranchSchema, { ...branch, authorRole }, 'authorRole');
  });

  it.each(['', '   '])('rejects the blank account text %j', (text) => {
    expectRejected(BranchSchema, { ...branch, account: { text } }, 'account.text');
  });

  it('accepts an account of 20,000 characters and rejects one of 20,001', () => {
    expect(MAX_ACCOUNT_LENGTH).toBe(20_000);
    expect(
      BranchSchema.safeParse({ ...branch, account: { text: 'a'.repeat(20_000) } }).success,
    ).toBe(true);
    expectRejected(
      BranchSchema,
      { ...branch, account: { text: 'a'.repeat(20_001) } },
      'account.text',
    );
  });

  it('rejects an unknown status', () => {
    expectRejected(BranchSchema, { ...branch, status: 'waiting' }, 'status');
    expectRejected(BranchSchema, { ...branch, status: 'Pending' }, 'status');
  });

  it('rejects a malformed stageId', () => {
    expectRejected(
      BranchSchema,
      { ...branch, account: { text: 'x', stageId: id(20).toLowerCase() } },
      'account.stageId',
    );
  });
});

describe('suggestion targets (D24)', () => {
  const newJourney = { kind: 'newJourney', serviceId: id(7), name: 'Hospital discharge' };

  it('parses a new-journey target and keeps it as given', () => {
    const value = { ...suggestion, target: newJourney };
    expect(SuggestionSchema.parse(value)).toStrictEqual(value);
  });

  it('rejects a blank journey name', () => {
    expectRejected(
      SuggestionSchema,
      { ...suggestion, target: { ...newJourney, name: '   ' } },
      'target.name',
    );
  });

  it('rejects a new-journey target without a service', () => {
    expectRejected(
      SuggestionSchema,
      { ...suggestion, target: without(newJourney, 'serviceId') },
      'target.serviceId',
    );
  });

  it('rejects an unknown key on a new-journey target', () => {
    expectRejected(
      SuggestionSchema,
      { ...suggestion, target: { ...newJourney, branchId: id(1) } },
      'target',
    );
  });
});

describe('ids, timestamps and numbers', () => {
  it('rejects a malformed id', () => {
    expectRejected(SuggestionSchema, { ...suggestion, id: id(100).toLowerCase() }, 'id');
    expectRejected(BranchSchema, { ...branch, baseVersionId: id(120).slice(1) }, 'baseVersionId');
    expectRejected(
      DecisionSchema,
      { ...decision, proposalId: `8${id(104).slice(1)}` },
      'proposalId',
    );
    expectRejected(DomainEventSchema, { ...event, id: 'abc' }, 'id');
    expectRejected(LintIssueSchema, { ...lintIssue, targetId: '' }, 'targetId');
    expectRejected(
      InvestigationSchema,
      { ...investigation, journeyId: id(11).toLowerCase() },
      'journeyId',
    );
    expectRejected(BoardNarrativeSchema, { ...narrative, journeyId: id(11).slice(1) }, 'journeyId');
    expectRejected(GapLabelSchema, { ...gapLabel, gapId: '' }, 'gapId');
    expectRejected(GapLabelSchema, { ...gapLabel, journeyId: 'abc' }, 'journeyId');
  });

  it('rejects a datetime without a timezone', () => {
    const naive = '2026-10-17T12:00:00';
    expectRejected(SuggestionSchema, { ...suggestion, createdAt: naive }, 'createdAt');
    expectRejected(BranchSchema, { ...branch, createdAt: naive }, 'createdAt');
    expectRejected(InvestigationSchema, { ...investigation, dueAt: naive }, 'dueAt');
    expectRejected(InvestigationSchema, { ...investigation, openedAt: naive }, 'openedAt');
    expectRejected(ProposalSchema, { ...proposal, createdAt: naive }, 'createdAt');
    expectRejected(DecisionSchema, { ...decision, decidedAt: naive }, 'decidedAt');
    expectRejected(VersionSchema, { ...version, releasedAt: naive }, 'releasedAt');
    expectRejected(BoardNarrativeSchema, { ...narrative, writtenAt: naive }, 'writtenAt');
    expectRejected(GapLabelSchema, { ...gapLabel, labelledAt: naive }, 'labelledAt');
  });

  it.each([0, -1, 1.5, Number.NaN])('rejects the version number %s', (number) => {
    expectRejected(VersionSchema, { ...version, number }, 'number');
  });

  it('accepts version number 1 and larger', () => {
    expect(VersionSchema.safeParse({ ...version, number: 1 }).success).toBe(true);
    expect(VersionSchema.safeParse({ ...version, number: 42 }).success).toBe(true);
  });

  it('rejects a negative or fractional conflict commandIndex', () => {
    expectRejected(ConflictSchema, { ...conflict, commandIndex: -1 }, 'commandIndex');
    expectRejected(ConflictSchema, { ...conflict, commandIndex: 0.5 }, 'commandIndex');
    expect(ConflictSchema.safeParse({ ...conflict, commandIndex: 0 }).success).toBe(true);
  });

  it('checks the snapshot inside a version', () => {
    expectRejected(
      VersionSchema,
      { ...version, snapshot: { ...snapshot, detailPages: undefined } },
      'snapshot.detailPages',
    );
  });
});

describe('id lists act as sets', () => {
  const dup = [id(5), id(6), id(5)];

  it('rejects a duplicate in branchIds, evidenceIds and decidedBy', () => {
    expectRejected(GapSchema, { ...gap, branchIds: dup }, 'branchIds');
    expectRejected(
      ProposalSchema,
      { ...proposal, source: { kind: 'branches', branchIds: dup } },
      'source.branchIds',
    );
    expectRejected(ProposalSchema, { ...proposal, evidenceIds: dup }, 'evidenceIds');
    expectRejected(DecisionSchema, { ...decision, decidedBy: dup }, 'decidedBy');
  });

  it('rejects a duplicate in stagesTouched, elementsTouched and outcomesTouched', () => {
    expectRejected(ImpactSummarySchema, { ...impact, stagesTouched: dup }, 'stagesTouched');
    expectRejected(ImpactSummarySchema, { ...impact, elementsTouched: dup }, 'elementsTouched');
    expectRejected(ImpactSummarySchema, { ...impact, outcomesTouched: dup }, 'outcomesTouched');
  });

  it('accepts empty lists', () => {
    expect(
      ImpactSummarySchema.safeParse({
        stagesTouched: [],
        elementsTouched: [],
        rolesTouched: [],
        agentsTouched: [],
        outcomesTouched: [],
        lintAfter: [],
        conflicts: [],
      }).success,
    ).toBe(true);
  });
});

describe('enums and literals', () => {
  it('rejects values outside the contract', () => {
    expectRejected(SuggestionSchema, { ...suggestion, status: 'maybe' }, 'status');
    expectRejected(BranchSchema, { ...branch, status: 'archived' }, 'status');
    expectRejected(GapSchema, { ...gap, kind: 'wrong' }, 'kind');
    expectRejected(InvestigationSchema, { ...investigation, status: 'paused' }, 'status');
    expectRejected(ProposalSchema, { ...proposal, status: 'closed' }, 'status');
    expectRejected(DecisionSchema, { ...decision, outcome: 'ignore' }, 'outcome');
    expectRejected(DecisionSchema, { ...decision, loop: 'quadruple' }, 'loop');
    expectRejected(DomainEventSchema, { ...event, type: 'copied' }, 'type');
    expectRejected(DomainEventSchema, { ...event, entity: 'branch' }, 'entity');
    expectRejected(CommandErrorSchema, { ...commandError, code: 'OOPS' }, 'code');
    expectRejected(LintIssueSchema, { ...lintIssue, rule: 'made-up' }, 'rule');
    expectRejected(LintIssueSchema, { ...lintIssue, severity: 'error' }, 'severity');
    expectRejected(LintIssueSchema, { ...lintIssue, targetKind: 'lane' }, 'targetKind');
    expectRejected(ConflictSchema, { ...conflict, kind: 'other' }, 'kind');
  });
});

describe('proposals (D32)', () => {
  it('names the limits of the contract', () => {
    expect(MAX_PROPOSAL_TITLE_LENGTH).toBe(120);
    expect(MAX_RATIONALE_LENGTH).toBe(20_000);
    expect(MAX_PROPOSAL_COMMANDS).toBe(500);
  });

  it('needs a title and a creation time', () => {
    expectRejected(ProposalSchema, without(proposal, 'title'), 'title');
    expectRejected(ProposalSchema, without(proposal, 'createdAt'), 'createdAt');
  });

  it.each(['', '   ', '\n\t '])('rejects the blank title %j', (title) => {
    expectRejected(ProposalSchema, { ...proposal, title }, 'title');
  });

  it('accepts a title of 120 characters and rejects one of 121', () => {
    const title = 'a'.repeat(MAX_PROPOSAL_TITLE_LENGTH);
    expect(ProposalSchema.safeParse({ ...proposal, title }).success).toBe(true);
    expectRejected(ProposalSchema, { ...proposal, title: `${title}a` }, 'title');
  });

  it.each(['', '   ', '\n\t '])('rejects the blank rationale %j', (rationale) => {
    expectRejected(ProposalSchema, { ...proposal, rationale }, 'rationale');
  });

  it('accepts a rationale of 20,000 characters and rejects one of 20,001', () => {
    const rationale = 'a'.repeat(MAX_RATIONALE_LENGTH);
    expect(ProposalSchema.safeParse({ ...proposal, rationale }).success).toBe(true);
    expectRejected(ProposalSchema, { ...proposal, rationale: `${rationale}a` }, 'rationale');
  });

  it('accepts 500 commands and rejects 501', () => {
    const [rename] = commands;
    if (rename === undefined) {
      throw new Error('The fixture has no commands.');
    }
    const list = (length: number): Command[] => Array.from({ length }, () => rename);
    expect(
      ProposalSchema.safeParse({ ...proposal, commands: list(MAX_PROPOSAL_COMMANDS) }).success,
    ).toBe(true);
    expectRejected(
      ProposalSchema,
      { ...proposal, commands: list(MAX_PROPOSAL_COMMANDS + 1) },
      'commands',
    );
  });

  it('needs at least one branch in a branches source', () => {
    expect(
      ProposalSchema.safeParse({
        ...proposal,
        source: { kind: 'branches', branchIds: [id(101), id(106)] },
      }).success,
    ).toBe(true);
    expectRejected(
      ProposalSchema,
      { ...proposal, source: { kind: 'branches', branchIds: [] } },
      'source.branchIds',
    );
  });

  it('still accepts a proposal with no commands and no evidence', () => {
    expect(
      ProposalSchema.safeParse({
        ...proposal,
        source: { kind: 'person', userId: id(1) },
        commands: [],
        evidenceIds: [],
      }).success,
    ).toBe(true);
  });
});

describe('decisions (D32)', () => {
  it.each(['', '   ', '\n\t '])('rejects the blank rationale %j', (rationale) => {
    expectRejected(DecisionSchema, { ...decision, rationale }, 'rationale');
  });

  it('accepts a rationale of 20,000 characters and rejects one of 20,001', () => {
    const rationale = 'a'.repeat(MAX_RATIONALE_LENGTH);
    expect(DecisionSchema.safeParse({ ...decision, rationale }).success).toBe(true);
    expectRejected(DecisionSchema, { ...decision, rationale: `${rationale}a` }, 'rationale');
  });

  it('needs at least one person in decidedBy', () => {
    expectRejected(DecisionSchema, { ...decision, decidedBy: [] }, 'decidedBy');
    expect(DecisionSchema.safeParse({ ...decision, decidedBy: [id(1), id(2)] }).success).toBe(true);
  });
});

describe('investigations (D32)', () => {
  it('names the limits of the contract', () => {
    expect(MAX_HYPOTHESIS_LENGTH).toBe(2_000);
    expect(MAX_OWNER_ROLE_LENGTH).toBe(120);
  });

  it('needs a journey and an opening time', () => {
    expectRejected(InvestigationSchema, without(investigation, 'journeyId'), 'journeyId');
    expectRejected(InvestigationSchema, without(investigation, 'openedAt'), 'openedAt');
  });

  it.each(['', '   ', '\n\t '])('rejects the blank hypothesis %j', (hypothesis) => {
    expectRejected(InvestigationSchema, { ...investigation, hypothesis }, 'hypothesis');
  });

  it.each(['', '   ', '\n\t '])('rejects the blank owner role %j', (ownerRole) => {
    expectRejected(InvestigationSchema, { ...investigation, ownerRole }, 'ownerRole');
  });

  it('accepts a hypothesis of 2,000 characters and rejects one of 2,001', () => {
    const hypothesis = 'a'.repeat(MAX_HYPOTHESIS_LENGTH);
    expect(InvestigationSchema.safeParse({ ...investigation, hypothesis }).success).toBe(true);
    expectRejected(
      InvestigationSchema,
      { ...investigation, hypothesis: `${hypothesis}a` },
      'hypothesis',
    );
  });

  it('accepts an owner role of 120 characters and rejects one of 121', () => {
    const ownerRole = 'a'.repeat(MAX_OWNER_ROLE_LENGTH);
    expect(InvestigationSchema.safeParse({ ...investigation, ownerRole }).success).toBe(true);
    expectRejected(
      InvestigationSchema,
      { ...investigation, ownerRole: `${ownerRole}a` },
      'ownerRole',
    );
  });

  it('keeps gapId, elementId and dueAt optional', () => {
    const bare = without(without(without(investigation, 'gapId'), 'elementId'), 'dueAt');
    expect(InvestigationSchema.parse(bare)).toStrictEqual(bare);
  });
});

describe('board narratives and gap labels (D33)', () => {
  it('names the limits of the contract', () => {
    expect(MAX_NARRATIVE_LENGTH).toBe(4_000);
    expect(MAX_GAP_LABEL_LENGTH).toBe(60);
  });

  it.each(['', '   ', '\n\t '])('rejects the blank narrative text %j', (text) => {
    expectRejected(BoardNarrativeSchema, { ...narrative, text }, 'text');
  });

  it('accepts a narrative of 4,000 characters and rejects one of 4,001', () => {
    const text = 'a'.repeat(MAX_NARRATIVE_LENGTH);
    expect(BoardNarrativeSchema.safeParse({ ...narrative, text }).success).toBe(true);
    expectRejected(BoardNarrativeSchema, { ...narrative, text: `${text}a` }, 'text');
  });

  it.each(['', '   ', '\n\t '])('rejects the blank gap label %j', (label) => {
    expectRejected(GapLabelSchema, { ...gapLabel, label }, 'label');
  });

  it('accepts a gap label of 60 characters and rejects one of 61', () => {
    const label = 'a'.repeat(MAX_GAP_LABEL_LENGTH);
    expect(GapLabelSchema.safeParse({ ...gapLabel, label }).success).toBe(true);
    expectRejected(GapLabelSchema, { ...gapLabel, label: `${label}a` }, 'label');
  });

  it('takes a person or Claude as the author, and rejects anything else', () => {
    expect(BoardNarrativeSchema.safeParse({ ...narrative, author: person }).success).toBe(true);
    expect(GapLabelSchema.safeParse({ ...gapLabel, author: person }).success).toBe(true);
    expectRejected(
      BoardNarrativeSchema,
      { ...narrative, author: { kind: 'robot' } },
      'author.kind',
    );
    expectRejected(GapLabelSchema, { ...gapLabel, author: undefined }, 'author');
  });

  it('rejects missing fields', () => {
    for (const key of ['journeyId', 'text', 'author', 'writtenAt']) {
      expectRejected(BoardNarrativeSchema, without(narrative, key), key);
    }
    for (const key of ['gapId', 'journeyId', 'label', 'author', 'labelledAt']) {
      expectRejected(GapLabelSchema, without(gapLabel, key), key);
    }
  });
});
