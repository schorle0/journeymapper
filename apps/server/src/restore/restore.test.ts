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
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { jpegBytes, pngBytes, webpBytes } from '../http/testing.js';
import { loadSeed } from '../seed/load.js';
import { BlueprintStore, restoreBackup } from '../store/index.js';
import type { Backup, RestoreSummary } from '../store/index.js';
import {
  defaultDatabase,
  describeCounts,
  existsMessage,
  parseRestoreArgs,
  readProblem,
  runRestore,
  stoppedLine,
  USAGE,
} from './restore.js';
import type { RestoreEnvironment } from './restore.js';

// `pnpm restore` without the process (PACKAGING-CONTRACT 3.4, B78): the arguments, the counts in
// words, and `runRestore` with the paths and the output injected. Every refusal is checked for
// what it says and for what it leaves alone: no database, no leftovers, and the exports folder
// beside the target still there, since only a restore that succeeded clears it, and then only of
// what the writer made (B83). The built command, as a process of its own, is in `cli.test.ts`.

// A file a restore deletes is deleted with `rmSync`, which a test can make fail.
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return { ...actual, rmSync: vi.fn(actual.rmSync) };
});

// `restoreBackup` is the store's own, except where a test says a file appeared meanwhile.
vi.mock('../store/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../store/index.js')>();
  return { ...actual, restoreBackup: vi.fn(actual.restoreBackup) };
});

/** The byte order mark some editors put at the start of a UTF-8 file. */
const BOM = '\uFEFF';

const NOW = '2026-10-17T12:00:00.000Z';
const EXPORTED_AT = '2026-10-21T08:00:00.000Z';

/** What the demo seed holds: its counts, and the words for them (it files no suggestions). */
const SEED_WORDS =
  '2 journeys, 3 versions, 4 branches, 2 proposals, 1 decision and 1 investigation';

let seeded: BlueprintStore;
let backup: Backup;
let realRm: typeof rmSync;

beforeAll(async () => {
  seeded = BlueprintStore.open(':memory:');
  const loaded = loadSeed(seeded, { now: NOW });
  if (!loaded.ok) {
    throw new Error(loaded.error.message);
  }
  backup = seeded.exportBackup(EXPORTED_AT);
  realRm = (await vi.importActual<typeof import('node:fs')>('node:fs')).rmSync;
});

afterAll(() => {
  seeded.close();
});

let folder: string;
let work: string;
let defaultDb: string;
let said: string[];
let complained: string[];

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'journeymapper-restore-'));
  work = join(folder, 'work');
  mkdirSync(work);
  defaultDb = join(folder, 'repo', 'data', 'blueprint.sqlite');
  said = [];
  complained = [];
});

afterEach(() => {
  vi.mocked(rmSync).mockImplementation(realRm);
  vi.mocked(restoreBackup).mockClear();
  rmSync(folder, { recursive: true, force: true });
});

function environment(): RestoreEnvironment {
  return {
    cwd: work,
    defaultDb,
    say: (line) => said.push(line),
    complain: (line) => complained.push(line),
  };
}

/** Runs a restore from the work folder; what it said and complained about is in `said` and `complained`. */
function run(...args: string[]): number {
  return runRestore(args, environment());
}

