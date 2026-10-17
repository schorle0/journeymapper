import { describe, expect, it } from 'vitest';

import { MODEL_PACKAGE } from './index.js';

describe('@journeymapper/model', () => {
  it('names its package', () => {
    expect(MODEL_PACKAGE).toBe('@journeymapper/model');
  });
});
