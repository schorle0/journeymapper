import { z } from 'zod';

import { ULID_REGEX } from '../ids.js';

// Zod schemas for the model's entities. They match the hand-written types in `../types.ts`
// exactly (types.test.ts proves it) and add the validation rules of the contract's section 1.3.
// This file imports nothing from the other schema files.

// --- Building blocks ---------------------------------------------------------------------------

/** A ULID: 48 bits of time and 80 bits of randomness as 26 Crockford base32 characters. */
export const ULID_PATTERN = ULID_REGEX;

export const IdSchema = z.string().regex(ULID_PATTERN, 'must be a 26-character ULID');

/** An ISO 8601 datetime in UTC, for example `2026-10-17T12:00:00.000Z`. */
export const IsoDateTimeSchema = z.iso.datetime();

/** A string with something in it after trimming. The value itself is never trimmed. */
export const NonBlankSchema = z
  .string()
  .refine((value) => value.trim().length > 0, 'must not be blank');

/** An integer from 0: a slot, an order or an index. */
export const NonNegativeIntSchema = z.int().min(0);

/** An integer from 1: a version number or a gap threshold. */
export const PositiveIntSchema = z.int().min(1);

/** A finite number. Zod 4 already rejects NaN and the infinities; the check keeps that explicit. */
export const FiniteNumberSchema = z
  .number()
  .refine((value) => Number.isFinite(value), 'must be a finite number');

/** Line breaks, the Unicode ones included: a one-line field holds none of them. */
const LINE_BREAK = /[\n\r\v\f\u0085\u2028\u2029]/u;

/**
 * Non-blank text on one line (D38): no line break of any kind. Like `NonBlankSchema`, the value
 * itself is never trimmed, so spaces at either end are kept as given.
 */
export const OneLineSchema = NonBlankSchema.refine(
  (value) => !LINE_BREAK.test(value),
  'must be on one line, with no line breaks',
);

/** A list of ids that acts as a set: no duplicates. */
export const IdSetSchema = z
  .array(IdSchema)
  .refine((ids) => new Set(ids).size === ids.length, 'must not contain duplicate ids');

// --- Actor and freshness -----------------------------------------------------------------------

export const ActorSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('person'), userId: IdSchema }),
  z.strictObject({ kind: z.literal('assistant'), client: z.string() }),
  z.strictObject({ kind: z.literal('agent'), agentId: IdSchema }),
]);

export const FreshnessSchema = z.strictObject({
  verifiedAt: IsoDateTimeSchema,
  verifiedBy: z.discriminatedUnion('kind', [
    ActorSchema,
    z.strictObject({ kind: z.literal('feed'), source: z.string() }),
    z.strictObject({ kind: z.literal('branch'), branchId: IdSchema }),
  ]),
});

// --- Service, purpose and journey --------------------------------------------------------------

export const ServiceSchema = z.strictObject({
  id: IdSchema,
  name: NonBlankSchema,
  audience: z.string(),
  journeyIds: IdSetSchema,
});

export const HardLimitSchema = z.strictObject({
  id: IdSchema,
  text: NonBlankSchema,
  appliesTo: IdSetSchema, // element or stage ids
});

export const PurposeSchema = z.strictObject({
  id: IdSchema,
  identity: z.string(),
  intent: z.string(),
  operations: z.string(),
  hardLimits: z.array(HardLimitSchema),
});

export const JourneySchema = z.strictObject({
  id: IdSchema,
  serviceId: IdSchema,
  name: NonBlankSchema,
  stageIds: IdSetSchema,
  laneIds: IdSetSchema,
  officialVersionId: IdSchema.optional(),
  gapThreshold: PositiveIntSchema,
});

// --- Stages, lanes and elements ----------------------------------------------------------------

export const StageSchema = z.strictObject({
  id: IdSchema,
  name: NonBlankSchema,
  intendedOutcome: z.string(),
  order: NonNegativeIntSchema,
});

export const LaneKindSchema = z.enum([
  'person',
  'frontstage',
  'backstage',
  'support',
  'data',
  'agent',
]);

export const LaneSchema = z.strictObject({
  id: IdSchema,
  kind: LaneKindSchema,
  name: NonBlankSchema,
  order: NonNegativeIntSchema,
});

export const ElementTypeSchema = z.enum([
  'action',
  'touchpoint',
  'handoff',
  'decision',
  'system',
  'agentTask',
]);

export const AgentBindingSchema = z.strictObject({
  agentName: NonBlankSchema,
  authority: z.enum(['assistive', 'collaborative', 'delegated', 'autonomous']),
  escalatesTo: z.string(),
  accountableRole: NonBlankSchema,
});