/** Writes the backup the way the route sends it, and returns the file's path. */
function saveBackup(name = 'backup.json', document: unknown = backup): string {
  const path = join(work, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
  return path;
}

/** Puts an exports folder with a file in it beside the database at `db`. */
function putExports(db: string): string {
  const exportsDir = join(dirname(db), 'exports', 'some-journey', 'version-1');
  mkdirSync(exportsDir, { recursive: true });
  writeFileSync(join(exportsDir, 'README.md'), 'another database wrote this', 'utf8');
  return join(dirname(db), 'exports');
}

/** The names in a folder, for what a refusal must leave as it was. */
function names(path: string): string[] {
  return existsSync(path) ? readdirSync(path).sort() : [];
}

/** The restored database holds what the source did. */
function expectRestored(db: string): void {
  const copy = BlueprintStore.open(db);
  try {
    expect(copy.exportBackup(EXPORTED_AT)).toStrictEqual(backup);
    expect(copy.state()).toStrictEqual(seeded.state());
  } finally {
    copy.close();
  }
}

describe('parseRestoreArgs', () => {
  it('takes the file, and --db after it or before it, as a second argument or after =', () => {
    expect(parseRestoreArgs(['backup.json'])).toStrictEqual({
      ok: true,
      file: 'backup.json',
      db: undefined,
    });
    for (const args of [
      ['backup.json', '--db', 'new.sqlite'],
      ['backup.json', '--db=new.sqlite'],
      ['--db', 'new.sqlite', 'backup.json'],
      ['--db=new.sqlite', 'backup.json'],
    ]) {
      expect(parseRestoreArgs(args), args.join(' ')).toStrictEqual({
        ok: true,
        file: 'backup.json',
        db: 'new.sqlite',
      });
    }
  });

  it('keeps the last of a repeated --db, as main.js does, and a value with = in it whole', () => {
    expect(parseRestoreArgs(['b.json', '--db', 'one', '--db=two'])).toMatchObject({ db: 'two' });
    expect(parseRestoreArgs(['b.json', '--db=a=b'])).toMatchObject({ db: 'a=b' });
  });

  it('gives the usage line for no file, a second file, an unknown option and a --db with no value', () => {
    const bad = [
      [],
      ['--db', 'new.sqlite'],
      ['--db=new.sqlite'],
      ['one.json', 'two.json'],
      ['one.json', '--db', 'x', 'two.json'],
      ['one.json', '--force'],
      ['one.json', '--db-file', 'x'],
      ['one.json', '--seed'],
      ['--help'],
      ['-h'],
      ['-'],
      ['one.json', '-d', 'x'],
      ['one.json', '--db'],
      ['one.json', '--db='],
      ['one.json', '--db', '--other'],
      ['one.json', '--db', ''],
    ];
    for (const args of bad) {
      expect(parseRestoreArgs(args), JSON.stringify(args)).toStrictEqual({
        ok: false,
        message: 'Usage: pnpm restore <backup.json> [--db <path>]',
      });
    }
    expect(USAGE).toBe('Usage: pnpm restore <backup.json> [--db <path>]');
  });
});

describe('describeCounts', () => {
  const none: RestoreSummary['counts'] = {
    journeys: 0,
    versions: 0,
    branches: 0,
    suggestions: 0,
    proposals: 0,
    decisions: 0,
    investigations: 0,
  };

  it("says nothing's in the backup when every count is zero", () => {
    expect(describeCounts(none)).toBe('nothing');
  });

  it('writes each kind in the singular for 1 and the plural otherwise', () => {
    const words: Record<keyof RestoreSummary['counts'], [string, string]> = {
      journeys: ['journey', 'journeys'],
      versions: ['version', 'versions'],
      branches: ['branch', 'branches'],
      suggestions: ['suggestion', 'suggestions'],
      proposals: ['proposal', 'proposals'],
      decisions: ['decision', 'decisions'],
      investigations: ['investigation', 'investigations'],
    };
    for (const [kind, [one, many]] of Object.entries(words) as [
      keyof RestoreSummary['counts'],
      [string, string],
    ][]) {
      expect(describeCounts({ ...none, [kind]: 1 }), kind).toBe(`1 ${one}`);
      expect(describeCounts({ ...none, [kind]: 2 }), kind).toBe(`2 ${many}`);
      expect(describeCounts({ ...none, [kind]: 12 }), kind).toBe(`12 ${many}`);
    }
  });

  it('leaves a zero out, and puts "and" before the last, with commas between the rest', () => {
    const counts = {
      journeys: 2,
      versions: 3,
      branches: 3,
      suggestions: 4,
      proposals: 2,
      decisions: 1,
      investigations: 1,
    };
    expect(describeCounts(counts)).toBe(
      '2 journeys, 3 versions, 3 branches, 4 suggestions, 2 proposals, 1 decision and 1 investigation',
    );
    expect(describeCounts({ ...counts, suggestions: 0, branches: 0 })).toBe(
      '2 journeys, 3 versions, 2 proposals, 1 decision and 1 investigation',
    );
    expect(describeCounts({ ...none, journeys: 1, investigations: 5 })).toBe(
      '1 journey and 5 investigations',
    );
    expect(describeCounts({ ...none, versions: 1, branches: 1, decisions: 1 })).toBe(
      '1 version, 1 branch and 1 decision',
    );
  });
});

describe('messages', () => {
  it('names an existing database as the contract does', () => {
    expect(existsMessage('/x/blueprint.sqlite')).toBe(
      '/x/blueprint.sqlite already exists. Stop journeymapper, then move or rename that file ' +
        'and run pnpm restore again, or restore to another file with --db <path>.',
    );
  });

  it('tells why a file could not be read in a few words', () => {
    const code = (value: string): Error => Object.assign(new Error('x'), { code: value });
    expect(readProblem(code('ENOENT'))).toBe('no such file');
    expect(readProblem(code('ENOTDIR'))).toBe('no such file');
    expect(readProblem(code('EISDIR'))).toBe("that's a folder, not a file");
    expect(readProblem(code('EACCES'))).toBe('permission denied');
    expect(readProblem(code('EPERM'))).toBe('permission denied');
    expect(readProblem(code('EMFILE'))).toBe('the system says EMFILE');
    expect(readProblem(new Error('x'))).toBe('unreadable');
    expect(readProblem('x')).toBe('unreadable');
  });

  it('puts an unexpected error on one line with no stack', () => {
    const error = new Error('Something\n  broke\r\nbadly ');
    expect(error.stack).toContain('\n    at ');
    expect(stoppedLine(error)).toBe('The restore stopped: Something broke badly');
    expect(stoppedLine('plain')).toBe('The restore stopped: plain');
  });
});

describe('defaultDatabase', () => {
  it('is data/blueprint.sqlite at the repo root, four folders above the command, in source and build', () => {
    expect(defaultDatabase('file:///repo/apps/server/src/restore/cli.ts')).toBe(
      resolve('/repo/data/blueprint.sqlite'),
    );
    expect(defaultDatabase('file:///repo/apps/server/dist/restore/cli.js')).toBe(
      resolve('/repo/data/blueprint.sqlite'),
    );
  });

  it("is this repository's data folder for the command's real place, whatever the working directory", () => {
    const cli = new URL('./cli.ts', import.meta.url).href;
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
    const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      name: string;
    };
    expect(packageJson.name).toBe('journeymapper');
    expect(defaultDatabase(cli)).toBe(join(root, 'data', 'blueprint.sqlite'));
    // The same place as the server's default, which `main.ts` works out from its own file.
    const server = readFileSync(join(root, 'apps', 'server', 'src', 'main.ts'), 'utf8');
    expect(server).toContain("resolve(REPO_ROOT, 'data', 'blueprint.sqlite')");
  });
});

