import { describe, expect, it } from 'vitest';

import { apply } from '../apply/index.js';
import { cellElementIds } from '../snapshot.js';
import {
  codeOf,
  deepFreeze,
  emptyJourneySnapshot,
  entityAt,
  fixedActor,
  fixedFreshness,
  fixtureHardLimits,
  fixtureId,
  fixtureOutcome,
  fixtureSources,
  IDS,
  mustApply,
  mustApplyAll,
  RICH_IDS,
  richJourneySnapshot,
  smallJourneySnapshot,
  sourcedJourneySnapshot,
} from '../testing/index.js';
import type { Actor, Command, Id, JourneySnapshot } from '../types.js';
import {
  clampPositions,
  dependencyClosure,
  lineDependencies,
  previewSuggestion,
} from './preview.js';

// Unit tests for the suggestion preview and the dependencies between lines (MCP contract
// section 3.5). The property tests are in preview.property.test.ts.

const S = smallJourneySnapshot;
const R = richJourneySnapshot;
const EMPTY = emptyJourneySnapshot;
const { arrive, assess, goHome } = IDS.stages;
const { patient, ward, agent } = IDS.lanes;
const E = IDS.elements;
const L = IDS.links;

/** Ids for the things these tests create, apart from the fixtures' own. */
function N(n: number): Id {
  return fixtureId(200 + n);
}

// --- Command builders --------------------------------------------------------------------------
// Each returns a deep-frozen command, so a function that changed one would throw.

function addStage(order: number, id: Id = N(1), name = 'Review'): Command {
  return deepFreeze<Command>({
    type: 'addStage',
    stage: { id, name, intendedOutcome: '', order },
  });
}

function addLane(order: number, id: Id = N(2), name = 'Support team'): Command {
  return deepFreeze<Command>({ type: 'addLane', lane: { id, kind: 'support', name, order } });
}

function addSource(elementId: Id, index?: number): Command {
  return deepFreeze<Command>({
    type: 'addSource',
    elementId,
    source: { id: N(70), label: 'Ward policy', freshness: fixedFreshness },
    ...(index === undefined ? {} : { index }),
  });
}

function moveStage(stageId: Id, toIndex: number): Command {
  return deepFreeze<Command>({ type: 'moveStage', stageId, toIndex });
}

function moveLane(laneId: Id, toIndex: number): Command {
  return deepFreeze<Command>({ type: 'moveLane', laneId, toIndex });
}

function addElement(
  stageId: Id,
  laneId: Id,
  slot: number,
  id: Id = N(3),
  title = 'Call the family',
): Command {
  return deepFreeze<Command>({
    type: 'addElement',
    element: { id, stageId, laneId, slot, type: 'action', title, freshness: fixedFreshness },
  });
}

function moveElement(elementId: Id, stageId: Id, laneId: Id, slot: number): Command {
  return deepFreeze<Command>({ type: 'moveElement', elementId, stageId, laneId, slot });
}

function attachMetric(outcomeId: Id, metricId: Id, index?: number): Command {
  return deepFreeze<Command>(
    index === undefined
      ? { type: 'attachMetric', outcomeId, metricId }
      : { type: 'attachMetric', outcomeId, metricId, index },
  );
}

function addHardLimit(index?: number, id: Id = N(4), appliesTo: Id[] = []): Command {
  const hardLimit = { id, text: 'Never leave alone', appliesTo };
  return deepFreeze<Command>(
    index === undefined
      ? { type: 'addHardLimit', hardLimit }
      : { type: 'addHardLimit', hardLimit, index },
  );
}

function addDetailPage(elementId: Id, index?: number, id: Id = N(5)): Command {
  const page = {
    id,
    elementId,
    kind: 'note' as const,
    title: 'Note',
    body: '',
    audienceRoles: [],
    refs: [],
    freshness: fixedFreshness,
  };
  return deepFreeze<Command>(
    index === undefined ? { type: 'addDetailPage', page } : { type: 'addDetailPage', page, index },
  );
}

function linkElements(id: Id, from: Id, to: Id): Command {
  return deepFreeze<Command>({ type: 'linkElements', link: { id, from, to, kind: 'flow' } });
}

function addOutcome(id: Id, stageId: Id): Command {
  return deepFreeze<Command>({
    type: 'addOutcome',
    outcome: { id, stageId, level: 'person', statement: 'Family told', metricIds: [] },
  });
}

function setPurpose(id: Id): Command {
  return deepFreeze<Command>({
    type: 'setPurpose',
    purpose: { id, identity: 'We help', intent: 'So that', operations: 'By' },
  });
}

function removeHardLimit(hardLimitId: Id): Command {
  return deepFreeze<Command>({ type: 'removeHardLimit', hardLimitId });
}

function renameStage(stageId: Id, name = 'Renamed'): Command {
  return deepFreeze<Command>({ type: 'renameStage', stageId, name });
}

const CLEAR_PURPOSE: Command = deepFreeze<Command>({ type: 'clearPurpose' });

/** The elements of a cell, in slot order. */
function cellOf(snapshot: JourneySnapshot, stageId: Id, laneId: Id): Id[] {
  return cellElementIds(snapshot.elements, stageId, laneId);
}

// --- clampPositions ----------------------------------------------------------------------------

interface InRangeCase {
  name: string;
  snapshot: JourneySnapshot;
  command: Command;
}

interface ClampedCase extends InRangeCase {
  expected: Command;
}

