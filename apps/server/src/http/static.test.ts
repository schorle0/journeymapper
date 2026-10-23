import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BlueprintStore } from '../store/index.js';
import { CONTENT_SECURITY_POLICY } from './security.js';
import { startServer } from './server.js';
import type { RunningServer } from './server.js';
import { rawRequest } from './testing.js';

// The built web app (contract 3.6): files with their types and cache headers, the CSP on HTML,
// index.html for app links, nothing outside the folder, and the "not built" page.

const INDEX = '<!doctype html><title>journeymapper</title><div id="root"></div>\n';
const SECRET = 'the secret next to the web folder';

const EXPECTED_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
  "font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; " +
  "form-action 'self'";

let dir: string;
let webDir: string;
let store: BlueprintStore;
let server: RunningServer;

/** Files in the web folder, by path, and the type each must be sent with. */
const FILES: [string, string][] = [
  ['assets/app-1a2b3c.js', 'text/javascript; charset=utf-8'],
  ['assets/app-1a2b3c.css', 'text/css; charset=utf-8'],
  ['assets/app-1a2b3c.js.map', 'application/json; charset=utf-8'],
  ['assets/plex-sans.woff2', 'font/woff2'],
  ['assets/plex-sans.woff', 'font/woff'],
  ['logo.svg', 'image/svg+xml'],
  ['logo.png', 'image/png'],
  ['favicon.ico', 'image/x-icon'],
  ['manifest.json', 'application/json; charset=utf-8'],
  ['robots.txt', 'text/plain; charset=utf-8'],
  ['journeymapper.md', 'text/markdown; charset=utf-8'],
  ['about.html', 'text/html; charset=utf-8'],
  ['data.bin', 'application/octet-stream'],
];

function get(path: string, method = 'GET') {
  return rawRequest(server.port, { method, path });
}

beforeAll(async () => {
  // dir/package.json and dir/site/secret.txt sit outside dir/site/web, where traversal would land.
  dir = mkdtempSync(join(tmpdir(), 'journeymapper-static-'));
  webDir = join(dir, 'site', 'web');
  mkdirSync(join(webDir, 'assets'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), SECRET);
  writeFileSync(join(dir, 'site', 'secret.txt'), SECRET);
  mkdirSync(join(dir, 'outside'));
  writeFileSync(join(dir, 'outside', 'secret.txt'), SECRET);
  writeFileSync(join(webDir, 'index.html'), INDEX);
  for (const [path] of FILES) {
    writeFileSync(join(webDir, path), `contents of ${path}`);
  }
  // A junction needs no special rights on Windows; elsewhere it is a plain directory link.
  symlinkSync(join(dir, 'outside'), join(webDir, 'linked'), 'junction');
  store = BlueprintStore.open(':memory:');
  server = await startServer({ store, port: 0, webDir });
});

