import { describe, expect, it } from 'vitest';

import {
  deepFreeze,
  emptyJourneySnapshot,
  fixtureId,
  IDS,
  smallJourneySnapshot,
} from '../testing/index.js';
import { layoutGrid } from './grid.js';
import { LEVEL_METRICS } from './metrics.js';
import type { GridLayoutOptions } from './types.js';

// Grid geometry (docs/APP-CONTRACT.md section 4.3), with every number worked out by hand.
//
// The small journey at level 1 metrics (laneHeaderWidth 160, stageHeaderHeight 64, columnWidth
// 200, gutter 24, cellPadding 8, cardHeight 48, cardGap 8):
//
//                  Arrive (x 184)       Assess (x 408)                  Go home (x 632)
//   Patient  y 88  Arrive on the ward   -                               Leave the ward
//   Ward    y 176  Admission check      Ready to go home?, Book transp. -
//   Agents  y 320  -                    Draft the discharge letter      -
//
// Columns step by 200 + 24 = 224. Rows are 64 tall (one card: 8 + 48 + 8), except Ward with two
// cards in Assess: 8 + 48 + 8 + 48 + 8 = 120.

const L1 = LEVEL_METRICS[1];
const { stages: S, lanes: L, elements: E } = IDS;

function level1(options: Omit<GridLayoutOptions, 'metrics'> = {}): GridLayoutOptions {
  return deepFreeze({ metrics: L1, ...options });
}

describe('layoutGrid on the small journey at level 1', () => {
  const layout = layoutGrid(smallJourneySnapshot, level1());

  it('names the journey and keeps the metrics', () => {
    expect(layout.journeyId).toBe(IDS.journey);
    expect(layout.metrics).toStrictEqual(L1);
  });

  it('places the vertical gutters before each column and after the last', () => {
    expect(layout.verticalGutters).toStrictEqual([
      { index: 0, start: 160, size: 24 },
      { index: 1, start: 384, size: 24 },
      { index: 2, start: 608, size: 24 },
      { index: 3, start: 832, size: 24 },
    ]);
  });

  it('places the horizontal gutters above each row and below the last', () => {
    expect(layout.horizontalGutters).toStrictEqual([
      { index: 0, start: 64, size: 24 },
      { index: 1, start: 152, size: 24 },
      { index: 2, start: 296, size: 24 },
      { index: 3, start: 384, size: 24 },
    ]);
  });

  it('makes the bounds hold everything, from the origin', () => {
    // 160 + 24 + 3 × 224 wide; 64 + 24 + (64 + 24) + (120 + 24) + (64 + 24) tall.
    expect(layout.bounds).toStrictEqual({ x: 0, y: 0, width: 856, height: 408 });
  });

  it('gives each stage a header on top and a column spanning every row', () => {
    expect(layout.stages).toStrictEqual([
      {
        stageId: S.arrive,
        index: 0,
        header: { x: 184, y: 0, width: 200, height: 64 },
        column: { x: 184, y: 88, width: 200, height: 296 },
      },
      {
        stageId: S.assess,
        index: 1,
        header: { x: 408, y: 0, width: 200, height: 64 },
        column: { x: 408, y: 88, width: 200, height: 296 },
      },
      {
        stageId: S.goHome,
        index: 2,
        header: { x: 632, y: 0, width: 200, height: 64 },
        column: { x: 632, y: 88, width: 200, height: 296 },
      },
    ]);
  });

  it('gives each lane a header on the left and a row spanning every column', () => {
    expect(layout.lanes).toStrictEqual([
      {
        laneId: L.patient,
        index: 0,
        header: { x: 0, y: 88, width: 160, height: 64 },
        row: { x: 184, y: 88, width: 648, height: 64 },
      },
      {
        laneId: L.ward,
        index: 1,
        header: { x: 0, y: 176, width: 160, height: 120 },
        row: { x: 184, y: 176, width: 648, height: 120 },
      },
      {
        laneId: L.agent,
        index: 2,
        header: { x: 0, y: 320, width: 160, height: 64 },
        row: { x: 184, y: 320, width: 648, height: 64 },
      },
    ]);
  });

  it('makes a cell for every stage and lane, empty or not, stage by stage', () => {
    const cell = (stageId: string, laneId: string, x: number, y: number, height: number) => ({
      stageId,
      laneId,
      rect: { x, y, width: 200, height },
    });
    expect(layout.cells).toStrictEqual([
      cell(S.arrive, L.patient, 184, 88, 64),
      cell(S.arrive, L.ward, 184, 176, 120),
      cell(S.arrive, L.agent, 184, 320, 64),
      cell(S.assess, L.patient, 408, 88, 64),
      cell(S.assess, L.ward, 408, 176, 120),
      cell(S.assess, L.agent, 408, 320, 64),
      cell(S.goHome, L.patient, 632, 88, 64),
      cell(S.goHome, L.ward, 632, 176, 120),
      cell(S.goHome, L.agent, 632, 320, 64),
    ]);
  });

  it('gives an empty lane room for one card', () => {
    // Agents holds nothing in Arrive or Go home, and its row is still 8 + 48 + 8.
    const empty = layoutGrid(smallJourneySnapshot, level1({ stageIds: [S.goHome] }));
    expect(empty.lanes.map((lane) => lane.row.height)).toStrictEqual([64, 64, 64]);
  });

  it('stacks the cards in each cell inside its padding, stage by stage, lane by lane, slot by slot', () => {
    const card = (
      elementId: string,
      stageId: string,
      laneId: string,
      slot: number,
      x: number,
      y: number,
    ) => ({
      elementId,
      stageId,
      laneId,
      slot,
      rect: { x, y, width: 184, height: 48 },
      expanded: false,
    });
    expect(layout.cards).toStrictEqual([
      card(E.arriveOnWard, S.arrive, L.patient, 0, 192, 96),
      card(E.admissionCheck, S.arrive, L.ward, 0, 192, 184),
      card(E.assessFrailty, S.assess, L.ward, 0, 416, 184),
      card(E.bookTransport, S.assess, L.ward, 1, 416, 240),
      card(E.draftLetter, S.assess, L.agent, 0, 416, 328),
      card(E.leaveWard, S.goHome, L.patient, 0, 640, 96),
    ]);
  });

  it('marks the expanded card at level 1 without changing its size', () => {
    const expanded = layoutGrid(
      smallJourneySnapshot,
      level1({ expandedElementId: E.assessFrailty }),
    );
    const card = expanded.cards.find((box) => box.elementId === E.assessFrailty);
    expect(card?.expanded).toBe(true);
    expect(card?.rect).toStrictEqual({ x: 416, y: 184, width: 184, height: 48 });
    expect(expanded.bounds).toStrictEqual(layout.bounds);
    expect(expanded.cards.filter((box) => box.expanded)).toHaveLength(1);
  });

  it('gives the same layout for the same input', () => {
    expect(layoutGrid(smallJourneySnapshot, level1())).toStrictEqual(layout);
  });
});

