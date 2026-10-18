import { LOCAL_USER } from '@journeymapper/model';
import type { Freshness } from '@journeymapper/model';

// Dates, relative days and who verified something, in the app's words (contract 6.3). Dates are
// en-GB whatever the browser's language, so the UI reads the same everywhere.

const MS_PER_DAY = 86_400_000;

const DATE_OPTIONS: Intl.DateTimeFormatOptions = {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
};
const DATE_TIME_OPTIONS: Intl.DateTimeFormatOptions = {
  ...DATE_OPTIONS,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
};

// Building a formatter is far slower than using one, and a grid formats many dates.
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(withTime: boolean, timeZone: string | undefined): Intl.DateTimeFormat {
  const key = `${withTime ? 'date-time' : 'date'}|${timeZone ?? ''}`;
  let cached = formatters.get(key);
  if (cached === undefined) {
    cached = new Intl.DateTimeFormat('en-GB', {
      ...(withTime ? DATE_TIME_OPTIONS : DATE_OPTIONS),
      timeZone,
    });
    formatters.set(key, cached);
  }
  return cached;
}

function parseIso(iso: string): number {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) {
    throw new RangeError(`Expected an ISO date and time, but got "${iso}".`);
  }
  return ms;
}

/** "17 Oct 2026, 19:30", in `timeZone` or the browser's own time zone. */
export function formatDateTime(iso: string, timeZone?: string): string {
  return formatter(true, timeZone).format(parseIso(iso));
}

/** "17 Oct 2026", in `timeZone` or the browser's own time zone. */
export function formatDate(iso: string, timeZone?: string): string {
  return formatter(false, timeZone).format(parseIso(iso));
}

/** "today", "yesterday" or "12 days ago", for a count of whole days. */
export function daysAgoText(days: number): string {
  if (!Number.isFinite(days)) {
    throw new RangeError(`Expected a number of days, but got ${days}.`);
  }
  const whole = Math.max(0, Math.floor(days));
  if (whole === 0) {
    return 'today';
  }
  if (whole === 1) {
    return 'yesterday';
  }
  return `${whole} days ago`;
}

/** Who verified something, as the end of "Verified … by …". */
export function verifiedByText(by: Freshness['verifiedBy']): string {
  switch (by.kind) {
    case 'person':
      return by.userId === LOCAL_USER.userId ? 'you' : 'a person';
    case 'assistant':
      return `Claude (${by.client})`;
    case 'agent':
      return 'an agent';
    case 'feed':
      // A source already called a feed ("Demo CSV feed") isn't called one twice.
      return by.source.trim().toLowerCase().split(' ').at(-1) === 'feed'
        ? `the ${by.source.trim()}`
        : `the ${by.source} feed`;
    case 'branch':
      return 'a branch';
  }
}

/** "Verified 12 days ago by you": whole days between `verifiedAt` and `now`, never negative. */
export function freshnessText(freshness: Freshness, now: string): string {
  const days = Math.max(
    0,
    Math.floor((parseIso(now) - parseIso(freshness.verifiedAt)) / MS_PER_DAY),
  );
  return `Verified ${daysAgoText(days)} by ${verifiedByText(freshness.verifiedBy)}`;
}