/** Positions that are in range, or that refer to something that isn't there: nothing changes. */
const IN_RANGE: InRangeCase[] = [
  // addStage and addLane: up to the count.
  { name: 'addStage at order 0', snapshot: S, command: addStage(0) },
  { name: 'addStage at the count (3 stages)', snapshot: S, command: addStage(3) },
  { name: 'addStage at order 0 in an empty journey', snapshot: EMPTY, command: addStage(0) },
  { name: 'addLane at order 0', snapshot: S, command: addLane(0) },
  { name: 'addLane at the count (3 lanes)', snapshot: S, command: addLane(3) },
  { name: 'addLane at order 0 in an empty journey', snapshot: EMPTY, command: addLane(0) },
  // moveStage and moveLane: up to count - 1.
  { name: 'moveStage to index 0', snapshot: S, command: moveStage(assess, 0) },
  { name: 'moveStage to the last index (2)', snapshot: S, command: moveStage(arrive, 2) },
  { name: 'moveLane to index 0', snapshot: S, command: moveLane(ward, 0) },
  { name: 'moveLane to the last index (2)', snapshot: S, command: moveLane(patient, 2) },
  // addElement: up to the cell's count.
  { name: 'addElement at slot 0', snapshot: S, command: addElement(assess, ward, 0) },
  { name: 'addElement at the cell count (2)', snapshot: S, command: addElement(assess, ward, 2) },
  {
    name: 'addElement at slot 0 in an empty cell',
    snapshot: S,
    command: addElement(goHome, ward, 0),
  },
  // moveElement: up to the target cell's count without the element.
  {
    name: 'moveElement within its own cell, to the last slot (1)',
    snapshot: S,
    command: moveElement(E.assessFrailty, assess, ward, 1),
  },
  {
    name: 'moveElement within its own cell, to slot 0',
    snapshot: S,
    command: moveElement(E.assessFrailty, assess, ward, 0),
  },
  {
    name: 'moveElement into another cell, at its count (1)',
    snapshot: S,
    command: moveElement(E.assessFrailty, arrive, ward, 1),
  },
  {
    name: 'moveElement into an empty cell, at slot 0',
    snapshot: S,
    command: moveElement(E.assessFrailty, goHome, ward, 0),
  },
  // The optional index of attachMetric, addHardLimit and addDetailPage: up to the list's length.
  {
    name: 'attachMetric at index 0',
    snapshot: R,
    command: attachMetric(fixtureOutcome.id, N(30), 0),
  },
  {
    name: 'attachMetric at the list length (1)',
    snapshot: R,
    command: attachMetric(fixtureOutcome.id, N(30), 1),
  },
  {
    name: 'attachMetric with no index',
    snapshot: R,
    command: attachMetric(fixtureOutcome.id, N(30)),
  },
  { name: 'addHardLimit at index 0', snapshot: R, command: addHardLimit(0) },
  { name: 'addHardLimit at the list length (2)', snapshot: R, command: addHardLimit(2) },
  { name: 'addHardLimit with no index', snapshot: R, command: addHardLimit() },
  { name: 'addDetailPage at index 0', snapshot: R, command: addDetailPage(E.assessFrailty, 0) },
  {
    name: 'addDetailPage at the page count (2)',
    snapshot: R,
    command: addDetailPage(E.assessFrailty, 2),
  },
  {
    name: 'addDetailPage at index 0 on an element with no pages',
    snapshot: R,
    command: addDetailPage(E.leaveWard, 0),
  },
  {
    name: 'addDetailPage with no index',
    snapshot: R,
    command: addDetailPage(E.assessFrailty),
  },
  // Something it refers to isn't there: unchanged, for apply to reject.
  { name: 'moveStage of an unknown stage', snapshot: S, command: moveStage(N(90), 99) },
  { name: 'moveLane of an unknown lane', snapshot: S, command: moveLane(N(90), 99) },
  { name: 'addElement in an unknown stage', snapshot: S, command: addElement(N(90), ward, 99) },
  { name: 'addElement in an unknown lane', snapshot: S, command: addElement(assess, N(90), 99) },
  {
    name: 'moveElement of an unknown element',
    snapshot: S,
    command: moveElement(N(90), assess, ward, 99),
  },
  {
    name: 'moveElement into an unknown stage',
    snapshot: S,
    command: moveElement(E.assessFrailty, N(90), ward, 99),
  },
  {
    name: 'moveElement into an unknown lane',
    snapshot: S,
    command: moveElement(E.assessFrailty, assess, N(90), 99),
  },
  {
    name: 'attachMetric to an unknown outcome',
    snapshot: R,
    command: attachMetric(N(90), N(30), 99),
  },
  { name: 'addHardLimit when there is no purpose', snapshot: S, command: addHardLimit(99) },
  {
    name: 'addDetailPage on an unknown element',
    snapshot: R,
    command: addDetailPage(N(90), 99),
  },
  // Commands with no position at all.
  { name: 'renameStage', snapshot: S, command: renameStage(assess) },
  {
    name: 'removeStage',
    snapshot: S,
    command: deepFreeze<Command>({ type: 'removeStage', stageId: assess, cascade: true }),
  },
  { name: 'linkElements', snapshot: S, command: linkElements(N(6), E.admissionCheck, E.leaveWard) },
  { name: 'clearPurpose', snapshot: R, command: CLEAR_PURPOSE },
  {
    name: 'updateElement',
    snapshot: S,
    command: deepFreeze<Command>({
      type: 'updateElement',
      elementId: E.assessFrailty,
      patch: { title: 'Ready?' },
    }),
  },
];

