import { describeEntity, fail, notFound } from '../errors.js';
import type { Failure } from '../errors.js';
import { daysSinceVerified, isStale } from '../freshness.js';
import { journeyHealth, metricHealth } from '../health.js';
import type { HealthStatus } from '../health.js';
import {
  canonical,
  comparePositions,
  findTouchpoint,
  linksTouching,
  orderedCast,
  orderedTouchpoints,
  sortById,
} from '../snapshot.js';
import type {
  AgentBinding,
  CastMember,
  CommandError,
  DetailPage,
  Element,
  ElementType,
  Evidence,
  Feeling,
  Freshness,
  Id,
  JourneyRecords,
  JourneySnapshot,
  JourneyState,
  LaneKind,
  Link,
  Metric,
  Outcome,
  Picture,
  Service,
  Source,
  Stage,
  StepStatus,
  Touchpoint,
  WorkspaceState,
} from '../types.js';

// Context for Claude (docs/MCP-CONTRACT.md section 3.6): the workspace as plain JSON for the MCP
// tools `get_blueprint_context`, `get_element_detail` and `list_journeys`. Ids come with names,
// so Claude can both refer to things and read them.
//
// Everything here is pure. It reads no clock (`now` comes in), does no I/O and never changes its
// inputs. Each result goes through `canonical`, which copies it deeply and drops any key holding
// `undefined`, so a result is plain JSON that shares nothing with the workspace, and an optional
// field that has no value is absent rather than `undefined`.
//
// Stale references (docs/MODEL-CONTRACT.md section 5) are skipped, never errors: a metric id that
// matches no record, evidence attached to something that has gone, and a child journey that
// doesn't exist add nothing to a list that resolves them. Lists that echo a stored field, such as
// an outcome's `metricIds` or a hard limit's `appliesTo`, show it as stored.

// --- Types: the focus and the input ------------------------------------------------------------

/** How much `blueprintContext` returns. Each depth holds everything the one before it does. */
export type ContextDepth = 0 | 1 | 2 | 3 | 4;

/** What to narrow the context to. A `service` focus only means something at depth 0. */
export type ContextFocus = { kind: 'service' | 'journey' | 'stage' | 'lane' | 'element'; id: Id };

/** What `blueprintContext` takes besides the workspace and the time. */
export interface BlueprintContextInput {
  depth: ContextDepth;
  /** The journey to describe. Needed at depths 1 to 4 unless the focus implies one. */
  journeyId?: Id;
  focus?: ContextFocus;
}

// --- Types: journeys and services (journeyList and depth 0) ------------------------------------

/** The element in another journey that opens this journey as its child. */
export interface ChildOf {
  journeyId: Id;
  elementId: Id;
  elementTitle: string;
}

/** One journey in `journeyList`. */
export interface JourneyListEntry {
  id: Id;
  name: string;
  stageCount: number;
  laneCount: number;
  elementCount: number;
  /** From the `pending` counts the caller passes in; 0 when missing. */
  pendingSuggestions: number;
  childOf?: ChildOf;
}

/** One service in `journeyList`. */
export interface JourneyListService {
  id: Id;
  name: string;
  audience: string;
  journeys: JourneyListEntry[];
}

/** What `journeyList` returns: services by name, each with its journeys. */
export interface JourneyList {
  services: JourneyListService[];
}

/** A stage by name only, for the overviews. */
export interface StageRef {
  id: Id;
  name: string;
}

/**
 * One journey at depth 0: its `journeyList` entry without the pending count (which only
 * `list_journeys` knows), its stages by name, and its health.
 */
export interface ServicesContextJourney extends Omit<JourneyListEntry, 'pendingSuggestions'> {
  stages: StageRef[];
  health: HealthStatus;
}

/** One service at depth 0. */
export interface ServicesContextService {
  id: Id;
  name: string;
  audience: string;
  journeys: ServicesContextJourney[];
}

// --- Types: a journey at depths 1 to 4 ---------------------------------------------------------

/**
 * The journey a context describes, with its touchpoint registry and its cast (M8, VISUAL-CONTRACT
 * 2.5), each by id, `[]` when it has none. A cast member's look is the kit's (`get_picture_kit`).
 */
export interface ContextJourney {
  id: Id;
  serviceId: Id;
  name: string;
  touchpoints: Touchpoint[];
  cast: ContextCastMember[];
}

