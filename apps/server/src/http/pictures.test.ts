import { createHash } from 'node:crypto';
import { request } from 'node:http';
import type { IncomingMessage } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { loadSeed } from '../seed/load.js';
import { BlueprintStore, MAX_PICTURE_BYTES, MAX_RENDER_BYTES } from '../store/index.js';
import { ClientGoneError, collectBody, mediaTypeOf, readBodyBytes } from './body.js';
import { HttpError } from './respond.js';
import type { ErrorBody } from './respond.js';
import { IMMUTABLE_CACHE } from './pictures.js';
import { startServer } from './server.js';
import type { RunningServer } from './server.js';
import { jpegBytes, pngBytes, rawRequest, webpBytes } from './testing.js';
import type { RawResponse } from './testing.js';

// The picture routes (VISUAL-CONTRACT 4.2, B90) on a store in a file, with a clock the test sets:
// `POST /api/pictures`, `GET /api/pictures/:id`, `PUT /api/renders/:key` and `GET /api/renders/:key`,
// each with every check it makes, against the rows read by hand; the methods each refuses; the
// same Host and Origin checks as every other write; and that nothing reaches the command log.
// The last tests are for how the bodies are read: bounded memory, however large the body is.

const NOW = '2026-10-17T12:00:00.000Z';
const CLOCK = '2026-10-25T09:30:00.000Z';
const DEV_ORIGIN = 'http://localhost:5173';
const KEY = 'abcdef0123456789'.repeat(4);
const OTHER_KEY = '0123456789abcdef'.repeat(4);

let dir: string;
let path: string;
let store: BlueprintStore;
let server: RunningServer;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'journeymapper-pictures-route-'));
  path = join(dir, 'blueprint.sqlite');
  store = BlueprintStore.open(path);
  // The seed's own drawings (B96) are left out: these tests read the `renders` table row by row
  // and start it empty.
  const loaded = loadSeed(store, { now: NOW, renders: [] });
  if (!loaded.ok) {
    throw new Error(loaded.error.message);
  }
  server = await startServer({
    store,
    port: 0,
    exportsDir: null,
    pollMs: 60_000,
    now: () => CLOCK,
    extraOrigins: [DEV_ORIGIN],
  });
});

