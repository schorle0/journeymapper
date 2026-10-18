import { LOCAL_USER } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { describe, expect, it } from 'vitest';

import { formatDateTime } from '../format';
import { seedWorkspace } from '../test/seed-state';
import { draftSuggestion, FILED_AT, kitId, newJourneySuggestion } from './test-kit';
import * as words from './words';

// The Suggestions panel's words (MCP contract 8.3, APP-CONTRACT 6.2).

const state = seedWorkspace();
const FRAILTY = seedId('journey.frailty');
const SERVICE = Object.keys(state.services)[0] ?? '';

describe('lineCountText', () => {
  it.each([
    [0, '0 lines'],
    [1, '1 line'],
    [2, '2 lines'],
    [12, '12 lines'],
  ])('says %i as "%s"', (count, text) => {
    expect(words.lineCountText(count)).toBe(text);
  });
});

describe('suggestionTitle', () => {
  it('is the name of the journey the suggestion changes', () => {
    expect(words.suggestionTitle(draftSuggestion(state, FRAILTY), state)).toBe(
      'Frailty pathway, end to end (demo)',
    );
  });

  it('follows the journey’s name in the workspace', () => {
    const renamed = structuredClone(state);
    const journey = renamed.journeys[FRAILTY];
    if (journey === undefined) throw new Error('Expected the frailty journey.');
    journey.draft.journey.name = 'Frailty pathway, renamed';

    expect(words.suggestionTitle(draftSuggestion(state, FRAILTY), renamed)).toBe(
      'Frailty pathway, renamed',
    );
  });

  it('says New journey and the name for a journey the suggestion would create', () => {
    expect(words.suggestionTitle(newJourneySuggestion(SERVICE), state)).toBe(
      'New journey: Leaving hospital',
    );
  });

  it('says so when the journey is gone', () => {
    const gone = { ...draftSuggestion(state, FRAILTY), journeyId: kitId(90) };

    expect(words.suggestionTitle(gone, state)).toBe('A journey that no longer exists');
  });
});

describe('who and when', () => {
  it('names Claude and the client that filed the suggestion', () => {
    expect(words.whoText({ kind: 'assistant', client: 'claude-code' })).toBe(
      'Claude (claude-code)',
    );
    expect(words.whoText({ kind: 'assistant', client: 'claude-ai' })).toBe('Claude (claude-ai)');
  });

  it('says you for the local person', () => {
    expect(words.whoText(LOCAL_USER)).toBe('you');
  });

  it('writes the time as the rest of the app does', () => {
    expect(words.whenText(FILED_AT)).toBe(formatDateTime(FILED_AT));
    expect(words.whenText(FILED_AT)).toMatch(/^\d{1,2} \w{3} 2026, \d{2}:\d{2}$/);
  });

  it('puts both under the review’s heading', () => {
    expect(words.suggestedByText({ kind: 'assistant', client: 'claude-code' }, FILED_AT)).toBe(
      `Suggested by Claude (claude-code), ${formatDateTime(FILED_AT)}`,
    );
  });
});

describe('the lines', () => {
  it('says what a line is when the suggestion has no summary for it', () => {
    expect(words.fallbackLineText(0)).toBe('Line 1');
    expect(words.fallbackLineText(11)).toBe('Line 12');
  });

  it('puts the model’s message after Can’t apply, as it is', () => {
    expect(words.cantApplyText('There is no stage with the id 01ABC.')).toBe(
      "Can't apply: There is no stage with the id 01ABC.",
    );
  });

  it('says how many other lines a toggle ticked', () => {
    expect(words.alsoTickedText(1)).toBe('Also ticked 1 line it needs.');
    expect(words.alsoTickedText(2)).toBe('Also ticked 2 lines it needs.');
  });

  it('says how many other lines a toggle unticked', () => {
    expect(words.alsoUntickedText(1)).toBe('Also unticked 1 line that needs it.');
    expect(words.alsoUntickedText(3)).toBe('Also unticked 3 lines that need it.');
  });
});

describe('the actions', () => {
  it('counts the ticked lines on the accept button', () => {
    expect(words.acceptLabel(5)).toBe('Accept 5 lines');
    expect(words.acceptLabel(1)).toBe('Accept 1 line');
    expect(words.acceptLabel(0)).toBe('Accept 0 lines');
  });

  it('names the other buttons for what they do', () => {
    expect(words.BACK_LABEL).toBe('Back to suggestions');
    expect(words.SELECT_ALL_LABEL).toBe('Select all');
    expect(words.SELECT_NONE_LABEL).toBe('Select none');
    expect(words.REJECT_LABEL).toBe('Reject suggestion');
  });

  it('asks before a rejection, and says what it does', () => {
    expect(words.REJECT_TITLE).toBe('Reject this suggestion?');
    expect(words.REJECT_MESSAGE).toBe('Nothing in it will be applied.');
  });

  it('says why the accept button is disabled', () => {
    expect(words.PROBLEMS_REASON).toBe(
      "Untick the lines that can't apply, or tick what they need.",
    );
    expect(words.NOTHING_TICKED_REASON).toBe('Tick at least one line to accept.');
  });
});

describe('the rest of the panel', () => {
  it('has the headings and labels of the contract', () => {
    expect(words.INBOX_HEADING).toBe('Suggestions');
    expect(words.SOURCE_SUMMARY).toBe('What Claude worked from');
    expect(words.LINES_LEGEND).toBe('Lines to accept');
    expect(words.REVIEW_LABEL).toBe('Review suggestion');
  });

  it('tells a person to ask Claude when there is nothing waiting', () => {
    expect(words.INBOX_EMPTY_TEXT).toBe(
      'No suggestions waiting. Ask Claude to map a document or structure an account, and what it suggests appears here.',
    );
  });

  it('says when the journey is gone', () => {
    expect(words.JOURNEY_GONE_TEXT).toBe('The journey this suggestion was for no longer exists.');
  });
});

describe('plain words (APP-CONTRACT 6.2)', () => {
  // Everything a person reads, as the panel writes it. Messages from the model and the server
  // are shown as they are, so they aren't here, nor is the fragment that follows "Can't apply:".
  const texts = [
    words.INBOX_HEADING,
    words.INBOX_EMPTY_TEXT,
    words.GONE_JOURNEY_NAME,
    words.lineCountText(1),
    words.lineCountText(12),
    words.REVIEW_LABEL,
    words.BACK_LABEL,
    words.suggestedByText({ kind: 'assistant', client: 'claude-code' }, FILED_AT),
    words.SOURCE_SUMMARY,
    words.LINES_LEGEND,
    words.fallbackLineText(0),
    words.SELECT_ALL_LABEL,
    words.SELECT_NONE_LABEL,
    words.cantApplyText('There is no stage.'),
    words.alsoTickedText(1),
    words.alsoTickedText(2),
    words.alsoUntickedText(1),
    words.alsoUntickedText(3),
    words.acceptLabel(1),
    words.acceptLabel(5),
    words.PROBLEMS_REASON,
    words.NOTHING_TICKED_REASON,
    words.JOURNEY_GONE_TEXT,
    words.REJECT_LABEL,
    words.REJECT_TITLE,
    words.REJECT_MESSAGE,
    words.REQUEST_FAILED_TEXT,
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
      expect(text).not.toMatch(/\b(color|center|organize|canceled)/i);
    }
  });
});
