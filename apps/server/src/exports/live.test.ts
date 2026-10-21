import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { exportVersion } from '@journeymapper/exports';
import { LOCAL_USER } from '@journeymapper/model';
import type { Id, Version } from '@journeymapper/model';
import { fixedFreshness, fixtureId } from '@journeymapper/model/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { startServer } from '../http/server.js';
import type { RunningServer, ServerOptions } from '../http/server.js';
import { getJson, postJson, WORLD, worldStore } from '../http/testing.js';
import type { VersionExportsResponse } from '../http/versions.js';
import { loadSeed } from '../seed/load.js';
import { BlueprintStore } from '../store/index.js';
import { ExportsWriter } from './writer.js';

// The exports writer inside the server (DEPTH-CONTRACT 4.1, B70, B22): every version written
// when the server starts, a release through the API written before its response, a release by
// another connection to the same file written by the next poll, a failing write that never
// touches a request, two journeys with one slug, and no files without an `exportsDir`.

const NOW = '2026-10-17T12:00:00.000Z';
const CLOCK = '2026-10-20T09:30:00.000Z';
/** Long enough that a poll never delivers what a test expects from the start or the write path. */
const NO_POLL_MS = 60_000;
/** The poll interval for the tests of releases made elsewhere. */
const POLL_MS = 40;
/** How long a test waits for a poll to do its work, with slack for a busy machine. */
const WAIT_MS = 3000;

let root: string;
let servers: RunningServer[];
let stores: BlueprintStore[];
let logged: MockInstance<typeof console.error>;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'journeymapper-exports-live-'));
  servers = [];
  stores = [];
  logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  for (const server of servers) {
    await server.close();
  }
  for (const store of stores) {
    store.close();
  }
  logged.mockRestore();
  rmSync(root, { recursive: true, force: true });
});

function track(store: BlueprintStore): BlueprintStore {
  stores.push(store);
  return store;
}

async function start(store: BlueprintStore, options: Partial<ServerOptions> = {}) {
  const server = await startServer({
    store,
    port: 0,
    now: () => CLOCK,
    pollMs: NO_POLL_MS,
    ...options,
  });
  servers.push(server);
  return server;
}