describe('layoutGrid with no stages and no lanes', () => {
  it('keeps the header column, the header row and one gutter of each', () => {
    const layout = layoutGrid(emptyJourneySnapshot, level1());
    expect(layout).toStrictEqual({
      journeyId: IDS.journey,
      metrics: L1,
      bounds: { x: 0, y: 0, width: 184, height: 88 },
      stages: [],
      lanes: [],
      cells: [],
      cards: [],
      verticalGutters: [{ index: 0, start: 160, size: 24 }],
      horizontalGutters: [{ index: 0, start: 64, size: 24 }],
      lines: [],
    });
  });

  it('gives stage columns zero height when there are no lanes', () => {
    const noLanes = deepFreeze({
      ...emptyJourneySnapshot,
      journey: { ...emptyJourneySnapshot.journey, stageIds: [S.arrive] },
      stages: { [S.arrive]: { id: S.arrive, name: 'Arrive', intendedOutcome: '', order: 0 } },
    });
    const layout = layoutGrid(noLanes, level1());
    expect(layout.stages).toStrictEqual([
      {
        stageId: S.arrive,
        index: 0,
        header: { x: 184, y: 0, width: 200, height: 64 },
        column: { x: 184, y: 88, width: 200, height: 0 },
      },
    ]);
    expect(layout.bounds).toStrictEqual({ x: 0, y: 0, width: 408, height: 88 });
    expect(layout.cells).toStrictEqual([]);
  });

  it('gives lane rows zero width when no stage is shown', () => {
    const layout = layoutGrid(smallJourneySnapshot, level1({ stageIds: [] }));
    expect(layout.stages).toStrictEqual([]);
    expect(layout.cells).toStrictEqual([]);
    expect(layout.cards).toStrictEqual([]);
    expect(layout.lanes[0]).toStrictEqual({
      laneId: L.patient,
      index: 0,
      header: { x: 0, y: 88, width: 160, height: 64 },
      row: { x: 184, y: 88, width: 0, height: 64 },
    });
    expect(layout.bounds).toStrictEqual({ x: 0, y: 0, width: 184, height: 352 });
  });
});

