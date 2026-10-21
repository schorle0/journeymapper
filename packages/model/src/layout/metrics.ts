import type { DetailMetrics, GridMetrics, ServiceMetrics } from './types.js';

// The metrics of each zoom level (docs/APP-CONTRACT.md section 4.5, and level 4 from
// docs/DEPTH-CONTRACT.md section 2.2): the one source for card sizes. The web app's CSS sizes
// come from these numbers. Frozen, so no caller can change them.

/**
 * Level 0 lays out the service; levels 1 to 3 lay out the grid; level 4 lays out a step's detail.
 * Every number is whole pixels.
 */
export const LEVEL_METRICS: {
  0: ServiceMetrics;
  1: GridMetrics;
  2: GridMetrics;
  3: GridMetrics;
  4: DetailMetrics;
} = Object.freeze({
  0: Object.freeze({
    padding: 32,
    nameWidth: 280,
    segmentWidth: 104,
    summaryWidth: 280,
    rowHeight: 72,
    rowGap: 16,
  }),
  1: Object.freeze({
    laneHeaderWidth: 160,
    stageHeaderHeight: 64,
    columnWidth: 200,
    gutter: 24,
    cellPadding: 8,
    cardHeight: 48,
    cardGap: 8,
    expandedCardHeight: 48,
  }),
  2: Object.freeze({
    laneHeaderWidth: 200,
    stageHeaderHeight: 168,
    columnWidth: 400,
    gutter: 32,
    cellPadding: 12,
    cardHeight: 136,
    cardGap: 12,
    expandedCardHeight: 136,
  }),
  3: Object.freeze({
    laneHeaderWidth: 200,
    stageHeaderHeight: 168,
    columnWidth: 680,
    gutter: 32,
    cellPadding: 12,
    cardHeight: 136,
    cardGap: 12,
    expandedCardHeight: 560,
  }),
  4: Object.freeze({
    padding: 32,
    width: 720,
    headerHeight: 96,
    pageHeight: 520,
    pageGap: 24,
    childHeadingHeight: 56,
  }),
});
