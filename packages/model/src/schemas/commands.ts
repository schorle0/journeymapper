import { z } from 'zod';

import {
  AgentBindingSchema,
  CastMemberSchema,
  DetailPageSchema,
  ElementSchema,
  ElementTypeSchema,
  EvidenceSchema,
  FeelingSchema,
  FreshnessSchema,
  HardLimitSchema,
  IdSchema,
  IsoDateTimeSchema,
  LaneSchema,
  LinkSchema,
  MetricPointSchema,
  MetricSchema,
  NonBlankSchema,
  NonNegativeIntSchema,
  OutcomeSchema,
  PictureSchema,
  PlannedForSchema,
  PositiveIntSchema,
  SourceSchema,
  StageSchema,
  StepStatusSchema,
  TouchpointSchema,
} from './entities.js';

// Every command is `{ type: '<name>', ...payload }`: one member of a discriminated union on
// `type`. Payloads follow the contract's section 3. The caller supplies ids and timestamps, so a
// command that creates something carries the whole entity.

/** A patch must change something: at least one of its keys holds a value. */
function hasDefinedValue(patch: Record<string, unknown>): boolean {
  return Object.values(patch).some((value) => value !== undefined);
}

const AT_LEAST_ONE_FIELD = 'a patch must set at least one field';

// --- Structure (3.1) ---------------------------------------------------------------------------

export const AddStageCommandSchema = z.strictObject({
  type: z.literal('addStage'),
  stage: StageSchema, // its `order` is the insertion point
});

export const RenameStageCommandSchema = z.strictObject({
  type: z.literal('renameStage'),
  stageId: IdSchema,
  name: NonBlankSchema,
});

export const MoveStageCommandSchema = z.strictObject({
  type: z.literal('moveStage'),
  stageId: IdSchema,
  toIndex: NonNegativeIntSchema,
});

export const RemoveStageCommandSchema = z.strictObject({
  type: z.literal('removeStage'),
  stageId: IdSchema,
  cascade: z.boolean().optional(),
});

export const AddLaneCommandSchema = z.strictObject({
  type: z.literal('addLane'),
  lane: LaneSchema, // its `order` is the insertion point
});

export const MoveLaneCommandSchema = z.strictObject({
  type: z.literal('moveLane'),
  laneId: IdSchema,
  toIndex: NonNegativeIntSchema,
});

export const RemoveLaneCommandSchema = z.strictObject({
  type: z.literal('removeLane'),
  laneId: IdSchema,
  cascade: z.boolean().optional(),
});

// --- Elements (3.2) ----------------------------------------------------------------------------

/** Why a new element's empty `sources` is refused (D38): the canonical form leaves it out. */
export const NO_EMPTY_SOURCES =
  'must hold at least one source; leave sources out when there are none';

/** Why an empty `touchpointIds` is refused (M8): the canonical form leaves it out. */
export const NO_EMPTY_TOUCHPOINTS =
  'must hold at least one touchpoint id; leave touchpointIds out, or send null to remove them all';

/**
 * A step's touchpoint ids in a command (M8): at least one. Repeats pass the schema, so `apply` can
 * refuse them as INVALID_VALUE (VISUAL-CONTRACT 2.2).
 */
const TouchpointIdsSchema = z.array(IdSchema).min(1, NO_EMPTY_TOUCHPOINTS);

export const AddElementCommandSchema = z.strictObject({
  type: z.literal('addElement'),
  // Detail pages are added with `addDetailPage`, so a new element never carries `detailIds`.
  // D38: it may carry its sources, but never an empty list. M8: nor an empty touchpointIds.
  element: ElementSchema.omit({ detailIds: true }).extend({
    sources: z.array(SourceSchema).min(1, NO_EMPTY_SOURCES).optional(),
    touchpointIds: TouchpointIdsSchema.optional(),
  }),
});

export const UpdateElementCommandSchema = z.strictObject({
  type: z.literal('updateElement'),
  elementId: IdSchema,
  patch: z
    .strictObject({
      type: ElementTypeSchema.optional(),
      title: NonBlankSchema.optional(),
      description: z.string().nullable().optional(), // null removes it
      ownerRole: z.string().nullable().optional(), // null removes it
      // M8 (VISUAL-CONTRACT 2.2): null removes each. A status of null, or 'live', means live.
      picture: PictureSchema.nullable().optional(),
      feeling: FeelingSchema.nullable().optional(),
      status: StepStatusSchema.nullable().optional(),
      plannedFor: PlannedForSchema.nullable().optional(),
      touchpointIds: TouchpointIdsSchema.nullable().optional(),
    })
    .refine(hasDefinedValue, AT_LEAST_ONE_FIELD),
});

