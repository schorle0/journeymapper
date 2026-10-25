import fc from 'fast-check';
import type { Arbitrary } from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { Changed, FieldChange, Position, Reordered, SnapshotDiff } from './diff.js';
import { diffSnapshots, isEmptyDiff } from './diff.js';
import { JourneySnapshotSchema } from './schemas/entities.js';
import type {
  AgentBinding,
  CastMember,
  DetailPage,
  Element,
  ElementType,
  Freshness,
  HardLimit,
  Id,
  Journey,
  JourneySnapshot,
  Lane,
  LaneKind,
  Link,
  Outcome,
  Purpose,
  Picture,
  Source,
  Stage,
  StepStatus,
  Touchpoint,
} from './types.js';

// Property tests for the diff engine. Each run builds a random valid snapshot from a list of
// random operations, then derives `after` from it with more random adds, removes, edits and
// moves. The generator is written here, by hand: it mirrors what the commands can do (positions
// are insertion points, removals cascade) without importing `apply`.

const RUNS = { numRuns: 300 };

/** A valid ULID: `01HZZZ` plus 20 digits. */
const id = (n: number): Id => `01HZZZ${String(n).padStart(20, '0')}`;

const JOURNEY_ID = id(1);
const SERVICE_ID = id(2);
const FIRST_ENTITY_ID = 100;
const CHILD_JOURNEY_BASE = 700_000;
const VERSION_BASE = 800_000;
const METRIC_A = id(900_001); // metrics are records, so outcome metric ids are references only
const METRIC_B = id(900_002);
const STALE_ID = id(999_999); // a hard limit may apply to something that no longer exists

const WORDS = ['Arrive', 'Assess', 'Plan care', 'Book transport', 'Go home', 'Review'] as const;
const TIMES = ['2026-01-05T08:00:00.000Z', '2026-06-30T17:45:00.000Z', '2026-10-17T12:00:00.000Z'];
const LANE_KINDS: readonly LaneKind[] = [
  'person',
  'frontstage',
  'backstage',
  'support',
  'data',
  'agent',
];
// No `agentTask`: it would need an agent lane and a binding (invariant 7), and the diff treats
// every element type the same way.
const ELEMENT_TYPES: readonly ElementType[] = [
  'action',
  'touchpoint',
  'handoff',
  'decision',
  'system',
];
const LINK_KINDS: readonly Link['kind'][] = ['flow', 'handoff', 'escalation'];
const OUTCOME_LEVELS: readonly Outcome['level'][] = ['person', 'business', 'operations'];
const PAGE_KINDS: readonly DetailPage['kind'][] = ['technical', 'manual', 'note'];
const AUTHORITIES: readonly AgentBinding['authority'][] = [
  'assistive',
  'collaborative',
  'delegated',
  'autonomous',
];
// M8
const STATUSES: readonly StepStatus[] = ['proposed', 'planned', 'built', 'atRisk', 'retired'];
const TOUCHPOINT_KINDS: readonly Touchpoint['kind'][] = [
  'channel',
  'system',
  'document',
  'place',
  'device',
];
const SETTINGS = ['kitchen', 'ward', 'hallway'] as const;
const IMAGE_ID = 'f'.repeat(64);

// --- Operations --------------------------------------------------------------------------------

const ADD_KINDS = [
  'addStage',
  'addLane',
  'addElement',
  'addElement',
  'addElement',
  'addLink',
  'addOutcome',
  'addPage',
  'addPurpose',
  'addHardLimit',
  'addTouchpoint',
  'addCastMember',
] as const;
const REMOVE_KINDS = [
  'removeStage',
  'removeLane',
  'removeElement',
  'removeLink',
  'removeOutcome',
  'removePage',
  'clearPurpose',
  'removeHardLimit',
  'removeTouchpoint',
  'removeCastMember',
] as const;
const EDIT_KINDS = [
  'editJourney',
  'editStage',
  'editLane',
  'editElement',
  'editElement',
  'editLink',
  'editOutcome',
  'editPage',
  'reorderPages',
  'editPurpose',
  'editHardLimit',
  'editSources',
  'editVisual',
  'editVisual',
  'editTouchpoint',
  'editCastMember',
] as const;
const MOVE_KINDS = [
  'moveStage',
  'moveLane',
  'moveElement',
  'moveElement',
  'moveHardLimit',
] as const;

type OpKind =
  | (typeof ADD_KINDS)[number]
  | (typeof REMOVE_KINDS)[number]
  | (typeof EDIT_KINDS)[number]
  | (typeof MOVE_KINDS)[number];

const ALL_KINDS: readonly OpKind[] = [...ADD_KINDS, ...REMOVE_KINDS, ...EDIT_KINDS, ...MOVE_KINDS];

/** One random operation. The numbers pick items and positions modulo whatever exists. */
interface Op {
  kind: OpKind;
  a: number;
  b: number;
  c: number;
  d: number;
  flag: boolean;
  word: string;
}

// --- The working state the operations change ---------------------------------------------------

interface Cell {
  stageId: Id;
  laneId: Id;
  elementIds: Id[]; // in slot order
}

interface Work {
  nextId: number;
  journey: Journey; // stageIds and laneIds are filled in by toSnapshot
  stages: Stage[]; // in order; `order` is filled in by toSnapshot
  lanes: Lane[];
  elements: Map<Id, Element>; // slot and detailIds are filled in by toSnapshot
  cells: Map<string, Cell>;
  links: Map<Id, Link>;
  outcomes: Map<Id, Outcome>;
  pages: Map<Id, DetailPage>;
  pageOrder: Map<Id, Id[]>; // element id to its page ids, in order
  purpose: Omit<Purpose, 'hardLimits'> | undefined;
  hardLimits: HardLimit[];
  touchpoints: Map<Id, Touchpoint>; // M8
  cast: Map<Id, CastMember>;
}

function emptyWork(): Work {
  return {
    nextId: FIRST_ENTITY_ID,
    journey: {
      id: JOURNEY_ID,
      serviceId: SERVICE_ID,
      name: 'Admission to home',
      stageIds: [],
      laneIds: [],
      gapThreshold: 3,
    },
    stages: [],
    lanes: [],
    elements: new Map(),
    cells: new Map(),
    links: new Map(),
    outcomes: new Map(),
    pages: new Map(),
    pageOrder: new Map(),
    purpose: undefined,
    hardLimits: [],
    touchpoints: new Map(),
    cast: new Map(),
  };
}

function newId(work: Work): Id {
  const next = id(work.nextId);
  work.nextId += 1;
  return next;
}

function pick<T>(items: readonly T[], n: number): T | undefined {
  return items.length === 0 ? undefined : items[n % items.length];
}

function insertAt<T>(items: T[], n: number, item: T): void {
  items.splice(n % (items.length + 1), 0, item);
}

function moveWithin(items: unknown[], from: number, to: number): void {
  if (items.length < 2) {
    return;
  }
  const [item] = items.splice(from % items.length, 1);
  if (item !== undefined) {
    items.splice(to % (items.length + 1), 0, item);
  }
}

function replaceIn<T extends { id: Id }>(items: T[], next: T): void {
  const index = items.findIndex((item) => item.id === next.id);
  if (index >= 0) {
    items[index] = next;
  }
}