/** Positions that are too high: only the position changes, down to the highest allowed. */
const CLAMPED: ClampedCase[] = [
  {
    name: 'addStage past the count (order 4 of 3 stages)',
    snapshot: S,
    command: addStage(4),
    expected: addStage(3),
  },
  { name: 'addStage at order 99', snapshot: S, command: addStage(99), expected: addStage(3) },
  {
    name: 'addStage in an empty journey, never below 0',
    snapshot: EMPTY,
    command: addStage(2),
    expected: addStage(0),
  },
  { name: 'addLane at order 4', snapshot: S, command: addLane(4), expected: addLane(3) },
  { name: 'addLane at order 99', snapshot: S, command: addLane(99), expected: addLane(3) },
  {
    name: 'addLane in an empty journey, never below 0',
    snapshot: EMPTY,
    command: addLane(5),
    expected: addLane(0),
  },
  {
    name: 'moveStage past the last index (3 of 3 stages)',
    snapshot: S,
    command: moveStage(arrive, 3),
    expected: moveStage(arrive, 2),
  },
  {
    name: 'moveStage to index 99',
    snapshot: S,
    command: moveStage(assess, 99),
    expected: moveStage(assess, 2),
  },
  {
    name: 'moveLane past the last index (3 of 3 lanes)',
    snapshot: S,
    command: moveLane(patient, 3),
    expected: moveLane(patient, 2),
  },
  {
    name: 'moveLane to index 99',
    snapshot: S,
    command: moveLane(ward, 99),
    expected: moveLane(ward, 2),
  },
  {
    name: 'addElement past the cell count (slot 3 of 2)',
    snapshot: S,
    command: addElement(assess, ward, 3),
    expected: addElement(assess, ward, 2),
  },
  {
    name: 'addElement at slot 99',
    snapshot: S,
    command: addElement(assess, ward, 99),
    expected: addElement(assess, ward, 2),
  },
  {
    name: 'addElement into an empty cell, never below 0',
    snapshot: S,
    command: addElement(goHome, ward, 4),
    expected: addElement(goHome, ward, 0),
  },
  {
    name: 'addElement into a cell of one (slot 2 of 1)',
    snapshot: S,
    command: addElement(arrive, patient, 2),
    expected: addElement(arrive, patient, 1),
  },
  {
    name: 'moveElement within its own cell, past the others (slot 2, one other)',
    snapshot: S,
    command: moveElement(E.assessFrailty, assess, ward, 2),
    expected: moveElement(E.assessFrailty, assess, ward, 1),
  },
  {
    name: 'moveElement within its own cell to slot 99',
    snapshot: S,
    command: moveElement(E.bookTransport, assess, ward, 99),
    expected: moveElement(E.bookTransport, assess, ward, 1),
  },
  {
    name: 'moveElement into another cell, past its count (slot 2 of 1)',
    snapshot: S,
    command: moveElement(E.assessFrailty, arrive, ward, 2),
    expected: moveElement(E.assessFrailty, arrive, ward, 1),
  },
  {
    name: 'moveElement into an empty cell, never below 0',
    snapshot: S,
    command: moveElement(E.assessFrailty, goHome, ward, 5),
    expected: moveElement(E.assessFrailty, goHome, ward, 0),
  },
  {
    name: 'moveElement within a cell that holds only itself, never below 0',
    snapshot: S,
    command: moveElement(E.draftLetter, assess, agent, 3),
    expected: moveElement(E.draftLetter, assess, agent, 0),
  },
  {
    name: 'attachMetric past the list length (index 2 of 1)',
    snapshot: R,
    command: attachMetric(fixtureOutcome.id, N(30), 2),
    expected: attachMetric(fixtureOutcome.id, N(30), 1),
  },
  {
    name: 'attachMetric at index 99',
    snapshot: R,
    command: attachMetric(fixtureOutcome.id, N(30), 99),
    expected: attachMetric(fixtureOutcome.id, N(30), 1),
  },
  {
    name: 'attachMetric to an outcome with two metrics (index 3 of 2)',
    snapshot: R,
    command: attachMetric(RICH_IDS.businessOutcome, N(30), 3),
    expected: attachMetric(RICH_IDS.businessOutcome, N(30), 2),
  },
  {
    name: 'addHardLimit past the list length (index 3 of 2)',
    snapshot: R,
    command: addHardLimit(3),
    expected: addHardLimit(2),
  },
  {
    name: 'addHardLimit at index 99',
    snapshot: R,
    command: addHardLimit(99),
    expected: addHardLimit(2),
  },
  {
    name: 'addDetailPage past the page count (index 3 of 2)',
    snapshot: R,
    command: addDetailPage(E.assessFrailty, 3),
    expected: addDetailPage(E.assessFrailty, 2),
  },
  {
    name: 'addDetailPage on an element with no pages, never below 0',
    snapshot: R,
    command: addDetailPage(E.leaveWard, 4),
    expected: addDetailPage(E.leaveWard, 0),
  },
  {
    name: 'addDetailPage on an element with one page (index 2 of 1)',
    snapshot: R,
    command: addDetailPage(E.arriveOnWard, 2),
    expected: addDetailPage(E.arriveOnWard, 1),
  },
];

describe('clampPositions', () => {
  it.each(IN_RANGE)('returns the same object for $name', ({ snapshot, command }) => {
    expect(clampPositions(snapshot, command)).toBe(command);
  });

  it.each(CLAMPED)(
    'lowers a position that is too high: $name',
    ({ snapshot, command, expected }) => {
      const clamped = clampPositions(snapshot, command);
      // Only the position changed: the expected command is the same builder with the clamped value.
      expect(clamped).toStrictEqual(expected);
      expect(clamped).not.toBe(command);
      // The result is in range, so clamping it again changes nothing.
      expect(clampPositions(snapshot, clamped)).toBe(clamped);
    },
  );

  it('leaves an optional index that was left out alone, with no key added', () => {
    for (const [snapshot, command] of [
      [R, attachMetric(fixtureOutcome.id, N(30))],
      [R, addHardLimit()],
      [R, addDetailPage(E.assessFrailty)],
      [sourcedJourneySnapshot, addSource(E.assessFrailty)],
    ] as const) {
      const clamped = clampPositions(snapshot, command);
      expect(clamped).toBe(command);
      expect(Object.hasOwn(clamped, 'index')).toBe(false);
    }
  });

  it('measures on the snapshot it is given, so the same command clamps differently', () => {
    const command = addStage(3);
    expect(clampPositions(S, command)).toBe(command);
    expect(clampPositions(EMPTY, command)).toStrictEqual(addStage(0));
    const withFewerStages = mustApply(S, {
      type: 'removeStage',
      stageId: goHome,
      cascade: true,
    }).snapshot;
    expect(clampPositions(withFewerStages, command)).toStrictEqual(addStage(2));
  });

  it("holds addSource's index to the element's source count (D38)", () => {
    const SRC = sourcedJourneySnapshot;
    // "Ready to go home?" has two sources, "Leave the ward" one, "Book transport" none.
    expect(clampPositions(SRC, addSource(E.assessFrailty, 2))).toStrictEqual(
      addSource(E.assessFrailty, 2),
    );
    const inRange = addSource(E.assessFrailty, 1);
    expect(clampPositions(SRC, inRange)).toBe(inRange);
    expect(clampPositions(SRC, addSource(E.assessFrailty, 7))).toStrictEqual(
      addSource(E.assessFrailty, 2),
    );
    expect(clampPositions(SRC, addSource(E.leaveWard, 5))).toStrictEqual(addSource(E.leaveWard, 1));
    expect(clampPositions(SRC, addSource(E.bookTransport, 3))).toStrictEqual(
      addSource(E.bookTransport, 0),
    );
    // An element that isn't there: unchanged, for apply to reject.
    const nowhere = addSource(N(99), 4);
    expect(clampPositions(SRC, nowhere)).toBe(nowhere);
  });

  it('counts a cell with the elements it holds now', () => {
    const command = addElement(assess, ward, 2);
    expect(clampPositions(S, command)).toBe(command);
    const shorter = mustApply(S, { type: 'removeElement', elementId: E.bookTransport }).snapshot;
    expect(clampPositions(shorter, command)).toStrictEqual(addElement(assess, ward, 1));
  });
});

