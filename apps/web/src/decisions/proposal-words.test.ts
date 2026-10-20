import { describe, expect, it } from 'vitest';

import { formatDate, formatDateTime } from '../format';
import * as words from './proposal-words';

// The words of the proposal view, the decide form and the decision view (DECISION-CONTRACT 6.3
// and 6.4, APP-CONTRACT 6.2).

const AT = '2026-10-17T19:30:00.000Z';

describe('where a proposal came from', () => {
  it('counts the branches and names their roles', () => {
    expect(words.fromBranchesText(3, ['Community nurse', 'Home care worker', 'GP'])).toBe(
      'From 3 branches: Community nurse, Home care worker, GP',
    );
  });

  it('says 1 branch for one', () => {
    expect(words.fromBranchesText(1, ['GP'])).toBe('From 1 branch: GP');
  });

  it('leaves the roles out when none can be shown', () => {
    expect(words.fromBranchesText(2, [])).toBe('From 2 branches');
  });

  it('has the contract’s words for Claude and for you', () => {
    expect(words.DRAFTED_BY_CLAUDE_TEXT).toBe('Drafted by Claude');
    expect(words.FROM_YOU_TEXT).toBe('From you');
    expect(words.FROM_A_PERSON_TEXT).toBe('From a person');
  });

  it('says when it was filed, in days and as a date', () => {
    expect(words.filedText(AT, 0)).toBe(`Filed today, ${formatDate(AT)}`);
    expect(words.filedText(AT, 1)).toBe(`Filed yesterday, ${formatDate(AT)}`);
    expect(words.filedText(AT, 3)).toBe(`Filed 3 days ago, ${formatDate(AT)}`);
  });
});

describe('outcomes and how a proposal stands', () => {
  it.each([
    ['merge', 3, 'Merged into version 3'],
    ['merge', undefined, 'Merged'],
    ['decline', undefined, 'Declined'],
    ['decline', 3, 'Declined'],
    ['investigate', undefined, 'Investigation opened'],
  ] as const)('says a %s (version %s) as "%s"', (outcome, version, text) => {
    expect(words.outcomeText(outcome, version)).toBe(text);
  });

  it.each([
    ['merged', 2, 'Merged into version 2'],
    ['merged', undefined, 'Merged'],
    ['declined', undefined, 'Declined'],
    ['investigating', undefined, 'Investigating'],
  ] as const)('says a %s proposal (version %s) as "%s"', (state, version, text) => {
    expect(words.standingText(state, version)).toBe(text);
  });
});

describe('what it changes', () => {
  it('lists the names after the label', () => {
    expect(words.listText('Stages', ['Return home'])).toBe('Stages: Return home');
    expect(words.listText('Steps', ['Call the pharmacy', 'Start the home care visits'])).toBe(
      'Steps: Call the pharmacy, Start the home care visits',
    );
  });

  it('says None for an empty list', () => {
    expect(words.listText('Roles', [])).toBe('Roles: None');
  });

  it('puts the outcomes under their label, or says None', () => {
    expect(words.outcomesText(0)).toBe('Outcomes: None');
    expect(words.outcomesText(2)).toBe('Outcomes:');
  });

  it.each([
    [0, 'Checks after: No warnings'],
    [1, 'Checks after: 1 warning'],
    [3, 'Checks after: 3 warnings'],
  ])('counts %i warnings as "%s"', (count, text) => {
    expect(words.checksAfterText(count)).toBe(text);
  });
});

describe('conflicts and released changes', () => {
  it('numbers a line from 1', () => {
    expect(words.numberedLineText(2, "Link 'A' to 'B'")).toBe("Line 3: Link 'A' to 'B'");
    expect(words.lineNumberText(0)).toBe('1.');
  });

  it('counts the draft’s changes against the official version', () => {
    expect(words.releasedWithText(2, 2)).toBe(
      "The draft has 2 changes that aren't in version 2 yet. Merging releases them too.",
    );
    expect(words.releasedWithText(1, 4)).toBe(
      "The draft has 1 change that isn't in version 4 yet. Merging releases it too.",
    );
  });
});

