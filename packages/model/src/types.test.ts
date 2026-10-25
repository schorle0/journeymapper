import { describe, expectTypeOf, it } from 'vitest';
import type { z } from 'zod';

import {
  ActorSchema,
  AgentBindingSchema,
  BoardNarrativeSchema,
  BranchSchema,
  CastLookSchema,
  CastMemberSchema,
  CommandErrorSchema,
  ConflictSchema,
  DecisionSchema,
  DetailPageSchema,
  DomainEventSchema,
  ElementSchema,
  ElementTypeSchema,
  EntityKindSchema,
  ErrorCodeSchema,
  EvidenceSchema,
  EvidenceStrengthSchema,
  FeelingSchema,
  FreshnessSchema,
  GapLabelSchema,
  GapSchema,
  HardLimitSchema,
  ImpactSummarySchema,
  InvariantViolationSchema,
  InvestigationSchema,
  JourneyRecordsSchema,
  JourneySchema,
  JourneySnapshotSchema,
  LaneKindSchema,
  LaneSchema,
  LinkSchema,
  LintIssueSchema,
  LintRuleSchema,
  LogEntrySchema,
  MetricSchema,
  OutcomeSchema,
  PictureSchema,
  ProposalSchema,
  PurposeSchema,
  ReleaseVersionCommandSchema,
  SceneRecipeSchema,
  ServiceSchema,
  SourceSchema,
  StageSchema,
  StepStatusSchema,
  SuggestionSchema,
  TouchpointKindSchema,
  TouchpointSchema,
  VersionSchema,
} from './schemas/index.js';
import type { CommandOf } from './schemas/index.js';
import type {
  Actor,
  AgentBinding,
  BoardNarrative,
  Branch,
  CastMember,
  CommandError,
  Conflict,
  Decision,
  DetailPage,
  DomainEvent,
  Element,
  ElementType,
  EntityKind,
  ErrorCode,
  Evidence,
  EvidenceStrength,
  Feeling,
  Freshness,
  Gap,
  GapLabel,
  HardLimit,
  Id,
  ImpactSummary,
  InvariantViolation,
  Investigation,
  Journey,
  JourneyRecords,
  JourneySnapshot,
  JourneyState,
  Lane,
  LaneKind,
  Link,
  LintIssue,
  LintRule,
  LogEntry,
  Metric,
  Outcome,
  Picture,
  Proposal,
  Purpose,
  SceneRecipe,
  Service,
  Source,
  Stage,
  StepStatus,
  Suggestion,
  Touchpoint,
  TouchpointKind,
  Version,
  WorkspaceState,
} from './types.js';

