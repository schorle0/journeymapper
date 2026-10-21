import { exportVersion, slug } from '@journeymapper/exports';
import type { Version } from '@journeymapper/model';
import { fixtureId } from '@journeymapper/model/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { loadSeed } from '../seed/load.js';
import { BlueprintStore } from '../store/index.js';
import type { ErrorBody } from './respond.js';
import { startServer } from './server.js';
import type { RunningServer } from './server.js';
import { getJson, rawRequest } from './testing.js';
import type { VersionExportsResponse } from './versions.js';

// `GET /api/versions/:id/exports` (DEPTH-CONTRACT 4.2) on the seeded store: the version's id,
// journey, number and journey slug, with the files `exportVersion` builds for it, with no
// `exportsDir` (so nothing is written and the answer is computed on demand); the same errors as
// `GET /api/versions/:id`; and the same access.

const NOW = '2026-10-17T12:00:00.000Z';

let store: BlueprintStore;
let server: RunningServer;

beforeEach(async () => {
  store = BlueprintStore.open(':memory:');
  const loaded = loadSeed(store, { now: NOW });
  if (!loaded.ok) {
    throw new Error(loaded.error.message);
  }
  server = await startServer({ store, port: 0, exportsDir: null, pollMs: 60_000 });
});

afterEach(async () => {
  await server.close();
  store.close();
});

function errorOf(body: unknown): ErrorBody['error'] {
  return (body as ErrorBody).error;
}

/** The versions of the seed: the frailty journey's version 1, the medicines journey's 1 and 2. */
function seedVersions(): Version[] {
  return Object.values(store.state().versions);
}

describe('GET /api/versions/:id/exports', () => {
  it('answers 200 with the version, its journey slug and exactly the files exportVersion gives', async () => {
    const versions = seedVersions();
    expect(versions).toHaveLength(3);
    for (const version of versions) {
      const response = await getJson(`${server.url}/api/versions/${version.id}/exports`);
      expect(response.status, version.id).toBe(200);
      const built = exportVersion(store.state(), version.id);
      if (!built.ok) {
        throw new Error(built.error.message);
      }
      expect(built.files.length).toBeGreaterThan(3);
      expect(response.body as VersionExportsResponse).toStrictEqual({
        versionId: version.id,
        journeyId: version.journeyId,
        number: version.number,
        journeySlug: slug(version.snapshot.journey.name),
        files: built.files,
      });
    }
  });

  it('names the journey by the slug of its name in the version, and the files by their paths', async () => {
    const frailty = seedVersions().find((version) => version.number === 1);
    const response = await getJson(`${server.url}/api/versions/${frailty?.id}/exports`);
    const body = response.body as VersionExportsResponse;
    expect(Object.keys(body)).toStrictEqual([
      'versionId',
      'journeyId',
      'number',
      'journeySlug',
      'files',
    ]);
    expect(body.journeySlug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u);
    expect(body.files[0]).toMatchObject({ path: 'README.md', kind: 'index' });
    expect(new Set(body.files.map((file) => file.kind))).toStrictEqual(
      new Set(['index', 'diagram', 'skill', 'manual']),
    );
    for (const file of body.files) {
      expect(Object.keys(file).sort()).toStrictEqual(['kind', 'path', 'text', 'title']);
    }
  });

  it('answers HEAD like GET', async () => {
    const [version] = seedVersions() as [Version];
    const head = await fetch(`${server.url}/api/versions/${version.id}/exports`, {
      method: 'HEAD',
    });
    expect(head.status).toBe(200);
    expect(head.headers.get('content-type')).toContain('application/json');
  });

  it('answers any client: no Origin and no Content-Type is needed', async () => {
    const [version] = seedVersions() as [Version];
    const response = await rawRequest(server.port, { path: `/api/versions/${version.id}/exports` });
    expect(response.status).toBe(200);
  });

  it('404 NOT_FOUND for an id no version has, in the words GET /api/versions/:id uses', async () => {
    for (const id of [fixtureId(999), 'nope', '__proto__', 'constructor', 'toString']) {
      const response = await getJson(`${server.url}/api/versions/${id}/exports`);
      expect(response.status, id).toBe(404);
      expect(errorOf(response.body), id).toStrictEqual({
        code: 'NOT_FOUND',
        message: `There is no version with the id ${id}. Check the id and try again.`,
      });
      const plain = await getJson(`${server.url}/api/versions/${id}`);
      expect(response.body, id).toStrictEqual(plain.body);
    }
  });

  it('404 NOT_FOUND for the id of something that is not a version', async () => {
    const [version] = seedVersions() as [Version];
    for (const id of [version.journeyId, store.listServices()[0]?.id ?? '']) {
      const response = await getJson(`${server.url}/api/versions/${id}/exports`);
      expect(response.status, id).toBe(404);
      expect(errorOf(response.body).code).toBe('NOT_FOUND');
    }
  });

  it('400 BAD_REQUEST for an id with a broken %-escape, as for every API path', async () => {
    const response = await rawRequest(server.port, {
      path: '/api/versions/%E0%A4%A/exports',
    });
    expect(response.status).toBe(400);
    expect(errorOf(JSON.parse(response.body)).code).toBe('BAD_REQUEST');
    const plain = await rawRequest(server.port, { path: '/api/versions/%E0%A4%A' });
    expect(plain.status).toBe(400);
    expect(errorOf(JSON.parse(plain.body)).code).toBe('BAD_REQUEST');
  });

  it('404 NO_ROUTE without an id, and 405 with Allow for a method it does not take', async () => {
    const bare = await getJson(`${server.url}/api/versions//exports`);
    expect(bare.status).toBe(404);
    expect(errorOf(bare.body).code).toBe('NO_ROUTE');

    const [version] = seedVersions() as [Version];
    const post = await fetch(`${server.url}/api/versions/${version.id}/exports`, {
      method: 'POST',
      headers: { Origin: server.url, 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(post.status).toBe(405);
    expect(post.headers.get('allow')).toBe('GET, HEAD');
  });

  it('changes nothing in the store', async () => {
    const before = { log: store.readLog(), state: store.state() };
    for (const version of seedVersions()) {
      await getJson(`${server.url}/api/versions/${version.id}/exports`);
    }
    await getJson(`${server.url}/api/versions/nope/exports`);
    expect({ log: store.readLog(), state: store.state() }).toStrictEqual(before);
  });
});
