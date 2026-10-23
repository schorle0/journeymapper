import type { Source } from '@journeymapper/model';

import { formatDate } from '../format';
import { FreshnessBadge } from './FreshnessBadge';
import { isWebAddress } from './markdown';
import './SourceList.css';

// A step's sources as the side panel and the level 3 card show them (CONTEXT-CONTRACT 2.7): where
// what the step relies on is written down, and when someone last checked it.

/** "Checked 17 Oct 2026": the day a source was last checked, in `timeZone` or the browser's own. */
export function checkedText(source: Source, timeZone?: string): string {
  return `Checked ${formatDate(source.freshness.verifiedAt, timeZone)}`;
}

export interface SourceLineProps {
  source: Source;
  /** The current time, as an ISO date and time: a source unchecked for over 90 days is stale. */
  now: string;
  /** The time zone the date is written in. Defaults to the browser's own. */
  timeZone?: string;
}

/**
 * One source: its label, a link that opens in a new tab only when its address starts with
 * `http://` or `https://` (as a detail page's links do), else the label as text with the location
 * after it; then its system, and `Checked <date>` with the same warning as an element's freshness
 * when it has gone unchecked for over 90 days. Read-only: the panel puts its buttons beside it.
 */
export function SourceLine({ source, now, timeZone }: SourceLineProps) {
  const { url, system } = source;
  const web = url !== undefined && isWebAddress(url);
  return (
    <div className="jm-source">
      <p className="jm-source__name">
        {web ? (
          <a className="jm-source__link" href={url} target="_blank" rel="noopener noreferrer">
            {source.label}
          </a>
        ) : (
          <span className="jm-source__label">{source.label}</span>
        )}
        {!web && url !== undefined && (
          <>
            {' '}
            <span className="jm-source__location">{url}</span>
          </>
        )}
      </p>
      <p className="jm-source__meta">
        {system !== undefined && <span className="jm-source__system">{system}</span>}
        <FreshnessBadge
          freshness={source.freshness}
          now={now}
          text={checkedText(source, timeZone)}
        />
      </p>
    </div>
  );
}

export interface SourceListProps {
  /** The element's sources, in their order. */
  sources: readonly Source[];
  now: string;
  timeZone?: string;
}

/** The sources as a list, one `SourceLine` each, with nothing to change: the level 3 card's. */
export function SourceList({ sources, now, timeZone }: SourceListProps) {
  return (
    <ul className="jm-source-list">
      {sources.map((source) => (
        <li key={source.id} className="jm-source-list__item">
          <SourceLine source={source} now={now} timeZone={timeZone} />
        </li>
      ))}
    </ul>
  );
}