/** Waits until `ready` is true, looking every few milliseconds. */
async function waitFor(ready: () => boolean, what: string): Promise<void> {
  const until = Date.now() + WAIT_MS;
  while (!ready()) {
    if (Date.now() > until) {
      throw new Error(`Waited ${WAIT_MS} ms for ${what}.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** Every file below `dir`, as paths with `/`, sorted. */
function filesBelow(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      join(entry.parentPath, entry.name)
        .slice(dir.length + 1)
        .split('\\')
        .join('/'),
    )
    .sort();
}

/** The version a journey has, as the store holds it now. */
function versionOf(store: BlueprintStore, journeyId: Id, number = 1): Version {
  const found = Object.values(store.state().versions).find(
    (version) => version.journeyId === journeyId && version.number === number,
  );
  if (found === undefined) {
    throw new Error(`The journey ${journeyId} has no version ${number}.`);
  }
  return found;
}

/** Checks a version's folder holds exactly the files `exportVersion` gives, with their text. */
function expectWritten(store: BlueprintStore, version: Version, folder: string): void {
  const built = exportVersion(store.state(), version.id);
  if (!built.ok) {
    throw new Error(built.error.message);
  }
  expect(filesBelow(folder)).toStrictEqual(built.files.map((file) => file.path).sort());
  for (const file of built.files) {
    expect(readFileSync(join(folder, ...file.path.split('/')), 'utf8'), file.path).toBe(file.text);
  }
}

const releaseAt = (origin: string, journeyId: Id) =>
  postJson(`${origin}/api/journeys/${journeyId}/versions`, {}, { Origin: origin });

describe('at start', () => {
  it('writes every version of the seed before it answers, with no poll needed', async () => {
    const store = track(BlueprintStore.open(':memory:'));
    const loaded = loadSeed(store, { now: NOW });
    if (!loaded.ok) {
      throw new Error(loaded.error.message);
    }
    const dir = join(root, 'exports');
    await start(store, { exportsDir: dir });

    const versions = Object.values(store.state().versions);
    expect(versions).toHaveLength(3);
    for (const version of versions) {
      const folder = join(
        dir,
        version.journeyId === loaded.value.journeyIds.frailty
          ? 'frailty-pathway-end-to-end-demo'
          : 'medication-reconciliation-demo',
        `version-${version.number}`,
      );
      expectWritten(store, version, folder);
    }
  });

  it.each([null, undefined])('writes no files when exportsDir is %s', async (exportsDir) => {
    const db = join(root, 'blueprint.sqlite');
    const store = track(worldStore({ release: false, path: db }));
    const server = await start(store, { exportsDir, pollMs: POLL_MS });
    const released = await releaseAt(server.url, WORLD.discharge);
    expect(released.status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, POLL_MS * 4));

    expect(readdirSync(root).filter((name) => !name.startsWith('blueprint.sqlite'))).toStrictEqual(
      [],
    );
    // The route still answers, with the exports computed on demand.
    const version = versionOf(store, WORLD.discharge);
    const answer = await getJson(`${server.url}/api/versions/${version.id}/exports`);
    expect(answer.status).toBe(200);
  });
});

describe('a release through the API', () => {
  it('has its folder by the time the response arrives', async () => {
    const store = track(worldStore({ release: false }));
    const dir = join(root, 'exports');
    const server = await start(store, { exportsDir: dir });
    expect(existsSync(dir)).toBe(false);

    const response = await releaseAt(server.url, WORLD.discharge);
    expect(response.status, JSON.stringify(response.body)).toBe(200);

    expectWritten(store, versionOf(store, WORLD.discharge), join(dir, 'discharge', 'version-1'));
    expect(logged).not.toHaveBeenCalled();
  });

  it('is not delayed by more than the write itself', async () => {
    const attempts = 7;
    const median = (values: number[]): number =>
      [...values].sort((left, right) => left - right)[Math.floor(values.length / 2)] ?? 0;

    /** How long a release takes to answer, with the exports written or not. */
    async function timedRelease(exportsDir: string | null): Promise<number> {
      const store = track(worldStore({ release: false }));
      const server = await start(store, { exportsDir });
      const began = performance.now();
      const response = await releaseAt(server.url, WORLD.discharge);
      const took = performance.now() - began;
      expect(response.status).toBe(200);
      await server.close();
      return took;
    }
    /** How long the write itself takes: one writer, one released version, an empty folder. */
    function timedWrite(index: number): number {
      const store = track(worldStore({ release: true }));
      const writer = new ExportsWriter(store, join(root, `timed-${index}`));
      const began = performance.now();
      writer.sync();
      return performance.now() - began;
    }

    const without: number[] = [];
    const withExports: number[] = [];
    const writes: number[] = [];
    for (let index = 0; index < attempts; index += 1) {
      without.push(await timedRelease(null));
      withExports.push(await timedRelease(join(root, `exports-${index}`)));
      writes.push(timedWrite(index));
    }

    const delay = median(withExports) - median(without);
    const write = median(writes);
    // The release waits for the write and for nothing else: not for a poll, not for a timer.
    expect(delay, `delay ${delay} ms, write ${write} ms`).toBeLessThanOrEqual(write * 2 + 25);
  });
});

describe('a release by another connection to the same file', () => {
  it('is written by the next poll', async () => {
    const db = join(root, 'blueprint.sqlite');
    const store = track(worldStore({ release: false, path: db }));
    const dir = join(root, 'exports');
    await start(store, { exportsDir: dir, pollMs: POLL_MS });
    expect(existsSync(dir)).toBe(false);

    const other = BlueprintStore.open(db);
    try {
      const version = {
        id: fixtureId(700),
        journeyId: WORLD.discharge,
        number: 1,
        note: 'Released by another process',
        releasedAt: CLOCK,
      };
      const released = other.execute(
        null,
        [{ type: 'releaseVersion', version }],
        LOCAL_USER,
        CLOCK,
      );
      expect(released.ok).toBe(true);
    } finally {
      other.close();
    }

    const folder = join(dir, 'discharge', 'version-1');
    await waitFor(() => existsSync(join(folder, 'README.md')), 'the poll to write the version');
    expectWritten(store, versionOf(store, WORLD.discharge), folder);
    expect(readFileSync(join(folder, 'README.md'), 'utf8')).toContain(
      'Released by another process',
    );
  });

  it('is written once, and a later poll leaves it alone', async () => {
    const db = join(root, 'blueprint.sqlite');
    const store = track(worldStore({ release: true, path: db }));
    const dir = join(root, 'exports');
    await start(store, { exportsDir: dir, pollMs: POLL_MS });
    const readme = join(dir, 'discharge', 'version-1', 'README.md');
    writeFileSync(readme, 'edited by hand', 'utf8');

    await new Promise((resolve) => setTimeout(resolve, POLL_MS * 6));
    expect(readFileSync(readme, 'utf8')).toBe('edited by hand');
  });
});

describe('a write that fails', () => {
  it('never touches a request, is logged once however many polls pass, and is retried', async () => {
    const store = track(worldStore({ release: false }));
    const dir = join(root, 'exports');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'discharge'), 'in the way', 'utf8');
    const server = await start(store, { exportsDir: dir, pollMs: POLL_MS });

    const response = await releaseAt(server.url, WORLD.discharge);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect((await getJson(`${server.url}/api/health`)).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, POLL_MS * 6));
    expect(logged).toHaveBeenCalledTimes(1);
    expect(String(logged.mock.calls[0]?.[0])).toContain('version 1 of "Discharge"');

    rmSync(join(dir, 'discharge'));
    await waitFor(
      () => existsSync(join(dir, 'discharge', 'version-1', 'README.md')),
      'the poll to retry the write',
    );
    expect(logged).toHaveBeenCalledTimes(1);
    expect((await getJson(`${server.url}/api/health`)).status).toBe(200);
  });
});

describe('two journeys with the same slug', () => {
  const TWIN = {
    journey: fixtureId(401),
    stage: fixtureId(402),
    lane: fixtureId(403),
    element: fixtureId(404),
  } as const;

  /** A second journey named like "Discharge", with a step of its own, released as version 1. */
  function releaseTwin(store: BlueprintStore): void {
    const steps: [Id | null, Parameters<BlueprintStore['execute']>[1]][] = [
      [
        null,
        [
          {
            type: 'createJourney',
            journey: { id: TWIN.journey, serviceId: WORLD.service, name: 'discharge' },
          },
        ],
      ],
      [
        TWIN.journey,
        [
          {
            type: 'addStage',
            stage: { id: TWIN.stage, name: 'Leave', intendedOutcome: 'Home', order: 0 },
          },
          {
            type: 'addLane',
            lane: { id: TWIN.lane, kind: 'frontstage', name: 'Ward', order: 0 },
          },
          {
            type: 'addElement',
            element: {
              id: TWIN.element,
              stageId: TWIN.stage,
              laneId: TWIN.lane,
              slot: 0,
              type: 'action',
              title: 'Hand over the bag',
              freshness: fixedFreshness,
            },
          },
        ],
      ],
      [
        null,
        [
          {
            type: 'releaseVersion',
            version: {
              id: fixtureId(405),
              journeyId: TWIN.journey,
              number: 1,
              note: 'Version 1',
              releasedAt: WORLD.at,
            },
          },
        ],
      ],
    ];
    for (const [journeyId, commands] of steps) {
      const written = store.execute(journeyId, commands, LOCAL_USER, WORLD.at);
      if (!written.ok) {
        throw new Error(`The twin journey failed to build: ${written.error.message}`);
      }
    }
  }

  /** The folder under `dir` whose version-1 files are the export of `version`. */
  function folderOf(store: BlueprintStore, dir: string, version: Version): string | undefined {
    const built = exportVersion(store.state(), version.id);
    if (!built.ok) {
      throw new Error(built.error.message);
    }
    const first = built.files.map((file) => file.path).sort();
    return readdirSync(dir).find((name) => {
      const folder = join(dir, name, 'version-1');
      return existsSync(folder) && filesBelow(folder).join('\n') === first.join('\n');
    });
  }

  it('gives the lower journey id the slug and the next <slug>-2, the same after a restart', async () => {
    const store = track(worldStore({ release: true }));
    releaseTwin(store);
    const dir = join(root, 'exports');
    const first = await start(store, { exportsDir: dir });

    const [lower, higher] = [WORLD.discharge, TWIN.journey].sort();
    expect(readdirSync(dir).sort()).toStrictEqual(['discharge', 'discharge-2']);
    expectWritten(store, versionOf(store, lower ?? ''), join(dir, 'discharge', 'version-1'));
    expectWritten(store, versionOf(store, higher ?? ''), join(dir, 'discharge-2', 'version-1'));
    expect(logged).not.toHaveBeenCalled();

    // The route names both by the plain slug: the clash is only about folders.
    for (const journeyId of [WORLD.discharge, TWIN.journey]) {
      const version = versionOf(store, journeyId);
      const answer = await getJson(`${first.url}/api/versions/${version.id}/exports`);
      expect((answer.body as VersionExportsResponse).journeySlug).toBe('discharge');
    }

    // A restart with the same folder writes nothing and moves nothing.
    await first.close();
    const edited = join(dir, 'discharge-2', 'version-1', 'README.md');
    writeFileSync(edited, 'edited by hand', 'utf8');
    const second = await start(store, { exportsDir: dir });
    expect(readdirSync(dir).sort()).toStrictEqual(['discharge', 'discharge-2']);
    expect(readFileSync(edited, 'utf8')).toBe('edited by hand');
    await second.close();

    // And a restart with an empty folder picks the same folder for each journey.
    const fresh = join(root, 'fresh');
    await start(store, { exportsDir: fresh });
    expect(readdirSync(fresh).sort()).toStrictEqual(['discharge', 'discharge-2']);
    expect(folderOf(store, fresh, versionOf(store, lower ?? ''))).toBe('discharge');
    expect(folderOf(store, fresh, versionOf(store, higher ?? ''))).toBe('discharge-2');
  });

  it('gives a journey released later the next folder even with the lower id, and leaves the existing folder alone (B77)', async () => {
    const store = track(worldStore({ release: false }));
    // The twin has the higher id and is released first, at WORLD.at.
    releaseTwin(store);
    expect(TWIN.journey > WORLD.discharge).toBe(true);
    const dir = join(root, 'exports');
    const first = await start(store, { exportsDir: dir });
    const twin = versionOf(store, TWIN.journey);
    const twinFolder = join(dir, 'discharge', 'version-1');
    expectWritten(store, twin, twinFolder);
    writeFileSync(join(twinFolder, 'README.md'), 'edited by hand', 'utf8');

    // "Discharge" has the lower id but is released later, through the API, at CLOCK.
    const released = await releaseAt(first.url, WORLD.discharge);
    expect(released.status, JSON.stringify(released.body)).toBe(200);
    const newcomer = versionOf(store, WORLD.discharge);
    expect(newcomer.releasedAt > twin.releasedAt).toBe(true);
    expect(readdirSync(dir).sort()).toStrictEqual(['discharge', 'discharge-2']);
    expectWritten(store, newcomer, join(dir, 'discharge-2', 'version-1'));
    expect(readFileSync(join(twinFolder, 'README.md'), 'utf8')).toBe('edited by hand');
    expect(logged).not.toHaveBeenCalled();

    // After a restart nothing moves, and an empty folder gets the same folder for each journey.
    await first.close();
    await start(store, { exportsDir: dir });
    expect(readdirSync(dir).sort()).toStrictEqual(['discharge', 'discharge-2']);
    expect(readFileSync(join(twinFolder, 'README.md'), 'utf8')).toBe('edited by hand');
    const fresh = join(root, 'fresh');
    await start(store, { exportsDir: fresh });
    expect(folderOf(store, fresh, twin)).toBe('discharge');
    expect(folderOf(store, fresh, newcomer)).toBe('discharge-2');
  });
});