export const MoveElementCommandSchema = z.strictObject({
  type: z.literal('moveElement'),
  elementId: IdSchema,
  stageId: IdSchema,
  laneId: IdSchema,
  slot: NonNegativeIntSchema,
});

export const RemoveElementCommandSchema = z.strictObject({
  type: z.literal('removeElement'),
  elementId: IdSchema,
});

export const LinkElementsCommandSchema = z.strictObject({
  type: z.literal('linkElements'),
  link: LinkSchema,
});

export const UnlinkElementsCommandSchema = z.strictObject({
  type: z.literal('unlinkElements'),
  linkId: IdSchema,
});

// --- Meaning and purpose (3.3) -----------------------------------------------------------------

export const SetIntendedOutcomeCommandSchema = z.strictObject({
  type: z.literal('setIntendedOutcome'),
  stageId: IdSchema,
  intendedOutcome: z.string(), // may be empty
});

export const AddOutcomeCommandSchema = z.strictObject({
  type: z.literal('addOutcome'),
  outcome: OutcomeSchema,
});

export const RemoveOutcomeCommandSchema = z.strictObject({
  type: z.literal('removeOutcome'),
  outcomeId: IdSchema,
});

export const AttachMetricCommandSchema = z.strictObject({
  type: z.literal('attachMetric'),
  outcomeId: IdSchema,
  metricId: IdSchema,
  index: NonNegativeIntSchema.optional(),
});

export const DetachMetricCommandSchema = z.strictObject({
  type: z.literal('detachMetric'),
  outcomeId: IdSchema,
  metricId: IdSchema,
});

export const VerifyElementCommandSchema = z.strictObject({
  type: z.literal('verifyElement'),
  elementId: IdSchema,
  freshness: FreshnessSchema,
});

export const BindAgentCommandSchema = z.strictObject({
  type: z.literal('bindAgent'),
  elementId: IdSchema,
  binding: AgentBindingSchema,
});

export const UnbindAgentCommandSchema = z.strictObject({
  type: z.literal('unbindAgent'),
  elementId: IdSchema,
});

export const SetPurposeCommandSchema = z.strictObject({
  type: z.literal('setPurpose'),
  // Hard limits have their own commands, so the payload has no `hardLimits`.
  purpose: z.strictObject({
    id: IdSchema,
    identity: z.string(),
    intent: z.string(),
    operations: z.string(),
  }),
});

export const ClearPurposeCommandSchema = z.strictObject({
  type: z.literal('clearPurpose'),
});

export const AddHardLimitCommandSchema = z.strictObject({
  type: z.literal('addHardLimit'),
  hardLimit: HardLimitSchema,
  index: NonNegativeIntSchema.optional(),
});

export const RemoveHardLimitCommandSchema = z.strictObject({
  type: z.literal('removeHardLimit'),
  hardLimitId: IdSchema,
});

// --- Detail (3.4) ------------------------------------------------------------------------------

export const AddDetailPageCommandSchema = z.strictObject({
  type: z.literal('addDetailPage'),
  page: DetailPageSchema,
  index: NonNegativeIntSchema.optional(),
});

export const UpdateDetailPageCommandSchema = z.strictObject({
  type: z.literal('updateDetailPage'),
  pageId: IdSchema,
  patch: z
    .strictObject({
      kind: DetailPageSchema.shape.kind.optional(),
      title: DetailPageSchema.shape.title.optional(),
      body: DetailPageSchema.shape.body.optional(),
      audienceRoles: DetailPageSchema.shape.audienceRoles.optional(),
      refs: DetailPageSchema.shape.refs.optional(),
      freshness: DetailPageSchema.shape.freshness.optional(),
    })
    .refine(hasDefinedValue, AT_LEAST_ONE_FIELD),
});

export const RemoveDetailPageCommandSchema = z.strictObject({
  type: z.literal('removeDetailPage'),
  pageId: IdSchema,
});

// D38 (CONTEXT-CONTRACT 2.2): sources on steps. Marking a source checked is `updateSource` with
// a new `freshness`.

export const AddSourceCommandSchema = z.strictObject({
  type: z.literal('addSource'),
  elementId: IdSchema,
  source: SourceSchema,
  index: NonNegativeIntSchema.optional(),
});

