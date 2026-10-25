import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { exportVersion, slug } from '@journeymapper/exports';
import { readSeedRenders } from '@journeymapper/seed';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { exportsDirOf } from '../exports/writer.js';
import { startServer } from '../http/server.js';
import { BlueprintStore } from '../store/index.js';
import { loadSeed } from './load.js';
import { removeDatabase } from './reset.js';

// What `pnpm seed --reset` deletes (B77, B83): the database and the SQLite files beside it, and
// what the writer made in the exports folder beside the database, and nothing else in the folder;
// and that a reseed then finds no old exports in its way, so the next server start writes fresh
// ones.

const FIRST = '2026-10-17T12:00:00.000Z';
const SECOND = '2026-11-03T08:00:00.000Z';

let data: string;
let database: string;

beforeEach(() => {
  data = mkdtempSync(join(tmpdir(), 'journeymapper-reset-'));
  database = join(data, 'blueprint.sqlite');
});

afterEach(() => {
  rmSync(data, { recursive: true, force: true });
});

/** Puts something in the data folder that a reset must leave alone. */
function keepSomething(): string[] {
  mkdirSync(join(data, 'backups', 'monday'), { recursive: true });
  writeFileSync(join(data, 'backups', 'monday', 'blueprint.sqlite'), 'an old copy', 'utf8');
  writeFileSync(join(data, 'notes.txt'), 'kept', 'utf8');
  writeFileSync(join(data, 'exports.txt'), 'kept too', 'utf8');
  mkdirSync(join(data, 'exports-old'));
  writeFileSync(join(data, 'exports-old', 'README.md'), 'kept as well', 'utf8');
  return ['backups', 'exports-old', 'exports.txt', 'notes.txt'];
}

/** Loads the seed into a database file, serves it, and stops again, as one `pnpm seed` and `pnpm start` do. */
async function seedAndStart(now: string): Promise<void> {
  const store = BlueprintStore.open(database);
  try {
    const loaded = loadSeed(store, { now });
    if (!loaded.ok) {
      throw new Error(loaded.error.message);
    }
    const server = await startServer({ store, port: 0, exportsDir: exportsDirOf(database) });
    await server.close();
  } finally {
    store.close();
  }
}

describe('removeDatabase', () => {
  it('deletes the database, the SQLite files beside it and the writer’s exports, and says so', async () => {
    await seedAndStart(FIRST);
    for (const suffix of ['-wal', '-shm', '-journal']) {
      writeFileSync(database + suffix, 'sqlite', 'utf8');
    }
    const kept = keepSomething();
    expect(existsSync(join(data, 'exports', 'frailty-pathway-end-to-end-demo'))).toBe(true);

    const removed = removeDatabase(database);

    expect(removed.database).toBe(true);
    expect(removed.exports.kept).toBe(false);
    // Two journey folders with their three versions, and the exports folder left empty.
    expect(removed.exports.removed).toHaveLength(6);
    expect(removed.exports.removed.at(-1)).toBe(join(data, 'exports'));
    expect(readdirSync(data).sort()).toStrictEqual(kept);
    expect(readFileSync(join(data, 'backups', 'monday', 'blueprint.sqlite'), 'utf8')).toBe(
      'an old copy',
    );
    expect(readFileSync(join(data, 'exports-old', 'README.md'), 'utf8')).toBe('kept as well');
  });

  it('leaves everything else in the data folder alone when there is nothing to delete', () => {
    const kept = keepSomething();
    expect(removeDatabase(database)).toStrictEqual({
      database: false,
      exports: { removed: [], kept: false },
    });
    expect(readdirSync(data).sort()).toStrictEqual(kept);
  });

  it('deletes exports whose database is already gone, and a database with no exports', () => {
    mkdirSync(join(data, 'exports', 'discharge', 'version-1'), { recursive: true });
    writeFileSync(join(data, 'exports', 'discharge', 'version-1', 'README.md'), 'old', 'utf8');
    const first = removeDatabase(database);
    expect(first.database).toBe(false);
    expect(first.exports.removed).toHaveLength(3);
    expect(first.exports.kept).toBe(false);
    expect(existsSync(join(data, 'exports'))).toBe(false);

    writeFileSync(database, 'a database', 'utf8');
    expect(removeDatabase(database)).toStrictEqual({
      database: true,
      exports: { removed: [], kept: false },
    });
    expect(readdirSync(data)).toStrictEqual([]);
  });

  it('leaves what the writer did not make in the exports folder, and says it kept something', async () => {
    await seedAndStart(FIRST);
    writeFileSync(join(data, 'exports', 'notes.txt'), 'mine', 'utf8');
    mkdirSync(join(data, 'exports', 'photos'));
    writeFileSync(join(data, 'exports', 'photos', 'me.jpg'), 'mine', 'utf8');
    writeFileSync(
      join(data, 'exports', 'frailty-pathway-end-to-end-demo', 'my-notes.md'),
      'mine',
      'utf8',
    );

    const removed = removeDatabase(database);

    expect(removed.exports.kept).toBe(true);
    expect(removed.exports.removed.length).toBeGreaterThan(0);
    expect(readdirSync(join(data, 'exports')).sort()).toStrictEqual([
      'frailty-pathway-end-to-end-demo',
      'notes.txt',
      'photos',
    ]);
    expect(readdirSync(join(data, 'exports', 'frailty-pathway-end-to-end-demo'))).toStrictEqual([
      'my-notes.md',
    ]);
    expect(readFileSync(join(data, 'exports', 'photos', 'me.jpg'), 'utf8')).toBe('mine');
  });

  it('only touches the exports folder beside the database it is given', () => {
    const other = join(data, 'other');
    mkdirSync(join(other, 'exports'), { recursive: true });
    writeFileSync(join(other, 'exports', 'README.md'), 'another database’s', 'utf8');
    mkdirSync(join(data, 'exports', 'discharge', 'version-1'), { recursive: true });
    const removed = removeDatabase(database);
    expect(removed.exports.removed).toHaveLength(3);
    expect(existsSync(join(data, 'exports'))).toBe(false);
    expect(readFileSync(join(other, 'exports', 'README.md'), 'utf8')).toBe('another database’s');
  });
});