/** A copy without one optional field. */
function omit<T extends object>(item: T, field: keyof T): T {
  const copy = { ...item };
  Reflect.deleteProperty(copy, field);
  return copy;
}

const cellKey = (stageId: Id, laneId: Id): string => `${stageId}|${laneId}`;

function cellFor(work: Work, stageId: Id, laneId: Id): Cell {
  const key = cellKey(stageId, laneId);
  const existing = work.cells.get(key);
  if (existing !== undefined) {
    return existing;
  }
  const cell: Cell = { stageId, laneId, elementIds: [] };
  work.cells.set(key, cell);
  return cell;
}

const word = (n: number): string => WORDS[n % WORDS.length] ?? 'Step';

function freshnessFor(n: number): Freshness {
  return {
    verifiedAt: TIMES[n % TIMES.length] ?? '2026-10-17T12:00:00.000Z',
    verifiedBy:
      n % 2 === 0 ? { kind: 'person', userId: id(3) } : { kind: 'feed', source: 'ward-system' },
  };
}

function agentFor(op: Op): AgentBinding {
  return {
    agentName: `${op.word} bot`,
    authority: AUTHORITIES[op.c % AUTHORITIES.length] ?? 'assistive',
    escalatesTo: op.flag ? word(op.d) : '',
    accountableRole: word(op.b),
  };
}

function refsFor(n: number): DetailPage['refs'] {
  switch (n % 3) {
    case 0:
      return [];
    case 1:
      return [{ label: 'Transport API' }];
    default:
      return [
        { label: 'Transport API', system: 'PTS', url: 'https://pts.example/api' },
        { label: 'Runbook' },
      ];
  }
}

function metricIdsFor(n: number): Id[] {
  return [[], [METRIC_A], [METRIC_A, METRIC_B], [METRIC_B, METRIC_A]][n % 4] ?? [];
}

function appliesToFor(work: Work, op: Op): Id[] {
  const candidates = [...work.stages.map((stage) => stage.id), ...work.elements.keys()];
  const chosen = new Set<Id>();
  for (const n of [op.c, op.d]) {
    const candidate = pick(candidates, n);
    if (candidate !== undefined) {
      chosen.add(candidate);
    }
  }
  if (op.flag) {
    chosen.add(STALE_ID);
  }
  return [...chosen];
}

function hasLink(work: Work, candidate: Link): boolean {
  return [...work.links.values()].some(
    (link) =>
      link.id !== candidate.id &&
      link.from === candidate.from &&
      link.to === candidate.to &&
      link.kind === candidate.kind,
  );
}

function removeElement(work: Work, elementId: Id): void {
  const element = work.elements.get(elementId);
  if (element === undefined) {
    return;
  }
  const cell = cellFor(work, element.stageId, element.laneId);
  cell.elementIds = cell.elementIds.filter((other) => other !== elementId);
  work.elements.delete(elementId);
  for (const link of [...work.links.values()]) {
    if (link.from === elementId || link.to === elementId) {
      work.links.delete(link.id);
    }
  }
  for (const pageId of work.pageOrder.get(elementId) ?? []) {
    work.pages.delete(pageId);
  }
  work.pageOrder.delete(elementId);
}

function removeElementsWhere(work: Work, test: (element: Element) => boolean): void {
  for (const element of [...work.elements.values()]) {
    if (test(element)) {
      removeElement(work, element.id);
    }
  }
}

// --- Applying one operation --------------------------------------------------------------------

