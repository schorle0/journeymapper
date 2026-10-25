import { z } from 'zod';

import { apply } from '../apply/index.js';
import { capitalize, commandScope, commandTypeOf, kindWord, plural } from '../errors.js';
import { ULID_REGEX } from '../ids.js';
import {
  AddCastMemberCommandSchema,
  AddDetailPageCommandSchema,
  AddElementCommandSchema,
  AddHardLimitCommandSchema,
  AddLaneCommandSchema,
  AddOutcomeCommandSchema,
  AddSourceCommandSchema,
  AddStageCommandSchema,
  AddTouchpointCommandSchema,
  AttachChildJourneyCommandSchema,
  AttachMetricCommandSchema,
  BindAgentCommandSchema,
  BLUEPRINT_COMMAND_TYPES,
  ClearPurposeCommandSchema,
  DetachChildJourneyCommandSchema,
  DetachMetricCommandSchema,
  LinkElementsCommandSchema,
  MoveElementCommandSchema,
  MoveLaneCommandSchema,
  MoveStageCommandSchema,
  NO_EMPTY_SOURCES,
  NO_EMPTY_TOUCHPOINTS,
  RemoveCastMemberCommandSchema,
  RemoveDetailPageCommandSchema,
  RemoveElementCommandSchema,
  RemoveHardLimitCommandSchema,
  RemoveLaneCommandSchema,
  RemoveOutcomeCommandSchema,
  RemoveSourceCommandSchema,
  RemoveStageCommandSchema,
  RemoveTouchpointCommandSchema,
  RenameStageCommandSchema,
  SetIntendedOutcomeCommandSchema,
  SetPurposeCommandSchema,
  UnbindAgentCommandSchema,
  UnlinkElementsCommandSchema,
  UpdateCastMemberCommandSchema,
  UpdateDetailPageCommandSchema,
  UpdateElementCommandSchema,
  UpdateSourceCommandSchema,
  UpdateTouchpointCommandSchema,
  VerifyElementCommandSchema,
} from '../schemas/commands.js';
import {
  CastLookSchema,
  CastMemberSchema,
  DetailPageSchema,
  ElementSchema,
  ElementTypeSchema,
  FeelingSchema,
  FreshnessSchema,
  HardLimitSchema,
  ImageIdSchema,
  LaneSchema,
  LinkSchema,
  MAX_PICTURE_DESCRIPTION_LENGTH,
  MAX_RECIPE_JSON_LENGTH,
  NonBlankSchema,
  NonNegativeIntSchema,
  OutcomeSchema,
  plainJsonAtMost,
  PlannedForSchema,
  SourceSchema,
  StageSchema,
  StepStatusSchema,
  TouchpointSchema,
} from '../schemas/entities.js';
import { ErrorCodeSchema } from '../schemas/workflow.js';
import { canonical, cellElementIds } from '../snapshot.js';
import type {
  Actor,
  Command,
  ErrorCode,
  Freshness,
  Id,
  JourneySnapshot,
  Picture,
} from '../types.js';

// Draft commands and `resolveDraft` (docs/MCP-CONTRACT.md sections 3.1 to 3.3).
//
// A draft command is what Claude writes in `suggest_changes`: a blueprint command with the
// relaxations R1 to R5. It may use placeholders such as "$assess" instead of ids and leave out
// created ids, positions, freshness and a few defaults. `resolveDraft` checks a list of drafts in
// four passes, each returning every issue it finds and stopping the run if it found any, and
// turns a clean list into real blueprint commands with fresh ids. Pure: no clock, no randomness;
// ids come only from the caller's `newId`.

// --- Placeholders ------------------------------------------------------------------------------

/** A placeholder: "$", a letter, then up to 63 letters, digits, "_" or "-". For example "$assess". */
export const PLACEHOLDER_PATTERN = /^\$[A-Za-z][A-Za-z0-9_-]{0,63}$/;

/** The pattern without its anchors, to combine with another. */
function unanchored(pattern: RegExp): string {
  return pattern.source.replace(/^\^/, '').replace(/\$$/, '');
}

const ID_OR_PLACEHOLDER_PATTERN = new RegExp(
  `^(?:${unanchored(ULID_REGEX)}|${unanchored(PLACEHOLDER_PATTERN)})$`,
);

export const PlaceholderSchema = z
  .string()
  .regex(
    PLACEHOLDER_PATTERN,
    'must be a placeholder: "$", a letter, then up to 63 letters, digits, "_" or "-", for example "$assess"',
  );

/** An id-valued field of a draft (R1): a ULID, or a placeholder. One pattern, so one plain message. */
export const IdOrPlaceholderSchema = z
  .string()
  .regex(
    ID_OR_PLACEHOLDER_PATTERN,
    'must be a 26-character ULID or a placeholder such as "$assess"',
  );

/** Whether a string is a placeholder rather than an id. */
function isPlaceholder(value: string): boolean {
  return PLACEHOLDER_PATTERN.test(value);
}

// --- Field schemas with the descriptions Claude reads ------------------------------------------

/** What a placeholder stands for: the kind of entity whose created id defines it. */
type PlaceholderKind =
  | 'stage'
  | 'lane'
  | 'element'
  | 'link'
  | 'outcome'
  | 'detailPage'
  | 'hardLimit'
  | 'purpose'
  | 'source' // D38
  | 'touchpoint' // M8
  | 'castMember';

/** The plain word for a placeholder's kind. A source isn't an entity kind of its own (D38). */
function placeholderWord(kind: PlaceholderKind): string {
  return kind === 'source' ? 'source' : kindWord(kind);
}

/** A created id (R2): a placeholder that defines it, a ULID, or left out. */
function createdIdSchema(kind: PlaceholderKind, example: string) {
  return IdOrPlaceholderSchema.optional().describe(
    `The new ${placeholderWord(kind)}'s id. Give a placeholder such as "${example}" so later commands in ` +
      `this call can refer to it, or leave it out when nothing refers to it. Each placeholder ` +
      `is defined once.`,
  );
}

/** A reference to an entity of one of `words`: an existing id, or an earlier command's placeholder. */
function referenceSchema(words: string) {
  return IdOrPlaceholderSchema.describe(
    `The id of an existing ${words}, or the placeholder an earlier command in this call ` +
      `defined for one.`,
  );
}

const StageRefSchema = referenceSchema('stage');
const LaneRefSchema = referenceSchema('lane');
const ElementRefSchema = referenceSchema('element');
const LinkRefSchema = referenceSchema('link');
const OutcomeRefSchema = referenceSchema('outcome');
const PageRefSchema = referenceSchema('detail page');
const HardLimitRefSchema = referenceSchema('hard limit');
const SourceRefSchema = referenceSchema('source');
const TouchpointRefSchema = referenceSchema('touchpoint');
const CastRefSchema = referenceSchema('cast member');

const MetricRefSchema = IdOrPlaceholderSchema.describe(
  "The id of an existing metric. Placeholders don't work here: no command creates metrics.",
);
const JourneyRefSchema = IdOrPlaceholderSchema.describe(
  "The id of another existing journey. Placeholders don't work here: no command creates journeys.",
);