export const UpdateSourceCommandSchema = z.strictObject({
  type: z.literal('updateSource'),
  sourceId: IdSchema,
  patch: z
    .strictObject({
      label: SourceSchema.shape.label.optional(),
      url: SourceSchema.shape.url.unwrap().nullable().optional(), // null removes it
      system: SourceSchema.shape.system.unwrap().nullable().optional(), // null removes it
      freshness: SourceSchema.shape.freshness.optional(),
    })
    .refine(hasDefinedValue, AT_LEAST_ONE_FIELD),
});

export const RemoveSourceCommandSchema = z.strictObject({
  type: z.literal('removeSource'),
  sourceId: IdSchema,
});

// M8 (VISUAL-CONTRACT 2.2): the journey's touchpoint registry and its cast.

export const AddTouchpointCommandSchema = z.strictObject({
  type: z.literal('addTouchpoint'),
  touchpoint: TouchpointSchema,
});

export const UpdateTouchpointCommandSchema = z.strictObject({
  type: z.literal('updateTouchpoint'),
  touchpointId: IdSchema,
  patch: z
    .strictObject({
      name: TouchpointSchema.shape.name.optional(),
      kind: TouchpointSchema.shape.kind.optional(),
      description: TouchpointSchema.shape.description.unwrap().nullable().optional(), // null removes it
      ownerRole: TouchpointSchema.shape.ownerRole.unwrap().nullable().optional(), // null removes it
    })
    .refine(hasDefinedValue, AT_LEAST_ONE_FIELD),
});

export const RemoveTouchpointCommandSchema = z.strictObject({
  type: z.literal('removeTouchpoint'),
  touchpointId: IdSchema,
});

export const AddCastMemberCommandSchema = z.strictObject({
  type: z.literal('addCastMember'),
  member: CastMemberSchema,
});

export const UpdateCastMemberCommandSchema = z.strictObject({
  type: z.literal('updateCastMember'),
  memberId: IdSchema,
  patch: z
    .strictObject({
      name: CastMemberSchema.shape.name.optional(),
      role: CastMemberSchema.shape.role.optional(),
      look: CastMemberSchema.shape.look.optional(),
    })
    .refine(hasDefinedValue, AT_LEAST_ONE_FIELD),
});

export const RemoveCastMemberCommandSchema = z.strictObject({
  type: z.literal('removeCastMember'),
  memberId: IdSchema,
});

export const AttachChildJourneyCommandSchema = z.strictObject({
  type: z.literal('attachChildJourney'),
  elementId: IdSchema,
  childJourneyId: IdSchema,
});

export const DetachChildJourneyCommandSchema = z.strictObject({
  type: z.literal('detachChildJourney'),
  elementId: IdSchema,
});

// --- Record commands (3.5, D22) ----------------------------------------------------------------

export const AddEvidenceCommandSchema = z.strictObject({
  type: z.literal('addEvidence'),
  evidence: EvidenceSchema,
});

export const RemoveEvidenceCommandSchema = z.strictObject({
  type: z.literal('removeEvidence'),
  evidenceId: IdSchema,
});

export const AddMetricCommandSchema = z.strictObject({
  type: z.literal('addMetric'),
  metric: MetricSchema,
});

export const RemoveMetricCommandSchema = z.strictObject({
  type: z.literal('removeMetric'),
  metricId: IdSchema,
});

export const SetMetricSeriesCommandSchema = z.strictObject({
  type: z.literal('setMetricSeries'),
  metricId: IdSchema,
  series: z.array(MetricPointSchema),
});

// --- Workspace commands (3.6) ------------------------------------------------------------------

export const CreateServiceCommandSchema = z.strictObject({
  type: z.literal('createService'),
  service: z.strictObject({
    id: IdSchema,
    name: NonBlankSchema,
    audience: z.string(),
  }),
});

export const CreateJourneyCommandSchema = z.strictObject({
  type: z.literal('createJourney'),
  journey: z.strictObject({
    id: IdSchema,
    serviceId: IdSchema,
    name: NonBlankSchema,
    gapThreshold: PositiveIntSchema.optional(),
  }),
});

// M3: releases a journey's draft as a version. The snapshot is taken from the draft when the
// command is applied, so the command carries everything else. M4: a later version names the
// decision that releases it.
export const ReleaseVersionCommandSchema = z.strictObject({
  type: z.literal('releaseVersion'),
  version: z.strictObject({
    id: IdSchema,
    journeyId: IdSchema,
    number: PositiveIntSchema,
    note: NonBlankSchema,
    releasedAt: IsoDateTimeSchema,
    decisionId: IdSchema.optional(),
  }),
});

// --- The unions --------------------------------------------------------------------------------

