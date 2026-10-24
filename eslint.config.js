import eslint from '@eslint/js';
import prettier from 'eslint-config-prettier/flat';
import reactHooks from 'eslint-plugin-react-hooks';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      'coverage/**',
      'data/**',
      // Playwright's output: the HTML report bundles its own trace viewer.
      '**/playwright-report/**',
      '**/test-results/**',
      // Claude Code tooling, not product code. `.claude/worktrees/` holds whole checkouts.
      '.claude/**',
      'scripts/hooks/**',
      // A verbatim copy of the portfolio's design system, kept for reference.
      'docs/design-system/**',
      // The bundled MCP server that `pnpm build` writes for the Claude Code plugin.
      'plugins/journeymapper/server/**',
    ],
  },
  eslint.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          // Root config files belong to no package; type-check them with the base options.
          allowDefaultProject: ['*.config.ts'],
          defaultProject: 'tsconfig.base.json',
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
    },
  },
  {
    // The web app's React code also follows the rules of hooks.
    files: ['apps/web/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat.recommended],
  },
  {
    // Plain JavaScript (this file) is in no TypeScript project, so skip type-aware rules.
    files: ['**/*.js', '**/*.mjs', '**/*.cjs'],
    extends: [tseslint.configs.disableTypeChecked],
  },
  prettier,
);
