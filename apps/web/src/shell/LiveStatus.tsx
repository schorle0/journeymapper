import type { LiveStatus as LiveConnection } from '../api/live';
import { LIVE_TEXT, RECONNECTING_TEXT } from './words';
import './LiveStatus.css';

/**
 * Whether the app hears about changes as they happen (docs/APP-CONTRACT.md 9.1): "Live" while
 * the event stream is open, "Reconnecting…" otherwise. The word carries the meaning; the icon,
 * a solid dot or a broken ring, backs it up without relying on colour. A polite status region, so
 * a dropped connection is read out.
 */
export function LiveStatus({ live }: { live: LiveConnection }) {
  const open = live === 'open';
  return (
    <p className={open ? 'jm-live jm-live--open' : 'jm-live'} role="status">
      <svg className="jm-live__icon" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
        {open ? (
          <circle cx="6" cy="6" r="4" fill="currentColor" />
        ) : (
          <circle
            cx="6"
            cy="6"
            r="4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeDasharray="2.5 2"
          />
        )}
      </svg>
      <span>{open ? LIVE_TEXT : RECONNECTING_TEXT}</span>
    </p>
  );
}
