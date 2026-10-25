import type { HealthStatus } from '@journeymapper/model';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { HealthBadge } from '../../details';
import type { CanvasMark, MarksContext } from '../marks';
import {
  andList,
  audienceText,
  childJourneyHeading,
  countText,
  DETAIL_KIND_WORDS,
  DETAIL_NAME_TEXT,
  DETAIL_TAG_WORD,
  detailLineText,
  gapsText,
  HEALTH_WORDS,
  INVESTIGATION_NAME_TEXT,
  INVESTIGATION_TAG_WORD,
  MARK_TAG_WORDS,
  OVERLAY_TAG_WORDS,
  otherStageLinksText,
  REVIEW_TAG_WORDS,
  reviewNameText,
  OPEN_JOURNEY_LABEL,
  pageTextLabel,
  REFERENCES_LABEL,
  touchpointNameText,
  waitingText,
} from './words';

describe('HEALTH_WORDS', () => {
  it.each(['on-target', 'off-target', 'unknown'] as const satisfies HealthStatus[])(
    'is the word HealthBadge writes for %s',
    (status) => {
      const { container } = render(<HealthBadge status={status} />);
      expect(container.querySelector('.jm-health__word')).toHaveTextContent(
        new RegExp(`^${HEALTH_WORDS[status]}$`),
      );
    },
  );
});

describe('countText', () => {
  it('writes a count with its noun, singular for one', () => {
    expect(countText(0, 'stage')).toBe('0 stages');
    expect(countText(1, 'stage')).toBe('1 stage');
    expect(countText(5, 'stage')).toBe('5 stages');
    expect(countText(2, 'story', 'stories')).toBe('2 stories');
  });
});

describe('otherStageLinksText', () => {
  it('says one link in the singular and the rest in the plural', () => {
    expect(otherStageLinksText(1)).toBe('1 link to another stage');
    expect(otherStageLinksText(2)).toBe('2 links to other stages');
    expect(otherStageLinksText(11)).toBe('11 links to other stages');
  });
});

describe('REVIEW_TAG_WORDS and reviewNameText', () => {
  it('are the words of MCP contract 8.4', () => {
    expect(REVIEW_TAG_WORDS).toStrictEqual({ added: 'New', changed: 'Changed' });
    expect(reviewNameText('added')).toBe(', suggested');
    expect(reviewNameText('changed')).toBe(', changed by the suggestion');
    expect(reviewNameText(null)).toBe('');
  });
});

describe('the overlay words (BRANCH-CONTRACT 6.4)', () => {
  it('tag what a branch removes and moves, and the ghost where a moved element was', () => {
    expect(OVERLAY_TAG_WORDS).toStrictEqual({
      removed: 'Removed',
      moved: 'Moved',
      ghost: 'Was here',
    });
    expect(MARK_TAG_WORDS).toStrictEqual({
      added: 'New',
      changed: 'Changed',
      removed: 'Removed',
      moved: 'Moved',
      ghost: 'Was here',
    });
  });

  it('say added and changed in a branch’s own words', () => {
    expect(reviewNameText('added', 'branch')).toBe(', added in this branch');
    expect(reviewNameText('changed', 'branch')).toBe(', changed in this branch');
    expect(reviewNameText(null, 'branch')).toBe('');
  });

  it('keep a suggestion’s words by default and when asked', () => {
    expect(reviewNameText('added', 'suggestion')).toBe(', suggested');
    expect(reviewNameText('changed', 'suggestion')).toBe(', changed by the suggestion');
  });

  it.each(['suggestion', 'branch', 'proposal', 'version'] as const)(
    'say removed, moved and moved from here the same for a %s',
    (context) => {
      expect(reviewNameText('removed', context)).toBe(', removed');
      expect(reviewNameText('moved', context)).toBe(', moved');
      expect(reviewNameText('ghost', context)).toBe(', moved from here');
    },
  );
});

