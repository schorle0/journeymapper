import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { exportVersion, slug } from '@journeymapper/exports';
import type { Version } from '@journeymapper/model';
import { fixtureId } from '@journeymapper/model/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { parseCliArgs } from '../http/cli-args.js';
import { worldStore } from '../http/testing.js';
import { loadSeed } from '../seed/load.js';
import { BlueprintStore } from '../store/index.js';
import { ExportsWriter, exportsDirOf, placeVersions } from './writer.js';
import type { ExportsWriterOptions } from './writer.js';

// The exports writer (DEPTH-CONTRACT 4.1, B70) with a temporary folder: every version written at
// the start with exactly `exportVersion`'s files, once, through a folder that is renamed into
// place, with a failed write logged once and retried; and where the folders go. The server-level
// tests (a release through the API, a release by another connection) are in `live.test.ts`.

const NOW = '2026-10-17T12:00:00.000Z';

let root: string;
let logged: MockInstance<typeof console.error>;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'journeymapper-exports-'));
  logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  logged.mockRestore();
  rmSync(root, { recursive: true, force: true });
});

/** A store loaded with the frailty seed: the frailty journey's version 1, the medicines journey's 1 and 2. */
function seededStore(): BlueprintStore {
  const store = BlueprintStore.open(':memory:');
  const loaded = loadSeed(store, { now: NOW });
  if (!loaded.ok) {
    throw new Error(loaded.error.message);
  }
  return store;
}

/** Every file below `dir`, as paths with `/`, sorted; folders are not listed. */
function filesBelow(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((path) => statSync(join(dir, path)).isFile())
    .map((path) => path.split('\\').join('/'))
    .sort();
}

/** What `exportVersion` gives for a version of the store, or throws. */
function exportsOf(store: BlueprintStore, versionId: string) {
  const built = exportVersion(store.state(), versionId);
  if (!built.ok) {
    throw new Error(built.error.message);
  }
  return built.files;
}

/** A writer whose files go through a counter, so a test can see how many were written. */
function countingWriter(
  store: BlueprintStore,
  dir: string,
  options: ExportsWriterOptions = {},
): { writer: ExportsWriter; writes: () => number } {
  let count = 0;
  const writer = new ExportsWriter(store, dir, {
    writeFile: (path, text) => {
      count += 1;
      if (options.writeFile === undefined) {
        writeFileSync(path, text, 'utf8');
      } else {
        options.writeFile(path, text);
      }
    },
  });
  return { writer, writes: () => count };
}

describe('at the start', () => {
  it('writes every version of the seed with exactly the files exportVersion gives', () => {
    const store = seededStore();
    const dir = join(root, 'exports');
    new ExportsWriter(store, dir).sync();

    const versions = Object.values(store.state().versions);
    expect(versions).toHaveLength(3);
    expect(readdirSync(dir).sort()).toStrictEqual([
      'frailty-pathway-end-to-end-demo',
      'medication-reconciliation-demo',
    ]);
    for (const version of versions) {
      const folder = join(dir, slug(version.snapshot.journey.name), `version-${version.number}`);
      const files = exportsOf(store, version.id);
      expect(files.length).toBeGreaterThan(3);
      expect(filesBelow(folder), version.id).toStrictEqual(files.map((file) => file.path).sort());
      for (const file of files) {
        expect(readFileSync(join(folder, ...file.path.split('/')), 'utf8'), file.path).toBe(
          file.text,
        );
      }
    }
    store.close();
  });

  it('leaves no partial folder behind, and makes the exports folder when it is missing', () => {
    const store = seededStore();
    const dir = join(root, 'not', 'there', 'yet', 'exports');
    new ExportsWriter(store, dir).sync();
    const everything = readdirSync(dir, { recursive: true, encoding: 'utf8' });
    expect(everything.filter((path) => path.includes('partial'))).toStrictEqual([]);
    expect(everything.length).toBeGreaterThan(0);
    store.close();
  });

  it('writes nothing for a store with no released version', () => {
    const store = worldStore({ release: false });
    const dir = join(root, 'exports');
    new ExportsWriter(store, dir).sync();
    expect(existsSync(dir)).toBe(false);
    expect(logged).not.toHaveBeenCalled();
    store.close();
  });
});