/** A person in the journey's pictures, by name and role. */
export type ContextCastMember = Pick<CastMember, 'id' | 'name' | 'role'>;

export interface ContextStage {
  id: Id;
  name: string;
  order: number;
  intendedOutcome: string;
}

export interface ContextLane {
  id: Id;
  name: string;
  kind: LaneKind;
  order: number;
}

export interface ContextLink {
  id: Id;
  kind: Link['kind'];
  from: Id;
  to: Id;
  fromTitle: string;
  toTitle: string;
}

/** An element at depth 1. */
export interface ContextElement1 {
  id: Id;
  title: string;
  type: ElementType;
  stageId: Id;
  laneId: Id;
  slot: number;
}

/** When something was last verified, and how many whole days ago that is. */
export interface ContextFreshness {
  verifiedAt: Freshness['verifiedAt'];
  verifiedBy: Freshness['verifiedBy'];
  days: number;
}

/**
 * An element at depth 2: depth 1 and who owns it, its agent, freshness and what it opens; and
 * from M8 its picture (what kind and what it shows), the person's feeling, its status (`live`
 * when it has none), when it is planned for, and the names of the touchpoints it places, in
 * order (`[]` when none).
 */
export interface ContextElement2 extends ContextElement1 {
  ownerRole?: string;
  agent?: AgentBinding;
  freshness: ContextFreshness;
  childJourneyId?: Id;
  detailCount: number;
  picture?: Pick<Picture, 'kind' | 'description'>;
  feeling?: Feeling;
  status: StepStatus;
  plannedFor?: string;
  touchpoints: string[];
}

export interface ContextEvidence {
  id: Id;
  strength: Evidence['strength'];
  summary: string;
  source: string;
  addedAt: string;
  addedBy: Evidence['addedBy'];
}

/**
 * One source of a step (CONTEXT-CONTRACT 2.4): where it is written down and when someone last
 * checked it. `stale` is `isStale` for that check: more than 90 days before `now`.
 */
export interface ContextSource {
  id: Id;
  label: string;
  url?: string;
  system?: string;
  freshness: ContextFreshness;
  stale: boolean;
}

/**
 * An element at depth 3: depth 2, its description, the evidence attached to it and its sources
 * (`[]` when it has none), in the order shown.
 */
export interface ContextElement3 extends ContextElement2 {
  description?: string;
  evidence: ContextEvidence[];
  sources: ContextSource[];
}

export interface ContextOutcome {
  id: Id;
  stageId: Id;
  level: Outcome['level'];
  statement: string;
  /** As stored: it may name metrics that are no longer in the records. */
  metricIds: Id[];
}

export interface ContextPurpose {
  identity: string;
  intent: string;
  operations: string;
  hardLimits: { id: Id; text: string; appliesTo: Id[] }[];
}

export interface ContextMetric {
  id: Id;
  name: string;
  unit: string;
  synthetic: boolean;
  threshold?: Metric['threshold'];
  /** The latest point of the series; absent when the series is empty. */
  latest?: { at: string; value: number };
  health: HealthStatus;
}

export interface ContextDetailPage {
  id: Id;
  elementId: Id;
  kind: DetailPage['kind'];
  title: string;
  body: string;
  audienceRoles: string[];
  refs: DetailPage['refs'];
}

/** The journey an element opens, in brief. */
export interface ContextChildJourney {
  elementId: Id;
  journeyId: Id;
  name: string;
  stageCount: number;
  elementCount: number;
}

/** What every journey context holds: the frame Claude writes into, narrowed only in elements. */
interface JourneyFrame {
  version: 'draft';
  /** The focus as given; absent when none was. */
  focus?: ContextFocus;
  journey: ContextJourney;
  stages: ContextStage[];
  lanes: ContextLane[];
  links: ContextLink[];
}

/** Depth 0: every service with its journeys. */
export interface ServicesContext {
  depth: 0;
  services: ServicesContextService[];
}

/** Depth 1: the journey's frame and its elements, with the links that join them. */
export interface JourneyContext1 extends JourneyFrame {
  depth: 1;
  elements: ContextElement1[];
}

/** Depth 2: owners, agents and freshness, with the outcomes and the purpose. */
export interface JourneyContext2 extends JourneyFrame {
  depth: 2;
  elements: ContextElement2[];
  outcomes: ContextOutcome[];
  purpose?: ContextPurpose;
}

