import { describe, expect, it } from 'vitest';

import { deepFreeze, fixtureId, fixtureJourney } from '../testing/index.js';
import type { Id, Journey } from '../types.js';
import { LEVEL_METRICS } from './metrics.js';
import { layoutService } from './service.js';

// Service geometry at level 0 (docs/APP-CONTRACT.md section 4.4), with level 0 metrics:
// padding 32, nameWidth 280, segmentWidth 104, summaryWidth 280, rowHeight 72, rowGap 16.

const L0 = LEVEL_METRICS[0];

/** A journey with `stages` stage ids; the ids need no stages behind them for the layout. */
function journey(n: number, stages: number): Journey {
  return deepFreeze({
    ...fixtureJourney,
    id: fixtureId(500 + n),
    name: `Journey ${n}`,
    stageIds: Array.from({ length: stages }, (_, k) => fixtureId(600 + 10 * n + k)),
  });
}

function stageOf(j: Journey, k: number): Id {
  const stageId = j.stageIds[k];
  if (stageId === undefined) {
    throw new Error(`Journey ${j.name} has no stage ${k}.`);
  }
  return stageId;
}

describe('layoutService', () => {
  it('lays out no journeys as padding around one segment’s width', () => {
    // S is at least 1: 280 + 104 + 280 = 664 wide, plus padding on both sides.
    expect(layoutService([], L0)).toStrictEqual({
      metrics: L0,
      bounds: { x: 0, y: 0, width: 728, height: 64 },
      rows: [],
    });
  });

  it('lays out one journey as a name, a strip of its stages and a summary', () => {
    const only = journey(1, 3);
    expect(layoutService([only], L0)).toStrictEqual({
      metrics: L0,
      bounds: { x: 0, y: 0, width: 936, height: 136 },
      rows: [
        {
          journeyId: only.id,
          index: 0,
          row: { x: 32, y: 32, width: 872, height: 72 },
          name: { x: 32, y: 32, width: 280, height: 72 },
          strip: { x: 312, y: 32, width: 312, height: 72 },
          summary: { x: 624, y: 32, width: 280, height: 72 },
          segments: [
            {
              stageId: stageOf(only, 0),
              index: 0,
              rect: { x: 312, y: 32, width: 104, height: 72 },
            },
            {
              stageId: stageOf(only, 1),
              index: 1,
              rect: { x: 416, y: 32, width: 104, height: 72 },
            },
            {
              stageId: stageOf(only, 2),
              index: 2,
              rect: { x: 520, y: 32, width: 104, height: 72 },
            },
          ],
        },
      ],
    });
  });

  it('makes every strip as wide as the journey with the most stages needs', () => {
    const two = journey(1, 2);
    const five = journey(2, 5);
    const none = journey(3, 0);
    const layout = layoutService([two, five, none], L0);

    // S = 5: the strip is 520 wide and every row 280 + 520 + 280 = 1080.
    expect(layout.bounds).toStrictEqual({ x: 0, y: 0, width: 1144, height: 312 });
    expect(layout.rows.map((row) => [row.journeyId, row.index, row.row])).toStrictEqual([
      [two.id, 0, { x: 32, y: 32, width: 1080, height: 72 }],
      [five.id, 1, { x: 32, y: 120, width: 1080, height: 72 }],
      [none.id, 2, { x: 32, y: 208, width: 1080, height: 72 }],
    ]);
    for (const row of layout.rows) {
      expect(row.name).toStrictEqual({ x: 32, y: row.row.y, width: 280, height: 72 });
      expect(row.strip).toStrictEqual({ x: 312, y: row.row.y, width: 520, height: 72 });
      expect(row.summary).toStrictEqual({ x: 832, y: row.row.y, width: 280, height: 72 });
    }
  });

  it('places segment k at the strip’s left plus k segments, and leaves the rest empty', () => {
    const two = journey(1, 2);
    const five = journey(2, 5);
    const none = journey(3, 0);
    const [first, second, third] = layoutService([two, five, none], L0).rows;

    expect(first?.segments).toStrictEqual([
      { stageId: stageOf(two, 0), index: 0, rect: { x: 312, y: 32, width: 104, height: 72 } },
      { stageId: stageOf(two, 1), index: 1, rect: { x: 416, y: 32, width: 104, height: 72 } },
    ]);
    expect(second?.segments.map((segment) => [segment.stageId, segment.rect.x])).toStrictEqual([
      [stageOf(five, 0), 312],
      [stageOf(five, 1), 416],
      [stageOf(five, 2), 520],
      [stageOf(five, 3), 624],
      [stageOf(five, 4), 728],
    ]);
    expect(second?.segments.every((segment) => segment.rect.y === 120)).toBe(true);
    expect(third?.segments).toStrictEqual([]);
  });

  it('keeps the order the journeys come in and gives the same layout for the same input', () => {
    const a = journey(1, 1);
    const b = journey(2, 4);
    const forward = layoutService([a, b], L0);
    const backward = layoutService([b, a], L0);
    expect(forward.rows.map((row) => row.journeyId)).toStrictEqual([a.id, b.id]);
    expect(backward.rows.map((row) => row.journeyId)).toStrictEqual([b.id, a.id]);
    expect(layoutService([a, b], L0)).toStrictEqual(forward);
  });
});
