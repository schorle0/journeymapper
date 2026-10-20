import { encodeUlid, LOCAL_USER_ID } from '@journeymapper/model';
import type { Branch, Id, Proposal } from '@journeymapper/model';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ageText,
  conflictsText,
  dueDateToIso,
  dueText,
  gapInText,
  INVESTIGATION_STATUS_TEXT,
  isOverdue,
  LOOP_TEXT,
  mergedText,
  outcomeText,
  ownerText,
  rationaleStart,
  releaseIntroText,
  sourceText,
  TITLE_MAX_LENGTH,
  versionText,
} from './panel-words.js';

// The words of the Decisions panel, its forms and its lists (DECISION-CONTRACT 6.2, 6.4 and 6.5,
// APP-CONTRACT 6.2).

function wordsId(n: number): Id {
  const random = new Uint8Array(10);
  random[9] = n;
  return encodeUlid(2_000, random);
}

/** A branch for these tests: only its id and role matter to the words. */
function branchOf(n: number, authorRole: string): Branch {
  return {
    id: wordsId(n),
    journeyId: wordsId(100),
    baseVersionId: wordsId(101),
    author: { kind: 'person', userId: LOCAL_USER_ID },
    authorRole,
    showName: false,
    account: { text: 'How the step goes.' },
    commands: [],
    status: 'shared',
    createdAt: '2026-10-17T12:00:00.000Z',
  };
}

/** A proposal with this source: only its source matters to the words. */
function proposalFrom(source: Proposal['source']): Proposal {
  return {
    id: wordsId(200),
    journeyId: wordsId(100),
    baseVersionId: wordsId(101),
    title: 'A proposal',
    source,
    commands: [],
    rationale: 'Why.',
    evidenceIds: [],
    impact: {
      stagesTouched: [],
      elementsTouched: [],
      rolesTouched: [],
      agentsTouched: [],
      outcomesTouched: [],
      lintAfter: [],
      conflicts: [],
    },
    status: 'open',
    createdAt: '2026-10-17T12:00:00.000Z',
  };
}

const nurse = branchOf(1, 'Community nurse');
const homeCare = branchOf(2, 'Home care worker');
const gp = branchOf(3, 'GP');

describe('where a proposal came from', () => {
  it('names the branches and their roles, in the proposal’s own order', () => {
    const proposal = proposalFrom({
      kind: 'branches',
      branchIds: [nurse.id, homeCare.id, gp.id],
    });
    // The branches arrive in another order than the proposal names them.
    expect(sourceText(proposal, [gp, nurse, homeCare])).toBe(
      'From 3 branches: Community nurse, Home care worker, GP',
    );
  });

  it('says "1 branch" for one', () => {
    expect(sourceText(proposalFrom({ kind: 'branches', branchIds: [gp.id] }), [gp])).toBe(
      'From 1 branch: GP',
    );
  });

  it('skips a branch the person can’t see, but still counts it', () => {
    const proposal = proposalFrom({ kind: 'branches', branchIds: [nurse.id, gp.id, homeCare.id] });
    expect(sourceText(proposal, [nurse, homeCare])).toBe(
      'From 3 branches: Community nurse, Home care worker',
    );
  });

  it('gives only the count when none of the branches can be seen', () => {
    const proposal = proposalFrom({ kind: 'branches', branchIds: [nurse.id, gp.id] });
    expect(sourceText(proposal, [])).toBe('From 2 branches');
  });

  it('says Claude drafted a proposal from an assistant', () => {
    expect(sourceText(proposalFrom({ kind: 'assistant' }), [])).toBe('Drafted by Claude');
  });

  it('says "From you" for the local user’s proposal, and "From a person" for another’s', () => {
    expect(sourceText(proposalFrom({ kind: 'person', userId: LOCAL_USER_ID }), [])).toBe(
      'From you',
    );
    expect(sourceText(proposalFrom({ kind: 'person', userId: wordsId(50) }), [])).toBe(
      'From a person',
    );
  });
});

describe('conflicts and ages', () => {
  it('counts conflicts', () => {
    expect(conflictsText(1)).toBe('1 conflict');
    expect(conflictsText(2)).toBe('2 conflicts');
    expect(conflictsText(11)).toBe('11 conflicts');
  });

  it('says how many whole days ago something was', () => {
    const now = '2026-10-20T12:00:00.000Z';
    expect(ageText('2026-10-20T00:00:00.000Z', now)).toBe('today');
    expect(ageText('2026-10-19T12:00:00.000Z', now)).toBe('yesterday');
    // 47 hours is one whole day, not two.
    expect(ageText('2026-10-18T13:00:00.000Z', now)).toBe('yesterday');
    expect(ageText('2026-10-18T12:00:00.000Z', now)).toBe('2 days ago');
    expect(ageText('2026-09-20T12:00:00.000Z', now)).toBe('30 days ago');
    // A clock a little behind the server's never gives a negative age.
    expect(ageText('2026-10-20T12:00:05.000Z', now)).toBe('today');
  });
});

describe('what a decision did', () => {
  it('says the outcome in words, with the version a merge made', () => {
    expect(outcomeText('merge', 3)).toBe('Merged into version 3');
    expect(outcomeText('decline')).toBe('Declined');
    expect(outcomeText('investigate')).toBe('Investigation opened');
  });

  it('says just "Merged" when the version isn’t known', () => {
    expect(outcomeText('merge')).toBe('Merged');
  });

  it('says every loop in words', () => {
    expect(LOOP_TEXT).toStrictEqual({
      single: 'Single loop',
      double: 'Double loop',
      triple: 'Triple loop',
    });
  });
});