// --- previewSuggestion -------------------------------------------------------------------------

/** A suggestion that adds a Review stage after Go home, with an element, a link and an outcome. */
const REVIEW_STAGE = N(10);
const REVIEW_ELEMENT = N(11);
const REVIEW_LINK = N(12);
const REVIEW_OUTCOME = N(13);

const REVIEW: readonly Command[] = deepFreeze([
  addStage(3, REVIEW_STAGE), // 0
  addElement(REVIEW_STAGE, ward, 0, REVIEW_ELEMENT), // 1
  linkElements(REVIEW_LINK, E.admissionCheck, REVIEW_ELEMENT), // 2
  addOutcome(REVIEW_OUTCOME, REVIEW_STAGE), // 3
  deepFreeze<Command>({
    type: 'setIntendedOutcome',
    stageId: REVIEW_STAGE,
    intendedOutcome: 'Plan agreed',
  }), // 4
]);

const ASSISTANT: Actor = { kind: 'assistant', client: 'claude-code' };

function selection(length: number, ...ticked: number[]): boolean[] {
  return Array.from({ length }, (_, index) => ticked.includes(index));
}

describe('previewSuggestion', () => {
  it('applies every line when all are selected (null), the same as applyAll', () => {
    const preview = previewSuggestion(S, REVIEW, null, fixedActor);
    expect(preview.failed).toStrictEqual([]);
    expect(preview.lines.map((line) => line.status)).toStrictEqual(Array(5).fill('applied'));
    expect(preview.lines.map((line) => line.selected)).toStrictEqual(Array(5).fill(true));
    expect(preview.lines.map((line) => line.index)).toStrictEqual([0, 1, 2, 3, 4]);
    expect(preview.after).toStrictEqual(mustApplyAll(S, REVIEW));
    // The commands are in range, so they come back untouched.
    for (const [index, line] of preview.lines.entries()) {
      expect(line.command).toBe(REVIEW[index]);
      expect(line.error).toBeUndefined();
    }
  });

  it('gives the same result for null and for a list of true', () => {
    expect(
      previewSuggestion(
        S,
        REVIEW,
        REVIEW.map(() => true),
        fixedActor,
      ),
    ).toStrictEqual(previewSuggestion(S, REVIEW, null, fixedActor));
  });

  it('skips every line when none is selected, and leaves the journey as it was', () => {
    const preview = previewSuggestion(S, REVIEW, selection(5), fixedActor);
    expect(preview.after).toBe(S);
    expect(preview.after).toStrictEqual(S);
    expect(preview.failed).toStrictEqual([]);
    for (const [index, line] of preview.lines.entries()) {
      expect(line).toStrictEqual({
        index,
        selected: false,
        status: 'skipped',
        command: REVIEW[index],
        events: [],
        touched: [],
      });
      expect(line.command).toBe(REVIEW[index]);
    }
  });

  it('applies a subset in order and skips the rest', () => {
    const preview = previewSuggestion(S, REVIEW, selection(5, 0, 1, 4), fixedActor);
    expect(preview.lines.map((line) => line.status)).toStrictEqual([
      'applied',
      'applied',
      'skipped',
      'skipped',
      'applied',
    ]);
    expect(preview.lines.map((line) => line.selected)).toStrictEqual([
      true,
      true,
      false,
      false,
      true,
    ]);
    expect(preview.failed).toStrictEqual([]);
    expect(preview.after).toStrictEqual(
      mustApplyAll(
        S,
        [REVIEW[0], REVIEW[1], REVIEW[4]].filter((c) => c !== undefined),
      ),
    );
  });

  it('reports the events of an applied line and the ids they name, sorted', () => {
    const preview = previewSuggestion(S, REVIEW, null, fixedActor);
    const addedElement = preview.lines[1];
    expect(addedElement?.events).toStrictEqual([
      { type: 'added', entity: 'element', id: REVIEW_ELEMENT },
    ]);
    expect(addedElement?.touched).toStrictEqual([REVIEW_ELEMENT]);
    expect(preview.lines[2]?.touched).toStrictEqual([REVIEW_LINK]);
    expect(preview.lines[4]?.events).toStrictEqual([
      { type: 'changed', entity: 'stage', id: REVIEW_STAGE },
    ]);
  });

  it('names every entity a cascade touches once, in order', () => {
    const removeAssess = deepFreeze<Command>({
      type: 'removeStage',
      stageId: assess,
      cascade: true,
    });
    const preview = previewSuggestion(S, [removeAssess], null, fixedActor);
    const line = preview.lines[0];
    expect(line?.status).toBe('applied');
    const events = mustApply(S, removeAssess).events;
    expect(line?.events).toStrictEqual(events);
    const expected = [
      assess,
      E.assessFrailty,
      E.bookTransport,
      E.draftLetter,
      L.checkToAssess,
      L.transportToLeave,
      L.letterToAssess,
    ].sort();
    expect(line?.touched).toStrictEqual(expected);
    expect(new Set(line?.touched).size).toBe(line?.touched.length);
    expect(line?.touched).toStrictEqual([...(line?.touched ?? [])].sort());
  });

  it('does not change what the actor is: an assistant gets the same result as a person', () => {
    expect(previewSuggestion(S, REVIEW, null, ASSISTANT)).toStrictEqual(
      previewSuggestion(S, REVIEW, null, fixedActor),
    );
  });

  describe('when a later line needs an unticked one', () => {
    // Line 1 (the element) is unticked, so line 2 (the link to it) can't find it.
    const preview = previewSuggestion(S, REVIEW, selection(5, 0, 2, 3, 4), fixedActor);

    it('fails the line with NOT_FOUND, naming the missing id', () => {
      const line = preview.lines[2];
      expect(line?.status).toBe('failed');
      expect(line?.selected).toBe(true);
      expect(line?.error?.code).toBe('NOT_FOUND');
      expect(line?.error?.message).toContain(REVIEW_ELEMENT);
      expect(line?.events).toStrictEqual([]);
      expect(line?.touched).toStrictEqual([]);
      expect(preview.failed).toStrictEqual([2]);
    });

    it('lets later lines run and leaves the journey as the failed line found it', () => {
      expect(preview.lines.map((line) => line.status)).toStrictEqual([
        'applied',
        'skipped',
        'failed',
        'applied',
        'applied',
      ]);
      expect(preview.after).toStrictEqual(
        mustApplyAll(
          S,
          [REVIEW[0], REVIEW[3], REVIEW[4]].filter((c) => c !== undefined),
        ),
      );
      expect(preview.after.links[REVIEW_LINK]).toBeUndefined();
      expect(preview.after.outcomes[REVIEW_OUTCOME]).toBeDefined();
    });
  });

  describe('when clamping changes what a later line does', () => {
    // Line 0 adds a third element to Assess × Ward Staff; line 1 adds a fourth at slot 3, the end.
    const first = addElement(assess, ward, 2, N(20), 'First addition');
    const second = addElement(assess, ward, 3, N(21), 'Second addition');
    const lines = [first, second];

    it('fails without clamping, which is why the lines are clamped', () => {
      expect(codeOf(apply(S, second, fixedActor))).toBe('INVALID_POSITION');
    });

    it('puts the line at the end of the now-shorter cell when line 0 is unticked', () => {
      const preview = previewSuggestion(S, lines, selection(2, 1), fixedActor);
      expect(preview.failed).toStrictEqual([]);
      expect(preview.lines[0]?.status).toBe('skipped');
      expect(preview.lines[0]?.command).toBe(first);
      expect(preview.lines[1]?.status).toBe('applied');
      // The command is the clamped one, the one that was applied.
      expect(preview.lines[1]?.command).toStrictEqual(
        addElement(assess, ward, 2, N(21), 'Second addition'),
      );
      expect(preview.lines[1]?.command).not.toBe(second);
      expect(cellOf(preview.after, assess, ward)).toStrictEqual([
        E.assessFrailty,
        E.bookTransport,
        N(21),
      ]);
      expect(entityAt(preview.after.elements, N(21)).slot).toBe(2);
    });

    it('keeps the position when both lines are ticked', () => {
      const preview = previewSuggestion(S, lines, null, fixedActor);
      expect(preview.lines[1]?.command).toBe(second);
      expect(cellOf(preview.after, assess, ward)).toStrictEqual([
        E.assessFrailty,
        E.bookTransport,
        N(20),
        N(21),
      ]);
    });

    it('clamps a stage added after an unticked one, so it still lands at the end', () => {
      const stages = [addStage(3, N(22), 'One'), addStage(4, N(23), 'Two')];
      const preview = previewSuggestion(S, stages, selection(2, 1), fixedActor);
      expect(preview.failed).toStrictEqual([]);
      expect(preview.lines[1]?.command).toStrictEqual(addStage(3, N(23), 'Two'));
      expect(preview.after.journey.stageIds).toStrictEqual([arrive, assess, goHome, N(23)]);
    });
  });

  describe('when a created id is lost although the line that creates it is ticked', () => {
    // Ticking what a line needs makes sure its ids exist, but a line can still fail for another
    // reason, and the lines after it then fail with NOT_FOUND. The root cause is the first failure.
    it('reports the creator first when it fails for another reason', () => {
      const commands = [
        deepFreeze<Command>({ type: 'unlinkElements', linkId: L.checkToAssess }), // 0
        linkElements(N(60), E.admissionCheck, E.assessFrailty), // 1: the same pair the base links
        deepFreeze<Command>({ type: 'unlinkElements', linkId: N(60) }), // 2
      ];
      expect(lineDependencies(S, commands)).toStrictEqual([[], [], [1]]);
      // Line 0 is unticked, so the base's link is still there and line 1 would duplicate it.
      const preview = previewSuggestion(S, commands, [false, true, true], fixedActor);
      expect(preview.failed).toStrictEqual([1, 2]);
      expect(preview.lines[1]?.error?.code).toBe('DUPLICATE_LINK');
      expect(preview.lines[2]?.error?.code).toBe('NOT_FOUND');
      expect(preview.lines[2]?.error?.message).toContain(N(60));
    });

    it('fails a later line when a ticked cascade removes the element an unticked move would save', () => {
      const commands = [
        addElement(goHome, ward, 0, N(61), 'Wait for transport'), // 0
        moveElement(N(61), arrive, ward, 1), // 1: takes it out of Go home
        deepFreeze<Command>({ type: 'removeStage', stageId: goHome, cascade: true }), // 2
        deepFreeze<Command>({ type: 'removeElement', elementId: N(61) }), // 3
      ];
      expect(mustApplyAll(S, commands).elements[N(61)]).toBeUndefined();
      expect(lineDependencies(S, commands)).toStrictEqual([[], [0], [], [0]]);
      // Line 1 is unticked, so the element is still in Go home when line 2 removes the stage.
      const preview = previewSuggestion(S, commands, [true, false, true, true], fixedActor);
      expect(preview.failed).toStrictEqual([3]);
      expect(preview.lines[2]?.events).toContainEqual({
        type: 'removed',
        entity: 'element',
        id: N(61),
      });
      expect(preview.lines[3]?.error?.code).toBe('NOT_FOUND');
      expect(preview.lines[3]?.error?.message).toContain(N(61));
    });
  });

  it('keeps the clamped command on a line that then fails', () => {
    // Order 9 is clamped to 3, but the id is already a stage's, so apply rejects it.
    const clash = addStage(9, assess);
    const preview = previewSuggestion(S, [clash], null, fixedActor);
    expect(preview.lines[0]?.status).toBe('failed');
    expect(preview.lines[0]?.error?.code).toBe('DUPLICATE_ID');
    expect(preview.lines[0]?.command).toStrictEqual(addStage(3, assess));
    expect(preview.after).toBe(S);
  });

  it('lists the selected lines that failed, ascending, and not the unticked ones', () => {
    const commands = [
      renameStage(N(90)), // 0: NOT_FOUND
      addStage(3, N(24)), // 1: applies
      deepFreeze<Command>({ type: 'removeStage', stageId: assess }), // 2: STAGE_NOT_EMPTY
      deepFreeze<Command>({ type: 'unlinkElements', linkId: N(91) }), // 3: NOT_FOUND
      deepFreeze<Command>({ type: 'removeLane', laneId: ward }), // 4: LANE_NOT_EMPTY
    ];
    const all = previewSuggestion(S, commands, null, fixedActor);
    expect(all.failed).toStrictEqual([0, 2, 3, 4]);
    expect(all.lines.map((line) => line.error?.code)).toStrictEqual([
      'NOT_FOUND',
      undefined,
      'STAGE_NOT_EMPTY',
      'NOT_FOUND',
      'LANE_NOT_EMPTY',
    ]);
    expect(all.after).toStrictEqual(mustApplyAll(S, [addStage(3, N(24))]));

    const some = previewSuggestion(S, commands, [true, true, true, false, false], fixedActor);
    expect(some.failed).toStrictEqual([0, 2]);
    expect(some.lines[3]?.status).toBe('skipped');
    expect(some.lines[4]?.status).toBe('skipped');
  });

  it('does nothing for an empty suggestion', () => {
    const preview = previewSuggestion(S, [], null, fixedActor);
    expect(preview).toStrictEqual({ after: S, lines: [], failed: [] });
    expect(preview.after).toBe(S);
    expect(previewSuggestion(S, [], [], fixedActor)).toStrictEqual(preview);
  });

  it('throws a plain Error when the selection is not as long as the commands', () => {
    expect(() => previewSuggestion(S, REVIEW, [true, true], fixedActor)).toThrow(Error);
    expect(() => previewSuggestion(S, REVIEW, selection(6), fixedActor)).toThrow(Error);
    expect(() => previewSuggestion(S, [], [true], fixedActor)).toThrow(Error);
    expect(() => previewSuggestion(S, REVIEW, [], fixedActor)).toThrow(/5 commands/);
    // null is always fine, and so is an exact match.
    expect(() => previewSuggestion(S, REVIEW, null, fixedActor)).not.toThrow();
    expect(() => previewSuggestion(S, REVIEW, selection(5), fixedActor)).not.toThrow();
  });

  it('never mutates its inputs (the commands, the selection and the base are frozen)', () => {
    const frozenSelection = deepFreeze(selection(5, 0, 1, 2, 3, 4));
    expect(() => previewSuggestion(S, REVIEW, frozenSelection, fixedActor)).not.toThrow();
    expect(() => previewSuggestion(R, REVIEW, null, fixedActor)).not.toThrow();
  });

  it('is repeatable: the same inputs give the same preview', () => {
    const picked = selection(5, 0, 2, 3);
    expect(previewSuggestion(S, REVIEW, picked, fixedActor)).toStrictEqual(
      previewSuggestion(S, REVIEW, picked, fixedActor),
    );
  });
});