afterEach(async () => {
  await server.close();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

/** An independent SHA-256, so an id is not checked against the code that makes it. */
function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** The rows of a table, read by hand from the file with a connection of their own. */
function rowsOf(table: 'pictures' | 'renders'): Record<string, unknown>[] {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db
      .prepare(`SELECT * FROM ${table}`)
      .all()
      .map((row) => ({ ...row }));
  } finally {
    db.close();
  }
}

/** Sends a request to the server, with the headers exactly as given. */
function send(
  method: string,
  target: string,
  options: {
    type?: string | null;
    headers?: Record<string, string>;
    body?: Uint8Array | string;
  } = {},
): Promise<RawResponse> {
  const { type = null, headers = {}, body } = options;
  return rawRequest(server.port, {
    method,
    path: target,
    headers: { ...(type === null ? {} : { 'Content-Type': type }), ...headers },
    body,
  });
}

const postPicture = (type: string | null, body: Uint8Array | string) =>
  send('POST', '/api/pictures', { type, body });

const putRender = (
  key: string,
  body: Uint8Array | string,
  options: { type?: string | null; version?: string | null } = {},
) => {
  const { type = 'image/png', version = '1' } = options;
  return send('PUT', `/api/renders/${key}`, {
    type,
    headers: version === null ? {} : { 'X-Kit-Version': version },
    body,
  });
};

function errorOf(response: RawResponse): { code: string; message: string } {
  return (JSON.parse(response.body) as ErrorBody).error;
}

/** The answer is a JSON error: the status, the code, and the headers every error carries. */
function expectError(response: RawResponse, status: number, code: string): string {
  expect(response.status).toBe(status);
  expect(response.headers['content-type']).toBe('application/json; charset=utf-8');
  expect(response.headers['cache-control']).toBe('no-store');
  const error = errorOf(response);
  expect(error.code).toBe(code);
  expect(error.message.length).toBeGreaterThan(10);
  return error.message;
}

/** The log's last seq, which no picture route may move. */
async function seq(): Promise<number> {
  const response = await send('GET', '/api/health');
  return (JSON.parse(response.body) as { seq: number }).seq;
}

// --- POST /api/pictures ------------------------------------------------------------------------

describe('POST /api/pictures', () => {
  it.each([
    ['image/png', pngBytes(1500)],
    ['image/jpeg', jpegBytes(900)],
    ['image/webp', webpBytes(1200)],
  ])('stores a %s and answers its SHA-256 as the id', async (mime, bytes) => {
    const response = await postPicture(mime, bytes);

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(JSON.parse(response.body)).toStrictEqual({ id: sha256(bytes) });
    expect(rowsOf('pictures')).toStrictEqual([
      { id: sha256(bytes), mime, bytes: new Uint8Array(bytes), created_at: CLOCK },
    ]);
  });

  it('answers the same id for the same bytes and stores one row, the first', async () => {
    const bytes = pngBytes(700);
    const first = await postPicture('image/png', bytes);
    // The clock moves on; the second post changes nothing.
    const again = await postPicture('image/png', Buffer.from(bytes));

    expect(first.status).toBe(200);
    expect(again.status).toBe(200);
    expect(JSON.parse(again.body)).toStrictEqual(JSON.parse(first.body));
    expect(rowsOf('pictures')).toHaveLength(1);

    const other = await postPicture('image/png', pngBytes(700, 1));
    expect((JSON.parse(other.body) as { id: string }).id).not.toBe(sha256(bytes));
    expect(rowsOf('pictures')).toHaveLength(2);
  });

  it('reads the type whatever its case, and ignores its parameters', async () => {
    const bytes = pngBytes();
    for (const type of ['IMAGE/PNG', 'Image/Png; charset=binary', ' image/png ;q=1']) {
      const response = await postPicture(type, bytes);
      expect(response.status, type).toBe(200);
    }
    expect(rowsOf('pictures')).toHaveLength(1);
  });

  it('answers 415 UNSUPPORTED_MEDIA_TYPE for a type that is not PNG, JPEG or WebP, and stores nothing', async () => {
    const types = [
      null,
      '',
      'application/json',
      'application/octet-stream',
      'text/plain',
      'image/gif',
      'image/svg+xml',
      'image/pngx',
      'image/',
      'image',
      'multipart/form-data; boundary=x',
    ];
    for (const type of types) {
      const response = await postPicture(type, pngBytes());
      const message = expectError(response, 415, 'UNSUPPORTED_MEDIA_TYPE');
      expect(message, String(type)).toContain('image/png, image/jpeg or image/webp');
    }
    expect(rowsOf('pictures')).toStrictEqual([]);
  });

  it("answers 400 BAD_REQUEST when the bytes aren't the type they are sent as, and stores nothing", async () => {
    const wav = Buffer.concat([
      Buffer.from('RIFF'),
      Buffer.alloc(4),
      Buffer.from('WAVE'),
      Buffer.alloc(30),
    ]);
    const cases: [string, string, Uint8Array, RegExp][] = [
      [
        'a JPEG sent as PNG',
        'image/png',
        jpegBytes(),
        /says the image is image\/png, but its bytes are image\/jpeg/,
      ],
      ['a PNG sent as JPEG', 'image/jpeg', pngBytes(), /image\/jpeg, but its bytes are image\/png/],
      ['a WebP sent as PNG', 'image/png', webpBytes(), /image\/png, but its bytes are image\/webp/],
      ['a PNG sent as WebP', 'image/webp', pngBytes(), /image\/webp, but its bytes are image\/png/],
      [
        'text sent as PNG',
        'image/png',
        Buffer.from('hello, not a picture'),
        /not a PNG, JPEG or WebP image/,
      ],
      ['a WAVE file sent as WebP', 'image/webp', wav, /not a PNG, JPEG or WebP image/],
      [
        'an SVG sent as PNG',
        'image/png',
        Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
        /not a PNG, JPEG or WebP image/,
      ],
      [
        'a PNG cut inside its signature',
        'image/png',
        pngBytes().subarray(0, 7),
        /not a PNG, JPEG or WebP image/,
      ],
    ];
    for (const [what, type, bytes, message] of cases) {
      const response = await postPicture(type, bytes);
      expect(expectError(response, 400, 'BAD_REQUEST'), what).toMatch(message);
    }
    expect(rowsOf('pictures')).toStrictEqual([]);
  });

  it('answers 400 BAD_REQUEST for an empty body', async () => {
    for (const type of ['image/png', 'image/jpeg', 'image/webp']) {
      const response = await postPicture(type, '');
      expect(expectError(response, 400, 'BAD_REQUEST')).toContain('body is empty');
    }
    expect(rowsOf('pictures')).toStrictEqual([]);
  });

  it('takes an image of exactly 5 MiB, and answers 413 PAYLOAD_TOO_LARGE for one byte more', async () => {
    expect(MAX_PICTURE_BYTES).toBe(5 * 1024 * 1024);
    const limit = pngBytes(MAX_PICTURE_BYTES);
    const accepted = await postPicture('image/png', limit);
    expect(accepted.status).toBe(200);
    expect(JSON.parse(accepted.body)).toStrictEqual({ id: sha256(limit) });
    expect(rowsOf('pictures')).toHaveLength(1);

    const over = await postPicture('image/png', pngBytes(MAX_PICTURE_BYTES + 1));
    const message = expectError(over, 413, 'PAYLOAD_TOO_LARGE');
    expect(message).toContain('larger than 5 MiB');
    expect(message).toContain(String(MAX_PICTURE_BYTES));
    expect(rowsOf('pictures')).toHaveLength(1);

    // The server answered and is still serving.
    expect((await send('GET', '/api/health')).status).toBe(200);
  });

  it('answers 413 for a body of no stated length that runs over 5 MiB, once it has read to the end', async () => {
    const response = await new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = request(
        {
          host: '127.0.0.1',
          port: server.port,
          method: 'POST',
          path: '/api/pictures',
          headers: { 'Content-Type': 'image/png', 'Transfer-Encoding': 'chunked' },
          agent: false,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => {
            chunks.push(chunk);
          });
          res.on('end', () => {
            resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') });
          });
        },
      );
      req.on('error', reject);
      const piece = pngBytes(512 * 1024);
      for (let sent = 0; sent < 11; sent += 1) {
        req.write(piece);
      }
      req.end();
    });

    expect(response.status).toBe(413);
    expect((JSON.parse(response.body) as ErrorBody).error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(rowsOf('pictures')).toStrictEqual([]);
    expect((await send('GET', '/api/health')).status).toBe(200);
  });

  it('checks the type before it reads the body, so a wrong type is answered whatever the size', async () => {
    const response = await postPicture('application/json', pngBytes(3 * 1024 * 1024));
    expectError(response, 415, 'UNSUPPORTED_MEDIA_TYPE');
  });

  it('writes nothing to the command log, and does not move its seq', async () => {
    const before = { seq: await seq(), log: store.readLog().length, state: store.state() };
    await postPicture('image/png', pngBytes());
    expect(await seq()).toBe(before.seq);
    expect(store.readLog()).toHaveLength(before.log);
    expect(store.state()).toStrictEqual(before.state);
  });

  it('answers 405 to the other methods, naming POST', async () => {
    for (const method of ['GET', 'PUT', 'DELETE', 'PATCH']) {
      const response = await send(method, '/api/pictures');
      expectError(response, 405, 'METHOD_NOT_ALLOWED');
      expect(response.headers.allow, method).toBe('POST');
    }
  });
});

