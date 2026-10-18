import type { Id, JourneySnapshot, LayoutEntity } from '@journeymapper/model';
import {
  arbIntents,
  emptyJourneySnapshot,
  fixedActor,
  fixtureId,
  richJourneySnapshot,
  runIntents,
  smallJourneySnapshot,
} from '@journeymapper/model/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { moveSelection } from './navigation';
import type { Direction } from './navigation';

// Property tests for selection moves (docs/APP-CONTRACT.md 8.2) over random journeys: random
// command sequences from `@journeymapper/model/testing`, folded through the model's `apply`.

const RUNS = 300;
// Each run builds a random journey and applies commands to it, so a test takes a few seconds.
const TIMEOUT_MS = 30_000;
const DIRECTIONS: readonly Direction[] = ['up', 'down', 'left', 'right'];

/** A random journey: one of three starting points, then up to 40 random commands. */
const arbSnapshot: fc.Arbitrary<JourneySnapshot> = fc
  .tuple(
    fc.constantFrom(emptyJourneySnapshot, smallJourneySnapshot, richJourneySnapshot),
    arbIntents({ maxLength: 40 }),
  )
  .map(([start, intents]) => runIntents(start, intents, fixedActor).at(-1)?.after ?? start);

const arbDirections = fc.array(fc.constantFrom(...DIRECTIONS), { minLength: 1, maxLength: 40 });

const cellHoldsCards = (snapshot: JourneySnapshot, stageId: Id, laneId: Id): boolean =>
  Object.values(snapshot.elements).some(
    (element) => element.stageId === stageId && element.laneId === laneId,
  );

/** Whether the selection is something a person can select in the grid: it exists, and a cell is empty. */
function isSelectable(snapshot: JourneySnapshot, entity: LayoutEntity): boolean {
  switch (entity.kind) {
    case 'stage':
      return (
        snapshot.journey.stageIds.includes(entity.stageId) && entity.stageId in snapshot.stages
      );
    case 'lane':
      return snapshot.journey.laneIds.includes(entity.laneId) && entity.laneId in snapshot.lanes;
    case 'cell':
      return (
        snapshot.journey.stageIds.includes(entity.stageId) &&
        snapshot.journey.laneIds.includes(entity.laneId) &&
        !cellHoldsCards(snapshot, entity.stageId, entity.laneId)
      );
    case 'element':
      return entity.elementId in snapshot.elements;
    case 'journey':
    case 'segment':
      return false;
  }
}

/** Every selection worth starting from: nothing, every entity of the grid, and ones that are gone. */
function startingSelections(snapshot: JourneySnapshot): (LayoutEntity | null)[] {
  const missing = fixtureId(9999);
  return [
    null,
    { kind: 'element', elementId: missing },
    { kind: 'stage', stageId: missing },
    { kind: 'lane', laneId: missing },
    ...snapshot.journey.stageIds.map((stageId): LayoutEntity => ({ kind: 'stage', stageId })),
    ...snapshot.journey.laneIds.map((laneId): LayoutEntity => ({ kind: 'lane', laneId })),
    ...snapshot.journey.stageIds.flatMap((stageId) =>
      snapshot.journey.laneIds.map((laneId): LayoutEntity => ({ kind: 'cell', stageId, laneId })),
    ),
    ...Object.keys(snapshot.elements).map((elementId): LayoutEntity => ({
      kind: 'element',
      elementId,
    })),
  ];
}