describe('each version is written once', () => {
  it('leaves a written folder alone, whatever has happened to its files', () => {
    const store = seededStore();
    const dir = join(root, 'exports');
    const { writer, writes } = countingWriter(store, dir);
    writer.sync();
    const first = writes();
    expect(first).toBeGreaterThan(0);

    const [version] = Object.values(store.state().versions);
    const folder = join(dir, slug(version?.snapshot.journey.name ?? ''), 'version-1');
    const edited = join(folder, 'README.md');
    writeFileSync(edited, 'edited by hand', 'utf8');
    writeFileSync(join(folder, 'extra.txt'), 'mine', 'utf8');
    rmSync(join(folder, 'manuals'), { recursive: true });

    writer.sync();
    writer.sync();
    expect(writes()).toBe(first);
    expect(readFileSync(edited, 'utf8')).toBe('edited by hand');
    expect(readFileSync(join(folder, 'extra.txt'), 'utf8')).toBe('mine');
    expect(existsSync(join(folder, 'manuals'))).toBe(false);
    store.close();
  });

  it('writes nothing for versions whose folder exists when the server starts again', () => {
    const store = seededStore();
    const dir = join(root, 'exports');
    new ExportsWriter(store, dir).sync();
    const before = filesBelow(dir);
    const marker = join(dir, 'frailty-pathway-end-to-end-demo', 'version-1', 'README.md');
    writeFileSync(marker, 'edited by hand', 'utf8');

    const { writer, writes } = countingWriter(store, dir);
    writer.sync();
    expect(writes()).toBe(0);
    expect(filesBelow(dir)).toStrictEqual(before);
    expect(readFileSync(marker, 'utf8')).toBe('edited by hand');
    store.close();
  });

  it('writes only the versions that have no folder', () => {
    const store = seededStore();
    const dir = join(root, 'exports');
    new ExportsWriter(store, dir).sync();
    const gone = join(dir, 'medication-reconciliation-demo', 'version-2');
    rmSync(gone, { recursive: true });

    const { writer, writes } = countingWriter(store, dir);
    writer.sync();
    const medicinesTwo = Object.values(store.state().versions).find(
      (version) => version.number === 2,
    );
    expect(medicinesTwo).toBeDefined();
    expect(writes()).toBe(exportsOf(store, medicinesTwo?.id ?? '').length);
    expect(existsSync(gone)).toBe(true);
    store.close();
  });

  it('does not look at a version again once it has seen its folder, until the next start', () => {
    const store = seededStore();
    const dir = join(root, 'exports');
    const { writer, writes } = countingWriter(store, dir);
    writer.sync();
    const first = writes();
    const gone = join(dir, 'medication-reconciliation-demo', 'version-1');
    rmSync(gone, { recursive: true });

    // A sync with nothing new costs no file system work, so it doesn't notice the missing folder.
    writer.sync();
    expect(existsSync(gone)).toBe(false);
    expect(writes()).toBe(first);

    // A server that starts again looks at every version once more and writes it back.
    new ExportsWriter(store, dir).sync();
    expect(existsSync(gone)).toBe(true);
    store.close();
  });
});

