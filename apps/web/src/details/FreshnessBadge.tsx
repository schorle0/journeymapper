import { DEFAULT_NOT_VERIFIED_DAYS, isStale } from '@journeymapper/model';
import type { Freshness } from '@journeymapper/model';

import { freshnessText } from '../format';
import './FreshnessBadge.css';

export interface FreshnessBadgeProps {
  freshness: Freshness;
  /** The current time, as an ISO date and time. */
  now: string;
  /** How many days without a check make something stale. Defaults to the model's 90. */
  notVerifiedDays?: number;
}

/**
 * When something was last verified and by whom ("Verified 12 days ago by you"). When it has gone
 * unverified for longer than `notVerifiedDays`, it also shows a warning mark and says so in words,
 * so the warning never rests on colour alone.
 */
export function FreshnessBadge({
  freshness,
  now,
  notVerifiedDays = DEFAULT_NOT_VERIFIED_DAYS,
}: FreshnessBadgeProps) {
  const stale = isStale(freshness, now, notVerifiedDays);
  return (
    <span className={stale ? 'jm-freshness jm-freshness--stale' : 'jm-freshness'}>
      <span className="jm-freshness__text">{freshnessText(freshness, now)}</span>
      {stale && (
        <span className="jm-freshness__warning">
          <svg
            className="jm-freshness__icon"
            viewBox="0 0 16 16"
            aria-hidden="true"
            focusable="false"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M8 2 14.5 13.5H1.5Z" />
            <path d="M8 6.5V9.5M8 11.6V11.7" />
          </svg>
          <span>{`Not verified for ${notVerifiedDays} ${notVerifiedDays === 1 ? 'day' : 'days'}`}</span>
        </span>
      )}
    </span>
  );
}
