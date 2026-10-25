import fc from 'fast-check';

import { apply } from '../apply/index.js';
import { encodeUlid } from '../ids.js';
import {
  cellElementIds,
  elementsPicturing,
  elementsPlacing,
  orderedCast,
  orderedTouchpoints,
  snapshotIds,
  sortById,
  touchpointNamed,
} from '../snapshot.js';
import type {
  Actor,
  AgentBinding,
  ApplyResult,
  CastMember,
  Command,
  DetailPage,
  Element,
  ElementType,
  EvidenceStrength,
  Feeling,
  Freshness,
  Id,
  JourneySnapshot,
  Lane,
  LaneKind,
  Link,
  Outcome,
  Picture,
  Source,
  StepStatus,
  Touchpoint,
  TouchpointKind,
} from '../types.js';
import { deepFreeze, fixedActor, fixedFreshness } from './fixtures.js';

// A small framework for property tests over blueprint commands.
//
// 1. An *intent* is a command's random choices with no ids in it: integers, short strings,
//    booleans and enum picks. Each command type has an intent type and an IntentSpec below.
// 2. `intentToCommand(snapshot, intent)` turns an intent into a concrete command against the
//    current snapshot. It picks existing ids by index modulo the count and makes new ids from the
//    intent's `seed`. Most of the time (`fault` below VALID_PERCENT) it aims for a valid command;
//    otherwise it breaks a rule on purpose: a missing id, a taken id, an invalid position, a
//    rule-breaking value or a schema error, so the rejection paths run too.
// 3. `arbIntents` draws a sequence; `runIntents` folds it through `apply` and records each step.
//
// Every blueprint command has an intent and a spec. To cover a new command: add its intent
// interface to `Intent`, then its spec to INTENT_SPECS. TypeScript insists every intent type has
// a spec, and `apply.property.test.ts` checks that INTENT_TYPES matches the command list.

// --- Shared building blocks --------------------------------------------------------------------

/** Intents with `fault` below this aim for a valid command; the rest break a rule on purpose. */
export const VALID_PERCENT = 85;

/** Fields every intent carries. */
export interface IntentBase {
  /** New ids are made from it. `arbIntents` restamps it with the intent's position, so ids are unique per run. */
  seed: number;
  /** 0 to 99. Below VALID_PERCENT: aim for a valid command. Otherwise `fault % modes` picks a rule to break. */
  fault: number;
}

/** How an optional field is sent: left out, present but `undefined`, or with a value. */
export type Presence = 'absent' | 'undefined' | 'value';

const GENERATED_TIME_MS = 1_800_000_000_000;
const MISSING_TIME_MS = 1_900_000_000_000;

function seedBytes(seed: number, marker: number): Uint8Array {
  const bytes = new Uint8Array(10);
  bytes[0] = marker;
  bytes[6] = (seed >>> 24) & 0xff;
  bytes[7] = (seed >>> 16) & 0xff;
  bytes[8] = (seed >>> 8) & 0xff;
  bytes[9] = seed & 0xff;
  return bytes;
}

/** A new id for an entity a command creates. Distinct seeds give distinct ids. */
export function generatedId(seed: number): Id {
  return encodeUlid(GENERATED_TIME_MS + seed, seedBytes(seed, 0xa1));
}

/**
 * A new id for the `n`th source a command creates (D38): apart from `generatedId`, so a source
 * never shares an id with the element or anything else the same intent makes.
 */
export function generatedSourceId(seed: number, n = 0): Id {
  return encodeUlid(GENERATED_TIME_MS + seed, seedBytes(seed, 0xe5 + n));
}

/** An id that no fixture or generated entity ever has, so looking it up is always NOT_FOUND. */
export function missingId(seed: number): Id {
  return encodeUlid(MISSING_TIME_MS + seed, seedBytes(seed, 0xb2));
}

/** The item at `pick` modulo the count, or `undefined` for an empty list. */
export function pickFrom<T>(items: readonly T[], pick: number): T | undefined {
  return items.length === 0 ? undefined : items[pick % items.length];
}

/** Whether the intent breaks a rule on purpose, and if so which of `modes` rules. */
export function faultMode(intent: IntentBase, modes: number): number | undefined {
  return intent.fault < VALID_PERCENT ? undefined : intent.fault % modes;
}

/** A name that passes the non-blank rule: the text itself, or the fallback when it's blank. */
export function nonBlank(text: string, fallback: string): string {
  return text.trim() === '' ? fallback : text;
}

/** A name that fails the non-blank rule. */
export const BLANK = '   ';

/** The value of an optional field, with an explicit `undefined` where `presence` asks for it. */
function optionalField<K extends string, V>(
  key: K,
  presence: Presence,
  value: V,
): Partial<Record<K, V>> {
  if (presence === 'absent') {
    return {};
  }
  return { [key]: presence === 'value' ? value : undefined } as Partial<Record<K, V>>;
}

const POOL_TIME_MS = 1_950_000_000_000;
const POOL_SIZE = 6;

function poolId(marker: number, n: number): Id {
  return encodeUlid(POOL_TIME_MS + n, seedBytes(n, marker));
}

/** One of six metric ids that no record holds. Outcomes may name any metric id (B10). */
export function metricPoolId(pick: number): Id {
  return poolId(0xc3, pick % POOL_SIZE);
}

/** One of six child journey ids. `apply` doesn't look them up; the workspace does (rule 12). */
export function childJourneyPoolId(pick: number): Id {
  return poolId(0xd4, pick % POOL_SIZE);
}

const METRIC_POOL: readonly Id[] = Array.from({ length: POOL_SIZE }, (_, n) => metricPoolId(n));

const arbSeed = fc.nat({ max: 1_000_000 });
const arbFault = fc.nat({ max: 99 });
const arbPick = fc.nat({ max: 1_000 });
const arbText = fc.string({ maxLength: 8 });
const arbPresence = fc.constantFrom<Presence>('absent', 'undefined', 'value', 'value');
const arbLaneKind = fc.constantFrom<LaneKind>(
  'person',
  'frontstage',
  'backstage',
  'support',
  'data',
  'agent',
  'agent',
);
const arbElementType = fc.constantFrom<ElementType>(
  'action',
  'touchpoint',
  'handoff',
  'decision',
  'system',
  'agentTask',
);
const arbLinkKind = fc.constantFrom<Link['kind']>('flow', 'handoff', 'escalation');
const arbCascade = fc.constantFrom<boolean | Presence>(true, false, 'absent', 'undefined');
const arbAuthority = fc.constantFrom<AgentBinding['authority']>(
  'assistive',
  'collaborative',
  'delegated',
  'autonomous',
);
/** True one time in four: the intent sends the value the entity already has, a no-op. */
const arbSame = fc.constantFrom(false, false, false, true);
const arbOutcomeLevel = fc.constantFrom<Outcome['level']>('person', 'business', 'operations');
const arbVerifier = fc.constantFrom<Verifier>('person', 'assistant', 'feed', 'branch');
const arbPageKind = fc.constantFrom<DetailPage['kind']>('technical', 'manual', 'note');
const arbRef = fc.record({ label: arbText, url: arbPresence, system: arbPresence, text: arbText });
const arbPicks = fc.array(arbPick, { maxLength: 3 });
const arbDay = fc.nat({ max: 300 });
const arbSource = fc.record({
  label: arbText,
  url: arbPresence,
  system: arbPresence,
  text: arbText,
  verifier: arbVerifier,
  day: arbDay,
});
/** Most new elements carry no sources; some carry one or two (D38). */
const arbElementSources = fc.oneof(
  { arbitrary: fc.constant<SourceIntent[]>([]), weight: 3 },
  { arbitrary: fc.array(arbSource, { minLength: 1, maxLength: 2 }), weight: 1 },
);

// --- M8: pictures, feelings, status, touchpoints and the cast ----------------------------------

/** Names drawn from a small pool, so names come back after a removal and clash now and then. */
const TOUCHPOINT_NAMES = [
  'Ward phone',
  'GP phone line',
  '111',
  'Care plan',
  'Home',
  'Alarm pendant',
  'Shared care record',
] as const;
const CAST_NAMES = ['Grace', 'Amara', 'Sam', 'Tom', 'Femi'] as const;
const CAST_ROLES = ['Older person', 'Daughter and carer', 'Link worker', 'Frailty nurse'] as const;
const SETTINGS = ['kitchen', 'ward', 'hallway', 'office'] as const;
const STATUSES: readonly StepStatus[] = [
  'proposed',
  'planned',
  'built',
  'live',
  'atRisk',
  'retired',
];

const arbScore = fc.constantFrom<Feeling['score']>(-2, -1, 0, 1, 2);
const arbBasis = fc.constantFrom<EvidenceStrength>(
  'assumption',
  'anecdote',
  'qualitative',
  'quantitative',
  'tested',
);
const arbStatus = fc.constantFrom<StepStatus>(...STATUSES);
const arbTouchpointKind = fc.constantFrom<TouchpointKind>(
  'channel',
  'system',
  'document',
  'place',
  'device',
);

/** How a picture is drawn: a scene of some of the cast, or an image, with a description. */
export interface PictureIntent {
  kind: 'scene' | 'image';
  setting: number;
  peoplePicks: number[];
  withSubject: boolean;
  /** Also send a key the kit owns, which the model keeps as given. */
  extra: boolean;
  description: string;
}

/** How a feeling is drawn: a score, a word, maybe their words, and what it rests on. */
export interface FeelingIntent {
  score: Feeling['score'];
  word: string;
  quote: Presence;
  text: string;
  basis: EvidenceStrength;
}

const arbPictureIntent: fc.Arbitrary<PictureIntent> = fc.record({
  kind: fc.constantFrom<PictureIntent['kind']>('scene', 'scene', 'image'),
  setting: arbPick,
  peoplePicks: arbPicks,
  withSubject: fc.boolean(),
  extra: fc.boolean(),
  description: arbText,
});
const arbFeelingIntent: fc.Arbitrary<FeelingIntent> = fc.record({
  score: arbScore,
  word: arbText,
  quote: arbPresence,
  text: arbText,
  basis: arbBasis,
});

/** Most new elements have none of M8's fields; some have one or more. */
function sometimes<T>(arbitrary: fc.Arbitrary<T>): fc.Arbitrary<T | null> {
  return fc.oneof({ arbitrary: fc.constant(null), weight: 2 }, { arbitrary, weight: 1 });
}

/** For a patch: left out, `null` (remove it), or a value. */
function patchOf<T>(arbitrary: fc.Arbitrary<T>): fc.Arbitrary<T | null | undefined> {
  return fc.oneof(
    { arbitrary: fc.constant(undefined), weight: 4 },
    { arbitrary: fc.constant(null), weight: 1 },
    { arbitrary, weight: 2 },
  );
}

/** The snapshot's touchpoints and cast, by id. */
function touchpointsById(snapshot: JourneySnapshot): Touchpoint[] {
  return orderedTouchpoints(snapshot);
}
function castById(snapshot: JourneySnapshot): CastMember[] {
  return orderedCast(snapshot);
}