describe('removing lines', () => {
  it('asks with the number of lines that need it', () => {
    expect(words.removeTitle(2)).toBe('Remove this line and the 2 lines that need it?');
    expect(words.removeTitle(1)).toBe('Remove this line and the line that needs it?');
  });

  it('names the lines that go, from 1', () => {
    expect(words.removeMessage(2, [3, 4])).toBe('Lines 4 and 5 need line 3, so they go too.');
    expect(words.removeMessage(0, [1, 2, 5])).toBe('Lines 2, 3 and 6 need line 1, so they go too.');
    expect(words.removeMessage(0, [1])).toBe('Line 2 needs line 1, so it goes too.');
  });

  it('says on the button how many lines go', () => {
    expect(words.removeConfirmLabel(3)).toBe('Remove 3 lines');
    expect(words.removeConfirmLabel(1)).toBe('Remove 1 line');
  });

  it('says what was removed', () => {
    expect(words.removedText(1)).toBe('Removed the line.');
    expect(words.removedText(3)).toBe('Removed 3 lines.');
  });
});

describe('the decide form', () => {
  it('offers the three outcomes, with the next version', () => {
    expect(words.outcomeOptionText('merge', 3)).toBe('Merge into version 3');
    expect(words.outcomeOptionText('decline', 3)).toBe('Decline');
    expect(words.outcomeOptionText('investigate', 3)).toBe('Investigate first');
  });

  it('explains each loop in the contract’s words', () => {
    expect(words.LOOP_OPTION_TEXT).toStrictEqual({
      single: 'Single loop: tactics within the current design',
      double: 'Double loop: changes the design itself',
      triple: 'Triple loop: changes the purpose',
    });
    expect(words.LOOP_TEXT.double).toBe('Double loop');
  });

  it.each([
    ['single', 'Suggested: single loop, because no step changes.'],
    ['double', 'Suggested: double loop, because steps change.'],
    ['triple', 'Suggested: triple loop, because the purpose changes.'],
  ] as const)('gives the reason for a suggested %s loop', (loop, text) => {
    expect(words.suggestedLoopText(loop)).toBe(text);
  });

  it('says on the button what it does, and while it does it', () => {
    expect(words.submitLabel('merge', 3)).toBe('Merge and release version 3');
    expect(words.submitLabel('decline', 3)).toBe('Decline proposal');
    expect(words.submitLabel('investigate', 3)).toBe('Open investigation');
    expect(words.SENDING_LABEL).toStrictEqual({
      merge: 'Merging…',
      decline: 'Declining…',
      investigate: 'Opening…',
    });
  });

  it('asks before a merge', () => {
    expect(words.mergeConfirmTitle(3)).toBe('Merge this proposal and release version 3?');
    expect(words.MERGE_CONFIRM_MESSAGE).toBe(
      'People and agents reading the official version get it.',
    );
  });

  it('says what is too long and the limit, with the thousands marked', () => {
    expect(words.tooLongText('the title', 120)).toBe('Keep the title to 120 characters or fewer.');
    expect(words.tooLongText('it', 20_000)).toBe('Keep it to 20,000 characters or fewer.');
  });

  it('has the words for the shell after a decision', () => {
    expect(words.releasedVersionText(3)).toBe('Released version 3.');
    expect(words.DECLINED_DONE_TEXT).toBe('Declined the proposal.');
    expect(words.INVESTIGATION_OPENED_TEXT).toBe('Opened an investigation.');
  });
});

describe('a decision', () => {
  it('says who decided and when', () => {
    expect(words.decidedByText(['you'], AT)).toBe(`Decided by you, ${formatDateTime(AT)}`);
    expect(words.decidedByText(['you', 'a person'], AT)).toBe(
      `Decided by you and a person, ${formatDateTime(AT)}`,
    );
    expect(words.decidedByText([], AT)).toBe(`Decided by a person, ${formatDateTime(AT)}`);
  });

  it('names the version and when it was released', () => {
    expect(words.versionText(3)).toBe('Version 3');
    expect(words.releasedOnText(AT)).toBe(`Released ${formatDate(AT)}`);
  });

  it('says who owns an investigation, when it is due and its status', () => {
    expect(words.ownerText('Pharmacist')).toBe('Owner: Pharmacist');
    expect(words.dueText(undefined)).toBe('No due date');
    expect(words.statusText('open')).toBe('Status: Open');
    expect(words.statusText('reporting')).toBe('Status: Reporting');
    expect(words.statusText('closed')).toBe('Status: Closed');
  });

  it('reads a due date in UTC, the day the form stored', () => {
    // Midnight UTC is the evening before west of Greenwich; the day is still the 3rd.
    expect(words.dueText('2026-11-03T00:00:00.000Z')).toBe('Due 3 Nov 2026');
    expect(words.dueText('2026-11-03T23:30:00.000Z')).toBe('Due 3 Nov 2026');
  });
});

