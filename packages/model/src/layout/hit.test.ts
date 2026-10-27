import { describe, expect, it } from 'vitest';

import { apply } from '../apply/index.js';
import { cellElementIds } from '../snapshot.js';
import {
  deepFreeze,
  fixedActor,
  fixedFreshness,
  fixtureId,
  fixtureJourney,
  IDS,
  mustApply,
  richJourneySnapshot,
  smallJourneySnapshot,
  visualJourneySnapshot,
} from '../testing/index.js';
import type { Journey, JourneySnapshot } from '../types.js';
import { layoutDetail } from './detail.js';
import { layoutGrid } from './grid.js';
import {
  detailEntityRect,
  dropIndicator,
  dropTarget,
  gridEntityRect,
  hitTestDetail,
  hitTestGrid,
  hitTestService,
  rectContains,
  serviceEntityRect,
  unionRect,
} from './hit.js';
import { LEVEL_METRICS } from './metrics.js';
import { layoutService } from './service.js';
import type { DropTarget, LayoutEntity } from './types.js';

// Hit testing, entity rects and dropping (docs/APP-CONTRACT.md section 4.7), on the small
// journey at level 1. The boxes are the ones grid.test.ts works out:
//
//   stage headers   Arrive {184, 0, 200, 64}, Assess {408, 0, 200, 64}, Go home {632, 0, 200, 64}
//   lane headers    Patient {0, 88, 160, 64}, Ward {0, 176, 160, 120}, Agents {0, 320, 160, 64}
//   cells           x 184, 408, 632 (200 wide); y 88 (64 tall), 176 (120 tall), 320 (64 tall)
//   cards           184 × 48: "Arrive on the ward" at (192, 96), "Admission check" (192, 184),
//                   "Ready to go home?" (416, 184), "Book transport" (416, 240),
//                   "Draft the discharge letter" (416, 328), "Leave the ward" (640, 96)

const { stages: S, lanes: L, elements: E } = IDS;
const layout = deepFreeze(layoutGrid(smallJourneySnapshot, { metrics: LEVEL_METRICS[1] }));

const element = (elementId: string): LayoutEntity => ({ kind: 'element', elementId });
const cell = (stageId: string, laneId: string): LayoutEntity => ({ kind: 'cell', stageId, laneId });

describe('rectContains and unionRect', () => {
  const outer = { x: 10, y: 20, width: 100, height: 50 };

  it('counts a rect touching the edges as inside', () => {
    expect(rectContains(outer, outer)).toBe(true);
    expect(rectContains(outer, { x: 10, y: 20, width: 0, height: 0 })).toBe(true);
    expect(rectContains(outer, { x: 110, y: 70, width: 0, height: 0 })).toBe(true);
    expect(rectContains(outer, { x: 30, y: 30, width: 10, height: 10 })).toBe(true);
  });

  it('counts a rect sticking out on any side as outside', () => {
    expect(rectContains(outer, { x: 9, y: 20, width: 10, height: 10 })).toBe(false);
    expect(rectContains(outer, { x: 10, y: 19, width: 10, height: 10 })).toBe(false);
    expect(rectContains(outer, { x: 101, y: 20, width: 10, height: 10 })).toBe(false);
    expect(rectContains(outer, { x: 10, y: 61, width: 10, height: 10 })).toBe(false);
  });

  it('unions two rects into the smallest rect holding both', () => {
    expect(
      unionRect(
        { x: 184, y: 0, width: 200, height: 64 },
        { x: 184, y: 88, width: 200, height: 296 },
      ),
    ).toStrictEqual({ x: 184, y: 0, width: 200, height: 384 });
    expect(
      unionRect({ x: 50, y: 50, width: 10, height: 10 }, { x: 0, y: 70, width: 5, height: 5 }),
    ).toStrictEqual({ x: 0, y: 50, width: 60, height: 25 });
  });
});

