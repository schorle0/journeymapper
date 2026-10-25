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

// --- M8: pictures, feelings, status, touchpoints and the cast (VISUAL-CONTRACT 2.1) -------------

export const EvidenceStrengthSchema = z.enum([
  'assumption',
  'anecdote',
  'qualitative',
  'quantitative',
  'tested',
]);

/** The longest description a picture can have. */
export const MAX_PICTURE_DESCRIPTION_LENGTH = 300;

/** The longest a scene recipe can be, as JSON. */
export const MAX_RECIPE_JSON_LENGTH = 8_000;

/** The longest a cast member's look can be, as JSON. */
export const MAX_LOOK_JSON_LENGTH = 2_000;

/** The longest word a feeling can have. */
export const MAX_FEELING_WORD_LENGTH = 40;

/** The longest quote a feeling can have: the person's own words. */
export const MAX_FEELING_QUOTE_LENGTH = 280;

/** The longest `plannedFor` a planned step can have: "Q1 2027". */
export const MAX_PLANNED_FOR_LENGTH = 40;

/** The longest name, description and owner role a touchpoint can have. */
export const MAX_TOUCHPOINT_NAME_LENGTH = 80;
export const MAX_TOUCHPOINT_DESCRIPTION_LENGTH = 300;
export const MAX_TOUCHPOINT_OWNER_LENGTH = 100;

/** The longest name and role a cast member can have. */
export const MAX_CAST_NAME_LENGTH = 60;
export const MAX_CAST_ROLE_LENGTH = 100;

/**
 * Why a value isn't plain JSON, or `undefined` when it is: `null`, booleans, finite numbers,
 * strings, arrays of JSON and plain objects of JSON. A key holding `undefined` counts as absent,
 * as everywhere else in the model (the canonical form drops it, and invariant 11 flags one that
 * is stored). Anything else (a function, a date, a symbol, `NaN`, a cycle) can't be stored as
 * JSON and come back the same, so it is refused.
 */
function notJsonReason(value: unknown, ancestors: readonly object[] = []): string | undefined {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return undefined;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? undefined : "holds a number that JSON can't store";
  }
  if (typeof value !== 'object') {
    return `holds a ${typeof value}, which JSON can't store`;
  }
  if (ancestors.includes(value)) {
    return 'refers to itself';
  }
  const inside = [...ancestors, value];
  if (Array.isArray(value)) {
    for (const item of value as unknown[]) {
      const reason = item === undefined ? 'holds undefined in a list' : notJsonReason(item, inside);
      if (reason !== undefined) {
        return reason;
      }
    }
    return undefined;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return "holds an object that isn't plain JSON";
  }
  for (const item of Object.values(value)) {
    const reason = item === undefined ? undefined : notJsonReason(item, inside);
    if (reason !== undefined) {
      return reason;
    }
  }
  return undefined;
}

/** A count with thousands separated by commas, the same everywhere: `8,000`. */
function grouped(count: number): string {
  return String(count).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** A check that the value is plain JSON of at most `max` characters, for `superRefine`. */
export function plainJsonAtMost(max: number, what: string) {
  return (value: unknown, ctx: z.RefinementCtx): void => {
    const reason = notJsonReason(value);
    if (reason !== undefined) {
      ctx.addIssue({ code: 'custom', message: `must be plain JSON, but it ${reason}` });
      return;
    }
    const length = JSON.stringify(value).length;
    if (length > max) {
      ctx.addIssue({
        code: 'custom',
        message: `${what} must be at most ${grouped(max)} characters as JSON, and this one is ${grouped(length)}`,
      });
    }
  };
}

/**
 * The kit's recipe, checked for its shape only (B93): `v: 1`, a `setting` with a string `kind`,
 * `people` whose `who` values are ids (that they are in the cast is `apply`'s and the invariants'
 * check), a `props` list, plain JSON throughout and at most 8,000 characters as JSON. Every other
 * key is the kit's, kept as given.
 */
export const SceneRecipeSchema = z
  .looseObject({
    v: z.literal(1),
    setting: z.looseObject({ kind: z.string() }),
    people: z.array(z.looseObject({ who: IdSchema })),
    props: z.array(z.unknown()),
  })
  .superRefine(plainJsonAtMost(MAX_RECIPE_JSON_LENGTH, 'A recipe'));

/** An image's id: the SHA-256 of its bytes, in lower-case hex. */
export const ImageIdSchema = z
  .string()
  .regex(/^[0-9a-f]{64}$/, "must be the image's SHA-256 as 64 lower-case hex characters");

const PictureDescriptionSchema = NonBlankSchema.max(MAX_PICTURE_DESCRIPTION_LENGTH);

/** A step's picture: a scene drawn from a recipe, or an image someone added, with a description. */
export const PictureSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('scene'),
    recipe: SceneRecipeSchema,
    description: PictureDescriptionSchema,
  }),
  z.strictObject({
    kind: z.literal('image'),
    imageId: ImageIdSchema,
    description: PictureDescriptionSchema,
  }),
]);