/** An id list that acts as a set (R1): ids or placeholders, no repeats. */
function idOrPlaceholderSetSchema() {
  return z
    .array(IdOrPlaceholderSchema)
    .refine((ids) => new Set(ids).size === ids.length, 'must not contain duplicate ids');
}

const FRESHNESS_TEXT =
  'Who verified this and when. Usually left out: it then becomes now, verified by you.';

const OptionalFreshnessSchema = FreshnessSchema.optional().describe(FRESHNESS_TEXT);

function positionSchema(place: string) {
  return NonNegativeIntSchema.optional().describe(
    `The 0-based position ${place}. Leave it out to put it at the end.`,
  );
}

/**
 * A source as a draft carries it (D38), in `addSource` or on a new element: its id may be a
 * placeholder or left out (R2), and its freshness left out (R4), as for any created entity.
 */
const DraftSourceSchema = SourceSchema.extend({
  id: createdIdSchema('source', '$discharge-policy'),
  label: SourceSchema.shape.label.describe(
    'What the source is, on one line, for example "Discharge policy".',
  ),
  url: SourceSchema.shape.url.describe(
    'Where to find it: a web address, a SharePoint path or a file path. Leave it out if unknown.',
  ),
  system: SourceSchema.shape.system.describe(
    'The system it lives in, on one line, for example "SharePoint". Leave it out if unknown.',
  ),
  freshness: OptionalFreshnessSchema,
});

/**
 * A scene recipe as a draft carries it (M8): checked for its shape only, as the model checks it
 * (B93), and each person's `who` may be the placeholder of a cast member an earlier command adds.
 * The picture kit's vocabulary comes from `get_picture_kit`.
 */
const DraftSceneRecipeSchema = z
  .looseObject({
    v: z.literal(1).describe('The recipe version: always 1.'),
    setting: z
      .looseObject({ kind: z.string() })
      .describe("Where the scene happens: a `kind` from the kit's settings, and its options."),
    people: z
      .array(
        z.looseObject({
          who: CastRefSchema.describe(
            'The id of a cast member, or the placeholder an earlier addCastMember in this call defined.',
          ),
        }),
      )
      .describe(
        'The people in the scene, each a member of the cast, with where they are and what they do.',
      ),
    props: z.array(z.unknown()).describe("The props in the scene, from the kit's props."),
  })
  .superRefine(plainJsonAtMost(MAX_RECIPE_JSON_LENGTH, 'A recipe'));

const PictureDescriptionDraftSchema = NonBlankSchema.max(MAX_PICTURE_DESCRIPTION_LENGTH).describe(
  'What the picture shows, in a sentence, for screen readers and agents. At most 300 characters.',
);

/** A step's picture as a draft carries it (M8): a scene from a recipe, or an image already held. */
const DraftPictureSchema = z
  .discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('scene'),
      recipe: DraftSceneRecipeSchema,
      description: PictureDescriptionDraftSchema,
    }),
    z.strictObject({
      kind: z.literal('image'),
      imageId: ImageIdSchema,
      description: PictureDescriptionDraftSchema,
    }),
  ])
  .describe(
    'A picture of the step: a scene the app draws from a recipe (kind "scene"), or an image ' +
      'someone added (kind "image", by its id).',
  );

/** A step's touchpoints as a draft carries them (M8): ids or placeholders, at least one. */
const DraftTouchpointIdsSchema = z
  .array(TouchpointRefSchema)
  .min(1, NO_EMPTY_TOUCHPOINTS)
  .describe(
    'The touchpoints the step uses, in the order shown: existing ids, or placeholders an ' +
      'earlier addTouchpoint defined. Each once.',
  );

const FeelingDraftSchema = FeelingSchema.describe(
  'How the person feels at this step: a score from -2 (very bad) to +2 (very good), a word on ' +
    'one line, their own words if you have them, and what it rests on (an evidence strength).',
);

const StatusDraftSchema = StepStatusSchema.describe(
  'Where the step stands: proposed, planned, built, live, atRisk or retired. A step without one is live.',
);

const PlannedForDraftSchema = PlannedForSchema.describe(
  'When a planned step is planned for, on one line, for example "Q1 2027". Only with status planned.',
);

// --- Draft command schemas (R1 to R5) ----------------------------------------------------------

export const AddStageDraftSchema = AddStageCommandSchema.extend({
  stage: StageSchema.extend({
    id: createdIdSchema('stage', '$assess'),
    intendedOutcome: StageSchema.shape.intendedOutcome
      .optional()
      .describe('What the stage should achieve for the person. Leave it out for none yet.'),
    order: positionSchema('among the stages'),
  }),
}).describe('Add a stage: a column of the journey, in the order the person goes through them.');

export const RenameStageDraftSchema = RenameStageCommandSchema.extend({
  stageId: StageRefSchema,
}).describe('Rename a stage.');

export const MoveStageDraftSchema = MoveStageCommandSchema.extend({
  stageId: StageRefSchema,
}).describe('Move a stage to another 0-based position among the stages.');

export const RemoveStageDraftSchema = RemoveStageCommandSchema.extend({
  stageId: StageRefSchema,
}).describe(
  'Remove a stage. It must hold no elements or outcomes, unless cascade is true, which removes them too.',
);

export const AddLaneDraftSchema = AddLaneCommandSchema.extend({
  lane: LaneSchema.extend({
    id: createdIdSchema('lane', '$ward-staff'),
    order: positionSchema('among the lanes'),
  }),
}).describe('Add a lane: a row of the journey, of one of the six lane kinds.');

export const MoveLaneDraftSchema = MoveLaneCommandSchema.extend({
  laneId: LaneRefSchema,
}).describe('Move a lane to another 0-based position among the lanes.');

export const RemoveLaneDraftSchema = RemoveLaneCommandSchema.extend({
  laneId: LaneRefSchema,
}).describe(
  'Remove a lane. It must hold no elements, unless cascade is true, which removes them too.',
);

export const AddElementDraftSchema = AddElementCommandSchema.extend({
  element: ElementSchema.omit({ detailIds: true }).extend({
    id: createdIdSchema('element', '$call-family'),
    stageId: StageRefSchema,
    laneId: LaneRefSchema,
    slot: positionSchema('in its cell, where its stage meets its lane'),
    freshness: OptionalFreshnessSchema,
    childJourneyId: JourneyRefSchema.optional(),
    sources: z
      .array(DraftSourceSchema)
      .min(1, NO_EMPTY_SOURCES)
      .optional()
      .describe('Where what the step relies on is written down. Leave it out for none.'),
    picture: DraftPictureSchema.optional(),
    feeling: FeelingDraftSchema.optional(),
    status: StatusDraftSchema.optional(),
    plannedFor: PlannedForDraftSchema.optional(),
    touchpointIds: DraftTouchpointIdsSchema.optional(),
  }),
}).describe(
  'Add an element in the cell where a stage meets a lane. An agentTask must sit in an agent lane ' +
    'and have an agent binding.',
);

/** A patch must change something: at least one of its keys holds a value, as the commands say. */
function setsAField(patch: Record<string, unknown>): boolean {
  return Object.values(patch).some((value) => value !== undefined);
}