/** 64 lower-case hex characters made from the seed: an image id. */
function imageIdOf(seed: number): string {
  return (seed >>> 0).toString(16).padStart(8, '0').repeat(8);
}

/** A picture of the snapshot's cast, or an image. `who` names only cast members it has. */
function pictureOf(snapshot: JourneySnapshot, intent: PictureIntent, seed: number): Picture {
  const description = nonBlank(intent.description, 'A picture of the step');
  if (intent.kind === 'image') {
    return { kind: 'image', imageId: imageIdOf(seed), description };
  }
  const people = picksFrom(castById(snapshot), intent.peoplePicks).map((member, n) => ({
    who: member.id,
    at: `spot-${n}`,
    ...(n === 0 ? { pose: 'stand' } : {}),
  }));
  const [first] = people;
  return {
    kind: 'scene',
    recipe: {
      v: 1,
      setting: { kind: SETTINGS[intent.setting % SETTINGS.length] ?? 'kitchen' },
      ...(intent.withSubject && first !== undefined ? { subject: first.who } : {}),
      people,
      props: [{ kind: 'kettle', on: 'counter' }],
      ...(intent.extra ? { framing: 'close' } : {}),
    },
    description,
  };
}

/** A scene naming `who`, whoever that is. */
function sceneNaming(who: Id): Picture {
  return {
    kind: 'scene',
    recipe: { v: 1, setting: { kind: 'kitchen' }, people: [{ who }], props: [] },
    description: 'Someone who is not in the cast',
  };
}

function feelingOf(intent: FeelingIntent): Feeling {
  return {
    score: intent.score,
    word: oneLine(intent.word, 'Calm'),
    ...(intent.quote === 'value' ? { quote: nonBlank(intent.text, 'I was fine.') } : {}),
    basis: intent.basis,
  };
}

/** The name in one of three cases, so names that differ only in case come up. */
function inCase(name: string, pick: number): string {
  switch (pick % 3) {
    case 1:
      return name.toUpperCase();
    case 2:
      return name.toLowerCase();
    default:
      return name;
  }
}

/** A touchpoint name from the pool, made free (ignoring case) with a number when it is taken. */
function freeTouchpointName(
  snapshot: JourneySnapshot,
  pick: number,
  casePick: number,
  exceptId?: Id,
): string {
  const base = inCase(TOUCHPOINT_NAMES[pick % TOUCHPOINT_NAMES.length] ?? 'Home', casePick);
  let name = base;
  for (let n = 2; touchpointNamed(snapshot, name, exceptId) !== undefined; n += 1) {
    name = `${base} ${n}`;
  }
  return name;
}

/** A look with the kit's appearance fields, of a size set by `n`. */
function lookOf(n: number): Record<string, unknown> {
  return {
    skin: `tone-${n % 8}`,
    ...(n % 2 === 0 ? { hair: ['grey', 'black', 'red'][n % 3] } : {}),
    ...(n % 3 === 0 ? { glasses: true } : {}),
    ...(n % 5 === 0 ? { accessories: ['stick'] } : {}),
  };
}

/** A look over the 2,000-character limit. */
const OVERSIZED_LOOK: Record<string, unknown> = { notes: 'x'.repeat(2_001) };

function binding(authority: AgentBinding['authority']): AgentBinding {
  return {
    agentName: 'Test agent',
    authority,
    escalatesTo: 'Ward doctor',
    accountableRole: 'Consultant',
  };
}

function laneKindOf(snapshot: JourneySnapshot, laneId: Id): LaneKind | undefined {
  return snapshot.lanes[laneId]?.kind;
}

function lanesWhere(snapshot: JourneySnapshot, keep: (lane: Lane) => boolean): Id[] {
  return snapshot.journey.laneIds.filter((id) => {
    const lane = snapshot.lanes[id];
    return lane !== undefined && keep(lane);
  });
}

function elementsById(snapshot: JourneySnapshot): Element[] {
  return sortById(Object.values(snapshot.elements));
}

function cellSize(snapshot: JourneySnapshot, stageId: Id, laneId: Id, without?: Id): number {
  return cellElementIds(snapshot.elements, stageId, laneId).filter((id) => id !== without).length;
}

function outcomesById(snapshot: JourneySnapshot): Outcome[] {
  return sortById(Object.values(snapshot.outcomes));
}

function pagesById(snapshot: JourneySnapshot): DetailPage[] {
  return sortById(Object.values(snapshot.detailPages));
}

/** Every source of the snapshot, sorted by id (D38). */
function sourcesById(snapshot: JourneySnapshot): Source[] {
  return sortById(Object.values(snapshot.elements).flatMap((element) => element.sources ?? []));
}

/** Text on one line that isn't blank (D38): line breaks become spaces, blank text the fallback. */
function oneLine(text: string, fallback: string): string {
  return nonBlank(text.replace(/[\n\r\v\f\u0085\u2028\u2029]/gu, ' '), fallback);
}

/** A label that fails the one-line rule (D38). */
export const TWO_LINES = 'First line\nSecond line';

/** The items at each pick, skipping picks into an empty list, with repeats removed. */
function picksFrom<T>(items: readonly T[], picks: readonly number[]): T[] {
  return [
    ...new Set(
      picks.flatMap((pick) => {
        const item = pickFrom(items, pick);
        return item === undefined ? [] : [item];
      }),
    ),
  ];
}

/** Who verified: a person, Claude, a feed or a branch. */
export type Verifier = 'person' | 'assistant' | 'feed' | 'branch';

function isoDay(day: number): string {
  return new Date(Date.UTC(2026, 0, 1) + day * 86_400_000).toISOString();
}

/** Freshness by `verifier` on `day`; a branch is `branchId`, by default the seed's generated id. */
function freshnessOf(
  verifier: Verifier,
  day: number,
  seed: number,
  branchId: Id = generatedId(seed),
): Freshness {
  const verifiedAt = isoDay(day);
  switch (verifier) {
    case 'person':
      return { verifiedAt, verifiedBy: fixedActor };
    case 'assistant':
      return { verifiedAt, verifiedBy: { kind: 'assistant', client: 'claude-code' } };
    case 'feed':
      return { verifiedAt, verifiedBy: { kind: 'feed', source: 'EPR' } };
    case 'branch':
      return { verifiedAt, verifiedBy: { kind: 'branch', branchId } };
  }
}

/** How a detail reference is drawn: the optional `url` and `system` may be absent, `undefined` or set. */
export interface RefIntent {
  label: string;
  url: Presence;
  system: Presence;
  text: string;
}

function refOf(ref: RefIntent): DetailPage['refs'][number] {
  return {
    label: ref.label,
    ...optionalField('url', ref.url, ref.text),
    ...optionalField('system', ref.system, ref.text),
  };
}

/** How a source is drawn (D38): `url` and `system` may be absent, `undefined` or set. */
export interface SourceIntent {
  label: string;
  url: Presence;
  system: Presence;
  text: string;
  verifier: Verifier;
  day: number;
}

/**
 * A source with the given id. A branch that checked it gets an id nothing is created with, as the
 * element that `addElement` makes from the same intent has the seed's generated id.
 */
function sourceOf(source: SourceIntent, id: Id, seed: number): Source {
  return {
    id,
    label: oneLine(source.label, 'Source'),
    ...optionalField('url', source.url, nonBlank(source.text, 'https://example.org/policy')),
    ...optionalField('system', source.system, oneLine(source.text, 'SharePoint')),
    freshness: freshnessOf(source.verifier, source.day, seed, missingId(seed)),
  };
}

// --- Intent types ------------------------------------------------------------------------------

export interface AddStageIntent extends IntentBase {
  type: 'addStage';
  position: number;
  name: string;
  intendedOutcome: string;
}
export interface RenameStageIntent extends IntentBase {
  type: 'renameStage';
  pick: number;
  name: string;
}
export interface MoveStageIntent extends IntentBase {
  type: 'moveStage';
  pick: number;
  toIndex: number;
}
export interface RemoveStageIntent extends IntentBase {
  type: 'removeStage';
  pick: number;
  cascade: boolean | Presence;
}
export interface AddLaneIntent extends IntentBase {
  type: 'addLane';
  position: number;
  name: string;
  kind: LaneKind;
}
export interface MoveLaneIntent extends IntentBase {
  type: 'moveLane';
  pick: number;
  toIndex: number;
}
export interface RemoveLaneIntent extends IntentBase {
  type: 'removeLane';
  pick: number;
  cascade: boolean | Presence;
}
export interface AddElementIntent extends IntentBase {
  type: 'addElement';
  stagePick: number;
  lanePick: number;
  slot: number;
  elementType: ElementType;
  title: string;
  description: Presence;
  ownerRole: Presence;
  text: string;
  withAgent: boolean;
  authority: AgentBinding['authority'];
  withChildJourney: boolean;
  sources: SourceIntent[];
  // M8
  picture: PictureIntent | null;
  feeling: FeelingIntent | null;
  status: StepStatus | null;
  plannedFor: string | null;
  touchpointPicks: number[];
}
export interface UpdateElementIntent extends IntentBase {
  type: 'updateElement';
  pick: number;
  newType: ElementType | undefined;
  newTitle: string | undefined;
  newDescription: string | null | undefined;
  newOwnerRole: string | null | undefined;
  // M8: undefined leaves the field out of the patch, null removes it.
  newPicture: PictureIntent | null | undefined;
  newFeeling: FeelingIntent | null | undefined;
  newStatus: StepStatus | null | undefined;
  newPlannedFor: string | null | undefined;
  newTouchpointPicks: number[] | null | undefined;
}
export interface MoveElementIntent extends IntentBase {
  type: 'moveElement';
  pick: number;
  stagePick: number;
  lanePick: number;
  slot: number;
}
export interface RemoveElementIntent extends IntentBase {
  type: 'removeElement';
  pick: number;
}
export interface LinkElementsIntent extends IntentBase {
  type: 'linkElements';
  fromPick: number;
  toPick: number;
  kind: Link['kind'];
}
export interface UnlinkElementsIntent extends IntentBase {
  type: 'unlinkElements';
  pick: number;
}

