import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { exportsDirOf } from '../exports/writer.js';
import { startServer } from '../http/server.js';
import type { RunningServer } from '../http/server.js';
import { loadSeed } from '../seed/load.js';
import { BlueprintStore } from '../store/index.js';
import { existsMessage, USAGE } from './restore.js';

// The built command, as a process of its own (PACKAGING-CONTRACT 3.4): `node
// dist/restore/cli.js <backup> --db <path>`, the way `pnpm restore` runs it. The backup is the
// text `GET /api/backup` sends. What it prints, its exit code and what it leaves behind are
// checked, and then the built server is started on the restored database to see it serves the
// state the backup came from. Vitest can't build first, so the packages the command loads are
// built here when their `dist` is missing or older than their sources, as `pnpm build` does.
// `restore.test.ts` holds the rest of the cases, without the process.

const ROOT = fileURLToPath(new URL('../../../..', import.meta.url));
const SERVER_DIR = join(ROOT, 'apps', 'server');
const CLI = join(SERVER_DIR, 'dist', 'restore', 'cli.js');
const MAIN = join(SERVER_DIR, 'dist', 'main.js');
const TSC = createRequire(import.meta.url).resolve('typescript/bin/tsc');

/** The packages the command and the server load, in the order they build, each with a file its build makes. */
const PACKAGES = [
  { dir: join(ROOT, 'packages', 'model'), built: join('dist', 'index.js') },
  { dir: join(ROOT, 'packages', 'exports'), built: join('dist', 'index.js') },
  // The server's `main.js`, which the tests start, loads the demo seed from its own package.
  { dir: join(ROOT, 'seed'), built: join('dist', 'index.js') },
  { dir: SERVER_DIR, built: join('dist', 'restore', 'cli.js') },
];

/** The newest modification time of the TypeScript under a package's `src`, tests apart. */
function newestSource(dir: string): number {
  return readdirSync(dir, { withFileTypes: true }).reduce((newest, entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return Math.max(newest, newestSource(path));
    }
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')
      ? Math.max(newest, statSync(path).mtimeMs)
      : newest;
  }, 0);
}

function isStale(pack: (typeof PACKAGES)[number]): boolean {
  const built = join(pack.dir, pack.built);
  return !existsSync(built) || statSync(built).mtimeMs < newestSource(join(pack.dir, 'src'));
}

/** Builds a package the way `pnpm build` does: `tsc -p tsconfig.build.json` in its folder. */
function build(dir: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [TSC, '-p', 'tsconfig.build.json'], {
      cwd: dir,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8').on('data', (chunk: string) => {
        output += chunk;
      });
    }
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`Building ${dir} failed with exit code ${String(code)}:\n${output}`));
      }
    });
  });
}

const BUILD_LOCK = join(ROOT, 'node_modules', '.cache', 'journeymapper-build-lock');

// --- One build at a time -----------------------------------------------------------------------
// The tests that build `dist` before they run built code (`apps/mcp/src/stdio.test.ts` and the
// server's `restore/cli.test.ts`) can start in the same run, and each may build `packages/model`:
// two `tsc` runs writing the same `dist` can leave a half-written file for the other's built code
// to load. So the "build what is stale" step takes this lock first: a folder made with `mkdirSync`,
// which is atomic and fails when it exists, kept under the repo's `node_modules/.cache` and removed
// when the step ends, however it ends. A lock older than `staleMs` was left by a run that was
// killed, and is taken over. (Two waiters taking over the same stale lock at the same instant could
// still collide; that needs a run killed mid-build and two more starting in the same few
// milliseconds.) This block is the same in both files, so neither needs a shared package.

interface BuildLockOptions {
  /** The lock folder; default `node_modules/.cache/journeymapper-build-lock` at the repo root. */
  dir?: string;
  /** How old a lock is before it counts as left behind; default 5 minutes. */
  staleMs?: number;
  /** How long to wait for the lock before giving up; default 8 minutes. */
  timeoutMs?: number;
  /** How long to wait between looks; default 100 milliseconds. */
  pollMs?: number;
}