export const UpdateElementDraftSchema = UpdateElementCommandSchema.extend({
  elementId: ElementRefSchema,
  patch: z
    .strictObject({
      type: ElementTypeSchema.optional(),
      title: NonBlankSchema.optional(),
      description: z.string().nullable().optional(),
      ownerRole: z.string().nullable().optional(),
      picture: DraftPictureSchema.nullable().optional(),
      feeling: FeelingDraftSchema.nullable().optional(),
      status: StatusDraftSchema.nullable().optional(),
      plannedFor: PlannedForDraftSchema.nullable().optional(),
      touchpointIds: DraftTouchpointIdsSchema.nullable().optional(),
    })
    .refine(setsAField, 'a patch must set at least one field'),
}).describe(
  "Change an element's type, title, description, owner role, picture, feeling, status, " +
    'plannedFor or touchpoints. null removes any of them but the type and title; a status of ' +
    'null means live, and a status other than planned also removes plannedFor.',
);

export const MoveElementDraftSchema = MoveElementCommandSchema.extend({
  elementId: ElementRefSchema,
  stageId: StageRefSchema,
  laneId: LaneRefSchema,
  slot: positionSchema('in the target cell'),
}).describe('Move an element to another cell, or to another slot in its own cell.');

export const RemoveElementDraftSchema = RemoveElementCommandSchema.extend({
  elementId: ElementRefSchema,
}).describe('Remove an element, with its links and detail pages.');

export const LinkElementsDraftSchema = LinkElementsCommandSchema.extend({
  link: LinkSchema.extend({
    id: createdIdSchema('link', '$check-to-assess'),
    from: ElementRefSchema,
    to: ElementRefSchema,
  }),
}).describe('Link one element to another: flow, handoff or escalation.');

export const UnlinkElementsDraftSchema = UnlinkElementsCommandSchema.extend({
  linkId: LinkRefSchema,
}).describe('Remove a link.');

export const SetIntendedOutcomeDraftSchema = SetIntendedOutcomeCommandSchema.extend({
  stageId: StageRefSchema,
}).describe("Set a stage's intended outcome. An empty string clears it.");

export const AddOutcomeDraftSchema = AddOutcomeCommandSchema.extend({
  outcome: OutcomeSchema.extend({
    id: createdIdSchema('outcome', '$family-knows-plan'),
    stageId: StageRefSchema,
    metricIds: idOrPlaceholderSetSchema()
      .optional()
      .describe(
        "Ids of existing metrics that measure it. Placeholders don't work here. Leave it out for none.",
      ),
  }),
}).describe('Add an outcome to a stage, for the person, the business or operations.');

export const RemoveOutcomeDraftSchema = RemoveOutcomeCommandSchema.extend({
  outcomeId: OutcomeRefSchema,
}).describe('Remove an outcome.');

export const AttachMetricDraftSchema = AttachMetricCommandSchema.extend({
  outcomeId: OutcomeRefSchema,
  metricId: MetricRefSchema,
}).describe('Measure an outcome with an existing metric.');

export const DetachMetricDraftSchema = DetachMetricCommandSchema.extend({
  outcomeId: OutcomeRefSchema,
  metricId: MetricRefSchema,
}).describe('Stop measuring an outcome with a metric.');

export const VerifyElementDraftSchema = VerifyElementCommandSchema.extend({
  elementId: ElementRefSchema,
  freshness: OptionalFreshnessSchema,
}).describe('Mark an element as verified.');

export const BindAgentDraftSchema = BindAgentCommandSchema.extend({
  elementId: ElementRefSchema,
}).describe('Set or replace the agent binding of an element.');

export const UnbindAgentDraftSchema = UnbindAgentCommandSchema.extend({
  elementId: ElementRefSchema,
}).describe("Remove an element's agent binding. An agentTask can't lose its binding.");

export const SetPurposeDraftSchema = SetPurposeCommandSchema.extend({
  purpose: SetPurposeCommandSchema.shape.purpose.extend({
    id: IdOrPlaceholderSchema.optional().describe(
      "The purpose's id. Usually left out: it then means the journey's existing purpose, or a new " +
        'one when it has none.',
    ),
  }),
}).describe("Set the journey's purpose: its identity, intent and operations.");

export const ClearPurposeDraftSchema = ClearPurposeCommandSchema.describe(
  "Remove the journey's purpose and all its hard limits.",
);

export const AddHardLimitDraftSchema = AddHardLimitCommandSchema.extend({
  hardLimit: HardLimitSchema.extend({
    id: createdIdSchema('hardLimit', '$named-carer'),
    appliesTo: idOrPlaceholderSetSchema().describe(
      'The elements and stages it applies to: existing ids, or placeholders earlier commands defined.',
    ),
  }),
}).describe(
  "Add a hard limit to the journey's purpose. The journey needs a purpose first (setPurpose).",
);

export const RemoveHardLimitDraftSchema = RemoveHardLimitCommandSchema.extend({
  hardLimitId: HardLimitRefSchema,
}).describe('Remove a hard limit.');

export const AddDetailPageDraftSchema = AddDetailPageCommandSchema.extend({
  page: DetailPageSchema.extend({
    id: createdIdSchema('detailPage', '$how-to-assess'),
    elementId: ElementRefSchema,
    audienceRoles: DetailPageSchema.shape.audienceRoles
      .optional()
      .describe('The roles it is for. Leave it out for none.'),
    refs: DetailPageSchema.shape.refs
      .optional()
      .describe('Systems, APIs and documents it points to. Leave it out for none.'),
    freshness: OptionalFreshnessSchema,
  }),
}).describe('Add a detail page to an element: technical, manual or note.');

export const UpdateDetailPageDraftSchema = UpdateDetailPageCommandSchema.extend({
  pageId: PageRefSchema,
}).describe('Change a detail page.');

export const RemoveDetailPageDraftSchema = RemoveDetailPageCommandSchema.extend({
  pageId: PageRefSchema,
}).describe('Remove a detail page.');

export const AddSourceDraftSchema = AddSourceCommandSchema.extend({
  elementId: ElementRefSchema,
  source: DraftSourceSchema,
  index: positionSchema("among the element's sources"),
}).describe(
  'Add a source to an element: a document, page or record that the step relies on, such as a ' +
    'policy or a procedure.',
);

export const UpdateSourceDraftSchema = UpdateSourceCommandSchema.extend({
  sourceId: SourceRefSchema,
}).describe(
  "Change a source's label, link or system; null removes the link or the system. To mark it as " +
    'checked, give a new freshness: now, verified by you.',
);

export const RemoveSourceDraftSchema = RemoveSourceCommandSchema.extend({
  sourceId: SourceRefSchema,
}).describe('Remove a source from its element.');

export const AddTouchpointDraftSchema = AddTouchpointCommandSchema.extend({
  touchpoint: TouchpointSchema.extend({
    id: createdIdSchema('touchpoint', '$gp-line'),
    name: TouchpointSchema.shape.name.describe(
      'Its name on one line, for example "GP phone line". Unique in the journey, ignoring case.',
    ),
  }),
}).describe(
  "Add a touchpoint to the journey's registry: a channel, system, document, place or device " +
    "that the person or staff use. Place it on steps with updateElement's touchpointIds.",
);

export const UpdateTouchpointDraftSchema = UpdateTouchpointCommandSchema.extend({
  touchpointId: TouchpointRefSchema,
}).describe(
  "Change a touchpoint's name, kind, description or owner role. null removes the description or the owner role.",
);