// --- GET /api/pictures/:id ---------------------------------------------------------------------

describe('GET /api/pictures/:id', () => {
  it.each([
    ['image/png', pngBytes(1500)],
    ['image/jpeg', jpegBytes(900)],
    ['image/webp', webpBytes(1200)],
  ])(
    'sends the %s with its type, its length and a year-long immutable cache',
    async (mime, bytes) => {
      const id = store.putPicture(mime, bytes, NOW);

      const response = await send('GET', `/api/pictures/${id}`);

      expect(response.status).toBe(200);
      expect(response.headers['content-type']).toBe(mime);
      expect(response.headers['content-length']).toBe(String(bytes.length));
      expect(response.headers['cache-control']).toBe('public, max-age=31536000, immutable');
      expect(IMMUTABLE_CACHE).toBe('public, max-age=31536000, immutable');
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.bytes.equals(bytes)).toBe(true);
    },
  );

  it('sends back the very bytes that were posted', async () => {
    const bytes = webpBytes(40_000, 7);
    const posted = await postPicture('image/webp', bytes);
    const { id } = JSON.parse(posted.body) as { id: string };

    const response = await send('GET', `/api/pictures/${id}`);

    expect(response.headers['content-type']).toBe('image/webp');
    expect(response.bytes.equals(bytes)).toBe(true);
  });

  it('answers HEAD with the same headers and no body', async () => {
    const bytes = pngBytes(2000);
    const id = store.putPicture('image/png', bytes, NOW);

    const response = await send('HEAD', `/api/pictures/${id}`);

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('image/png');
    expect(response.headers['content-length']).toBe('2000');
    expect(response.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(response.bytes).toHaveLength(0);
  });

  it('answers 404 NOT_FOUND, never cached, for an id with no image', async () => {
    store.putPicture('image/png', pngBytes(), NOW);
    const missing = sha256(Buffer.from('nothing'));

    const response = await send('GET', `/api/pictures/${missing}`);

    const message = expectError(response, 404, 'NOT_FOUND');
    expect(message).toBe(`There is no picture with the id ${missing}. Check the id and try again.`);
    expect(response.headers['cache-control']).not.toContain('immutable');
  });

  it('answers 404 for what is not an id, including the right id in the wrong case', async () => {
    const id = store.putPicture('image/png', pngBytes(), NOW);
    for (const bad of [
      id.toUpperCase(),
      id.slice(1),
      `${id}0`,
      'nope',
      "'%20OR%201=1",
      '..%2F..%2Fetc',
      `${id}%0A`,
    ]) {
      const response = await send('GET', `/api/pictures/${bad}`);
      expectError(response, 404, 'NOT_FOUND');
    }
    // `/api/pictures/` with no id is no route at all.
    expectError(await send('GET', '/api/pictures/'), 404, 'NO_ROUTE');
  });

  it('answers a read from any Origin, as the other GET routes do, with no CORS headers', async () => {
    const id = store.putPicture('image/png', pngBytes(), NOW);

    const response = await send('GET', `/api/pictures/${id}`, {
      headers: { Origin: 'https://evil.example' },
    });

    expect(response.status).toBe(200);
    expect(
      Object.keys(response.headers).filter((name) => name.startsWith('access-control-')),
    ).toStrictEqual([]);
  });

  it('answers 403 FORBIDDEN for a Host that is not loopback at the port', async () => {
    const id = store.putPicture('image/png', pngBytes(), NOW);
    for (const host of [
      'evil.example',
      `evil.example:${server.port}`,
      '127.0.0.1:1',
      'localhost',
    ]) {
      const response = await send('GET', `/api/pictures/${id}`, { headers: { Host: host } });
      expectError(response, 403, 'FORBIDDEN');
    }
  });

  it('answers 405 to writes at an id, naming GET and HEAD', async () => {
    const id = store.putPicture('image/png', pngBytes(), NOW);
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      // A DELETE with a body is a request Node's own parser refuses, so none sends one.
      const body = method === 'POST' || method === 'PUT' ? pngBytes() : undefined;
      const response = await send(method, `/api/pictures/${id}`, { type: 'image/png', body });
      expectError(response, 405, 'METHOD_NOT_ALLOWED');
      expect(response.headers.allow, method).toBe('GET, HEAD');
    }
    expect(rowsOf('pictures')).toHaveLength(1);
  });
});

