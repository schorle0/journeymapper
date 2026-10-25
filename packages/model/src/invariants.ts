import { capitalize, describeEntity } from './errors.js';
import { isId } from './ids.js';
import { JourneySnapshotSchema } from './schemas/entities.js';
import {
  findCastMember,
  findTouchpoint,
  foldName,
  orderedTouchpoints,
  pictureCastIds,
  snapshotIds,
} from './snapshot.js';
import type { Element, Id, InvariantViolation, JourneySnapshot } from './types.js';

// The snapshot invariants of contract section 4, rules 1 to 11, the two that sources add (D38,
// CONTEXT-CONTRACT 2.1), and those of M8's touchpoints, cast, pictures and status
// (VISUAL-CONTRACT 2.1). `apply` runs `checkInvariants` after every command as a safety net; the
// property tests prove it never fires. Each rule has its own stable codes, listed in
// INVARIANT_CODES, mapped to the contract rule they belong to or extend.

/** Every code `checkInvariants` can report, mapped to the contract rule it belongs to. */
export const INVARIANT_CODES = {
  RECORD_KEY_MISMATCH: 1, // a record's key differs from its entity's id
  DUPLICATE_ID: 2, // an id is used more than once across the snapshot
  STAGE_ORDER: 3, // journey.stageIds and the stages' `order` disagree
  LANE_ORDER: 3, // journey.laneIds and the lanes' `order` disagree
  ELEMENT_STAGE_MISSING: 4, // an element's stage doesn't exist
  ELEMENT_LANE_MISSING: 4, // an element's lane doesn't exist
  SLOT_GAP: 5, // a cell's slots aren't exactly 0 to n−1
  LINK_ENDPOINT_MISSING: 6, // a link's `from` or `to` isn't an element
  SELF_LINK: 6, // a link joins an element to itself
  DUPLICATE_LINK: 6, // two links share `from`, `to` and `kind`
  AGENT_LANE_REQUIRED: 7, // an agentTask sits outside an agent lane
  AGENT_BINDING_REQUIRED: 7, // an agentTask has no agent binding
  ACCOUNTABLE_ROLE_BLANK: 7, // an agent binding has a blank accountable role
  OUTCOME_STAGE_MISSING: 8, // an outcome's stage doesn't exist
  DETAIL_ELEMENT_MISSING: 9, // a detail page's element doesn't exist
  DETAIL_IDS_MISMATCH: 9, // an element's detailIds don't list exactly its pages
  CHILD_JOURNEY_SELF: 10, // an element's child journey is this journey
  DUPLICATE_SOURCE_ID: 2, // D38: two sources share an id, on one element or on two
  SOURCES_EMPTY: 11, // D38: an element's sources is an empty list instead of being left out
  TOUCHPOINT_MISSING: 4, // M8: a step places a touchpoint that isn't in the registry
  RECIPE_CAST_MISSING: 4, // M8: a step's picture names someone who isn't in the cast
  DUPLICATE_TOUCHPOINT_NAME: 2, // M8: two touchpoints share a name, ignoring case
  TOUCHPOINT_REPEATED: 11, // M8: a step places the same touchpoint twice (id lists act as sets)
  TOUCHPOINT_IDS_EMPTY: 11, // M8: a step's touchpointIds is an empty list instead of being left out
  REGISTRY_EMPTY: 11, // M8: touchpoints or cast is an empty record instead of being left out
  PLANNED_FOR_WITHOUT_PLANNED: 11, // M8: a step has plannedFor but its status isn't 'planned'
  STATUS_LIVE_STORED: 11, // M8: a step stores status 'live' instead of leaving it out
  SCHEMA: 11, // the snapshot fails JourneySnapshotSchema
  UNDEFINED_VALUE: 11, // an own property holds `undefined` instead of being left out
} as const;

export type InvariantCode = keyof typeof INVARIANT_CODES;

type Report = (code: InvariantCode, message: string, ids: Id[]) => void;
type Rule = (snapshot: JourneySnapshot, report: Report) => void;