export const RemoveTouchpointDraftSchema = RemoveTouchpointCommandSchema.extend({
  touchpointId: TouchpointRefSchema,
}).describe('Remove a touchpoint from the registry. Take it off every step that places it first.');

export const AddCastMemberDraftSchema = AddCastMemberCommandSchema.extend({
  member: CastMemberSchema.extend({
    id: createdIdSchema('castMember', '$grace'),
    name: CastMemberSchema.shape.name.describe('Their name on one line, for example "Grace".'),
    role: CastMemberSchema.shape.role.describe(
      'Who they are in the journey, on one line, for example "Older person".',
    ),
    look: CastLookSchema.optional().describe(
      "How they look: the kit's appearance fields (get_picture_kit). Leave it out for none yet.",
    ),
  }),
}).describe(
  "Add someone to the journey's cast: a person who appears in its pictures. A recipe's people " +
    'name them by id, or by this placeholder later in the same call.',
);

export const UpdateCastMemberDraftSchema = UpdateCastMemberCommandSchema.extend({
  memberId: CastRefSchema,
}).describe("Change a cast member's name, role or look.");

export const RemoveCastMemberDraftSchema = RemoveCastMemberCommandSchema.extend({
  memberId: CastRefSchema,
}).describe('Remove someone from the cast. Take them out of every picture that shows them first.');

export const AttachChildJourneyDraftSchema = AttachChildJourneyCommandSchema.extend({
  elementId: ElementRefSchema,
  childJourneyId: JourneyRefSchema,
}).describe('Make another existing journey the child journey of an element.');

export const DetachChildJourneyDraftSchema = DetachChildJourneyCommandSchema.extend({
  elementId: ElementRefSchema,
}).describe("Remove an element's child journey.");

/**
 * A draft command (contract 3.2): one of the 39 blueprint commands (the source commands of D38
 * and the touchpoint and cast commands of M8 included) with the relaxations R1 to R5.
 */
export const DraftCommandSchema = z
  .discriminatedUnion('type', [
    AddStageDraftSchema,
    RenameStageDraftSchema,
    MoveStageDraftSchema,
    RemoveStageDraftSchema,
    AddLaneDraftSchema,
    MoveLaneDraftSchema,
    RemoveLaneDraftSchema,
    AddElementDraftSchema,
    UpdateElementDraftSchema,
    MoveElementDraftSchema,
    RemoveElementDraftSchema,
    LinkElementsDraftSchema,
    UnlinkElementsDraftSchema,
    SetIntendedOutcomeDraftSchema,
    AddOutcomeDraftSchema,
    RemoveOutcomeDraftSchema,
    AttachMetricDraftSchema,
    DetachMetricDraftSchema,
    VerifyElementDraftSchema,
    BindAgentDraftSchema,
    UnbindAgentDraftSchema,
    SetPurposeDraftSchema,
    ClearPurposeDraftSchema,
    AddHardLimitDraftSchema,
    RemoveHardLimitDraftSchema,
    AddDetailPageDraftSchema,
    UpdateDetailPageDraftSchema,
    RemoveDetailPageDraftSchema,
    AddSourceDraftSchema,
    UpdateSourceDraftSchema,
    RemoveSourceDraftSchema,
    AttachChildJourneyDraftSchema,
    DetachChildJourneyDraftSchema,
    AddTouchpointDraftSchema,
    UpdateTouchpointDraftSchema,
    RemoveTouchpointDraftSchema,
    AddCastMemberDraftSchema,
    UpdateCastMemberDraftSchema,
    RemoveCastMemberDraftSchema,
  ])
  .describe(
    "One draft command: a change to the journey's blueprint. Refer to things by the id of an " +
      'existing entity, or by a placeholder such as "$assess". A placeholder is defined where it ' +
      'stands as the id of the entity a command creates (stage.id, lane.id, element.id, link.id, ' +
      'outcome.id, page.id, hardLimit.id, source.id, touchpoint.id, member.id), and later ' +
      'commands use it to refer to that entity. ' +
      'Created ids, positions, freshness and empty lists may be left out.',
  );

export type DraftCommand = z.infer<typeof DraftCommandSchema>;

// --- Issues (contract 3.1) ---------------------------------------------------------------------

/** The issue codes of a suggestion, besides the model's own error codes. */
export const SUGGESTION_ISSUE_CODES = [
  'EMPTY',
  'TOO_MANY',
  'INVALID_DRAFT',
  'NOT_ALLOWED',
  'UNKNOWN_PLACEHOLDER',
  'DUPLICATE_PLACEHOLDER',
  'WRONG_PLACEHOLDER_KIND',
] as const;

export type SuggestionIssueCode = (typeof SUGGESTION_ISSUE_CODES)[number] | ErrorCode;

/** A problem with a suggestion Claude sent. Never stored. */
export interface SuggestionIssue {
  /** The command's 0-based position; null for the suggestion as a whole. */
  index: number | null;
  /** Where in the command, for example 'element.stageId'; '' for the whole command. */
  path: string;
  code: SuggestionIssueCode;
  /** Plain words, starting `Command N (type "label")` when the issue has an index. */
  message: string;
}

export const SuggestionIssueSchema = z.strictObject({
  index: NonNegativeIntSchema.nullable(),
  path: z.string(),
  code: z.union([z.enum(SUGGESTION_ISSUE_CODES), ErrorCodeSchema]),
  message: z.string(),
});

// --- Resolving (contract 3.3) ------------------------------------------------------------------

export interface ResolveContext {
  /** Fresh ULIDs, drawn in the order they're needed. */
  newId: () => Id;
  /** ISO datetime, for freshness (R4). */
  now: string;
  /** The assistant writing the suggestion, for freshness (R4). */
  actor: Actor;
  /**
   * What the draft is filed as, so the messages name it right: `The branch has no commands.` for
   * a branch Claude records, `The proposal has no commands.` for a proposal it files. Defaults to
   * `'suggestion'`, which is how every message read before there were branches and proposals.
   */
  subject?: 'suggestion' | 'branch' | 'proposal';
}

export type ResolveResult =
  | { ok: true; commands: Command[]; ids: Record<string, Id>; after: JourneySnapshot }
  | { ok: false; issues: SuggestionIssue[] };

/** The most commands one suggestion may hold. */
export const MAX_SUGGESTION_COMMANDS = 500;

type Path = readonly (string | number)[];

/** What a reference field takes: entities of these kinds, or (metrics, journeys) existing ids only. */
type Expects = readonly PlaceholderKind[] | 'metric' | 'journey';

const STAGE: Expects = ['stage'];
const LANE: Expects = ['lane'];
const ELEMENT: Expects = ['element'];
const LINK: Expects = ['link'];
const OUTCOME: Expects = ['outcome'];
const DETAIL_PAGE: Expects = ['detailPage'];
const HARD_LIMIT: Expects = ['hardLimit'];
const SOURCE: Expects = ['source'];
const TOUCHPOINT: Expects = ['touchpoint'];
const CAST: Expects = ['castMember'];
const ELEMENT_OR_STAGE: Expects = ['element', 'stage'];

/**
 * Decides every id in a draft as `buildCommand` reaches it: the created id (a placeholder, a
 * ULID or left out) and each reference.
 */
