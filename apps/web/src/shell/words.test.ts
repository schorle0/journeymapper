import { describe, expect, it } from 'vitest';

import {
  acceptedText,
  ALREADY_HANDLED_TEXT,
  BACKUP_LABEL,
  BOARD_LINK,
  CLOSE_PREVIEW_LABEL,
  COMPARE_MISSING_TEXT,
  COMPARE_TOGGLE_LABEL,
  compareBannerText,
  DECIDED_ELSEWHERE_TEXT,
  DECISION_MISSING_TEXT,
  DECISIONS_BUTTON_LABEL,
  decisionsButtonName,
  DETAIL_CRUMB,
  draftMatchesText,
  EXPORT_LABEL,
  EXPORT_MERMAID_LABEL,
  EXPORT_PNG_LABEL,
  EXPORT_SVG_LABEL,
  HANDLED_ELSEWHERE_TEXT,
  levelAnnouncement,
  NO_OFFICIAL_TEXT,
  OFFICIAL_LINE_LABEL,
  officialText,
  pageTitle,
  PREVIEW_BANNER_TEXT,
  PROPOSAL_DECIDED_TEXT,
  PROPOSAL_MISSING_TEXT,
  PROPOSAL_TOGGLE_LABEL,
  proposalBannerText,
  proposalPaneHeading,
  PROPOSE_RELEASE_LABEL,
  REJECTED_TEXT,
  RELEASE_FIRST_LABEL,
  releasedFirstText,
  releaseFirstQuestion,
  SHOW_CHANGES_LABEL,
  SUGGESTIONS_LABEL,
  suggestionsButtonName,
  THE_DRAFT,
  UNREACHABLE_TEXT,
  unreleasedText,
  versionName,
} from './words';

// The shell's words (APP-CONTRACT 6.2 and 9.1, MCP contract 8.5): plain English, sentence case,
// no exclamation marks.

describe('the shell’s words', () => {
  it('announce a level and name the page', () => {
    expect(levelAnnouncement(2, 'Access care')).toBe('Stage: Access care');
    // Level 4's crumb is the level's name, said once (DEPTH-CONTRACT 6.1).
    expect(DETAIL_CRUMB).toBe('Detail');
    expect(levelAnnouncement(4, DETAIL_CRUMB)).toBe('Detail');
    expect(pageTitle(null)).toBe('journeymapper');
    expect(pageTitle('Frailty pathway')).toBe('Frailty pathway · journeymapper');
  });
});

describe('the words for the screens before the app', () => {
  it('tell the person to start the server with pnpm start, the command set as code', () => {
    expect(UNREACHABLE_TEXT).toStrictEqual({
      before: "Can't reach the local server. Start it with ",
      command: 'pnpm start',
      after: '.',
    });
  });
});

describe('the words for the Export menu', () => {
  it('name the button and its four items as the contract does', () => {
    expect([
      EXPORT_LABEL,
      EXPORT_SVG_LABEL,
      EXPORT_PNG_LABEL,
      EXPORT_MERMAID_LABEL,
      BACKUP_LABEL,
    ]).toStrictEqual([
      'Export',
      'Export as SVG',
      'Export as PNG',
      'Export as Mermaid',
      'Back up everything (JSON)',
    ]);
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

describe('the words for decisions', () => {
  it('name the Decisions button with how many proposals wait, and just the label at 0', () => {
    expect(DECISIONS_BUTTON_LABEL).toBe('Decisions');
    expect(decisionsButtonName(0)).toBe('Decisions');
    expect(decisionsButtonName(1)).toBe('Decisions, 1 waiting');
    expect(decisionsButtonName(2)).toBe('Decisions, 2 waiting');
    expect(BOARD_LINK).toBe('Board');
  });

  it('say what a proposal, a decision and a compare show on the grid', () => {
    expect(proposalBannerText(3)).toBe('Showing version 3 as it would be with this proposal.');
    expect(proposalPaneHeading(3)).toBe('Version 3 with this proposal');
    expect(versionName(2)).toBe('Version 2');
    expect(THE_DRAFT).toBe('The draft');
    expect(compareBannerText(2, 3)).toBe('Comparing version 2 with version 3.');
    expect(compareBannerText(2, null)).toBe('Comparing version 2 with the draft.');
    expect(PROPOSAL_TOGGLE_LABEL).toBe('Show the proposal');
    expect(COMPARE_TOGGLE_LABEL).toBe('Show the versions');
  });

  it('say what became of a link or an open proposal', () => {
    expect(PROPOSAL_DECIDED_TEXT).toBe('That proposal has already been decided.');
    expect(PROPOSAL_MISSING_TEXT).toBe("That proposal doesn't exist.");
    expect(DECIDED_ELSEWHERE_TEXT).toBe('This proposal was decided elsewhere.');
    expect(DECISION_MISSING_TEXT).toBe("That decision doesn't exist.");
    expect(COMPARE_MISSING_TEXT).toBe("Those versions can't be compared.");
  });

  it('give the official line in the contract’s words', () => {
    expect(OFFICIAL_LINE_LABEL).toBe('Official version');
    expect(officialText(2, '2026-10-20T12:00:00.000Z')).toBe(
      'Official: version 2, released 20 Oct 2026.',
    );
    expect(unreleasedText(3)).toBe('The draft has 3 changes not released yet.');
    expect(unreleasedText(1)).toBe('The draft has 1 change not released yet.');
    expect(draftMatchesText(2)).toBe('The draft matches version 2.');
    expect(NO_OFFICIAL_TEXT).toBe('No official version yet.');
    expect(SHOW_CHANGES_LABEL).toBe('Show changes');
    expect(PROPOSE_RELEASE_LABEL).toBe('Propose release');
  });

  it('ask before releasing version 1 as My step does', () => {
    expect(RELEASE_FIRST_LABEL).toBe('Release version 1');
    expect(releaseFirstQuestion('Frailty pathway')).toBe(
      'Release version 1 of "Frailty pathway"? People can then branch from it.',
    );
    expect(releasedFirstText('Frailty pathway')).toBe('Released version 1 of "Frailty pathway".');
  });

  it('keep to the house style: no exclamation marks, sentences end with a full stop', () => {
    const sentences = [
      proposalBannerText(3),
      compareBannerText(2, 3),
      compareBannerText(2, null),
      PROPOSAL_DECIDED_TEXT,
      PROPOSAL_MISSING_TEXT,
      DECIDED_ELSEWHERE_TEXT,
      DECISION_MISSING_TEXT,
      COMPARE_MISSING_TEXT,
      officialText(1, '2026-10-20T12:00:00.000Z'),
      unreleasedText(2),
      draftMatchesText(1),
      NO_OFFICIAL_TEXT,
    ];
    for (const sentence of sentences) {
      expect(sentence).not.toContain('!');
      expect(sentence).toMatch(/\.$/);
    }
    for (const label of [
      DECISIONS_BUTTON_LABEL,
      decisionsButtonName(2),
      BOARD_LINK,
      SHOW_CHANGES_LABEL,
      PROPOSE_RELEASE_LABEL,
      PROPOSAL_TOGGLE_LABEL,
      COMPARE_TOGGLE_LABEL,
      proposalPaneHeading(2),
      OFFICIAL_LINE_LABEL,
    ]) {
      expect(label).not.toMatch(/[.!]$/);
    }
  });
});
