import { defineConfig } from '@playwright/test';

// The end-to-end tests (docs/APP-CONTRACT.md 11, B29). They drive the Microsoft Edge that Windows
// already has, so no browser is ever downloaded: never run `playwright install`. Every test starts
// its own server on a free port with an in-memory store and the seed (e2e/fixtures.ts), so there
// is no `webServer` here and the tests run in parallel. `pnpm test:e2e` at the root builds the app
// and the server first; the tests use the built `apps/web/dist` and `apps/server/dist`.

// The server's store uses `node:sqlite`, which warns that it is experimental on Node 22. The
// workers inherit this, as `pnpm dev` and `pnpm start` pass the same flag (B33).
const QUIET_SQLITE = '--disable-warning=ExperimentalWarning';
if (!(process.env.NODE_OPTIONS ?? '').includes(QUIET_SQLITE)) {
  process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ''} ${QUIET_SQLITE}`.trim();
}

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: true,
  forbidOnly: true,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 5_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  outputDir: 'test-results',
  use: {
    // The installed Edge, not a downloaded Chromium.
    channel: 'msedge',
    headless: true,
    viewport: { width: 1600, height: 1000 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'msedge' }],
});