interface IdHandler {
  created(kind: PlaceholderKind, path: Path, value: string | undefined): Id;
  ref(expects: Expects, path: Path, value: string): Id;
}

type DraftPicture = z.infer<typeof DraftPictureSchema>;

/**
 * A draft's picture with its ids decided (M8): each person's `who`, and the recipe's `subject`
 * when it is a placeholder, through `ids` as cast references. Every other recipe key is the
 * kit's and stays as given.
 */
function buildPicture(picture: DraftPicture, ids: IdHandler, path: Path): Picture {
  if (picture.kind === 'image') {
    return picture;
  }
  const { recipe } = picture;
  const { subject } = recipe;
  return {
    ...picture,
    recipe: {
      ...recipe,
      people: recipe.people.map((person, index) => ({
        ...person,
        who: ids.ref(CAST, [...path, 'recipe', 'people', index, 'who'], person.who),
      })),
      ...(typeof subject === 'string' && isPlaceholder(subject)
        ? { subject: ids.ref(CAST, [...path, 'recipe', 'subject'], subject) }
        : {}),
    },
  };
}

/** A draft's touchpoint ids with each decided through `ids` (M8). */
function buildTouchpointIds(touchpointIds: readonly string[], ids: IdHandler, path: Path): Id[] {
  return touchpointIds.map((id, index) => ids.ref(TOUCHPOINT, [...path, index], id));
}

/**
 * Turns a draft into a blueprint command: ids through `ids`, and the left-out positions,
 * freshness and defaults (R3 to R5) filled from `snapshot` as it is when the command is reached.
 * Pass 3 runs it with a handler that only records the placeholders, and discards the result.
 */
function buildCommand(
  draft: DraftCommand,
  ids: IdHandler,
  snapshot: JourneySnapshot,
  freshness: () => Freshness,
): Command {
  switch (draft.type) {
    case 'addStage': {
      const { stage } = draft;
      return {
        type: 'addStage',
        stage: {
          id: ids.created('stage', ['stage', 'id'], stage.id),
          name: stage.name,
          intendedOutcome: stage.intendedOutcome ?? '',
          order: stage.order ?? snapshot.journey.stageIds.length,
        },
      };
    }
    case 'renameStage':
    case 'moveStage':
    case 'removeStage':
    case 'setIntendedOutcome':
      return { ...draft, stageId: ids.ref(STAGE, ['stageId'], draft.stageId) };
    case 'addLane': {
      const { lane } = draft;
      return {
        type: 'addLane',
        lane: {
          id: ids.created('lane', ['lane', 'id'], lane.id),
          kind: lane.kind,
          name: lane.name,
          order: lane.order ?? snapshot.journey.laneIds.length,
        },
      };
    }
    case 'moveLane':
    case 'removeLane':
      return { ...draft, laneId: ids.ref(LANE, ['laneId'], draft.laneId) };
    case 'addElement': {
      const { element } = draft;
      const id = ids.created('element', ['element', 'id'], element.id);
      const stageId = ids.ref(STAGE, ['element', 'stageId'], element.stageId);
      const laneId = ids.ref(LANE, ['element', 'laneId'], element.laneId);
      const { childJourneyId, sources: drafted, picture, touchpointIds, ...fields } = element;
      const sources = drafted?.map((source, index) => ({
        ...source,
        id: ids.created('source', ['element', 'sources', index, 'id'], source.id),
        freshness: source.freshness ?? freshness(),
      }));
      return {
        type: 'addElement',
        element: {
          ...fields,
          id,
          stageId,
          laneId,
          slot: element.slot ?? cellElementIds(snapshot.elements, stageId, laneId).length,
          freshness: element.freshness ?? freshness(),
          ...(childJourneyId === undefined
            ? {}
            : {
                childJourneyId: ids.ref('journey', ['element', 'childJourneyId'], childJourneyId),
              }),
          ...(sources === undefined ? {} : { sources }),
          ...(picture === undefined
            ? {}
            : { picture: buildPicture(picture, ids, ['element', 'picture']) }),
          ...(touchpointIds === undefined
            ? {}
            : {
                touchpointIds: buildTouchpointIds(touchpointIds, ids, ['element', 'touchpointIds']),
              }),
        },
      };
    }
    case 'updateElement': {
      const elementId = ids.ref(ELEMENT, ['elementId'], draft.elementId);
      const { picture, touchpointIds, ...fields } = draft.patch;
      return {
        type: 'updateElement',
        elementId,
        patch: {
          ...fields,
          ...(picture === undefined
            ? {}
            : {
                picture: picture === null ? null : buildPicture(picture, ids, ['patch', 'picture']),
              }),
          ...(touchpointIds === undefined
            ? {}
            : {
                touchpointIds:
                  touchpointIds === null
                    ? null
                    : buildTouchpointIds(touchpointIds, ids, ['patch', 'touchpointIds']),
              }),
        },
      };
    }
    case 'removeElement':
    case 'verifyElement':
    case 'bindAgent':
    case 'unbindAgent':
    case 'detachChildJourney': {
      const elementId = ids.ref(ELEMENT, ['elementId'], draft.elementId);
      if (draft.type === 'verifyElement') {
        return { ...draft, elementId, freshness: draft.freshness ?? freshness() };
      }
      return { ...draft, elementId };
    }
    case 'moveElement': {
      const elementId = ids.ref(ELEMENT, ['elementId'], draft.elementId);
      const stageId = ids.ref(STAGE, ['stageId'], draft.stageId);
      const laneId = ids.ref(LANE, ['laneId'], draft.laneId);
      const others = cellElementIds(snapshot.elements, stageId, laneId).filter(
        (other) => other !== elementId,
      );
      return { ...draft, elementId, stageId, laneId, slot: draft.slot ?? others.length };
    }
    case 'linkElements': {
      const { link } = draft;
      return {
        type: 'linkElements',
        link: {
          id: ids.created('link', ['link', 'id'], link.id),
          from: ids.ref(ELEMENT, ['link', 'from'], link.from),
          to: ids.ref(ELEMENT, ['link', 'to'], link.to),
          kind: link.kind,
        },
      };
    }
    case 'unlinkElements':
      return { ...draft, linkId: ids.ref(LINK, ['linkId'], draft.linkId) };
    case 'addOutcome': {
      const { outcome } = draft;
      return {
        type: 'addOutcome',
        outcome: {
          id: ids.created('outcome', ['outcome', 'id'], outcome.id),
          stageId: ids.ref(STAGE, ['outcome', 'stageId'], outcome.stageId),
          level: outcome.level,
          statement: outcome.statement,
          metricIds: (outcome.metricIds ?? []).map((metricId, index) =>
            ids.ref('metric', ['outcome', 'metricIds', index], metricId),
          ),
        },
      };
    }
    case 'removeOutcome':
      return { ...draft, outcomeId: ids.ref(OUTCOME, ['outcomeId'], draft.outcomeId) };
    case 'attachMetric':
    case 'detachMetric':
      return {
        ...draft,
        outcomeId: ids.ref(OUTCOME, ['outcomeId'], draft.outcomeId),
        metricId: ids.ref('metric', ['metricId'], draft.metricId),
      };
    case 'setPurpose': {
      const { purpose } = draft;
      return {
        type: 'setPurpose',
        purpose: {
          id: ids.created('purpose', ['purpose', 'id'], purpose.id),
          identity: purpose.identity,
          intent: purpose.intent,
          operations: purpose.operations,
        },
      };
    }
    case 'clearPurpose':
      return { type: 'clearPurpose' };
    case 'addHardLimit': {
      const { hardLimit } = draft;
      return {
        ...draft,
        hardLimit: {
          id: ids.created('hardLimit', ['hardLimit', 'id'], hardLimit.id),
          text: hardLimit.text,
          appliesTo: hardLimit.appliesTo.map((target, index) =>
            ids.ref(ELEMENT_OR_STAGE, ['hardLimit', 'appliesTo', index], target),
          ),
        },
      };
    }
    case 'removeHardLimit':
      return { ...draft, hardLimitId: ids.ref(HARD_LIMIT, ['hardLimitId'], draft.hardLimitId) };
    case 'addDetailPage': {
      const { page } = draft;
      return {
        ...draft,
        page: {
          ...page,
          id: ids.created('detailPage', ['page', 'id'], page.id),
          elementId: ids.ref(ELEMENT, ['page', 'elementId'], page.elementId),
          audienceRoles: page.audienceRoles ?? [],
          refs: page.refs ?? [],
          freshness: page.freshness ?? freshness(),
        },
      };
    }
    case 'updateDetailPage':
    case 'removeDetailPage':
      return { ...draft, pageId: ids.ref(DETAIL_PAGE, ['pageId'], draft.pageId) };
    case 'attachChildJourney':
      return {
        ...draft,
        elementId: ids.ref(ELEMENT, ['elementId'], draft.elementId),
        childJourneyId: ids.ref('journey', ['childJourneyId'], draft.childJourneyId),
      };
    case 'addSource': {
      const { source } = draft;
      return {
        ...draft,
        elementId: ids.ref(ELEMENT, ['elementId'], draft.elementId),
        source: {
          ...source,
          id: ids.created('source', ['source', 'id'], source.id),
          freshness: source.freshness ?? freshness(),
        },
      };
    }
    case 'updateSource':
    case 'removeSource':
      return { ...draft, sourceId: ids.ref(SOURCE, ['sourceId'], draft.sourceId) };
    case 'addTouchpoint': {
      const { touchpoint } = draft;
      return {
        type: 'addTouchpoint',
        touchpoint: {
          ...touchpoint,
          id: ids.created('touchpoint', ['touchpoint', 'id'], touchpoint.id),
        },
      };
    }
    case 'updateTouchpoint':
    case 'removeTouchpoint':
      return {
        ...draft,
        touchpointId: ids.ref(TOUCHPOINT, ['touchpointId'], draft.touchpointId),
      };
    case 'addCastMember': {
      const { member } = draft;
      return {
        type: 'addCastMember',
        member: {
          ...member,
          id: ids.created('castMember', ['member', 'id'], member.id),
          look: member.look ?? {},
        },
      };
    }
    case 'updateCastMember':
    case 'removeCastMember':
      return { ...draft, memberId: ids.ref(CAST, ['memberId'], draft.memberId) };
  }
}

