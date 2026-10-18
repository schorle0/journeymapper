// Health: whether a metric meets its target, and what that says about a stage and a journey
// (docs/APP-CONTRACT.md section 5, DECISIONS.md B26). A metric's threshold is its target:
// `{ op: '<', value: 3 }` means "below 3 is on target".
//
// Every function here is pure. It reads no clock, does no I/O and never changes its inputs, and
// the same input always gives the same answer. Outcome `metricIds` may point at metrics that no
// longer exist (DECISIONS.md B10), so ids that match no record are skipped.

import type { Id, JourneyRecords, JourneySnapshot, Metric } from './types.js';

export type HealthStatus = 'on-target' | 'off-target' | 'unknown';

export interface MetricHealth {
  metricId: Id;
  status: HealthStatus;
  latest?: { at: string; value: number };
}

export interface StageHealth {
  stageId: Id;
  status: HealthStatus;
  metrics: MetricHealth[];
}

export interface JourneyHealth {
  status: HealthStatus;
  stages: Record<Id, StageHealth>;
}

/**
 * How one metric stands against its target, judged by its latest point: the one with the greatest
 * `at`, and on a tie the later one in the series. The metric is on target when the latest value
 * satisfies its threshold and off target otherwise, so a value equal to the threshold is off
 * target. A metric with no threshold, or with no data, is `unknown`. `latest` is reported whenever
 * the series has a point, whether or not there is a threshold to judge it by.
 */
export function metricHealth(metric: Metric): MetricHealth {
  const latest = latestPoint(metric.series);
  if (latest === undefined) {
    return { metricId: metric.id, status: 'unknown' };
  }
  const { threshold } = metric;
  let status: HealthStatus = 'unknown';
  if (threshold !== undefined) {
    const meetsTarget =
      threshold.op === '<' ? latest.value < threshold.value : latest.value > threshold.value;
    status = meetsTarget ? 'on-target' : 'off-target';
  }
  return { metricId: metric.id, status, latest: { at: latest.at, value: latest.value } };
}

/**
 * How a stage stands: the metrics of its outcomes, each once, and the worst status among them.
 * Outcomes are taken in id order and each outcome's `metricIds` in list order. A metric id that
 * is not in `records` is skipped. A stage with no metrics, including one that is not in the
 * snapshot, is `unknown`.
 */
export function stageHealth(
  snapshot: JourneySnapshot,
  records: JourneyRecords,
  stageId: Id,
): StageHealth {
  const outcomes = Object.values(snapshot.outcomes)
    .filter((outcome) => outcome.stageId === stageId)
    .toSorted((a, b) => compare(a.id, b.id));

  const seen = new Set<Id>();
  const metrics: MetricHealth[] = [];
  for (const outcome of outcomes) {
    for (const metricId of outcome.metricIds) {
      if (seen.has(metricId) || !Object.hasOwn(records.metrics, metricId)) {
        continue;
      }
      const metric = records.metrics[metricId];
      if (metric !== undefined) {
        seen.add(metricId);
        metrics.push(metricHealth(metric));
      }
    }
  }
  return { stageId, status: worstStatus(metrics), metrics };
}

/**
 * How a journey stands: `stages` has an entry for every stage of the snapshot, and the journey's
 * status follows the same rule as a stage's, over all the stages' metrics.
 */
export function journeyHealth(snapshot: JourneySnapshot, records: JourneyRecords): JourneyHealth {
  const stages = Object.values(snapshot.stages)
    .toSorted((a, b) => compare(a.order, b.order) || compare(a.id, b.id))
    .map((stage) => stageHealth(snapshot, records, stage.id));
  return {
    status: worstStatus(stages.flatMap((stage) => stage.metrics)),
    stages: Object.fromEntries(stages.map((stage) => [stage.stageId, stage])),
  };
}

// --- Helpers -----------------------------------------------------------------------------------

/**
 * The point with the greatest `at`, compared as instants, so `…:00Z` and `…:00.000Z` are the same
 * moment. A tie goes to the later point in the series. A time that can't be read counts as the
 * earliest possible, so a readable time always beats it.
 */
function latestPoint(series: Metric['series']): Metric['series'][number] | undefined {
  let latest: Metric['series'][number] | undefined;
  let latestMs = Number.NEGATIVE_INFINITY;
  for (const point of series) {
    const ms = Date.parse(point.at);
    const pointMs = Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms;
    if (latest === undefined || pointMs >= latestMs) {
      latest = point;
      latestMs = pointMs;
    }
  }
  return latest;
}

/** `off-target` if any metric is, else `on-target` if any is, else `unknown`. */
function worstStatus(metrics: readonly MetricHealth[]): HealthStatus {
  if (metrics.some((metric) => metric.status === 'off-target')) {
    return 'off-target';
  }
  return metrics.some((metric) => metric.status === 'on-target') ? 'on-target' : 'unknown';
}

function compare(a: number | string, b: number | string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}
