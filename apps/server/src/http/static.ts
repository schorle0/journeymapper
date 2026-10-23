import { readFile, realpath, stat } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import { CONTENT_SECURITY_POLICY } from './security.js';

// The built web app (contract 3.6): files from `webDir`, `index.html` for app links, and a
// small page that says how to build the app when there is none. Nothing outside `webDir` is
// ever served, whatever the path says.

const HTML_TYPE = 'text/html; charset=utf-8';

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': HTML_TYPE,
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  // The agent guide, /journeymapper.md (CONTEXT-CONTRACT 5).
  '.md': 'text/markdown; charset=utf-8',
};

/** Files with no known type are sent as plain bytes, which `nosniff` keeps from running. */
const DEFAULT_CONTENT_TYPE = 'application/octet-stream';

const INDEX_FILE = 'index.html';
const NO_CACHE = 'no-cache';
const IMMUTABLE = 'public, max-age=31536000, immutable';

/** The page `GET /` returns when there is no built web app to serve. */
export const NOT_BUILT_PAGE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>journeymapper: the web app isn't built</title>
    <style>
      body { margin: 4rem auto; max-width: 36rem; padding: 0 1rem; line-height: 1.5;
        font-family: system-ui, sans-serif; color: #1d1d1b; background: #f4f4f2; }
      code { font-family: ui-monospace, monospace; }
    </style>
  </head>
  <body>
    <h1>The web app isn't built yet</h1>
    <p>The local server is running, but it has no built web app to serve.</p>
    <p>Run <code>pnpm build</code> and reload this page, or run <code>pnpm dev</code> to work on the app.</p>
  </body>
</html>
`;

/** Whether `path` is `root` or inside it. Both must be absolute and resolved. */
function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

async function realpathOrNull(path: string): Promise<string | null> {
  try {
    return await realpath(path);
  } catch {
    return null;
  }
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/** Sends a body with its type and cache policy. HTML gets the Content Security Policy. */
function send(
  res: ServerResponse,
  head: boolean,
  body: Buffer | string,
  contentType: string,
  cacheControl: string | undefined,
): void {
  const headers: Record<string, string | number> = {
    'Content-Type': contentType,
    'Content-Length': Buffer.byteLength(body),
  };
  if (cacheControl !== undefined) {
    headers['Cache-Control'] = cacheControl;
  }
  if (contentType === HTML_TYPE) {
    headers['Content-Security-Policy'] = CONTENT_SECURITY_POLICY;
  }
  res.writeHead(200, headers);
  res.end(head ? undefined : body);
}

function sendNotFound(res: ServerResponse, head: boolean): void {
  const body = 'There is no file at this address.\n';
  res.writeHead(404, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(head ? undefined : body);
}

function sendNotBuilt(res: ServerResponse, head: boolean): void {
  send(res, head, NOT_BUILT_PAGE, HTML_TYPE, NO_CACHE);
}

/**
 * Answers a GET or HEAD outside `/api/`. `rawPath` is the request's path as sent, before any
 * decoding. A file inside `webDir` is sent as it is; a path with no extension that matches no
 * file gets `index.html`, or the "not built" page when `webDir` is null or has no `index.html`.
 * Anything else, including every path that resolves outside `webDir`, is 404.
 */
export async function serveStatic(
  res: ServerResponse,
  method: 'GET' | 'HEAD',
  webDir: string | null,
  rawPath: string,
): Promise<void> {
  const head = method === 'HEAD';
  let path: string;
  try {
    path = decodeURIComponent(rawPath);
  } catch {
    sendNotFound(res, head);
    return;
  }
  if (path.includes('\0')) {
    sendNotFound(res, head);
    return;
  }
  const appLink = extname(path) === '';

  const root = webDir === null ? null : await realpathOrNull(resolve(webDir));
  if (root === null) {
    if (appLink) {
      sendNotBuilt(res, head);
    } else {
      sendNotFound(res, head);
    }
    return;
  }

  // Strip the leading slashes, so the path resolves under the root, then check that it did.
  const candidate = resolve(root, path.replace(/^[/\\]+/, ''));
  if (!isInside(root, candidate)) {
    sendNotFound(res, head);
    return;
  }

  const indexPath = join(root, INDEX_FILE);
  if (await isFile(candidate)) {
    // A link inside the folder could point anywhere, so check where the file really is.
    const real = await realpathOrNull(candidate);
    if (real === null || !isInside(root, real)) {
      sendNotFound(res, head);
      return;
    }
    const type = CONTENT_TYPES[extname(real).toLowerCase()] ?? DEFAULT_CONTENT_TYPE;
    let cacheControl: string | undefined;
    if (real === indexPath) {
      cacheControl = NO_CACHE;
    } else if (path.startsWith('/assets/')) {
      cacheControl = IMMUTABLE;
    }
    send(res, head, await readFile(real), type, cacheControl);
    return;
  }

  if (!appLink) {
    sendNotFound(res, head);
    return;
  }
  if (await isFile(indexPath)) {
    send(res, head, await readFile(indexPath), HTML_TYPE, NO_CACHE);
  } else {
    sendNotBuilt(res, head);
  }
}