// Each test here loads the seed into a file database twice, and most start the server twice, which
// takes 1 to 2 s on a quiet machine and more than the default 5 s when the whole suite runs at once.
describe('a reseed after a reset', { timeout: 30_000 }, () => {
  it('writes fresh exports at the next server start, not the old ones', async () => {
    await seedAndStart(FIRST);
    const folder = join(data, 'exports', 'frailty-pathway-end-to-end-demo', 'version-1');
    const old = readFileSync(join(folder, 'README.md'), 'utf8');
    expect(old).toContain('17 Oct 2026');

    removeDatabase(database);
    expect(existsSync(join(data, 'exports'))).toBe(false);
    await seedAndStart(SECOND);

    const fresh = readFileSync(join(folder, 'README.md'), 'utf8');
    expect(fresh).toContain('3 Nov 2026');
    expect(fresh).not.toContain('17 Oct 2026');
    const store = BlueprintStore.open(database);
    try {
      const state = store.state();
      for (const version of Object.values(state.versions)) {
        const built = exportVersion(state, version.id);
        if (!built.ok) {
          throw new Error(built.error.message);
        }
        const versionFolder = join(
          data,
          'exports',
          slug(version.snapshot.journey.name),
          `version-${version.number}`,
        );
        for (const file of built.files) {
          expect(readFileSync(join(versionFolder, ...file.path.split('/')), 'utf8')).toBe(
            file.text,
          );
        }
      }
    } finally {
      store.close();
    }
  });

  it('stores the shipped drawings again, which the reset took away with the database (B96)', () => {
    const shipped = readSeedRenders();
    expect(shipped.length).toBeGreaterThan(0);
    const load = (now: string): void => {
      const store = BlueprintStore.open(database);
      try {
        const loaded = loadSeed(store, { now });
        if (!loaded.ok) {
          throw new Error(loaded.error.message);
        }
        expect(loaded.value.renders).toBe(shipped.length);
      } finally {
        store.close();
      }
    };
    load(FIRST);
    removeDatabase(database);
    expect(existsSync(database)).toBe(false);

    load(SECOND);

    const store = BlueprintStore.open(database);
    try {
      for (const render of shipped) {
        const stored = store.getRender(render.key);
        expect(stored?.createdAt, render.key).toBe(SECOND);
        expect(Buffer.from(stored?.png ?? []).equals(render.png), render.key).toBe(true);
      }
    } finally {
      store.close();
    }
  });

  it('would find the old exports in its way without the reset', async () => {
    await seedAndStart(FIRST);
    rmSync(database);
    await seedAndStart(SECOND);
    const readme = join(
      data,
      'exports',
      'frailty-pathway-end-to-end-demo',
      'version-1',
      'README.md',
    );
    expect(readFileSync(readme, 'utf8')).toContain('17 Oct 2026');
  });
});