/** Returns every invariant the snapshot breaks, in rule order. An empty list means it's sound. */
export function checkInvariants(snapshot: JourneySnapshot): InvariantViolation[] {
  const violations: InvariantViolation[] = [];
  const report: Report = (code, message, ids) => {
    violations.push({ code, message, ids });
  };

  const rules: Rule[] = [
    checkRecordKeys,
    checkUniqueIds,
    checkOrder,
    checkElementReferences,
    checkSlots,
    checkLinks,
    checkAgents,
    checkOutcomes,
    checkDetailPages,
    checkChildJourneys,
    checkSources,
    checkRegistries,
    checkPlacements,
    checkStatus,
  ];
  try {
    for (const rule of rules) {
      rule(snapshot, report);
    }
  } catch {
    // Only a snapshot that fails its schema can land here: a field of the wrong type stopped a
    // rule from reading it. The schema issues reported next say what's wrong.
  }
  violations.push(...schemaViolations(snapshot));
  checkUndefinedValues(snapshot, report);
  return violations;
}

// --- Rule 1: record keys -----------------------------------------------------------------------

const RECORDS = [
  'stages',
  'lanes',
  'elements',
  'links',
  'outcomes',
  'detailPages',
  'touchpoints', // M8
  'cast',
] as const;

function checkRecordKeys(snapshot: JourneySnapshot, report: Report): void {
  for (const name of RECORDS) {
    for (const [key, entity] of Object.entries<{ id: Id }>(snapshot[name] ?? {})) {
      if (entity.id !== key) {
        report(
          'RECORD_KEY_MISMATCH',
          `In ${name}, the entry stored under ${key} has the id ${entity.id}. Store each entity under its own id.`,
          [key, entity.id],
        );
      }
    }
  }
}

// --- Rule 2: unique ids ------------------------------------------------------------------------

