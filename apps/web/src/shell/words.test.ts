import { describe, expect, it } from 'vitest';

import {
  acceptedText,
  ALREADY_HANDLED_TEXT,
  CLOSE_PREVIEW_LABEL,
  HANDLED_ELSEWHERE_TEXT,
  levelAnnouncement,
  pageTitle,
  PREVIEW_BANNER_TEXT,
  REJECTED_TEXT,
  SUGGESTIONS_LABEL,
  suggestionsButtonName,
} from './words';

// The shell's words (APP-CONTRACT 6.2 and 9.1, MCP contract 8.5): plain English, sentence case,
// no exclamation marks.

describe('the shell’s words', () => {
  it('announce a level and name the page', () => {
    expect(levelAnnouncement(2, 'Access care')).toBe('Stage: Access care');
    expect(pageTitle(null)).toBe('journeymapper');
    expect(pageTitle('Frailty pathway')).toBe('Frailty pathway · journeymapper');
  });
});

describe('the words for suggestions', () => {
  it('name the Suggestions button with how many are waiting, and just the label at 0', () => {
    expect(SUGGESTIONS_LABEL).toBe('Suggestions');
    expect(suggestionsButtonName(0)).toBe('Suggestions');
    expect(suggestionsButtonName(1)).toBe('Suggestions, 1 waiting');
    expect(suggestionsButtonName(2)).toBe('Suggestions, 2 waiting');
    expect(suggestionsButtonName(12)).toBe('Suggestions, 12 waiting');
  });

  it('say what the preview is, and how to close it', () => {
    expect(PREVIEW_BANNER_TEXT).toBe(
      "Previewing Claude's suggestion. Nothing changes until you accept it.",
    );
    expect(CLOSE_PREVIEW_LABEL).toBe('Close preview');
  });

  it('count the lines accepted, all of them, or some of them', () => {
    expect(acceptedText(5, 7)).toBe('Accepted 5 of 7 lines.');
    expect(acceptedText(1, 7)).toBe('Accepted 1 of 7 lines.');
    expect(acceptedText(1, 2)).toBe('Accepted 1 of 2 lines.');
    expect(acceptedText(7, 7)).toBe('Accepted all 7 lines.');
    expect(acceptedText(2, 2)).toBe('Accepted all 2 lines.');
    expect(acceptedText(1, 1)).toBe('Accepted 1 line.');
  });

  it('say what became of a suggestion', () => {
    expect(REJECTED_TEXT).toBe('Rejected the suggestion.');
    expect(HANDLED_ELSEWHERE_TEXT).toBe('This suggestion was handled elsewhere.');
    expect(ALREADY_HANDLED_TEXT).toBe('That suggestion has already been handled.');
  });

  it('keep to the house style: no exclamation marks, sentences end with a full stop', () => {
    const sentences = [
      PREVIEW_BANNER_TEXT,
      REJECTED_TEXT,
      HANDLED_ELSEWHERE_TEXT,
      ALREADY_HANDLED_TEXT,
      acceptedText(3, 4),
      acceptedText(4, 4),
      acceptedText(1, 1),
    ];
    for (const sentence of sentences) {
      expect(sentence).not.toContain('!');
      expect(sentence).toMatch(/\.$/);
    }
    for (const label of [SUGGESTIONS_LABEL, CLOSE_PREVIEW_LABEL, suggestionsButtonName(3)]) {
      expect(label).not.toMatch(/[.!]$/);
    }
  });
});