// --- lineDependencies --------------------------------------------------------------------------

interface DependencyCase {
  name: string;
  base: JourneySnapshot;
  commands: Command[];
  expected: number[][];
}

const DEPENDENCIES: DependencyCase[] = [
  {
    name: 'addStage: a later line that uses the stage needs it',
    base: S,
    commands: [addStage(3, N(40)), renameStage(N(40))],
    expected: [[], [0]],
  },
  {
    name: 'addLane: a later line that uses the lane needs it',
    base: S,
    commands: [addLane(3, N(40)), moveLane(N(40), 0)],
    expected: [[], [0]],
  },
  {
    name: 'addElement: a later line that uses the element needs it',
    base: S,
    commands: [
      addElement(assess, ward, 0, N(40)),
      moveElement(N(40), goHome, ward, 0),
      deepFreeze<Command>({ type: 'removeElement', elementId: N(40) }),
    ],
    expected: [[], [0], [0]],
  },
  {
    name: 'linkElements: a later line that uses the link needs it',
    base: S,
    commands: [
      linkElements(N(40), E.admissionCheck, E.leaveWard),
      deepFreeze<Command>({ type: 'unlinkElements', linkId: N(40) }),
    ],
    expected: [[], [0]],
  },
  {
    name: 'addOutcome: a later line that uses the outcome needs it',
    base: S,
    commands: [
      addOutcome(N(40), assess),
      attachMetric(N(40), N(41)),
      deepFreeze<Command>({ type: 'removeOutcome', outcomeId: N(40) }),
    ],
    expected: [[], [0], [0]],
  },
  {
    name: 'addDetailPage: a later line that uses the page needs it',
    base: S,
    commands: [
      addDetailPage(E.assessFrailty, undefined, N(40)),
      deepFreeze<Command>({ type: 'updateDetailPage', pageId: N(40), patch: { body: 'More' } }),
      deepFreeze<Command>({ type: 'removeDetailPage', pageId: N(40) }),
    ],
    expected: [[], [0], [0]],
  },
  {
    name: 'addHardLimit: a later line that uses the hard limit needs it (and the purpose)',
    base: R,
    commands: [addHardLimit(undefined, N(40)), removeHardLimit(N(40))],
    expected: [[], [0]],
  },
  {
    name: 'setPurpose, when there is no purpose: a later line that uses its id needs it',
    base: S,
    commands: [setPurpose(N(40)), setPurpose(N(40))],
    expected: [[], [0]],
  },
  {
    name: 'a link needs the lines that create both of its ends',
    base: S,
    commands: [
      addElement(assess, ward, 0, N(40), 'First'),
      addElement(assess, ward, 0, N(41), 'Second'),
      linkElements(N(42), N(40), N(41)),
    ],
    expected: [[], [], [0, 1]],
  },
  {
    name: 'a link with one end made earlier and one that exists needs only the earlier one',
    base: S,
    commands: [
      addElement(assess, ward, 0, N(40)),
      linkElements(N(41), E.admissionCheck, N(40)),
      linkElements(N(42), N(40), E.leaveWard),
    ],
    expected: [[], [0], [0]],
  },
  {
    name: 'an element needs both the stage and the lane made earlier',
    base: S,
    commands: [
      addLane(3, N(40)),
      addStage(3, N(41)),
      // The stage is named before the lane in the payload, but the needs are listed ascending.
      addElement(N(41), N(40), 0, N(42)),
    ],
    expected: [[], [], [0, 1]],
  },
  {
    name: 'a hard limit needs the lines that create what it applies to',
    base: R,
    commands: [
      addStage(3, N(40)),
      addElement(assess, ward, 0, N(41)),
      addHardLimit(undefined, N(42), [N(40), N(41), E.leaveWard]),
    ],
    expected: [[], [], [0, 1]],
  },
  {
    name: 'a line that uses only ids the base already has needs nothing',
    base: S,
    commands: [
      renameStage(assess),
      addElement(assess, ward, 0, N(40)),
      moveElement(E.assessFrailty, goHome, patient, 0),
      linkElements(N(41), E.admissionCheck, E.leaveWard),
      deepFreeze<Command>({ type: 'removeStage', stageId: goHome, cascade: true }),
    ],
    expected: [[], [], [], [], []],
  },
  {
    name: 'a line does not need its own created id, nor an earlier line that made the same id',
    base: S,
    commands: [addStage(3, N(40), 'First'), addStage(4, N(40), 'Again')],
    expected: [[], []],
  },
  {
    name: 'a line does not need a later line, even one that creates an id it uses',
    base: S,
    commands: [renameStage(N(40)), addStage(3, N(40))],
    expected: [[], []],
  },
  {
    name: 'a line that uses an id twice needs its creator once',
    base: S,
    commands: [addElement(assess, ward, 0, N(40)), linkElements(N(41), N(40), N(40))],
    expected: [[], [0]],
  },
  {
    name: 'finds an id anywhere in the payload, such as deep inside the freshness',
    base: S,
    commands: [
      addStage(3, N(40)),
      deepFreeze<Command>({
        type: 'addElement',
        element: {
          id: N(41),
          stageId: assess,
          laneId: ward,
          slot: 0,
          type: 'action',
          title: 'Checked on a branch',
          freshness: {
            verifiedAt: fixedFreshness.verifiedAt,
            verifiedBy: { kind: 'branch', branchId: N(40) },
          },
        },
      }),
    ],
    expected: [[], [0]],
  },
  {
    name: 'ignores an id that only appears inside longer text',
    base: S,
    commands: [
      addStage(3, N(40)),
      addElement(assess, ward, 0, N(41), `Follow up on ${N(40)} soon`),
    ],
    expected: [[], []],
  },
  {
    name: 'a suggestion with no lines has no dependencies',
    base: S,
    commands: [],
    expected: [],
  },
];