describe('a folder that exists is complete', () => {
  it('a write that fails half way leaves only a partial folder, and the next sync completes it', () => {
    const store = worldStore({ release: true });
    const dir = join(root, 'exports');
    const [version] = Object.values(store.state().versions) as [Version];
    const files = exportsOf(store, version.id);
    const target = join(dir, 'discharge', 'version-1');
    const partial = `${target}.partial-${process.pid}`;

    let allowed = 2;
    const { writer } = countingWriter(store, dir, {
      writeFile: (path, text) => {
        if (allowed <= 0) {
          throw new Error('The disk is full.');
        }
        allowed -= 1;
        writeFileSync(path, text, 'utf8');
      },
    });
    writer.sync();

    expect(existsSync(target)).toBe(false);
    expect(readdirSync(join(dir, 'discharge'))).toStrictEqual([`version-1.partial-${process.pid}`]);
    expect(filesBelow(partial)).toHaveLength(2);
    expect(files.length).toBeGreaterThan(2);

    // The disk has room again: the same writer retries at its next sync and finishes the job.
    allowed = Number.POSITIVE_INFINITY;
    writer.sync();
    expect(readdirSync(join(dir, 'discharge'))).toStrictEqual(['version-1']);
    expect(filesBelow(target)).toStrictEqual(files.map((file) => file.path).sort());
    store.close();
  });

  it('removes a stale partial folder of its own pid before writing, and leaves other pids alone', () => {
    const store = worldStore({ release: true });
    const dir = join(root, 'exports');
    const target = join(dir, 'discharge', 'version-1');
    const own = `${target}.partial-${process.pid}`;
    const other = `${target}.partial-${process.pid + 1}`;
    for (const folder of [own, other]) {
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, 'stray.txt'), 'left by a stopped process', 'utf8');
    }

    new ExportsWriter(store, dir).sync();

    expect(existsSync(own)).toBe(false);
    expect(existsSync(join(target, 'stray.txt'))).toBe(false);
    expect(readFileSync(join(other, 'stray.txt'), 'utf8')).toBe('left by a stopped process');
    expect(existsSync(join(target, 'README.md'))).toBe(true);
    store.close();
  });

  it('takes a folder another process renamed into place first as written, and tidies up', () => {
    const store = worldStore({ release: true });
    const dir = join(root, 'exports');
    const target = join(dir, 'discharge', 'version-1');
    const { writer, writes } = countingWriter(store, dir, {
      writeFile: (path, text) => {
        writeFileSync(path, text, 'utf8');
        // While this process writes, another one finishes the same version.
        if (!existsSync(target)) {
          mkdirSync(target, { recursive: true });
          writeFileSync(join(target, 'README.md'), 'the other process', 'utf8');
        }
      },
    });
    writer.sync();

    expect(readFileSync(join(target, 'README.md'), 'utf8')).toBe('the other process');
    expect(readdirSync(join(dir, 'discharge'))).toStrictEqual(['version-1']);
    expect(logged).not.toHaveBeenCalled();
    const before = writes();
    writer.sync();
    expect(writes()).toBe(before);
    store.close();
  });
});

describe('a write that fails', () => {
  it('is logged to stderr once, retried at every sync, and written when the way is clear', () => {
    const store = worldStore({ release: true });
    const dir = join(root, 'exports');
    // A file where the journey's folder should go.
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'discharge'), 'in the way', 'utf8');
    const { writer, writes } = countingWriter(store, dir);

    writer.sync();
    writer.sync();
    writer.sync();
    expect(logged).toHaveBeenCalledTimes(1);
    const message = String(logged.mock.calls[0]?.[0]);
    expect(message).toContain('version 1 of "Discharge"');
    expect(message).toContain(join(dir, 'discharge', 'version-1'));
    expect(writes()).toBe(0);

    rmSync(join(dir, 'discharge'));
    writer.sync();
    expect(existsSync(join(dir, 'discharge', 'version-1', 'README.md'))).toBe(true);
    expect(logged).toHaveBeenCalledTimes(1);
    store.close();
  });

  it('is logged once for each version that fails, and the others are still written', () => {
    const store = seededStore();
    const dir = join(root, 'exports');
    mkdirSync(dir, { recursive: true });
    // The medicines journey's folder is blocked: its versions 1 and 2 fail, the frailty one doesn't.
    writeFileSync(join(dir, 'medication-reconciliation-demo'), 'in the way', 'utf8');
    const writer = new ExportsWriter(store, dir);

    writer.sync();
    writer.sync();
    expect(logged).toHaveBeenCalledTimes(2);
    expect(logged.mock.calls.map((call) => String(call[0])).join('\n')).toMatch(
      /version 1 of .*version 2 of /su,
    );
    expect(existsSync(join(dir, 'frailty-pathway-end-to-end-demo', 'version-1', 'README.md'))).toBe(
      true,
    );
    store.close();
  });

  it('never throws, even when the store has been closed', () => {
    const store = worldStore({ release: true });
    const writer = new ExportsWriter(store, join(root, 'exports'));
    store.close();
    expect(() => {
      writer.sync();
      writer.sync();
    }).not.toThrow();
    expect(logged).toHaveBeenCalledTimes(1);
    expect(String(logged.mock.calls[0]?.[0])).toContain("couldn't read the released versions");
  });
});

