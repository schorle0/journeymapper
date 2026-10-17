import { defineConfig } from 'vitest/config';

// Workspace packages export their TypeScript source under this condition, so tests import
// each other's source with no build step. Plain Node skips it and loads dist instead.
const SOURCE_CONDITION = '@journeymapper/source';

export default defineConfig({
  // Vite's default conditions, plus the source condition. Tests in the node environment
  // resolve through `ssr`; `resolve` covers DOM environments the web app will add later.
  resolve: {
    conditions: [SOURCE_CONDITION, 'module', 'browser', 'development|production'],
  },
  ssr: {
    resolve: {
      conditions: [SOURCE_CONDITION, 'module', 'node', 'development|production'],
    },
  },
  test: {
    environment: 'node',
    include: ['packages/*/src/**/*.test.ts', 'apps/*/src/**/*.test.ts', 'seed/src/**/*.test.ts'],
  },
});
