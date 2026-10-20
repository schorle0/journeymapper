import { describe, expect, it } from 'vitest';

import { NO_COUNTS, NO_INVESTIGATIONS } from './flow';

// What the decision flow gives the canvas (DECISION-CONTRACT 6.6): the defaults when it gives none.

describe('NO_INVESTIGATIONS', () => {
  it('holds no element, and is the one shared value', () => {
    expect(NO_INVESTIGATIONS.size).toBe(0);
    expect(NO_INVESTIGATIONS.has('anything')).toBe(false);
    expect(Object.isFrozen(NO_INVESTIGATIONS)).toBe(true);
  });
});

describe('NO_COUNTS', () => {
  it('holds no journey, so every row says "none", and is the one shared value', () => {
    expect(NO_COUNTS.size).toBe(0);
    expect(NO_COUNTS.get('anything')).toBeUndefined();
    expect(Object.isFrozen(NO_COUNTS)).toBe(true);
  });
});
