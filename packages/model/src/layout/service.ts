import type { Journey } from '../types.js';
import type { ServiceLayout, ServiceMetrics, ServiceRow } from './types.js';

// Service geometry for zoom level 0 (docs/APP-CONTRACT.md section 4.4): one row per journey,
// each a name block, a strip of stage segments and a summary. Every strip is as wide as the
// journey with the most stages needs, so the summaries line up.

/**
 * Lays out a service's journeys, given in the service's `journeyIds` order. Segment `k` of a row
 * is the journey's `k`-th stage; a journey with fewer stages leaves the rest of its strip empty.
 */
export function layoutService(
  journeys: readonly Journey[],
  metrics: ServiceMetrics,
): ServiceLayout {
  const p = metrics.padding;
  const mostStages = journeys.reduce((most, journey) => Math.max(most, journey.stageIds.length), 1);
  const stripWidth = mostStages * metrics.segmentWidth;
  const rowWidth = metrics.nameWidth + stripWidth + metrics.summaryWidth;

  const rows: ServiceRow[] = journeys.map((journey, index) => {
    const y = p + index * (metrics.rowHeight + metrics.rowGap);
    const height = metrics.rowHeight;
    const stripX = p + metrics.nameWidth;
    return {
      journeyId: journey.id,
      index,
      row: { x: p, y, width: rowWidth, height },
      name: { x: p, y, width: metrics.nameWidth, height },
      strip: { x: stripX, y, width: stripWidth, height },
      summary: { x: stripX + stripWidth, y, width: metrics.summaryWidth, height },
      segments: journey.stageIds.map((stageId, k) => ({
        stageId,
        index: k,
        rect: { x: stripX + k * metrics.segmentWidth, y, width: metrics.segmentWidth, height },
      })),
    };
  });

  const n = journeys.length;
  const contentHeight = n === 0 ? 0 : n * metrics.rowHeight + (n - 1) * metrics.rowGap;
  return {
    metrics,
    bounds: { x: 0, y: 0, width: 2 * p + rowWidth, height: 2 * p + contentHeight },
    rows,
  };
}