describe('hitTestGrid', () => {
  it('hits a card, inside or on any edge or corner, before its cell', () => {
    expect(hitTestGrid(layout, { x: 200, y: 100 })).toStrictEqual(element(E.arriveOnWard));
    expect(hitTestGrid(layout, { x: 192, y: 96 })).toStrictEqual(element(E.arriveOnWard));
    expect(hitTestGrid(layout, { x: 376, y: 144 })).toStrictEqual(element(E.arriveOnWard));
    expect(hitTestGrid(layout, { x: 300, y: 144 })).toStrictEqual(element(E.arriveOnWard));
    expect(hitTestGrid(layout, { x: 416, y: 288 })).toStrictEqual(element(E.bookTransport));
  });

  it('hits a cell in its padding, between its cards, when empty, and on its edges', () => {
    expect(hitTestGrid(layout, { x: 188, y: 90 })).toStrictEqual(cell(S.arrive, L.patient));
    expect(hitTestGrid(layout, { x: 184, y: 88 })).toStrictEqual(cell(S.arrive, L.patient));
    expect(hitTestGrid(layout, { x: 384, y: 152 })).toStrictEqual(cell(S.arrive, L.patient));
    expect(hitTestGrid(layout, { x: 500, y: 236 })).toStrictEqual(cell(S.assess, L.ward));
    expect(hitTestGrid(layout, { x: 500, y: 120 })).toStrictEqual(cell(S.assess, L.patient));
    expect(hitTestGrid(layout, { x: 377, y: 100 })).toStrictEqual(cell(S.arrive, L.patient));
  });

  it('hits a stage header and a lane header, edges included', () => {
    expect(hitTestGrid(layout, { x: 200, y: 10 })).toStrictEqual({
      kind: 'stage',
      stageId: S.arrive,
    });
    expect(hitTestGrid(layout, { x: 184, y: 0 })).toStrictEqual({
      kind: 'stage',
      stageId: S.arrive,
    });
    expect(hitTestGrid(layout, { x: 832, y: 64 })).toStrictEqual({
      kind: 'stage',
      stageId: S.goHome,
    });
    expect(hitTestGrid(layout, { x: 10, y: 100 })).toStrictEqual({
      kind: 'lane',
      laneId: L.patient,
    });
    expect(hitTestGrid(layout, { x: 160, y: 296 })).toStrictEqual({ kind: 'lane', laneId: L.ward });
  });

  it('hits nothing in a gutter, in the corner, or outside', () => {
    expect(hitTestGrid(layout, { x: 172, y: 100 })).toBeNull(); // vertical gutter 0
    expect(hitTestGrid(layout, { x: 396, y: 200 })).toBeNull(); // vertical gutter 1
    expect(hitTestGrid(layout, { x: 200, y: 76 })).toBeNull(); // horizontal gutter 0
    expect(hitTestGrid(layout, { x: 500, y: 160 })).toBeNull(); // horizontal gutter 1
    expect(hitTestGrid(layout, { x: 0, y: 0 })).toBeNull(); // above the lane headers
    expect(hitTestGrid(layout, { x: 50, y: 400 })).toBeNull(); // below the last lane
    expect(hitTestGrid(layout, { x: -1, y: 100 })).toBeNull();
    expect(hitTestGrid(layout, { x: 900, y: 100 })).toBeNull();
  });
});