describe('lineDependencies', () => {
  it.each(DEPENDENCIES)('$name', ({ base, commands, expected }) => {
    expect(lineDependencies(base, commands)).toStrictEqual(expected);
  });

  it('gives one entry per line, each ascending, without repeats, and only earlier lines', () => {
    const deps = lineDependencies(S, [
      ...REVIEW,
      renameStage(REVIEW_STAGE),
      linkElements(N(50), REVIEW_ELEMENT, REVIEW_ELEMENT),
    ]);
    expect(deps).toHaveLength(7);
    expect(deps).toStrictEqual([[], [0], [1], [0], [0], [0], [1]]);
    for (const [line, needs] of deps.entries()) {
      expect(needs).toStrictEqual([...new Set(needs)].sort((a, b) => a - b));
      expect(needs.every((needed) => needed < line)).toBe(true);
    }
  });

  describe('the purpose rule', () => {
    it('needs the line that creates the purpose when the base has none', () => {
      const deps = lineDependencies(S, [
        setPurpose(N(40)), // 0: creates the purpose
        addHardLimit(undefined, N(41)), // 1
        removeHardLimit(N(41)), // 2: the hard limit, and the purpose
        CLEAR_PURPOSE, // 3
      ]);
      expect(deps).toStrictEqual([[], [0], [0, 1], [0]]);
    });

    it('needs only the line that creates it, not a later one that updates it', () => {
      const deps = lineDependencies(S, [
        setPurpose(N(40)), // 0: creates
        setPurpose(N(40)), // 1: updates (needs 0 for the id)
        addHardLimit(undefined, N(41)), // 2: needs the creator only
        CLEAR_PURPOSE, // 3
      ]);
      expect(deps).toStrictEqual([[], [0], [0], [0]]);
    });

    it('needs nothing when the base already has a purpose', () => {
      const deps = lineDependencies(R, [
        deepFreeze<Command>({
          type: 'setPurpose',
          purpose: { id: RICH_IDS.purpose, identity: 'New', intent: 'New', operations: 'New' },
        }),
        addHardLimit(undefined, N(41)),
        removeHardLimit(fixtureHardLimits.carer.id),
        CLEAR_PURPOSE,
      ]);
      expect(deps).toStrictEqual([[], [], [], []]);
    });

    it('needs nothing when the suggestion never creates the purpose', () => {
      const deps = lineDependencies(S, [
        addHardLimit(undefined, N(41)),
        removeHardLimit(N(42)),
        CLEAR_PURPOSE,
      ]);
      expect(deps).toStrictEqual([[], [], []]);
    });

    it('does not make other lines need the purpose', () => {
      const deps = lineDependencies(S, [
        setPurpose(N(40)),
        addStage(3, N(41)),
        renameStage(assess),
      ]);
      expect(deps).toStrictEqual([[], [], []]);
    });
  });

  it('never mutates its inputs', () => {
    expect(() => lineDependencies(R, REVIEW)).not.toThrow();
  });

  it('makes a line need the line that added the source it names (D38)', () => {
    const source = (id: Id): Command =>
      deepFreeze<Command>({
        type: 'addSource',
        elementId: E.leaveWard,
        source: { id, label: 'Policy', freshness: fixedFreshness },
      });
    const carrying = deepFreeze<Command>({
      type: 'addElement',
      element: {
        id: N(60),
        stageId: goHome,
        laneId: ward,
        slot: 0,
        type: 'action',
        title: 'Call the family',
        freshness: fixedFreshness,
        sources: [{ id: N(61), label: 'Script', freshness: fixedFreshness }],
      },
    });
    const deps = lineDependencies(S, [
      source(N(62)), // 0
      carrying, // 1: creates the element and its source
      deepFreeze<Command>({ type: 'updateSource', sourceId: N(62), patch: { label: 'P2' } }), // 2
      deepFreeze<Command>({ type: 'removeSource', sourceId: N(61) }), // 3
      deepFreeze<Command>({
        type: 'addSource',
        elementId: N(60),
        source: { id: N(63), label: 'Contacts', freshness: fixedFreshness },
      }), // 4
      deepFreeze<Command>({ type: 'removeSource', sourceId: fixtureSources.dischargePolicy.id }), // 5
    ]);
    expect(deps).toStrictEqual([[], [], [0], [1], [1], []]);
  });

  it('makes a line need the lines that added the touchpoints and cast members it names (M8)', () => {
    const deps = lineDependencies(S, [
      deepFreeze<Command>({
        type: 'addTouchpoint',
        touchpoint: { id: N(70), name: '111', kind: 'channel' },
      }), // 0
      deepFreeze<Command>({
        type: 'addCastMember',
        member: { id: N(71), name: 'Grace', role: 'Older person', look: {} },
      }), // 1
      deepFreeze<Command>({
        type: 'updateElement',
        elementId: E.leaveWard,
        patch: {
          touchpointIds: [N(70)],
          picture: {
            kind: 'scene',
            recipe: { v: 1, setting: { kind: 'kitchen' }, people: [{ who: N(71) }], props: [] },
            description: 'Grace rings 111.',
          },
        },
      }), // 2
      deepFreeze<Command>({
        type: 'updateTouchpoint',
        touchpointId: N(70),
        patch: { ownerRole: 'NHS 111' },
      }), // 3
      deepFreeze<Command>({ type: 'removeCastMember', memberId: N(71) }), // 4
      deepFreeze<Command>({
        type: 'addTouchpoint',
        touchpoint: { id: N(72), name: 'Home', kind: 'place' },
      }), // 5
    ]);
    expect(deps).toStrictEqual([[], [], [0, 1], [0], [1], []]);
  });
});