// Each schema's inferred type must be the hand-written type: the schemas match the types
// exactly. `expectTypeOf` is checked by `pnpm typecheck`; at runtime these tests only run the
// calls, so a mismatch fails the typecheck, not the test run.
describe('schemas match the hand-written types', () => {
  it('actor and freshness', () => {
    expectTypeOf<z.infer<typeof ActorSchema>>().toEqualTypeOf<Actor>();
    expectTypeOf<z.infer<typeof FreshnessSchema>>().toEqualTypeOf<Freshness>();
  });

  it('service, purpose and journey', () => {
    expectTypeOf<z.infer<typeof ServiceSchema>>().toEqualTypeOf<Service>();
    expectTypeOf<z.infer<typeof PurposeSchema>>().toEqualTypeOf<Purpose>();
    expectTypeOf<z.infer<typeof HardLimitSchema>>().toEqualTypeOf<HardLimit>();
    expectTypeOf<z.infer<typeof JourneySchema>>().toEqualTypeOf<Journey>();
  });

  it('stages, lanes and elements', () => {
    expectTypeOf<z.infer<typeof StageSchema>>().toEqualTypeOf<Stage>();
    expectTypeOf<z.infer<typeof LaneKindSchema>>().toEqualTypeOf<LaneKind>();
    expectTypeOf<z.infer<typeof LaneSchema>>().toEqualTypeOf<Lane>();
    expectTypeOf<z.infer<typeof ElementTypeSchema>>().toEqualTypeOf<ElementType>();
    expectTypeOf<z.infer<typeof ElementSchema>>().toEqualTypeOf<Element>();
    expectTypeOf<z.infer<typeof AgentBindingSchema>>().toEqualTypeOf<AgentBinding>();
    expectTypeOf<z.infer<typeof LinkSchema>>().toEqualTypeOf<Link>();
  });

  it('outcomes, metrics and evidence', () => {
    expectTypeOf<z.infer<typeof OutcomeSchema>>().toEqualTypeOf<Outcome>();
    expectTypeOf<z.infer<typeof MetricSchema>>().toEqualTypeOf<Metric>();
    expectTypeOf<z.infer<typeof EvidenceStrengthSchema>>().toEqualTypeOf<EvidenceStrength>();
    expectTypeOf<z.infer<typeof EvidenceSchema>>().toEqualTypeOf<Evidence>();
  });

  it('suggestions, branches, gaps and investigations', () => {
    expectTypeOf<z.infer<typeof SuggestionSchema>>().toEqualTypeOf<Suggestion>();
    expectTypeOf<z.infer<typeof BranchSchema>>().toEqualTypeOf<Branch>();
    expectTypeOf<z.infer<typeof GapSchema>>().toEqualTypeOf<Gap>();
    expectTypeOf<z.infer<typeof InvestigationSchema>>().toEqualTypeOf<Investigation>();
  });

  it('proposals, decisions and versions', () => {
    expectTypeOf<z.infer<typeof ProposalSchema>>().toEqualTypeOf<Proposal>();
    expectTypeOf<z.infer<typeof ImpactSummarySchema>>().toEqualTypeOf<ImpactSummary>();
    expectTypeOf<z.infer<typeof DecisionSchema>>().toEqualTypeOf<Decision>();
    expectTypeOf<z.infer<typeof VersionSchema>>().toEqualTypeOf<Version>();
  });

  it('snapshot, records and detail pages', () => {
    expectTypeOf<z.infer<typeof JourneySnapshotSchema>>().toEqualTypeOf<JourneySnapshot>();
    expectTypeOf<z.infer<typeof JourneyRecordsSchema>>().toEqualTypeOf<JourneyRecords>();
    expectTypeOf<z.infer<typeof DetailPageSchema>>().toEqualTypeOf<DetailPage>();
  });

  it('events, errors, lint, conflicts and invariants', () => {
    expectTypeOf<z.infer<typeof EntityKindSchema>>().toEqualTypeOf<EntityKind>();
    expectTypeOf<z.infer<typeof DomainEventSchema>>().toEqualTypeOf<DomainEvent>();
    expectTypeOf<z.infer<typeof ErrorCodeSchema>>().toEqualTypeOf<ErrorCode>();
    expectTypeOf<z.infer<typeof CommandErrorSchema>>().toEqualTypeOf<CommandError>();
    expectTypeOf<z.infer<typeof LintRuleSchema>>().toEqualTypeOf<LintRule>();
    expectTypeOf<z.infer<typeof LintIssueSchema>>().toEqualTypeOf<LintIssue>();
    expectTypeOf<z.infer<typeof ConflictSchema>>().toEqualTypeOf<Conflict>();
    expectTypeOf<z.infer<typeof InvariantViolationSchema>>().toEqualTypeOf<InvariantViolation>();
  });

  it('M8: pictures, feelings, status, touchpoints and the cast', () => {
    expectTypeOf<z.infer<typeof SceneRecipeSchema>>().toEqualTypeOf<SceneRecipe>();
    expectTypeOf<z.infer<typeof PictureSchema>>().toEqualTypeOf<Picture>();
    expectTypeOf<z.infer<typeof FeelingSchema>>().toEqualTypeOf<Feeling>();
    expectTypeOf<z.infer<typeof StepStatusSchema>>().toEqualTypeOf<StepStatus>();
    expectTypeOf<z.infer<typeof TouchpointKindSchema>>().toEqualTypeOf<TouchpointKind>();
    expectTypeOf<z.infer<typeof TouchpointSchema>>().toEqualTypeOf<Touchpoint>();
    expectTypeOf<z.infer<typeof CastMemberSchema>>().toEqualTypeOf<CastMember>();
    expectTypeOf<z.infer<typeof CastLookSchema>>().toEqualTypeOf<CastMember['look']>();
    expectTypeOf<Feeling['score']>().toEqualTypeOf<-2 | -1 | 0 | 1 | 2>();
  });

  it('log entries', () => {
    expectTypeOf<z.infer<typeof LogEntrySchema>>().toEqualTypeOf<LogEntry>();
  });

  it('branches: D28 adds pending and the account stage', () => {
    expectTypeOf<Branch['status']>().toEqualTypeOf<
      'pending' | 'draft' | 'private' | 'shared' | 'proposed' | 'merged' | 'declined'
    >();
    expectTypeOf<Branch['account']>().toEqualTypeOf<{ text: string; stageId?: Id }>();
    expectTypeOf<z.infer<typeof BranchSchema>['account']>().toEqualTypeOf<Branch['account']>();
  });

  it('proposals, decisions and investigations: D32 adds four fields', () => {
    expectTypeOf<Proposal['title']>().toEqualTypeOf<string>();
    expectTypeOf<Proposal['createdAt']>().toEqualTypeOf<string>();
    expectTypeOf<Investigation['journeyId']>().toEqualTypeOf<Id>();
    expectTypeOf<Investigation['openedAt']>().toEqualTypeOf<string>();
    expectTypeOf<z.infer<typeof ProposalSchema>['title']>().toEqualTypeOf<string>();
    expectTypeOf<z.infer<typeof ProposalSchema>['createdAt']>().toEqualTypeOf<string>();
    expectTypeOf<z.infer<typeof InvestigationSchema>['journeyId']>().toEqualTypeOf<Id>();
    expectTypeOf<z.infer<typeof InvestigationSchema>['openedAt']>().toEqualTypeOf<string>();
    expectTypeOf<Proposal['source']>().toEqualTypeOf<
      { kind: 'branches'; branchIds: Id[] } | { kind: 'assistant' } | { kind: 'person'; userId: Id }
    >();
    expectTypeOf<z.infer<typeof ProposalSchema>['source']>().toEqualTypeOf<Proposal['source']>();
    expectTypeOf<Decision['decidedBy']>().toEqualTypeOf<Id[]>();
  });

  it('log entries: D32 adds the decision source', () => {
    expectTypeOf<LogEntry['source']>().toEqualTypeOf<
      { kind: 'suggestion'; suggestionId: Id } | { kind: 'decision'; decisionId: Id } | undefined
    >();
    expectTypeOf<z.infer<typeof LogEntrySchema>['source']>().toEqualTypeOf<LogEntry['source']>();
  });

  it('sources: D38 adds the source and the list on an element', () => {
    expectTypeOf<z.infer<typeof SourceSchema>>().toEqualTypeOf<Source>();
    expectTypeOf<Source>().toEqualTypeOf<{
      id: Id;
      label: string;
      url?: string;
      system?: string;
      freshness: Freshness;
    }>();
    expectTypeOf<Element['sources']>().toEqualTypeOf<Source[] | undefined>();
    expectTypeOf<z.infer<typeof ElementSchema>['sources']>().toEqualTypeOf<Element['sources']>();
  });

  it('board narratives and gap labels: D33 adds two records', () => {
    expectTypeOf<z.infer<typeof BoardNarrativeSchema>>().toEqualTypeOf<BoardNarrative>();
    expectTypeOf<z.infer<typeof GapLabelSchema>>().toEqualTypeOf<GapLabel>();
    expectTypeOf<BoardNarrative>().toEqualTypeOf<{
      journeyId: Id;
      text: string;
      author: Actor;
      writtenAt: string;
    }>();
    expectTypeOf<GapLabel>().toEqualTypeOf<{
      gapId: Id;
      journeyId: Id;
      label: string;
      author: Actor;
      labelledAt: string;
    }>();
  });

  it('releaseVersion: M4 adds the decision that releases a later version', () => {
    expectTypeOf<CommandOf<'releaseVersion'>>().toEqualTypeOf<{
      type: 'releaseVersion';
      version: {
        id: Id;
        journeyId: Id;
        number: number;
        note: string;
        releasedAt: string;
        decisionId?: Id;
      };
    }>();
    expectTypeOf<z.infer<typeof ReleaseVersionCommandSchema>>().toEqualTypeOf<
      CommandOf<'releaseVersion'>
    >();
  });

  it('error codes: M4 adds four', () => {
    expectTypeOf<
      Extract<ErrorCode, 'INVALID_PROPOSAL' | 'NOT_OPEN' | 'CONFLICTS' | 'NOTHING_TO_RELEASE'>
    >().toEqualTypeOf<'INVALID_PROPOSAL' | 'NOT_OPEN' | 'CONFLICTS' | 'NOTHING_TO_RELEASE'>();
  });

  it('error codes and entity kinds: M3 adds three codes and the version entity', () => {
    expectTypeOf<
      Extract<ErrorCode, 'INVALID_BRANCH' | 'NO_VERSION' | 'WRONG_STATUS'>
    >().toEqualTypeOf<'INVALID_BRANCH' | 'NO_VERSION' | 'WRONG_STATUS'>();
    expectTypeOf<Extract<EntityKind, 'version'>>().toEqualTypeOf<'version'>();
  });
});

// The workspace has no schema of its own (the server stores its parts and the API sends the
// whole), so its type is checked against the shape the contracts give it.
describe('the workspace state', () => {
  it('holds services, journeys and versions', () => {
    expectTypeOf<WorkspaceState>().toEqualTypeOf<{
      services: Record<Id, Service>;
      journeys: Record<Id, JourneyState>;
      versions: Record<Id, Version>;
    }>();
    expectTypeOf<WorkspaceState['versions'][Id]>().toEqualTypeOf<z.infer<typeof VersionSchema>>();
  });
});