// --- Messages ----------------------------------------------------------------------------------

const TYPE_LIST = BLUEPRINT_COMMAND_TYPES.join(', ');

/** What a record or workspace command would add, for its NOT_ALLOWED message. */
const NOT_ALLOWED_WORDS = new Map<string, string>([
  ['addEvidence', 'evidence'],
  ['removeEvidence', 'evidence'],
  ['addMetric', 'a metric'],
  ['removeMetric', 'a metric'],
  ['setMetricSeries', "a metric's values"],
  ['createService', 'a new service'],
  ['createJourney', 'a new journey'],
  ['releaseVersion', 'a new version'],
]);

/** Hints for NOT_ALLOWED, given for a suggestion only: a branch or a proposal has no `newJourney`. */
const NOT_ALLOWED_HINTS = new Map<string, string>([
  ['createJourney', ' To propose a whole new journey, send the suggestion with newJourney.'],
]);

/** What a draft is filed as, as the messages name it (`ResolveContext.subject`). */
type Subject = NonNullable<ResolveContext['subject']>;

/** The plural of each subject: `branches`, not `branchs`. */
const SUBJECT_PLURALS: Record<Subject, string> = {
  suggestion: 'suggestions',
  branch: 'branches',
  proposal: 'proposals',
};

/** Where each command's label comes from (contract 3.3), and how many characters it keeps. */
const LABELS = new Map<string, { path: Path; keep?: number }>([
  ['addStage', { path: ['stage', 'name'] }],
  ['renameStage', { path: ['name'] }],
  ['addLane', { path: ['lane', 'name'] }],
  ['addElement', { path: ['element', 'title'] }],
  ['addDetailPage', { path: ['page', 'title'] }],
  ['addOutcome', { path: ['outcome', 'statement'], keep: 40 }],
  ['addHardLimit', { path: ['hardLimit', 'text'], keep: 40 }],
  ['addSource', { path: ['source', 'label'] }],
  ['addTouchpoint', { path: ['touchpoint', 'name'] }],
  ['addCastMember', { path: ['member', 'name'] }],
]);

/** Where each kind of placeholder is defined, for the UNKNOWN_PLACEHOLDER hint. */
const DEFINED_IN: Record<PlaceholderKind, { type: string; field: string }> = {
  stage: { type: 'addStage', field: 'stage.id' },
  lane: { type: 'addLane', field: 'lane.id' },
  element: { type: 'addElement', field: 'element.id' },
  link: { type: 'linkElements', field: 'link.id' },
  outcome: { type: 'addOutcome', field: 'outcome.id' },
  detailPage: { type: 'addDetailPage', field: 'page.id' },
  hardLimit: { type: 'addHardLimit', field: 'hardLimit.id' },
  purpose: { type: 'setPurpose', field: 'purpose.id' },
  source: { type: 'addSource', field: 'source.id' },
  touchpoint: { type: 'addTouchpoint', field: 'touchpoint.id' },
  castMember: { type: 'addCastMember', field: 'member.id' },
};

/** The value at `path` inside a value that may be anything, or `undefined`. */
function valueAt(value: unknown, path: readonly PropertyKey[]): unknown {
  let current = value;
  for (const key of path) {
    if (typeof current !== 'object' || current === null) {
      return undefined;
    }
    current = (current as Record<PropertyKey, unknown>)[key];
  }
  return current;
}

/** The first `count` characters of `text`, never splitting a character in two. */
function firstCharacters(text: string, count: number): string {
  return Array.from(text).slice(0, count).join('');
}

/** The command's label: its title or name, where it has one that isn't blank. */
function labelOf(command: unknown, type: string): string | undefined {
  const source = LABELS.get(type);
  const text = source === undefined ? undefined : valueAt(command, source.path);
  if (typeof text !== 'string' || text.trim() === '') {
    return undefined;
  }
  return source?.keep === undefined ? text : firstCharacters(text, source.keep);
}

/** `Command 4 (addElement "Call the family")`: N from 1, the type, and the label if there is one. */
function commandPrefix(index: number, command: unknown): string {
  const type = commandTypeOf(command);
  if (type === undefined || commandScope(command) === undefined) {
    return `Command ${index + 1}`;
  }
  const label = labelOf(command, type);
  return `Command ${index + 1} (${type}${label === undefined ? '' : ` "${label}"`})`;
}