export interface SetIntendedOutcomeIntent extends IntentBase {
  type: 'setIntendedOutcome';
  pick: number;
  text: string;
  same: boolean;
}
export interface AddOutcomeIntent extends IntentBase {
  type: 'addOutcome';
  stagePick: number;
  level: Outcome['level'];
  text: string;
  metricPicks: number[];
}
export interface RemoveOutcomeIntent extends IntentBase {
  type: 'removeOutcome';
  pick: number;
}
export interface AttachMetricIntent extends IntentBase {
  type: 'attachMetric';
  pick: number;
  metricPick: number;
  index: number;
  withIndex: boolean;
}
export interface DetachMetricIntent extends IntentBase {
  type: 'detachMetric';
  pick: number;
  metricPick: number;
}
export interface VerifyElementIntent extends IntentBase {
  type: 'verifyElement';
  pick: number;
  verifier: Verifier;
  day: number;
  same: boolean;
}
export interface BindAgentIntent extends IntentBase {
  type: 'bindAgent';
  pick: number;
  authority: AgentBinding['authority'];
  name: string;
  role: string;
  escalatesTo: string;
  same: boolean;
}
export interface UnbindAgentIntent extends IntentBase {
  type: 'unbindAgent';
  pick: number;
}
export interface SetPurposeIntent extends IntentBase {
  type: 'setPurpose';
  identity: string;
  intent: string;
  operations: string;
  same: boolean;
}
export interface ClearPurposeIntent extends IntentBase {
  type: 'clearPurpose';
}
export interface AddHardLimitIntent extends IntentBase {
  type: 'addHardLimit';
  text: string;
  appliesPicks: number[];
  stale: boolean;
  index: number;
  withIndex: boolean;
}
export interface RemoveHardLimitIntent extends IntentBase {
  type: 'removeHardLimit';
  pick: number;
}
export interface AddDetailPageIntent extends IntentBase {
  type: 'addDetailPage';
  pick: number;
  index: number;
  withIndex: boolean;
  kind: DetailPage['kind'];
  title: string;
  body: string;
  audienceRoles: string[];
  refs: RefIntent[];
}
export interface UpdateDetailPageIntent extends IntentBase {
  type: 'updateDetailPage';
  pick: number;
  newKind: DetailPage['kind'] | undefined;
  newTitle: string | undefined;
  newBody: string | undefined;
  newAudienceRoles: string[] | undefined;
  newRefs: RefIntent[] | undefined;
  newVerifier: Verifier | undefined;
  /** Send the page's own values: a no-op. */
  same: boolean;
  /** Also send every other patch key as `undefined`, which must count as absent. */
  explicitUndefined: boolean;
}
export interface RemoveDetailPageIntent extends IntentBase {
  type: 'removeDetailPage';
  pick: number;
}
export interface AttachChildJourneyIntent extends IntentBase {
  type: 'attachChildJourney';
  pick: number;
  childPick: number;
  same: boolean;
}
export interface DetachChildJourneyIntent extends IntentBase {
  type: 'detachChildJourney';
  pick: number;
}
export interface AddSourceIntent extends IntentBase {
  type: 'addSource';
  pick: number;
  index: number;
  withIndex: boolean;
  source: SourceIntent;
}
export interface UpdateSourceIntent extends IntentBase {
  type: 'updateSource';
  pick: number;
  newLabel: string | undefined;
  newUrl: string | null | undefined;
  newSystem: string | null | undefined;
  newVerifier: Verifier | undefined;
  day: number;
  /** Send the source's own values: a no-op. */
  same: boolean;
  /** Also send every other patch key as `undefined`, which must count as absent. */
  explicitUndefined: boolean;
}
export interface RemoveSourceIntent extends IntentBase {
  type: 'removeSource';
  pick: number;
}
export interface AddTouchpointIntent extends IntentBase {
  type: 'addTouchpoint';
  namePick: number;
  casePick: number;
  kind: TouchpointKind;
  description: Presence;
  ownerRole: Presence;
  text: string;
}
export interface UpdateTouchpointIntent extends IntentBase {
  type: 'updateTouchpoint';
  pick: number;
  newNamePick: number | undefined;
  casePick: number;
  newKind: TouchpointKind | undefined;
  newDescription: string | null | undefined;
  newOwnerRole: string | null | undefined;
  /** Send the touchpoint's own values: a no-op. */
  same: boolean;
  /** Also send every other patch key as `undefined`, which must count as absent. */
  explicitUndefined: boolean;
}
export interface RemoveTouchpointIntent extends IntentBase {
  type: 'removeTouchpoint';
  pick: number;
}
export interface AddCastMemberIntent extends IntentBase {
  type: 'addCastMember';
  namePick: number;
  rolePick: number;
  look: number;
}
export interface UpdateCastMemberIntent extends IntentBase {
  type: 'updateCastMember';
  pick: number;
  newNamePick: number | undefined;
  newRolePick: number | undefined;
  newLook: number | undefined;
  /** Send the member's own values: a no-op. */
  same: boolean;
}
export interface RemoveCastMemberIntent extends IntentBase {
  type: 'removeCastMember';
  pick: number;
}

/** Every intent: one per blueprint command type. */
export type Intent =
  | AddStageIntent
  | RenameStageIntent
  | MoveStageIntent
  | RemoveStageIntent
  | AddLaneIntent
  | MoveLaneIntent
  | RemoveLaneIntent
  | AddElementIntent
  | UpdateElementIntent
  | MoveElementIntent
  | RemoveElementIntent
  | LinkElementsIntent
  | UnlinkElementsIntent
  | SetIntendedOutcomeIntent
  | AddOutcomeIntent
  | RemoveOutcomeIntent
  | AttachMetricIntent
  | DetachMetricIntent
  | VerifyElementIntent
  | BindAgentIntent
  | UnbindAgentIntent
  | SetPurposeIntent
  | ClearPurposeIntent
  | AddHardLimitIntent
  | RemoveHardLimitIntent
  | AddDetailPageIntent
  | UpdateDetailPageIntent
  | RemoveDetailPageIntent
  | AttachChildJourneyIntent
  | DetachChildJourneyIntent
  | AddSourceIntent
  | UpdateSourceIntent
  | RemoveSourceIntent
  | AddTouchpointIntent
  | UpdateTouchpointIntent
  | RemoveTouchpointIntent
  | AddCastMemberIntent
  | UpdateCastMemberIntent
  | RemoveCastMemberIntent;

export type IntentType = Intent['type'];
export type IntentOf<T extends IntentType> = Extract<Intent, { type: T }>;

/** How one command type is drawn and turned into a command. */
export interface IntentSpec<T extends IntentType> {
  /** How often this intent is drawn, relative to the others. */
  weight: number;
  /** The intent's random choices. */
  arbitrary: fc.Arbitrary<IntentOf<T>>;
  /** Turns the intent into a concrete command against the snapshot. Pure. */
  toCommand: (snapshot: JourneySnapshot, intent: IntentOf<T>) => Command;
}

// --- Structure specs ---------------------------------------------------------------------------

function cascadeField(cascade: boolean | Presence): { cascade?: boolean } {
  if (typeof cascade === 'boolean') {
    return { cascade };
  }
  return optionalField('cascade', cascade, true);
}

const addStageSpec: IntentSpec<'addStage'> = {
  weight: 3,
  arbitrary: fc.record({
    type: fc.constant('addStage'),
    seed: arbSeed,
    fault: arbFault,
    position: arbPick,
    name: arbText,
    intendedOutcome: arbText,
  }),
  toCommand(snapshot, intent) {
    const count = snapshot.journey.stageIds.length;
    let id = generatedId(intent.seed);
    let order = intent.position % (count + 1);
    let name = nonBlank(intent.name, 'Stage');
    switch (faultMode(intent, 3)) {
      case 0:
        id = pickFrom(snapshotIds(snapshot), intent.position) ?? id; // DUPLICATE_ID
        break;
      case 1:
        order = count + 1 + (intent.position % 3); // INVALID_POSITION
        break;
      case 2:
        name = BLANK; // INVALID_COMMAND
        break;
    }
    return {
      type: 'addStage',
      stage: { id, name, intendedOutcome: intent.intendedOutcome, order },
    };
  },
};