describe('the four contexts’ words (DECISION-CONTRACT 6.6)', () => {
  // Every context says every mark, so a new context can't leave a mark without words.
  const WORDS: Record<MarksContext, Record<CanvasMark | 'none', string>> = {
    suggestion: {
      added: ', suggested',
      changed: ', changed by the suggestion',
      removed: ', removed',
      moved: ', moved',
      ghost: ', moved from here',
      none: '',
    },
    branch: {
      added: ', added in this branch',
      changed: ', changed in this branch',
      removed: ', removed',
      moved: ', moved',
      ghost: ', moved from here',
      none: '',
    },
    proposal: {
      added: ', added by the proposal',
      changed: ', changed by the proposal',
      removed: ', removed',
      moved: ', moved',
      ghost: ', moved from here',
      none: '',
    },
    version: {
      added: ', added in this version',
      changed: ', changed in this version',
      removed: ', removed',
      moved: ', moved',
      ghost: ', moved from here',
      none: '',
    },
  };
  const cases = (Object.keys(WORDS) as MarksContext[]).flatMap((context) =>
    (Object.keys(WORDS[context]) as (CanvasMark | 'none')[]).map(
      (mark) => [context, mark, WORDS[context][mark]] as const,
    ),
  );

  it.each(cases)('says %s’s %s as "%s"', (context, mark, words) => {
    expect(reviewNameText(mark === 'none' ? null : mark, context)).toBe(words);
  });

  it('says a proposal’s and a version’s added and changed in their own words', () => {
    expect(reviewNameText('added', 'proposal')).toBe(', added by the proposal');
    expect(reviewNameText('changed', 'proposal')).toBe(', changed by the proposal');
    expect(reviewNameText('added', 'version')).toBe(', added in this version');
    expect(reviewNameText('changed', 'version')).toBe(', changed in this version');
  });

  it('keeps the suggestion’s words when no context is given', () => {
    expect(reviewNameText('added')).toBe(', suggested');
    expect(reviewNameText('changed')).toBe(', changed by the suggestion');
  });

  it('draws the same tag word in every context, since the words are in the name', () => {
    expect(MARK_TAG_WORDS.added).toBe('New');
    expect(MARK_TAG_WORDS.changed).toBe('Changed');
  });
});

describe('the investigation words (DECISION-CONTRACT 6.6)', () => {
  it('are the marker’s word and the name’s ending', () => {
    expect(INVESTIGATION_TAG_WORD).toBe('Investigating');
    expect(INVESTIGATION_NAME_TEXT).toBe(', under investigation');
  });
});

describe('gapsText and waitingText', () => {
  it('write a number, or "none" for 0', () => {
    expect(gapsText(0)).toBe('Gaps: none');
    expect(gapsText(1)).toBe('Gaps: 1');
    expect(gapsText(3)).toBe('Gaps: 3');
    expect(gapsText(120)).toBe('Gaps: 120');
    expect(waitingText(0)).toBe('Decisions waiting: none');
    expect(waitingText(1)).toBe('Decisions waiting: 1');
    expect(waitingText(7)).toBe('Decisions waiting: 7');
  });

  it('say "none" for a count that is not a positive number', () => {
    expect(gapsText(-1)).toBe('Gaps: none');
    expect(waitingText(Number.NaN)).toBe('Decisions waiting: none');
  });
});

describe('the detail marker’s words (DEPTH-CONTRACT 6.3)', () => {
  it('are "Detail" on the marker and ", has detail" in the name', () => {
    expect(DETAIL_TAG_WORD).toBe('Detail');
    expect(DETAIL_NAME_TEXT).toBe(', has detail');
  });
});

describe('andList', () => {
  it('lists items as a sentence does', () => {
    expect(andList([])).toBe('');
    expect(andList(['Digital lead'])).toBe('Digital lead');
    expect(andList(['Digital lead', 'Integration engineer'])).toBe(
      'Digital lead and Integration engineer',
    );
    expect(andList(['A', 'B', 'C', 'D'])).toBe('A, B, C and D');
  });
});

describe('the words of level 4 (DEPTH-CONTRACT 6.2)', () => {
  it('says where the step is under its title', () => {
    expect(detailLineText('Open the shared care record', 'Access care')).toBe(
      'Detail of "Open the shared care record" in Access care.',
    );
    expect(detailLineText('Ask for help', '  ')).toBe('Detail of "Ask for help".');
  });

  it('says who a page is for, or that it is for everyone', () => {
    expect(audienceText(['Digital lead', 'Integration engineer'])).toBe(
      'For: Digital lead and Integration engineer',
    );
    expect(audienceText([' Duty nurse ', ''])).toBe('For: Duty nurse');
    expect(audienceText([])).toBe('For everyone');
    expect(audienceText(['  '])).toBe('For everyone');
  });

  it('writes each kind of page as the delivery manual does', () => {
    expect(DETAIL_KIND_WORDS).toStrictEqual({
      technical: 'Technical',
      manual: 'Manual',
      note: 'Note',
    });
  });

  it('names the parts of a page and of the child journey', () => {
    expect(REFERENCES_LABEL).toBe('References');
    expect(pageTextLabel('How the shared care record connects')).toBe(
      'Text of How the shared care record connects',
    );
    expect(childJourneyHeading('Medicines at home')).toBe(
      'Blueprinted in detail: Medicines at home',
    );
    expect(OPEN_JOURNEY_LABEL).toBe('Open this journey');
  });
});

describe('the chosen touchpoint’s words (VISUAL-CONTRACT 5.2)', () => {
  it('end the name of a card whose step places it', () => {
    expect(touchpointNameText('Shared care record')).toBe(', uses Shared care record');
  });
});
