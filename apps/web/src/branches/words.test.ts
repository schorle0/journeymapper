import { describe, expect, it } from 'vitest';

import {
  aboutText,
  branchesButtonName,
  branchName,
  changesText,
  gapKindText,
  IN_PROPOSAL_TEXT,
  OPEN_INVESTIGATION_LABEL,
  OPENED_INVESTIGATION_TEXT,
  overlayBannerText,
  rolesText,
  stageText,
  STATUS_TEXT,
  versionHeading,
} from './words.js';

// The words of branches on the grid (BRANCH-CONTRACT 6.3 and 6.6, APP-CONTRACT 6.2).

describe('branch words', () => {
  it('names the Branches button by how many are shared', () => {
    expect(branchesButtonName(0)).toBe('Branches');
    expect(branchesButtonName(1)).toBe('Branches, 1 shared');
    expect(branchesButtonName(3)).toBe('Branches, 3 shared');
  });

  it('says every status in words', () => {
    expect(STATUS_TEXT).toStrictEqual({
      pending: 'Waiting for Claude',
      draft: 'Draft',
      private: 'Private',
      shared: 'Shared',
      proposed: 'Proposed',
      merged: 'Merged',
      declined: 'Declined',
    });
  });

  it('counts changes', () => {
    expect(changesText(0)).toBe('No changes yet');
    expect(changesText(1)).toBe('1 change');
    expect(changesText(6)).toBe('6 changes');
  });

  it('says what each kind of gap is, and in how many branches', () => {
    expect(gapKindText('missing', 2)).toBe('Missing in 2 branches');
    expect(gapKindText('moved', 2)).toBe('Moved in 2 branches');
    expect(gapKindText('differs', 1)).toBe('Done differently in 1 branch');
    expect(gapKindText('extra', 3)).toBe('Extra step in 3 branches');
  });

  it('names roles, branches, banners and headings', () => {
    expect(rolesText(['GP', 'Community nurse'])).toBe('GP, Community nurse');
    expect(rolesText([])).toBe('');
    expect(branchName('GP')).toBe("GP's branch");
    expect(overlayBannerText('Home care worker', 1)).toBe(
      "Showing Home care worker's branch over version 1.",
    );
    expect(versionHeading(1)).toBe('Version 1');
  });
});

// What a gap says about proposals and investigations (DECISION-CONTRACT 6.5).
describe('gap words for proposals and investigations', () => {
  it('says a gap is in a proposal, and what opening an investigation is called', () => {
    expect(IN_PROPOSAL_TEXT).toBe('In a proposal');
    expect(OPEN_INVESTIGATION_LABEL).toBe('Open an investigation');
    expect(OPENED_INVESTIGATION_TEXT).toBe('Opened an investigation.');
  });

  it('names the stage of a gap that sits under a label', () => {
    expect(stageText('Return home')).toBe('Stage: Return home');
  });

  it('says what an investigation is about, from the gap’s title and stage', () => {
    expect(aboutText('Call the pharmacy about medicines', 'Return home')).toBe(
      'About: Call the pharmacy about medicines, Return home',
    );
    expect(aboutText('Call the pharmacy about medicines', '')).toBe(
      'About: Call the pharmacy about medicines',
    );
    expect(aboutText('', 'Return home')).toBe('About: Return home');
    expect(aboutText('', '')).toBeUndefined();
  });
});