function applyOp(work: Work, op: Op): void {
  const elementIds = [...work.elements.keys()];
  switch (op.kind) {
    case 'addStage': {
      const intendedOutcome = op.flag ? word(op.b) : '';
      insertAt(work.stages, op.a, { id: newId(work), name: op.word, intendedOutcome, order: 0 });
      return;
    }
    case 'removeStage': {
      const stage = pick(work.stages, op.a);
      if (stage === undefined) {
        return;
      }
      removeElementsWhere(work, (element) => element.stageId === stage.id);
      for (const outcome of [...work.outcomes.values()]) {
        if (outcome.stageId === stage.id) {
          work.outcomes.delete(outcome.id);
        }
      }
      work.stages = work.stages.filter((other) => other.id !== stage.id);
      return;
    }
    case 'editStage': {
      const stage = pick(work.stages, op.a);
      if (stage !== undefined) {
        const intendedOutcome = op.flag ? op.word : '';
        replaceIn(
          work.stages,
          op.b % 2 === 0 ? { ...stage, name: op.word } : { ...stage, intendedOutcome },
        );
      }
      return;
    }
    case 'moveStage':
      moveWithin(work.stages, op.a, op.b);
      return;
    case 'addLane': {
      const kind = LANE_KINDS[op.b % LANE_KINDS.length] ?? 'person';
      insertAt(work.lanes, op.a, { id: newId(work), kind, name: op.word, order: 0 });
      return;
    }
    case 'removeLane': {
      const lane = pick(work.lanes, op.a);
      if (lane === undefined) {
        return;
      }
      removeElementsWhere(work, (element) => element.laneId === lane.id);
      work.lanes = work.lanes.filter((other) => other.id !== lane.id);
      return;
    }
    case 'editLane': {
      const lane = pick(work.lanes, op.a);
      if (lane !== undefined) {
        const kind = LANE_KINDS[op.c % LANE_KINDS.length] ?? 'person';
        replaceIn(work.lanes, op.b % 2 === 0 ? { ...lane, name: op.word } : { ...lane, kind });
      }
      return;
    }
    case 'moveLane':
      moveWithin(work.lanes, op.a, op.b);
      return;
    case 'addElement': {
      const stage = pick(work.stages, op.a);
      const lane = pick(work.lanes, op.b);
      if (stage === undefined || lane === undefined) {
        return;
      }
      const element: Element = {
        id: newId(work),
        stageId: stage.id,
        laneId: lane.id,
        slot: 0,
        type: ELEMENT_TYPES[op.d % ELEMENT_TYPES.length] ?? 'action',
        title: op.word,
        freshness: freshnessFor(op.c),
        ...(op.flag ? { description: word(op.b) } : {}),
        ...(op.c % 3 === 0 ? { ownerRole: word(op.c) } : {}),
        ...(op.d % 4 === 0 ? { agent: agentFor(op) } : {}),
      };
      // D38: one element in three comes with two sources, so edits can reorder them.
      if (op.c % 3 === 1) {
        element.sources = [`${op.word} policy`, `${op.word} guide`].map((label, n) => ({
          id: newId(work),
          label,
          freshness: freshnessFor(op.d + n),
        }));
      }
      work.elements.set(element.id, element);
      insertAt(cellFor(work, stage.id, lane.id).elementIds, op.c, element.id);
      return;
    }
    case 'removeElement': {
      const elementId = pick(elementIds, op.a);
      if (elementId !== undefined) {
        removeElement(work, elementId);
      }
      return;
    }
    case 'editElement': {
      const element = work.elements.get(pick(elementIds, op.a) ?? '');
      if (element !== undefined) {
        work.elements.set(element.id, editElement(element, op));
      }
      return;
    }
    case 'editSources': {
      const element = work.elements.get(pick(elementIds, op.a) ?? '');
      if (element !== undefined) {
        work.elements.set(element.id, editSources(work, element, op));
      }
      return;
    }
    case 'moveElement': {
      const element = work.elements.get(pick(elementIds, op.a) ?? '');
      const stage = pick(work.stages, op.b);
      const lane = pick(work.lanes, op.c);
      if (element === undefined || stage === undefined || lane === undefined) {
        return;
      }
      const from = cellFor(work, element.stageId, element.laneId);
      from.elementIds = from.elementIds.filter((other) => other !== element.id);
      insertAt(cellFor(work, stage.id, lane.id).elementIds, op.d, element.id);
      work.elements.set(element.id, { ...element, stageId: stage.id, laneId: lane.id });
      return;
    }
    case 'addLink': {
      const from = pick(elementIds, op.a);
      const to = pick(elementIds, op.b);
      if (from === undefined || to === undefined || from === to) {
        return;
      }
      const link: Link = { id: '', from, to, kind: LINK_KINDS[op.c % LINK_KINDS.length] ?? 'flow' };
      if (!hasLink(work, link)) {
        const linkId = newId(work);
        work.links.set(linkId, { ...link, id: linkId });
      }
      return;
    }
    case 'removeLink': {
      const linkId = pick([...work.links.keys()], op.a);
      if (linkId !== undefined) {
        work.links.delete(linkId);
      }
      return;
    }
    case 'editLink': {
      const link = work.links.get(pick([...work.links.keys()], op.a) ?? '');
      if (link === undefined) {
        return;
      }
      const next: Link =
        op.b % 2 === 0
          ? { ...link, kind: LINK_KINDS[op.c % LINK_KINDS.length] ?? 'flow' }
          : { ...link, to: pick(elementIds, op.c) ?? link.to };
      if (next.from !== next.to && !hasLink(work, next)) {
        work.links.set(link.id, next);
      }
      return;
    }
    case 'addOutcome': {
      const stage = pick(work.stages, op.a);
      if (stage !== undefined) {
        const outcomeId = newId(work);
        work.outcomes.set(outcomeId, {
          id: outcomeId,
          stageId: stage.id,
          level: OUTCOME_LEVELS[op.b % OUTCOME_LEVELS.length] ?? 'person',
          statement: op.word,
          metricIds: metricIdsFor(op.c),
        });
      }
      return;
    }
    case 'removeOutcome': {
      const outcomeId = pick([...work.outcomes.keys()], op.a);
      if (outcomeId !== undefined) {
        work.outcomes.delete(outcomeId);
      }
      return;
    }
    case 'editOutcome': {
      const outcome = work.outcomes.get(pick([...work.outcomes.keys()], op.a) ?? '');
      if (outcome === undefined) {
        return;
      }
      const stageId = pick(work.stages, op.c)?.id ?? outcome.stageId;
      const variants: Outcome[] = [
        { ...outcome, statement: op.word },
        { ...outcome, metricIds: metricIdsFor(op.c) },
        { ...outcome, stageId },
      ];
      work.outcomes.set(outcome.id, variants[op.b % variants.length] ?? outcome);
      return;
    }
    case 'addPage': {
      const elementId = pick(elementIds, op.a);
      if (elementId === undefined) {
        return;
      }
      const page: DetailPage = {
        id: newId(work),
        elementId,
        kind: PAGE_KINDS[op.c % PAGE_KINDS.length] ?? 'note',
        title: op.word,
        body: op.flag ? `Notes on ${op.word}.` : '',
        audienceRoles: op.d % 2 === 0 ? [] : [word(op.d)],
        refs: refsFor(op.d),
        freshness: freshnessFor(op.c),
      };
      work.pages.set(page.id, page);
      const order = work.pageOrder.get(elementId) ?? [];
      insertAt(order, op.b, page.id);
      work.pageOrder.set(elementId, order);
      return;
    }
    case 'removePage': {
      const page = work.pages.get(pick([...work.pages.keys()], op.a) ?? '');
      if (page === undefined) {
        return;
      }
      work.pages.delete(page.id);
      const order = (work.pageOrder.get(page.elementId) ?? []).filter((other) => other !== page.id);
      if (order.length === 0) {
        work.pageOrder.delete(page.elementId);
      } else {
        work.pageOrder.set(page.elementId, order);
      }
      return;
    }
    case 'editPage': {
      const page = work.pages.get(pick([...work.pages.keys()], op.a) ?? '');
      if (page === undefined) {
        return;
      }
      const variants: DetailPage[] = [
        { ...page, title: op.word },
        { ...page, body: op.flag ? `More on ${op.word}.` : '' },
        { ...page, audienceRoles: op.flag ? [word(op.c), word(op.d)] : [] },
        { ...page, refs: refsFor(op.c) },
        { ...page, freshness: freshnessFor(op.c) },
        { ...page, kind: PAGE_KINDS[op.c % PAGE_KINDS.length] ?? 'note' },
      ];
      work.pages.set(page.id, variants[op.b % variants.length] ?? page);
      return;
    }
    case 'reorderPages': {
      const withPages = [...work.pageOrder.values()].filter((order) => order.length > 1);
      const order = pick(withPages, op.a);
      if (order !== undefined) {
        moveWithin(order, op.b, op.c);
      }
      return;
    }
    case 'addPurpose':
      if (work.purpose === undefined) {
        work.purpose = {
          id: newId(work),
          identity: op.word,
          intent: op.flag ? word(op.b) : '',
          operations: word(op.c),
        };
      }
      return;
    case 'editPurpose': {
      const purpose = work.purpose;
      if (purpose === undefined) {
        return;
      }
      switch (op.b % 4) {
        case 0:
          work.purpose = { ...purpose, identity: op.word };
          return;
        case 1:
          work.purpose = { ...purpose, intent: op.flag ? op.word : '' };
          return;
        case 2:
          work.purpose = { ...purpose, operations: op.word };
          return;
        default:
          // Reachable with clearPurpose then setPurpose under a new id.
          work.purpose = { ...purpose, id: newId(work) };
          return;
      }
    }
    case 'clearPurpose':
      work.purpose = undefined;
      work.hardLimits = [];
      return;
    case 'addHardLimit':
      if (work.purpose !== undefined) {
        const appliesTo = appliesToFor(work, op);
        insertAt(work.hardLimits, op.b, { id: newId(work), text: op.word, appliesTo });
      }
      return;
    case 'removeHardLimit': {
      const hardLimit = pick(work.hardLimits, op.a);
      if (hardLimit !== undefined) {
        work.hardLimits = work.hardLimits.filter((other) => other.id !== hardLimit.id);
      }
      return;
    }
    case 'editHardLimit': {
      const hardLimit = pick(work.hardLimits, op.a);
      if (hardLimit !== undefined) {
        replaceIn(
          work.hardLimits,
          op.b % 2 === 0
            ? { ...hardLimit, text: op.word }
            : { ...hardLimit, appliesTo: appliesToFor(work, op) },
        );
      }
      return;
    }
    case 'moveHardLimit':
      moveWithin(work.hardLimits, op.a, op.b);
      return;
    case 'addTouchpoint': {
      const touchpointId = newId(work);
      work.touchpoints.set(touchpointId, {
        id: touchpointId,
        // The id in the name keeps names unique, ignoring case, as the invariants want.
        name: `${op.word} ${touchpointId.slice(-4)}`,
        kind: TOUCHPOINT_KINDS[op.b % TOUCHPOINT_KINDS.length] ?? 'channel',
        ...(op.flag ? { description: `How ${op.word} works.` } : {}),
        ...(op.c % 2 === 0 ? { ownerRole: word(op.c) } : {}),
      });
      return;
    }
    case 'removeTouchpoint': {
      const touchpointId = pick([...work.touchpoints.keys()], op.a);
      if (touchpointId === undefined) {
        return;
      }
      // A removal needs every step to let go of it first, as the commands do.
      for (const element of [...work.elements.values()]) {
        const kept = (element.touchpointIds ?? []).filter((other) => other !== touchpointId);
        if (kept.length !== (element.touchpointIds ?? []).length) {
          work.elements.set(
            element.id,
            kept.length === 0
              ? omit(element, 'touchpointIds')
              : { ...element, touchpointIds: kept },
          );
        }
      }
      work.touchpoints.delete(touchpointId);
      return;
    }
    case 'editTouchpoint': {
      const touchpoint = work.touchpoints.get(pick([...work.touchpoints.keys()], op.a) ?? '');
      if (touchpoint === undefined) {
        return;
      }
      const variants: Touchpoint[] = [
        { ...touchpoint, name: `${op.word} ${touchpoint.id.slice(-4)}` },
        // Only the case changes: still a change, and still unique ignoring case.
        { ...touchpoint, name: touchpoint.name.toUpperCase() },
        { ...touchpoint, kind: TOUCHPOINT_KINDS[op.c % TOUCHPOINT_KINDS.length] ?? 'place' },
        op.flag
          ? { ...touchpoint, description: `More on ${op.word}.` }
          : omit(touchpoint, 'description'),
        op.flag ? { ...touchpoint, ownerRole: word(op.c) } : omit(touchpoint, 'ownerRole'),
      ];
      work.touchpoints.set(touchpoint.id, variants[op.b % variants.length] ?? touchpoint);
      return;
    }
    case 'addCastMember': {
      const memberId = newId(work);
      work.cast.set(memberId, {
        id: memberId,
        name: op.word,
        role: word(op.b),
        look: op.flag ? { skin: `tone-${op.c % 8}`, hair: word(op.d) } : {},
      });
      return;
    }
    case 'removeCastMember': {
      const memberId = pick([...work.cast.keys()], op.a);
      if (memberId === undefined) {
        return;
      }
      // A removal needs every picture to let go of them first.
      for (const element of [...work.elements.values()]) {
        const { picture } = element;
        if (picture?.kind === 'scene' && picture.recipe.people.some((p) => p.who === memberId)) {
          work.elements.set(element.id, omit(element, 'picture'));
        }
      }
      work.cast.delete(memberId);
      return;
    }
    case 'editCastMember': {
      const member = work.cast.get(pick([...work.cast.keys()], op.a) ?? '');
      if (member === undefined) {
        return;
      }
      const variants: CastMember[] = [
        { ...member, name: op.word },
        { ...member, role: word(op.c) },
        { ...member, look: { ...member.look, glasses: op.flag } },
      ];
      work.cast.set(member.id, variants[op.b % variants.length] ?? member);
      return;
    }
    case 'editVisual': {
      const element = work.elements.get(pick(elementIds, op.a) ?? '');
      if (element !== undefined) {
        work.elements.set(element.id, editVisual(work, element, op));
      }
      return;
    }
    case 'editJourney': {
      const journey = work.journey;
      switch (op.b % 3) {
        case 0:
          work.journey = { ...journey, name: op.word };
          return;
        case 1:
          work.journey = { ...journey, gapThreshold: 1 + (op.c % 5) };
          return;
        default:
          work.journey = op.flag
            ? { ...journey, officialVersionId: id(VERSION_BASE + op.c) }
            : omit(journey, 'officialVersionId');
          return;
      }
    }
  }
}

