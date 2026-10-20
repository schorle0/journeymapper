import { describe, expect, it } from 'vitest';

import {
  isGhost,
  NO_MARKS,
  NO_REVIEW_MARK,
  reviewMarkAttributes,
  reviewMarkOf,
  sameIds,
} from './marks';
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

// A branch's overlay (BRANCH-CONTRACT 2.5 and 6.4): removed, moved and ghosts, on top of the
// suggestion's marks.

describe('the overlay marks', () => {
  const overlay: CanvasMarks = {
    added: new Set(['a', 'all', 'ghost-too']),
    changed: new Set(['c', 'all', 'rmc', 'mc']),
    hovered: new Set(['m']),
    removed: new Set(['r', 'all', 'rmc']),
    moved: new Set(['m', 'all', 'rmc', 'mc']),
    ghosts: new Map([
      ['g', 'm'],
      ['ghost-too', 'm'],
    ]),
  };

  it('has empty overlay sets in NO_MARKS', () => {
    expect(NO_MARKS.removed?.size).toBe(0);
    expect(NO_MARKS.moved?.size).toBe(0);
    expect(NO_MARKS.ghosts?.size).toBe(0);
  });

  it('reads removed, moved and ghost by id', () => {
    expect(reviewMarkOf(overlay, 'r')).toStrictEqual({ mark: 'removed', hovered: false });
    expect(reviewMarkOf(overlay, 'm')).toStrictEqual({ mark: 'moved', hovered: true });
    expect(reviewMarkOf(overlay, 'g')).toStrictEqual({ mark: 'ghost', hovered: false });
    expect(reviewMarkOf(overlay, 'nothing')).toBe(NO_REVIEW_MARK);
  });

  it('lets added win, then removed, then moved, then changed', () => {
    expect(reviewMarkOf(overlay, 'all').mark).toBe('added');
    expect(reviewMarkOf(overlay, 'rmc').mark).toBe('removed');
    expect(reviewMarkOf(overlay, 'mc').mark).toBe('moved');
    expect(reviewMarkOf(overlay, 'c').mark).toBe('changed');
  });

  it('keeps a ghost a ghost, whatever else holds its id', () => {
    expect(reviewMarkOf(overlay, 'ghost-too').mark).toBe('ghost');
    expect(isGhost(overlay, 'ghost-too')).toBe(true);
    expect(isGhost(overlay, 'g')).toBe(true);
    // The moved element itself is not a ghost: the map is keyed by ghost id.
    expect(isGhost(overlay, 'm')).toBe(false);
    expect(isGhost(NO_MARKS, 'g')).toBe(false);
  });

  it('marks nothing with the overlay sets left out, as a suggestion builds its marks', () => {
    const suggestion: CanvasMarks = {
      added: new Set(['a']),
      changed: new Set(['c']),
      hovered: new Set(),
    };
    expect(reviewMarkOf(suggestion, 'r')).toBe(NO_REVIEW_MARK);
    expect(reviewMarkOf(suggestion, 'a').mark).toBe('added');
    expect(isGhost(suggestion, 'g')).toBe(false);
  });

  it('carries the overlay marks in data-mark', () => {
    expect(reviewMarkAttributes({ mark: 'removed', hovered: false })).toStrictEqual({
      'data-mark': 'removed',
    });
    expect(reviewMarkAttributes({ mark: 'moved', hovered: true })).toStrictEqual({
      'data-mark': 'moved',
      'data-hovered': 'true',
    });
    expect(reviewMarkAttributes({ mark: 'ghost', hovered: false })).toStrictEqual({
      'data-mark': 'ghost',
    });
  });
});