describe('gridEntityRect', () => {
  it('gives an element its card and a cell its rect', () => {
    expect(gridEntityRect(layout, element(E.arriveOnWard))).toStrictEqual({
      x: 192,
      y: 96,
      width: 184,
      height: 48,
    });
    expect(gridEntityRect(layout, cell(S.assess, L.ward))).toStrictEqual({
      x: 408,
      y: 176,
      width: 200,
      height: 120,
    });
  });

  it('gives a stage its header and column, and a lane its header and row', () => {
    expect(gridEntityRect(layout, { kind: 'stage', stageId: S.arrive })).toStrictEqual({
      x: 184,
      y: 0,
      width: 200,
      height: 384,
    });
    expect(gridEntityRect(layout, { kind: 'lane', laneId: L.patient })).toStrictEqual({
      x: 0,
      y: 88,
      width: 832,
      height: 64,
    });
  });

  it('gives the layout’s journey the bounds', () => {
    expect(gridEntityRect(layout, { kind: 'journey', journeyId: IDS.journey })).toStrictEqual({
      x: 0,
      y: 0,
      width: 856,
      height: 408,
    });
  });

  it('gives null for segments, other journeys, and anything not in the layout', () => {
    const assessOnly = layoutGrid(smallJourneySnapshot, {
      metrics: LEVEL_METRICS[1],
      stageIds: [S.assess],
    });
    expect(
      gridEntityRect(layout, { kind: 'segment', journeyId: IDS.journey, stageId: S.arrive }),
    ).toBeNull();
    expect(gridEntityRect(layout, { kind: 'journey', journeyId: fixtureId(999) })).toBeNull();
    expect(gridEntityRect(assessOnly, element(E.arriveOnWard))).toBeNull();
    expect(gridEntityRect(assessOnly, cell(S.arrive, L.patient))).toBeNull();
    expect(gridEntityRect(assessOnly, { kind: 'stage', stageId: S.arrive })).toBeNull();
    expect(gridEntityRect(layout, element(fixtureId(999)))).toBeNull();
    expect(gridEntityRect(layout, { kind: 'lane', laneId: fixtureId(999) })).toBeNull();
  });

  it('returns a copy, so changing it leaves the layout alone', () => {
    const rect = gridEntityRect(layout, element(E.arriveOnWard));
    expect(rect).not.toBe(layout.cards[0]?.rect);
  });
});

describe('the service layout', () => {
  // Level 0: rows at x 32, 1080 wide (S = 5), y 32 and 120, 72 tall. Segments start at x 312
  // and are 104 wide; the first journey has 2 stages, the second 5.
  const journeys: Journey[] = [2, 5].map((stages, n) =>
    deepFreeze({
      ...fixtureJourney,
      id: fixtureId(500 + n),
      stageIds: Array.from({ length: stages }, (_, k) => fixtureId(600 + 10 * n + k)),
    }),
  );
  const service = deepFreeze(layoutService(journeys, LEVEL_METRICS[0]));
  const [first, second] = journeys.map((journey) => journey.id);
  const stage = (n: number, k: number): string => fixtureId(600 + 10 * n + k);

  it('hits a segment, edges included; on a shared edge, the earlier one', () => {
    expect(hitTestService(service, { x: 320, y: 40 })).toStrictEqual({
      kind: 'segment',
      journeyId: first,
      stageId: stage(0, 0),
    });
    expect(hitTestService(service, { x: 416, y: 104 })).toStrictEqual({
      kind: 'segment',
      journeyId: first,
      stageId: stage(0, 0),
    });
    expect(hitTestService(service, { x: 832, y: 192 })).toStrictEqual({
      kind: 'segment',
      journeyId: second,
      stageId: stage(1, 4),
    });
  });

  it('hits the journey anywhere else in its row: name, empty strip, summary', () => {
    const journey = (journeyId: string | undefined): LayoutEntity | null =>
      journeyId === undefined ? null : { kind: 'journey', journeyId };
    expect(hitTestService(service, { x: 32, y: 32 })).toStrictEqual(journey(first));
    expect(hitTestService(service, { x: 600, y: 60 })).toStrictEqual(journey(first));
    expect(hitTestService(service, { x: 1112, y: 192 })).toStrictEqual(journey(second));
  });

  it('hits nothing in the padding or between rows', () => {
    expect(hitTestService(service, { x: 10, y: 60 })).toBeNull();
    expect(hitTestService(service, { x: 500, y: 112 })).toBeNull();
    expect(hitTestService(service, { x: 500, y: 300 })).toBeNull();
  });

  it('gives a journey its row and a segment its rect, and null for anything else', () => {
    expect(serviceEntityRect(service, { kind: 'journey', journeyId: second ?? '' })).toStrictEqual({
      x: 32,
      y: 120,
      width: 1080,
      height: 72,
    });
    expect(
      serviceEntityRect(service, {
        kind: 'segment',
        journeyId: second ?? '',
        stageId: stage(1, 2),
      }),
    ).toStrictEqual({ x: 520, y: 120, width: 104, height: 72 });
    expect(
      serviceEntityRect(service, {
        kind: 'segment',
        journeyId: first ?? '',
        stageId: stage(1, 2),
      }),
    ).toBeNull();
    expect(serviceEntityRect(service, { kind: 'journey', journeyId: fixtureId(999) })).toBeNull();
    expect(serviceEntityRect(service, { kind: 'stage', stageId: stage(0, 0) })).toBeNull();
    expect(serviceEntityRect(service, { kind: 'lane', laneId: L.patient })).toBeNull();
    expect(serviceEntityRect(service, cell(S.arrive, L.patient))).toBeNull();
    expect(serviceEntityRect(service, element(E.arriveOnWard))).toBeNull();
  });
});