// --- PUT /api/renders/:key ---------------------------------------------------------------------

describe('PUT /api/renders/:key', () => {
  it('stores the drawing under its key with the kit version and the time, and answers the key', async () => {
    const png = pngBytes(1800);

    const response = await putRender(KEY, png, { version: '0.7.1' });

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(JSON.parse(response.body)).toStrictEqual({ key: KEY });
    expect(rowsOf('renders')).toStrictEqual([
      { key: KEY, png: new Uint8Array(png), kit_version: '0.7.1', created_at: CLOCK },
    ]);
  });

  it('replaces the drawing under a key that is there, keeping one row', async () => {
    await putRender(KEY, pngBytes(300, 0), { version: '1' });
    await putRender(OTHER_KEY, pngBytes(300, 4), { version: '1' });
    const newer = pngBytes(600, 2);

    const response = await putRender(KEY, newer, { version: '2' });

    expect(response.status).toBe(200);
    const rows = rowsOf('renders');
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.key === KEY)).toMatchObject({
      png: new Uint8Array(newer),
      kit_version: '2',
    });
    const got = await send('GET', `/api/renders/${KEY}`);
    expect(got.bytes.equals(newer)).toBe(true);
  });

  it('reads the type whatever its case, and ignores its parameters', async () => {
    for (const type of ['IMAGE/PNG', 'image/png; charset=binary']) {
      expect((await putRender(KEY, pngBytes(), { type })).status, type).toBe(200);
    }
  });

  it('answers 400 BAD_REQUEST for a key that is not exactly 64 lower-case hex characters, storing nothing', async () => {
    const keys = [
      KEY.slice(1),
      `${KEY}0`,
      KEY.toUpperCase(),
      `${KEY.slice(1)}g`,
      `${KEY.slice(1)}-`,
      'abc',
      '0x'.padEnd(66, 'a'),
      `${KEY}%0A`,
      `%20${KEY.slice(3)}`,
    ];
    for (const key of keys) {
      const response = await putRender(key, pngBytes());
      expect(expectError(response, 400, 'BAD_REQUEST'), key).toContain(
        '64 lower-case hex characters',
      );
    }
    expect(rowsOf('renders')).toStrictEqual([]);
  });

  it('answers 415 UNSUPPORTED_MEDIA_TYPE for a type that is not image/png, storing nothing', async () => {
    for (const type of [
      null,
      '',
      'image/jpeg',
      'image/webp',
      'application/json',
      'application/octet-stream',
      'image/pngx',
    ]) {
      const response = await putRender(KEY, pngBytes(), { type });
      expect(expectError(response, 415, 'UNSUPPORTED_MEDIA_TYPE'), String(type)).toContain(
        'image/png',
      );
    }
    expect(rowsOf('renders')).toStrictEqual([]);
  });

  it("answers 400 BAD_REQUEST when the bytes aren't a PNG, storing nothing", async () => {
    for (const bytes of [
      jpegBytes(),
      webpBytes(),
      Buffer.from('plain text'),
      Buffer.alloc(0),
      pngBytes().subarray(0, 7),
    ]) {
      const response = await putRender(KEY, bytes);
      expect(expectError(response, 400, 'BAD_REQUEST')).toContain("bytes aren't");
    }
    expect(rowsOf('renders')).toStrictEqual([]);
  });

  it('answers 400 BAD_REQUEST without an X-Kit-Version header, storing nothing', async () => {
    const response = await putRender(KEY, pngBytes(), { version: null });

    expect(expectError(response, 400, 'BAD_REQUEST')).toContain('X-Kit-Version');
    expect(rowsOf('renders')).toStrictEqual([]);
  });

  it('answers 400 BAD_REQUEST for a kit version that is blank or longer than 20 characters', async () => {
    for (const version of ['', '   ', 'a'.repeat(21), 'a'.repeat(100)]) {
      const response = await putRender(KEY, pngBytes(), { version });
      expect(expectError(response, 400, 'BAD_REQUEST'), JSON.stringify(version)).toContain(
        'X-Kit-Version',
      );
    }
    expect(rowsOf('renders')).toStrictEqual([]);
  });

  it('takes a kit version of 1 to 20 characters', async () => {
    for (const [index, version] of ['1', '0.7.1', 'a'.repeat(20)].entries()) {
      const key = String(index).repeat(64);
      const response = await putRender(key, pngBytes(), { version });
      expect(response.status, version).toBe(200);
      expect(rowsOf('renders').find((row) => row.key === key)?.kit_version).toBe(version);
    }
  });

  it('takes a drawing of exactly 2 MiB, and answers 413 PAYLOAD_TOO_LARGE for one byte more', async () => {
    expect(MAX_RENDER_BYTES).toBe(2 * 1024 * 1024);
    const accepted = await putRender(KEY, pngBytes(MAX_RENDER_BYTES));
    expect(accepted.status).toBe(200);

    const over = await putRender(OTHER_KEY, pngBytes(MAX_RENDER_BYTES + 1));
    const message = expectError(over, 413, 'PAYLOAD_TOO_LARGE');
    expect(message).toContain('larger than 2 MiB');
    expect(message).toContain(String(MAX_RENDER_BYTES));

    expect(rowsOf('renders').map((row) => row.key)).toStrictEqual([KEY]);
    // A drawing that would be over the limit does not replace the one there.
    const replace = await putRender(KEY, pngBytes(MAX_RENDER_BYTES + 1, 9));
    expectError(replace, 413, 'PAYLOAD_TOO_LARGE');
    expect((rowsOf('renders')[0]?.png as Uint8Array).length).toBe(MAX_RENDER_BYTES);
    expect((await send('GET', '/api/health')).status).toBe(200);
  });

  it('checks the key, the type and the kit version before it reads the body, whatever its size', async () => {
    const big = pngBytes(3 * 1024 * 1024);
    expectError(await putRender('nope', big), 400, 'BAD_REQUEST');
    expectError(await putRender(KEY, big, { type: 'image/jpeg' }), 415, 'UNSUPPORTED_MEDIA_TYPE');
    expectError(await putRender(KEY, big, { version: null }), 400, 'BAD_REQUEST');
    expect(rowsOf('renders')).toStrictEqual([]);
  });

  it('writes nothing to the command log, and does not move its seq', async () => {
    const before = { seq: await seq(), log: store.readLog().length, state: store.state() };
    await putRender(KEY, pngBytes());
    expect(await seq()).toBe(before.seq);
    expect(store.readLog()).toHaveLength(before.log);
    expect(store.state()).toStrictEqual(before.state);
  });

  it('answers 405 to POST and DELETE at a key, naming GET, HEAD and PUT, and 404 with no key', async () => {
    for (const method of ['POST', 'DELETE', 'PATCH']) {
      const body = method === 'POST' ? pngBytes() : undefined;
      const response = await send(method, `/api/renders/${KEY}`, { type: 'image/png', body });
      expectError(response, 405, 'METHOD_NOT_ALLOWED');
      expect(response.headers.allow, method).toBe('GET, HEAD, PUT');
    }
    expectError(
      await send('PUT', '/api/renders', { type: 'image/png', body: pngBytes() }),
      404,
      'NO_ROUTE',
    );
    expectError(
      await send('PUT', '/api/renders/', { type: 'image/png', body: pngBytes() }),
      404,
      'NO_ROUTE',
    );
    expect(rowsOf('renders')).toStrictEqual([]);
  });
});

