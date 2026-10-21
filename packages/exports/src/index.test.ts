import { describe, expect, it } from 'vitest';

import * as exports from './index.js';

describe('@journeymapper/exports', () => {
  it('names its package', () => {
    expect(exports.EXPORTS_PACKAGE).toBe('@journeymapper/exports');
  });

  it('exports the contract functions and nothing else', () => {
    expect(Object.keys(exports).sort()).toStrictEqual([
      'EXPORTS_PACKAGE',
      'deliveryManual',
      'exportVersion',
      'journeyMermaid',
      'manualRoles',
      'slug',
      'stageSkill',
    ]);
  });
});