describe('dropTarget', () => {
  // Assess × Ward is {408, 176, 200, 120}; its cards' centres are at 208 and 264.
  const target = (stageId: string, laneId: string, slot: number): DropTarget => ({
    stageId,
    laneId,
    slot,
  });

  it('counts the cards whose centre is above the point', () => {
    expect(dropTarget(layout, { x: 500, y: 180 }, E.leaveWard)).toStrictEqual(
      target(S.assess, L.ward, 0),
    );
    // Exactly on a centre is not above it.
    expect(dropTarget(layout, { x: 500, y: 208 }, E.leaveWard)).toStrictEqual(
      target(S.assess, L.ward, 0),
    );
    expect(dropTarget(layout, { x: 500, y: 209 }, E.leaveWard)).toStrictEqual(
      target(S.assess, L.ward, 1),
    );
    expect(dropTarget(layout, { x: 500, y: 290 }, E.leaveWard)).toStrictEqual(
      target(S.assess, L.ward, 2),
    );
    expect(dropTarget(layout, { x: 500, y: 100 }, E.leaveWard)).toStrictEqual(
      target(S.assess, L.patient, 0),
    );
  });

  it('counts points exactly on a cell’s edges as in the cell', () => {
    expect(dropTarget(layout, { x: 408, y: 176 }, E.leaveWard)).toStrictEqual(
      target(S.assess, L.ward, 0),
    );
    expect(dropTarget(layout, { x: 608, y: 296 }, E.leaveWard)).toStrictEqual(
      target(S.assess, L.ward, 2),
    );
  });

  it('leaves the dragged card out of the count', () => {
    expect(dropTarget(layout, { x: 500, y: 290 }, E.bookTransport)).toStrictEqual(
      target(S.assess, L.ward, 1),
    );
    expect(dropTarget(layout, { x: 500, y: 290 }, E.assessFrailty)).toStrictEqual(
      target(S.assess, L.ward, 1),
    );
    expect(dropTarget(layout, { x: 500, y: 180 }, E.bookTransport)).toStrictEqual(
      target(S.assess, L.ward, 0),
    );
  });

  it('gives null in a gutter, on a header, or outside the grid', () => {
    expect(dropTarget(layout, { x: 396, y: 200 }, E.leaveWard)).toBeNull();
    expect(dropTarget(layout, { x: 500, y: 160 }, E.leaveWard)).toBeNull();
    expect(dropTarget(layout, { x: 500, y: 10 }, E.leaveWard)).toBeNull();
    expect(dropTarget(layout, { x: 10, y: 100 }, E.leaveWard)).toBeNull();
    expect(dropTarget(layout, { x: -5, y: -5 }, E.leaveWard)).toBeNull();
    expect(dropTarget(layout, { x: 1000, y: 200 }, E.leaveWard)).toBeNull();
  });

  it('gives targets that moveElement accepts', () => {
    for (const [point, elementId] of [
      [{ x: 500, y: 290 }, E.bookTransport],
      [{ x: 500, y: 290 }, E.leaveWard],
      [{ x: 200, y: 350 }, E.arriveOnWard],
    ] as const) {
      const drop = dropTarget(layout, point, elementId);
      expect(drop).not.toBeNull();
      if (drop !== null) {
        const result = apply(
          smallJourneySnapshot,
          { type: 'moveElement', elementId, ...drop },
          fixedActor,
        );
        expect(result.ok).toBe(true);
      }
    }
  });
});

