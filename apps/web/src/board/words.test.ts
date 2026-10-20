import { LOCAL_USER } from '@journeymapper/model';
import type { Gap } from '@journeymapper/model';
import { describe, expect, it } from 'vitest';

import { gapKindText as branchesGapKindText } from '../branches/words.js';
import { formatDate } from '../format.js';
import {
  ageText,
  dueText,
  gapKindText,
  INVESTIGATION_STATUS_WORDS,
  isOverdue,
  moreGapsText,
  OUTCOME_WORDS,
  ownerText,
  proposalSourceText,
  rolesText,
  targetText,
  versionReleasedText,
  versionText,
  writtenByText,
} from './words.js';

// The board's words (DECISION-CONTRACT 6.8). Dates are written in the machine's own time zone, as
// everywhere in the app, so every time here is noon UTC and a date's expected words come from
// `formatDate`, which format.test.ts pins down on its own.

const KINDS: Gap['kind'][] = ['missing', 'moved', 'differs', 'extra'];

describe('gapKindText', () => {
  it.each([
    ['missing', 2, 'Missing in 2 branches'],
    ['moved', 2, 'Moved in 2 branches'],
    ['differs', 2, 'Done differently in 2 branches'],
    ['extra', 3, 'Extra step in 3 branches'],
    ['differs', 1, 'Done differently in 1 branch'],
  ] as const)('says %s with %d as "%s"', (kind, count, words) => {
    expect(gapKindText(kind, count)).toBe(words);
  });

  it("matches the Gaps tab's words for every kind and count, so the two never drift apart", () => {
    for (const kind of KINDS) {
      for (const count of [1, 2, 3, 10]) {
        expect(gapKindText(kind, count)).toBe(branchesGapKindText(kind, count));
      }
    }
  });
});

describe('the rest of the gap words', () => {
  it('joins roles with a comma and a space', () => {
    expect(rolesText(['Community nurse', 'GP'])).toBe('Community nurse, GP');
    expect(rolesText(['GP'])).toBe('GP');
  });

  it('counts the gaps that are not listed', () => {
    expect(moreGapsText(3)).toBe('3 more');
  });
});

describe('targetText', () => {
  const format = (value: number): string => `${value} days`;

  it('says below for < and above for >', () => {
    expect(targetText({ op: '<', value: 3 }, format)).toBe('Target: below 3 days');
    expect(targetText({ op: '>', value: 85 }, format)).toBe('Target: above 85 days');
  });

  it('says so when there is no target', () => {
    expect(targetText(undefined, format)).toBe('No target set');
  });
});

describe('versionReleasedText and versionText', () => {
  it('writes the version and the day it was released', () => {
    const released = '2026-10-20T12:00:00.000Z';
    expect(versionReleasedText(2, released)).toBe(`Version 2, released ${formatDate(released)}`);
    expect(versionReleasedText(2, released)).toMatch(/^Version 2, released \d{1,2} Oct 2026$/);
    expect(versionText(3)).toBe('Version 3');
  });
});

describe('writtenByText', () => {
  it('names who wrote it and when', () => {
    const at = '2026-10-20T12:00:00.000Z';
    expect(writtenByText('Claude (claude-code)', at)).toBe(
      `Written by Claude (claude-code), ${formatDate(at)}`,
    );
  });
});

describe('the investigation words', () => {
  it('names the owner and the due day', () => {
    expect(ownerText('Pharmacist')).toBe('Owner: Pharmacist');
    expect(dueText('2026-11-03T12:00:00.000Z')).toBe(
      `Due ${formatDate('2026-11-03T12:00:00.000Z')}`,
    );
  });

  it('says each status in words', () => {
    expect(INVESTIGATION_STATUS_WORDS).toEqual({
      open: 'Open',
      reporting: 'Reporting',
      closed: 'Closed',
    });
  });
});

describe('isOverdue', () => {
  const now = '2026-10-20T12:00:00.000Z';

  it('is overdue from the day after the due day', () => {
    expect(isOverdue('2026-10-19T12:00:00.000Z', now)).toBe(true);
    expect(isOverdue('2026-10-19T23:59:59.000Z', now)).toBe(true);
    expect(isOverdue('2025-01-01T00:00:00.000Z', now)).toBe(true);
  });

  it('is not overdue on the due day itself, early or late in it', () => {
    expect(isOverdue('2026-10-20T00:00:00.000Z', now)).toBe(false);
    expect(isOverdue('2026-10-20T08:00:00.000Z', now)).toBe(false);
    expect(isOverdue('2026-10-20T23:59:59.000Z', now)).toBe(false);
  });

  it('is not overdue before the due day', () => {
    expect(isOverdue('2026-10-21T00:00:00.000Z', now)).toBe(false);
    expect(isOverdue('2026-11-03T12:00:00.000Z', now)).toBe(false);
  });
});

describe('proposalSourceText', () => {
  it('counts the branches behind a proposal', () => {
    const ids = ['a', 'b', 'c'];
    expect(proposalSourceText({ kind: 'branches', branchIds: ids })).toBe('From 3 branches');
    expect(proposalSourceText({ kind: 'branches', branchIds: ['a'] })).toBe('From 1 branch');
  });

  it("says Claude drafted it, or that it is the person's own", () => {
    expect(proposalSourceText({ kind: 'assistant' })).toBe('Drafted by Claude');
    expect(proposalSourceText({ kind: 'person', userId: LOCAL_USER.userId })).toBe('From you');
  });

  it('says another person without a name', () => {
    expect(proposalSourceText({ kind: 'person', userId: 'someone-else' })).toBe('From a person');
  });
});

describe('ageText', () => {
  const now = '2026-10-20T12:00:00.000Z';

  it('counts whole days', () => {
    expect(ageText('2026-10-20T01:00:00.000Z', now)).toBe('today');
    expect(ageText('2026-10-19T12:00:00.000Z', now)).toBe('yesterday');
    expect(ageText('2026-10-19T13:00:00.000Z', now)).toBe('today');
    expect(ageText('2026-10-17T12:00:00.000Z', now)).toBe('3 days ago');
  });

  it('never reads as the future', () => {
    expect(ageText('2026-10-25T12:00:00.000Z', now)).toBe('today');
  });
});

describe('OUTCOME_WORDS', () => {
  it('says what each decision did', () => {
    expect(OUTCOME_WORDS).toEqual({
      merge: 'Merged',
      decline: 'Declined',
      investigate: 'Investigation opened',
    });
  });
});