function pathText(path: readonly PropertyKey[]): string {
  return path.map((part) => String(part)).join('.');
}

/** The field a path names, without list positions: `hardLimit.appliesTo` for `hardLimit.appliesTo.1`. */
function fieldText(path: Path): string {
  return path.filter((part) => typeof part === 'string').join('.');
}

/** An issue about one command, with the message's prefix and path written as the contract says. */
function commandIssue(
  index: number,
  command: unknown,
  path: string,
  code: SuggestionIssueCode,
  text: string,
): SuggestionIssue {
  const where = path === '' ? '' : `, ${path}`;
  return { index, path, code, message: `${commandPrefix(index, command)}${where}: ${text}` };
}

function withArticle(word: string): string {
  return `${/^[aeiou]/.test(word) ? 'an' : 'a'} ${word}`;
}

/** `an element or a stage` for the kinds a field takes. */
function kindsWithArticles(kinds: readonly PlaceholderKind[]): string {
  return kinds.map((kind) => withArticle(placeholderWord(kind))).join(' or ');
}

/** `element or stage` for the kinds a field takes. */
function kindsWords(kinds: readonly PlaceholderKind[]): string {
  return kinds.map((kind) => placeholderWord(kind)).join(' or ');
}

function sentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/** Plain words for one Zod issue of a draft. */
function zodIssueText(issue: z.core.$ZodIssue, command: unknown): string {
  if (issue.code === 'unrecognized_keys') {
    const keys = issue.keys.map((key) => `"${key}"`).join(', ');
    return issue.keys.length === 1
      ? `${keys} isn't a field here. Check the spelling, or leave it out.`
      : `${keys} aren't fields here. Check the spelling, or leave them out.`;
  }
  if (issue.code === 'invalid_type' && valueAt(command, issue.path) === undefined) {
    return 'is required, but it is missing.';
  }
  return sentence(issue.message);
}

// --- Pass 1: the list --------------------------------------------------------------------------

