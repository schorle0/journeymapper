import type { HealthStatus } from '@journeymapper/model';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { HealthBadge } from '../../details';
import {
  countText,
  HEALTH_WORDS,
  otherStageLinksText,
  REVIEW_TAG_WORDS,
  reviewNameText,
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