/**
 * The blueprint commands (3.1 to 3.4, the source commands of D38, and the touchpoint and cast
 * commands of M8): what `apply` takes and what snapshots, branches and proposals carry.
 */
export const CommandSchema = z.discriminatedUnion('type', [
  AddStageCommandSchema,
  RenameStageCommandSchema,
  MoveStageCommandSchema,
  RemoveStageCommandSchema,
  AddLaneCommandSchema,
  MoveLaneCommandSchema,
  RemoveLaneCommandSchema,
  AddElementCommandSchema,
  UpdateElementCommandSchema,
  MoveElementCommandSchema,
  RemoveElementCommandSchema,
  LinkElementsCommandSchema,
  UnlinkElementsCommandSchema,
  SetIntendedOutcomeCommandSchema,
  AddOutcomeCommandSchema,
  RemoveOutcomeCommandSchema,
  AttachMetricCommandSchema,
  DetachMetricCommandSchema,
  VerifyElementCommandSchema,
  BindAgentCommandSchema,
  UnbindAgentCommandSchema,
  SetPurposeCommandSchema,
  ClearPurposeCommandSchema,
  AddHardLimitCommandSchema,
  RemoveHardLimitCommandSchema,
  AddDetailPageCommandSchema,
  UpdateDetailPageCommandSchema,
  RemoveDetailPageCommandSchema,
  AddSourceCommandSchema,
  UpdateSourceCommandSchema,
  RemoveSourceCommandSchema,
  AttachChildJourneyCommandSchema,
  DetachChildJourneyCommandSchema,
  AddTouchpointCommandSchema,
  UpdateTouchpointCommandSchema,
  RemoveTouchpointCommandSchema,
  AddCastMemberCommandSchema,
  UpdateCastMemberCommandSchema,
  RemoveCastMemberCommandSchema,
]);

/** The record commands (3.5): applied to a journey's records, never part of a snapshot. */
export const RecordCommandSchema = z.discriminatedUnion('type', [
  AddEvidenceCommandSchema,
  RemoveEvidenceCommandSchema,
  AddMetricCommandSchema,
  RemoveMetricCommandSchema,
  SetMetricSeriesCommandSchema,
]);

/** The workspace commands (3.6): they create services, journeys and versions and can't be undone. */
export const WorkspaceCommandSchema = z.discriminatedUnion('type', [
  CreateServiceCommandSchema,
  CreateJourneyCommandSchema,
  ReleaseVersionCommandSchema,
]);

export const AnyCommandSchema = z.discriminatedUnion('type', [
  ...CommandSchema.options,
  ...RecordCommandSchema.options,
  ...WorkspaceCommandSchema.options,
]);

export type Command = z.infer<typeof CommandSchema>;
export type RecordCommand = z.infer<typeof RecordCommandSchema>;
export type WorkspaceCommand = z.infer<typeof WorkspaceCommandSchema>;
export type AnyCommand = z.infer<typeof AnyCommandSchema>;

/** The union member with the given `type`. */
export type CommandOf<T extends AnyCommand['type']> = Extract<AnyCommand, { type: T }>;

// --- Type-name lists ---------------------------------------------------------------------------

export const BLUEPRINT_COMMAND_TYPES = [
  'addStage',
  'renameStage',
  'moveStage',
  'removeStage',
  'addLane',
  'moveLane',
  'removeLane',
  'addElement',
  'updateElement',
  'moveElement',
  'removeElement',
  'linkElements',
  'unlinkElements',
  'setIntendedOutcome',
  'addOutcome',
  'removeOutcome',
  'attachMetric',
  'detachMetric',
  'verifyElement',
  'bindAgent',
  'unbindAgent',
  'setPurpose',
  'clearPurpose',
  'addHardLimit',
  'removeHardLimit',
  'addDetailPage',
  'updateDetailPage',
  'removeDetailPage',
  'addSource',
  'updateSource',
  'removeSource',
  'attachChildJourney',
  'detachChildJourney',
  'addTouchpoint',
  'updateTouchpoint',
  'removeTouchpoint',
  'addCastMember',
  'updateCastMember',
  'removeCastMember',
] as const satisfies readonly Command['type'][];

export const RECORD_COMMAND_TYPES = [
  'addEvidence',
  'removeEvidence',
  'addMetric',
  'removeMetric',
  'setMetricSeries',
] as const satisfies readonly RecordCommand['type'][];

export const WORKSPACE_COMMAND_TYPES = [
  'createService',
  'createJourney',
  'releaseVersion',
] as const satisfies readonly WorkspaceCommand['type'][];
