import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { isEmptyDiff } from '../diff.js';
import { derivedId } from '../ids-derived.js';
import { checkInvariants } from '../invariants.js';
import { cellElementIds, snapshotIds } from '../snapshot.js';
import {
  arbIntents,
  detailedJourneySnapshot,
  entityAt,
  fixedActor,
  richJourneySnapshot,
  runIntents,
  smallJourneySnapshot,
  visualJourneySnapshot,
} from '../testing/index.js';
import type { Intent, IntentType } from '../testing/index.js';
import type { Element, Id, JourneySnapshot } from '../types.js';
import { branchOverlay } from './overlay.js';
import type { Overlay } from './overlay.js';

// Property tests for the branch overlay (BRANCH-CONTRACT 2.5 and 8). Each run starts from a
// fixture, applies random intents to get a base version, then more random intents to get the
// branch's state. Only the steps that applied count, so both snapshots are valid. Every snapshot
// `runIntents` returns is deep-frozen, so an overlay that changed its input would throw.

const RUNS = 300;
const MAX_BASE_INTENTS = 25;
const MAX_BRANCH_INTENTS = 25;
/** Each property must finish within two minutes, even on a busy machine. */
const TIMEOUT_MS = 120_000;
/** The branch's intents make ids from seeds past the base's, so the two runs never share an id. */
const BRANCH_SEED_OFFSET = 10_000;
/** A fixed seed for the coverage check, so it samples the same cases every time. */
const COVERAGE_SEED = 20_261_020;

const STARTS: readonly JourneySnapshot[] = [
  smallJourneySnapshot,
  detailedJourneySnapshot,
  richJourneySnapshot,
  visualJourneySnapshot,
];

/** The commands that move, add and remove things: half the branches use only these. */
const STRUCTURE_TYPES: readonly IntentType[] = [
  'addStage',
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
  'verifyElement',
  'addDetailPage',
];

type Input = [start: number, baseIntents: Intent[], branchIntents: Intent[]];

const arbInput: fc.Arbitrary<Input> = fc.tuple(
  fc.nat({ max: STARTS.length - 1 }),
  arbIntents({ maxLength: MAX_BASE_INTENTS }),
  fc
    .oneof(
      arbIntents({ maxLength: MAX_BRANCH_INTENTS }),
      arbIntents({ maxLength: MAX_BRANCH_INTENTS, types: STRUCTURE_TYPES }),
    )
    .map((intents) =>
      intents.map((intent) => ({ ...intent, seed: intent.seed + BRANCH_SEED_OFFSET })),
    ),
);

interface Case {
  base: JourneySnapshot;
  after: JourneySnapshot;
  overlay: Overlay;
}

/** The snapshot after every intent that applied. */
function finalState(start: JourneySnapshot, intents: readonly Intent[]): JourneySnapshot {
  return runIntents(start, intents, fixedActor).at(-1)?.after ?? start;
}

function caseOf([start, baseIntents, branchIntents]: Input): Case {
  const base = finalState(STARTS[start] ?? smallJourneySnapshot, baseIntents);
  const after = finalState(base, branchIntents);
  return { base, after, overlay: branchOverlay(base, after) };
}

function check(property: (overlayCase: Case) => void): void {
  fc.assert(
    fc.property(arbInput, (input) => {
      property(caseOf(input));
    }),
    { numRuns: RUNS },
  );
}

// --- Oracles, written here rather than shared with the code under test --------------------------

type Records = 'stages' | 'lanes' | 'elements' | 'links';
const RECORDS: readonly Records[] = ['stages', 'lanes', 'elements', 'links'];

/** Ids in `to`'s records of these kinds that aren't in `from`'s. */
function idsOnlyIn(to: JourneySnapshot, from: JourneySnapshot): Set<Id> {
  return new Set(
    RECORDS.flatMap((name) => Object.keys(to[name]).filter((id) => !Object.hasOwn(from[name], id))),
  );
}

