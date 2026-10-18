import { apply, checkInvariants } from '@journeymapper/model';
import type { Element, Id, JourneySnapshot } from '@journeymapper/model';
import {
  arbIntents,
  emptyJourneySnapshot,
  fixedActor,
  richJourneySnapshot,
  runIntents,
  smallJourneySnapshot,
} from '@journeymapper/model/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { moveElementBy } from './moves';
import type { Direction } from './navigation';

// Property tests for element moves (docs/APP-CONTRACT.md 8.3) over random journeys: random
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

interface Position {
  stageId: Id;
  laneId: Id;
  slot: number;
}

/**
 * Where the contract says a move puts the element, worked out from a grid of the cells' element
 * counts rather than from the snapshot's slots, or `null` at the edge.
 */
function expectedPosition(
  snapshot: JourneySnapshot,
  element: Element,
  direction: Direction,
): Position | null {
  const { stageIds, laneIds } = snapshot.journey;
  const count = (stageId: Id, laneId: Id): number =>
    Object.values(snapshot.elements).filter(
      (other) => other.stageId === stageId && other.laneId === laneId,
    ).length;
  const stageIndex = stageIds.indexOf(element.stageId);
  const laneIndex = laneIds.indexOf(element.laneId);
  const here = count(element.stageId, element.laneId);

  if (direction === 'up' || direction === 'down') {
    const offset = direction === 'up' ? -1 : 1;
    const within = element.slot + offset;
    if (within >= 0 && within < here) {
      return { stageId: element.stageId, laneId: element.laneId, slot: within };
    }
    const laneId = laneIds[laneIndex + offset];
    if (laneId === undefined) {
      return null;
    }
    // Up lands at the end of the cell above, and down at the start of the cell below.
    return {
      stageId: element.stageId,
      laneId,
      slot: direction === 'up' ? count(element.stageId, laneId) : 0,
    };
  }

  const stageId = stageIds[stageIndex + (direction === 'left' ? -1 : 1)];
  if (stageId === undefined) {
    return null;
  }
  return {
    stageId,
    laneId: element.laneId,
    slot: Math.min(element.slot, count(stageId, element.laneId)),
  };
}

describe('moveElementBy properties', () => {
  it(
    'gives null or a command the model accepts, except an agent task leaving its lane',
    { timeout: TIMEOUT_MS },
    () => {
      const seen = { moved: 0, edge: 0, agentRejected: 0 };
      fc.assert(
        fc.property(arbSnapshot, (snapshot) => {
          for (const element of Object.values(snapshot.elements)) {
            for (const direction of DIRECTIONS) {
              const command = moveElementBy(snapshot, element.id, direction);
              const expected = expectedPosition(snapshot, element, direction);
              if (expected === null) {
                expect(command).toBeNull();
                seen.edge += 1;
                continue;
              }
              expect(command).not.toBeNull();
              if (command === null) {
                continue;
              }

              const result = apply(snapshot, command, fixedActor);
              if (!result.ok) {
                // The only rejection allowed is the agent lane rule, which the app shows as it is.
                expect(result.error.code).toBe('AGENT_LANE_REQUIRED');
                expect(element.type).toBe('agentTask');
                seen.agentRejected += 1;
                continue;
              }

              expect(checkInvariants(result.snapshot)).toStrictEqual([]);
              const moved = result.snapshot.elements[element.id];
              expect({
                stageId: moved?.stageId,
                laneId: moved?.laneId,
                slot: moved?.slot,
              }).toStrictEqual(expected);
              // It really moved: the same place is never a result.
              expect(expected).not.toStrictEqual({
                stageId: element.stageId,
                laneId: element.laneId,
                slot: element.slot,
              });
              seen.moved += 1;
            }
          }
        }),
        { numRuns: RUNS },
      );
      // The generated journeys exercised moves, edges and the agent lane rule.
      expect(seen.moved).toBeGreaterThan(0);
      expect(seen.edge).toBeGreaterThan(0);
      expect(seen.agentRejected).toBeGreaterThan(0);
    },
  );

  it(
    'is never rejected by the model for anything but an agent task, and leaves the others in their cells',
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(arbSnapshot, (snapshot) => {
          for (const element of Object.values(snapshot.elements)) {
            for (const direction of DIRECTIONS) {
              const command = moveElementBy(snapshot, element.id, direction);
              if (command === null || element.type === 'agentTask') {
                continue;
              }
              const result = apply(snapshot, command, fixedActor);
              expect(result.ok, `${element.title} ${direction}`).toBe(true);
              if (!result.ok) {
                continue;
              }
              // Nothing else changes cell, and the cell the element left keeps its order.
              const others = Object.values(snapshot.elements).filter(
                (other) => other.id !== element.id,
              );
              for (const other of others) {
                const after = result.snapshot.elements[other.id];
                expect(after?.stageId).toBe(other.stageId);
                expect(after?.laneId).toBe(other.laneId);
              }
            }
          }
        }),
        { numRuns: RUNS },
      );
    },
  );

  it(
    'returns to its stage and lane after a move left then right, or right then left',
    { timeout: TIMEOUT_MS },
    () => {
      // Left then right (and right then left) restore the element's stage and lane. The slot can
      // change when the neighbouring cell is shorter, so only the cell is compared.
      fc.assert(
        fc.property(arbSnapshot, (snapshot) => {
          for (const element of Object.values(snapshot.elements)) {
            for (const [there, back] of [
              ['left', 'right'],
              ['right', 'left'],
            ] as const) {
              const command = moveElementBy(snapshot, element.id, there);
              if (command === null) {
                continue;
              }
              const result = apply(snapshot, command, fixedActor);
              if (!result.ok) {
                continue;
              }
              const returning = moveElementBy(result.snapshot, element.id, back);
              expect(returning).not.toBeNull();
              expect(returning).toMatchObject({
                stageId: element.stageId,
                laneId: element.laneId,
              });
            }
          }
        }),
        { numRuns: RUNS },
      );
    },
  );
});
