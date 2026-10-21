import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import type { TestContext } from 'vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadSeed } from '../seed/load.js';
import { BlueprintStore } from '../store/index.js';
import { clearedLines, clearExports } from './clear.js';
import { ExportsWriter } from './writer.js';

// Clearing the exports beside a database (B83): only what the writer makes goes, which is each
// journey folder's `version-<n>` and `version-<n>.partial-<pid>` folders and then any folder
// that leaves empty. Everything else stays, and a link is removed or left, never followed. The
// names are checked against the real writer's output, so they can't drift from it.

let root: string;
let exportsDir: string;
/** A folder beside the exports that nothing may reach: what the links lead to. */
let outside: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'journeymapper-clear-'));
  exportsDir = join(root, 'data', 'exports');
  outside = join(root, 'outside');
  mkdirSync(exportsDir, { recursive: true });
  mkdirSync(outside);
  writeFileSync(join(outside, 'precious.txt'), 'keep', 'utf8');
  mkdirSync(join(outside, 'version-1'));
  writeFileSync(join(outside, 'version-1', 'README.md'), 'keep too', 'utf8');
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

/** Writes a file, with the folders above it. */
function put(path: string, text = 'text'): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, 'utf8');
}

/** One folder of the writer's, with a file in it. */
function putVersion(journey: string, folder: string): string {
  const path = join(exportsDir, journey, folder);
  put(join(path, 'README.md'));
  put(join(path, 'skills', 'step', 'SKILL.md'));
  return path;
}

/** Makes a link, or skips the test where links can't be made (Windows without developer mode). */
function link(context: TestContext, target: string, path: string, type: 'dir' | 'file'): void {
  try {
    mkdirSync(dirname(path), { recursive: true });
    symlinkSync(target, path, type);
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'EPERM') {
      context.skip();
    }
    throw error;
  }
}

/** Every path below a folder, files, folders and links, with `/`, sorted. Links are not followed. */
function tree(dir: string, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const path = `${prefix}${entry.name}`;
      return entry.isDirectory() ? [path, ...tree(join(dir, entry.name), `${path}/`)] : [path];
    })
    .sort();
}

function expectOutsideIntact(): void {
  expect(readFileSync(join(outside, 'precious.txt'), 'utf8')).toBe('keep');
  expect(readFileSync(join(outside, 'version-1', 'README.md'), 'utf8')).toBe('keep too');
}

