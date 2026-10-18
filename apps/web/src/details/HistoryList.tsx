import type { LogEntry } from '@journeymapper/model';

import { formatDateTime, verifiedByText } from '../format';
import { historyLabel, historySource } from './helpers';
import './HistoryList.css';

export interface HistoryListProps {
  /** Newest first, as the server returns them. */
  entries: readonly LogEntry[];
  loading?: boolean;
  /** The server's message, shown as it is. */
  error?: string | null;
  /** The time zone times are written in. Defaults to the browser's own. */
  timeZone?: string;
}

/**
 * The change history, in the order given (newest first): what happened, where it came from when
 * it was a suggestion, when and who did it. While loading it says so, an error shows in an
 * alert, and with nothing to show it says "No history yet."
 */
export function HistoryList({
  entries,
  loading = false,
  error = null,
  timeZone,
}: HistoryListProps) {
  const hasError = error !== null && error !== '';
  return (
    <div className="jm-history">
      {loading && (
        <p className="jm-history__status" role="status">
          Loading history…
        </p>
      )}
      {hasError && (
        <p className="jm-history__error" role="alert">
          {error}
        </p>
      )}
      {entries.length > 0 && (
        <ul className="jm-history__list">
          {entries.map((entry) => {
            const source = historySource(entry);
            return (
              <li key={entry.seq} className="jm-history__item">
                <p className="jm-history__what">{historyLabel(entry)}</p>
                {source !== null && <p className="jm-history__source">{source}</p>}
                <p className="jm-history__when">
                  <time dateTime={entry.at}>{formatDateTime(entry.at, timeZone)}</time> by{' '}
                  {verifiedByText(entry.actor)}
                </p>
              </li>
            );
          })}
        </ul>
      )}
      {entries.length === 0 && !loading && !hasError && (
        <p className="jm-history__status">No history yet.</p>
      )}
    </div>
  );
}