// --- GET /api/renders/:key ---------------------------------------------------------------------

describe('GET /api/renders/:key', () => {
  it('sends the drawing as image/png, with its length and a year-long immutable cache', async () => {
    const png = pngBytes(2500);
    store.putRender(KEY, png, '1', NOW);

    const response = await send('GET', `/api/renders/${KEY}`);

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('image/png');
    expect(response.headers['content-length']).toBe('2500');
    expect(response.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.bytes.equals(png)).toBe(true);
  });

  it('answers HEAD with the headers and no body', async () => {
    store.putRender(KEY, pngBytes(2500), '1', NOW);

    const response = await send('HEAD', `/api/renders/${KEY}`);

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('image/png');
    expect(response.headers['content-length']).toBe('2500');
    expect(response.bytes).toHaveLength(0);
  });

  it('answers 204 with no body and no cache for a well-formed key with no drawing, GET and HEAD alike (B102)', async () => {
    store.putRender(KEY, pngBytes(), '1', NOW);

    for (const method of ['GET', 'HEAD']) {
      const response = await send(method, `/api/renders/${OTHER_KEY}`);

      expect(response.status).toBe(204);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['content-type']).toBeUndefined();
      expect(response.headers['content-length']).toBeUndefined();
      expect(response.bytes).toHaveLength(0);
    }
    expect(rowsOf('renders').map((row) => row.key)).toStrictEqual([KEY]);
  });

  it('answers 404 NOT_FOUND, never cached, for what is not a key', async () => {
    store.putRender(KEY, pngBytes(), '1', NOW);

    for (const bad of [KEY.toUpperCase(), KEY.slice(1), `${KEY}0`, 'nope', '%27%20OR%201=1']) {
      const response = await send('GET', `/api/renders/${bad}`);

      const message = expectError(response, 404, 'NOT_FOUND');
      expect(message).toBe(
        `There is no drawing with the key ${decodeURIComponent(bad)}. Check the key and try again.`,
      );
      expect(response.headers['cache-control']).not.toContain('immutable');
    }
  });

  it('is not served from the images, nor the images from the drawings', async () => {
    const png = pngBytes(321);
    const id = store.putPicture('image/png', png, NOW);
    store.putRender(KEY, png, '1', NOW);

    const asDrawing = await send('GET', `/api/renders/${id}`);
    expect(asDrawing.status).toBe(204);
    expect(asDrawing.bytes).toHaveLength(0);
    expectError(await send('GET', `/api/pictures/${KEY}`), 404, 'NOT_FOUND');
  });
});

