import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { loadSeed } from '../seed/load.js';
import { BlueprintStore, restoreBackup } from '../store/index.js';
import type { Backup } from '../store/index.js';
import { backupFileName } from './backup.js';
import type { ErrorBody } from './respond.js';
import { startServer } from './server.js';
import type { RunningServer } from './server.js';
import { jpegBytes, pngBytes, rawRequest, webpBytes } from './testing.js';

// `GET /api/backup` (PACKAGING-CONTRACT 3.3, B78) on the seeded store, with a clock the test sets:
// exactly the text `exportBackup` gives, the headers and the file name from `exportedAt` in UTC,
// HEAD, the methods it refuses, the same access as the other GETs, no write to the store, and
// that what a person downloads restores to the database it came from. Images posted through the
// picture routes are in the download, in base64, and the drawings put beside them are not
// (VISUAL-CONTRACT 4.3).

const NOW = '2026-10-17T12:00:00.000Z';

let store: BlueprintStore;
let server: RunningServer;
let clock: string;
let folder: string;

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'journeymapper-backup-route-'));
  clock = NOW;
  store = BlueprintStore.open(':memory:');
  const loaded = loadSeed(store, { now: NOW });
  if (!loaded.ok) {
    throw new Error(loaded.error.message);
  }
  server = await startServer({
    store,
    port: 0,
    exportsDir: null,
    pollMs: 60_000,
    now: () => clock,
  });
});

afterEach(async () => {
  await server.close();
  store.close();
  rmSync(folder, { recursive: true, force: true });
});

/** The backup as the route sends it: its text, status and headers. */
async function download(): Promise<{ status: number; headers: Headers; text: string }> {
  const response = await fetch(`${server.url}/api/backup`);
  return { status: response.status, headers: response.headers, text: await response.text() };
}

describe('backupFileName', () => {
  it('is journeymapper-backup- and the date of exportedAt, which is UTC', () => {
    expect(backupFileName('2026-10-21T08:00:00.000Z')).toBe('journeymapper-backup-2026-10-21.json');
    expect(backupFileName('2026-01-05T00:00:00.000Z')).toBe('journeymapper-backup-2026-01-05.json');
    expect(backupFileName('2026-12-31T23:59:59.999Z')).toBe('journeymapper-backup-2026-12-31.json');
  });
});