describe('the start of a rationale', () => {
  it('keeps one that fits', () => {
    expect(rationaleStart('Short and clear.')).toBe('Short and clear.');
    expect(rationaleStart('x'.repeat(120))).toBe('x'.repeat(120));
  });

  it('cuts one that is longer at 120 characters, with an ellipsis', () => {
    expect(rationaleStart('x'.repeat(121))).toBe(`${'x'.repeat(120)}…`);
    expect(rationaleStart('y'.repeat(500))).toBe(`${'y'.repeat(120)}…`);
  });

  it('runs its whitespace together, so a new line reads as a space', () => {
    expect(rationaleStart('  First line.\n\nSecond   line.  ')).toBe('First line. Second line.');
  });

  it('drops a space the cut leaves before the ellipsis', () => {
    expect(rationaleStart(`${'x'.repeat(119)} tail`)).toBe(`${'x'.repeat(119)}…`);
  });

  it('counts a character outside the basic plane as one', () => {
    expect(rationaleStart('🙂'.repeat(120))).toBe('🙂'.repeat(120));
    expect(rationaleStart('🙂'.repeat(121))).toBe(`${'🙂'.repeat(120)}…`);
  });
});

describe('versions', () => {
  it('names a version and says what it merged', () => {
    expect(versionText(3)).toBe('Version 3');
    expect(mergedText('Move the pharmacy call')).toBe('Merged: Move the pharmacy call');
    expect(mergedText()).toBe('Merged');
  });

  it('introduces the release form with the journey and the official version', () => {
    expect(releaseIntroText('Frailty pathway', 2)).toBe(
      'The draft of Frailty pathway has changes not in version 2.',
    );
  });

  it('holds a title to the model’s 120 characters', () => {
    expect(TITLE_MAX_LENGTH).toBe(120);
  });
});

describe('investigations', () => {
  it('says every status in words', () => {
    expect(INVESTIGATION_STATUS_TEXT).toStrictEqual({
      open: 'Open',
      reporting: 'Reporting',
      closed: 'Closed',
    });
  });

  it('names the owner and a gap’s stage', () => {
    expect(ownerText('Pharmacist')).toBe('Owner: Pharmacist');
    expect(gapInText('Return home')).toBe('A gap in Return home');
  });

  describe('a due date', () => {
    const due = '2026-11-03T00:00:00.000Z';

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it('reads "Due 3 Nov 2026" before the date', () => {
      expect(dueText(due, 'open', '2026-10-20T12:00:00.000Z')).toBe('Due 3 Nov 2026');
      expect(dueText(due, 'reporting', '2026-10-20T12:00:00.000Z')).toBe('Due 3 Nov 2026');
    });

    it('reads "Overdue 3 Nov 2026" once it is past, until the investigation is closed', () => {
      expect(dueText(due, 'open', '2026-11-04T12:00:00.000Z')).toBe('Overdue 3 Nov 2026');
      expect(dueText(due, 'reporting', '2026-11-04T12:00:00.000Z')).toBe('Overdue 3 Nov 2026');
      expect(dueText(due, 'closed', '2026-11-04T12:00:00.000Z')).toBe('Due 3 Nov 2026');
    });

    it('isn’t overdue on its due day, only from the day after it', () => {
      expect(isOverdue(due, 'open', due)).toBe(false);
      expect(isOverdue(due, 'open', '2026-11-03T23:59:59.999Z')).toBe(false);
      expect(isOverdue(due, 'open', '2026-11-04T00:00:00.000Z')).toBe(true);
      expect(isOverdue(due, 'open', '2026-11-02T23:59:59.999Z')).toBe(false);
    });

    it('compares instants, whatever their spelling', () => {
      // The same instant, written without milliseconds: not overdue.
      expect(isOverdue('2026-11-03T00:00:00Z', 'open', '2026-11-03T00:00:00.000Z')).toBe(false);
    });

    it('is the same day for everyone, in any time zone', async () => {
      // 00:00 UTC is still the 2nd in Los Angeles. A fresh copy of the words, since the date
      // formatters are made once, in the zone the first date was formatted in.
      vi.stubEnv('TZ', 'America/Los_Angeles');
      vi.resetModules();
      const fresh = await import('./panel-words.js');
      expect(fresh.dueText(due, 'open', '2026-10-20T12:00:00.000Z')).toBe('Due 3 Nov 2026');
      expect(fresh.dueText('2026-11-03T23:30:00.000Z', 'open', '2026-10-20T12:00:00.000Z')).toBe(
        'Due 3 Nov 2026',
      );
    });
  });
});

describe('a date from a date input', () => {
  it('becomes that day at 00:00 UTC', () => {
    expect(dueDateToIso('2026-11-03')).toBe('2026-11-03T00:00:00.000Z');
    expect(dueDateToIso('2028-02-29')).toBe('2028-02-29T00:00:00.000Z');
  });

  it('is nothing when blank, malformed or not a day on the calendar', () => {
    expect(dueDateToIso('')).toBeUndefined();
    expect(dueDateToIso('3 Nov 2026')).toBeUndefined();
    expect(dueDateToIso('2026-11-3')).toBeUndefined();
    expect(dueDateToIso('2026-02-31')).toBeUndefined();
    expect(dueDateToIso('2027-02-29')).toBeUndefined();
    expect(dueDateToIso('2026-13-01')).toBeUndefined();
  });
});