/** Depth 3: descriptions and evidence, with the metrics the outcomes name. */
export interface JourneyContext3 extends JourneyFrame {
  depth: 3;
  elements: ContextElement3[];
  outcomes: ContextOutcome[];
  purpose?: ContextPurpose;
  metrics: ContextMetric[];
}

/** Depth 4: detail pages and the child journeys the elements open. */
export interface JourneyContext4 extends JourneyFrame {
  depth: 4;
  elements: ContextElement3[];
  outcomes: ContextOutcome[];
  purpose?: ContextPurpose;
  metrics: ContextMetric[];
  detailPages: ContextDetailPage[];
  childJourneys: ContextChildJourney[];
}

/** What `blueprintContext` returns, by depth. */
export type BlueprintContext =
  ServicesContext | JourneyContext1 | JourneyContext2 | JourneyContext3 | JourneyContext4;

export type BlueprintContextResult =
  { ok: true; context: BlueprintContext } | { ok: false; error: CommandError };

// --- Types: one element ------------------------------------------------------------------------

/** What `elementDetail` returns. */
export interface ElementDetail {
  journeyId: Id;
  element: Pick<Element, 'id' | 'title' | 'type' | 'stageId' | 'laneId'>;
  detailPages: ContextDetailPage[];
  /** The journey the element opens; absent when it opens none, or that journey doesn't exist. */
  childJourney?: { id: Id; name: string; stages: StageRef[]; elementCount: number };
}

export type ElementDetailResult =
  { ok: true; detail: ElementDetail } | { ok: false; error: CommandError };

// --- journeyList -------------------------------------------------------------------------------

/**
 * Every service with its journeys. Services are by name (then id); a service's journeys follow
 * its `journeyIds`, skipping ids that name no journey. `pending` maps a journey id to the number
 * of suggestions waiting for it.
 */
export function journeyList(state: WorkspaceState, pending: Record<Id, number> = {}): JourneyList {
  const parents = parentIndex(state);
  return canonical({
    services: sortedServices(state).map((service) =>
      serviceWith(service, state, (journey) => listEntry(journey, pending, parents)),
    ),
  });
}

// --- elementDetail -----------------------------------------------------------------------------

/**
 * One element with its detail pages and the journey it opens, found in whichever journey holds
 * it. An id that names no element is `NOT_FOUND`.
 */
export function elementDetail(state: WorkspaceState, elementId: Id): ElementDetailResult {
  for (const journeyId of Object.keys(state.journeys).toSorted(compareText)) {
    const draft = state.journeys[journeyId]?.draft;
    const element = draft === undefined ? undefined : lookup(draft.elements, elementId);
    if (draft === undefined || element === undefined) {
      continue;
    }
    const child = childJourneyState(state, element);
    return {
      ok: true,
      detail: canonical({
        journeyId: draft.journey.id,
        element: {
          id: element.id,
          title: element.title,
          type: element.type,
          stageId: element.stageId,
          laneId: element.laneId,
        },
        detailPages: sortById(
          Object.values(draft.detailPages).filter((page) => page.elementId === element.id),
        ).map(detailPageView),
        childJourney:
          child === undefined
            ? undefined
            : {
                id: child.draft.journey.id,
                name: child.draft.journey.name,
                stages: stageRefs(child.draft),
                elementCount: Object.keys(child.draft.elements).length,
              },
      }),
    };
  }
  return notFound('element', elementId);
}

// --- blueprintContext --------------------------------------------------------------------------

/**
 * The blueprint of one journey (depths 1 to 4), or the list of services with their stages and
 * health (depth 0). Depths are cumulative. `focus` narrows the elements and what follows from
 * them; stages and lanes are always all listed. `now` is the time freshness is counted to.
 */
