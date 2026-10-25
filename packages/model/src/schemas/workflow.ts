import { z } from 'zod';

import { CommandSchema } from './commands.js';
import {
  ActorSchema,
  IdSchema,
  IdSetSchema,
  IsoDateTimeSchema,
  JourneySnapshotSchema,
  NonBlankSchema,
  NonNegativeIntSchema,
  PositiveIntSchema,
} from './entities.js';

// Schemas for the types around the blueprint: suggestions, branches, proposals, decisions and
// versions, plus the result types of `apply` (events, errors) and of lint, impact and invariants.

// --- Contract types: events, errors, lint, conflicts, invariants -------------------------------

export const EntityKindSchema = z.enum([
  'stage',
  'lane',
  'element',
  'link',
  'outcome',
  'detailPage',
  'purpose',
  'hardLimit',
  'evidence',
  'metric',
  'service',
  'journey',
  'version',
  'touchpoint', // M8
  'castMember',
]);

export const DomainEventSchema = z.strictObject({
  type: z.enum(['added', 'removed', 'changed', 'moved']),
  entity: EntityKindSchema,
  id: IdSchema,
});

export const ErrorCodeSchema = z.enum([
  'INVALID_COMMAND',
  'WRONG_SCOPE',
  'NOT_FOUND',
  'DUPLICATE_ID',
  'INVALID_POSITION',
  'STAGE_NOT_EMPTY',
  'LANE_NOT_EMPTY',
  'AGENT_LANE_REQUIRED',
  'AGENT_BINDING_REQUIRED',
  'SELF_LINK',
  'DUPLICATE_LINK',
  'NO_PURPOSE',
  'PURPOSE_ID_MISMATCH',
  'ALREADY_ATTACHED',
  'NOT_ATTACHED',
  'CHILD_JOURNEY_SELF',
  'CHILD_JOURNEY_CYCLE',
  'INVARIANT_VIOLATION',
  'INVALID_SUGGESTION',
  'NOT_PENDING',
  'INVALID_BRANCH',
  'NO_VERSION',
  'WRONG_STATUS',
  'INVALID_PROPOSAL',
  'NOT_OPEN',
  'CONFLICTS',
  'NOTHING_TO_RELEASE',
  'INVALID_VALUE', // M8
  'DUPLICATE_NAME',
  'IN_USE',
]);

export const CommandErrorSchema = z.strictObject({
  code: ErrorCodeSchema,
  message: z.string(),
});

export const LintRuleSchema = z.enum([
  'stage-without-intended-outcome',
  'element-without-owner',
  'decision-on-weak-evidence',
  'element-not-verified',
  'handoff-without-link',
  'agent-without-escalation',
  'hard-limit-unattached',
  'source-stale',
  'agent-free-under-hard-limit',
  'step-at-risk', // M8
]);

export const LintIssueSchema = z.strictObject({
  rule: LintRuleSchema,
  severity: z.literal('warning'),
  targetKind: z.enum(['stage', 'element', 'hardLimit']),
  targetId: IdSchema,
  message: z.string(),
});

export const ConflictSchema = z.strictObject({
  commandIndex: NonNegativeIntSchema, // position in the replayed command list
  kind: z.enum(['missing-target', 'slot-taken', 'rejected']),
  targetId: IdSchema.optional(),
  message: z.string(),
});

export const InvariantViolationSchema = z.strictObject({
  code: z.string(),
  message: z.string(),
  ids: z.array(IdSchema),
});

// --- Spec types: suggestions, branches, gaps, investigations -----------------------------------

/** What Claude wrote through MCP, waiting for a person to accept it. */
export const SuggestionSchema = z.strictObject({
  id: IdSchema,
  journeyId: IdSchema,
  target: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('draft') }),
    // D24: a new journey, created only when the suggestion is accepted.
    z.strictObject({ kind: z.literal('newJourney'), serviceId: IdSchema, name: NonBlankSchema }),
    z.strictObject({ kind: z.literal('branch'), branchId: IdSchema }),
  ]),
  commands: z.array(CommandSchema),
  summary: z.array(z.string()), // one readable line per command
  source: ActorSchema,
  sourceText: z.string().optional(), // the account or document it came from
  status: z.enum(['pending', 'accepted', 'partly', 'rejected']),
  createdAt: IsoDateTimeSchema,
});

/** The longest account a person can save in My step (D28). */
export const MAX_ACCOUNT_LENGTH = 20_000;

export const BranchSchema = z.strictObject({
  id: IdSchema,
  journeyId: IdSchema,
  baseVersionId: IdSchema,
  author: ActorSchema,
  authorRole: NonBlankSchema,
  showName: z.boolean(),
  // D28: stageId names the stage the account is about.
  account: z.strictObject({
    text: NonBlankSchema.max(MAX_ACCOUNT_LENGTH),
    stageId: IdSchema.optional(),
  }),
  commands: z.array(CommandSchema),
  // D28: 'pending' is an account saved in My step, not yet structured into commands.
  status: z.enum(['pending', 'draft', 'private', 'shared', 'proposed', 'merged', 'declined']),
  createdAt: IsoDateTimeSchema,
});

