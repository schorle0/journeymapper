import { useEffect, useState } from 'react';

/** How often the shell's clock moves on: ages are in days, so a minute is plenty. */
export const NOW_REFRESH_MS = 60_000;

/**
 * The current time as an ISO date and time, for freshness ("Verified 12 days ago"), moved on
 * every minute so an app left open overnight doesn't keep yesterday's ages.
 */
export function useNow(): string {
  const [now, setNow] = useState(() => new Date().toISOString());
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(new Date().toISOString());
    }, NOW_REFRESH_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, []);
  return now;
}