// --- The locks ---------------------------------------------------------------------------------

describe('the same Host and Origin checks as every other write', () => {
  const evil = ['https://evil.example', 'http://evil.example:1', 'null'];

  it('answers 403 FORBIDDEN to a write from another Origin, and stores nothing', async () => {
    for (const origin of [...evil, () => `https://127.0.0.1:${server.port}`]) {
      const value = typeof origin === 'function' ? origin() : origin;
      const posted = await send('POST', '/api/pictures', {
        type: 'image/png',
        headers: { Origin: value },
        body: pngBytes(),
      });
      expectError(posted, 403, 'FORBIDDEN');
      const put = await send('PUT', `/api/renders/${KEY}`, {
        type: 'image/png',
        headers: { Origin: value, 'X-Kit-Version': '1' },
        body: pngBytes(),
      });
      expectError(put, 403, 'FORBIDDEN');
    }
    expect(rowsOf('pictures')).toStrictEqual([]);
    expect(rowsOf('renders')).toStrictEqual([]);
  });

  it('answers 403 FORBIDDEN to a write for a Host that is not loopback at the port', async () => {
    for (const host of [
      'evil.example',
      `evil.example:${server.port}`,
      '127.0.0.1:1',
      'localhost',
    ]) {
      const posted = await send('POST', '/api/pictures', {
        type: 'image/png',
        headers: { Host: host },
        body: pngBytes(),
      });
      expectError(posted, 403, 'FORBIDDEN');
      const put = await send('PUT', `/api/renders/${KEY}`, {
        type: 'image/png',
        headers: { Host: host, 'X-Kit-Version': '1' },
        body: pngBytes(),
      });
      expectError(put, 403, 'FORBIDDEN');
    }
    expect(rowsOf('pictures')).toStrictEqual([]);
    expect(rowsOf('renders')).toStrictEqual([]);
  });

  it("takes a write from the app's own origin, localhost, the dev server, or with no Origin at all", async () => {
    const origins = [
      undefined,
      `http://127.0.0.1:${server.port}`,
      `http://localhost:${server.port}`,
      DEV_ORIGIN,
    ];
    for (const [index, origin] of origins.entries()) {
      const headers: Record<string, string> = origin === undefined ? {} : { Origin: origin };
      const posted = await send('POST', '/api/pictures', {
        type: 'image/png',
        headers,
        body: pngBytes(100, index),
      });
      expect(posted.status, origin ?? 'no Origin').toBe(200);
      const put = await send('PUT', `/api/renders/${String(index).repeat(64)}`, {
        type: 'image/png',
        headers: { ...headers, 'X-Kit-Version': '1' },
        body: pngBytes(100, index),
      });
      expect(put.status, origin ?? 'no Origin').toBe(200);
    }
    expect(rowsOf('pictures')).toHaveLength(4);
    expect(rowsOf('renders')).toHaveLength(4);
  });

  it('refuses a preflight, and never sends CORS headers', async () => {
    for (const target of ['/api/pictures', `/api/renders/${KEY}`]) {
      const response = await send('OPTIONS', target, {
        headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'PUT' },
      });
      expect(response.status, target).toBe(403);
      expect(
        Object.keys(response.headers).filter((name) => name.startsWith('access-control-')),
      ).toStrictEqual([]);
    }
  });
});