describe('plain words (APP-CONTRACT 6.2)', () => {
  // Everything a person reads, as the views write it. Messages from the model and the server are
  // shown as they are, so they aren't here.
  const texts = [
    words.BACK_LABEL,
    words.GONE_JOURNEY_NAME,
    words.REQUEST_FAILED_TEXT,
    words.tooLongText('the title', 120),
    words.PROPOSAL_LABEL,
    words.fromBranchesText(3, ['GP']),
    words.DRAFTED_BY_CLAUDE_TEXT,
    words.FROM_YOU_TEXT,
    words.FROM_A_PERSON_TEXT,
    words.filedText(AT, 2),
    words.outcomeText('merge', 2),
    words.outcomeText('decline'),
    words.outcomeText('investigate'),
    words.standingText('investigating'),
    words.OPEN_DECISION_LABEL,
    words.REVIEW_FAILED_TEXT,
    words.WHY_HEADING,
    words.EDIT_LABEL,
    words.TITLE_LABEL,
    words.RATIONALE_LABEL,
    words.SAVE_LABEL,
    words.SAVING_LABEL,
    words.CANCEL_LABEL,
    words.TITLE_BLANK_TEXT,
    words.RATIONALE_BLANK_TEXT,
    words.SAVED_TEXT,
    words.EVIDENCE_HEADING,
    words.NO_EVIDENCE_TEXT,
    words.ACCOUNTS_HEADING,
    words.ACCOUNTS_MISSING_TEXT,
    words.CHANGES_HEADING,
    words.listText(words.STAGES_LABEL, []),
    words.listText(words.STEPS_LABEL, ['Call the pharmacy']),
    words.listText(words.ROLES_LABEL, []),
    words.listText(words.AGENTS_LABEL, []),
    words.outcomesText(0),
    words.checksAfterText(2),
    words.CONFLICTS_HEADING,
    words.numberedLineText(0, 'Add a step'),
    words.RELEASED_HEADING,
    words.releasedWithText(2, 1),
    words.LINES_HEADING,
    words.CONFLICT_MARK,
    words.REMOVE_LINE_LABEL,
    words.NO_LINES_TEXT,
    words.removeTitle(2),
    words.removeMessage(0, [1, 2]),
    words.removeConfirmLabel(3),
    words.removedText(3),
    words.DECIDE_HEADING,
    words.OUTCOME_LEGEND,
    words.outcomeOptionText('merge', 2),
    words.outcomeOptionText('decline', 2),
    words.outcomeOptionText('investigate', 2),
    words.WHY_DECIDED_LABEL,
    words.WHY_DECIDED_BLANK_TEXT,
    words.LOOP_LEGEND,
    ...Object.values(words.LOOP_OPTION_TEXT),
    words.suggestedLoopText('double'),
    words.RELEASE_NOTE_LABEL,
    words.HYPOTHESIS_LABEL,
    words.OWNER_ROLE_LABEL,
    words.DUE_DATE_LABEL,
    words.STEP_LABEL,
    words.NO_STEP_OPTION,
    words.HYPOTHESIS_BLANK_TEXT,
    words.OWNER_ROLE_BLANK_TEXT,
    words.submitLabel('merge', 2),
    words.submitLabel('decline', 2),
    words.submitLabel('investigate', 2),
    ...Object.values(words.SENDING_LABEL),
    words.mergeConfirmTitle(2),
    words.MERGE_CONFIRM_MESSAGE,
    words.releasedVersionText(2),
    words.DECLINED_DONE_TEXT,
    words.INVESTIGATION_OPENED_TEXT,
    words.DECISION_LABEL,
    words.decidedByText(['you'], AT),
    words.DECISION_WHY_HEADING,
    words.PROPOSAL_HEADING,
    words.VERSION_HEADING,
    words.INVESTIGATION_HEADING,
    words.versionText(2),
    words.releasedOnText(AT),
    words.VERSION_GONE_TEXT,
    words.INVESTIGATION_GONE_TEXT,
    words.ownerText('Pharmacist'),
    words.dueText(undefined),
    words.dueText(AT),
    words.statusText('reporting'),
  ];

  it('has no exclamation marks and no Oops', () => {
    for (const text of texts) {
      expect(text).not.toContain('!');
      expect(text).not.toMatch(/oops/i);
    }
  });

  it('starts each one with a capital or a number, and shouts nothing', () => {
    for (const text of texts) {
      expect(text).toMatch(/^[A-Z0-9]/);
      expect(text).not.toMatch(/\b[A-Z]{4,}\b/);
    }
  });

  it('spells in UK English', () => {
    for (const text of texts) {
      expect(text).not.toMatch(/\b(color|center|organize|canceled|analyze)/i);
    }
  });
});
