import { describe, expect, it } from 'vitest';
import type { z } from 'zod';

import type {
  Actor,
  Branch,
  Command,
  CommandError,
  Conflict,
  Decision,
  DomainEvent,
  Gap,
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
  BranchSchema,
  CommandErrorSchema,
  ConflictSchema,
  DecisionSchema,
  DomainEventSchema,
  EntityKindSchema,
  ErrorCodeSchema,
  GapSchema,
  ImpactSummarySchema,
  InvariantViolationSchema,
  InvestigationSchema,
  LintIssueSchema,
  LintRuleSchema,
  MAX_ACCOUNT_LENGTH,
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
  gapId: id(102),
  elementId: id(30),
  hypothesis: 'Nights differ from days',
  ownerRole: 'Matron',
  status: 'open',
  dueAt: AT,
};
const proposal: Proposal = {
  id: id(104),
  journeyId: id(11),
  baseVersionId: id(120),
  source: { kind: 'branches', branchIds: [id(101)] },
  commands,
  rationale: 'Three nurses described the same thing.',
  evidenceIds: [id(80)],
  impact,
  status: 'open',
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
        hypothesis: 'h',
        ownerRole: '',
        status: 'closed',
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
        rationale: '',
        decidedBy: [],
        loop: 'single',
        decidedAt: AT,
      },
    ],
    ['Version', VersionSchema, version],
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
  });

  it('lists every error code, lint rule and entity kind of the contract', () => {
    expect(ErrorCodeSchema.options).toHaveLength(23);
    expect(LintRuleSchema.options).toHaveLength(7);
    expect(EntityKindSchema.options).toHaveLength(13);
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
  });

  it('rejects a datetime without a timezone', () => {
    const naive = '2026-10-17T12:00:00';
    expectRejected(SuggestionSchema, { ...suggestion, createdAt: naive }, 'createdAt');
    expectRejected(BranchSchema, { ...branch, createdAt: naive }, 'createdAt');
    expectRejected(InvestigationSchema, { ...investigation, dueAt: naive }, 'dueAt');
    expectRejected(DecisionSchema, { ...decision, decidedAt: naive }, 'decidedAt');
    expectRejected(VersionSchema, { ...version, releasedAt: naive }, 'releasedAt');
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