const renameStageSpec: IntentSpec<'renameStage'> = {
  weight: 1,
  arbitrary: fc.record({
    type: fc.constant('renameStage'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
    name: arbText,
  }),
  toCommand(snapshot, intent) {
    const mode = faultMode(intent, 2);
    const stageId =
      mode === 0
        ? missingId(intent.seed) // NOT_FOUND
        : (pickFrom(snapshot.journey.stageIds, intent.pick) ?? missingId(intent.seed));
    const name = mode === 1 ? BLANK : nonBlank(intent.name, 'Renamed'); // INVALID_COMMAND
    return { type: 'renameStage', stageId, name };
  },
};

/** The id and target index of a move: valid most of the time, or missing, or out of range. */
function moveTarget(
  ids: readonly Id[],
  intent: MoveStageIntent | MoveLaneIntent,
): { id: Id; toIndex: number } {
  const mode = faultMode(intent, 2);
  const id =
    mode === 0
      ? missingId(intent.seed) // NOT_FOUND
      : (pickFrom(ids, intent.pick) ?? missingId(intent.seed));
  const toIndex =
    mode === 1
      ? ids.length + (intent.toIndex % 3) // INVALID_POSITION
      : intent.toIndex % Math.max(ids.length, 1);
  return { id, toIndex };
}

/**
 * The id and cascade flag of a removal. Valid: cascade when the stage or lane holds something,
 * else the intent's choice. Faults: a missing id, or `cascade: false` (a *_NOT_EMPTY rejection
 * when it holds something).
 */
function removeTarget(
  ids: readonly Id[],
  isEmpty: (id: Id) => boolean,
  intent: RemoveStageIntent | RemoveLaneIntent,
): { id: Id; cascade: { cascade?: boolean } } {
  const mode = faultMode(intent, 2);
  const picked = pickFrom(ids, intent.pick);
  if (mode === 0 || picked === undefined) {
    return { id: missingId(intent.seed), cascade: cascadeField(intent.cascade) };
  }
  if (mode === 1) {
    return { id: picked, cascade: { cascade: false } };
  }
  return {
    id: picked,
    cascade: isEmpty(picked) ? cascadeField(intent.cascade) : { cascade: true },
  };
}

const moveStageSpec: IntentSpec<'moveStage'> = {
  weight: 2,
  arbitrary: fc.record({
    type: fc.constant('moveStage'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
    toIndex: arbPick,
  }),
  toCommand(snapshot, intent) {
    const { id, toIndex } = moveTarget(snapshot.journey.stageIds, intent);
    return { type: 'moveStage', stageId: id, toIndex };
  },
};

const removeStageSpec: IntentSpec<'removeStage'> = {
  weight: 1,
  arbitrary: fc.record({
    type: fc.constant('removeStage'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
    cascade: arbCascade,
  }),
  toCommand(snapshot, intent) {
    const isEmpty = (id: Id): boolean =>
      !Object.values(snapshot.elements).some((element) => element.stageId === id) &&
      !Object.values(snapshot.outcomes).some((outcome) => outcome.stageId === id);
    const { id, cascade } = removeTarget(snapshot.journey.stageIds, isEmpty, intent);
    return { type: 'removeStage', stageId: id, ...cascade };
  },
};

const moveLaneSpec: IntentSpec<'moveLane'> = {
  weight: 2,
  arbitrary: fc.record({
    type: fc.constant('moveLane'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
    toIndex: arbPick,
  }),
  toCommand(snapshot, intent) {
    const { id, toIndex } = moveTarget(snapshot.journey.laneIds, intent);
    return { type: 'moveLane', laneId: id, toIndex };
  },
};

const removeLaneSpec: IntentSpec<'removeLane'> = {
  weight: 1,
  arbitrary: fc.record({
    type: fc.constant('removeLane'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
    cascade: arbCascade,
  }),
  toCommand(snapshot, intent) {
    const isEmpty = (id: Id): boolean =>
      !Object.values(snapshot.elements).some((element) => element.laneId === id);
    const { id, cascade } = removeTarget(snapshot.journey.laneIds, isEmpty, intent);
    return { type: 'removeLane', laneId: id, ...cascade };
  },
};

const addLaneSpec: IntentSpec<'addLane'> = {
  weight: 3,
  arbitrary: fc.record({
    type: fc.constant('addLane'),
    seed: arbSeed,
    fault: arbFault,
    position: arbPick,
    name: arbText,
    kind: arbLaneKind,
  }),
  toCommand(snapshot, intent) {
    const count = snapshot.journey.laneIds.length;
    let id = generatedId(intent.seed);
    let order = intent.position % (count + 1);
    let name = nonBlank(intent.name, 'Lane');
    switch (faultMode(intent, 3)) {
      case 0:
        id = pickFrom(snapshotIds(snapshot), intent.position) ?? id; // DUPLICATE_ID
        break;
      case 1:
        order = count + 1 + (intent.position % 3); // INVALID_POSITION
        break;
      case 2:
        name = BLANK; // INVALID_COMMAND
        break;
    }
    return { type: 'addLane', lane: { id, kind: intent.kind, name, order } };
  },
};

// --- Element specs -----------------------------------------------------------------------------

const addElementSpec: IntentSpec<'addElement'> = {
  weight: 8,
  arbitrary: fc.record({
    type: fc.constant('addElement'),
    seed: arbSeed,
    fault: arbFault,
    stagePick: arbPick,
    lanePick: arbPick,
    slot: arbPick,
    elementType: arbElementType,
    title: arbText,
    description: arbPresence,
    ownerRole: arbPresence,
    text: arbText,
    withAgent: fc.boolean(),
    authority: arbAuthority,
    withChildJourney: fc.boolean(),
    sources: arbElementSources,
    picture: sometimes(arbPictureIntent),
    feeling: sometimes(arbFeelingIntent),
    status: sometimes(arbStatus),
    plannedFor: sometimes(arbText),
    touchpointPicks: fc.oneof(
      { arbitrary: fc.constant<number[]>([]), weight: 2 },
      { arbitrary: fc.array(arbPick, { minLength: 1, maxLength: 3 }), weight: 1 },
    ),
  }),
  toCommand(snapshot, intent) {
    const { stageIds, laneIds } = snapshot.journey;
    const agentLanes = lanesWhere(snapshot, (lane) => lane.kind === 'agent');
    const otherLanes = lanesWhere(snapshot, (lane) => lane.kind !== 'agent');
    const mode = faultMode(intent, 12);

    // An agent task goes in an agent lane; with none to pick, the element becomes an action.
    let type = intent.elementType;
    let stageId = pickFrom(stageIds, intent.stagePick) ?? missingId(intent.seed);
    const agentLane = type === 'agentTask' ? pickFrom(agentLanes, intent.lanePick) : undefined;
    if (type === 'agentTask' && agentLane === undefined) {
      type = 'action';
    }
    let laneId = agentLane ?? pickFrom(laneIds, intent.lanePick) ?? missingId(intent.seed + 1);
    let id = generatedId(intent.seed);
    let title = nonBlank(intent.title, 'Element');
    let withAgent = type === 'agentTask' || intent.withAgent;
    let childJourneyId: Id | undefined = intent.withChildJourney
      ? missingId(intent.seed + 2)
      : undefined;

    switch (mode) {
      case 0:
        id = pickFrom(snapshotIds(snapshot), intent.stagePick) ?? id; // DUPLICATE_ID
        break;
      case 1:
        stageId = missingId(intent.seed); // NOT_FOUND
        break;
      case 2:
        laneId = missingId(intent.seed + 1); // NOT_FOUND
        break;
      case 4:
        type = 'agentTask'; // AGENT_LANE_REQUIRED
        laneId = pickFrom(otherLanes, intent.lanePick) ?? missingId(intent.seed + 1);
        withAgent = true;
        break;
      case 5:
        type = 'agentTask'; // AGENT_BINDING_REQUIRED
        laneId = pickFrom(agentLanes, intent.lanePick) ?? laneId;
        withAgent = false;
        break;
      case 6:
        childJourneyId = snapshot.journey.id; // CHILD_JOURNEY_SELF
        break;
      case 7:
        title = BLANK; // INVALID_COMMAND
        break;
      default:
        break;
    }
    const size = cellSize(snapshot, stageId, laneId);
    const slot = mode === 3 ? size + 1 + (intent.slot % 3) : intent.slot % (size + 1);
    // D38: the sources it carries. With mode 0 and sources to take from, the first one takes the
    // id of a source the snapshot has (DUPLICATE_ID) rather than the element taking a taken id.
    let sources = intent.sources.map((source, n) =>
      sourceOf(source, generatedSourceId(intent.seed, n), intent.seed),
    );
    const takenSource = pickFrom(sourcesById(snapshot), intent.stagePick);
    const [first, ...rest] = sources;
    if (mode === 0 && first !== undefined && takenSource !== undefined) {
      id = generatedId(intent.seed);
      sources = [{ ...first, id: takenSource.id }, ...rest];
    }
    const visual = visualFieldsOf(snapshot, intent, mode);

    return {
      type: 'addElement',
      element: {
        id,
        stageId,
        laneId,
        slot,
        type,
        title,
        ...optionalField('description', intent.description, intent.text),
        ...optionalField('ownerRole', intent.ownerRole, nonBlank(intent.text, 'Owner')),
        freshness: fixedFreshness,
        ...(withAgent ? { agent: binding(intent.authority) } : {}),
        ...(childJourneyId === undefined ? {} : { childJourneyId }),
        ...(sources.length === 0 ? {} : { sources }),
        ...visual,
      },
    };
  },
};

/**
 * A new element's M8 fields: valid ones, or with mode 8 an unknown touchpoint (NOT_FOUND), 9 a
 * touchpoint placed twice (INVALID_VALUE), 10 a `plannedFor` on a step that isn't planned
 * (INVALID_VALUE), 11 someone in its picture who isn't in the cast (NOT_FOUND). A valid one has a
 * `plannedFor` only when it is planned; a status of live is sent now and then, and left out.
 */
function visualFieldsOf(
  snapshot: JourneySnapshot,
  intent: AddElementIntent,
  mode: number | undefined,
): Partial<Pick<Element, 'picture' | 'feeling' | 'status' | 'plannedFor' | 'touchpointIds'>> {
  let touchpointIds = picksFrom(touchpointsById(snapshot), intent.touchpointPicks).map(
    ({ id }) => id,
  );
  let picture =
    intent.picture === null ? undefined : pictureOf(snapshot, intent.picture, intent.seed);
  let status = intent.status ?? undefined;
  let plannedFor =
    intent.plannedFor !== null && status === 'planned'
      ? oneLine(intent.plannedFor, 'Q1 2027')
      : undefined;
  switch (mode) {
    case 8:
      touchpointIds = [...touchpointIds, missingId(intent.seed + 3)]; // NOT_FOUND
      break;
    case 9: {
      const twice = touchpointIds[0] ?? missingId(intent.seed + 3);
      touchpointIds = [twice, twice]; // INVALID_VALUE
      break;
    }
    case 10:
      status = status === 'planned' || status === undefined ? 'built' : status;
      plannedFor = 'Q1 2027'; // INVALID_VALUE
      break;
    case 11:
      picture = sceneNaming(missingId(intent.seed + 4)); // NOT_FOUND
      break;
    default:
      break;
  }
  return {
    ...(picture === undefined ? {} : { picture }),
    ...(intent.feeling === null ? {} : { feeling: feelingOf(intent.feeling) }),
    ...(status === undefined ? {} : { status }),
    ...(plannedFor === undefined ? {} : { plannedFor }),
    ...(touchpointIds.length === 0 ? {} : { touchpointIds }),
  };
}

const updateElementSpec: IntentSpec<'updateElement'> = {
  weight: 3,
  arbitrary: fc.record({
    type: fc.constant('updateElement'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
    newType: fc.option(arbElementType, { nil: undefined }),
    newTitle: fc.option(arbText, { nil: undefined }),
    newDescription: fc.option(fc.option(arbText, { nil: null }), { nil: undefined }),
    newOwnerRole: fc.option(fc.option(arbText, { nil: null }), { nil: undefined }),
    newPicture: patchOf(arbPictureIntent),
    newFeeling: patchOf(arbFeelingIntent),
    newStatus: patchOf(arbStatus),
    newPlannedFor: patchOf(arbText),
    newTouchpointPicks: patchOf(fc.array(arbPick, { minLength: 1, maxLength: 3 })),
  }),
  toCommand(snapshot, intent) {
    const mode = faultMode(intent, 8);
    const element = pickFrom(elementsById(snapshot), intent.pick);
    if (mode === 0 || element === undefined) {
      return {
        type: 'updateElement',
        elementId: missingId(intent.seed),
        patch: { title: 'Missing' },
      };
    }
    if (mode === 3) {
      return { type: 'updateElement', elementId: element.id, patch: {} }; // INVALID_COMMAND
    }
    const canBeAgentTask =
      laneKindOf(snapshot, element.laneId) === 'agent' && element.agent !== undefined;
    let newType = intent.newType;
    if (mode === 1) {
      newType = 'agentTask'; // AGENT_LANE_REQUIRED or AGENT_BINDING_REQUIRED unless it already fits
    } else if (newType === 'agentTask' && !canBeAgentTask) {
      newType = undefined;
    }
    const patch = {
      ...(newType === undefined ? {} : { type: newType }),
      ...(intent.newTitle === undefined ? {} : { title: nonBlank(intent.newTitle, 'Updated') }),
      ...(intent.newDescription === undefined ? {} : { description: intent.newDescription }),
      ...(intent.newOwnerRole === undefined ? {} : { ownerRole: intent.newOwnerRole }),
      ...visualPatchOf(snapshot, element, intent, mode),
    };
    if (mode === 2) {
      return { type: 'updateElement', elementId: element.id, patch: { ...patch, title: BLANK } };
    }
    if (Object.keys(patch).length === 0) {
      return { type: 'updateElement', elementId: element.id, patch: { title: 'Retitled' } };
    }
    return { type: 'updateElement', elementId: element.id, patch };
  },
};

type ElementPatch = Extract<Command, { type: 'updateElement' }>['patch'];

/**
 * The M8 part of an `updateElement` patch: valid, or with mode 4 an unknown touchpoint
 * (NOT_FOUND), 5 a touchpoint placed twice (INVALID_VALUE), 6 a `plannedFor` on a step that won't
 * be planned (INVALID_VALUE), 7 someone in the picture who isn't in the cast (NOT_FOUND). A valid
 * `plannedFor` comes with the status planned when the step wouldn't be planned otherwise.
 */
function visualPatchOf(
  snapshot: JourneySnapshot,
  element: Element,
  intent: UpdateElementIntent,
  mode: number | undefined,
): ElementPatch {
  const patch: ElementPatch = {};
  const { newPicture, newFeeling, newStatus, newPlannedFor, newTouchpointPicks } = intent;
  if (newPicture !== undefined) {
    patch.picture = newPicture === null ? null : pictureOf(snapshot, newPicture, intent.seed);
  }
  if (newFeeling !== undefined) {
    patch.feeling = newFeeling === null ? null : feelingOf(newFeeling);
  }
  if (newStatus !== undefined) {
    patch.status = newStatus;
  }
  if (newPlannedFor !== undefined) {
    patch.plannedFor = newPlannedFor === null ? null : oneLine(newPlannedFor, 'Q2 2027');
    const status = patch.status === undefined ? element.status : (patch.status ?? undefined);
    if (newPlannedFor !== null && status !== 'planned') {
      patch.status = 'planned';
    }
  }
  if (newTouchpointPicks !== undefined) {
    const ids = picksFrom(touchpointsById(snapshot), newTouchpointPicks ?? []).map(({ id }) => id);
    patch.touchpointIds = newTouchpointPicks === null || ids.length === 0 ? null : ids;
  }
  switch (mode) {
    case 4:
      patch.touchpointIds = [missingId(intent.seed + 3)]; // NOT_FOUND
      break;
    case 5: {
      const twice = pickFrom(touchpointsById(snapshot), intent.pick)?.id ?? missingId(intent.seed);
      patch.touchpointIds = [twice, twice]; // INVALID_VALUE
      break;
    }
    case 6:
      patch.status = 'retired';
      patch.plannedFor = 'Q3 2027'; // INVALID_VALUE
      break;
    case 7:
      patch.picture = sceneNaming(missingId(intent.seed + 4)); // NOT_FOUND
      break;
    default:
      break;
  }
  return patch;
}

const moveElementSpec: IntentSpec<'moveElement'> = {
  weight: 4,
  arbitrary: fc.record({
    type: fc.constant('moveElement'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
    stagePick: arbPick,
    lanePick: arbPick,
    slot: arbPick,
  }),
  toCommand(snapshot, intent) {
    const mode = faultMode(intent, 5);
    const elements = elementsById(snapshot);
    let element = pickFrom(elements, intent.pick);
    const { stageIds, laneIds } = snapshot.journey;
    let stageId = pickFrom(stageIds, intent.stagePick) ?? missingId(intent.seed);
    let laneId =
      element?.type === 'agentTask'
        ? (pickFrom(
            lanesWhere(snapshot, (lane) => lane.kind === 'agent'),
            intent.lanePick,
          ) ?? element.laneId)
        : (pickFrom(laneIds, intent.lanePick) ?? missingId(intent.seed + 1));
    if (mode === 4) {
      // AGENT_LANE_REQUIRED: an agent task into a lane of another kind, when there is one.
      const agentTask = pickFrom(
        elements.filter((candidate) => candidate.type === 'agentTask'),
        intent.pick,
      );
      const otherLane = pickFrom(
        lanesWhere(snapshot, (lane) => lane.kind !== 'agent'),
        intent.lanePick,
      );
      if (agentTask !== undefined && otherLane !== undefined) {
        element = agentTask;
        laneId = otherLane;
      }
    }
    if (mode === 0 || element === undefined) {
      return {
        type: 'moveElement',
        elementId: missingId(intent.seed), // NOT_FOUND
        stageId,
        laneId,
        slot: 0,
      };
    }
    if (mode === 1) {
      stageId = missingId(intent.seed); // NOT_FOUND
    }
    if (mode === 2) {
      laneId = missingId(intent.seed + 1); // NOT_FOUND
    }
    const size = cellSize(snapshot, stageId, laneId, element.id);
    const slot = mode === 3 ? size + 1 + (intent.slot % 3) : intent.slot % (size + 1);
    return { type: 'moveElement', elementId: element.id, stageId, laneId, slot };
  },
};

const removeElementSpec: IntentSpec<'removeElement'> = {
  weight: 2,
  arbitrary: fc.record({
    type: fc.constant('removeElement'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
  }),
  toCommand(snapshot, intent) {
    const element = pickFrom(elementsById(snapshot), intent.pick);
    const elementId =
      faultMode(intent, 1) === 0 || element === undefined ? missingId(intent.seed) : element.id;
    return { type: 'removeElement', elementId };
  },
};

const LINK_KINDS: readonly Link['kind'][] = ['flow', 'handoff', 'escalation'];

const linkElementsSpec: IntentSpec<'linkElements'> = {
  weight: 5,
  arbitrary: fc.record({
    type: fc.constant('linkElements'),
    seed: arbSeed,
    fault: arbFault,
    fromPick: arbPick,
    toPick: arbPick,
    kind: arbLinkKind,
  }),
  toCommand(snapshot, intent) {
    const mode = faultMode(intent, 5);
    const ids = elementsById(snapshot).map((element) => element.id);
    const fromIndex = intent.fromPick % Math.max(ids.length, 1);
    // A different element from `from`: skip over it.
    const offset = 1 + (intent.toPick % Math.max(ids.length - 1, 1));
    let from = ids[fromIndex] ?? missingId(intent.seed);
    let to =
      ids.length >= 2
        ? (ids[(fromIndex + offset) % ids.length] ?? from)
        : missingId(intent.seed + 1);
    const taken = (kind: Link['kind']): boolean =>
      Object.values(snapshot.links).some(
        (link) => link.from === from && link.to === to && link.kind === kind,
      );
    let kind = [intent.kind, ...LINK_KINDS].find((candidate) => !taken(candidate)) ?? intent.kind;
    let id = generatedId(intent.seed);

    switch (mode) {
      case 0:
        id = pickFrom(snapshotIds(snapshot), intent.fromPick) ?? id; // DUPLICATE_ID
        break;
      case 1:
        from = missingId(intent.seed); // NOT_FOUND
        break;
      case 2:
        to = missingId(intent.seed + 1); // NOT_FOUND
        break;
      case 3:
        to = from; // SELF_LINK
        break;
      case 4: {
        const existing = pickFrom(sortById(Object.values(snapshot.links)), intent.fromPick);
        if (existing === undefined) {
          to = from; // SELF_LINK when there's no link to copy
        } else {
          ({ from, to, kind } = existing); // DUPLICATE_LINK
        }
        break;
      }
      default:
        break;
    }
    return { type: 'linkElements', link: { id, from, to, kind } };
  },
};

const unlinkElementsSpec: IntentSpec<'unlinkElements'> = {
  weight: 2,
  arbitrary: fc.record({
    type: fc.constant('unlinkElements'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
  }),
  toCommand(snapshot, intent) {
    const link = pickFrom(sortById(Object.values(snapshot.links)), intent.pick);
    const linkId =
      faultMode(intent, 1) === 0 || link === undefined ? missingId(intent.seed) : link.id;
    return { type: 'unlinkElements', linkId };
  },
};

// --- Meaning and purpose specs -----------------------------------------------------------------

const setIntendedOutcomeSpec: IntentSpec<'setIntendedOutcome'> = {
  weight: 1,
  arbitrary: fc.record({
    type: fc.constant('setIntendedOutcome'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
    text: arbText,
    same: arbSame,
  }),
  toCommand(snapshot, intent) {
    const stageId =
      faultMode(intent, 1) === 0
        ? missingId(intent.seed) // NOT_FOUND
        : (pickFrom(snapshot.journey.stageIds, intent.pick) ?? missingId(intent.seed));
    const current = snapshot.stages[stageId]?.intendedOutcome;
    return {
      type: 'setIntendedOutcome',
      stageId,
      intendedOutcome: intent.same && current !== undefined ? current : intent.text,
    };
  },
};

const addOutcomeSpec: IntentSpec<'addOutcome'> = {
  weight: 3,
  arbitrary: fc.record({
    type: fc.constant('addOutcome'),
    seed: arbSeed,
    fault: arbFault,
    stagePick: arbPick,
    level: arbOutcomeLevel,
    text: arbText,
    metricPicks: arbPicks,
  }),
  toCommand(snapshot, intent) {
    let id = generatedId(intent.seed);
    let stageId = pickFrom(snapshot.journey.stageIds, intent.stagePick) ?? missingId(intent.seed);
    let metricIds = picksFrom(METRIC_POOL, intent.metricPicks);
    switch (faultMode(intent, 3)) {
      case 0:
        id = pickFrom(snapshotIds(snapshot), intent.stagePick) ?? id; // DUPLICATE_ID
        break;
      case 1:
        stageId = missingId(intent.seed); // NOT_FOUND
        break;
      case 2: {
        const twice = metricPoolId(intent.stagePick);
        metricIds = [twice, twice]; // INVALID_COMMAND: ids act as a set
        break;
      }
    }
    return {
      type: 'addOutcome',
      outcome: { id, stageId, level: intent.level, statement: intent.text, metricIds },
    };
  },
};

const removeOutcomeSpec: IntentSpec<'removeOutcome'> = {
  weight: 1,
  arbitrary: fc.record({
    type: fc.constant('removeOutcome'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
  }),
  toCommand(snapshot, intent) {
    const outcome = pickFrom(outcomesById(snapshot), intent.pick);
    const outcomeId =
      faultMode(intent, 1) === 0 || outcome === undefined ? missingId(intent.seed) : outcome.id;
    return { type: 'removeOutcome', outcomeId };
  },
};

const attachMetricSpec: IntentSpec<'attachMetric'> = {
  weight: 2,
  arbitrary: fc.record({
    type: fc.constant('attachMetric'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
    metricPick: arbPick,
    index: arbPick,
    withIndex: fc.boolean(),
  }),
  toCommand(snapshot, intent) {
    const mode = faultMode(intent, 4);
    const outcome = pickFrom(outcomesById(snapshot), intent.pick);
    if (mode === 0 || outcome === undefined) {
      return {
        type: 'attachMetric',
        outcomeId: missingId(intent.seed), // NOT_FOUND
        metricId: metricPoolId(intent.metricPick),
      };
    }
    const free = METRIC_POOL.filter((id) => !outcome.metricIds.includes(id));
    let metricId = pickFrom(free, intent.metricPick) ?? metricPoolId(intent.metricPick);
    if (mode === 1) {
      metricId = pickFrom(outcome.metricIds, intent.metricPick) ?? metricId; // ALREADY_ATTACHED
    }
    const count = outcome.metricIds.length;
    let index = intent.index % (count + 1);
    if (mode === 2) {
      index = count + 1 + (intent.index % 3); // INVALID_POSITION
    } else if (mode === 3) {
      index = -1; // INVALID_COMMAND
    }
    const withIndex = intent.withIndex || mode === 2 || mode === 3;
    return {
      type: 'attachMetric',
      outcomeId: outcome.id,
      metricId,
      ...(withIndex ? { index } : {}),
    };
  },
};

const detachMetricSpec: IntentSpec<'detachMetric'> = {
  weight: 1,
  arbitrary: fc.record({
    type: fc.constant('detachMetric'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
    metricPick: arbPick,
  }),
  toCommand(snapshot, intent) {
    const mode = faultMode(intent, 2);
    const outcomes = outcomesById(snapshot);
    const outcome =
      pickFrom(
        outcomes.filter((candidate) => candidate.metricIds.length > 0),
        intent.pick,
      ) ?? pickFrom(outcomes, intent.pick);
    if (mode === 0 || outcome === undefined) {
      return {
        type: 'detachMetric',
        outcomeId: missingId(intent.seed), // NOT_FOUND
        metricId: metricPoolId(intent.metricPick),
      };
    }
    const metricId =
      mode === 1
        ? missingId(intent.seed) // NOT_ATTACHED
        : (pickFrom(outcome.metricIds, intent.metricPick) ?? metricPoolId(intent.metricPick));
    return { type: 'detachMetric', outcomeId: outcome.id, metricId };
  },
};

const verifyElementSpec: IntentSpec<'verifyElement'> = {
  weight: 2,
  arbitrary: fc.record({
    type: fc.constant('verifyElement'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
    verifier: arbVerifier,
    day: arbDay,
    same: arbSame,
  }),
  toCommand(snapshot, intent) {
    const mode = faultMode(intent, 2);
    const element = pickFrom(elementsById(snapshot), intent.pick);
    if (mode === 0 || element === undefined) {
      return {
        type: 'verifyElement',
        elementId: missingId(intent.seed),
        freshness: fixedFreshness,
      };
    }
    let freshness = intent.same
      ? element.freshness
      : freshnessOf(intent.verifier, intent.day, intent.seed);
    if (mode === 1) {
      freshness = { ...freshness, verifiedAt: 'yesterday' }; // INVALID_COMMAND
    }
    return { type: 'verifyElement', elementId: element.id, freshness };
  },
};

const bindAgentSpec: IntentSpec<'bindAgent'> = {
  weight: 2,
  arbitrary: fc.record({
    type: fc.constant('bindAgent'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
    authority: arbAuthority,
    name: arbText,
    role: arbText,
    escalatesTo: arbText,
    same: arbSame,
  }),
  toCommand(snapshot, intent) {
    const mode = faultMode(intent, 2);
    const element = pickFrom(elementsById(snapshot), intent.pick);
    const fresh: AgentBinding = {
      agentName: nonBlank(intent.name, 'Agent'),
      authority: intent.authority,
      escalatesTo: intent.escalatesTo,
      accountableRole: mode === 1 ? BLANK : nonBlank(intent.role, 'Role'), // 1: INVALID_COMMAND
    };
    if (mode === 0 || element === undefined) {
      return { type: 'bindAgent', elementId: missingId(intent.seed), binding: fresh }; // NOT_FOUND
    }
    const binding = intent.same && mode === undefined ? (element.agent ?? fresh) : fresh;
    return { type: 'bindAgent', elementId: element.id, binding };
  },
};

const unbindAgentSpec: IntentSpec<'unbindAgent'> = {
  weight: 1,
  arbitrary: fc.record({
    type: fc.constant('unbindAgent'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
  }),
  toCommand(snapshot, intent) {
    const mode = faultMode(intent, 3);
    const elements = elementsById(snapshot);
    const candidates =
      mode === 1
        ? elements.filter((element) => element.agent === undefined) // NOT_ATTACHED
        : mode === 2
          ? elements.filter((element) => element.type === 'agentTask') // AGENT_BINDING_REQUIRED
          : elements.filter(
              (element) => element.agent !== undefined && element.type !== 'agentTask',
            );
    const element = pickFrom(candidates, intent.pick) ?? pickFrom(elements, intent.pick);
    const elementId = mode === 0 || element === undefined ? missingId(intent.seed) : element.id;
    return { type: 'unbindAgent', elementId };
  },
};

const setPurposeSpec: IntentSpec<'setPurpose'> = {
  weight: 2,
  arbitrary: fc.record({
    type: fc.constant('setPurpose'),
    seed: arbSeed,
    fault: arbFault,
    identity: arbText,
    intent: arbText,
    operations: arbText,
    same: arbSame,
  }),
  toCommand(snapshot, intent) {
    const { purpose } = snapshot;
    let id = purpose?.id ?? generatedId(intent.seed);
    switch (faultMode(intent, 2)) {
      case 0:
        // DUPLICATE_ID with no purpose yet; PURPOSE_ID_MISMATCH with one.
        id =
          purpose === undefined
            ? (pickFrom(snapshotIds(snapshot), intent.seed) ?? id)
            : generatedId(intent.seed);
        break;
      case 1:
        id = 'not-an-id'; // INVALID_COMMAND
        break;
    }
    const same = intent.same ? purpose : undefined;
    return {
      type: 'setPurpose',
      purpose: {
        id,
        identity: same?.identity ?? intent.identity,
        intent: same?.intent ?? intent.intent,
        operations: same?.operations ?? intent.operations,
      },
    };
  },
};

const clearPurposeSpec: IntentSpec<'clearPurpose'> = {
  weight: 1,
  arbitrary: fc.record({
    type: fc.constant('clearPurpose'),
    seed: arbSeed,
    fault: arbFault,
  }),
  // Takes no payload, so it fails only when the journey has no purpose (NO_PURPOSE).
  toCommand: () => ({ type: 'clearPurpose' }),
};

const addHardLimitSpec: IntentSpec<'addHardLimit'> = {
  weight: 3,
  arbitrary: fc.record({
    type: fc.constant('addHardLimit'),
    seed: arbSeed,
    fault: arbFault,
    text: arbText,
    appliesPicks: arbPicks,
    stale: fc.boolean(),
    index: arbPick,
    withIndex: fc.boolean(),
  }),
  toCommand(snapshot, intent) {
    const mode = faultMode(intent, 3);
    const count = snapshot.purpose?.hardLimits.length ?? 0;
    let id = generatedId(intent.seed);
    let text = nonBlank(intent.text, 'Limit');
    if (mode === 0) {
      id = pickFrom(snapshotIds(snapshot), intent.index) ?? id; // DUPLICATE_ID
    } else if (mode === 2) {
      text = BLANK; // INVALID_COMMAND
    }
    // Hard limits may name stale ids (B10): `stale` adds an id that exists nowhere.
    const targets = [...snapshot.journey.stageIds, ...elementsById(snapshot).map(({ id }) => id)];
    const appliesTo = [
      ...picksFrom(targets, intent.appliesPicks),
      ...(intent.stale ? [missingId(intent.seed)] : []),
    ];
    const index = mode === 1 ? count + 1 + (intent.index % 3) : intent.index % (count + 1); // 1: INVALID_POSITION
    return {
      type: 'addHardLimit',
      hardLimit: { id, text, appliesTo },
      ...(intent.withIndex || mode === 1 ? { index } : {}),
    };
  },
};

const removeHardLimitSpec: IntentSpec<'removeHardLimit'> = {
  weight: 1,
  arbitrary: fc.record({
    type: fc.constant('removeHardLimit'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
  }),
  toCommand(snapshot, intent) {
    const limit = pickFrom(snapshot.purpose?.hardLimits ?? [], intent.pick);
    const hardLimitId =
      faultMode(intent, 1) === 0 || limit === undefined ? missingId(intent.seed) : limit.id;
    return { type: 'removeHardLimit', hardLimitId };
  },
};

// --- Detail specs ------------------------------------------------------------------------------

const addDetailPageSpec: IntentSpec<'addDetailPage'> = {
  weight: 3,
  arbitrary: fc.record({
    type: fc.constant('addDetailPage'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
    index: arbPick,
    withIndex: fc.boolean(),
    kind: arbPageKind,
    title: arbText,
    body: arbText,
    audienceRoles: fc.array(arbText, { maxLength: 3 }),
    refs: fc.array(arbRef, { maxLength: 2 }),
  }),
  toCommand(snapshot, intent) {
    const mode = faultMode(intent, 4);
    let elementId = pickFrom(elementsById(snapshot), intent.pick)?.id ?? missingId(intent.seed);
    let id = generatedId(intent.seed);
    let title = nonBlank(intent.title, 'Page');
    switch (mode) {
      case 0:
        id = pickFrom(snapshotIds(snapshot), intent.pick) ?? id; // DUPLICATE_ID
        break;
      case 1:
        elementId = missingId(intent.seed); // NOT_FOUND
        break;
      case 3:
        title = BLANK; // INVALID_COMMAND
        break;
    }
    const count = snapshot.elements[elementId]?.detailIds?.length ?? 0;
    const index = mode === 2 ? count + 1 + (intent.index % 3) : intent.index % (count + 1); // 2: INVALID_POSITION
    return {
      type: 'addDetailPage',
      page: {
        id,
        elementId,
        kind: intent.kind,
        title,
        body: intent.body,
        audienceRoles: intent.audienceRoles,
        refs: intent.refs.map(refOf),
        freshness: fixedFreshness,
      },
      ...(intent.withIndex || mode === 2 ? { index } : {}),
    };
  },
};

type PagePatch = Extract<Command, { type: 'updateDetailPage' }>['patch'];

const updateDetailPageSpec: IntentSpec<'updateDetailPage'> = {
  weight: 2,
  arbitrary: fc.record({
    type: fc.constant('updateDetailPage'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
    newKind: fc.option(arbPageKind, { nil: undefined }),
    newTitle: fc.option(arbText, { nil: undefined }),
    newBody: fc.option(arbText, { nil: undefined }),
    newAudienceRoles: fc.option(fc.array(arbText, { maxLength: 3 }), { nil: undefined }),
    newRefs: fc.option(fc.array(arbRef, { maxLength: 2 }), { nil: undefined }),
    newVerifier: fc.option(arbVerifier, { nil: undefined }),
    same: arbSame,
    explicitUndefined: fc.boolean(),
  }),
  toCommand(snapshot, intent) {
    const mode = faultMode(intent, 3);
    const page = pickFrom(pagesById(snapshot), intent.pick);
    if (mode === 0 || page === undefined) {
      return {
        type: 'updateDetailPage',
        pageId: missingId(intent.seed), // NOT_FOUND
        patch: { title: 'Missing' },
      };
    }
    if (mode === 1) {
      return { type: 'updateDetailPage', pageId: page.id, patch: {} }; // INVALID_COMMAND
    }
    if (mode === 2) {
      return { type: 'updateDetailPage', pageId: page.id, patch: { title: BLANK } }; // INVALID_COMMAND
    }
    if (intent.same) {
      const { kind, title, body, audienceRoles, refs, freshness } = page;
      return {
        type: 'updateDetailPage',
        pageId: page.id,
        patch: { kind, title, body, audienceRoles, refs, freshness }, // changes nothing
      };
    }
    const patch: PagePatch = {
      ...(intent.explicitUndefined
        ? {
            kind: undefined,
            title: undefined,
            body: undefined,
            audienceRoles: undefined,
            refs: undefined,
            freshness: undefined,
          }
        : {}),
      ...(intent.newKind === undefined ? {} : { kind: intent.newKind }),
      ...(intent.newTitle === undefined ? {} : { title: nonBlank(intent.newTitle, 'Updated') }),
      ...(intent.newBody === undefined ? {} : { body: intent.newBody }),
      ...(intent.newAudienceRoles === undefined ? {} : { audienceRoles: intent.newAudienceRoles }),
      ...(intent.newRefs === undefined ? {} : { refs: intent.newRefs.map(refOf) }),
      ...(intent.newVerifier === undefined
        ? {}
        : { freshness: freshnessOf(intent.newVerifier, intent.pick % 300, intent.seed) }),
    };
    const sets = [
      intent.newKind,
      intent.newTitle,
      intent.newBody,
      intent.newAudienceRoles,
      intent.newRefs,
      intent.newVerifier,
    ].some((value) => value !== undefined);
    return {
      type: 'updateDetailPage',
      pageId: page.id,
      patch: sets ? patch : { title: 'Retitled' },
    };
  },
};

const removeDetailPageSpec: IntentSpec<'removeDetailPage'> = {
  weight: 1,
  arbitrary: fc.record({
    type: fc.constant('removeDetailPage'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
  }),
  toCommand(snapshot, intent) {
    const page = pickFrom(pagesById(snapshot), intent.pick);
    const pageId =
      faultMode(intent, 1) === 0 || page === undefined ? missingId(intent.seed) : page.id;
    return { type: 'removeDetailPage', pageId };
  },
};

const attachChildJourneySpec: IntentSpec<'attachChildJourney'> = {
  weight: 2,
  arbitrary: fc.record({
    type: fc.constant('attachChildJourney'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
    childPick: arbPick,
    same: arbSame,
  }),
  toCommand(snapshot, intent) {
    const mode = faultMode(intent, 3);
    const element = pickFrom(elementsById(snapshot), intent.pick);
    let childJourneyId = childJourneyPoolId(intent.childPick);
    if (mode === 0 || element === undefined) {
      return {
        type: 'attachChildJourney',
        elementId: missingId(intent.seed), // NOT_FOUND
        childJourneyId,
      };
    }
    if (intent.same && element.childJourneyId !== undefined) {
      childJourneyId = element.childJourneyId; // changes nothing
    }
    if (mode === 1) {
      childJourneyId = snapshot.journey.id; // CHILD_JOURNEY_SELF
    } else if (mode === 2) {
      childJourneyId = 'not-an-id'; // INVALID_COMMAND
    }
    return { type: 'attachChildJourney', elementId: element.id, childJourneyId };
  },
};

const detachChildJourneySpec: IntentSpec<'detachChildJourney'> = {
  weight: 1,
  arbitrary: fc.record({
    type: fc.constant('detachChildJourney'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
  }),
  toCommand(snapshot, intent) {
    const mode = faultMode(intent, 2);
    const elements = elementsById(snapshot);
    const candidates = elements.filter((element) =>
      mode === 1 ? element.childJourneyId === undefined : element.childJourneyId !== undefined,
    ); // 1: NOT_ATTACHED
    const element = pickFrom(candidates, intent.pick) ?? pickFrom(elements, intent.pick);
    const elementId = mode === 0 || element === undefined ? missingId(intent.seed) : element.id;
    return { type: 'detachChildJourney', elementId };
  },
};

// --- Source specs (D38) -------------------------------------------------------------------------

const addSourceSpec: IntentSpec<'addSource'> = {
  weight: 3,
  arbitrary: fc.record({
    type: fc.constant('addSource'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
    index: arbPick,
    withIndex: fc.boolean(),
    source: arbSource,
  }),
  toCommand(snapshot, intent) {
    const mode = faultMode(intent, 5);
    const element = pickFrom(elementsById(snapshot), intent.pick);
    const elementId = mode === 0 || element === undefined ? missingId(intent.seed) : element.id; // 0: NOT_FOUND
    let source = sourceOf(intent.source, generatedSourceId(intent.seed), intent.seed);
    switch (mode) {
      case 1:
        source = { ...source, id: pickFrom(sourcesById(snapshot), intent.pick)?.id ?? source.id }; // DUPLICATE_ID
        break;
      case 3:
        source = { ...source, label: TWO_LINES }; // INVALID_COMMAND
        break;
      case 4:
        source = { ...source, system: BLANK }; // INVALID_COMMAND
        break;
    }
    const count = element?.sources?.length ?? 0;
    const index = mode === 2 ? count + 1 + (intent.index % 3) : intent.index % (count + 1); // 2: INVALID_POSITION
    return {
      type: 'addSource',
      elementId,
      source,
      ...(intent.withIndex || mode === 2 ? { index } : {}),
    };
  },
};

type SourcePatch = Extract<Command, { type: 'updateSource' }>['patch'];

const updateSourceSpec: IntentSpec<'updateSource'> = {
  weight: 2,
  arbitrary: fc.record({
    type: fc.constant('updateSource'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
    newLabel: fc.option(arbText, { nil: undefined }),
    newUrl: fc.option(fc.option(arbText, { nil: null }), { nil: undefined }),
    newSystem: fc.option(fc.option(arbText, { nil: null }), { nil: undefined }),
    newVerifier: fc.option(arbVerifier, { nil: undefined }),
    day: arbDay,
    same: arbSame,
    explicitUndefined: fc.boolean(),
  }),
  toCommand(snapshot, intent) {
    const mode = faultMode(intent, 3);
    const source = pickFrom(sourcesById(snapshot), intent.pick);
    if (mode === 0 || source === undefined) {
      return {
        type: 'updateSource',
        sourceId: missingId(intent.seed), // NOT_FOUND
        patch: { label: 'Missing' },
      };
    }
    if (mode === 1) {
      return { type: 'updateSource', sourceId: source.id, patch: {} }; // INVALID_COMMAND
    }
    if (mode === 2) {
      return { type: 'updateSource', sourceId: source.id, patch: { label: TWO_LINES } }; // INVALID_COMMAND
    }
    if (intent.same) {
      const { label, url, system, freshness } = source;
      return {
        type: 'updateSource',
        sourceId: source.id,
        patch: { label, url: url ?? null, system: system ?? null, freshness }, // changes nothing
      };
    }
    const { newLabel, newUrl, newSystem, newVerifier } = intent;
    const patch: SourcePatch = {
      ...(intent.explicitUndefined
        ? { label: undefined, url: undefined, system: undefined, freshness: undefined }
        : {}),
      ...(newLabel === undefined ? {} : { label: oneLine(newLabel, 'Relabelled') }),
      ...(newUrl === undefined
        ? {}
        : { url: newUrl === null ? null : nonBlank(newUrl, 'https://example.org/new') }),
      ...(newSystem === undefined
        ? {}
        : { system: newSystem === null ? null : oneLine(newSystem, 'Notion') }),
      ...(newVerifier === undefined
        ? {}
        : { freshness: freshnessOf(newVerifier, intent.day, intent.seed) }),
    };
    const sets = [newLabel, newUrl, newSystem, newVerifier].some((value) => value !== undefined);
    return {
      type: 'updateSource',
      sourceId: source.id,
      patch: sets ? patch : { label: 'Relabelled' },
    };
  },
};

const removeSourceSpec: IntentSpec<'removeSource'> = {
  weight: 1,
  arbitrary: fc.record({
    type: fc.constant('removeSource'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
  }),
  toCommand(snapshot, intent) {
    const source = pickFrom(sourcesById(snapshot), intent.pick);
    const sourceId =
      faultMode(intent, 1) === 0 || source === undefined ? missingId(intent.seed) : source.id;
    return { type: 'removeSource', sourceId };
  },
};

// --- Touchpoint and cast specs (M8) ------------------------------------------------------------

const addTouchpointSpec: IntentSpec<'addTouchpoint'> = {
  weight: 3,
  arbitrary: fc.record({
    type: fc.constant('addTouchpoint'),
    seed: arbSeed,
    fault: arbFault,
    namePick: arbPick,
    casePick: arbPick,
    kind: arbTouchpointKind,
    description: arbPresence,
    ownerRole: arbPresence,
    text: arbText,
  }),
  toCommand(snapshot, intent) {
    let id = generatedId(intent.seed);
    let name = freeTouchpointName(snapshot, intent.namePick, intent.casePick);
    switch (faultMode(intent, 4)) {
      case 0:
        id = pickFrom(snapshotIds(snapshot), intent.namePick) ?? id; // DUPLICATE_ID
        break;
      case 1: {
        // DUPLICATE_NAME: a name the registry has, in another case; with none, a schema error.
        const taken = pickFrom(touchpointsById(snapshot), intent.namePick);
        name = taken === undefined ? TWO_LINES : inCase(taken.name, intent.casePick + 1);
        break;
      }
      case 2:
        name = BLANK; // INVALID_COMMAND
        break;
      case 3:
        name = 'n'.repeat(81); // INVALID_COMMAND: at most 80 characters
        break;
    }
    return {
      type: 'addTouchpoint',
      touchpoint: {
        id,
        name,
        kind: intent.kind,
        ...optionalField('description', intent.description, nonBlank(intent.text, 'What it is')),
        ...optionalField('ownerRole', intent.ownerRole, oneLine(intent.text, 'Ward clerk')),
      },
    };
  },
};

type TouchpointPatch = Extract<Command, { type: 'updateTouchpoint' }>['patch'];

const updateTouchpointSpec: IntentSpec<'updateTouchpoint'> = {
  weight: 2,
  arbitrary: fc.record({
    type: fc.constant('updateTouchpoint'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
    newNamePick: fc.option(arbPick, { nil: undefined }),
    casePick: arbPick,
    newKind: fc.option(arbTouchpointKind, { nil: undefined }),
    newDescription: fc.option(fc.option(arbText, { nil: null }), { nil: undefined }),
    newOwnerRole: fc.option(fc.option(arbText, { nil: null }), { nil: undefined }),
    same: arbSame,
    explicitUndefined: fc.boolean(),
  }),
  toCommand(snapshot, intent) {
    const mode = faultMode(intent, 3);
    const touchpoints = touchpointsById(snapshot);
    const touchpoint = pickFrom(touchpoints, intent.pick);
    if (mode === 0 || touchpoint === undefined) {
      return {
        type: 'updateTouchpoint',
        touchpointId: missingId(intent.seed), // NOT_FOUND
        patch: { name: 'Missing' },
      };
    }
    if (mode === 1) {
      return { type: 'updateTouchpoint', touchpointId: touchpoint.id, patch: {} }; // INVALID_COMMAND
    }
    if (mode === 2) {
      // DUPLICATE_NAME: another touchpoint's name, in another case; with none, a schema error.
      const other = pickFrom(
        touchpoints.filter(({ id }) => id !== touchpoint.id),
        intent.pick,
      );
      const name = other === undefined ? TWO_LINES : inCase(other.name, intent.casePick);
      return { type: 'updateTouchpoint', touchpointId: touchpoint.id, patch: { name } };
    }
    if (intent.same) {
      const { name, kind, description, ownerRole } = touchpoint;
      return {
        type: 'updateTouchpoint',
        touchpointId: touchpoint.id,
        patch: { name, kind, description: description ?? null, ownerRole: ownerRole ?? null },
      };
    }
    const { newNamePick, newKind, newDescription, newOwnerRole } = intent;
    const patch: TouchpointPatch = {
      ...(intent.explicitUndefined
        ? { name: undefined, kind: undefined, description: undefined, ownerRole: undefined }
        : {}),
      ...(newNamePick === undefined
        ? {}
        : { name: freeTouchpointName(snapshot, newNamePick, intent.casePick, touchpoint.id) }),
      ...(newKind === undefined ? {} : { kind: newKind }),
      ...(newDescription === undefined
        ? {}
        : { description: newDescription === null ? null : nonBlank(newDescription, 'Changed') }),
      ...(newOwnerRole === undefined
        ? {}
        : { ownerRole: newOwnerRole === null ? null : oneLine(newOwnerRole, 'Clerk') }),
    };
    const sets = [newNamePick, newKind, newDescription, newOwnerRole].some((v) => v !== undefined);
    return {
      type: 'updateTouchpoint',
      touchpointId: touchpoint.id,
      patch: sets ? patch : { name: inCase(touchpoint.name, intent.casePick + 1) },
    };
  },
};

const removeTouchpointSpec: IntentSpec<'removeTouchpoint'> = {
  weight: 2,
  arbitrary: fc.record({
    type: fc.constant('removeTouchpoint'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
  }),
  toCommand(snapshot, intent) {
    const mode = faultMode(intent, 2);
    const touchpoints = touchpointsById(snapshot);
    const placed = (touchpoint: Touchpoint): boolean =>
      elementsPlacing(snapshot, touchpoint.id).length > 0;
    // Valid: one that no step places, when there is one. 1: one that a step places (IN_USE).
    const candidates = touchpoints.filter((touchpoint) => placed(touchpoint) === (mode === 1));
    const touchpoint = pickFrom(candidates, intent.pick) ?? pickFrom(touchpoints, intent.pick);
    const touchpointId =
      mode === 0 || touchpoint === undefined ? missingId(intent.seed) : touchpoint.id; // 0: NOT_FOUND
    return { type: 'removeTouchpoint', touchpointId };
  },
};

const addCastMemberSpec: IntentSpec<'addCastMember'> = {
  weight: 3,
  arbitrary: fc.record({
    type: fc.constant('addCastMember'),
    seed: arbSeed,
    fault: arbFault,
    namePick: arbPick,
    rolePick: arbPick,
    look: arbPick,
  }),
  toCommand(snapshot, intent) {
    let id = generatedId(intent.seed);
    let role: string = CAST_ROLES[intent.rolePick % CAST_ROLES.length] ?? 'Older person';
    let look = lookOf(intent.look);
    switch (faultMode(intent, 3)) {
      case 0:
        id = pickFrom(snapshotIds(snapshot), intent.namePick) ?? id; // DUPLICATE_ID
        break;
      case 1:
        role = BLANK; // INVALID_COMMAND
        break;
      case 2:
        look = OVERSIZED_LOOK; // INVALID_COMMAND
        break;
    }
    return {
      type: 'addCastMember',
      member: {
        id,
        name: CAST_NAMES[intent.namePick % CAST_NAMES.length] ?? 'Grace',
        role,
        look,
      },
    };
  },
};

const updateCastMemberSpec: IntentSpec<'updateCastMember'> = {
  weight: 1,
  arbitrary: fc.record({
    type: fc.constant('updateCastMember'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
    newNamePick: fc.option(arbPick, { nil: undefined }),
    newRolePick: fc.option(arbPick, { nil: undefined }),
    newLook: fc.option(arbPick, { nil: undefined }),
    same: arbSame,
  }),
  toCommand(snapshot, intent) {
    const mode = faultMode(intent, 2);
    const member = pickFrom(castById(snapshot), intent.pick);
    if (mode === 0 || member === undefined) {
      return {
        type: 'updateCastMember',
        memberId: missingId(intent.seed), // NOT_FOUND
        patch: { name: 'Missing' },
      };
    }
    if (mode === 1) {
      return { type: 'updateCastMember', memberId: member.id, patch: {} }; // INVALID_COMMAND
    }
    if (intent.same) {
      const { name, role, look } = member;
      return { type: 'updateCastMember', memberId: member.id, patch: { name, role, look } };
    }
    const { newNamePick, newRolePick, newLook } = intent;
    const patch = {
      ...(newNamePick === undefined
        ? {}
        : { name: CAST_NAMES[newNamePick % CAST_NAMES.length] ?? 'Sam' }),
      ...(newRolePick === undefined
        ? {}
        : { role: CAST_ROLES[newRolePick % CAST_ROLES.length] ?? 'Link worker' }),
      ...(newLook === undefined ? {} : { look: lookOf(newLook) }),
    };
    return {
      type: 'updateCastMember',
      memberId: member.id,
      patch: Object.keys(patch).length === 0 ? { look: lookOf(intent.seed) } : patch,
    };
  },
};

const removeCastMemberSpec: IntentSpec<'removeCastMember'> = {
  weight: 2,
  arbitrary: fc.record({
    type: fc.constant('removeCastMember'),
    seed: arbSeed,
    fault: arbFault,
    pick: arbPick,
  }),
  toCommand(snapshot, intent) {
    const mode = faultMode(intent, 2);
    const cast = castById(snapshot);
    const pictured = (member: CastMember): boolean =>
      elementsPicturing(snapshot, member.id).length > 0;
    // Valid: someone in no picture, when there is one. 1: someone in a picture (IN_USE).
    const candidates = cast.filter((member) => pictured(member) === (mode === 1));
    const member = pickFrom(candidates, intent.pick) ?? pickFrom(cast, intent.pick);
    const memberId = mode === 0 || member === undefined ? missingId(intent.seed) : member.id; // 0: NOT_FOUND
    return { type: 'removeCastMember', memberId };
  },
};

// --- The registry ------------------------------------------------------------------------------

/** Every intent type's spec. Add an entry here for each new command type. */
export const INTENT_SPECS: { [T in IntentType]: IntentSpec<T> } = {
  addStage: addStageSpec,
  renameStage: renameStageSpec,
  moveStage: moveStageSpec,
  removeStage: removeStageSpec,
  addLane: addLaneSpec,
  moveLane: moveLaneSpec,
  removeLane: removeLaneSpec,
  addElement: addElementSpec,
  updateElement: updateElementSpec,
  moveElement: moveElementSpec,
  removeElement: removeElementSpec,
  linkElements: linkElementsSpec,
  unlinkElements: unlinkElementsSpec,
  setIntendedOutcome: setIntendedOutcomeSpec,
  addOutcome: addOutcomeSpec,
  removeOutcome: removeOutcomeSpec,
  attachMetric: attachMetricSpec,
  detachMetric: detachMetricSpec,
  verifyElement: verifyElementSpec,
  bindAgent: bindAgentSpec,
  unbindAgent: unbindAgentSpec,
  setPurpose: setPurposeSpec,
  clearPurpose: clearPurposeSpec,
  addHardLimit: addHardLimitSpec,
  removeHardLimit: removeHardLimitSpec,
  addDetailPage: addDetailPageSpec,
  updateDetailPage: updateDetailPageSpec,
  removeDetailPage: removeDetailPageSpec,
  attachChildJourney: attachChildJourneySpec,
  detachChildJourney: detachChildJourneySpec,
  addSource: addSourceSpec,
  updateSource: updateSourceSpec,
  removeSource: removeSourceSpec,
  addTouchpoint: addTouchpointSpec,
  updateTouchpoint: updateTouchpointSpec,
  removeTouchpoint: removeTouchpointSpec,
  addCastMember: addCastMemberSpec,
  updateCastMember: updateCastMemberSpec,
  removeCastMember: removeCastMemberSpec,
};

/** Every intent type: one per blueprint command. */
export const INTENT_TYPES = Object.keys(INTENT_SPECS) as IntentType[];

/** The intent arbitrary for one command type. */
export function arbIntentOf<T extends IntentType>(type: T): fc.Arbitrary<IntentOf<T>> {
  return INTENT_SPECS[type].arbitrary;
}

function weightedIntents(types: readonly IntentType[]): fc.Arbitrary<Intent> {
  return fc.oneof(
    ...types.map((type) => ({
      arbitrary: INTENT_SPECS[type].arbitrary as fc.Arbitrary<Intent>,
      weight: INTENT_SPECS[type].weight,
    })),
  );
}

/** Any intent, drawn by each spec's weight. */
export const arbIntent: fc.Arbitrary<Intent> = weightedIntents(INTENT_TYPES);

export interface IntentsOptions {
  /** Fewest intents in a sequence. Default 0. */
  minLength?: number;
  /** Most intents in a sequence. Default 60. */
  maxLength?: number;
  /** Only draw these command types. Default: all of INTENT_TYPES. */
  types?: readonly IntentType[];
}

/**
 * A sequence of intents. Each intent's `seed` is restamped with its position, so every id a run
 * makes is unique. Lengths spread over the whole range up to `maxLength`, not only small ones.
 */
export function arbIntents(options: IntentsOptions = {}): fc.Arbitrary<Intent[]> {
  const { minLength = 0, maxLength = 60, types = INTENT_TYPES } = options;
  return fc
    .array(weightedIntents(types), { minLength, maxLength, size: 'max' })
    .map((intents) => intents.map((intent, index) => ({ ...intent, seed: index })));
}

function toCommandOf<T extends IntentType>(
  type: T,
  snapshot: JourneySnapshot,
  intent: IntentOf<T>,
): Command {
  return INTENT_SPECS[type].toCommand(snapshot, intent);
}

/** Turns an intent into a concrete command against the current snapshot. Pure. */
export function intentToCommand(snapshot: JourneySnapshot, intent: Intent): Command {
  return toCommandOf(intent.type, snapshot, intent);
}

/** One step of a run: what was sent, what came back, and the snapshot before and after. */
export interface IntentStep {
  intent: Intent;
  command: Command;
  result: ApplyResult;
  before: JourneySnapshot;
  after: JourneySnapshot;
}

/**
 * Folds intents through `apply`, starting from `start`. Every input to `apply` (the snapshot,
 * the command and the actor) is deep-frozen first, so a handler that mutates its input throws.
 * A failed step leaves the snapshot as it was.
 */
export function runIntents(
  start: JourneySnapshot,
  intents: readonly Intent[],
  actor: Actor,
): IntentStep[] {
  const frozenActor = deepFreeze(actor);
  let current = deepFreeze(start);
  return intents.map((intent) => {
    const command = deepFreeze(intentToCommand(current, intent));
    const result = deepFreeze(apply(current, command, frozenActor));
    const before = current;
    const after = result.ok ? result.snapshot : current;
    current = after;
    return { intent, command, result, before, after };
  });
}