function editElement(element: Element, op: Op): Element {
  switch (op.b % 9) {
    case 0:
      return { ...element, type: ELEMENT_TYPES[op.c % ELEMENT_TYPES.length] ?? 'action' };
    case 1:
      return { ...element, title: op.word };
    case 2:
      return op.flag ? { ...element, description: op.word } : omit(element, 'description');
    case 3:
      return op.flag ? { ...element, ownerRole: op.word } : omit(element, 'ownerRole');
    case 4:
      return op.flag ? { ...element, agent: agentFor(op) } : omit(element, 'agent');
    case 5:
      // One nested field of the binding.
      return element.agent === undefined
        ? { ...element, agent: agentFor(op) }
        : { ...element, agent: { ...element.agent, escalatesTo: op.flag ? op.word : '' } };
    case 6:
      return { ...element, freshness: freshnessFor(op.c) };
    case 7:
      return op.flag
        ? { ...element, childJourneyId: id(CHILD_JOURNEY_BASE + op.c) }
        : omit(element, 'childJourneyId');
    default:
      return { ...element, freshness: { ...element.freshness, verifiedAt: TIMES[0] ?? '' } };
  }
}

/**
 * D38: one change to an element's sources: one added at a position, one removed (and the list
 * with it when it empties), the order reversed, or one source's label, link, system or freshness
 * changed. New sources get new ids, so source ids stay unique across the snapshot.
 */
function editSources(work: Work, element: Element, op: Op): Element {
  const sources = [...(element.sources ?? [])];
  const at = op.c % Math.max(sources.length, 1);
  const target = sources[at];
  const withSources = (next: Source[]): Element =>
    next.length === 0 ? omit(element, 'sources') : { ...element, sources: next };
  const replaced = (next: Source): Source[] =>
    sources.map((source, index) => (index === at ? next : source));
  if (target === undefined || op.d % 4 === 0) {
    insertAt(sources, op.c, {
      id: newId(work),
      label: `${op.word} policy`,
      ...(op.flag ? { url: `https://example.org/${String(op.c)}` } : {}),
      ...(op.c % 2 === 0 ? { system: word(op.d) } : {}),
      freshness: freshnessFor(op.d),
    });
    return withSources(sources);
  }
  switch (op.d % 4) {
    case 1:
      return withSources(sources.filter((_, index) => index !== at));
    case 2:
      // A new order: the last source first, so even two sources swap.
      return withSources([...sources.slice(-1), ...sources.slice(0, -1)]);
    default:
      return withSources(
        replaced(
          op.b % 3 === 0
            ? { ...target, label: `${op.word} guide` }
            : op.flag
              ? { ...target, freshness: freshnessFor(op.c + 1) }
              : omit({ ...target, system: target.system ?? 'Intranet' }, 'url'),
        ),
      );
  }
}