export function blueprintContext(
  state: WorkspaceState,
  input: BlueprintContextInput,
  now: string,
): BlueprintContextResult {
  if (input.depth === 0) {
    return servicesContext(state, input.focus);
  }
  const resolved = resolveJourney(state, input);
  if (!resolved.ok) {
    return resolved;
  }
  const { draft, records } = resolved.journey;
  const { focus } = input;

  const elements = includedElements(draft, focus);
  const frame: JourneyFrame = {
    version: 'draft',
    ...(focus === undefined ? {} : { focus: { kind: focus.kind, id: focus.id } }),
    journey: {
      id: draft.journey.id,
      serviceId: draft.journey.serviceId,
      name: draft.journey.name,
      touchpoints: orderedTouchpoints(draft),
      cast: orderedCast(draft).map(({ id, name, role }) => ({ id, name, role })),
    },
    stages: orderedStages(draft).map((stage) => ({
      id: stage.id,
      name: stage.name,
      order: stage.order,
      intendedOutcome: stage.intendedOutcome,
    })),
    lanes: Object.values(draft.lanes)
      .toSorted((a, b) => a.order - b.order || compareText(a.id, b.id))
      .map((lane) => ({ id: lane.id, name: lane.name, kind: lane.kind, order: lane.order })),
    links: linkViews(draft, elements),
  };

  if (input.depth === 1) {
    return done({ ...frame, depth: 1, elements: elements.map(element1) });
  }

  const outcomes = includedOutcomes(draft, focus, elements);
  const meaning = { outcomes: outcomes.map(outcomeView), purpose: purposeView(draft) };
  const pageCounts = countBy(Object.values(draft.detailPages), (page) => page.elementId);
  if (input.depth === 2) {
    return done({
      ...frame,
      depth: 2,
      elements: elements.map((element) => element2(draft, element, now, pageCounts)),
      ...meaning,
    });
  }

  const evidence = evidenceByElement(records);
  const elements3 = elements.map((element): ContextElement3 => ({
    ...element2(draft, element, now, pageCounts),
    description: element.description,
    evidence: (evidence.get(element.id) ?? []).map(evidenceView),
    sources: (element.sources ?? []).map((source) => sourceView(source, now)),
  }));
  const metrics = metricViews(records, outcomes);
  if (input.depth === 3) {
    return done({ ...frame, depth: 3, elements: elements3, ...meaning, metrics });
  }

  const elementIds = new Set(elements.map((element) => element.id));
  return done({
    ...frame,
    depth: 4,
    elements: elements3,
    ...meaning,
    metrics,
    detailPages: sortById(
      Object.values(draft.detailPages).filter((page) => elementIds.has(page.elementId)),
    ).map(detailPageView),
    childJourneys: elements.flatMap((element): ContextChildJourney[] => {
      const child = childJourneyState(state, element);
      return child === undefined
        ? []
        : [
            {
              elementId: element.id,
              journeyId: child.draft.journey.id,
              name: child.draft.journey.name,
              stageCount: Object.keys(child.draft.stages).length,
              elementCount: Object.keys(child.draft.elements).length,
            },
          ];
    }),
  });
}

function done(context: BlueprintContext): BlueprintContextResult {
  return { ok: true, context: canonical(context) };
}

/** Depth 0. A `service` focus keeps that service only; any other focus and `journeyId` are ignored. */
function servicesContext(
  state: WorkspaceState,
  focus: ContextFocus | undefined,
): BlueprintContextResult {
  let services = sortedServices(state);
  if (focus?.kind === 'service') {
    const service = lookup(state.services, focus.id);
    if (service === undefined) {
      return notFound('service', focus.id);
    }
    services = [service];
  }
  const parents = parentIndex(state);
  return done({
    depth: 0,
    services: services.map((service) =>
      serviceWith(service, state, (journey): ServicesContextJourney => ({
        ...journeyCounts(journey, parents),
        stages: stageRefs(journey.draft),
        health: journeyHealth(journey.draft, journey.records).status,
      })),
    ),
  });
}

// --- Which journey, and which elements ---------------------------------------------------------

const SAY_WHICH_JOURNEY =
  'Say which journey: give journeyId, or a focus on a journey, stage, lane or element.';
const SERVICE_FOCUS_TOO_DEEP =
  'A focus on a service only works at depth 0. At depths 1 to 4, focus on a journey, stage, lane or element, or leave the focus out.';

type Resolved = { ok: true; journey: JourneyState } | Failure;

/**
 * The journey a depth 1 to 4 context describes: the one the focus implies (the journey itself,
 * or the one that holds the stage, lane or element), else `journeyId`. The two must agree when
 * both are given. When several journeys hold the focused id, the one `journeyId` names wins.
 */