// --- dependencyClosure -------------------------------------------------------------------------

describe('dependencyClosure', () => {
  // A chain: 3 needs 2, 2 needs 1, 1 needs 0.
  const CHAIN: number[][] = deepFreeze([[], [0], [1], [2]]);
  // A diamond: 3 needs 1 and 2, which both need 0.
  const DIAMOND: number[][] = deepFreeze([[], [0], [0], [1, 2]]);

  it('follows a chain down to everything a line needs', () => {
    expect(dependencyClosure(CHAIN, 3, 'needs')).toStrictEqual([0, 1, 2]);
    expect(dependencyClosure(CHAIN, 2, 'needs')).toStrictEqual([0, 1]);
    expect(dependencyClosure(CHAIN, 1, 'needs')).toStrictEqual([0]);
    expect(dependencyClosure(CHAIN, 0, 'needs')).toStrictEqual([]);
  });

  it('follows a chain up to everything that needs a line', () => {
    expect(dependencyClosure(CHAIN, 0, 'neededBy')).toStrictEqual([1, 2, 3]);
    expect(dependencyClosure(CHAIN, 1, 'neededBy')).toStrictEqual([2, 3]);
    expect(dependencyClosure(CHAIN, 2, 'neededBy')).toStrictEqual([3]);
    expect(dependencyClosure(CHAIN, 3, 'neededBy')).toStrictEqual([]);
  });

  it('counts a line once in a diamond', () => {
    expect(dependencyClosure(DIAMOND, 3, 'needs')).toStrictEqual([0, 1, 2]);
    expect(dependencyClosure(DIAMOND, 1, 'needs')).toStrictEqual([0]);
    expect(dependencyClosure(DIAMOND, 0, 'neededBy')).toStrictEqual([1, 2, 3]);
    expect(dependencyClosure(DIAMOND, 1, 'neededBy')).toStrictEqual([3]);
    expect(dependencyClosure(DIAMOND, 2, 'neededBy')).toStrictEqual([3]);
    expect(dependencyClosure(DIAMOND, 3, 'neededBy')).toStrictEqual([]);
  });

  it('sorts ascending whatever order the edges are in, and leaves out the start', () => {
    const deps = deepFreeze([[], [], [], [1, 0], [3, 2], [4]]);
    expect(dependencyClosure(deps, 5, 'needs')).toStrictEqual([0, 1, 2, 3, 4]);
    expect(dependencyClosure(deps, 0, 'neededBy')).toStrictEqual([3, 4, 5]);
    expect(dependencyClosure(deps, 5, 'needs')).not.toContain(5);
    expect(dependencyClosure(deps, 0, 'neededBy')).not.toContain(0);
  });

  it('leaves out lines in a separate group', () => {
    const deps = deepFreeze([[], [0], [], [2]]);
    expect(dependencyClosure(deps, 1, 'needs')).toStrictEqual([0]);
    expect(dependencyClosure(deps, 3, 'needs')).toStrictEqual([2]);
    expect(dependencyClosure(deps, 0, 'neededBy')).toStrictEqual([1]);
    expect(dependencyClosure(deps, 2, 'neededBy')).toStrictEqual([3]);
  });

  it('gives an empty list for a line with no neighbours, an empty graph or a line out of range', () => {
    expect(dependencyClosure([[]], 0, 'needs')).toStrictEqual([]);
    expect(dependencyClosure([[]], 0, 'neededBy')).toStrictEqual([]);
    expect(dependencyClosure([], 0, 'needs')).toStrictEqual([]);
    expect(dependencyClosure(CHAIN, 9, 'needs')).toStrictEqual([]);
    expect(dependencyClosure(CHAIN, 9, 'neededBy')).toStrictEqual([]);
  });

  it('works on the dependencies of a real suggestion', () => {
    const deps = lineDependencies(S, REVIEW);
    // The link (2) needs the element (1), which needs the stage (0); the outcome and the intended
    // outcome (3, 4) need the stage only.
    expect(deps).toStrictEqual([[], [0], [1], [0], [0]]);
    expect(dependencyClosure(deps, 2, 'needs')).toStrictEqual([0, 1]);
    expect(dependencyClosure(deps, 3, 'needs')).toStrictEqual([0]);
    expect(dependencyClosure(deps, 0, 'neededBy')).toStrictEqual([1, 2, 3, 4]);
    expect(dependencyClosure(deps, 1, 'neededBy')).toStrictEqual([2]);
    expect(dependencyClosure(deps, 4, 'neededBy')).toStrictEqual([]);
  });

  it('is the other direction of the same graph: j is in needs(i) exactly when i is in neededBy(j)', () => {
    const deps = lineDependencies(S, [
      ...REVIEW,
      renameStage(REVIEW_STAGE),
      linkElements(N(50), REVIEW_ELEMENT, E.leaveWard),
    ]);
    for (const line of deps.keys()) {
      for (const other of deps.keys()) {
        expect(dependencyClosure(deps, line, 'needs').includes(other)).toBe(
          dependencyClosure(deps, other, 'neededBy').includes(line),
        );
      }
    }
  });
});