// --- Reading the body --------------------------------------------------------------------------

/** A request that is a stream of these chunks, as `node:http` hands one over. */
function requestOf(chunks: Buffer[]): IncomingMessage {
  return Readable.from(chunks) as unknown as IncomingMessage;
}

describe('mediaTypeOf', () => {
  it('is the Content-Type without parameters, in lower case, or empty', () => {
    const typed = (value: string | undefined): IncomingMessage =>
      ({ headers: value === undefined ? {} : { 'content-type': value } }) as IncomingMessage;
    expect(mediaTypeOf(typed('image/png'))).toBe('image/png');
    expect(mediaTypeOf(typed('Image/PNG; charset=binary'))).toBe('image/png');
    expect(mediaTypeOf(typed('  image/webp  ;x=y'))).toBe('image/webp');
    expect(mediaTypeOf(typed(''))).toBe('');
    expect(mediaTypeOf(typed(undefined))).toBe('');
  });
});

describe('collectBody', () => {
  it('keeps every chunk of a body within the limit, at the limit included', async () => {
    const chunks = [Buffer.alloc(4, 1), Buffer.alloc(4, 2), Buffer.alloc(4, 3)];

    const under = await collectBody(requestOf(chunks), 13);
    expect(under.size).toBe(12);
    expect(under.chunks).toHaveLength(3);

    const exact = await collectBody(requestOf(chunks), 12);
    expect(exact.size).toBe(12);
    expect(Buffer.concat(exact.chunks)).toStrictEqual(Buffer.concat(chunks));
  });

  it('holds nothing of a body over the limit, however it was split, but still reads it to the end', async () => {
    const chunks = [Buffer.alloc(4, 1), Buffer.alloc(4, 2), Buffer.alloc(4, 3)];

    const over = await collectBody(requestOf(chunks), 11);
    expect(over.size).toBe(12);
    expect(over.chunks).toStrictEqual([]);

    // Over by the first chunk alone, and by the last: neither keeps what came before or after.
    expect((await collectBody(requestOf(chunks), 3)).chunks).toStrictEqual([]);
    expect((await collectBody(requestOf([...chunks, Buffer.alloc(1)]), 12)).chunks).toStrictEqual(
      [],
    );

    // A body of many chunks goes on being dropped as it arrives, not gathered and dropped at the end.
    const many = Array.from({ length: 200 }, () => Buffer.alloc(1000, 7));
    const taken = await collectBody(requestOf(many), 50_000);
    expect(taken.size).toBe(200_000);
    expect(taken.chunks).toStrictEqual([]);
  });

  it('rejects with ClientGoneError when the client goes away before the end', async () => {
    const stream = new Readable({ read() {} });
    stream.push(Buffer.alloc(3));
    const collected = collectBody(stream as unknown as IncomingMessage, 100);
    setImmediate(() => {
      stream.destroy();
    });

    await expect(collected).rejects.toBeInstanceOf(ClientGoneError);
  });
});

describe('readBodyBytes', () => {
  it('gives the whole body as one buffer', async () => {
    const bytes = await readBodyBytes(
      requestOf([Buffer.from('ab'), Buffer.from('cde')]),
      5,
      'Too big.',
    );
    expect(bytes.toString('utf8')).toBe('abcde');
    expect(await readBodyBytes(requestOf([]), 5, 'Too big.')).toHaveLength(0);
  });

  it('throws 413 PAYLOAD_TOO_LARGE with the message it is given for a body over the limit', async () => {
    const result = await readBodyBytes(
      requestOf([Buffer.from('abc'), Buffer.from('def')]),
      5,
      'Too big.',
    ).catch((error: unknown) => error);
    expect(result).toBeInstanceOf(HttpError);
    expect(result).toMatchObject({ status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'Too big.' });
  });
});
