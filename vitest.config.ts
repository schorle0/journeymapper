import { configDefaults, defineConfig } from 'vitest/config';

// Workspace packages export their TypeScript source under this condition, so tests import
// each other's source with no build step. Plain Node skips it and loads dist instead.
const SOURCE_CONDITION = '@journeymapper/source';

export default defineConfig({
  test: {
    projects: [
      {
        // Packages, servers and the seed, in Node. Vite's default conditions, plus the source
        // condition; tests in the node environment resolve through `ssr`.
        resolve: {
          conditions: [SOURCE_CONDITION, 'module', 'browser', 'development|production'],
        },
        ssr: {
          resolve: {
            conditions: [SOURCE_CONDITION, 'module', 'node', 'development|production'],
          },
        },
        test: {
          name: 'node',
          environment: 'node',
          include: [
            'packages/*/src/**/*.test.ts',
            'apps/*/src/**/*.test.ts',
            'seed/src/**/*.test.ts',
            // The plain Node scripts' own tests (PACKAGING-CONTRACT 2 and 5.1).
            'scripts/**/*.test.mjs',
          ],
          exclude: [...configDefaults.exclude, 'apps/web/**'],
        },
      },
      {
        // The web app's components and modules, in jsdom, with the app's own Vite config: the
        // React plugin and the source condition ahead of the browser conditions.
        extends: './apps/web/vite.config.ts',
        root: './apps/web',
        test: {
          name: 'web',
          environment: 'jsdom',
          include: ['src/**/*.test.{ts,tsx}'],
          setupFiles: ['./src/test/setup.ts'],
        },
      },
    ],
  },
});