/** The longest label a source can have (D38, CONTEXT-CONTRACT 2.1). */
export const MAX_SOURCE_LABEL_LENGTH = 200;

/** The longest link or location a source can have. */
export const MAX_SOURCE_URL_LENGTH = 2_000;

/** The longest system name a source can have. */
export const MAX_SOURCE_SYSTEM_LENGTH = 100;

/** D38: where what a step relies on is written down, and when someone last checked it. */
export const SourceSchema = z.strictObject({
  id: IdSchema,
  label: OneLineSchema.max(MAX_SOURCE_LABEL_LENGTH),
  url: NonBlankSchema.max(MAX_SOURCE_URL_LENGTH).optional(), // any text: a web address, a path
  system: OneLineSchema.max(MAX_SOURCE_SYSTEM_LENGTH).optional(), // where it lives
  freshness: FreshnessSchema,
});

export const ElementSchema = z.strictObject({
  id: IdSchema,
  stageId: IdSchema,
  laneId: IdSchema,
  slot: NonNegativeIntSchema,
  type: ElementTypeSchema,
  title: NonBlankSchema,
  description: z.string().optional(),
  ownerRole: z.string().optional(),
  freshness: FreshnessSchema,
  agent: AgentBindingSchema.optional(),
  detailIds: IdSetSchema.optional(), // present only when the element has detail pages
  childJourneyId: IdSchema.optional(),
  // D38: present only when the element has sources, in the order shown. An empty list breaks an
  // invariant (SOURCES_EMPTY), as an empty `detailIds` does; ids are unique across the snapshot.
  sources: z.array(SourceSchema).optional(),
});

export const LinkSchema = z.strictObject({
  id: IdSchema,
  from: IdSchema,
  to: IdSchema,
  kind: z.enum(['flow', 'handoff', 'escalation']),
});

// --- Outcomes, metrics and evidence ------------------------------------------------------------

export const OutcomeSchema = z.strictObject({
  id: IdSchema,
  stageId: IdSchema,
  level: z.enum(['person', 'business', 'operations']),
  statement: z.string(),
  metricIds: IdSetSchema,
});

export const MetricPointSchema = z.strictObject({
  at: IsoDateTimeSchema,
  value: FiniteNumberSchema,
});

export const MetricSchema = z.strictObject({
  id: IdSchema,
  name: NonBlankSchema,
  unit: z.string(),
  source: z.enum(['csv', 'manual']),
  synthetic: z.boolean(),
  series: z.array(MetricPointSchema),
  threshold: z.strictObject({ op: z.enum(['<', '>']), value: FiniteNumberSchema }).optional(),
});

export const EvidenceStrengthSchema = z.enum([
  'assumption',
  'anecdote',
  'qualitative',
  'quantitative',
  'tested',
]);

export const EvidenceSchema = z.strictObject({
  id: IdSchema,
  attachedTo: IdSchema,
  strength: EvidenceStrengthSchema,
  summary: z.string(),
  source: z.string(),
  addedBy: ActorSchema,
  addedAt: IsoDateTimeSchema,
});

// --- Detail ------------------------------------------------------------------------------------

export const DetailRefSchema = z.strictObject({
  label: z.string(),
  url: z.string().optional(),
  system: z.string().optional(),
});

export const DetailPageSchema = z.strictObject({
  id: IdSchema,
  elementId: IdSchema,
  kind: z.enum(['technical', 'manual', 'note']),
  title: NonBlankSchema,
  body: z.string(), // Markdown
  audienceRoles: z.array(z.string()),
  refs: z.array(DetailRefSchema),
  freshness: FreshnessSchema,
});

// --- Snapshot and records ----------------------------------------------------------------------

/** Normalised, keyed by id. Purpose (with its hard limits) and detail pages are part of it (D21). */
export const JourneySnapshotSchema = z.strictObject({
  journey: JourneySchema,
  stages: z.record(IdSchema, StageSchema),
  lanes: z.record(IdSchema, LaneSchema),
  elements: z.record(IdSchema, ElementSchema),
  links: z.record(IdSchema, LinkSchema),
  outcomes: z.record(IdSchema, OutcomeSchema),
  purpose: PurposeSchema.optional(),
  detailPages: z.record(IdSchema, DetailPageSchema),
});

/** Live records beside a journey, never inside a version (D22). */
export const JourneyRecordsSchema = z.strictObject({
  evidence: z.record(IdSchema, EvidenceSchema),
  metrics: z.record(IdSchema, MetricSchema),
});
