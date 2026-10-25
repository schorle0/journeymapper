import { describe, expect, it } from 'vitest';
import { DEMO_RECIPES, EDITH_RECIPES } from '../fixtures/reference.js';
import {
  appliedExpression,
  expressionFor,
  expressionTarget,
  resolveExpression,
} from './expression.js';
import type { FeelingScore } from './types.js';

describe('expressionFor', () => {
  it('gives the five-point scale', () => {
    expect([-2, -1, 0, 1, 2].map((s) => expressionFor(s as FeelingScore))).toEqual([
      'upset',
      'worried',
      'neutral',
      'content',
      'happy',
    ]);
  });

  it('refuses anything else', () => {
    for (const bad of [3, -3, 0.5, Number.NaN, 1.0000001]) {
      expect(() => expressionFor(bad as FeelingScore)).toThrow(RangeError);
    }
    expect(() => expressionFor(3 as FeelingScore)).toThrow(
      "A feeling's score is -2, -1, 0, 1 or 2, not 3.",
    );
  });
});

describe('resolveExpression', () => {
  it('turns smile into happy and leaves the rest', () => {
    expect(resolveExpression('smile')).toBe('happy');
    expect(resolveExpression('content')).toBe('content');
    expect(resolveExpression('constructor')).toBe('constructor');
  });
});

describe('who takes the step’s expression', () => {
  const people = (...list: Record<string, unknown>[]) => ({
    v: 1,
    setting: { kind: 'stage' },
    people: list,
  });

  it('is the first person when there is no subject', () => {
    expect(expressionTarget(people({ who: 'a', at: 'left' }, { who: 'b', at: 'right' }))).toBe(0);
  });

  it('is the subject when the recipe names one', () => {
    expect(
      expressionTarget({
        ...people({ who: 'a', at: 'left' }, { who: 'b', at: 'right' }),
        subject: 'b',
      }),
    ).toBe(1);
  });

  it('is no one when the subject is not in the picture', () => {
    // Michael fills Edith's moment 3; the moment's feeling is Edith's
    expect(expressionTarget({ ...EDITH_RECIPES['son'], subject: 'edith' })).toBeNull();
  });

  it('is no one when the recipe sets that person’s expression itself', () => {
    expect(expressionTarget(DEMO_RECIPES['plan'])).toBeNull();
    expect(expressionTarget(people({ who: 'a', at: 'left', expression: 'neutral' }))).toBeNull();
    // the subject sets none, though the first person does
    expect(
      expressionTarget({
        ...people({ who: 'a', at: 'left', expression: 'happy' }, { who: 'b', at: 'right' }),
        subject: 'b',
      }),
    ).toBe(1);
  });

  it('is no one in an empty picture or a recipe that is not one', () => {
    expect(expressionTarget(people())).toBeNull();
    expect(expressionTarget(null)).toBeNull();
    expect(expressionTarget({ people: 'a' })).toBeNull();
    expect(expressionTarget({ people: [7] })).toBeNull();
  });

  it('applies the expression only when someone takes it', () => {
    expect(appliedExpression(people({ who: 'a', at: 'left' }), 'upset')).toBe('upset');
    expect(appliedExpression(people({ who: 'a', at: 'left' }), undefined)).toBeUndefined();
    expect(appliedExpression(DEMO_RECIPES['plan'], 'upset')).toBeUndefined();
  });
});