describe('moveSelection properties', () => {
  it(
    'always gives null or a selectable entity of the snapshot, however it is steered',
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(arbSnapshot, arbDirections, fc.nat(), (snapshot, directions, pick) => {
          const starts = startingSelections(snapshot);
          let current = starts[pick % starts.length] ?? null;
          for (const direction of directions) {
            const next = moveSelection(snapshot, current, direction);
            if (next === null) {
              continue;
            }
            expect(isSelectable(snapshot, next)).toBe(true);
            current = next;
          }
        }),
        { numRuns: RUNS },
      );
    },
  );

  it(
    'only gives null for a selection that stays where it is, never the same selection',
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(arbSnapshot, arbDirections, fc.nat(), (snapshot, directions, pick) => {
          const starts = startingSelections(snapshot);
          let current = starts[pick % starts.length] ?? null;
          for (const direction of directions) {
            const next = moveSelection(snapshot, current, direction);
            if (next === null) {
              continue;
            }
            expect(next).not.toStrictEqual(current);
            current = next;
          }
        }),
        { numRuns: RUNS },
      );
    },
  );

  it(
    'selects the first stage header, else the first lane header, from nothing',
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(arbSnapshot, fc.constantFrom(...DIRECTIONS), (snapshot, direction) => {
          const firstStage = snapshot.journey.stageIds[0];
          const firstLane = snapshot.journey.laneIds[0];
          const expected: LayoutEntity | null =
            firstStage !== undefined
              ? { kind: 'stage', stageId: firstStage }
              : firstLane !== undefined
                ? { kind: 'lane', laneId: firstLane }
                : null;
          expect(moveSelection(snapshot, null, direction)).toStrictEqual(expected);
        }),
        { numRuns: RUNS },
      );
    },
  );

  it('is deterministic and does not change the snapshot', { timeout: TIMEOUT_MS }, () => {
    fc.assert(
      fc.property(
        arbSnapshot,
        fc.nat(),
        fc.constantFrom(...DIRECTIONS),
        (snapshot, pick, direction) => {
          // The generated snapshots are deep-frozen, so a change would throw.
          const starts = startingSelections(snapshot);
          const start = starts[pick % starts.length] ?? null;
          expect(moveSelection(snapshot, start, direction)).toStrictEqual(
            moveSelection(snapshot, start, direction),
          );
        },
      ),
      { numRuns: RUNS },
    );
  });

  it('reaches every header and cell of a journey by arrows alone', { timeout: TIMEOUT_MS }, () => {
    // From the first stage header, down and right visit every item: a person with only the
    // keyboard can select anything. A walk down each column, then across to the next, covers it.
    fc.assert(
      fc.property(arbSnapshot, (snapshot) => {
        const reached = new Set<string>();
        const key = (entity: LayoutEntity): string => JSON.stringify(entity);
        const firstStage = snapshot.journey.stageIds[0];
        if (firstStage === undefined) {
          return;
        }
        let header: LayoutEntity | null = { kind: 'stage', stageId: firstStage };
        while (header !== null) {
          reached.add(key(header));
          let item = moveSelection(snapshot, header, 'down');
          while (item !== null) {
            reached.add(key(item));
            item = moveSelection(snapshot, item, 'down');
          }
          header = moveSelection(snapshot, header, 'right');
        }
        for (const stageId of snapshot.journey.stageIds) {
          expect(reached.has(key({ kind: 'stage', stageId }))).toBe(true);
          for (const laneId of snapshot.journey.laneIds) {
            const cell: LayoutEntity = { kind: 'cell', stageId, laneId };
            const holdsCards = cellHoldsCards(snapshot, stageId, laneId);
            expect(reached.has(key(cell))).toBe(!holdsCards);
          }
        }
        for (const elementId of Object.keys(snapshot.elements)) {
          expect(reached.has(key({ kind: 'element', elementId }))).toBe(true);
        }
      }),
      { numRuns: RUNS },
    );
  });

  it(
    'is exercised: the generated journeys include ones with cards, empty cells and several stages',
    { timeout: TIMEOUT_MS },
    () => {
      let withCards = 0;
      let withEmptyCell = 0;
      let withManyStages = 0;
      fc.assert(
        fc.property(arbSnapshot, (snapshot) => {
          if (Object.keys(snapshot.elements).length > 0) {
            withCards += 1;
          }
          const cellCount = snapshot.journey.stageIds.length * snapshot.journey.laneIds.length;
          if (cellCount > Object.keys(snapshot.elements).length) {
            withEmptyCell += 1;
          }
          if (snapshot.journey.stageIds.length >= 3) {
            withManyStages += 1;
          }
        }),
        { numRuns: RUNS },
      );
      expect(withCards).toBeGreaterThan(RUNS * 0.4);
      expect(withEmptyCell).toBeGreaterThan(RUNS * 0.3);
      expect(withManyStages).toBeGreaterThan(RUNS * 0.3);
    },
  );
});