describe('dropIndicator', () => {
  it('draws the line across the card column, at the top, between cards, or at the bottom', () => {
    const at = (slot: number) =>
      dropIndicator(layout, { stageId: S.assess, laneId: L.ward, slot }, E.leaveWard);
    expect(at(0)).toStrictEqual({ x: 416, y: 180, width: 184 }); // 176 + 8 / 2
    expect(at(1)).toStrictEqual({ x: 416, y: 236, width: 184 }); // between 232 and 240
    expect(at(2)).toStrictEqual({ x: 416, y: 292, width: 184 }); // 296 − 8 / 2
  });

  it('keeps the last slot’s line just under the last card in a cell shorter than its row', () => {
    const short = layout.cells.find((cell) => {
      const cards = layout.cards.filter(
        (card) => card.stageId === cell.stageId && card.laneId === cell.laneId,
      );
      const last = cards.at(-1);
      return (
        last !== undefined && last.rect.y + last.rect.height + 8 < cell.rect.y + cell.rect.height
      );
    });
    expect(short).toBeDefined();
    if (short === undefined) return;
    const cards = layout.cards.filter(
      (card) => card.stageId === short.stageId && card.laneId === short.laneId,
    );
    const last = cards.at(-1);
    if (last === undefined) return;
    expect(
      dropIndicator(
        layout,
        { stageId: short.stageId, laneId: short.laneId, slot: cards.length },
        fixtureId(999),
      ),
    ).toStrictEqual({ x: short.rect.x + 8, y: last.rect.y + last.rect.height + 4, width: 184 });
  });

  it('puts the line in an empty cell at its top', () => {
    expect(
      dropIndicator(layout, { stageId: S.assess, laneId: L.patient, slot: 0 }, E.leaveWard),
    ).toStrictEqual({ x: 416, y: 92, width: 184 });
  });

  it('ignores the dragged card', () => {
    // Without "Ready to go home?", "Book transport" is the cell's only card.
    const at = (slot: number) =>
      dropIndicator(layout, { stageId: S.assess, laneId: L.ward, slot }, E.assessFrailty);
    expect(at(0)).toStrictEqual({ x: 416, y: 180, width: 184 });
    expect(at(1)).toStrictEqual({ x: 416, y: 292, width: 184 });
    expect(at(2)).toBeNull();

    // With a third card, dragging the middle one puts slot 1 halfway across the gap it leaves.
    const three: JourneySnapshot = mustApply(smallJourneySnapshot, {
      type: 'addElement',
      element: {
        id: fixtureId(700),
        stageId: S.assess,
        laneId: L.ward,
        slot: 2,
        type: 'action',
        title: 'Call the family',
        freshness: fixedFreshness,
      },
    }).snapshot;
    const taller = layoutGrid(three, { metrics: LEVEL_METRICS[1] });
    // Cards at 184–232, 240–288 and 296–344: halfway between 232 and 296 is 264.
    expect(
      dropIndicator(taller, { stageId: S.assess, laneId: L.ward, slot: 1 }, E.bookTransport),
    ).toStrictEqual({ x: 416, y: 264, width: 184 });
  });

  it('gives null when the target is not in the layout', () => {
    const assessOnly = layoutGrid(smallJourneySnapshot, {
      metrics: LEVEL_METRICS[1],
      stageIds: [S.assess],
    });
    expect(
      dropIndicator(assessOnly, { stageId: S.arrive, laneId: L.patient, slot: 0 }, E.leaveWard),
    ).toBeNull();
    expect(
      dropIndicator(layout, { stageId: S.arrive, laneId: fixtureId(999), slot: 0 }, E.leaveWard),
    ).toBeNull();
    expect(
      dropIndicator(layout, { stageId: S.assess, laneId: L.ward, slot: 3 }, E.leaveWard),
    ).toBeNull();
    expect(
      dropIndicator(layout, { stageId: S.assess, laneId: L.ward, slot: -1 }, E.leaveWard),
    ).toBeNull();
  });
});

// --- Detail (level 4) ---------------------------------------------------------------------------