function resolveJourney(state: WorkspaceState, input: BlueprintContextInput): Resolved {
  const { journeyId, focus } = input;
  let given: JourneyState | undefined;
  if (journeyId !== undefined) {
    given = lookup(state.journeys, journeyId);
    if (given === undefined) {
      return notFound('journey', journeyId);
    }
  }

  if (focus === undefined) {
    return given === undefined
      ? fail('INVALID_COMMAND', SAY_WHICH_JOURNEY)
      : { ok: true, journey: given };
  }
  if (focus.kind === 'service') {
    return given === undefined
      ? fail('INVALID_COMMAND', SAY_WHICH_JOURNEY)
      : fail('INVALID_COMMAND', SERVICE_FOCUS_TOO_DEEP);
  }

  const holders = journeysHolding(state, focus.kind, focus.id);
  const first = holders[0];
  if (first === undefined) {
    return notFound(focus.kind, focus.id);
  }
  const holder = given !== undefined && holders.includes(given) ? given : first;
  if (given !== undefined && holder !== given) {
    return fail('INVALID_COMMAND', mismatchMessage(given, holder, focus.kind, focus.id));
  }
  return { ok: true, journey: holder };
}

/** The journeys that hold a journey, stage, lane or element with this id, by journey id. */
function journeysHolding(
  state: WorkspaceState,
  kind: 'journey' | 'stage' | 'lane' | 'element',
  id: Id,
): JourneyState[] {
  if (kind === 'journey') {
    const journey = lookup(state.journeys, id);
    return journey === undefined ? [] : [journey];
  }
  return Object.keys(state.journeys)
    .toSorted(compareText)
    .flatMap((journeyId) => {
      const journey = state.journeys[journeyId];
      return journey !== undefined && holds(journey.draft, kind, id) ? [journey] : [];
    });
}

/** Whether the draft has a stage, lane or element with this id. */
function holds(draft: JourneySnapshot, kind: 'stage' | 'lane' | 'element', id: Id): boolean {
  if (kind === 'stage') return lookup(draft.stages, id) !== undefined;
  if (kind === 'lane') return lookup(draft.lanes, id) !== undefined;
  return lookup(draft.elements, id) !== undefined;
}

/** The INVALID_COMMAND message for a `journeyId` and a focus that sit in different journeys. */
function mismatchMessage(
  given: JourneyState,
  holder: JourneyState,
  kind: 'journey' | 'stage' | 'lane' | 'element',
  id: Id,
): string {
  const named = describeEntity('journey', given.draft.journey.id, given.draft.journey.name);
  const actual = describeEntity('journey', holder.draft.journey.id, holder.draft.journey.name);
  const label =
    kind === 'stage'
      ? holder.draft.stages[id]?.name
      : kind === 'lane'
        ? holder.draft.lanes[id]?.name
        : holder.draft.elements[id]?.title;
  const where =
    kind === 'journey'
      ? `the focus is ${actual}`
      : `the focus (${describeEntity(kind, id, label)}) is in ${actual}`;
  return (
    `The journeyId names ${named}, but ${where}. ` +
    `Use journeyId ${holder.draft.journey.id}, or leave journeyId out.`
  );
}

/** The elements the focus includes, in grid order: stage, then lane, then slot. */
function includedElements(draft: JourneySnapshot, focus: ContextFocus | undefined): Element[] {
  return Object.values(draft.elements)
    .filter((element) => {
      if (focus === undefined) return true;
      if (focus.kind === 'stage') return element.stageId === focus.id;
      if (focus.kind === 'lane') return element.laneId === focus.id;
      if (focus.kind === 'element') return element.id === focus.id;
      return true; // a journey focus takes every element
    })
    .toSorted(comparePositions(draft));
}

/**
 * Every outcome for a journey focus or none; otherwise those of the stages that hold an included
 * element, and always the focused stage's own, even when it holds no elements.
 */
function includedOutcomes(
  draft: JourneySnapshot,
  focus: ContextFocus | undefined,
  elements: readonly Element[],
): Outcome[] {
  const outcomes = sortById(Object.values(draft.outcomes));
  if (focus === undefined || focus.kind === 'journey') {
    return outcomes;
  }
  const stageIds = new Set(elements.map((element) => element.stageId));
  if (focus.kind === 'stage') {
    stageIds.add(focus.id);
  }
  return outcomes.filter((outcome) => stageIds.has(outcome.stageId));
}

