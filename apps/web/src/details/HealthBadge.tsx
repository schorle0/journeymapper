import type { HealthStatus } from '@journeymapper/model';

import './HealthBadge.css';

// An icon and a word for each status, so health never rests on colour alone (contract 6.2). The
// three icons differ in shape: a tick, a cross and a dashed ring.
export const HEALTH_WORDS: Record<HealthStatus, string> = {
  'on-target': 'On target',
  'off-target': 'Off target',
  unknown: 'No data',
};

function HealthIcon({ status }: { status: HealthStatus }) {
  return (
    <svg
      className="jm-health__icon"
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {status === 'on-target' && (
        <>
          <circle cx="8" cy="8" r="6.5" />
          <path d="M5 8.3 7.1 10.4 11 6" />
        </>
      )}
      {status === 'off-target' && (
        <>
          <circle cx="8" cy="8" r="6.5" />
          <path d="M5.8 5.8 10.2 10.2M10.2 5.8 5.8 10.2" />
        </>
      )}
      {status === 'unknown' && (
        <>
          <circle cx="8" cy="8" r="6.5" strokeDasharray="2.4 2.2" />
          <path d="M5.5 8H10.5" />
        </>
      )}
    </svg>
  );
}

export interface HealthBadgeProps {
  status: HealthStatus;
}

/** A health status as an icon and a word: "On target", "Off target" or "No data". */
export function HealthBadge({ status }: HealthBadgeProps) {
  return (
    <span className={`jm-health jm-health--${status}`}>
      <HealthIcon status={status} />
      <span className="jm-health__word">{HEALTH_WORDS[status]}</span>
    </span>
  );
}
