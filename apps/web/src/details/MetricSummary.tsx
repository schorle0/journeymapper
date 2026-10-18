import { metricHealth } from '@journeymapper/model';
import type { Metric } from '@journeymapper/model';

import { HealthBadge } from './HealthBadge';
import { metricValueText, orderedSeries, targetText, trendCoordinates, trendText } from './helpers';
import './MetricSummary.css';

// The trend line's box, in SVG units. The line is drawn at this size, not scaled.
const TREND_WIDTH = 120;
const TREND_HEIGHT = 32;
const TREND_INSET = 3;
const LATEST_POINT_RADIUS = 2.5;

/**
 * A small line over a metric's series. The picture is hidden from assistive technology and a
 * visually hidden sentence stands in for it ("Trend over 12 points, from 4.2 to 2.7").
 */
function TrendLine({ series }: { series: Metric['series'] }) {
  const ordered = orderedSeries(series);
  const points = trendCoordinates(
    ordered.map((point) => point.value),
    TREND_WIDTH,
    TREND_HEIGHT,
    TREND_INSET,
  );
  const latest = points.at(-1);
  return (
    <div className="jm-metric__trend">
      <svg
        className="jm-metric__trend-line"
        viewBox={`0 0 ${TREND_WIDTH} ${TREND_HEIGHT}`}
        width={TREND_WIDTH}
        height={TREND_HEIGHT}
        aria-hidden="true"
        focusable="false"
      >
        {points.length > 1 && <polyline points={points.map(({ x, y }) => `${x},${y}`).join(' ')} />}
        {latest !== undefined && <circle cx={latest.x} cy={latest.y} r={LATEST_POINT_RADIUS} />}
      </svg>
      <span className="jm-visually-hidden">{trendText(series)}</span>
    </div>
  );
}

export interface MetricSummaryProps {
  metric: Metric;
}

/**
 * One metric at a glance: its name, latest value with its unit, the target in words, how it
 * stands against the target, a note when the data is synthetic, and a small trend line. A metric
 * with no series says "No data yet".
 */
export function MetricSummary({ metric }: MetricSummaryProps) {
  const { status, latest } = metricHealth(metric);
  return (
    <div className="jm-metric">
      <p className="jm-metric__name">{metric.name}</p>
      <div className="jm-metric__reading">
        {latest === undefined ? (
          <p className="jm-metric__empty">No data yet</p>
        ) : (
          <p className="jm-metric__value">{metricValueText(latest.value, metric.unit)}</p>
        )}
        <HealthBadge status={status} />
      </div>
      <p className="jm-metric__target">{targetText(metric)}</p>
      {metric.synthetic && <p className="jm-metric__synthetic">Synthetic demo data</p>}
      {latest !== undefined && <TrendLine series={metric.series} />}
    </div>
  );
}
