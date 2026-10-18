import type { Id, Metric, Outcome } from '@journeymapper/model';

import { OUTCOME_LEVEL_LABELS } from '../labels';
import { MetricSummary } from './MetricSummary';
import './OutcomeList.css';

export interface OutcomeListProps {
  outcomes: readonly Outcome[];
  /** Every metric of the journey, by id. */
  metrics: Readonly<Record<Id, Metric>>;
}

/**
 * Outcomes in id order: the level and the statement, then a summary for each of the outcome's
 * metrics. An outcome may name a metric that no longer exists (the model allows it), and that id
 * is skipped. An empty list renders nothing.
 */
export function OutcomeList({ outcomes, metrics }: OutcomeListProps) {
  if (outcomes.length === 0) {
    return null;
  }
  const ordered = outcomes.toSorted((a, b) => {
    if (a.id < b.id) return -1;
    return a.id > b.id ? 1 : 0;
  });
  return (
    <ul className="jm-outcomes">
      {ordered.map((outcome) => {
        const found = outcome.metricIds.flatMap((metricId) => {
          const metric = Object.hasOwn(metrics, metricId) ? metrics[metricId] : undefined;
          return metric === undefined ? [] : [metric];
        });
        return (
          <li key={outcome.id} className="jm-outcomes__item">
            <p className="jm-outcomes__level">{OUTCOME_LEVEL_LABELS[outcome.level]}</p>
            <p className="jm-outcomes__statement">{outcome.statement}</p>
            {found.length > 0 && (
              <ul className="jm-outcomes__metrics">
                {found.map((metric) => (
                  <li key={metric.id} className="jm-outcomes__metric">
                    <MetricSummary metric={metric} />
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}