/** How the person feels at a step: a score from -2 to +2, a word, their words, and its basis. */
export const FeelingSchema = z.strictObject({
  score: z.literal([-2, -1, 0, 1, 2]),
  word: OneLineSchema.max(MAX_FEELING_WORD_LENGTH),
  quote: NonBlankSchema.max(MAX_FEELING_QUOTE_LENGTH).optional(),
  basis: EvidenceStrengthSchema,
});

export const StepStatusSchema = z.enum([
  'proposed',
  'planned',
  'built',
  'live',
  'atRisk',
  'retired',
]);

/** When a planned step is planned for: "Q1 2027". */
export const PlannedForSchema = OneLineSchema.max(MAX_PLANNED_FOR_LENGTH);

export const TouchpointKindSchema = z.enum(['channel', 'system', 'document', 'place', 'device']);

/** B92: a touchpoint in the journey's own registry. Names are unique ignoring case (invariants). */
export const TouchpointSchema = z.strictObject({
  id: IdSchema,
  name: OneLineSchema.max(MAX_TOUCHPOINT_NAME_LENGTH),
  kind: TouchpointKindSchema,
  description: NonBlankSchema.max(MAX_TOUCHPOINT_DESCRIPTION_LENGTH).optional(),
  ownerRole: OneLineSchema.max(MAX_TOUCHPOINT_OWNER_LENGTH).optional(),
});

/** A cast member's look: the kit's appearance fields, a JSON object of at most 2,000 characters. */
export const CastLookSchema = z
  .record(z.string(), z.unknown())
  .superRefine(plainJsonAtMost(MAX_LOOK_JSON_LENGTH, 'A look'));

/** A person who appears in the journey's pictures. */
export const CastMemberSchema = z.strictObject({
  id: IdSchema,
  name: OneLineSchema.max(MAX_CAST_NAME_LENGTH),
  role: OneLineSchema.max(MAX_CAST_ROLE_LENGTH),
  look: CastLookSchema,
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
  // M8. A step's touchpoint ids act as a set and are absent when there are none; both are
  // invariants (TOUCHPOINT_REPEATED, TOUCHPOINT_IDS_EMPTY), so a command that repeats one is
  // INVALID_VALUE rather than a schema error. `plannedFor` only with status 'planned' and a stored
  // 'live' are invariants too.
  picture: PictureSchema.optional(),
  feeling: FeelingSchema.optional(),
  status: StepStatusSchema.optional(),
  plannedFor: PlannedForSchema.optional(),
  touchpointIds: z.array(IdSchema).optional(),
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
  touchpoints: z.record(IdSchema, TouchpointSchema).optional(), // M8: present only when non-empty
  cast: z.record(IdSchema, CastMemberSchema).optional(), // M8: present only when non-empty
});

/** Live records beside a journey, never inside a version (D22). */
export const JourneyRecordsSchema = z.strictObject({
  evidence: z.record(IdSchema, EvidenceSchema),
  metrics: z.record(IdSchema, MetricSchema),
});
