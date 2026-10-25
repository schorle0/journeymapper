import { describe, expect, it } from 'vitest';

import type { EvidenceStrength, Feeling, StepStatus } from '../types.js';
import { feelingText } from './brief.js';
import { BASIS_WORDS, scoreText, STATUS_WORDS } from './words.js';

// The words the stage brief and the delivery manual share (VISUAL-CONTRACT 2.5), written out here
// by hand: if one changes, the briefs and the manuals change with it, so it must be on purpose.

describe('STATUS_WORDS', () => {
  it('has the plain word of each status, “at risk” for atRisk', () => {
    const expected: Record<StepStatus, string> = {
      proposed: 'proposed',
      planned: 'planned',
      built: 'built',
      live: 'live',
      atRisk: 'at risk',
      retired: 'retired',
    };
    expect(STATUS_WORDS).toStrictEqual(expected);
  });
});

describe('BASIS_WORDS', () => {
  it('says “assumed” for an assumption and keeps every other strength as it is stored', () => {
    const expected: Record<EvidenceStrength, string> = {
      assumption: 'assumed',
      anecdote: 'anecdote',
      qualitative: 'qualitative',
      quantitative: 'quantitative',
      tested: 'tested',
    };
    expect(BASIS_WORDS).toStrictEqual(expected);
  });
});

describe('scoreText', () => {
  it.each([
    [-2, '-2'],
    [-1, '-1'],
    [0, '0'],
    [1, '+1'],
    [2, '+2'],
  ] as const)('writes %i as %s', (score, text) => {
    expect(scoreText(score)).toBe(text);
  });
});

describe('feelingText', () => {
  const feeling = (partial: Partial<Feeling> = {}): Feeling => ({
    score: 1,
    word: 'Welcomed',
    basis: 'qualitative',
    ...partial,
  });

  it('writes the word, the score in brackets, a comma and the basis', () => {
    expect(feelingText(feeling())).toBe('Welcomed (+1), qualitative');
    expect(feelingText(feeling({ score: -2, word: 'Anxious', basis: 'assumption' }))).toBe(
      'Anxious (-2), assumed',
    );
  });

  it('leaves the quote out, which only the stage brief adds', () => {
    expect(feelingText(feeling({ quote: 'They knew my name.' }))).toBe(
      'Welcomed (+1), qualitative',
    );
  });

  it('puts the word on one line', () => {
    expect(feelingText(feeling({ word: ' Very\n  calm ' }))).toBe('Very calm (+1), qualitative');
  });
});