/** Items sorted by `order`, renumbered 0 to n−1, keyed by id. */
function compactOrder<T extends { id: Id; order: number }>(items: readonly T[]): Record<Id, T> {
  const sorted = [...items].sort((a, b) => a.order - b.order);
  return Object.fromEntries(sorted.map((item, order) => [item.id, { ...item, order }]));
}

/** Elements renumbered 0 to n−1 within each cell, keeping their order there, keyed by id. */
function compactSlots(elements: readonly Element[]): Record<Id, Element> {
  const cells = new Map<string, Element[]>();
  for (const element of elements) {
    const key = `${element.stageId}|${element.laneId}`;
    cells.set(key, [...(cells.get(key) ?? []), element]);
  }
  return Object.fromEntries(
    [...cells.values()].flatMap((cell) =>
      [...cell]
        .sort((a, b) => a.slot - b.slot)
        .map((element, slot) => [element.id, { ...element, slot }]),
    ),
  );
}

/** The display with the ghosts and the removed items taken out, and orders and slots closed up. */
function withoutOverlay({ display, marks }: Overlay): JourneySnapshot {
  const extra = new Set<Id>([...marks.removed, ...marks.ghosts.keys()]);
  const kept = <T extends { id: Id }>(record: Readonly<Record<Id, T>>): T[] =>
    Object.values(record).filter(({ id }) => !extra.has(id));
  const rest = { ...display };
  delete rest.touchpoints;
  delete rest.cast;
  return {
    ...rest,
    journey: {
      ...display.journey,
      stageIds: display.journey.stageIds.filter((id) => !extra.has(id)),
      laneIds: display.journey.laneIds.filter((id) => !extra.has(id)),
    },
    stages: compactOrder(kept(display.stages)),
    lanes: compactOrder(kept(display.lanes)),
    elements: compactSlots(kept(display.elements)),
    links: Object.fromEntries(kept(display.links).map((link) => [link.id, link])),
    detailPages: Object.fromEntries(
      Object.values(display.detailPages)
        .filter((page) => !extra.has(page.elementId))
        .map((page) => [page.id, page]),
    ),
    // M8: the touchpoints and cast members that went back with a removed element.
    ...registry('touchpoints', kept(display.touchpoints ?? {})),
    ...registry('cast', kept(display.cast ?? {})),
  };
}

/** `{ [key]: items by id }`, or nothing when there are none: M8's registries go when empty. */
function registry<K extends 'touchpoints' | 'cast', T extends { id: Id }>(
  key: K,
  items: readonly T[],
): Partial<Record<K, Record<Id, T>>> {
  return items.length === 0
    ? {}
    : ({ [key]: Object.fromEntries(items.map((item) => [item.id, item])) } as Record<
        K,
        Record<Id, T>
      >);
}

/** Each record's keys in reverse order: the same snapshot, built in another order. */
function reversedKeys(snapshot: JourneySnapshot): JourneySnapshot {
  const reverse = <T>(record: Readonly<Record<Id, T>>): Record<Id, T> =>
    Object.fromEntries(Object.entries(record).reverse());
  return {
    ...snapshot,
    stages: reverse(snapshot.stages),
    lanes: reverse(snapshot.lanes),
    elements: reverse(snapshot.elements),
    links: reverse(snapshot.links),
    outcomes: reverse(snapshot.outcomes),
    detailPages: reverse(snapshot.detailPages),
    ...(snapshot.touchpoints === undefined ? {} : { touchpoints: reverse(snapshot.touchpoints) }),
    ...(snapshot.cast === undefined ? {} : { cast: reverse(snapshot.cast) }),
  };
}

// --- Properties --------------------------------------------------------------------------------