/** The links with at least one included end, by id. A link to an element that is gone is skipped. */
function linkViews(draft: JourneySnapshot, elements: readonly Element[]): ContextLink[] {
  return linksTouching(draft, new Set(elements.map((element) => element.id))).flatMap(
    (link): ContextLink[] => {
      const from = lookup(draft.elements, link.from);
      const to = lookup(draft.elements, link.to);
      return from === undefined || to === undefined
        ? []
        : [
            {
              id: link.id,
              kind: link.kind,
              from: link.from,
              to: link.to,
              fromTitle: from.title,
              toTitle: to.title,
            },
          ];
    },
  );
}

// --- Views of one thing ------------------------------------------------------------------------

function element1(element: Element): ContextElement1 {
  return {
    id: element.id,
    title: element.title,
    type: element.type,
    stageId: element.stageId,
    laneId: element.laneId,
    slot: element.slot,
  };
}

function element2(
  draft: JourneySnapshot,
  element: Element,
  now: string,
  pageCounts: ReadonlyMap<Id, number>,
): ContextElement2 {
  const { picture } = element;
  return {
    ...element1(element),
    ownerRole: element.ownerRole,
    agent: element.agent,
    freshness: freshnessView(element.freshness, now),
    childJourneyId: element.childJourneyId,
    detailCount: pageCounts.get(element.id) ?? 0,
    picture:
      picture === undefined ? undefined : { kind: picture.kind, description: picture.description },
    feeling: element.feeling,
    status: element.status ?? 'live',
    plannedFor: element.plannedFor,
    // A touchpoint that isn't in the registry is skipped, as stale references are.
    touchpoints: (element.touchpointIds ?? []).flatMap((id) => {
      const touchpoint = findTouchpoint(draft, id);
      return touchpoint === undefined ? [] : [touchpoint.name];
    }),
  };
}

/** When something was last verified, with the whole days from then to `now`. */
function freshnessView(freshness: Freshness, now: string): ContextFreshness {
  return {
    verifiedAt: freshness.verifiedAt,
    verifiedBy: freshness.verifiedBy,
    days: daysSinceVerified(freshness, now),
  };
}

/** A source of a step: its fields, when it was last checked, and whether that is too long ago. */
function sourceView(source: Source, now: string): ContextSource {
  return {
    id: source.id,
    label: source.label,
    url: source.url,
    system: source.system,
    freshness: freshnessView(source.freshness, now),
    stale: isStale(source.freshness, now),
  };
}

function evidenceView(evidence: Evidence): ContextEvidence {
  return {
    id: evidence.id,
    strength: evidence.strength,
    summary: evidence.summary,
    source: evidence.source,
    addedAt: evidence.addedAt,
    addedBy: evidence.addedBy,
  };
}

/** Evidence grouped by what it is attached to, each group by id. */
function evidenceByElement(records: JourneyRecords): Map<Id, Evidence[]> {
  const groups = new Map<Id, Evidence[]>();
  for (const evidence of sortById(Object.values(records.evidence))) {
    groups.set(evidence.attachedTo, [...(groups.get(evidence.attachedTo) ?? []), evidence]);
  }
  return groups;
}

function outcomeView(outcome: Outcome): ContextOutcome {
  return {
    id: outcome.id,
    stageId: outcome.stageId,
    level: outcome.level,
    statement: outcome.statement,
    metricIds: outcome.metricIds,
  };
}

function purposeView(draft: JourneySnapshot): ContextPurpose | undefined {
  const { purpose } = draft;
  if (purpose === undefined) {
    return undefined;
  }
  return {
    identity: purpose.identity,
    intent: purpose.intent,
    operations: purpose.operations,
    hardLimits: purpose.hardLimits.map((limit) => ({
      id: limit.id,
      text: limit.text,
      appliesTo: limit.appliesTo,
    })),
  };
}

/** The metrics the outcomes name, each once, by id. Ids that match no record are skipped. */
function metricViews(records: JourneyRecords, outcomes: readonly Outcome[]): ContextMetric[] {
  const named = new Set(outcomes.flatMap((outcome) => outcome.metricIds));
  const metrics = [...named].flatMap((id) => {
    const metric = lookup(records.metrics, id);
    return metric === undefined ? [] : [metric];
  });
  return sortById(metrics).map((metric) => {
    const health = metricHealth(metric);
    return {
      id: metric.id,
      name: metric.name,
      unit: metric.unit,
      synthetic: metric.synthetic,
      threshold: metric.threshold,
      latest: health.latest,
      health: health.status,
    };
  });
}