afterAll(async () => {
  await server.close();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('the built web app', () => {
  it('serves index.html at / with the CSP and no-cache', async () => {
    const response = await get('/');
    expect(response.status).toBe(200);
    expect(response.body).toBe(INDEX);
    expect(response.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(response.headers['content-security-policy']).toBe(EXPECTED_CSP);
    expect(CONTENT_SECURITY_POLICY).toBe(EXPECTED_CSP);
    expect(response.headers['cache-control']).toBe('no-cache');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['referrer-policy']).toBe('no-referrer');

    const named = await get('/index.html');
    expect(named.body).toBe(INDEX);
    expect(named.headers['cache-control']).toBe('no-cache');
    expect(named.headers['content-security-policy']).toBe(EXPECTED_CSP);
  });

  it.each(['/journeys', '/journeys/01J0000000000000000000000A', '/a/b/c/', '/?level=2&stage=x'])(
    'serves index.html for the app link %s',
    async (path) => {
      const response = await get(path);
      expect(response.status).toBe(200);
      expect(response.body).toBe(INDEX);
      expect(response.headers['content-security-policy']).toBe(EXPECTED_CSP);
      expect(response.headers['cache-control']).toBe('no-cache');
    },
  );

  it.each(FILES)('serves %s as %s', async (path, type) => {
    const response = await get(`/${path}`);
    expect(response.status).toBe(200);
    expect(response.body).toBe(`contents of ${path}`);
    expect(response.headers['content-type']).toBe(type);
    expect(response.headers['cache-control']).toBe(
      path.startsWith('assets/') ? 'public, max-age=31536000, immutable' : undefined,
    );
    expect(response.headers['content-security-policy']).toBe(
      type.startsWith('text/html') ? EXPECTED_CSP : undefined,
    );
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });

  it('answers HEAD with the headers only', async () => {
    const response = await get('/assets/app-1a2b3c.js', 'HEAD');
    expect(response.status).toBe(200);
    expect(response.body).toBe('');
    expect(response.headers['content-length']).toBe(
      String('contents of assets/app-1a2b3c.js'.length),
    );
    expect(response.headers['content-type']).toBe('text/javascript; charset=utf-8');
  });

  it.each(['/missing.js', '/assets/missing.css', '/assets/app-1a2b3c.js/more.js'])(
    '404 for the missing file %s',
    async (path) => {
      const response = await get(path);
      expect(response.status).toBe(404);
      expect(response.body).not.toContain('<div id="root">');
    },
  );

  it.each([
    '/..%2f..%2fpackage.json',
    '/%2e%2e/%2e%2e/package.json',
    '/%2e%2e%2f%2e%2e%2fpackage.json',
    '/../../package.json',
    '/assets/../../../package.json',
    '/..%5c..%5cpackage.json',
    '/assets/..%5c..%5c..%5cpackage.json',
    '/..%2fsecret.txt',
    '/%2e%2e',
    '/..%2f..%2f',
    '/linked/secret.txt',
    '/%00index.html',
  ])('404 for %s, which leaves the web folder', async (path) => {
    const response = await get(path);
    expect(response.status).toBe(404);
    expect(response.body).not.toContain(SECRET);
    expect(response.body).not.toContain('<div id="root">');
  });

  it('404 for an absolute path to a file outside the web folder', async () => {
    const response = await get(`/${encodeURIComponent(join(dir, 'package.json'))}`);
    expect(response.status).toBe(404);
    expect(response.body).not.toContain(SECRET);
  });

  it('405 for a write to a web app path', async () => {
    const response = await get('/', 'POST');
    expect(response.status).toBe(405);
    expect(response.headers.allow).toBe('GET, HEAD');
  });
});

describe('the "not built" page', () => {
  async function withServer(
    folder: string | null | undefined,
    check: (port: number) => Promise<void>,
  ): Promise<void> {
    const local = BlueprintStore.open(':memory:');
    const running = await startServer({ store: local, port: 0, webDir: folder });
    try {
      await check(running.port);
    } finally {
      await running.close();
      local.close();
    }
  }

  async function expectNotBuilt(port: number, path: string): Promise<void> {
    const response = await rawRequest(port, { path });
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(response.headers['content-security-policy']).toBe(EXPECTED_CSP);
    expect(response.body).toContain("The web app isn't built yet");
    expect(response.body).toContain('pnpm build');
    expect(response.body).toContain('pnpm dev');
  }

  it('is served at / and for app links when webDir is null or missing', async () => {
    for (const folder of [null, undefined]) {
      await withServer(folder, async (port) => {
        await expectNotBuilt(port, '/');
        await expectNotBuilt(port, '/journeys/abc');
        expect((await rawRequest(port, { path: '/assets/app.js' })).status).toBe(404);
        expect((await rawRequest(port, { path: '/api/health' })).status).toBe(200);
      });
    }
  });

  it('is served when webDir has no index.html, or does not exist', async () => {
    const empty = join(dir, 'empty');
    mkdirSync(empty, { recursive: true });
    writeFileSync(join(empty, 'robots.txt'), 'robots');
    await withServer(empty, async (port) => {
      await expectNotBuilt(port, '/');
      expect((await rawRequest(port, { path: '/robots.txt' })).body).toBe('robots');
    });
    await withServer(join(dir, 'never-built'), async (port) => {
      await expectNotBuilt(port, '/');
    });
  });
});
