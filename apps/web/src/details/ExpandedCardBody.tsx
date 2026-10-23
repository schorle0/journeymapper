import type {
  Element as BlueprintElement,
  JourneyRecords,
  JourneySnapshot,
  LogEntry,
} from '@journeymapper/model';

import { EvidenceList } from './EvidenceList';
import { elementEvidence, stageOutcomes } from './helpers';
import { HistoryList } from './HistoryList';
import { OpenDetailButton } from './OpenDetailButton';
import type { OpenDetailButtonProps } from './OpenDetailButton';
import { OutcomeList } from './OutcomeList';
import { SourceList } from './SourceList';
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
   * clock: the sources read it, to mark one unchecked for over 90 days.
   */
  now: string;
  /** The time zone dates are written in. Defaults to the browser's own. */
  timeZone?: string;
  /**
   * What the element's detail holds and how to open it, when it has any (DEPTH-CONTRACT 6.3): the
   * body then starts with the Open detail button. Left out, there is no button.
   */
  detail?: OpenDetailButtonProps;
}

/**
 * What the level 3 card shows below its header, and what the side panel shows too (contract 9.5):
 * the description, the element's sources (read-only, CONTEXT-CONTRACT 2.7), its evidence, the
 * metrics of its stage's outcomes, and its history, each under an `h3`. A section with nothing in
 * it is left out. The history shows while loading, on an error, or when it has entries. When the
 * description, evidence and metrics are all absent it says so. An element with detail starts with
 * the Open detail button, when the canvas passes `detail` (DEPTH-CONTRACT 6.3). It renders only
 * the body, not the card's header or frame.
 */
export function ExpandedCardBody({
  element,
  snapshot,
  records,
  history,
  now,
  timeZone,
  detail,
}: ExpandedCardBodyProps) {
  const description = element.description?.trim() ?? '';
  const sources = element.sources ?? [];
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
      {detail !== undefined && <OpenDetailButton {...detail} />}
      {description !== '' && (
        <section className="jm-card-body__section">
          <h3 className="jm-card-body__heading">Description</h3>
          <p className="jm-card-body__description">{description}</p>
        </section>
      )}
      {sources.length > 0 && (
        <section className="jm-card-body__section">
          <h3 className="jm-card-body__heading">Sources</h3>
          <SourceList sources={sources} now={now} timeZone={timeZone} />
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