describe('runRestore: a restore that works', () => {
  it('restores into --db, says what it made, and exits 0', () => {
    const file = saveBackup();
    const db = join(folder, 'restored.sqlite');

    expect(run(file, '--db', db)).toBe(0);

    expect(complained).toStrictEqual([]);
    expect(said).toStrictEqual([
      `Restored ${SEED_WORDS} into ${db}. Start journeymapper with pnpm start.`,
    ]);
    expect(names(folder)).toContain('restored.sqlite');
    expectRestored(db);
    // Nothing else is left beside it.
    expect(names(folder).filter((name) => name.includes('restoring'))).toStrictEqual([]);
  });

  it('takes --db after = and before the file', () => {
    const file = saveBackup();
    const db = join(folder, 'equals.sqlite');

    expect(run(`--db=${db}`, file)).toBe(0);

    expect(said).toStrictEqual([
      `Restored ${SEED_WORDS} into ${db}. Start journeymapper with pnpm start.`,
    ]);
    expectRestored(db);
  });

  it('restores into the default database, an absolute path, when --db is left out', () => {
    const file = saveBackup();

    expect(run(file)).toBe(0);

    expect(said).toStrictEqual([
      `Restored ${SEED_WORDS} into ${defaultDb}. Start journeymapper with pnpm start.`,
    ]);
    // Its folder didn't exist; the restore made it.
    expectRestored(defaultDb);
  });

  it('resolves a relative --db and a relative file from the working directory, not the default folder', () => {
    saveBackup('backups/monday.json');

    expect(run(join('backups', 'monday.json'), '--db', join('out', 'new.sqlite'))).toBe(0);

    const db = join(work, 'out', 'new.sqlite');
    expect(said).toStrictEqual([
      `Restored ${SEED_WORDS} into ${db}. Start journeymapper with pnpm start.`,
    ]);
    expectRestored(db);
    expect(existsSync(join(process.cwd(), 'out', 'new.sqlite'))).toBe(false);
    expect(existsSync(join(dirname(defaultDb), 'out'))).toBe(false);
  });

  it('restores a backup an editor saved with a byte order mark', () => {
    const file = join(work, 'bom.json');
    writeFileSync(file, `${BOM}${JSON.stringify(backup, null, 2)}\n`, 'utf8');
    const db = join(folder, 'bom.sqlite');

    expect(run(file, '--db', db)).toBe(0);

    expectRestored(db);
  });

  it('restores the pictures in a backup byte for byte, and starts with no drawings', () => {
    const images = [
      ['image/png', pngBytes(1500)],
      ['image/jpeg', jpegBytes(900, 3)],
      ['image/webp', webpBytes(1200, 5)],
    ] as const;
    const withPictures = BlueprintStore.open(':memory:');
    const key = '0123456789abcdef'.repeat(4);
    let document: Backup;
    let ids: string[];
    try {
      const loaded = loadSeed(withPictures, { now: NOW });
      if (!loaded.ok) {
        throw new Error(loaded.error.message);
      }
      ids = images.map(([mime, bytes]) => withPictures.putPicture(mime, bytes, NOW));
      withPictures.putRender(key, pngBytes(300), '1', NOW);
      document = withPictures.exportBackup(EXPORTED_AT);
    } finally {
      withPictures.close();
    }
    const file = saveBackup('pictures.json', document);
    const db = join(folder, 'pictures.sqlite');

    expect(run(file, '--db', db)).toBe(0);

    expect(complained).toStrictEqual([]);
    expect(said).toStrictEqual([
      `Restored ${SEED_WORDS} into ${db}. Start journeymapper with pnpm start.`,
    ]);
    const copy = BlueprintStore.open(db);
    try {
      expect(copy.exportBackup(EXPORTED_AT)).toStrictEqual(document);
      expect(copy.exportBackup(EXPORTED_AT).tables.pictures).toHaveLength(3);
      for (const [index, [mime, bytes]] of images.entries()) {
        const got = copy.getPicture(ids[index] ?? '');
        expect(got?.mime).toBe(mime);
        expect(Buffer.from(got?.bytes ?? []).equals(bytes)).toBe(true);
      }
      expect(copy.getRender(key)).toBeUndefined();
    } finally {
      copy.close();
    }
  });

  it('restores a backup from before pictures (format 1, schema 4), and migrates it', () => {
    const older: Backup = structuredClone(backup);
    const document = {
      ...older,
      formatVersion: 1,
      schemaVersion: 4,
      tables: {
        // Format 1 has no pictures table.
        ...Object.fromEntries(Object.entries(older.tables).filter(([name]) => name !== 'pictures')),
        meta: older.tables.meta.map((row) =>
          row.key === 'schema_version' ? { ...row, value: '4' } : row,
        ),
      },
    };
    const file = saveBackup('format-1.json', document);
    const db = join(folder, 'older.sqlite');

    expect(run(file, '--db', db)).toBe(0);

    expect(complained).toStrictEqual([]);
    expect(said).toStrictEqual([
      `Restored ${SEED_WORDS} into ${db}. Start journeymapper with pnpm start.`,
    ]);
    // The seed had no pictures, so the restored database is the seed's backup as it is today.
    expectRestored(db);
    const copy = BlueprintStore.open(db);
    try {
      expect(copy.exportBackup(EXPORTED_AT).schemaVersion).toBe(5);
      expect(copy.exportBackup(EXPORTED_AT).formatVersion).toBe(2);
      expect(copy.exportBackup(EXPORTED_AT).tables.pictures).toStrictEqual([]);
      expect(copy.getRender('0'.repeat(64))).toBeUndefined();
    } finally {
      copy.close();
    }
  });

  it('restores an empty database and says there was nothing in it', () => {
    const empty = BlueprintStore.open(':memory:');
    const document = empty.exportBackup(EXPORTED_AT);
    empty.close();
    const file = saveBackup('empty.json', document);
    const db = join(folder, 'empty.sqlite');

    expect(run(file, '--db', db)).toBe(0);

    expect(said).toStrictEqual([
      `Restored nothing into ${db}. Start journeymapper with pnpm start.`,
    ]);
    expect(existsSync(db)).toBe(true);
  });
});

