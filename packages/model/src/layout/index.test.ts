import { describe, expect, expectTypeOf, it } from 'vitest';

import type { Id, Journey, JourneySnapshot, Link, StepStatus } from '../types.js';
import * as layout from './index.js';
import type {
  CardBox,
  CellBox,
  Connector,
  DetailLayout,
  DetailMetrics,
  DropTarget,
  GridLayout,
  GridLayoutOptions,
  GridMetrics,
  Gutter,
  LaneRow,
  LayoutEntity,
  Point,
  Rect,
  ServiceLayout,
  ServiceMetrics,
  ServiceRow,
  StageColumn,
} from './index.js';

// The layout's public API is exactly docs/APP-CONTRACT.md sections 4.1 and 4.2, with level 4 from
// docs/DEPTH-CONTRACT.md section 2.2 and its rect and hit helpers, and M8's additions to the grid
// from docs/VISUAL-CONTRACT.md section 5.2. The type checks below run at compile time
// (`pnpm typecheck`): each type and signature must equal the contract's text, written out here
// again.

describe('the layout API', () => {
  it('exports exactly the functions and constant of section 4.2, and level 4', () => {
    expect(Object.keys(layout).sort()).toStrictEqual([
      'LEVEL_METRICS',
      'detailEntityRect',
      'dropIndicator',
      'dropTarget',
      'gridEntityRect',
      'hitTestDetail',
      'hitTestGrid',
      'hitTestService',
      'layoutDetail',
      'layoutGrid',
      'layoutService',
      'rectContains',
      'routeConnectors',
      'serviceEntityRect',
      'unionRect',
    ]);
  });

  it('has the level metrics of section 4.5 and level 4, frozen', () => {
    expect(layout.LEVEL_METRICS).toStrictEqual({
      0: {
        padding: 32,
        nameWidth: 280,
        segmentWidth: 104,
        summaryWidth: 280,
        rowHeight: 72,
        rowGap: 16,
      },
      1: {
        laneHeaderWidth: 160,
        stageHeaderHeight: 64,
        columnWidth: 200,
        gutter: 24,
        cellPadding: 8,
        cardHeight: 48,
        cardGap: 8,
        expandedCardHeight: 48,
        thumbSize: 32,
        feelingRowHeight: 120,
        touchpointRowHeight: 32,
      },
      2: {
        laneHeaderWidth: 200,
        stageHeaderHeight: 168,
        columnWidth: 400,
        gutter: 32,
        cellPadding: 12,
        cardHeight: 136,
        cardGap: 12,
        expandedCardHeight: 136,
        thumbSize: 48,
        feelingRowHeight: 176,
        touchpointRowHeight: 44,
      },
      3: {
        laneHeaderWidth: 200,
        stageHeaderHeight: 168,
        columnWidth: 680,
        gutter: 32,
        cellPadding: 12,
        cardHeight: 136,
        cardGap: 12,
        expandedCardHeight: 560,
        thumbSize: 48,
        feelingRowHeight: 176,
        touchpointRowHeight: 44,
      },
      4: {
        padding: 32,
        width: 720,
        headerHeight: 96,
        pageHeight: 520,
        pageGap: 24,
        childHeadingHeight: 56,
      },
    });
    expect(Object.isFrozen(layout.LEVEL_METRICS)).toBe(true);
    for (const level of [0, 1, 2, 3, 4] as const) {
      expect(Object.isFrozen(layout.LEVEL_METRICS[level])).toBe(true);
    }
  });

  it('has the types of section 4.1', () => {
    expectTypeOf<Point>().toEqualTypeOf<{ x: number; y: number }>();
    expectTypeOf<Rect>().toEqualTypeOf<{ x: number; y: number; width: number; height: number }>();
    expectTypeOf<LayoutEntity>().toEqualTypeOf<
      | { kind: 'journey'; journeyId: Id }
      | { kind: 'segment'; journeyId: Id; stageId: Id }
      | { kind: 'stage'; stageId: Id }
      | { kind: 'lane'; laneId: Id }
      | { kind: 'cell'; stageId: Id; laneId: Id }
      | { kind: 'element'; elementId: Id }
    >();
    expectTypeOf<GridMetrics>().toEqualTypeOf<{
      laneHeaderWidth: number;
      stageHeaderHeight: number;
      columnWidth: number;
      gutter: number;
      cellPadding: number;
      cardHeight: number;
      cardGap: number;
      expandedCardHeight: number;
      thumbSize: number;
      feelingRowHeight: number;
      touchpointRowHeight: number;
    }>();
    expectTypeOf<ServiceMetrics>().toEqualTypeOf<{
      padding: number;
      nameWidth: number;
      segmentWidth: number;
      summaryWidth: number;
      rowHeight: number;
      rowGap: number;
    }>();
    expectTypeOf<StageColumn>().toEqualTypeOf<{
      stageId: Id;
      index: number;
      header: Rect;
      column: Rect;
    }>();
    expectTypeOf<LaneRow>().toEqualTypeOf<{ laneId: Id; index: number; header: Rect; row: Rect }>();
    expectTypeOf<CellBox>().toEqualTypeOf<{ stageId: Id; laneId: Id; rect: Rect }>();
    expectTypeOf<CardBox>().toEqualTypeOf<{
      elementId: Id;
      stageId: Id;
      laneId: Id;
      slot: number;
      rect: Rect;
      expanded: boolean;
      picture?: { kind: 'frame' | 'thumb'; rect: Rect };
    }>();
    expectTypeOf<Gutter>().toEqualTypeOf<{ index: number; start: number; size: number }>();
    expectTypeOf<GridLayout>().toEqualTypeOf<{
      journeyId: Id;
      metrics: GridMetrics;
      bounds: Rect;
      stages: StageColumn[];
      lanes: LaneRow[];
      cells: CellBox[];
      cards: CardBox[];
      verticalGutters: Gutter[];
      horizontalGutters: Gutter[];
      lines: {
        kind: 'interaction' | 'visibility' | 'internal' | 'automation';
        y: number;
        x: number;
        width: number;
        label: string;
      }[];
      feelingRow?: { rect: Rect; laneId: Id; points: { elementId: Id; x: number }[] };
      touchpointRow?: { rect: Rect; cells: { stageId: Id; rect: Rect; touchpointIds: Id[] }[] };
    }>();
    expectTypeOf<GridLayoutOptions>().toEqualTypeOf<{
      metrics: GridMetrics;
      stageIds?: Id[];
      expandedElementId?: Id;
      hide?: StepStatus[];
    }>();
    expectTypeOf<ServiceRow>().toEqualTypeOf<{
      journeyId: Id;
      index: number;
      row: Rect;
      name: Rect;
      strip: Rect;
      summary: Rect;
      segments: { stageId: Id; index: number; rect: Rect }[];
    }>();
    expectTypeOf<ServiceLayout>().toEqualTypeOf<{
      metrics: ServiceMetrics;
      bounds: Rect;
      rows: ServiceRow[];
    }>();
    expectTypeOf<Connector>().toEqualTypeOf<{
      linkId: Id;
      kind: Link['kind'];
      from: Id;
      to: Id;
      points: Point[];
    }>();
    expectTypeOf<DropTarget>().toEqualTypeOf<{ stageId: Id; laneId: Id; slot: number }>();
    expectTypeOf<DetailMetrics>().toEqualTypeOf<{
      padding: number;
      width: number;
      headerHeight: number;
      pageHeight: number;
      pageGap: number;
      childHeadingHeight: number;
    }>();
    expectTypeOf<DetailLayout>().toEqualTypeOf<{
      elementId: Id;
      bounds: Rect;
      header: Rect;
      pages: { pageId: Id; rect: Rect }[];
      child?: { journeyId: Id; heading: Rect; origin: Point; grid: GridLayout };
    }>();
  });

  it('has the signatures of section 4.2', () => {
    expectTypeOf(layout.layoutGrid).toEqualTypeOf<
      (snapshot: JourneySnapshot, options: GridLayoutOptions) => GridLayout
    >();
    expectTypeOf(layout.layoutService).toEqualTypeOf<
      (journeys: readonly Journey[], metrics: ServiceMetrics) => ServiceLayout
    >();
    expectTypeOf(layout.routeConnectors).toEqualTypeOf<
      (layout: GridLayout, links: readonly Link[]) => Connector[]
    >();
    expectTypeOf(layout.hitTestGrid).toEqualTypeOf<
      (layout: GridLayout, point: Point) => LayoutEntity | null
    >();
    expectTypeOf(layout.hitTestService).toEqualTypeOf<
      (layout: ServiceLayout, point: Point) => LayoutEntity | null
    >();
    expectTypeOf(layout.gridEntityRect).toEqualTypeOf<
      (layout: GridLayout, entity: LayoutEntity) => Rect | null
    >();
    expectTypeOf(layout.serviceEntityRect).toEqualTypeOf<
      (layout: ServiceLayout, entity: LayoutEntity) => Rect | null
    >();
    expectTypeOf(layout.dropTarget).toEqualTypeOf<
      (layout: GridLayout, point: Point, elementId: Id) => DropTarget | null
    >();
    expectTypeOf(layout.dropIndicator).toEqualTypeOf<
      (
        layout: GridLayout,
        target: DropTarget,
        elementId: Id,
      ) => { x: number; y: number; width: number } | null
    >();
    expectTypeOf(layout.rectContains).toEqualTypeOf<(outer: Rect, inner: Rect) => boolean>();
    expectTypeOf(layout.unionRect).toEqualTypeOf<(a: Rect, b: Rect) => Rect>();
    expectTypeOf(layout.LEVEL_METRICS).toEqualTypeOf<{
      0: ServiceMetrics;
      1: GridMetrics;
      2: GridMetrics;
      3: GridMetrics;
      4: DetailMetrics;
    }>();
    expectTypeOf(layout.layoutDetail).toEqualTypeOf<
      (snapshot: JourneySnapshot, elementId: Id, child?: JourneySnapshot) => DetailLayout | null
    >();
    expectTypeOf(layout.hitTestDetail).toEqualTypeOf<
      (layout: DetailLayout, point: Point) => LayoutEntity | null
    >();
    expectTypeOf(layout.detailEntityRect).toEqualTypeOf<
      (layout: DetailLayout, entity: LayoutEntity) => Rect | null
    >();
  });
});
