import { describe, expect, it } from 'vitest';

import { describeWorkspace } from './index.js';

describe('@journeymapper/server', () => {
  it('names the three workspace packages', () => {
    expect(describeWorkspace()).toEqual([
      '@journeymapper/model',
      '@journeymapper/seed',
      '@journeymapper/server',
    ]);
  });
});
