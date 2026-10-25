// `pnpm test:browser` (B105): the tests that draw in a real browser, which `pnpm check` skips
// because each drawing takes seconds in software WebGL. For now that is the picture kit's drawing
// order test (packages/scenes/src/render/draw-order.test.ts, M8-12b), which takes some minutes.
// The gate runs it. Arguments after `pnpm test:browser` go to Vitest.
//
// It sets JOURNEYMAPPER_BROWSER_TESTS=1, which the tests need before they start a browser, and
// runs Vitest's `node` project on them. Plain Node, no dependencies, so it works the same on
// Windows: Vitest is started with `node` itself, never through a `pnpm` or `npx` wrapper. The
// browser is found as the tests say (Playwright's Chromium, JOURNEYMAPPER_E2E_CHROMIUM, or Edge);
// nothing is downloaded, and never run `playwright install`.

import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The tests that draw in a browser. */
const BROWSER_TESTS = ['packages/scenes/src/render/draw-order.test.ts'];

/** Vitest's command-line entry, a plain JavaScript file that `node` can run directly. */
function vitestEntry() {
  const require = createRequire(resolve(ROOT, 'package.json'));
  const packagePath = require.resolve('vitest/package.json');
  const { bin } = JSON.parse(readFileSync(packagePath, 'utf8'));
  return resolve(dirname(packagePath), typeof bin === 'string' ? bin : bin.vitest);
}

// pnpm passes on whatever follows `pnpm test:browser`; a leading `--` is only a separator.
const given = process.argv.slice(2);
const extra = given[0] === '--' ? given.slice(1) : given;

const child = spawn(
  process.execPath,
  [vitestEntry(), 'run', '--project', 'node', ...BROWSER_TESTS, ...extra],
  {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, JOURNEYMAPPER_BROWSER_TESTS: '1' },
  },
);
child.on('error', (error) => {
  process.stderr.write(`The browser tests didn't start: ${error.message}\n`);
  process.exitCode = 1;
});
child.on('exit', (code) => {
  // a signal that ended Vitest counts as a failure
  process.exitCode = code ?? 1;
});