/** Runs `work` once it holds the build lock, and lets the lock go afterwards. */
async function withBuildLock<T>(
  work: () => Promise<T>,
  options: BuildLockOptions = {},
): Promise<T> {
  const { dir = BUILD_LOCK, staleMs = 300_000, timeoutMs = 480_000, pollMs = 100 } = options;
  mkdirSync(dirname(dir), { recursive: true });
  const waitingSince = Date.now();
  for (;;) {
    try {
      mkdirSync(dir);
      break;
    } catch (error) {
      if (
        typeof error !== 'object' ||
        error === null ||
        !('code' in error) ||
        error.code !== 'EEXIST'
      ) {
        throw error;
      }
    }
    const held = statSync(dir, { throwIfNoEntry: false });
    if (held !== undefined && Date.now() - held.mtimeMs > staleMs) {
      rmSync(dir, { recursive: true, force: true });
      continue;
    }
    if (Date.now() - waitingSince > timeoutMs) {
      throw new Error(
        `Waited ${Math.round(timeoutMs / 1000)} seconds for the build lock ${dir}. ` +
          'Another run may be stuck; delete that folder and run the tests again.',
      );
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  try {
    return await work();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
// --- end of the build lock ---------------------------------------------------------------------

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Runs the built command the way the root script does, with these arguments from `cwd`. */
function restore(args: string[], cwd: string): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', CLI, ...args], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code, stdout, stderr });
    });
  });
}

const NOW = '2026-10-17T12:00:00.000Z';
const DOWNLOADED_AT = '2026-10-21T08:00:00.000Z';
const SEED_WORDS =
  '2 journeys, 3 versions, 4 branches, 2 proposals, 1 decision and 1 investigation';

let source: BlueprintStore;
let sourceServer: RunningServer;
/** The backup as `GET /api/backup` sent it, and `GET /api/state` of the same database. */
let downloaded: string;
let sourceState: unknown;

beforeAll(async () => {
  // Under the build lock, so staleness is read after any other run's build has finished.
  await withBuildLock(async () => {
    for (const pack of PACKAGES) {
      if (isStale(pack)) {
        await build(pack.dir);
      }
      expect(isStale(pack), pack.dir).toBe(false);
    }
  });
  source = BlueprintStore.open(':memory:');
  const loaded = loadSeed(source, { now: NOW });
  if (!loaded.ok) {
    throw new Error(loaded.error.message);
  }
  sourceServer = await startServer({
    store: source,
    port: 0,
    exportsDir: null,
    pollMs: 60_000,
    now: () => DOWNLOADED_AT,
  });
  downloaded = await (await fetch(`${sourceServer.url}/api/backup`)).text();
  sourceState = await (await fetch(`${sourceServer.url}/api/state`)).json();
}, 600_000);

afterAll(async () => {
  await sourceServer.close();
  source.close();
});

let folder: string;
let backupFile: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'journeymapper-restore-cli-'));
  backupFile = join(folder, 'journeymapper-backup-2026-10-21.json');
  writeFileSync(backupFile, downloaded, 'utf8');
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

/** A refused or failed restore says one plain line on stderr and nothing on stdout. */
function expectOneLine(run: Run, line: string): void {
  expect(run.stderr).toBe(`${line}\n`);
  expect(run.stderr).not.toContain('    at ');
  expect(run.stdout).toBe('');
  expect(run.code).toBe(1);
}