describe('runRestore: the exports beside the database', () => {
  it('clears what the writer made, says so first, and then says what it restored', () => {
    const file = saveBackup();
    const db = join(folder, 'data', 'blueprint.sqlite');
    const exportsDir = putExports(db);
    for (const kept of ['exports.txt', 'notes.txt']) {
      writeFileSync(join(folder, 'data', kept), 'kept', 'utf8');
    }
    mkdirSync(join(folder, 'data', 'exports-old'));

    expect(run(file, '--db', db)).toBe(0);

    expect(existsSync(exportsDir)).toBe(false);
    expect(names(join(folder, 'data'))).toStrictEqual([
      'blueprint.sqlite',
      'exports-old',
      'exports.txt',
      'notes.txt',
    ]);
    expect(said).toStrictEqual([
      `Deleted the exports beside it, ${exportsDir}.`,
      `Restored ${SEED_WORDS} into ${db}. Start journeymapper with pnpm start.`,
    ]);
    expect(complained).toStrictEqual([]);
    expectRestored(db);
  });

  it('removes only the writer’s folders, keeps the rest and the folder, and says it kept them', () => {
    const file = saveBackup();
    const db = join(folder, 'data', 'blueprint.sqlite');
    const exportsDir = putExports(db);
    writeFileSync(join(exportsDir, 'notes.txt'), 'mine', 'utf8');
    mkdirSync(join(exportsDir, 'photos'));
    writeFileSync(join(exportsDir, 'photos', 'me.jpg'), 'mine', 'utf8');
    writeFileSync(join(exportsDir, 'some-journey', 'extra.md'), 'mine', 'utf8');
    mkdirSync(join(exportsDir, 'some-journey', 'version-x'));
    mkdirSync(join(exportsDir, 'other-journey', 'version-2.partial-31337'), { recursive: true });

    expect(run(file, '--db', db)).toBe(0);

    expect(names(exportsDir)).toStrictEqual(['notes.txt', 'photos', 'some-journey']);
    expect(names(join(exportsDir, 'some-journey'))).toStrictEqual(['extra.md', 'version-x']);
    expect(readFileSync(join(exportsDir, 'photos', 'me.jpg'), 'utf8')).toBe('mine');
    expect(said).toStrictEqual([
      `Deleted the exports beside it, ${exportsDir}.`,
      `Kept other files in ${exportsDir}.`,
      `Restored ${SEED_WORDS} into ${db}. Start journeymapper with pnpm start.`,
    ]);
    expectRestored(db);
  });

  it('says only that it kept the files when none of them were the writer’s', () => {
    const file = saveBackup();
    const db = join(folder, 'data', 'blueprint.sqlite');
    const exportsDir = join(folder, 'data', 'exports');
    mkdirSync(exportsDir, { recursive: true });
    writeFileSync(join(exportsDir, 'notes.txt'), 'mine', 'utf8');

    expect(run(file, '--db', db)).toBe(0);

    expect(names(exportsDir)).toStrictEqual(['notes.txt']);
    expect(said).toStrictEqual([
      `Kept other files in ${exportsDir}.`,
      `Restored ${SEED_WORDS} into ${db}. Start journeymapper with pnpm start.`,
    ]);
  });

  it('says nothing about the exports when there are none', () => {
    const file = saveBackup();
    const db = join(folder, 'data', 'blueprint.sqlite');

    expect(run(file, '--db', db)).toBe(0);

    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/^Restored /u);
  });

  it('leaves a link called exports alone, and what it leads to', (context) => {
    const file = saveBackup();
    const db = join(folder, 'data', 'blueprint.sqlite');
    const elsewhere = join(folder, 'elsewhere');
    mkdirSync(join(elsewhere, 'journey', 'version-1'), { recursive: true });
    writeFileSync(join(elsewhere, 'precious.txt'), 'keep', 'utf8');
    mkdirSync(join(folder, 'data'), { recursive: true });
    try {
      symlinkSync(elsewhere, join(folder, 'data', 'exports'), 'dir');
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'EPERM'
      ) {
        context.skip();
      }
      throw error;
    }

    expect(run(file, '--db', db)).toBe(0);

    expect(existsSync(join(folder, 'data', 'exports'))).toBe(true);
    expect(readFileSync(join(elsewhere, 'precious.txt'), 'utf8')).toBe('keep');
    expect(existsSync(join(elsewhere, 'journey', 'version-1'))).toBe(true);
    expect(said[0]).toBe(`Kept other files in ${join(folder, 'data', 'exports')}.`);
  });

  it('leaves the restored database in place and exits 1 when a folder cannot be deleted', () => {
    const file = saveBackup();
    const db = join(folder, 'data', 'blueprint.sqlite');
    const exportsDir = putExports(db);
    const version = join(exportsDir, 'some-journey', 'version-1');
    vi.mocked(rmSync).mockImplementation((path, options) => {
      if (String(path) === version) {
        throw Object.assign(new Error(`EACCES: permission denied, rmdir '${version}'`), {
          code: 'EACCES',
        });
      }
      realRm(path, options);
    });

    expect(run(file, '--db', db)).toBe(1);

    expect(said).toStrictEqual([]);
    expect(complained).toStrictEqual([
      `The backup is restored into ${db}, but the exports beside it, ${exportsDir}, couldn't be ` +
        `deleted (EACCES: permission denied, rmdir '${version}'). Delete the version folders in ` +
        'it yourself before you start journeymapper.',
    ]);
    expectRestored(db);
    expect(existsSync(version)).toBe(true);
  });
});

