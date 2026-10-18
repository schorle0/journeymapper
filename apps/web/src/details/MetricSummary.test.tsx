import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { MetricSummary } from './MetricSummary';
import { daysBefore, makeMetric } from './test-data';

// 12 monthly points, falling from 4.2 to 2.7 minutes, like the demo's wait metric.
const WAIT_VALUES = [4.2, 4.0, 3.9, 3.7, 3.8, 3.5, 3.3, 3.4, 3.1, 2.9, 2.8, 2.7];
const WAIT_SERIES = WAIT_VALUES.map((value, index) => ({
  at: daysBefore(30 * (WAIT_VALUES.length - 1 - index)),
  value,
}));

describe('MetricSummary', () => {
  it('shows the name, latest value, target, health, synthetic note and trend', () => {
    const { container } = render(
      <MetricSummary
        metric={makeMetric({
          name: 'Wait before a call is answered',
          unit: 'minutes',
          synthetic: true,
          series: WAIT_SERIES,
          threshold: { op: '<', value: 3 },
        })}
      />,
    );

    expect(screen.getByText('Wait before a call is answered')).toBeInTheDocument();
    expect(screen.getByText('2.7 minutes')).toBeInTheDocument();
    expect(screen.getByText('Target: below 3 minutes')).toBeInTheDocument();
    expect(screen.getByText('On target')).toBeInTheDocument();
    expect(screen.getByText('Synthetic demo data')).toBeInTheDocument();
    expect(screen.getByText('Trend over 12 points, from 4.2 to 2.7')).toBeInTheDocument();
    expect(screen.queryByText('No data yet')).not.toBeInTheDocument();

    // The picture is hidden from assistive technology; the sentence above stands in for it.
    const trend = container.querySelector('svg.jm-metric__trend-line');
    expect(trend).toHaveAttribute('aria-hidden', 'true');
    expect(trend?.querySelector('polyline')?.getAttribute('points')?.split(' ')).toHaveLength(12);
  });

  it('says "above" for a > target and is off target when the latest value misses it', () => {
    render(
      <MetricSummary
        metric={makeMetric({
          unit: '%',
          threshold: { op: '>', value: 85 },
          series: [
            { at: daysBefore(30), value: 80 },
            { at: daysBefore(0), value: 82 },
          ],
        })}
      />,
    );

    expect(screen.getByText('82 %')).toBeInTheDocument();
    expect(screen.getByText('Target: above 85 %')).toBeInTheDocument();
    expect(screen.getByText('Off target')).toBeInTheDocument();
  });

  it('is off target when the latest value equals the threshold (B26)', () => {
    render(
      <MetricSummary
        metric={makeMetric({
          threshold: { op: '<', value: 3 },
          series: [{ at: daysBefore(0), value: 3 }],
        })}
      />,
    );

    expect(screen.getByText('Off target')).toBeInTheDocument();
  });

  it('says there is no target, and "No data" for the health, when there is no threshold', () => {
    render(<MetricSummary metric={makeMetric({ threshold: undefined })} />);

    expect(screen.getByText('No target set')).toBeInTheDocument();
    expect(screen.getByText('No data')).toBeInTheDocument();
    expect(screen.queryByText(/^Target:/)).not.toBeInTheDocument();
    // There is still a value and a trend to show.
    expect(screen.getByText('2.5 minutes')).toBeInTheDocument();
    expect(screen.getByText(/^Trend over 3 points/)).toBeInTheDocument();
  });

  it('leaves the synthetic note out of real data', () => {
    render(<MetricSummary metric={makeMetric({ synthetic: false })} />);

    expect(screen.queryByText('Synthetic demo data')).not.toBeInTheDocument();
  });

  it('says "No data yet" and draws no trend when the series is empty', () => {
    const { container } = render(<MetricSummary metric={makeMetric({ series: [] })} />);

    expect(screen.getByText('No data yet')).toBeInTheDocument();
    expect(screen.getByText('No data')).toBeInTheDocument();
    expect(screen.getByText('Target: below 3 minutes')).toBeInTheDocument();
    expect(container.querySelector('.jm-metric__trend')).toBeNull();
    expect(screen.queryByText(/Trend over/)).not.toBeInTheDocument();
  });

  it('draws a dot, with its own words, for a series of one point', () => {
    const { container } = render(
      <MetricSummary metric={makeMetric({ series: [{ at: daysBefore(0), value: 4.2 }] })} />,
    );

    expect(screen.getByText('Only one point so far, at 4.2')).toBeInTheDocument();
    expect(container.querySelector('polyline')).toBeNull();
    expect(container.querySelector('.jm-metric__trend-line circle')).not.toBeNull();
  });

  it('reads the latest value and the trend in time order, whatever order the series is in', () => {
    render(
      <MetricSummary
        metric={makeMetric({
          series: [
            { at: daysBefore(0), value: 2 },
            { at: daysBefore(60), value: 9 },
            { at: daysBefore(30), value: 5 },
          ],
        })}
      />,
    );

    expect(screen.getByText('2 minutes')).toBeInTheDocument();
    expect(screen.getByText('Trend over 3 points, from 9 to 2')).toBeInTheDocument();
  });

  it('draws the line from the oldest point at the left to the latest at the right', () => {
    const { container } = render(
      <MetricSummary
        metric={makeMetric({
          series: [
            { at: daysBefore(0), value: 1 },
            { at: daysBefore(30), value: 9 },
          ],
        })}
      />,
    );

    const points = (container.querySelector('polyline')?.getAttribute('points') ?? '')
      .split(' ')
      .map((pair) => pair.split(',').map(Number));
    const [oldest, latest] = points;
    // The older point (9) is the higher, on the left; the latest (1) is lower, on the right.
    expect(oldest?.[0]).toBeLessThan(latest?.[0] ?? Number.NEGATIVE_INFINITY);
    expect(oldest?.[1]).toBeLessThan(latest?.[1] ?? Number.NEGATIVE_INFINITY);
  });

  it('draws the dot on the latest point', () => {
    const { container } = render(<MetricSummary metric={makeMetric({ series: WAIT_SERIES })} />);

    const last = container.querySelector('polyline')?.getAttribute('points')?.split(' ').at(-1);
    const dot = container.querySelector('.jm-metric__trend-line circle');
    expect(`${dot?.getAttribute('cx')},${dot?.getAttribute('cy')}`).toBe(last);
  });
});