function checkUniqueIds(snapshot: JourneySnapshot, report: Report): void {
  const counts = new Map<Id, number>();
  for (const id of snapshotIds(snapshot)) {
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  for (const [id, count] of counts) {
    if (count > 1) {
      report(
        'DUPLICATE_ID',
        `The id ${id} is used ${count} times. Ids must be unique across the whole journey.`,
        [id],
      );
    }
  }
}

// --- Rule 3: stage and lane order --------------------------------------------------------------

function checkOrder(snapshot: JourneySnapshot, report: Report): void {
  const kinds = [
    { code: 'STAGE_ORDER', kind: 'stage', list: 'stageIds', record: snapshot.stages },
    { code: 'LANE_ORDER', kind: 'lane', list: 'laneIds', record: snapshot.lanes },
  ] as const;
  for (const { code, kind, list, record } of kinds) {
    const ids = snapshot.journey[list];
    const listed = new Set(ids);
    if (listed.size !== ids.length) {
      report(code, `journey.${list} lists the same ${kind} more than once.`, ids);
    }
    ids.forEach((id, index) => {
      const entity = record[id];
      if (entity === undefined) {
        report(code, `journey.${list} lists ${id}, which isn't a ${kind} in this journey.`, [id]);
      } else if (entity.order !== index) {
        report(
          code,
          `${capitalize(describeEntity(kind, id, entity.name))} is at position ${index} in journey.${list} but has order ${entity.order}.`,
          [id],
        );
      }
    });
    for (const entity of Object.values<{ id: Id; name: string }>(record)) {
      if (!listed.has(entity.id)) {
        report(
          code,
          `${capitalize(describeEntity(kind, entity.id, entity.name))} is missing from journey.${list}.`,
          [entity.id],
        );
      }
    }
  }
}

// --- Rule 4: elements reference a stage and a lane ---------------------------------------------

function checkElementReferences(snapshot: JourneySnapshot, report: Report): void {
  for (const element of Object.values(snapshot.elements)) {
    if (snapshot.stages[element.stageId] === undefined) {
      report(
        'ELEMENT_STAGE_MISSING',
        `${elementName(element)} is in the stage ${element.stageId}, which doesn't exist.`,
        [element.id, element.stageId],
      );
    }
    if (snapshot.lanes[element.laneId] === undefined) {
      report(
        'ELEMENT_LANE_MISSING',
        `${elementName(element)} is in the lane ${element.laneId}, which doesn't exist.`,
        [element.id, element.laneId],
      );
    }
  }
}

// --- Rule 5: slots run 0 to n−1 in every cell --------------------------------------------------

function checkSlots(snapshot: JourneySnapshot, report: Report): void {
  const cells = new Map<string, Element[]>();
  for (const element of Object.values(snapshot.elements)) {
    const key = `${element.stageId}|${element.laneId}`;
    const cell = cells.get(key);
    if (cell === undefined) {
      cells.set(key, [element]);
    } else {
      cell.push(element);
    }
  }
  for (const cell of cells.values()) {
    const slots = cell.map((element) => element.slot).sort((a, b) => a - b);
    const first = cell[0];
    if (first !== undefined && slots.some((slot, index) => slot !== index)) {
      const stage = describeEntity('stage', first.stageId, snapshot.stages[first.stageId]?.name);
      const lane = describeEntity('lane', first.laneId, snapshot.lanes[first.laneId]?.name);
      report(
        'SLOT_GAP',
        `The cell where ${stage} meets ${lane} has slots ${slots.join(', ')}; ` +
          `they must run from 0 to ${slots.length - 1} with no gaps or repeats.`,
        cell.map((element) => element.id),
      );
    }
  }
}

// --- Rule 6: links -----------------------------------------------------------------------------

function checkLinks(snapshot: JourneySnapshot, report: Report): void {
  const seen = new Map<string, Id>();
  for (const link of Object.values(snapshot.links)) {
    for (const end of new Set([link.from, link.to])) {
      if (snapshot.elements[end] === undefined) {
        report(
          'LINK_ENDPOINT_MISSING',
          `The link ${link.id} joins ${end}, which isn't an element in this journey.`,
          [link.id, end],
        );
      }
    }
    if (link.from === link.to) {
      report('SELF_LINK', `The link ${link.id} joins the element ${link.from} to itself.`, [
        link.id,
        link.from,
      ]);
    }
    const key = `${link.from}|${link.to}|${link.kind}`;
    const earlier = seen.get(key);
    if (earlier === undefined) {
      seen.set(key, link.id);
    } else {
      report(
        'DUPLICATE_LINK',
        `The links ${earlier} and ${link.id} both join ${link.from} to ${link.to} as ${link.kind}.`,
        [earlier, link.id],
      );
    }
  }
}

// --- Rule 7: agent tasks and bindings ----------------------------------------------------------

function checkAgents(snapshot: JourneySnapshot, report: Report): void {
  for (const element of Object.values(snapshot.elements)) {
    if (element.type === 'agentTask') {
      const lane = snapshot.lanes[element.laneId];
      if (lane !== undefined && lane.kind !== 'agent') {
        report(
          'AGENT_LANE_REQUIRED',
          `${elementName(element)} is an agent task in ${describeEntity('lane', lane.id, lane.name)}, which isn't an agent lane.`,
          [element.id, lane.id],
        );
      }
      if (element.agent === undefined) {
        report(
          'AGENT_BINDING_REQUIRED',
          `${elementName(element)} is an agent task with no agent binding.`,
          [element.id],
        );
      }
    }
    if (element.agent !== undefined && element.agent.accountableRole.trim() === '') {
      report(
        'ACCOUNTABLE_ROLE_BLANK',
        `The agent binding on ${describeEntity('element', element.id, element.title)} has no accountable role.`,
        [element.id],
      );
    }
  }
}

// --- Rule 8: outcomes reference a stage --------------------------------------------------------

function checkOutcomes(snapshot: JourneySnapshot, report: Report): void {
  for (const outcome of Object.values(snapshot.outcomes)) {
    if (snapshot.stages[outcome.stageId] === undefined) {
      report(
        'OUTCOME_STAGE_MISSING',
        `The outcome ${outcome.id} belongs to the stage ${outcome.stageId}, which doesn't exist.`,
        [outcome.id, outcome.stageId],
      );
    }
  }
}

// --- Rule 9: detail pages ----------------------------------------------------------------------

function checkDetailPages(snapshot: JourneySnapshot, report: Report): void {
  const pagesByElement = new Map<Id, Set<Id>>();
  for (const page of Object.values(snapshot.detailPages)) {
    if (snapshot.elements[page.elementId] === undefined) {
      report(
        'DETAIL_ELEMENT_MISSING',
        `${capitalize(describeEntity('detailPage', page.id, page.title))} belongs to the element ${page.elementId}, which doesn't exist.`,
        [page.id, page.elementId],
      );
    }
    const pages = pagesByElement.get(page.elementId) ?? new Set<Id>();
    pages.add(page.id);
    pagesByElement.set(page.elementId, pages);
  }
  for (const element of Object.values(snapshot.elements)) {
    const pages = pagesByElement.get(element.id) ?? new Set<Id>();
    const listed = element.detailIds;
    if (listed === undefined) {
      if (pages.size > 0) {
        report(
          'DETAIL_IDS_MISMATCH',
          `${elementName(element)} has ${pages.size} detail pages but no detailIds.`,
          [element.id, ...pages],
        );
      }
    } else if (listed.length === 0) {
      report(
        'DETAIL_IDS_MISMATCH',
        `${elementName(element)} has an empty detailIds; leave it out when there are no pages.`,
        [element.id],
      );
    } else {
      const exact =
        listed.length === pages.size &&
        new Set(listed).size === listed.length &&
        listed.every((id) => pages.has(id));
      if (!exact) {
        const actual = pages.size === 0 ? 'none' : [...pages].join(', ');
        report(
          'DETAIL_IDS_MISMATCH',
          `${elementName(element)} lists the detail pages ${listed.join(', ')}, but its pages are ${actual}.`,
          [element.id],
        );
      }
    }
  }
}

// --- Rule 10: no element opens its own journey -------------------------------------------------

function checkChildJourneys(snapshot: JourneySnapshot, report: Report): void {
  for (const element of Object.values(snapshot.elements)) {
    if (element.childJourneyId === snapshot.journey.id) {
      report(
        'CHILD_JOURNEY_SELF',
        `${elementName(element)} has its own journey as its child journey.`,
        [element.id],
      );
    }
  }
}

// --- D38: sources --------------------------------------------------------------------------------

/**
 * Source ids are unique across the snapshot (rule 2's spirit; a source isn't one of the entities
 * rule 2 lists, so it has a code of its own), and an element's `sources` is absent when it has
 * none (the canonical form of rule 11, like `detailIds`).
 */
function checkSources(snapshot: JourneySnapshot, report: Report): void {
  const holders = new Map<Id, Id[]>();
  for (const element of Object.values(snapshot.elements)) {
    const { sources } = element;
    if (sources === undefined) {
      continue;
    }
    if (sources.length === 0) {
      report(
        'SOURCES_EMPTY',
        `${elementName(element)} has an empty sources; leave it out when there are no sources.`,
        [element.id],
      );
    }
    for (const source of sources) {
      holders.set(source.id, [...(holders.get(source.id) ?? []), element.id]);
    }
  }
  for (const [id, elementIds] of holders) {
    if (elementIds.length > 1) {
      report(
        'DUPLICATE_SOURCE_ID',
        `The source id ${id} is used ${elementIds.length} times. Source ids must be unique across the whole journey.`,
        [id, ...new Set(elementIds)],
      );
    }
  }
}

// --- M8: touchpoints, the cast, pictures and status --------------------------------------------

/**
 * The registry and the cast are absent when empty (rule 11's canonical form), and no two
 * touchpoints share a name, ignoring case (VISUAL-CONTRACT 2.1).
 */
function checkRegistries(snapshot: JourneySnapshot, report: Report): void {
  for (const name of ['touchpoints', 'cast'] as const) {
    const record = snapshot[name];
    if (record !== undefined && Object.keys(record).length === 0) {
      report('REGISTRY_EMPTY', `${name} is an empty record; leave it out when there are none.`, []);
    }
  }
  const byName = new Map<string, Id[]>();
  for (const touchpoint of orderedTouchpoints(snapshot)) {
    const key = foldName(touchpoint.name);
    byName.set(key, [...(byName.get(key) ?? []), touchpoint.id]);
  }
  for (const ids of byName.values()) {
    if (ids.length > 1) {
      const names = ids.map((id) => `"${findTouchpoint(snapshot, id)?.name ?? id}"`).join(', ');
      report(
        'DUPLICATE_TOUCHPOINT_NAME',
        `The touchpoints ${names} share a name, ignoring case. Touchpoint names must be unique in the journey.`,
        ids,
      );
    }
  }
}

/**
 * Every touchpoint a step places exists and is placed once, and its list is absent when empty;
 * everyone a step's picture names is in the cast.
 */
function checkPlacements(snapshot: JourneySnapshot, report: Report): void {
  for (const element of Object.values(snapshot.elements)) {
    const placed = element.touchpointIds;
    if (placed !== undefined && placed.length === 0) {
      report(
        'TOUCHPOINT_IDS_EMPTY',
        `${elementName(element)} has an empty touchpointIds; leave it out when it places none.`,
        [element.id],
      );
    }
    for (const [index, id] of (placed ?? []).entries()) {
      if (placed?.indexOf(id) !== index) {
        report(
          'TOUCHPOINT_REPEATED',
          `${elementName(element)} places the touchpoint ${id} twice.`,
          [element.id, id],
        );
      } else if (findTouchpoint(snapshot, id) === undefined) {
        report(
          'TOUCHPOINT_MISSING',
          `${elementName(element)} places the touchpoint ${id}, which isn't in the journey's registry.`,
          [element.id, id],
        );
      }
    }
    for (const id of new Set(pictureCastIds(element.picture))) {
      if (findCastMember(snapshot, id) === undefined) {
        report(
          'RECIPE_CAST_MISSING',
          `The picture for ${describeEntity('element', element.id, element.title)} names ${id}, who isn't in the cast.`,
          [element.id, id],
        );
      }
    }
  }
}

/** Only a planned step has `plannedFor`, and a live step leaves its status out. */
function checkStatus(snapshot: JourneySnapshot, report: Report): void {
  for (const element of Object.values(snapshot.elements)) {
    if (element.plannedFor !== undefined && element.status !== 'planned') {
      report(
        'PLANNED_FOR_WITHOUT_PLANNED',
        `${elementName(element)} is planned for "${element.plannedFor}" but its status is ${element.status ?? 'live'}.`,
        [element.id],
      );
    }
    if (element.status === 'live') {
      report(
        'STATUS_LIVE_STORED',
        `${elementName(element)} stores the status live; leave it out, since a step without one is live.`,
        [element.id],
      );
    }
  }
}

// --- Rule 11: the schema, and no undefined values ----------------------------------------------

function schemaViolations(snapshot: JourneySnapshot): InvariantViolation[] {
  const result = JourneySnapshotSchema.safeParse(snapshot);
  if (result.success) {
    return [];
  }
  return result.error.issues.map((issue) => {
    const path = issue.path.map((part) => String(part));
    return {
      code: 'SCHEMA',
      message: `${path.length === 0 ? '(snapshot)' : path.join('.')}: ${issue.message}`,
      ids: path.filter((part) => isId(part)),
    };
  });
}

/** Zod lets `{ key: undefined }` through an optional field, so this rule catches it. */
function checkUndefinedValues(snapshot: JourneySnapshot, report: Report): void {
  const visit = (value: unknown, path: string[]): void => {
    if (value === null || typeof value !== 'object') {
      return;
    }
    for (const [key, item] of Object.entries(value)) {
      const itemPath = [...path, key];
      if (item === undefined) {
        report(
          'UNDEFINED_VALUE',
          `${itemPath.join('.')} is undefined. Leave an optional field out instead.`,
          itemPath.filter((part) => isId(part)),
        );
      } else {
        visit(item, itemPath);
      }
    }
  };
  visit(snapshot, []);
}

function elementName(element: Element): string {
  return capitalize(describeEntity('element', element.id, element.title));
}