/** M8: a scene of some of the cast, or an image when there is no cast. */
function pictureFor(work: Work, op: Op): Picture {
  const members = [...work.cast.keys()];
  const who = [pick(members, op.c), pick(members, op.d)].filter(
    (member): member is Id => member !== undefined,
  );
  if (who.length === 0 || op.d % 4 === 0) {
    return { kind: 'image', imageId: IMAGE_ID, description: `A photo of ${op.word}.` };
  }
  return {
    kind: 'scene',
    recipe: {
      v: 1,
      setting: { kind: SETTINGS[op.b % SETTINGS.length] ?? 'kitchen' },
      people: [...new Set(who)].map((member, n) => ({ who: member, at: `spot-${n}` })),
      props: op.flag ? [{ kind: 'kettle', on: 'counter' }] : [],
    },
    description: `${op.word}, drawn.`,
  };
}

/**
 * M8: one change to an element's picture, feeling, status, plannedFor or touchpoints, or one
 * nested field of its recipe. Each keeps the rules: touchpoints and people that exist, each
 * touchpoint once, and plannedFor only on a planned step.
 */
function editVisual(work: Work, element: Element, op: Op): Element {
  switch (op.b % 6) {
    case 0:
      return op.flag ? { ...element, picture: pictureFor(work, op) } : omit(element, 'picture');
    case 1:
      return op.flag
        ? {
            ...element,
            feeling: {
              score: ([-2, -1, 0, 1, 2] as const)[op.c % 5] ?? 0,
              word: op.word,
              ...(op.d % 2 === 0 ? { quote: `It was ${op.word}.` } : {}),
              basis: op.d % 3 === 0 ? 'assumption' : 'qualitative',
            },
          }
        : omit(element, 'feeling');
    case 2: {
      const status = STATUSES[op.c % STATUSES.length] ?? 'built';
      const next = op.flag ? { ...element, status } : omit(element, 'status');
      return next.status === 'planned' ? next : omit(next, 'plannedFor');
    }
    case 3:
      return op.flag
        ? { ...element, status: 'planned', plannedFor: `Q${(op.c % 4) + 1} 2027` }
        : omit(element, 'plannedFor');
    case 4: {
      const ids = [...work.touchpoints.keys()];
      const placed = [...new Set([pick(ids, op.c), pick(ids, op.d)])].filter(
        (touchpointId): touchpointId is Id => touchpointId !== undefined,
      );
      return op.flag && placed.length > 0
        ? { ...element, touchpointIds: placed }
        : omit(element, 'touchpointIds');
    }
    default: {
      const { picture } = element;
      return picture?.kind === 'scene'
        ? {
            ...element,
            picture: {
              ...picture,
              recipe: { ...picture.recipe, setting: { ...picture.recipe.setting, light: op.word } },
            },
          }
        : { ...element, picture: pictureFor(work, op) };
    }
  }
}

// --- From working state to a canonical snapshot ------------------------------------------------

function toSnapshot(work: Work): JourneySnapshot {
  const elements: Record<Id, Element> = {};
  for (const cell of work.cells.values()) {
    cell.elementIds.forEach((elementId, slot) => {
      const element = work.elements.get(elementId);
      if (element === undefined) {
        throw new Error(`Generator bug: element ${elementId} is in a cell but not in the work`);
      }
      const pageIds = work.pageOrder.get(elementId) ?? [];
      const placed: Element = { ...element, stageId: cell.stageId, laneId: cell.laneId, slot };
      elements[elementId] = pageIds.length > 0 ? { ...placed, detailIds: [...pageIds] } : placed;
    });
  }
  const purpose: Purpose | undefined =
    work.purpose === undefined
      ? undefined
      : {
          ...work.purpose,
          hardLimits: work.hardLimits.map((hardLimit) => ({
            ...hardLimit,
            appliesTo: [...hardLimit.appliesTo],
          })),
        };

  return {
    journey: {
      ...work.journey,
      stageIds: work.stages.map((stage) => stage.id),
      laneIds: work.lanes.map((lane) => lane.id),
    },
    stages: Object.fromEntries(work.stages.map((stage, order) => [stage.id, { ...stage, order }])),
    lanes: Object.fromEntries(work.lanes.map((lane, order) => [lane.id, { ...lane, order }])),
    elements,
    links: Object.fromEntries(work.links),
    outcomes: Object.fromEntries(work.outcomes),
    ...(purpose === undefined ? {} : { purpose }),
    detailPages: Object.fromEntries(work.pages),
    ...(work.touchpoints.size === 0 ? {} : { touchpoints: Object.fromEntries(work.touchpoints) }),
    ...(work.cast.size === 0 ? {} : { cast: Object.fromEntries(work.cast) }),
  };
}

function build(ops: readonly Op[]): JourneySnapshot {
  const work = emptyWork();
  for (const op of ops) {
    applyOp(work, op);
  }
  return toSnapshot(work);
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
  }
  return value;
}

// --- Arbitraries -------------------------------------------------------------------------------

const opArb = (kinds: readonly OpKind[]): Arbitrary<Op> =>
  fc.record({
    kind: fc.constantFrom(...kinds),
    a: fc.nat(30),
    b: fc.nat(30),
    c: fc.nat(30),
    d: fc.nat(30),
    flag: fc.boolean(),
    word: fc.constantFrom(...WORDS),
  });

interface Pair {
  before: JourneySnapshot;
  after: JourneySnapshot;
}

/** A random valid snapshot, and another derived from it with operations of the given kinds. */
const pairArb = (changeKinds: readonly OpKind[]): Arbitrary<Pair> =>
  fc
    .tuple(
      fc.array(opArb(ADD_KINDS), { minLength: 4, maxLength: 40 }),
      fc.array(opArb(changeKinds), { maxLength: 25 }),
    )
    .map(([setup, changes]) => ({
      before: deepFreeze(build(setup)),
      after: deepFreeze(build([...setup, ...changes])),
    }));

// --- Helpers for the properties ----------------------------------------------------------------

function swapFields(fields: readonly FieldChange[]): FieldChange[] {
  return fields.map(({ field, before, after }) => ({ field, before: after, after: before }));
}

/** The journey's and purpose's `id` is the before side's, so the mirror takes the after side's. */
function swapChanged<T extends { id: Id }>(change: Changed<T>): Changed<T> {
  return {
    id: change.after.id,
    before: change.after,
    after: change.before,
    fields: swapFields(change.fields),
  };
}

function swapReordered(move: Reordered): Reordered {
  return { id: move.id, fromIndex: move.toIndex, toIndex: move.fromIndex };
}