describe('where the folders go', () => {
  it('puts the exports folder beside the database', () => {
    expect(exportsDirOf(join('/srv', 'journeymapper', 'data', 'blueprint.sqlite'))).toBe(
      join('/srv', 'journeymapper', 'data', 'exports'),
    );
    expect(exportsDirOf(join('/elsewhere', 'my.db'))).toBe(join('/elsewhere', 'exports'));
  });

  it('follows --db, as main.ts does: data/exports by default, else beside the named database', () => {
    const defaults = { db: join('/repo', 'data', 'blueprint.sqlite'), web: '/repo/web' };
    for (const [args, expected] of [
      [[], join('/repo', 'data', 'exports')],
      [['--db', join('/elsewhere', 'my.db')], join('/elsewhere', 'exports')],
      [[`--db=${join('/a', 'b', 'c.sqlite')}`, '--seed'], join('/a', 'b', 'exports')],
    ] as const) {
      const parsed = parseCliArgs(args, defaults);
      if (!parsed.ok) {
        throw new Error(parsed.message);
      }
      expect(exportsDirOf(resolve(parsed.options.db)), args.join(' ')).toBe(resolve(expected));
    }
  });

  it('writes under an absolute path even when given a relative one', () => {
    const store = worldStore({ release: true });
    const writer = new ExportsWriter(store, join(root, 'a', '..', 'exports'));
    expect(writer.dir).toBe(join(root, 'exports'));
    writer.sync();
    expect(existsSync(join(root, 'exports', 'discharge', 'version-1', 'README.md'))).toBe(true);
    store.close();
  });
});