/**
 * Checks a refused restore changed nothing: the folder beside the target holds the same names,
 * the exports folder is still there with its file, and no database or leftover was made.
 */
function expectUntouched(db: string, exportsDir: string, before: string[]): void {
  expect(names(dirname(db))).toStrictEqual(before);
  expect(readFileSync(join(exportsDir, 'some-journey', 'version-1', 'README.md'), 'utf8')).toBe(
    'another database wrote this',
  );
}

describe('runRestore: refusals change nothing', () => {
  let db: string;
  let exportsDir: string;
  let before: string[];

  beforeEach(() => {
    db = join(folder, 'data', 'blueprint.sqlite');
    exportsDir = putExports(db);
    before = names(dirname(db));
  });

  it('refuses a database that exists with the contract words, exit 1, and does not touch it', () => {
    const file = saveBackup();
    writeFileSync(db, 'my precious data', 'utf8');
    before = names(dirname(db));

    expect(run(file, '--db', db)).toBe(1);

    expect(said).toStrictEqual([]);
    expect(complained).toStrictEqual([
      `${db} already exists. Stop journeymapper, then move or rename that file and run pnpm ` +
        'restore again, or restore to another file with --db <path>.',
    ]);
    expect(readFileSync(db, 'utf8')).toBe('my precious data');
    expectUntouched(db, exportsDir, before);
    expect(vi.mocked(restoreBackup)).not.toHaveBeenCalled();
  });

  it('refuses an existing database before it looks at the file, whatever the file is', () => {
    writeFileSync(db, 'my precious data', 'utf8');
    before = names(dirname(db));
    const notJson = join(work, 'notes.txt');
    writeFileSync(notJson, 'not json', 'utf8');
    const expected = [existsMessage(db)];

    for (const file of [join(work, 'missing.json'), notJson, work, saveBackup('bad.json', {})]) {
      complained = [];
      expect(run(file, '--db', db), file).toBe(1);
      expect(complained, file).toStrictEqual(expected);
    }
    expect(readFileSync(db, 'utf8')).toBe('my precious data');
    expectUntouched(db, exportsDir, before);
  });

  it('refuses a database that is a link, a folder, or an empty file, as it does any other', () => {
    const file = saveBackup();
    for (const make of [
      (path: string) => {
        symlinkSync(join(folder, 'nowhere'), path);
      },
      (path: string) => {
        mkdirSync(path);
      },
      (path: string) => {
        writeFileSync(path, '', 'utf8');
      },
    ]) {
      rmSync(db, { recursive: true, force: true });
      make(db);
      complained = [];
      expect(run(file, '--db', db)).toBe(1);
      expect(complained).toStrictEqual([existsMessage(db)]);
    }
  });

  it('gives the same words when a database appears while it restores, and still deletes nothing', () => {
    const file = saveBackup();
    vi.mocked(restoreBackup).mockReturnValueOnce({
      ok: false,
      error: { code: 'EXISTS', message: 'The store has its own words for this.' },
    });

    expect(run(file, '--db', db)).toBe(1);

    expect(said).toStrictEqual([]);
    expect(complained).toStrictEqual([existsMessage(db)]);
    expect(vi.mocked(restoreBackup)).toHaveBeenCalledTimes(1);
    expectUntouched(db, exportsDir, before);
  });

  it('names a file that is missing, says so in one line, and leaves everything', () => {
    const missing = join(work, 'nope.json');

    expect(run('nope.json', '--db', db)).toBe(1);

    expect(said).toStrictEqual([]);
    expect(complained).toStrictEqual([`Can't read ${missing}: no such file.`]);
    expectUntouched(db, exportsDir, before);
    expect(vi.mocked(restoreBackup)).not.toHaveBeenCalled();
  });

  it('names a file that cannot be read because it is a folder', () => {
    expect(run(work, '--db', db)).toBe(1);

    expect(complained).toStrictEqual([`Can't read ${work}: that's a folder, not a file.`]);
    expectUntouched(db, exportsDir, before);
  });

  it("names a file that isn't JSON: text, an empty file, and JSON cut short", () => {
    const cases: [string, string][] = [
      ['text.json', 'These are my notes.'],
      ['empty.json', ''],
      ['cut.json', JSON.stringify(backup).slice(0, 500)],
      ['single.json', "{'format': 'journeymapper-backup'}"],
    ];
    for (const [name, text] of cases) {
      const file = join(work, name);
      writeFileSync(file, text, 'utf8');
      complained = [];

      expect(run(file, '--db', db), name).toBe(1);

      expect(complained, name).toStrictEqual([
        `${file} isn't JSON, so it can't be a journeymapper backup.`,
      ]);
      expectUntouched(db, exportsDir, before);
    }
    expect(said).toStrictEqual([]);
    expect(vi.mocked(restoreBackup)).not.toHaveBeenCalled();
  });

  it("gives the store's message as it is for JSON that isn't a backup", () => {
    const cases: [string, unknown][] = [
      ['array.json', []],
      ['number.json', 42],
      ['null.json', null],
      ['empty-object.json', {}],
      ['format.json', { ...backup, format: 'something-else' }],
      ['newer-format.json', { ...backup, formatVersion: 3 }],
      ['newer-schema.json', { ...backup, schemaVersion: backup.schemaVersion + 1 }],
      ['no-tables.json', { ...backup, tables: undefined }],
      ['text-in-a-number.json', { ...backup, schemaVersion: 'three' }],
    ];
    for (const [name, document] of cases) {
      const file = saveBackup(name, document);
      const expected = restoreBackup(document, join(folder, 'never.sqlite'));
      if (expected.ok) {
        throw new Error(`${name} was meant to be refused.`);
      }
      vi.mocked(restoreBackup).mockClear();
      complained = [];

      expect(run(file, '--db', db), name).toBe(1);

      expect(said, name).toStrictEqual([]);
      expect(complained, name).toStrictEqual([expected.error.message]);
      expect(complained[0], name).toMatch(
        /^This (file isn't a journeymapper backup: |backup comes from)/u,
      );
      expectUntouched(db, exportsDir, before);
    }
    expect(existsSync(join(folder, 'never.sqlite'))).toBe(false);
  });

  it('names the newer journeymapper in the words the contract gives', () => {
    const file = saveBackup('newer.json', { ...backup, schemaVersion: backup.schemaVersion + 1 });

    expect(run(file, '--db', db)).toBe(1);

    expect(complained).toStrictEqual([
      `This backup comes from a newer journeymapper (schema ${backup.schemaVersion + 1}). ` +
        'Update journeymapper, then restore it.',
    ]);
  });

  it('refuses a backup whose log does not give its state, leaving no database and no leftover', () => {
    const tables = { ...backup.tables, command_log: backup.tables.command_log.slice(0, -1) };
    const file = saveBackup('log.json', { ...backup, tables });

    expect(run(file, '--db', db)).toBe(1);

    expect(said).toStrictEqual([]);
    expect(complained).toStrictEqual([
      "The backup's command log doesn't give the state it holds, so nothing was restored.",
    ]);
    expectUntouched(db, exportsDir, before);
    expect(names(dirname(db))).not.toContain('blueprint.sqlite');
  });

  it('gives the usage line, exit 1, for every mistake in the arguments, and touches nothing', () => {
    const file = saveBackup();
    for (const args of [[], ['--db', db], [file, file], [file, '--bogus'], [file, '--db']]) {
      complained = [];
      expect(runRestore(args, environment()), JSON.stringify(args)).toBe(1);
      expect(complained, JSON.stringify(args)).toStrictEqual([
        'Usage: pnpm restore <backup.json> [--db <path>]',
      ]);
    }
    expect(said).toStrictEqual([]);
    expectUntouched(db, exportsDir, before);
    expect(vi.mocked(restoreBackup)).not.toHaveBeenCalled();
  });

  it('keeps the exports folder next to the default database too, when the restore is refused', () => {
    defaultDb = db;
    expect(run(join(work, 'nope.json'))).toBe(1);

    expectUntouched(db, exportsDir, before);
  });
});

describe('runRestore: what it was not ready for', () => {
  it('says it on one line with no stack when the database cannot be made', () => {
    const file = saveBackup();
    const blocker = join(folder, 'a-file');
    writeFileSync(blocker, 'x', 'utf8');

    expect(run(file, '--db', join(blocker, 'inside', 'blueprint.sqlite'))).toBe(1);

    expect(said).toStrictEqual([]);
    expect(complained).toHaveLength(1);
    expect(complained[0]).toMatch(/^The restore stopped: \S/u);
    expect(complained[0]).not.toContain('\n');
    expect(complained[0]).not.toContain('    at ');
  });
});
