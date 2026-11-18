// The hosted demo's unit tests, run on their own (the root config covers packages, apps and
// scripts, not demo/): node_modules/.bin/vitest run --config demo/artifact/vitest.config.mjs
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const SOURCE_CONDITION = '@journeymapper/source';

export default defineConfig({
  root: HERE,
  resolve: {
    alias: {
      '@journeymapper/model': join(ROOT, 'packages', 'model', 'src', 'index.ts'),
      '@journeymapper/scenes/recipe': join(ROOT, 'packages', 'scenes', 'src', 'recipe', 'index.ts'),
    },
    conditions: [SOURCE_CONDITION, 'module', 'browser', 'development|production'],
  },
  ssr: {
    resolve: { conditions: [SOURCE_CONDITION, 'module', 'node', 'development|production'] },
  },
  test: {
    name: 'artifact',
    environment: 'node',
    include: ['test/**/*.test.mjs'],
  },
});
