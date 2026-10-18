import type {
  Element as BlueprintElement,
  JourneyRecords,
  JourneySnapshot,
  LogEntry,
} from '@journeymapper/model';

import { EvidenceList } from './EvidenceList';
import { elementEvidence, stageOutcomes } from './helpers';
import { HistoryList } from './HistoryList';
import { OutcomeList } from './OutcomeList';
import './ExpandedCardBody.css';

/** The element's history as the data layer holds it. */
export interface ExpandedCardHistory {
  /** Newest first. `null` until the first load. */
  entries: readonly LogEntry[] | null;
  loading: boolean;
  /** The server's message, or `null`. */
  error: string | null;
}

export interface ExpandedCardBodyProps {
  element: BlueprintElement;
  snapshot: JourneySnapshot;
  records: JourneyRecords;
  history: ExpandedCardHistory;
  /**
   * The current time, as an ISO date and time. Part of the card's props so the whole card reads one
   * clock; the body shows dates, not ages, so nothing in it reads this yet.
   */
  now: string;
  /** The time zone dates are written in. Defaults to the browser's own. */
  timeZone?: string;
}

/**
 * What the level 3 card shows below its header, and what the side panel shows too (contract 9.5):
 * the description, the element's evidence, the metrics of its stage's outcomes, and its history,
 * each under an `h3`. A section with nothing in it is left out. The history shows while loading,
 * on an error, or when it has entries. When the description, evidence and metrics are all absent
 * it says so. It renders only the body, not the card's header or frame.
 */
export function ExpandedCardBody({
  element,
  snapshot,
  records,
  history,
  timeZone,
}: ExpandedCardBodyProps) {
  const description = element.description?.trim() ?? '';
  const evidence = elementEvidence(records, element.id);
  const outcomes = stageOutcomes(snapshot, element.stageId);
  // The Metrics section is there only when an outcome has a metric that still exists.
  const hasMetrics = outcomes.some((outcome) =>
    outcome.metricIds.some((metricId) => Object.hasOwn(records.metrics, metricId)),
  );
  const entries = history.entries ?? [];
  const hasError = history.error !== null && history.error !== '';
  const showHistory = history.loading || hasError || entries.length > 0;

  return (
    <div className="jm-card-body">
      {description !== '' && (
        <section className="jm-card-body__section">
          <h3 className="jm-card-body__heading">Description</h3>
          <p className="jm-card-body__description">{description}</p>
        </section>
      )}
      {evidence.length > 0 && (
        <section className="jm-card-body__section">
          <h3 className="jm-card-body__heading">Evidence</h3>
          <EvidenceList evidence={evidence} timeZone={timeZone} />
        </section>
      )}
      {hasMetrics && (
        <section className="jm-card-body__section">
          <h3 className="jm-card-body__heading">Metrics</h3>
          <OutcomeList outcomes={outcomes} metrics={records.metrics} />
        </section>
      )}
      {description === '' && evidence.length === 0 && !hasMetrics && (
        <p className="jm-card-body__empty">No description, evidence or metrics yet.</p>
      )}
      {showHistory && (
        <section className="jm-card-body__section">
          <h3 className="jm-card-body__heading">History</h3>
          <HistoryList
            entries={entries}
            loading={history.loading}
            error={history.error}
            timeZone={timeZone}
          />
        </section>
      )}
    </div>
  );
}