describe('branchOverlay, over random bases and branches', () => {
  it(
    '(a) displays every id of the branch, every removed item and every ghost',
    () => {
      check(({ after, overlay: { display, marks } }) => {
        const shown = new Set(snapshotIds(display));
        expect(snapshotIds(after).filter((id) => !shown.has(id))).toStrictEqual([]);
        expect([...marks.removed].filter((id) => !shown.has(id))).toStrictEqual([]);
        expect(
          [...marks.ghosts.keys()].filter((id) => display.elements[id] === undefined),
        ).toStrictEqual([]);
      });
    },
    TIMEOUT_MS,
  );

  it(
    '(b) marks what the branch adds, as the diff says, and the rest of the marks match the diff',
    () => {
      check(({ base, after, overlay: { marks, diff } }) => {
        const added = [diff.stages, diff.lanes, diff.elements, diff.links].flatMap((kind) =>
          kind.added.map(({ id }) => id),
        );
        expect(marks.added).toStrictEqual(new Set(added));
        expect(marks.added).toStrictEqual(idsOnlyIn(after, base));

        // A valid base's links all end at elements the display holds, so every removal shows.
        // M8: so do the touchpoints and cast members that a removed element brings back.
        const gone = diff.elements.removed;
        const returning = [
          ...diff.touchpoints.removed.filter(({ id }) =>
            gone.some((element) => element.touchpointIds?.includes(id) === true),
          ),
          ...diff.cast.removed.filter(({ id }) =>
            gone.some(
              ({ picture }) =>
                picture?.kind === 'scene' && picture.recipe.people.some(({ who }) => who === id),
            ),
          ),
        ].map(({ id }) => id);
        expect(marks.removed).toStrictEqual(new Set([...idsOnlyIn(base, after), ...returning]));

        const movedElements = diff.elements.moved.map(({ id }) => id);
        expect(marks.moved).toStrictEqual(
          new Set(
            [...diff.stages.moved, ...diff.lanes.moved].map(({ id }) => id).concat(movedElements),
          ),
        );
        expect(marks.ghosts).toStrictEqual(
          new Map(movedElements.map((id) => [derivedId(`ghost:${id}`), id])),
        );

        expect(marks.changed.has(after.journey.id)).toBe(!isEmptyDiff(diff));
        const changedElements = diff.elements.changed
          .filter(({ fields }) => fields.some(({ field }) => field !== 'freshness'))
          .map(({ id }) => id);
        expect(marks.changed).toStrictEqual(
          new Set([
            ...(isEmptyDiff(diff) ? [] : [after.journey.id]),
            ...[diff.stages, diff.lanes, diff.links].flatMap((kind) =>
              kind.changed.map(({ id }) => id),
            ),
            ...changedElements,
          ]),
        );
      });
    },
    TIMEOUT_MS,
  );

  it(
    "(c) gives back the branch's state when the ghosts and removed items are taken out",
    () => {
      check(({ after, overlay }) => {
        const back = withoutOverlay(overlay);
        expect(back.stages).toStrictEqual(after.stages);
        expect(back.lanes).toStrictEqual(after.lanes);
        expect(back.elements).toStrictEqual(after.elements);
        expect(back).toStrictEqual(after);
      });
    },
    TIMEOUT_MS,
  );

  it(
    '(d) keeps every invariant but DUPLICATE_LINK and DUPLICATE_TOUCHPOINT_NAME',
    () => {
      check(({ overlay: { display } }) => {
        // A returning link, or touchpoint (M8), may repeat one the branch added.
        const allowed = new Set(['DUPLICATE_LINK', 'DUPLICATE_TOUCHPOINT_NAME']);
        expect(checkInvariants(display).filter(({ code }) => !allowed.has(code))).toStrictEqual([]);
      });
    },
    TIMEOUT_MS,
  );

  it(
    '(e) is deterministic, takes deep-frozen inputs, and ignores the order records were built in',
    () => {
      check(({ base, after, overlay }) => {
        expect(Object.isFrozen(base) && Object.isFrozen(after.elements)).toBe(true);
        expect(branchOverlay(base, after)).toStrictEqual(overlay);
        expect(branchOverlay(reversedKeys(base), reversedKeys(after))).toStrictEqual(overlay);
      });
    },
    TIMEOUT_MS,
  );

  it(
    '(f) puts removed elements and ghosts in their base cells, built from their base selves',
    () => {
      check(({ base, overlay: { display, marks } }) => {
        const returning = new Map<Id, Element>();
        for (const id of marks.removed) {
          const element = base.elements[id];
          if (element !== undefined) {
            const shown = entityAt(display.elements, id);
            expect(shown).toStrictEqual({ ...element, slot: shown.slot });
            returning.set(id, element);
          }
        }
        for (const [ghostId, id] of marks.ghosts) {
          const element = entityAt(base.elements, id);
          const ghost = entityAt(display.elements, ghostId);
          expect(ghost).toStrictEqual({
            id: ghostId,
            stageId: element.stageId,
            laneId: element.laneId,
            slot: ghost.slot,
            type: element.type,
            title: element.title,
            ...(element.ownerRole === undefined ? {} : { ownerRole: element.ownerRole }),
            freshness: element.freshness,
            ...(element.type === 'agentTask' && element.agent !== undefined
              ? { agent: element.agent }
              : {}),
          });
          returning.set(ghostId, element);
        }
        // Within a cell, what goes back keeps its base order.
        const cells = new Set([...returning.values()].map((e) => `${e.stageId}|${e.laneId}`));
        for (const key of cells) {
          const [stageId = '', laneId = ''] = key.split('|');
          const inDisplayOrder = cellElementIds(display.elements, stageId, laneId).filter((id) =>
            returning.has(id),
          );
          const baseSlots = inDisplayOrder.map((id) => returning.get(id)?.slot ?? -1);
          expect(baseSlots).toStrictEqual([...baseSlots].sort((a, b) => a - b));
        }
      });
    },
    TIMEOUT_MS,
  );

  it(
    'reaches every rule: the generator makes branches that remove, move and add',
    () => {
      const seen = {
        removedStageHoldingElements: 0,
        removedLane: 0,
        removedElement: 0,
        removedLink: 0,
        movedToAnotherCell: 0,
        reorderedInItsCell: 0,
        ghostOfAgentTask: 0,
        removedElementWithPages: 0,
        added: 0,
        freshnessOnly: 0,
        movedStageOrLane: 0,
      };
      for (const input of fc.sample(arbInput, { numRuns: RUNS, seed: COVERAGE_SEED })) {
        const { base, overlay } = caseOf(input);
        const { marks, diff } = overlay;
        const removedElements = diff.elements.removed;
        seen.removedStageHoldingElements += diff.stages.removed.filter(({ id }) =>
          removedElements.some((element) => element.stageId === id),
        ).length;
        seen.removedLane += diff.lanes.removed.length;
        seen.removedElement += removedElements.length;
        seen.removedLink += diff.links.removed.length;
        seen.movedToAnotherCell += diff.elements.moved.filter(
          ({ from, to }) => from.stageId !== to.stageId || from.laneId !== to.laneId,
        ).length;
        seen.reorderedInItsCell += diff.elements.moved.filter(
          ({ from, to }) => from.stageId === to.stageId && from.laneId === to.laneId,
        ).length;
        seen.ghostOfAgentTask += [...marks.ghosts.values()].filter(
          (id) => base.elements[id]?.type === 'agentTask',
        ).length;
        seen.removedElementWithPages += removedElements.filter(
          (element) => element.detailIds !== undefined,
        ).length;
        seen.added += marks.added.size;
        seen.freshnessOnly += diff.elements.changed.filter(({ fields }) =>
          fields.every(({ field }) => field === 'freshness'),
        ).length;
        seen.movedStageOrLane += diff.stages.moved.length + diff.lanes.moved.length;
      }
      expect(
        Object.entries(seen)
          .filter(([, count]) => count === 0)
          .map(([rule]) => rule),
      ).toStrictEqual([]);
    },
    TIMEOUT_MS,
  );
});
