import { LOCAL_USER } from '@journeymapper/model';
import type { Freshness } from '@journeymapper/model';
import { describe, expect, it } from 'vitest';

import { daysAgoText, formatDate, formatDateTime, freshnessText, verifiedByText } from './format';

// Every test that formats a date names its time zone, so the results don't depend on the
// machine running them.

const EVENING = '2026-10-17T19:30:00.000Z';
const LOCAL_ZONE = new Intl.DateTimeFormat().resolvedOptions().timeZone;

describe('formatDateTime', () => {
  it('writes the day, short month, year and 24-hour time in en-GB', () => {
    expect(formatDateTime(EVENING, 'UTC')).toBe('17 Oct 2026, 19:30');
    expect(formatDateTime('2026-01-01T00:05:00.000Z', 'UTC')).toBe('1 Jan 2026, 00:05');
  });

  it('shows the time in the given time zone', () => {
    expect(formatDateTime(EVENING, 'Europe/London')).toBe('17 Oct 2026, 20:30');
    expect(formatDateTime(EVENING, 'Asia/Tokyo')).toBe('18 Oct 2026, 04:30');
  });

  it("uses the browser's own time zone when none is given", () => {
    expect(formatDateTime(EVENING)).toBe(formatDateTime(EVENING, LOCAL_ZONE));
  });

  it('rejects a string that is not a date', () => {
    expect(() => formatDateTime('not a date', 'UTC')).toThrow(RangeError);
  });
});

describe('formatDate', () => {
  it('writes the day, short month and year in en-GB', () => {
    expect(formatDate(EVENING, 'UTC')).toBe('17 Oct 2026');
  });

  it('shows the date in the given time zone', () => {
    expect(formatDate(EVENING, 'Asia/Tokyo')).toBe('18 Oct 2026');
  });

  it("uses the browser's own time zone when none is given", () => {
    expect(formatDate(EVENING)).toBe(formatDate(EVENING, LOCAL_ZONE));
  });

  it('rejects a string that is not a date', () => {
    expect(() => formatDate('', 'UTC')).toThrow(RangeError);
  });
});

describe('daysAgoText', () => {
  it.each([
    [0, 'today'],
    [1, 'yesterday'],
    [2, '2 days ago'],
    [12, '12 days ago'],
    [120, '120 days ago'],
  ])('says %d as "%s"', (days, text) => {
    expect(daysAgoText(days)).toBe(text);
  });

  it('rounds part days down and never goes below today', () => {
    expect(daysAgoText(0.9)).toBe('today');
    expect(daysAgoText(1.9)).toBe('yesterday');
    expect(daysAgoText(-3)).toBe('today');
  });

  it('rejects a count that is not a number', () => {
    expect(() => daysAgoText(Number.NaN)).toThrow(RangeError);
    expect(() => daysAgoText(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});

describe('verifiedByText', () => {
  it.each<[string, Freshness['verifiedBy'], string]>([
    ['the local user', LOCAL_USER, 'you'],
    ['another person', { kind: 'person', userId: '01JB2C3D4E5F6G7H8J9K0M1N2P' }, 'a person'],
    ['an assistant', { kind: 'assistant', client: 'claude-code' }, 'Claude (claude-code)'],
    ['an agent', { kind: 'agent', agentId: '01JB2C3D4E5F6G7H8J9K0M1N2Q' }, 'an agent'],
    ['a feed', { kind: 'feed', source: 'EPR' }, 'the EPR feed'],
    [
      'a feed already called a feed',
      { kind: 'feed', source: 'Demo CSV feed' },
      'the Demo CSV feed',
    ],
    ['a branch', { kind: 'branch', branchId: '01JB2C3D4E5F6G7H8J9K0M1N2R' }, 'a branch'],
  ])('names %s', (_who, by, text) => {
    expect(verifiedByText(by)).toBe(text);
  });
});

describe('freshnessText', () => {
  const NOW = '2026-10-17T12:00:00.000Z';
  const byYou = (verifiedAt: string): Freshness => ({ verifiedAt, verifiedBy: LOCAL_USER });

  it('says how many whole days ago, and by whom', () => {
    expect(freshnessText(byYou('2026-10-05T12:00:00.000Z'), NOW)).toBe(
      'Verified 12 days ago by you',
    );
    expect(
      freshnessText(
        { verifiedAt: '2026-10-16T09:00:00.000Z', verifiedBy: { kind: 'feed', source: 'EPR' } },
        NOW,
      ),
    ).toBe('Verified yesterday by the EPR feed');
  });

  it('rounds down to whole days', () => {
    expect(freshnessText(byYou('2026-10-16T12:00:00.001Z'), NOW)).toBe('Verified today by you');
    expect(freshnessText(byYou('2026-10-16T12:00:00.000Z'), NOW)).toBe('Verified yesterday by you');
    expect(freshnessText(byYou('2026-10-05T12:00:00.001Z'), NOW)).toBe(
      'Verified 11 days ago by you',
    );
  });

  it('never counts negative days for a verification after now', () => {
    expect(freshnessText(byYou('2026-10-20T12:00:00.000Z'), NOW)).toBe('Verified today by you');
  });

  it('rejects a time that is not a date', () => {
    expect(() => freshnessText(byYou('soon'), NOW)).toThrow(RangeError);
    expect(() => freshnessText(byYou(NOW), 'later')).toThrow(RangeError);
  });
});