export const GapSchema = z.strictObject({
  id: IdSchema,
  journeyId: IdSchema,
  stageId: IdSchema,
  elementId: IdSchema.optional(),
  kind: z.enum(['differs', 'missing', 'extra', 'moved']),
  branchIds: IdSetSchema,
});

/** The longest hypothesis an investigation can have (DECISION-CONTRACT 2.1). */
export const MAX_HYPOTHESIS_LENGTH = 2_000;

/** The longest owner role an investigation can have. */
export const MAX_OWNER_ROLE_LENGTH = 120;

export const InvestigationSchema = z.strictObject({
  id: IdSchema,
  journeyId: IdSchema, // D32
  gapId: IdSchema.optional(),
  elementId: IdSchema.optional(),
  hypothesis: NonBlankSchema.max(MAX_HYPOTHESIS_LENGTH),
  ownerRole: NonBlankSchema.max(MAX_OWNER_ROLE_LENGTH),
  status: z.enum(['open', 'reporting', 'closed']),
  dueAt: IsoDateTimeSchema.optional(),
  openedAt: IsoDateTimeSchema, // D32
});

// --- Spec types: proposals, decisions, versions ------------------------------------------------

export const ImpactSummarySchema = z.strictObject({
  stagesTouched: IdSetSchema,
  elementsTouched: IdSetSchema,
  rolesTouched: z.array(z.string()),
  agentsTouched: z.array(z.string()),
  outcomesTouched: IdSetSchema,
  lintAfter: z.array(LintIssueSchema),
  conflicts: z.array(ConflictSchema),
});

/** The longest title a proposal can have (DECISION-CONTRACT 2.1). */
export const MAX_PROPOSAL_TITLE_LENGTH = 120;

/** The longest rationale a proposal or a decision can have. */
export const MAX_RATIONALE_LENGTH = 20_000;

/** The most commands a proposal can carry. */
export const MAX_PROPOSAL_COMMANDS = 500;

export const ProposalSchema = z.strictObject({
  id: IdSchema,
  journeyId: IdSchema,
  baseVersionId: IdSchema,
  title: NonBlankSchema.max(MAX_PROPOSAL_TITLE_LENGTH), // D32
  source: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('branches'), branchIds: IdSetSchema.min(1) }),
    z.strictObject({ kind: z.literal('assistant') }),
    z.strictObject({ kind: z.literal('person'), userId: IdSchema }),
  ]),
  commands: z.array(CommandSchema).max(MAX_PROPOSAL_COMMANDS),
  rationale: NonBlankSchema.max(MAX_RATIONALE_LENGTH),
  evidenceIds: IdSetSchema,
  impact: ImpactSummarySchema,
  status: z.enum(['open', 'decided']),
  createdAt: IsoDateTimeSchema, // D32
});

export const DecisionSchema = z.strictObject({
  id: IdSchema,
  proposalId: IdSchema,
  outcome: z.enum(['merge', 'decline', 'investigate']),
  rationale: NonBlankSchema.max(MAX_RATIONALE_LENGTH),
  decidedBy: IdSetSchema.min(1),
  loop: z.enum(['single', 'double', 'triple']),
  decidedAt: IsoDateTimeSchema,
  versionId: IdSchema.optional(),
  investigationId: IdSchema.optional(),
});

export const VersionSchema = z.strictObject({
  id: IdSchema,
  journeyId: IdSchema,
  number: PositiveIntSchema,
  snapshot: JourneySnapshotSchema,
  note: z.string(),
  decisionId: IdSchema.optional(),
  releasedAt: IsoDateTimeSchema,
});

// --- D33: the board's summary and the gap labels -----------------------------------------------

/** The longest board summary a journey can have (D33). */
export const MAX_NARRATIVE_LENGTH = 4_000;

/** The longest label a gap can have. */
export const MAX_GAP_LABEL_LENGTH = 60;

/** Claude's summary of a journey for its board page: one per journey, replaced on each write. */
export const BoardNarrativeSchema = z.strictObject({
  journeyId: IdSchema,
  text: NonBlankSchema.max(MAX_NARRATIVE_LENGTH),
  author: ActorSchema,
  writtenAt: IsoDateTimeSchema,
});

/** A short label on a gap: gaps with the same label form a group. One per gap. */
export const GapLabelSchema = z.strictObject({
  gapId: IdSchema,
  journeyId: IdSchema,
  label: NonBlankSchema.max(MAX_GAP_LABEL_LENGTH),
  author: ActorSchema,
  labelledAt: IsoDateTimeSchema,
});
