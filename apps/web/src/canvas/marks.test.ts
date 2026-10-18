import { describe, expect, it } from 'vitest';

import { NO_MARKS, NO_REVIEW_MARK, reviewMarkAttributes, reviewMarkOf, sameIds } from './marks';
import type { CanvasMarks } from './marks';

// What a suggestion's preview marks on the canvas (MCP contract 8.4).

const marks: CanvasMarks = {
  added: new Set(['a', 'both']),
  changed: new Set(['c', 'both']),
  hovered: new Set(['a', 'c', 'h']),
};

describe('NO_MARKS', () => {
  it('marks nothing', () => {
    expect(NO_MARKS.added.size + NO_MARKS.changed.size + NO_MARKS.hovered.size).toBe(0);
    expect(Object.isFrozen(NO_MARKS)).toBe(true);
  });
});

describe('reviewMarkOf', () => {
  it('reads added, changed and hovered by id', () => {
    expect(reviewMarkOf(marks, 'a')).toStrictEqual({ mark: 'added', hovered: true });
    expect(reviewMarkOf(marks, 'c')).toStrictEqual({ mark: 'changed', hovered: true });
    expect(reviewMarkOf(marks, 'h')).toStrictEqual({ mark: null, hovered: true });
  });

  it('lets added win over changed', () => {
    expect(reviewMarkOf(marks, 'both')).toStrictEqual({ mark: 'added', hovered: false });
  });

  it('gives the shared unmarked value for anything else', () => {
    expect(reviewMarkOf(marks, 'nothing')).toBe(NO_REVIEW_MARK);
    expect(reviewMarkOf(NO_MARKS, 'a')).toBe(NO_REVIEW_MARK);
    expect(NO_REVIEW_MARK).toStrictEqual({ mark: null, hovered: false });
  });
});

describe('reviewMarkAttributes', () => {
  it('carries only the attributes that apply', () => {
    expect(reviewMarkAttributes({ mark: 'added', hovered: true })).toStrictEqual({
      'data-mark': 'added',
      'data-hovered': 'true',
    });
    expect(reviewMarkAttributes({ mark: 'changed', hovered: false })).toStrictEqual({
      'data-mark': 'changed',
    });
    expect(reviewMarkAttributes({ mark: null, hovered: true })).toStrictEqual({
      'data-hovered': 'true',
    });
    expect(reviewMarkAttributes(NO_REVIEW_MARK)).toStrictEqual({});
  });
});

describe('sameIds', () => {
  it('compares the ids, in any order, not the objects', () => {
    expect(sameIds(new Set(['a', 'b']), new Set(['b', 'a']))).toBe(true);
    expect(sameIds(new Set(), new Set())).toBe(true);
    const one = new Set(['a']);
    expect(sameIds(one, one)).toBe(true);
    expect(sameIds(new Set(['a', 'b']), new Set(['a']))).toBe(false);
    expect(sameIds(new Set(['a', 'b']), new Set(['a', 'c']))).toBe(false);
  });
});