describe('placeVersions', () => {
  const [low, high, higher] = [fixtureId(1), fixtureId(2), fixtureId(3)];

  /** A released version to copy: the small journey "Discharge", version 1. */
  const released = ((): Version => {
    const store = worldStore({ release: true });
    const [only] = Object.values(store.state().versions) as [Version];
    store.close();
    return only;
  })();

  /** A version of a journey, with the name its snapshot holds; its other parts don't matter here. */
  function version(
    id: string,
    journeyId: string,
    number: number,
    name: string,
    releasedAt: string = released.releasedAt,
  ): Version {
    return {
      ...released,
      id,
      journeyId,
      number,
      releasedAt,
      snapshot: { ...released.snapshot, journey: { ...released.snapshot.journey, name } },
    };
  }

  it('gives a journey the slug of its name, and the lower journey id the plain slug on a clash released together', () => {
    const placed = placeVersions([
      version('v-b', high, 1, 'Discharge'),
      version('v-a', low, 1, 'discharge!'),
    ]);
    expect(placed.map(({ version: v, folder }) => [v.id, folder])).toStrictEqual([
      ['v-a', 'discharge'],
      ['v-b', 'discharge-2'],
    ]);
  });

  it('numbers the third clash -3, and steps over a slug a name already has', () => {
    const placed = placeVersions([
      version('v-1', low, 1, 'Discharge'),
      version('v-2', high, 1, 'Discharge'),
      version('v-3', higher, 1, 'Discharge'),
    ]);
    expect(placed.map(({ folder }) => folder)).toStrictEqual([
      'discharge',
      'discharge-2',
      'discharge-3',
    ]);
    const named = placeVersions([
      version('v-1', low, 1, 'Discharge'),
      version('v-2', high, 1, 'Discharge'),
      version('v-3', higher, 1, 'Discharge 2'),
    ]);
    expect(named.map(({ folder }) => folder)).toStrictEqual([
      'discharge',
      'discharge-2',
      'discharge-2-2',
    ]);
  });

  it('gives the plain slug to the journey released first, whatever the journey ids are (B77)', () => {
    const placed = placeVersions([
      version('v-new', low, 1, 'Discharge', '2026-10-20T09:00:00.000Z'),
      version('v-old', higher, 1, 'Discharge', '2026-10-17T12:00:00.000Z'),
    ]);
    // The lower id is the newcomer: it takes the next free folder, not the one that exists.
    expect(placed.map(({ version: v, folder }) => [v.id, folder])).toStrictEqual([
      ['v-new', 'discharge-2'],
      ['v-old', 'discharge'],
    ]);
  });

  it('serves each clash in the order of first release, then by journey id, then by slug', () => {
    const placed = placeVersions([
      version('v-1', higher, 1, 'Discharge', '2026-10-25T00:00:00.000Z'),
      version('v-2', high, 1, 'Discharge', '2026-10-19T00:00:00.000Z'),
      version('v-3', low, 1, 'Discharge', '2026-10-19T00:00:00.000Z'),
      version('v-4', higher, 2, 'Discharge', '2026-10-01T00:00:00.000Z'),
    ]);
    // `higher` released under the slug first (v-4, the earliest of its versions, though v-1 is
    // the latest of all), then `low` and `high` together, which the journey ids settle.
    expect(placed.map(({ version: v, folder }) => [v.id, folder])).toStrictEqual([
      ['v-3', 'discharge-2'],
      ['v-2', 'discharge-3'],
      ['v-1', 'discharge'],
      ['v-4', 'discharge'],
    ]);
  });

  it('settles a tie in release time by journey id, and compares the times as text', () => {
    const at = '2026-10-17T12:00:00.000Z';
    const tied = placeVersions([
      version('v-b', high, 1, 'Discharge', at),
      version('v-a', low, 1, 'Discharge', at),
    ]);
    expect(tied.map(({ folder }) => folder)).toStrictEqual(['discharge', 'discharge-2']);
    const apart = placeVersions([
      version('v-b', high, 1, 'Discharge', '2026-10-17T12:00:00.001Z'),
      version('v-a', low, 1, 'Discharge', '2026-10-17T12:00:00.002Z'),
    ]);
    expect(apart.map(({ version: v, folder }) => [v.id, folder])).toStrictEqual([
      ['v-a', 'discharge-2'],
      ['v-b', 'discharge'],
    ]);
  });

  it('serves a journey renamed between versions each slug at its own first release', () => {
    const placed = placeVersions([
      version('v-1', low, 1, 'Discharge', '2026-10-01T00:00:00.000Z'),
      version('v-2', low, 2, 'Home', '2026-10-10T00:00:00.000Z'),
      version('v-3', high, 1, 'Home', '2026-10-05T00:00:00.000Z'),
    ]);
    // `high` took the slug `home` at its first release, before the rename made it `low`'s.
    expect(placed.map(({ version: v, folder }) => [v.id, folder])).toStrictEqual([
      ['v-1', 'discharge'],
      ['v-2', 'home-2'],
      ['v-3', 'home'],
    ]);
  });

  it('gives the same folders whatever order the versions come in', () => {
    const versions = [
      version('v-1', low, 1, 'Discharge', '2026-10-02T00:00:00.000Z'),
      version('v-2', low, 2, 'Discharge', '2026-10-09T00:00:00.000Z'),
      version('v-3', high, 1, 'Discharge', '2026-10-01T00:00:00.000Z'),
      version('v-4', higher, 1, 'Home'),
    ];
    const expected = placeVersions(versions).map(({ version: v, folder }) => [v.id, folder]);
    expect(expected).toStrictEqual([
      ['v-1', 'discharge-2'],
      ['v-2', 'discharge-2'],
      ['v-3', 'discharge'],
      ['v-4', 'home'],
    ]);
    for (const shuffled of [
      [...versions].reverse(),
      [versions[2], versions[0], versions[3], versions[1]],
    ]) {
      const placed = placeVersions(shuffled as Version[]).map(({ version: v, folder }) => [
        v.id,
        folder,
      ]);
      expect(placed).toStrictEqual(expected);
    }
  });

  it('keeps a version where its own name put it when its journey is renamed later', () => {
    const placed = placeVersions([
      version('v-1', low, 1, 'Discharge'),
      version('v-2', low, 2, 'Going home'),
    ]);
    expect(placed.map(({ version: v, folder }) => [v.id, folder])).toStrictEqual([
      ['v-1', 'discharge'],
      ['v-2', 'going-home'],
    ]);
  });

  it('gives nothing for no versions', () => {
    expect(placeVersions([])).toStrictEqual([]);
  });
});