function isList(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

const NOT_A_LIST: SuggestionIssue = {
  index: null,
  path: '',
  code: 'EMPTY',
  message: `The commands aren't a list. Send them as a list of 1 to ${MAX_SUGGESTION_COMMANDS} draft commands.`,
};

function listIssue(input: readonly unknown[], subject: Subject): SuggestionIssue | undefined {
  if (input.length === 0) {
    return {
      index: null,
      path: '',
      code: 'EMPTY',
      message: `The ${subject} has no commands. Send a list of 1 to ${MAX_SUGGESTION_COMMANDS} draft commands.`,
    };
  }
  if (input.length > MAX_SUGGESTION_COMMANDS) {
    return {
      index: null,
      path: '',
      code: 'TOO_MANY',
      message:
        `The ${subject} has ${plural(input.length, 'command')}, and one ${subject} can hold at most ` +
        `${MAX_SUGGESTION_COMMANDS}. Split the work into several ${SUBJECT_PLURALS[subject]}.`,
    };
  }
  return undefined;
}

// --- Pass 2: each command on its own -----------------------------------------------------------

function draftIssues(
  command: unknown,
  index: number,
  subject: Subject,
): SuggestionIssue[] | DraftCommand {
  if (typeof command !== 'object' || command === null || Array.isArray(command)) {
    return [
      commandIssue(
        index,
        command,
        '',
        'INVALID_DRAFT',
        `isn't a command. Send an object with a type, one of: ${TYPE_LIST}.`,
      ),
    ];
  }
  const scope = commandScope(command);
  if (scope === 'record' || scope === 'workspace') {
    const type = commandTypeOf(command) ?? '';
    const filed = withArticle(subject);
    const hint = subject === 'suggestion' ? (NOT_ALLOWED_HINTS.get(type) ?? '') : '';
    return [
      commandIssue(
        index,
        command,
        '',
        'NOT_ALLOWED',
        `${NOT_ALLOWED_WORDS.get(type) ?? type} can't go in ${filed}. ${capitalize(filed)} holds ` +
          `blueprint commands only: ${TYPE_LIST}.${hint}`,
      ),
    ];
  }
  if (scope === undefined) {
    const type = valueAt(command, ['type']);
    const what =
      type === undefined
        ? 'is missing.'
        : typeof type === 'string'
          ? `"${firstCharacters(type, 40)}" isn't a draft command type.`
          : 'must be a string.';
    return [
      commandIssue(index, command, 'type', 'INVALID_DRAFT', `${what} Use one of: ${TYPE_LIST}.`),
    ];
  }
  const parsed = DraftCommandSchema.safeParse(command);
  if (parsed.success) {
    return parsed.data;
  }
  return parsed.error.issues.map((issue) =>
    commandIssue(
      index,
      command,
      pathText(issue.path),
      'INVALID_DRAFT',
      zodIssueText(issue, command),
    ),
  );
}

// --- Pass 3: placeholders, in command order ----------------------------------------------------

interface Definition {
  index: number;
  kind: PlaceholderKind;
  path: Path;
  value: string;
}

interface Use {
  expects: Expects;
  path: Path;
  value: string;
}

/** The placeholder a draft defines, if any, and the placeholders it uses, in field order. */
function placeholdersOf(
  draft: DraftCommand,
  index: number,
  base: JourneySnapshot,
  freshness: () => Freshness,
): { definitions: Definition[]; uses: Use[] } {
  const definitions: Definition[] = [];
  const uses: Use[] = [];
  buildCommand(
    draft,
    {
      created(kind, path, value) {
        if (value !== undefined && isPlaceholder(value)) {
          definitions.push({ index, kind, path, value });
        }
        return value ?? '';
      },
      ref(expects, path, value) {
        if (isPlaceholder(value)) {
          uses.push({ expects, path, value });
        }
        return value;
      },
    },
    base,
    freshness,
  );
  return { definitions, uses };
}

/** The problem with one use of a placeholder, or `undefined` when it's fine. */
function useProblem(
  use: Use,
  index: number,
  earlier: ReadonlyMap<string, Definition>,
  first: ReadonlyMap<string, Definition>,
  subject: Subject,
): { code: SuggestionIssueCode; text: string } | undefined {
  const { expects, value } = use;
  const field = fieldText(use.path);
  if (expects === 'metric' || expects === 'journey') {
    const hint =
      expects === 'metric'
        ? "Use an existing metric's id from get_blueprint_context."
        : "Use an existing journey's id from list_journeys.";
    return {
      code: 'UNKNOWN_PLACEHOLDER',
      text:
        `"${value}" is a placeholder, but ${field} needs the id of an existing ${expects}, and no ` +
        `command in ${withArticle(subject)} creates ${expects}s. ${hint}`,
    };
  }
  const existing = `use the id of an existing ${kindsWords(expects)} from get_blueprint_context`;
  const definition = earlier.get(value);
  if (definition === undefined) {
    const later = first.get(value);
    if (later === undefined) {
      const where = expects
        .map((kind) => `in ${DEFINED_IN[kind].type} as ${DEFINED_IN[kind].field} "${value}"`)
        .join(' or ');
      return {
        code: 'UNKNOWN_PLACEHOLDER',
        text: `"${value}" isn't defined by an earlier command. Define it first, for example ${where}, or ${existing}.`,
      };
    }
    if (later.index === index) {
      return {
        code: 'UNKNOWN_PLACEHOLDER',
        text:
          `"${value}" is the id this command creates, so it can't also be used here. Define it in ` +
          `an earlier command, or ${existing}.`,
      };
    }
    const definer = `command ${later.index + 1}`;
    if (!expects.includes(later.kind)) {
      return {
        code: 'UNKNOWN_PLACEHOLDER',
        text:
          `"${value}" isn't defined by an earlier command, and ${definer} defines it as ` +
          `${withArticle(placeholderWord(later.kind))}, but ${field} needs ${kindsWithArticles(expects)}.`,
      };
    }
    return {
      code: 'UNKNOWN_PLACEHOLDER',
      text: `"${value}" isn't defined by an earlier command: ${definer} defines it. Put ${definer} before this one, or ${existing}.`,
    };
  }
  if (!expects.includes(definition.kind)) {
    return {
      code: 'WRONG_PLACEHOLDER_KIND',
      text: `"${value}" is ${withArticle(placeholderWord(definition.kind))}, but ${field} needs ${kindsWithArticles(expects)}.`,
    };
  }
  return undefined;
}

function placeholderIssues(
  drafts: readonly DraftCommand[],
  base: JourneySnapshot,
  freshness: () => Freshness,
  subject: Subject,
): SuggestionIssue[] {
  const found = drafts.map((draft, index) => placeholdersOf(draft, index, base, freshness));
  const first = new Map<string, Definition>();
  for (const { definitions } of found) {
    for (const definition of definitions) {
      if (!first.has(definition.value)) {
        first.set(definition.value, definition);
      }
    }
  }

  const issues: SuggestionIssue[] = [];
  const earlier = new Map<string, Definition>();
  found.forEach(({ definitions, uses }, index) => {
    const draft = drafts[index];
    for (const use of uses) {
      const problem = useProblem(use, index, earlier, first, subject);
      if (problem !== undefined) {
        issues.push(commandIssue(index, draft, pathText(use.path), problem.code, problem.text));
      }
    }
    for (const definition of definitions) {
      const previous = earlier.get(definition.value);
      if (previous === undefined) {
        earlier.set(definition.value, definition);
        continue;
      }
      const field = pathText(definition.path);
      issues.push(
        commandIssue(
          index,
          draft,
          field,
          'DUPLICATE_PLACEHOLDER',
          `"${definition.value}" is already defined by command ${previous.index + 1}, and a ` +
            `placeholder can be defined only once. Give this ${placeholderWord(definition.kind)} a ` +
            `placeholder of its own, or leave ${field} out.`,
        ),
      );
    }
  });
  return issues;
}

// --- Pass 4: applying, in order, on the base ---------------------------------------------------

/** Writes every id the suggestion minted for a placeholder back as that placeholder. */
function writeBack(message: string, ids: ReadonlyMap<string, Id>): string {
  let text = message;
  for (const [placeholder, id] of ids) {
    text = text.replaceAll(id, () => placeholder);
  }
  return text;
}

function applyDrafts(
  base: JourneySnapshot,
  drafts: readonly DraftCommand[],
  ctx: ResolveContext,
  freshness: () => Freshness,
): ResolveResult {
  let snapshot = base;
  const ids = new Map<string, Id>(); // placeholder → minted id
  const creators = new Map<Id, number>(); // id → the latest command meant to create it
  const failed = new Set<number>();
  const commands: Command[] = [];
  const issues: SuggestionIssue[] = [];

  for (const [index, draft] of drafts.entries()) {
    const current = snapshot;
    const handler: IdHandler = {
      created(kind, _path, value) {
        if (value !== undefined && !isPlaceholder(value)) {
          creators.set(value, index);
          return value;
        }
        if (value === undefined && kind === 'purpose' && current.purpose !== undefined) {
          return current.purpose.id; // R2: the existing purpose
        }
        const id = ctx.newId();
        if (value !== undefined) {
          ids.set(value, id);
        }
        creators.set(id, index);
        return id;
      },
      ref(_expects, _path, value) {
        return isPlaceholder(value) ? (ids.get(value) ?? value) : value;
      },
    };
    const command = canonical(buildCommand(draft, handler, current, freshness));
    const result = apply(current, command, ctx.actor);
    if (result.ok) {
      snapshot = result.snapshot;
      commands.push(command);
      continue;
    }

    failed.add(index);
    let note = '';
    if (result.error.code === 'NOT_FOUND') {
      for (const [id, creator] of creators) {
        if (creator < index && failed.has(creator) && result.error.message.includes(id)) {
          note = ` This is because command ${creator + 1} failed.`;
          break;
        }
      }
    }
    issues.push(
      commandIssue(
        index,
        draft,
        '',
        result.error.code,
        `${writeBack(result.error.message, ids)}${note}`,
      ),
    );
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return { ok: true, commands, ids: Object.fromEntries(ids), after: snapshot };
}

// --- resolveDraft ------------------------------------------------------------------------------

/**
 * Checks Claude's draft commands against `base` and turns them into real blueprint commands.
 *
 * Four passes, each returning every issue it finds and ending the run when it found any: the list
 * (EMPTY, TOO_MANY), each command on its own (NOT_ALLOWED, INVALID_DRAFT), placeholders in command
 * order (UNKNOWN_PLACEHOLDER, DUPLICATE_PLACEHOLDER, WRONG_PLACEHOLDER_KIND), then applying each
 * command in order on `base`, where a rejection becomes an issue with the model's code and the
 * pass goes on from the unchanged snapshot.
 *
 * On success, `commands` pass `CommandSchema`, `applyAll(base, commands, ctx.actor)` gives `after`,
 * and `ids` maps each placeholder (with its `$`) to the id it got. Pure: never mutates `input` or
 * `base`, never reads the clock, and draws ids only from `ctx.newId`, as each command is reached.
 * `ctx.subject` says what the draft is filed as, for the messages that name it.
 */
export function resolveDraft(
  base: JourneySnapshot,
  input: unknown,
  ctx: ResolveContext,
): ResolveResult {
  if (!isList(input)) {
    return { ok: false, issues: [{ ...NOT_A_LIST }] };
  }
  const subject = ctx.subject ?? 'suggestion';
  const problem = listIssue(input, subject);
  if (problem !== undefined) {
    return { ok: false, issues: [problem] };
  }

  const drafts: DraftCommand[] = [];
  const shapeIssues: SuggestionIssue[] = [];
  input.forEach((command, index) => {
    const checked = draftIssues(command, index, subject);
    if (Array.isArray(checked)) {
      shapeIssues.push(...checked);
    } else {
      drafts.push(checked);
    }
  });
  if (shapeIssues.length > 0) {
    return { ok: false, issues: shapeIssues };
  }

  const freshness = (): Freshness => ({ verifiedAt: ctx.now, verifiedBy: { ...ctx.actor } });
  const placeholderProblems = placeholderIssues(drafts, base, freshness, subject);
  if (placeholderProblems.length > 0) {
    return { ok: false, issues: placeholderProblems };
  }

  return applyDrafts(base, drafts, ctx, freshness);
}