describe('GET /api/backup', () => {
  it('answers 200 with exactly the text of exportBackup: two-space indentation and a final newline', async () => {
    const { status, text } = await download();

    expect(status).toBe(200);
    expect(text).toBe(`${JSON.stringify(store.exportBackup(NOW), null, 2)}\n`);
    expect(text.startsWith('{\n  "format": "journeymapper-backup",\n  "formatVersion": 2,\n')).toBe(
      true,
    );
    expect(text.endsWith('}\n')).toBe(true);
    expect(text.endsWith('\n\n')).toBe(false);
    expect(JSON.parse(text)).toStrictEqual(store.exportBackup(NOW));
    expect((JSON.parse(text) as Backup).exportedAt).toBe(NOW);
  });

  it('sends the JSON type, the attachment name, the exact length and no caching', async () => {
    const { headers, text } = await download();

    expect(headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(headers.get('content-disposition')).toBe(
      'attachment; filename="journeymapper-backup-2026-10-17.json"',
    );
    // The seed holds text beyond ASCII, so the length in bytes is not the length in characters.
    expect(Buffer.byteLength(text)).toBeGreaterThan(text.length);
    expect(headers.get('content-length')).toBe(String(Buffer.byteLength(text)));
    expect(headers.get('cache-control')).toBe('no-store');
  });

  it('names the file by the UTC date of exportedAt, across a UTC date boundary', async () => {
    // A zone far from UTC, so a name taken from the local date would be a day out.
    const zone = process.env.TZ;
    process.env.TZ = 'Pacific/Auckland';
    try {
      const cases = [
        ['2026-10-21T23:59:59.999Z', '2026-10-21'],
        ['2026-10-22T00:00:00.000Z', '2026-10-22'],
        ['2026-10-22T10:59:59.999Z', '2026-10-22'],
        ['2026-12-31T23:30:00.000Z', '2026-12-31'],
        ['2027-01-01T00:00:00.000Z', '2027-01-01'],
      ] as const;
      for (const [at, date] of cases) {
        clock = at;
        const { headers, text } = await download();
        expect((JSON.parse(text) as Backup).exportedAt, at).toBe(at);
        expect(headers.get('content-disposition'), at).toBe(
          `attachment; filename="journeymapper-backup-${date}.json"`,
        );
      }
    } finally {
      if (zone === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = zone;
      }
    }
  });

  it("stamps each download with the server's clock at the time of the request", async () => {
    clock = '2026-10-20T09:00:00.000Z';
    const first = JSON.parse((await download()).text) as Backup;
    clock = '2026-10-23T09:00:00.000Z';
    const second = JSON.parse((await download()).text) as Backup;

    expect(first.exportedAt).toBe('2026-10-20T09:00:00.000Z');
    expect(second.exportedAt).toBe('2026-10-23T09:00:00.000Z');
    expect({ ...second, exportedAt: first.exportedAt }).toStrictEqual(first);
  });

  it('answers HEAD like GET, with the same headers and no body', async () => {
    const get = await download();
    const head = await fetch(`${server.url}/api/backup`, { method: 'HEAD' });

    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
    for (const name of ['content-type', 'content-disposition', 'content-length', 'cache-control']) {
      expect(head.headers.get(name), name).toBe(get.headers.get(name));
    }
  });

  it('refuses the other methods with 405 and the methods it takes, as the router does elsewhere', async () => {
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const response = await fetch(`${server.url}/api/backup`, {
        method,
        headers: { Origin: server.url, 'Content-Type': 'application/json' },
        body: method === 'DELETE' ? undefined : '{}',
      });
      expect(response.status, method).toBe(405);
      expect(response.headers.get('allow'), method).toBe('GET, HEAD');
      const error = ((await response.json()) as ErrorBody).error;
      expect(error, method).toStrictEqual({
        code: 'METHOD_NOT_ALLOWED',
        message: `/api/backup doesn't take ${method} requests. Use GET or HEAD.`,
      });
    }
    // The same words the router uses for another GET-only route.
    const other = await fetch(`${server.url}/api/state`, {
      method: 'POST',
      headers: { Origin: server.url },
    });
    expect(other.status).toBe(405);
  });

  it('has no route below it, and takes a query string without using it', async () => {
    const below = await fetch(`${server.url}/api/backup/extra`);
    expect(below.status).toBe(404);
    expect(((await below.json()) as ErrorBody).error.code).toBe('NO_ROUTE');

    const query = await fetch(`${server.url}/api/backup?limit=1`);
    expect(query.status).toBe(200);
    expect(await query.text()).toBe((await download()).text);
  });

  it('answers whoever the other GET routes answer: no Origin is needed, a foreign Host is refused', async () => {
    const asks: { name: string; headers: Record<string, string> }[] = [
      { name: 'no Origin', headers: {} },
      { name: 'the app origin', headers: { Origin: server.url } },
      { name: 'a foreign origin', headers: { Origin: 'https://example.com' } },
      { name: 'a foreign host', headers: { Host: 'example.com' } },
      { name: 'a foreign host with a port', headers: { Host: `example.com:${server.port}` } },
    ];
    const statuses: Record<string, number> = {};
    for (const { name, headers } of asks) {
      const backup = await rawRequest(server.port, { path: '/api/backup', headers });
      const state = await rawRequest(server.port, { path: '/api/state', headers });
      expect(backup.status, name).toBe(state.status);
      statuses[name] = backup.status;
    }
    expect(statuses).toStrictEqual({
      'no Origin': 200,
      'the app origin': 200,
      'a foreign origin': 200,
      'a foreign host': 403,
      'a foreign host with a port': 403,
    });
    // A refused host gets the error and none of the backup.
    const refused = await rawRequest(server.port, {
      path: '/api/backup',
      headers: { Host: 'example.com' },
    });
    expect((JSON.parse(refused.body) as ErrorBody).error.code).toBe('FORBIDDEN');
    expect(refused.body).not.toContain('journeymapper-backup');
  });

  it('changes nothing in the store, however often it is asked', async () => {
    const before = { log: store.readLog(), state: store.state(), backup: store.exportBackup(NOW) };
    await download();
    await download();
    await fetch(`${server.url}/api/backup`, { method: 'HEAD' });
    expect({
      log: store.readLog(),
      state: store.state(),
      backup: store.exportBackup(NOW),
    }).toStrictEqual(before);
  });

  it('gives a backup that restores to the same database', async () => {
    const { text } = await download();
    const path = join(folder, 'restored.sqlite');

    const restored = restoreBackup(JSON.parse(text), path);

    expect(restored.ok).toBe(true);
    if (!restored.ok) {
      return;
    }
    expect(restored.value.counts.journeys).toBeGreaterThan(0);
    expect(restored.value.counts.versions).toBeGreaterThan(0);
    const copy = BlueprintStore.open(path);
    try {
      expect(copy.exportBackup(NOW)).toStrictEqual(store.exportBackup(NOW));
      expect(copy.state()).toStrictEqual(store.state());
      expect(copy.readLog()).toStrictEqual(store.readLog());
    } finally {
      copy.close();
    }
  });

  it('carries the images posted to /api/pictures, in base64, and leaves out the drawings put to /api/renders', async () => {
    const images = [
      ['image/png', pngBytes(1500)],
      ['image/jpeg', jpegBytes(900, 3)],
      ['image/webp', webpBytes(1200, 5)],
    ] as const;
    const key = '0123456789abcdef'.repeat(4);
    const ids: string[] = [];
    for (const [mime, bytes] of images) {
      const posted = await fetch(`${server.url}/api/pictures`, {
        method: 'POST',
        headers: { 'Content-Type': mime },
        body: bytes,
      });
      expect(posted.status).toBe(200);
      ids.push(((await posted.json()) as { id: string }).id);
    }
    const drawing = pngBytes(700, 9);
    const put = await fetch(`${server.url}/api/renders/${key}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/png', 'X-Kit-Version': '1' },
      body: drawing,
    });
    expect(put.status).toBe(200);

    const { status, text } = await download();

    expect(status).toBe(200);
    const backup = JSON.parse(text) as Backup;
    expect(backup.tables.pictures.map((row) => row.id)).toStrictEqual([...ids].sort());
    for (const [index, [mime, bytes]] of images.entries()) {
      expect(backup.tables.pictures.find((row) => row.id === ids[index])).toStrictEqual({
        id: ids[index],
        mime,
        bytes: bytes.toString('base64'),
        created_at: NOW,
      });
    }
    expect(Object.keys(backup.tables)).not.toContain('renders');
    expect(text).not.toContain(key);
    expect(text).not.toContain(drawing.toString('base64'));
    expect(text).toBe(`${JSON.stringify(store.exportBackup(NOW), null, 2)}\n`);

    // What a person downloads brings the images back and starts with no drawings.
    const path = join(folder, 'with-pictures.sqlite');
    expect(restoreBackup(backup, path).ok).toBe(true);
    const copy = BlueprintStore.open(path);
    try {
      for (const [index, [mime, bytes]] of images.entries()) {
        const got = copy.getPicture(ids[index] ?? '');
        expect(got?.mime).toBe(mime);
        expect(Buffer.from(got?.bytes ?? []).equals(bytes)).toBe(true);
      }
      expect(copy.getRender(key)).toBeUndefined();
      expect(store.getRender(key)).toBeDefined();
    } finally {
      copy.close();
    }
  });

  it('gives a backup of an empty database that restores to an empty one', async () => {
    const empty = BlueprintStore.open(':memory:');
    const emptyServer = await startServer({
      store: empty,
      port: 0,
      exportsDir: null,
      pollMs: 60_000,
      now: () => NOW,
    });
    try {
      const response = await fetch(`${emptyServer.url}/api/backup`);
      expect(response.status).toBe(200);
      const text = await response.text();
      const path = join(folder, 'empty.sqlite');

      const restored = restoreBackup(JSON.parse(text), path);

      expect(restored).toStrictEqual({
        ok: true,
        value: {
          path,
          counts: {
            journeys: 0,
            versions: 0,
            branches: 0,
            suggestions: 0,
            proposals: 0,
            decisions: 0,
            investigations: 0,
          },
        },
      });
      const copy = BlueprintStore.open(path);
      try {
        expect(copy.exportBackup(NOW)).toStrictEqual(empty.exportBackup(NOW));
      } finally {
        copy.close();
      }
    } finally {
      await emptyServer.close();
      empty.close();
    }
  });
});