describe('hitTestDetail and detailEntityRect', () => {
  // "Ready to go home?" has two pages: its bounds are {0, 0, 784, 1248} (detail.test.ts).
  const detail = layoutDetail(richJourneySnapshot, E.assessFrailty);
  if (detail === null) {
    throw new Error('Expected the detail of "Ready to go home?".');
  }
  const frozen = deepFreeze(detail);

  it('hits the element anywhere inside the bounds, edges and padding included', () => {
    for (const point of [
      { x: 0, y: 0 },
      { x: 784, y: 1248 },
      { x: 10, y: 10 }, // the padding
      { x: 400, y: 80 }, // the header
      { x: 400, y: 700 }, // the second page
      { x: 400, y: 684 }, // between the pages
      { x: 784, y: 0 },
      { x: 0, y: 1248 },
    ]) {
      expect(hitTestDetail(frozen, point)).toStrictEqual(element(E.assessFrailty));
    }
  });

  it('hits nothing outside the bounds', () => {
    for (const point of [
      { x: -0.5, y: 10 },
      { x: 10, y: -0.5 },
      { x: 784.5, y: 10 },
      { x: 10, y: 1248.5 },
    ]) {
      expect(hitTestDetail(frozen, point)).toBeNull();
    }
  });

  it("gives the element's rect as the bounds, and nothing else a rect", () => {
    const rect = detailEntityRect(frozen, element(E.assessFrailty));
    expect(rect).toStrictEqual({ x: 0, y: 0, width: 784, height: 1248 });
    // A copy, so changing it can't change the layout.
    expect(rect).not.toBe(frozen.bounds);
    expect(detailEntityRect(frozen, element(E.leaveWard))).toBeNull();
    for (const entity of [
      cell(S.assess, L.ward),
      { kind: 'stage', stageId: S.assess },
      { kind: 'lane', laneId: L.ward },
      { kind: 'journey', journeyId: IDS.journey },
      { kind: 'segment', journeyId: IDS.journey, stageId: S.assess },
    ] satisfies LayoutEntity[]) {
      expect(detailEntityRect(frozen, entity)).toBeNull();
    }
  });
});

describe('hit testing and dropping around the feeling and touchpoint rows (M8)', () => {
  // The visual journey at level 1, as visual.test.ts works it out: Patient 88–259 (its framed
  // cards 96–251), the feeling row {0, 283, 832, 120}, Ward staff 427–547, the touchpoint row
  // {0, 571, 832, 32} and Agents 627–691, with the last gutter to 715.
  const visual = deepFreeze(layoutGrid(visualJourneySnapshot, { metrics: LEVEL_METRICS[1] }));

  it('hits nothing anywhere in the feeling row: its label, its faces, its gutters and its edges', () => {
    for (const point of [
      { x: 10, y: 343 }, // the label, in the lane header column
      { x: 284, y: 319 }, // "Welcomed", at its card's centre
      { x: 396, y: 343 }, // over vertical gutter 1
      { x: 0, y: 283 },
      { x: 832, y: 403 },
      { x: 732, y: 283 },
    ]) {
      expect(hitTestGrid(visual, point)).toBeNull();
    }
  });

  it('hits nothing anywhere in the touchpoint row, its cells included', () => {
    for (const point of [
      { x: 10, y: 584 },
      { x: 284, y: 584 },
      { x: 184, y: 571 },
      { x: 620, y: 584 },
      { x: 832, y: 603 },
    ]) {
      expect(hitTestGrid(visual, point)).toBeNull();
    }
  });

  it('still hits the cards, cells and headers next to the rows, and nothing in their gutters', () => {
    expect(hitTestGrid(visual, { x: 300, y: 251 })).toStrictEqual(element(E.arriveOnWard));
    expect(hitTestGrid(visual, { x: 300, y: 259 })).toStrictEqual(cell(S.arrive, L.patient));
    expect(hitTestGrid(visual, { x: 10, y: 259 })).toStrictEqual({
      kind: 'lane',
      laneId: L.patient,
    });
    expect(hitTestGrid(visual, { x: 300, y: 427 })).toStrictEqual(cell(S.arrive, L.ward));
    expect(hitTestGrid(visual, { x: 300, y: 435 })).toStrictEqual(element(E.admissionCheck));
    expect(hitTestGrid(visual, { x: 300, y: 271 })).toBeNull(); // between Patient and the feeling row
    expect(hitTestGrid(visual, { x: 300, y: 415 })).toBeNull(); // the line of interaction's gutter
    expect(hitTestGrid(visual, { x: 300, y: 559 })).toBeNull(); // between Ward staff and the touchpoints
  });

  it('drops nothing into the rows', () => {
    expect(dropTarget(visual, { x: 284, y: 319 }, '')).toBeNull();
    expect(dropTarget(visual, { x: 284, y: 584 }, E.leaveWard)).toBeNull();
  });

  it('gives a stage the rect of its header and its column, which runs through every row', () => {
    expect(gridEntityRect(visual, { kind: 'stage', stageId: S.arrive })).toStrictEqual({
      x: 184,
      y: 0,
      width: 200,
      height: 691,
    });
  });
});