/** What diffSnapshots(after, before) should be, given diffSnapshots(before, after). */
function mirror(diff: SnapshotDiff): SnapshotDiff {
  const { added, removed, changed } = diff.purpose;
  return {
    journey: diff.journey === null ? null : swapChanged(diff.journey),
    stages: {
      added: diff.stages.removed,
      removed: diff.stages.added,
      changed: diff.stages.changed.map(swapChanged),
      moved: diff.stages.moved.map(swapReordered),
    },
    lanes: {
      added: diff.lanes.removed,
      removed: diff.lanes.added,
      changed: diff.lanes.changed.map(swapChanged),
      moved: diff.lanes.moved.map(swapReordered),
    },
    elements: {
      added: diff.elements.removed,
      removed: diff.elements.added,
      changed: diff.elements.changed.map(swapChanged),
      moved: diff.elements.moved.map((move) => ({ id: move.id, from: move.to, to: move.from })),
    },
    links: {
      added: diff.links.removed,
      removed: diff.links.added,
      changed: diff.links.changed.map(swapChanged),
    },
    outcomes: {
      added: diff.outcomes.removed,
      removed: diff.outcomes.added,
      changed: diff.outcomes.changed.map(swapChanged),
    },
    detailPages: {
      added: diff.detailPages.removed,
      removed: diff.detailPages.added,
      changed: diff.detailPages.changed.map(swapChanged),
    },
    purpose: {
      ...(removed === undefined ? {} : { added: removed }),
      ...(added === undefined ? {} : { removed: added }),
      ...(changed === undefined ? {} : { changed: swapChanged(changed) }),
    },
    hardLimits: {
      added: diff.hardLimits.removed,
      removed: diff.hardLimits.added,
      changed: diff.hardLimits.changed.map(swapChanged),
      moved: diff.hardLimits.moved.map(swapReordered),
    },
    touchpoints: {
      added: diff.touchpoints.removed,
      removed: diff.touchpoints.added,
      changed: diff.touchpoints.changed.map(swapChanged),
    },
    cast: {
      added: diff.cast.removed,
      removed: diff.cast.added,
      changed: diff.cast.changed.map(swapChanged),
    },
  };
}

