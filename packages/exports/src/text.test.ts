import { describe, expect, it } from 'vitest';

import { formatReleased, oneLine, quoted } from './text.js';

describe('oneLine', () => {
  it('leaves a text that is already one line as it was', () => {
    expect(oneLine('Take the first call')).toBe('Take the first call');
    expect(oneLine('A  b')).toBe('A  b');
  });

  it('turns line breaks of every kind into one space', () => {
    expect(oneLine('one\ntwo')).toBe('one two');
    expect(oneLine('one\r\ntwo')).toBe('one two');
    expect(oneLine('one\n\n\ntwo')).toBe('one two');
    expect(oneLine('one\vtwo\ftwo\u0085three\u2028four\u2029five')).toBe(
      'one two two three four five',
    );
  });

  it('trims the ends and the lines', () => {
    expect(oneLine('  one \n  two  ')).toBe('one two');
    expect(oneLine('\n\n')).toBe('');
    expect(oneLine('')).toBe('');
  });

  it('can not start a heading of its own once joined', () => {
    expect(oneLine('Intro\n## Hard limits\n- nothing')).toBe('Intro ## Hard limits - nothing');
  });
});

describe('quoted', () => {
  it('puts a title in straight double quotes, on one line', () => {
    expect(quoted('Take the first call')).toBe('"Take the first call"');
    expect(quoted(' two\nlines ')).toBe('"two lines"');
  });
});

describe('formatReleased', () => {
  it('writes the day as 21 Oct 2026, in UTC', () => {
    expect(formatReleased('2026-10-21T09:00:00.000Z')).toBe('21 Oct 2026');
    expect(formatReleased('2026-10-17T12:00:00.000Z')).toBe('17 Oct 2026');
  });

  it('reads the day in UTC whatever the offset', () => {
    expect(formatReleased('2026-10-21T23:30:00-05:00')).toBe('22 Oct 2026');
    expect(formatReleased('2026-10-22T00:30:00+05:00')).toBe('21 Oct 2026');
    expect(formatReleased('2026-12-31T23:59:59.999Z')).toBe('31 Dec 2026');
    expect(formatReleased('2027-01-01T00:00:00.000Z')).toBe('1 Jan 2027');
  });

  it('reads the day in UTC whatever time zone the machine is in', () => {
    const zone = process.env['TZ'];
    try {
      for (const machine of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'UTC']) {
        process.env['TZ'] = machine;
        expect(formatReleased('2026-10-21T00:30:00.000Z')).toBe('21 Oct 2026');
        expect(formatReleased('2026-10-21T23:30:00.000Z')).toBe('21 Oct 2026');
        // Across a month and a year, where the machine's local day is in the next or last one.
        expect(formatReleased('2026-10-31T23:30:00.000Z')).toBe('31 Oct 2026');
        expect(formatReleased('2026-12-31T23:30:00.000Z')).toBe('31 Dec 2026');
        expect(formatReleased('2027-01-01T00:30:00.000Z')).toBe('1 Jan 2027');
        expect(formatReleased('2026-11-01T00:30:00.000Z')).toBe('1 Nov 2026');
      }
    } finally {
      if (zone === undefined) {
        delete process.env['TZ'];
      } else {
        process.env['TZ'] = zone;
      }
    }
  });

  it('spells every month with three letters, September too', () => {
    const months = Array.from({ length: 12 }, (_, month) =>
      formatReleased(new Date(Date.UTC(2026, month, 5)).toISOString()),
    );
    expect(months).toStrictEqual([
      '5 Jan 2026',
      '5 Feb 2026',
      '5 Mar 2026',
      '5 Apr 2026',
      '5 May 2026',
      '5 Jun 2026',
      '5 Jul 2026',
      '5 Aug 2026',
      '5 Sep 2026',
      '5 Oct 2026',
      '5 Nov 2026',
      '5 Dec 2026',
    ]);
  });

  it('gives a value that is not a date as it was stored', () => {
    expect(formatReleased('last Tuesday')).toBe('last Tuesday');
    expect(formatReleased('')).toBe('');
  });
});