describe('layoutGrid with a stage filter', () => {
  // Go home and Arrive, given out of order and with an id that isn't a stage.
  const layout = layoutGrid(
    smallJourneySnapshot,
    level1({ stageIds: [S.goHome, fixtureId(999), S.arrive, E.leaveWard] }),
  );

  it('keeps journey order whatever order the ids come in, and ignores ids that are not stages', () => {
    expect(
      layout.stages.map((stage) => [stage.stageId, stage.index, stage.header.x]),
    ).toStrictEqual([
      [S.arrive, 0, 184],
      [S.goHome, 1, 408],
    ]);
    expect(layout.verticalGutters.map((gutter) => gutter.start)).toStrictEqual([160, 384, 608]);
    expect(layout.bounds).toStrictEqual({ x: 0, y: 0, width: 632, height: 352 });
  });

  it('gives cards only to the elements of visible stages, and sizes rows by visible cells', () => {
    expect(layout.cards.map((card) => [card.elementId, card.rect])).toStrictEqual([
      [E.arriveOnWard, { x: 192, y: 96, width: 184, height: 48 }],
      [E.admissionCheck, { x: 192, y: 184, width: 184, height: 48 }],
      [E.leaveWard, { x: 416, y: 96, width: 184, height: 48 }],
    ]);
    // Ward no longer shows Assess's two cards, so it is one card tall.
    expect(layout.lanes.map((lane) => [lane.row.y, lane.row.height])).toStrictEqual([
      [88, 64],
      [176, 64],
      [264, 64],
    ]);
    expect(layout.cells.map((cell) => [cell.stageId, cell.laneId])).toStrictEqual([
      [S.arrive, L.patient],
      [S.arrive, L.ward],
      [S.arrive, L.agent],
      [S.goHome, L.patient],
      [S.goHome, L.ward],
      [S.goHome, L.agent],
    ]);
  });
});

describe('layoutGrid at level 3 with an expanded card', () => {
  // Level 3: laneHeaderWidth 200, stageHeaderHeight 168, columnWidth 680, gutter 32,
  // cellPadding 12, cardHeight 136, cardGap 12, expandedCardHeight 560. Only Assess is shown.
  const layout = layoutGrid(
    smallJourneySnapshot,
    deepFreeze({
      metrics: LEVEL_METRICS[3],
      stageIds: [S.assess],
      expandedElementId: E.assessFrailty,
    }),
  );

  it('makes the expanded card expandedCardHeight tall and the cards below it move down', () => {
    expect(layout.cards).toStrictEqual([
      {
        elementId: E.assessFrailty,
        stageId: S.assess,
        laneId: L.ward,
        slot: 0,
        rect: { x: 244, y: 404, width: 656, height: 560 },
        expanded: true,
      },
      {
        elementId: E.bookTransport,
        stageId: S.assess,
        laneId: L.ward,
        slot: 1,
        rect: { x: 244, y: 976, width: 656, height: 136 },
        expanded: false,
      },
      {
        elementId: E.draftLetter,
        stageId: S.assess,
        laneId: L.agent,
        slot: 0,
        rect: { x: 244, y: 1168, width: 656, height: 136 },
        expanded: false,
      },
    ]);
  });

  it('grows the expanded card’s row to hold it', () => {
    // Patient is empty: 12 + 136 + 12 = 160. Ward: 12 + 560 + 12 + 136 + 12 = 732.
    expect(layout.lanes.map((lane) => [lane.row.y, lane.row.height])).toStrictEqual([
      [200, 160],
      [392, 732],
      [1156, 160],
    ]);
    expect(layout.bounds).toStrictEqual({ x: 0, y: 0, width: 944, height: 1348 });
    expect(layout.stages[0]?.column).toStrictEqual({ x: 232, y: 200, width: 680, height: 1116 });
  });

  it('ignores an expanded id that has no card', () => {
    const plain = layoutGrid(
      smallJourneySnapshot,
      deepFreeze({ metrics: LEVEL_METRICS[3], stageIds: [S.assess] }),
    );
    const hidden = layoutGrid(
      smallJourneySnapshot,
      deepFreeze({
        metrics: LEVEL_METRICS[3],
        stageIds: [S.assess],
        expandedElementId: E.leaveWard,
      }),
    );
    expect(hidden).toStrictEqual(plain);
  });
});