function detailPageView(page: DetailPage): ContextDetailPage {
  return {
    id: page.id,
    elementId: page.elementId,
    kind: page.kind,
    title: page.title,
    body: page.body,
    audienceRoles: page.audienceRoles,
    refs: page.refs,
  };
}

// --- Services and journeys ---------------------------------------------------------------------

/** The stages in `order`, then id. */
function orderedStages(draft: JourneySnapshot): Stage[] {
  return Object.values(draft.stages).toSorted(
    (a, b) => a.order - b.order || compareText(a.id, b.id),
  );
}

function stageRefs(draft: JourneySnapshot): StageRef[] {
  return orderedStages(draft).map((stage) => ({ id: stage.id, name: stage.name }));
}

/** Services by name, then id. */
function sortedServices(state: WorkspaceState): Service[] {
  return Object.values(state.services).toSorted(
    (a, b) => compareText(a.name, b.name) || compareText(a.id, b.id),
  );
}

/** A service with one row per journey it lists, in its `journeyIds` order; ids with no journey are skipped. */
function serviceWith<Row>(
  service: Service,
  state: WorkspaceState,
  row: (journey: JourneyState) => Row,
): { id: Id; name: string; audience: string; journeys: Row[] } {
  return {
    id: service.id,
    name: service.name,
    audience: service.audience,
    journeys: service.journeyIds.flatMap((id) => {
      const journey = lookup(state.journeys, id);
      return journey === undefined ? [] : [row(journey)];
    }),
  };
}

/** A journey's name, counts and parent, as `journeyList` and depth 0 both show them. */
function journeyCounts(
  journey: JourneyState,
  parents: ReadonlyMap<Id, ChildOf>,
): Omit<JourneyListEntry, 'pendingSuggestions'> {
  const { draft } = journey;
  return {
    id: draft.journey.id,
    name: draft.journey.name,
    stageCount: Object.keys(draft.stages).length,
    laneCount: Object.keys(draft.lanes).length,
    elementCount: Object.keys(draft.elements).length,
    childOf: parents.get(draft.journey.id),
  };
}

function listEntry(
  journey: JourneyState,
  pending: Readonly<Record<Id, number>>,
  parents: ReadonlyMap<Id, ChildOf>,
): JourneyListEntry {
  return {
    ...journeyCounts(journey, parents),
    pendingSuggestions: lookup(pending, journey.draft.journey.id) ?? 0,
  };
}

/**
 * For each journey that another journey's element opens, the first such element: journeys taken
 * by id, then each one's elements in grid order.
 */
function parentIndex(state: WorkspaceState): Map<Id, ChildOf> {
  const parents = new Map<Id, ChildOf>();
  for (const journeyId of Object.keys(state.journeys).toSorted(compareText)) {
    const draft = state.journeys[journeyId]?.draft;
    if (draft === undefined) {
      continue;
    }
    for (const element of Object.values(draft.elements).toSorted(comparePositions(draft))) {
      const childId = element.childJourneyId;
      if (childId !== undefined && !parents.has(childId)) {
        parents.set(childId, {
          journeyId: draft.journey.id,
          elementId: element.id,
          elementTitle: element.title,
        });
      }
    }
  }
  return parents;
}

/** The journey an element opens, or `undefined` when it opens none or that journey doesn't exist. */
function childJourneyState(state: WorkspaceState, element: Element): JourneyState | undefined {
  return element.childJourneyId === undefined
    ? undefined
    : lookup(state.journeys, element.childJourneyId);
}

// --- Helpers -----------------------------------------------------------------------------------

/** `record[id]`, but only for a key the record owns, so an id like `constructor` finds nothing. */
function lookup<T>(record: Readonly<Record<Id, T>>, id: Id): T | undefined {
  return Object.hasOwn(record, id) ? record[id] : undefined;
}

/** Counts items by a key. */
function countBy<T>(items: readonly T[], key: (item: T) => Id): Map<Id, number> {
  const counts = new Map<Id, number>();
  for (const item of items) {
    counts.set(key(item), (counts.get(key(item)) ?? 0) + 1);
  }
  return counts;
}

/** Orders text by UTF-16 code unit, which is the same everywhere (no locale). */
function compareText(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}