describe('clearExports', () => {
  it('removes only the writer’s folders, and the folders that leaves empty', () => {
    putVersion('frailty-pathway', 'version-1');
    putVersion('frailty-pathway', 'version-2');
    putVersion('frailty-pathway', 'version-12');
    putVersion('frailty-pathway', 'version-3.partial-4242');
    putVersion('medication', 'version-1');
    // A journey folder with a file of someone else's beside its versions.
    putVersion('with-notes', 'version-1');
    put(join(exportsDir, 'with-notes', 'notes.md'), 'mine');
    // Folders that look a little like the writer's, and don't match its names.
    for (const name of [
      'version-x',
      'version-',
      'version-1x',
      'version-01',
      'Version-1',
      'versions-1',
      'version-1.bak',
      'version-1-old',
      'old-version-1',
      'version-1.partial-',
      'version-1.partial-x',
      'version-1.partial-4.2',
    ]) {
      put(join(exportsDir, 'lookalikes', name, 'README.md'));
    }
    // Things that are not journey folders at all.
    put(join(exportsDir, 'notes.txt'), 'mine');
    put(join(exportsDir, 'photos', 'me.jpg'), 'mine');
    mkdirSync(join(exportsDir, 'empty'));
    // A file named like a version folder is not a folder.
    put(join(exportsDir, 'with-a-file', 'version-1'), 'a file');

    const cleared = clearExports(exportsDir);

    expect(cleared.kept).toBe(true);
    expect(tree(exportsDir)).toStrictEqual(
      [
        'empty',
        'lookalikes',
        ...[
          'version-x',
          'version-',
          'version-1x',
          'version-01',
          'Version-1',
          'versions-1',
          'version-1.bak',
          'version-1-old',
          'old-version-1',
          'version-1.partial-',
          'version-1.partial-x',
          'version-1.partial-4.2',
        ].flatMap((name) => [`lookalikes/${name}`, `lookalikes/${name}/README.md`]),
        'notes.txt',
        'photos',
        'photos/me.jpg',
        'with-a-file',
        'with-a-file/version-1',
        'with-notes',
        'with-notes/notes.md',
      ].sort(),
    );
    expect(cleared.removed.map((path) => path.slice(exportsDir.length + 1)).sort()).toStrictEqual(
      [
        'frailty-pathway/version-1',
        'frailty-pathway/version-2',
        'frailty-pathway/version-12',
        'frailty-pathway/version-3.partial-4242',
        'frailty-pathway',
        'medication/version-1',
        'medication',
        'with-notes/version-1',
      ].sort(),
    );
    expect(readFileSync(join(exportsDir, 'with-notes', 'notes.md'), 'utf8')).toBe('mine');
  });

  it('removes a folder of nothing but the writer’s output, the exports folder too', () => {
    putVersion('frailty-pathway', 'version-1');
    putVersion('frailty-pathway', 'version-2');
    putVersion('medication', 'version-1.partial-77');

    const cleared = clearExports(exportsDir);

    expect(existsSync(exportsDir)).toBe(false);
    expect(existsSync(join(root, 'data'))).toBe(true);
    expect(cleared.kept).toBe(false);
    expect(cleared.removed).toHaveLength(6);
    expect(cleared.removed.at(-1)).toBe(exportsDir);
  });

  it('leaves an unrelated file in the exports folder, and the folder', () => {
    putVersion('frailty-pathway', 'version-1');
    put(join(exportsDir, 'notes.txt'));

    const cleared = clearExports(exportsDir);

    expect(tree(exportsDir)).toStrictEqual(['notes.txt']);
    expect(cleared.kept).toBe(true);
    expect(cleared.removed).toStrictEqual([
      join(exportsDir, 'frailty-pathway', 'version-1'),
      join(exportsDir, 'frailty-pathway'),
    ]);
  });

  it('removes nothing, and says so, when the folder holds none of the writer’s', () => {
    put(join(exportsDir, 'notes.txt'));
    put(join(exportsDir, 'photos', 'me.jpg'));

    expect(clearExports(exportsDir)).toStrictEqual({ removed: [], kept: true });
    expect(tree(exportsDir)).toStrictEqual(['notes.txt', 'photos', 'photos/me.jpg']);
  });

  it('does nothing for a folder that is not there or is empty, and nothing for a file or a link', (context) => {
    expect(clearExports(join(root, 'nowhere'))).toStrictEqual({ removed: [], kept: false });

    expect(clearExports(exportsDir)).toStrictEqual({ removed: [], kept: false });
    expect(existsSync(exportsDir)).toBe(true);

    const file = join(root, 'a-file');
    put(file, 'text');
    expect(clearExports(file)).toStrictEqual({ removed: [], kept: true });
    expect(readFileSync(file, 'utf8')).toBe('text');

    const linked = join(root, 'linked-exports');
    link(context, outside, linked, 'dir');
    expect(clearExports(linked)).toStrictEqual({ removed: [], kept: true });
    expectOutsideIntact();
  });

  it('removes a link named like a version folder and never follows it', (context) => {
    put(join(exportsDir, 'journey', 'notes.md'));
    link(context, outside, join(exportsDir, 'journey', 'version-1'), 'dir');
    link(context, join(outside, 'precious.txt'), join(exportsDir, 'journey', 'version-2'), 'file');
    link(context, outside, join(exportsDir, 'journey', 'version-3.partial-9'), 'dir');
    link(context, outside, join(exportsDir, 'journey', 'not-a-version'), 'dir');

    const cleared = clearExports(exportsDir);

    expect(tree(exportsDir)).toStrictEqual([
      'journey',
      'journey/not-a-version',
      'journey/notes.md',
    ]);
    expect(cleared.removed.map((path) => path.slice(exportsDir.length + 1)).sort()).toStrictEqual([
      'journey/version-1',
      'journey/version-2',
      'journey/version-3.partial-9',
    ]);
    expectOutsideIntact();
  });

  it('never follows a link named like a journey folder', (context) => {
    link(context, outside, join(exportsDir, 'linked-journey'), 'dir');
    putVersion('real', 'version-1');

    const cleared = clearExports(exportsDir);

    expect(tree(exportsDir)).toStrictEqual(['linked-journey']);
    expect(cleared.kept).toBe(true);
    expectOutsideIntact();
  });

  it('removes a version folder with a link inside it without following that link', (context) => {
    const folder = putVersion('journey', 'version-1');
    link(context, outside, join(folder, 'inside'), 'dir');

    clearExports(exportsDir);

    expect(existsSync(exportsDir)).toBe(false);
    expectOutsideIntact();
  });

  it('leaves a folder that was empty before, and a file named like a version folder', () => {
    mkdirSync(join(exportsDir, 'was-empty'));
    mkdirSync(join(exportsDir, 'journey', 'version-1'), { recursive: true });
    put(join(exportsDir, 'file-journey', 'version-1'), 'a file');

    const cleared = clearExports(exportsDir);

    expect(tree(exportsDir)).toStrictEqual(['file-journey', 'file-journey/version-1', 'was-empty']);
    expect(cleared.removed).toStrictEqual([
      join(exportsDir, 'journey', 'version-1'),
      join(exportsDir, 'journey'),
    ]);
  });

  describe('with the real writer', () => {
    function seeded(): BlueprintStore {
      const store = BlueprintStore.open(':memory:');
      const loaded = loadSeed(store, { now: '2026-10-17T12:00:00.000Z' });
      if (!loaded.ok) {
        throw new Error(loaded.error.message);
      }
      return store;
    }

    it('removes everything the writer wrote, the folder with it', () => {
      const store = seeded();
      try {
        new ExportsWriter(store, exportsDir).sync();
      } finally {
        store.close();
      }
      // The seed holds three versions, in two journeys.
      expect(readdirSync(exportsDir)).toHaveLength(2);
      expect(tree(exportsDir).filter((path) => /^[^/]+\/version-\d+$/u.test(path))).toHaveLength(3);

      const cleared = clearExports(exportsDir);

      expect(existsSync(exportsDir)).toBe(false);
      expect(cleared.kept).toBe(false);
      expect(cleared.removed).toHaveLength(6);
    });

    it('keeps a file beside it, and removes the partial folder a failed write leaves', () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const store = seeded();
      try {
        new ExportsWriter(store, exportsDir).sync();
        // A version whose write fails leaves its partial folder, named with this process's pid.
        rmSync(join(exportsDir, 'medication-reconciliation-demo', 'version-2'), {
          recursive: true,
        });
        let written = 0;
        new ExportsWriter(store, exportsDir, {
          writeFile: (path, text) => {
            written += 1;
            if (written > 1) {
              throw new Error('disk full');
            }
            writeFileSync(path, text, 'utf8');
          },
        }).sync();
      } finally {
        store.close();
      }
      const partial = join(
        exportsDir,
        'medication-reconciliation-demo',
        `version-2.partial-${process.pid}`,
      );
      expect(existsSync(partial)).toBe(true);
      put(join(exportsDir, 'notes.txt'));

      clearExports(exportsDir);

      expect(tree(exportsDir)).toStrictEqual(['notes.txt']);
    });
  });
});

describe('clearedLines', () => {
  const name = '/data/exports';

  it('says the exports were deleted when any were, then that other files were kept', () => {
    expect(
      clearedLines(name, { removed: ['/data/exports/a/version-1'], kept: false }),
    ).toStrictEqual(['Deleted the exports beside it, /data/exports.']);
    expect(
      clearedLines(name, { removed: ['/data/exports/a/version-1'], kept: true }),
    ).toStrictEqual([
      'Deleted the exports beside it, /data/exports.',
      'Kept other files in /data/exports.',
    ]);
  });

  it('says only that files were kept when nothing was removed, and nothing when there was nothing', () => {
    expect(clearedLines(name, { removed: [], kept: true })).toStrictEqual([
      'Kept other files in /data/exports.',
    ]);
    expect(clearedLines(name, { removed: [], kept: false })).toStrictEqual([]);
  });
});