const sortedIds = (ids: Iterable<Id>): Id[] =>
  [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

const hardLimitRecord = (snapshot: JourneySnapshot): Record<Id, HardLimit> =>
  Object.fromEntries((snapshot.purpose?.hardLimits ?? []).map((item) => [item.id, item]));

type Kind =
  | 'stages'
  | 'lanes'
  | 'elements'
  | 'links'
  | 'outcomes'
  | 'detailPages'
  | 'hardLimits'
  | 'touchpoints'
  | 'cast';
const KINDS: readonly Kind[] = [
  'stages',
  'lanes',
  'elements',
  'links',
  'outcomes',
  'detailPages',
  'hardLimits',
  'touchpoints',
  'cast',
];

function recordOf(snapshot: JourneySnapshot, kind: Kind): Record<Id, { id: Id }> {
  return kind === 'hardLimits' ? hardLimitRecord(snapshot) : (snapshot[kind] ?? {});
}

function partOf(
  diff: SnapshotDiff,
  kind: Kind,
): {
  added: { id: Id }[];
  removed: { id: Id }[];
  changed: Changed<{ id: Id }>[];
  moved: { id: Id }[];
} {
  const part = diff[kind];
  return { ...part, moved: 'moved' in part ? part.moved : [] };
}

/** Every list sorted by id with no repeats, and every field list sorted by name. */
function sortProblems(diff: SnapshotDiff): string[] {
  const problems: string[] = [];
  const strictlyAscending = (values: readonly string[]): boolean =>
    values.every((value, index) => index === 0 || (values[index - 1] ?? '') < value);
  for (const kind of KINDS) {
    const part = partOf(diff, kind);
    for (const [list, items] of Object.entries(part)) {
      if (!strictlyAscending(items.map((item) => item.id))) {
        problems.push(`${kind}.${list} is not sorted by id`);
      }
    }
    for (const change of part.changed) {
      if (!strictlyAscending(change.fields.map((field) => field.field))) {
        problems.push(`${kind}.changed ${change.id} fields are not sorted`);
      }
    }
  }
  for (const change of [diff.journey, diff.purpose.changed]) {
    if (change && !strictlyAscending(change.fields.map((field) => field.field))) {
      problems.push('journey or purpose fields are not sorted');
    }
  }
  return problems;
}

// --- Rebuilding `after` from `before` and the diff alone ----------------------------------------

/** The entity with each field change applied: set the new value, or drop a field that went. */
function applyFields<T extends object>(entity: T, fields: readonly FieldChange[]): T {
  const result = new Map<string, unknown>(Object.entries(entity));
  for (const { field, after } of fields) {
    if (after === undefined) {
      result.delete(field);
    } else {
      result.set(field, after);
    }
  }
  return Object.fromEntries(result) as T;
}

/**
 * New positions in one ordered list. Added and moved items have known positions; the items that
 * stayed keep their relative order and fill the positions left over.
 */
function placeAll(
  stayed: readonly { id: Id; index: number }[],
  fixed: ReadonlyMap<Id, number>,
): Map<Id, number> {
  const positions = new Map(fixed);
  const taken = new Set(fixed.values());
  const size = stayed.length + fixed.size;
  const free = Array.from({ length: size }, (_, index) => index).filter(
    (index) => !taken.has(index),
  );
  [...stayed]
    .sort((a, b) => a.index - b.index)
    .forEach((item, rank) => {
      positions.set(item.id, free[rank] ?? -1);
    });
  return positions;
}

function orderedPositions(
  before: readonly { id: Id; index: number }[],
  added: readonly { id: Id; index: number }[],
  removed: readonly { id: Id }[],
  moved: readonly Reordered[],
): Map<Id, number> {
  const gone = new Set(removed.map((item) => item.id));
  const movedIds = new Set(moved.map((move) => move.id));
  const fixed = new Map<Id, number>([
    ...added.map((item): [Id, number] => [item.id, item.index]),
    ...moved.map((move): [Id, number] => [move.id, move.toIndex]),
  ]);
  return placeAll(
    before.filter((item) => !gone.has(item.id) && !movedIds.has(item.id)),
    fixed,
  );
}

function rebuildRecord<T extends { id: Id }>(
  before: Readonly<Record<Id, T>>,
  part: { added: T[]; removed: T[]; changed: Changed<T>[] },
  place: (entity: T) => T,
): Record<Id, T> {
  const gone = new Set(part.removed.map((item) => item.id));
  const changes = new Map(part.changed.map((change) => [change.id, change.fields]));
  const result: Record<Id, T> = {};
  for (const [entityId, entity] of Object.entries(before)) {
    if (!gone.has(entityId)) {
      result[entityId] = place(applyFields(entity, changes.get(entityId) ?? []));
    }
  }
  for (const entity of part.added) {
    result[entity.id] = place(entity);
  }
  return result;
}

function elementPositions(before: JourneySnapshot, diff: SnapshotDiff): Map<Id, Position> {
  const gone = new Set(diff.elements.removed.map((item) => item.id));
  const moves = new Map(diff.elements.moved.map((move) => [move.id, move.to]));
  const cells = new Map<
    string,
    { stageId: Id; laneId: Id; stayed: { id: Id; index: number }[]; fixed: Map<Id, number> }
  >();
  const cellOf = (stageId: Id, laneId: Id) => {
    const key = cellKey(stageId, laneId);
    const cell = cells.get(key) ?? { stageId, laneId, stayed: [], fixed: new Map<Id, number>() };
    cells.set(key, cell);
    return cell;
  };
  for (const element of Object.values(before.elements)) {
    if (!gone.has(element.id) && !moves.has(element.id)) {
      cellOf(element.stageId, element.laneId).stayed.push({ id: element.id, index: element.slot });
    }
  }
  for (const [elementId, to] of moves) {
    cellOf(to.stageId, to.laneId).fixed.set(elementId, to.slot);
  }
  for (const element of diff.elements.added) {
    cellOf(element.stageId, element.laneId).fixed.set(element.id, element.slot);
  }

  const positions = new Map<Id, Position>();
  for (const cell of cells.values()) {
    for (const [elementId, slot] of placeAll(cell.stayed, cell.fixed)) {
      positions.set(elementId, { stageId: cell.stageId, laneId: cell.laneId, slot });
    }
  }
  return positions;
}

/**
 * Rebuilds `after` from `before` and the diff. The one thing the diff's types don't carry is
 * where an added hard limit sits in `purpose.hardLimits` (HardLimit has no position field), so
 * that index alone is read from `after`.
 */
function rebuild(
  before: JourneySnapshot,
  diff: SnapshotDiff,
  after: JourneySnapshot,
): JourneySnapshot {
  const stageOrder = orderedPositions(
    Object.values(before.stages).map((item) => ({ id: item.id, index: item.order })),
    diff.stages.added.map((item) => ({ id: item.id, index: item.order })),
    diff.stages.removed,
    diff.stages.moved,
  );
  const laneOrder = orderedPositions(
    Object.values(before.lanes).map((item) => ({ id: item.id, index: item.order })),
    diff.lanes.added.map((item) => ({ id: item.id, index: item.order })),
    diff.lanes.removed,
    diff.lanes.moved,
  );
  const afterHardLimitIndex = new Map(
    (after.purpose?.hardLimits ?? []).map((item, index) => [item.id, index]),
  );
  const hardLimitOrder = orderedPositions(
    (before.purpose?.hardLimits ?? []).map((item, index) => ({ id: item.id, index })),
    diff.hardLimits.added.map((item) => ({
      id: item.id,
      index: afterHardLimitIndex.get(item.id) ?? -1,
    })),
    diff.hardLimits.removed,
    diff.hardLimits.moved,
  );
  const elementPlaces = elementPositions(before, diff);

  const stages = rebuildRecord(before.stages, diff.stages, (stage) => ({
    ...stage,
    order: stageOrder.get(stage.id) ?? -1,
  }));
  const lanes = rebuildRecord(before.lanes, diff.lanes, (lane) => ({
    ...lane,
    order: laneOrder.get(lane.id) ?? -1,
  }));
  const elements = rebuildRecord(before.elements, diff.elements, (element) => ({
    ...element,
    ...elementPlaces.get(element.id),
  }));
  const hardLimits = Object.values(
    rebuildRecord(hardLimitRecord(before), diff.hardLimits, (item) => item),
  ).sort((a, b) => (hardLimitOrder.get(a.id) ?? -1) - (hardLimitOrder.get(b.id) ?? -1));

  const byPosition = (record: Record<Id, { id: Id; order: number }>): Id[] =>
    Object.values(record)
      .sort((a, b) => a.order - b.order)
      .map((item) => item.id);

  let purpose: Purpose | undefined;
  if (diff.purpose.added !== undefined) {
    purpose = { ...diff.purpose.added, hardLimits };
  } else if (diff.purpose.removed === undefined && before.purpose !== undefined) {
    purpose = { ...applyFields(before.purpose, diff.purpose.changed?.fields ?? []), hardLimits };
  }

  return {
    journey: {
      ...applyFields(before.journey, diff.journey?.fields ?? []),
      stageIds: byPosition(stages),
      laneIds: byPosition(lanes),
    },
    stages,
    lanes,
    elements,
    links: rebuildRecord(before.links, diff.links, (item) => item),
    outcomes: rebuildRecord(before.outcomes, diff.outcomes, (item) => item),
    ...(purpose === undefined ? {} : { purpose }),
    detailPages: rebuildRecord(before.detailPages, diff.detailPages, (item) => item),
    ...nonEmpty(
      'touchpoints',
      rebuildRecord(before.touchpoints ?? {}, diff.touchpoints, (i) => i),
    ),
    ...nonEmpty(
      'cast',
      rebuildRecord(before.cast ?? {}, diff.cast, (item) => item),
    ),
  };
}

/** `{ [key]: record }` when the record has entries, else nothing: M8's registries go when empty. */
function nonEmpty<K extends string, T>(
  key: K,
  record: Record<Id, T>,
): Partial<Record<K, Record<Id, T>>> {
  return Object.keys(record).length === 0 ? {} : ({ [key]: record } as Record<K, Record<Id, T>>);
}

// --- Validity of the generated snapshots -------------------------------------------------------

/** The structural invariants of contract section 4 that the generator must keep. */
function validityProblems(snapshot: JourneySnapshot): string[] {
  const problems: string[] = [];
  const parsed = JourneySnapshotSchema.safeParse(snapshot);
  if (!parsed.success) {
    problems.push(`schema: ${parsed.error.message}`);
  }

  const allIds = [
    snapshot.journey.id,
    ...Object.keys(snapshot.stages),
    ...Object.keys(snapshot.lanes),
    ...Object.keys(snapshot.elements),
    ...Object.keys(snapshot.links),
    ...Object.keys(snapshot.outcomes),
    ...Object.keys(snapshot.detailPages),
    ...(snapshot.purpose === undefined
      ? []
      : [snapshot.purpose.id, ...snapshot.purpose.hardLimits.map((item) => item.id)]),
    ...Object.keys(snapshot.touchpoints ?? {}),
    ...Object.keys(snapshot.cast ?? {}),
  ];
  if (new Set(allIds).size !== allIds.length) {
    problems.push('ids are not unique across the snapshot');
  }
  // M8: placed touchpoints and pictured people exist; plannedFor only on a planned step.
  for (const element of Object.values(snapshot.elements)) {
    for (const touchpointId of element.touchpointIds ?? []) {
      if (!(touchpointId in (snapshot.touchpoints ?? {}))) {
        problems.push(`element ${element.id} places a missing touchpoint`);
      }
    }
    if (element.picture?.kind === 'scene') {
      for (const { who } of element.picture.recipe.people) {
        if (!(who in (snapshot.cast ?? {}))) {
          problems.push(`element ${element.id} pictures someone not in the cast`);
        }
      }
    }
    if (element.plannedFor !== undefined && element.status !== 'planned') {
      problems.push(`element ${element.id} is planned for a date without being planned`);
    }
  }

  const inOrder = (record: Record<Id, { id: Id; order: number }>, ids: Id[]): boolean =>
    ids.length === Object.keys(record).length &&
    ids.every((itemId, index) => record[itemId]?.order === index);
  if (!inOrder(snapshot.stages, snapshot.journey.stageIds)) {
    problems.push('stage order');
  }
  if (!inOrder(snapshot.lanes, snapshot.journey.laneIds)) {
    problems.push('lane order');
  }

  const slots = new Map<string, number[]>();
  for (const element of Object.values(snapshot.elements)) {
    if (!(element.stageId in snapshot.stages) || !(element.laneId in snapshot.lanes)) {
      problems.push(`element ${element.id} is off the grid`);
    }
    const key = cellKey(element.stageId, element.laneId);
    slots.set(key, [...(slots.get(key) ?? []), element.slot]);
    const pageIds = Object.values(snapshot.detailPages)
      .filter((item) => item.elementId === element.id)
      .map((item) => item.id);
    if (sortedIds(pageIds).join() !== sortedIds(element.detailIds ?? []).join()) {
      problems.push(`element ${element.id} detailIds`);
    }
    if (element.detailIds?.length === 0) {
      problems.push(`element ${element.id} has an empty detailIds`);
    }
  }
  for (const [key, cellSlots] of slots) {
    const sorted = [...cellSlots].sort((a, b) => a - b);
    if (!sorted.every((slot, index) => slot === index)) {
      problems.push(`cell ${key} slots ${sorted.join()}`);
    }
  }
  for (const link of Object.values(snapshot.links)) {
    if (!(link.from in snapshot.elements) || !(link.to in snapshot.elements)) {
      problems.push(`link ${link.id} dangles`);
    }
  }
  for (const outcome of Object.values(snapshot.outcomes)) {
    if (!(outcome.stageId in snapshot.stages)) {
      problems.push(`outcome ${outcome.id} dangles`);
    }
  }
  return problems;
}

// --- Properties --------------------------------------------------------------------------------

describe('diffSnapshots properties', () => {
  it('generates valid snapshots on both sides', () => {
    fc.assert(
      fc.property(pairArb(ALL_KINDS), ({ before, after }) => {
        expect(validityProblems(before)).toStrictEqual([]);
        expect(validityProblems(after)).toStrictEqual([]);
      }),
      { numRuns: 200 },
    );
  });

  it('finds nothing between a snapshot and itself, or a copy of it', () => {
    fc.assert(
      fc.property(pairArb(ALL_KINDS), ({ before, after }) => {
        expect(isEmptyDiff(diffSnapshots(before, before))).toBe(true);
        expect(isEmptyDiff(diffSnapshots(after, after))).toBe(true);
        const copy = JSON.parse(JSON.stringify(after)) as JourneySnapshot;
        expect(isEmptyDiff(diffSnapshots(after, copy))).toBe(true);
      }),
      RUNS,
    );
  });

  it('diffing the other way round gives the mirror image', () => {
    fc.assert(
      fc.property(pairArb(ALL_KINDS), ({ before, after }) => {
        expect(diffSnapshots(after, before)).toStrictEqual(mirror(diffSnapshots(before, after)));
      }),
      RUNS,
    );
  });

  it('adds exactly the ids only in after and removes exactly the ids only in before', () => {
    fc.assert(
      fc.property(pairArb(ALL_KINDS), ({ before, after }) => {
        const diff = diffSnapshots(before, after);
        for (const kind of KINDS) {
          const beforeRecord = recordOf(before, kind);
          const afterRecord = recordOf(after, kind);
          const part = partOf(diff, kind);
          const inBoth = (itemId: Id) => itemId in beforeRecord && itemId in afterRecord;

          expect(part.added.map((item) => item.id)).toStrictEqual(
            sortedIds(Object.keys(afterRecord).filter((itemId) => !(itemId in beforeRecord))),
          );
          expect(part.removed.map((item) => item.id)).toStrictEqual(
            sortedIds(Object.keys(beforeRecord).filter((itemId) => !(itemId in afterRecord))),
          );
          expect(part.added).toStrictEqual(part.added.map((item) => afterRecord[item.id]));
          expect(part.removed).toStrictEqual(part.removed.map((item) => beforeRecord[item.id]));
          expect(part.changed.every((change) => inBoth(change.id))).toBe(true);
          expect(part.moved.every((move) => inBoth(move.id))).toBe(true);
          for (const change of part.changed) {
            expect(change.before).toStrictEqual(beforeRecord[change.id]);
            expect(change.after).toStrictEqual(afterRecord[change.id]);
            expect(change.fields.length).toBeGreaterThan(0);
          }
        }
      }),
      RUNS,
    );
  });

  it('is deterministic and sorted, on deep-frozen inputs, without throwing', () => {
    fc.assert(
      fc.property(pairArb(ALL_KINDS), ({ before, after }) => {
        expect(Object.isFrozen(before.elements)).toBe(true);
        const first = diffSnapshots(before, after);
        const second = diffSnapshots(before, after);

        expect(second).toStrictEqual(first);
        expect(sortProblems(first)).toStrictEqual([]);
      }),
      RUNS,
    );
  });

  it('carries everything needed to rebuild after from before', () => {
    fc.assert(
      fc.property(pairArb(ALL_KINDS), ({ before, after }) => {
        expect(rebuild(before, diffSnapshots(before, after), after)).toStrictEqual(after);
      }),
      RUNS,
    );
  });

  it('reports no moves when items were only added and removed', () => {
    fc.assert(
      fc.property(pairArb([...ADD_KINDS, ...REMOVE_KINDS]), ({ before, after }) => {
        const diff = diffSnapshots(before, after);

        expect(diff.stages.moved).toStrictEqual([]);
        expect(diff.lanes.moved).toStrictEqual([]);
        expect(diff.elements.moved).toStrictEqual([]);
        expect(diff.hardLimits.moved).toStrictEqual([]);
      }),
      RUNS,
    );
  });

  it('reports only changes when items were only edited', () => {
    fc.assert(
      fc.property(pairArb(EDIT_KINDS), ({ before, after }) => {
        const diff = diffSnapshots(before, after);
        const parts = KINDS.map((kind) => partOf(diff, kind));

        expect(parts.flatMap((part) => part.added)).toStrictEqual([]);
        expect(parts.flatMap((part) => part.removed)).toStrictEqual([]);
        expect(parts.flatMap((part) => part.moved)).toStrictEqual([]);
        expect(diff.purpose.added).toBeUndefined();
        expect(diff.purpose.removed).toBeUndefined();
      }),
      RUNS,
    );
  });

  it('exercises every part of the diff across the generated pairs', () => {
    const seen = new Set<string>();
    // M8 doubled the kinds of change, so the sample is larger to reach every part.
    for (const { before, after } of fc.sample(pairArb(ALL_KINDS), { numRuns: 2_000, seed: 42 })) {
      const diff = diffSnapshots(before, after);
      if (diff.journey !== null) {
        seen.add('journey');
      }
      const { added, removed, changed } = diff.purpose;
      for (const [list, value] of [
        ['added', added],
        ['removed', removed],
        ['changed', changed],
      ] as const) {
        if (value !== undefined) {
          seen.add(`purpose.${list}`);
        }
      }
      for (const kind of KINDS) {
        for (const [list, items] of Object.entries(partOf(diff, kind))) {
          if (items.length > 0) {
            seen.add(`${kind}.${list}`);
          }
        }
      }
      // D38: sources compared inside their element; M8: and the picture, feeling, status,
      // plannedFor and touchpoints.
      for (const field of [
        'sources',
        'picture',
        'feeling',
        'status',
        'plannedFor',
        'touchpointIds',
      ]) {
        if (diff.elements.changed.some(({ fields }) => fields.some((f) => f.field === field))) {
          seen.add(`element ${field}`);
        }
      }
    }

    // 31 lists, the journey, the three purpose keys and six fields compared inside elements.
    expect(seen.size).toBe(41);
  });
});