/** Starts the built server on a database, and stops it after `check`. */
async function whileServing(db: string, check: (url: string) => Promise<void>): Promise<void> {
  const child = spawn(
    process.execPath,
    ['--disable-warning=ExperimentalWarning', MAIN, '--db', db, '--port', '0', '--web', folder],
    { cwd: folder, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const url = await new Promise<string>((resolve, reject) => {
    let out = '';
    let err = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      out += chunk;
      const found = /running at (http:\/\/127\.0\.0\.1:\d+)/u.exec(out)?.[1];
      if (found !== undefined) {
        resolve(found);
      }
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      err += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => {
      reject(new Error(`The server stopped with ${String(code)} before it listened: ${err}`));
    });
  });
  try {
    await check(url);
  } finally {
    const closed = new Promise<void>((resolve) => {
      child.removeAllListeners('close');
      child.on('close', () => {
        resolve();
      });
    });
    child.kill('SIGTERM');
    await closed;
  }
}

describe('the built restore command', () => {
  it('restores a backup from the route into --db and says what it made', async () => {
    const db = join(folder, 'restored.sqlite');

    const run = await restore([backupFile, '--db', db], folder);

    expect(run.stderr).toBe('');
    expect(run.stdout).toBe(
      `Restored ${SEED_WORDS} into ${db}. Start journeymapper with pnpm start.\n`,
    );
    expect(run.code).toBe(0);
    const copy = BlueprintStore.open(db);
    try {
      expect(copy.exportBackup(DOWNLOADED_AT)).toStrictEqual(JSON.parse(downloaded));
      expect(copy.state()).toStrictEqual(source.state());
    } finally {
      copy.close();
    }
    expect(readdirSync(folder).sort()).toStrictEqual([
      'journeymapper-backup-2026-10-21.json',
      'restored.sqlite',
    ]);
  });

  it('gives a database the built server serves with the state the backup came from', async () => {
    const data = join(folder, 'data');
    const db = join(data, 'blueprint.sqlite');
    // The exports of another database, all the writer's, which the restore clears and the server writes again.
    const old = join(exportsDirOf(db), 'old-journey', 'version-1');
    mkdirSync(old, { recursive: true });
    writeFileSync(join(old, 'README.md'), 'another database wrote this', 'utf8');

    const run = await restore([backupFile, `--db=${db}`], folder);

    expect(run.stderr).toBe('');
    expect(run.stdout).toBe(
      `Deleted the exports beside it, ${exportsDirOf(db)}.\n` +
        `Restored ${SEED_WORDS} into ${db}. Start journeymapper with pnpm start.\n`,
    );
    expect(run.code).toBe(0);
    expect(existsSync(exportsDirOf(db))).toBe(false);

    await whileServing(db, async (url) => {
      const state = await (await fetch(`${url}/api/state`)).json();
      expect(state).toStrictEqual(sourceState);
      const exported = readdirSync(exportsDirOf(db));
      expect(exported.length).toBeGreaterThan(0);
      expect(exported).not.toContain('old-journey');
    });
  }, 60_000);

  it('clears only what the writer made from the exports beside it, and says it kept the rest', async () => {
    const db = join(folder, 'data', 'blueprint.sqlite');
    const exportsDir = exportsDirOf(db);
    const old = join(exportsDir, 'old-journey', 'version-1');
    mkdirSync(old, { recursive: true });
    writeFileSync(join(old, 'README.md'), 'another database wrote this', 'utf8');
    mkdirSync(join(exportsDir, 'photos'));
    writeFileSync(join(exportsDir, 'photos', 'me.jpg'), 'mine', 'utf8');
    writeFileSync(join(exportsDir, 'notes.txt'), 'mine', 'utf8');

    const run = await restore([backupFile, '--db', db], folder);

    expect(run.stderr).toBe('');
    expect(run.stdout).toBe(
      `Deleted the exports beside it, ${exportsDir}.\n` +
        `Kept other files in ${exportsDir}.\n` +
        `Restored ${SEED_WORDS} into ${db}. Start journeymapper with pnpm start.\n`,
    );
    expect(run.code).toBe(0);
    expect(readdirSync(exportsDir).sort()).toStrictEqual(['notes.txt', 'photos']);
    expect(readFileSync(join(exportsDir, 'photos', 'me.jpg'), 'utf8')).toBe('mine');
  });

  it('refuses a database that exists, in the contract words, and leaves it as it was', async () => {
    const db = join(folder, 'mine.sqlite');
    const first = await restore([backupFile, '--db', db], folder);
    expect(first.code).toBe(0);
    const before = readFileSync(db);
    const exportsDir = exportsDirOf(db);
    mkdirSync(exportsDir);
    writeFileSync(join(exportsDir, 'README.md'), 'kept', 'utf8');

    const run = await restore([backupFile, '--db', db], folder);

    expectOneLine(run, existsMessage(db));
    expect(run.stderr).toBe(
      `${db} already exists. Stop journeymapper, then move or rename that file and run pnpm ` +
        'restore again, or restore to another file with --db <path>.\n',
    );
    expect(readFileSync(db).equals(before)).toBe(true);
    expect(readFileSync(join(exportsDir, 'README.md'), 'utf8')).toBe('kept');
    expect(readdirSync(folder).sort()).toStrictEqual([
      'exports',
      'journeymapper-backup-2026-10-21.json',
      'mine.sqlite',
    ]);
  });

  it('resolves a relative --db and a relative file from the working directory', async () => {
    const work = join(folder, 'work');
    mkdirSync(work);

    const run = await restore(
      [join('..', 'journeymapper-backup-2026-10-21.json'), '--db', join('out', 'new.sqlite')],
      work,
    );

    const db = join(work, 'out', 'new.sqlite');
    expect(run.stderr).toBe('');
    expect(run.stdout).toBe(
      `Restored ${SEED_WORDS} into ${db}. Start journeymapper with pnpm start.\n`,
    );
    expect(run.code).toBe(0);
    expect(existsSync(db)).toBe(true);
  });

  it('names a missing file and a file that is not JSON in one line, and makes no database', async () => {
    const db = join(folder, 'none.sqlite');
    const missing = join(folder, 'missing.json');
    expectOneLine(
      await restore([missing, '--db', db], folder),
      `Can't read ${missing}: no such file.`,
    );

    const notJson = join(folder, 'notes.json');
    writeFileSync(notJson, 'Not a backup.', 'utf8');
    expectOneLine(
      await restore([notJson, '--db', db], folder),
      `${notJson} isn't JSON, so it can't be a journeymapper backup.`,
    );
    expect(existsSync(db)).toBe(false);
  });

  it('gives the store words for a backup it refuses, and keeps the exports beside the target', async () => {
    const db = join(folder, 'data', 'blueprint.sqlite');
    const exportsDir = exportsDirOf(db);
    mkdirSync(exportsDir, { recursive: true });
    writeFileSync(join(exportsDir, 'README.md'), 'kept', 'utf8');
    const bad = join(folder, 'newer.json');
    const document = JSON.parse(downloaded) as { schemaVersion: number };
    writeFileSync(
      bad,
      JSON.stringify({ ...document, schemaVersion: document.schemaVersion + 1 }),
      'utf8',
    );

    const run = await restore([bad, '--db', db], folder);

    expectOneLine(
      run,
      `This backup comes from a newer journeymapper (schema ${document.schemaVersion + 1}). ` +
        'Update journeymapper, then restore it.',
    );
    expect(readFileSync(join(exportsDir, 'README.md'), 'utf8')).toBe('kept');
    expect(readdirSync(join(folder, 'data')).sort()).toStrictEqual(['exports']);
  });

  it('gives the usage line for a missing file, a second file and an unknown option', async () => {
    for (const args of [
      [],
      ['--db', join(folder, 'x.sqlite')],
      [backupFile, backupFile],
      [backupFile, '--force'],
    ]) {
      expectOneLine(await restore(args, folder), USAGE);
    }
    expect(USAGE).toBe('Usage: pnpm restore <backup.json> [--db <path>]');
    expect(readdirSync(folder)).toStrictEqual(['journeymapper-backup-2026-10-21.json']);
  });
});

describe('the build lock', () => {
  let lock: string;

  beforeEach(() => {
    lock = join(folder, 'cache', 'build-lock');
  });

  const wait = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    });

  it('lets one run in at a time: a second caller waits until the first has finished', async () => {
    const events: string[] = [];
    const first = withBuildLock(
      async () => {
        events.push('first starts');
        await wait(300);
        events.push('first ends');
      },
      { dir: lock, pollMs: 10 },
    );
    await vi.waitFor(() => {
      expect(events).toStrictEqual(['first starts']);
    });
    expect(existsSync(lock)).toBe(true);

    const second = withBuildLock(
      () => {
        events.push('second starts');
        events.push('second ends');
        return Promise.resolve();
      },
      { dir: lock, pollMs: 10 },
    );
    await Promise.all([first, second]);

    expect(events).toStrictEqual(['first starts', 'first ends', 'second starts', 'second ends']);
    expect(existsSync(lock)).toBe(false);
  });

  it('serialises many callers, none of them running while another does', async () => {
    let running = 0;
    let most = 0;
    const turn = async (): Promise<void> => {
      running += 1;
      most = Math.max(most, running);
      await wait(20);
      running -= 1;
    };

    await Promise.all(
      Array.from({ length: 6 }, () => withBuildLock(turn, { dir: lock, pollMs: 5 })),
    );

    expect(most).toBe(1);
    expect(existsSync(lock)).toBe(false);
  });

  it('gives back what the work returns, and lets go of the lock when it throws', async () => {
    await expect(withBuildLock(() => Promise.resolve(42), { dir: lock })).resolves.toBe(42);
    expect(existsSync(lock)).toBe(false);

    await expect(
      withBuildLock(() => Promise.reject(new Error('the build failed')), { dir: lock }),
    ).rejects.toThrow('the build failed');
    expect(existsSync(lock)).toBe(false);

    await expect(withBuildLock(() => Promise.resolve('next'), { dir: lock })).resolves.toBe('next');
  });

  it('takes over a lock that was left behind, and waits for one that is fresh', async () => {
    mkdirSync(lock, { recursive: true });
    const long = (Date.now() - 10 * 60_000) / 1000;
    utimesSync(lock, long, long);
    await expect(
      withBuildLock(() => Promise.resolve('taken over'), { dir: lock, staleMs: 60_000 }),
    ).resolves.toBe('taken over');
    expect(existsSync(lock)).toBe(false);

    mkdirSync(lock, { recursive: true });
    const started = Date.now();
    await expect(
      withBuildLock(() => Promise.resolve('never'), {
        dir: lock,
        staleMs: 60_000,
        timeoutMs: 250,
        pollMs: 10,
      }),
    ).rejects.toThrow(/Waited 0 seconds for the build lock .*build-lock/u);
    expect(Date.now() - started).toBeGreaterThanOrEqual(250);
    // A lock it did not take is not its to remove.
    expect(existsSync(lock)).toBe(true);
  });
});
