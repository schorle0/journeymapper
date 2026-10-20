import { describe, expect, it } from 'vitest';

import { BOARD_PATH, boardHref, boardJourneyId, GRID_PATH, MY_STEP_PATH, pageOf } from './route';

// The app's pages by their path (BRANCH-CONTRACT 6.7, DECISION-CONTRACT 6.9): the grid, My step
// and the board, and the board's `journey` key.

const JOURNEY = '01M3TC5H00GGTRT5TN1R9TZ3V5';

describe('pageOf', () => {
  it('knows the three pages, with or without a trailing slash', () => {
    expect(GRID_PATH).toBe('/');
    expect(MY_STEP_PATH).toBe('/my-step');
    expect(BOARD_PATH).toBe('/board');
    expect(pageOf('/')).toBe('grid');
    expect(pageOf('/my-step')).toBe('my-step');
    expect(pageOf('/my-step/')).toBe('my-step');
    expect(pageOf('/board')).toBe('board');
    expect(pageOf('/board/')).toBe('board');
  });

  it('shows the grid for any other path', () => {
    for (const path of ['/elsewhere', '/boards', '/board/print', '/my-step/board', '']) {
      expect(pageOf(path)).toBe('grid');
    }
  });
});

describe('the board’s address', () => {
  it('names the journey with `journey=<id>`, or nothing without one', () => {
    expect(boardHref(JOURNEY)).toBe(`/board?journey=${JOURNEY}`);
    expect(boardHref(null)).toBe('/board');
    expect(boardHref('not-an-id')).toBe('/board');
  });

  it('reads the journey back: a ULID, the first of a repeated key, or null', () => {
    expect(boardJourneyId(`?journey=${JOURNEY}`)).toBe(JOURNEY);
    expect(boardJourneyId(`journey=${JOURNEY}&journey=01M3TC5H00F0Q4SNSVWKEDY76B`)).toBe(JOURNEY);
    expect(boardJourneyId('')).toBeNull();
    expect(boardJourneyId('?journey=not-an-id')).toBeNull();
    expect(boardJourneyId(boardHref(JOURNEY).slice(BOARD_PATH.length))).toBe(JOURNEY);
  });
});
