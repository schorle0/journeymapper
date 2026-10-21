import { appPath, openApp, pause, tabIntoCanvas, waitForSettled } from './app.js';
import { expect, KNOWN_APP_ISSUES, test } from './fixtures.js';

// The guards every test runs under (e2e/fixtures.ts), tested on purpose: each kind of trouble is
// caused once and must be caught, and `assertClean`, which the page fixture calls after every
// test, must then throw. Each test takes what it caused, so its own teardown passes. Plus the
// promise behind them: nothing the app does leaves the machine.

/** The policy every HTML response carries (contract 3.3). */
const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
  "font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; " +
  "frame-ancestors 'none'; form-action 'self'";

test.describe('The guards', () => {
  test('catch a console error, and it fails the test', async ({ page, guards }) => {
    await openApp(page, '/', 0);
    expect(guards.issues).toEqual([]);
    await page.evaluate(() => {
      console.error('A deliberate error from the guards test');
    });
    await expect.poll(() => guards.issues.map((issue) => issue.kind)).toEqual(['console']);
    expect(() => {
      guards.assertClean();
    }).toThrow(/console: A deliberate error from the guards test/);
    guards.take('console');
  });

  test('catch an error thrown in the page, and it fails the test', async ({ page, guards }) => {
    await openApp(page, '/', 0);
    await page.evaluate(() => {
      setTimeout(() => {
        throw new Error('A deliberate page error');
      }, 0);
    });
    await expect.poll(() => guards.issues.map((issue) => issue.kind)).toEqual(['pageerror']);
    expect(() => {
      guards.assertClean();
    }).toThrow(/pageerror: Error: A deliberate page error/);
    guards.take('pageerror');
  });

  test('catch a Content Security Policy violation', async ({ page, guards }) => {
    await openApp(page, '/', 0);
    // An inline script, which `script-src 'self'` refuses; nothing is fetched.
    await page.evaluate(() => {
      const script = document.createElement('script');
      script.textContent = 'window.name = "ran"';
      document.head.append(script);
    });
    // Both the page's `securitypolicyviolation` event and Edge's console message are caught.
    await expect.poll(() => guards.issues.filter((issue) => issue.kind === 'csp').length).toBe(2);
    expect(guards.issues.map((issue) => issue.text)).toContainEqual(
      expect.stringMatching(/^script-src-elem blocked inline/),
    );
    expect(await page.evaluate(() => window.name)).not.toBe('ran');
    expect(() => {
      guards.assertClean();
    }).toThrow(/csp: /);
    guards.take('csp');
  });

  test('catch and stop a request to another origin', async ({ page, guards }) => {
    await openApp(page, '/', 0);
    // A navigation, which no CSP directive limits. `localhost` is another origin than the test
    // server's `127.0.0.1`, and port 9 (discard) has nothing behind it, so even a guard that let
    // it through would not reach anything off the machine.
    const failed = page.waitForEvent('requestfailed');
    await page.evaluate(() => {
      window.location.href = 'http://localhost:9/elsewhere';
    });
    const request = await failed;
    expect(request.url()).toBe('http://localhost:9/elsewhere');
    expect(request.failure()?.errorText).toMatch(/BLOCKED_BY_CLIENT/);
    expect(guards.take('request').map((issue) => issue.text)).toEqual([
      'GET http://localhost:9/elsewhere',
    ]);
    // Anything the error page logs is about the same blocked request.
    guards.take('console');
    expect(() => {
      guards.assertClean();
    }).not.toThrow();
  });
});

test.describe('Known app bugs', () => {
  // Each fails until its bug is fixed in the app; then remove its entry from KNOWN_APP_ISSUES.
  for (const issue of KNOWN_APP_ISSUES) {
    test(`the app raises no ${issue.kind} issue when it loads`, async ({ page, guards }) => {
      test.info().annotations.push({ type: 'known app bug', description: issue.why });
      await openApp(page, '/', 0);
      await pause(500);
      expect(
        guards.tolerated.filter((seen) => issue.text.test(seen.text)).map((seen) => seen.text),
        issue.why,
      ).toEqual([]);
    });
  }
});

test.describe('Nothing leaves the machine', () => {
  test('the app is served from loopback with the contract CSP', async ({ page, server }) => {
    expect(new URL(server.url).hostname).toBe('127.0.0.1');
    const response = await page.goto('/');
    expect(response?.headers()['content-security-policy']).toBe(CSP);
    expect(response?.headers()['x-content-type-options']).toBe('nosniff');
    expect(response?.headers()['referrer-policy']).toBe('no-referrer');
  });

  test('a session of zooming and exporting asks only its own server', async ({
    page,
    server,
    guards,
  }) => {
    await openApp(page, appPath(server, 1), 1);
    // Into an element with the keyboard and back out. The first arrow selects the first stage
    // header (nothing is selected yet), the second the first card under it.
    await tabIntoCanvas(page);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await waitForSettled(page, 3);
    await page.keyboard.press('Escape');
    await waitForSettled(page, 2);
    // An export reads the bundled fonts.
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export as SVG' }).click();
    await (await download).path();

    const origin = new URL(server.url).origin;
    const httpRequests = guards.requests.filter((request) => /^https?:/.test(request.url));
    expect(httpRequests.length).toBeGreaterThan(5);
    expect(httpRequests.filter((request) => new URL(request.url).origin !== origin)).toEqual([]);
    expect(httpRequests.some((request) => request.url.endsWith('.woff2'))).toBe(true);
  });
});