describe('dropping past steps the status filter hides', () => {
  // "Today" hides "Ready to go home?" (proposed), slot 0 where Assess meets Ward staff, so
  // "Book transport" (slot 1) shows alone there: the cell {408, 427, 200, 64}, its card
  // {416, 435, 184, 48}, centre y 459.
  const today = deepFreeze(
    layoutGrid(visualJourneySnapshot, {
      metrics: LEVEL_METRICS[1],
      hide: ['proposed', 'planned', 'retired'],
    }),
  );
  const at = (slot: number): DropTarget => ({ stageId: S.assess, laneId: L.ward, slot });

  it('puts a new step first above the card on screen, and after it, past the hidden step, below', () => {
    expect(dropTarget(today, { x: 500, y: 444 }, '')).toStrictEqual(at(0));
    // Slot 2, not 1: slot 1 would put it between the hidden step and "Book transport".
    expect(dropTarget(today, { x: 500, y: 484 }, '')).toStrictEqual(at(2));
  });

  it('moves a card from another cell to right after the card above the point', () => {
    const target = dropTarget(today, { x: 500, y: 484 }, E.admissionCheck);
    expect(target).toStrictEqual(at(2));
    const moved = mustApply(visualJourneySnapshot, {
      type: 'moveElement',
      elementId: E.admissionCheck,
      ...at(2),
    }).snapshot;
    expect(cellElementIds(moved.elements, S.assess, L.ward)).toStrictEqual([
      E.assessFrailty,
      E.bookTransport,
      E.admissionCheck,
    ]);
  });

  it('keeps a dragged card in its own slot when it is dropped where it shows', () => {
    // Nothing else shows in its cell, so anywhere there is where it already is.
    expect(dropTarget(today, { x: 500, y: 444 }, E.bookTransport)).toStrictEqual(at(1));
    expect(dropTarget(today, { x: 500, y: 484 }, E.bookTransport)).toStrictEqual(at(1));
    const result = apply(
      visualJourneySnapshot,
      { type: 'moveElement', elementId: E.bookTransport, ...at(1) },
      fixedActor,
    );
    expect(result.ok && result.events).toStrictEqual([]);
  });

  it('draws the line where the step will show, and none past the slots the cell can take', () => {
    // Slots 0 and 1 both land above "Book transport"; slot 2 below it.
    expect(dropIndicator(today, at(0), '')).toStrictEqual({ x: 416, y: 431, width: 184 });
    expect(dropIndicator(today, at(1), '')).toStrictEqual({ x: 416, y: 431, width: 184 });
    expect(dropIndicator(today, at(2), '')).toStrictEqual({ x: 416, y: 487, width: 184 });
    expect(dropIndicator(today, at(3), '')).toBeNull();
    // Dragging "Book transport" itself: its own slot is fine, and there's no card to pass.
    expect(dropIndicator(today, at(1), E.bookTransport)).toStrictEqual({
      x: 416,
      y: 431,
      width: 184,
    });
    expect(dropIndicator(today, at(2), E.bookTransport)).toBeNull();
  });
});
