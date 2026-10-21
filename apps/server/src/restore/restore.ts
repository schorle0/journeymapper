import { lstatSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { clearedLines, clearExports } from '../exports/clear.js';
import { exportsDirOf } from '../exports/writer.js';
import { restoreBackup } from '../store/index.js';
import type { RestoreSummary } from '../store/index.js';

// What `pnpm restore <backup.json> [--db <path>]` does (PACKAGING-CONTRACT 3.4, B78), kept apart
// from `cli.ts`, which runs at import, so it can be tested with the paths and the output injected.
// It parses the arguments, refuses a database that exists before it looks at anything else, reads
// the file and has `restoreBackup` build the new database. Only once that has succeeded does it
// clear the exports beside the database, which belong to whatever database was there before: so
// a backup that is refused changes nothing at all. Clearing removes only what the writer made
// there (B83, `exports/clear.ts`). It says what went wrong in one plain line, never a stack
// trace.

export const USAGE = 'Usage: pnpm restore <backup.json> [--db <path>]';

/** What the command line asks for: the backup file and the database to make, both as given. */
export type RestoreArgsResult =
  { ok: true; file: string; db: string | undefined } | { ok: false; message: string };

/**
 * Parses the arguments after `cli.js`: one backup file, and `--db <path>` or `--db=<path>`, as
 * `main.js` takes its `--db`, with a repeated `--db` keeping its last value. No file, a second
 * one, an option that isn't `--db`, or a `--db` without a value gives the usage line.
 */
export function parseRestoreArgs(args: readonly string[]): RestoreArgsResult {
  const failure: RestoreArgsResult = { ok: false, message: USAGE };
  let file: string | undefined;
  let db: string | undefined;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? '';
    if (!arg.startsWith('-')) {
      if (file !== undefined) {
        return failure;
      }
      file = arg;
      continue;
    }
    const equals = arg.startsWith('--') ? arg.indexOf('=') : -1;
    const name = equals === -1 ? arg : arg.slice(0, equals);
    if (name !== '--db') {
      return failure;
    }
    let value = equals === -1 ? undefined : arg.slice(equals + 1);
    if (value === undefined) {
      const next = args[index + 1];
      if (next !== undefined && !next.startsWith('--')) {
        value = next;
        index += 1;
      }
    }
    if (value === undefined || value === '') {
      return failure;
    }
    db = value;
  }
  return file === undefined ? failure : { ok: true, file, db };
}

/** The default database, `data/blueprint.sqlite` at the repo root, for the module `cli.ts` is. */
export function defaultDatabase(cliUrl: string): string {
  // `cli.ts` sits in `apps/server/src/restore` (or `dist/restore`), four folders below the root.
  const root = resolve(dirname(fileURLToPath(cliUrl)), '..', '..', '..', '..');
  return resolve(root, 'data', 'blueprint.sqlite');
}

/** `1 journey`, `2 journeys`. */
function counted(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * What a restore made, in words: `2 journeys, 3 versions and 1 decision`. A kind that has none is
 * left out, `and` comes before the last, and a backup with nothing in it is `nothing`.
 */
export function describeCounts(counts: RestoreSummary['counts']): string {
  const parts = [
    counts.journeys > 0 ? counted(counts.journeys, 'journey', 'journeys') : '',
    counts.versions > 0 ? counted(counts.versions, 'version', 'versions') : '',
    counts.branches > 0 ? counted(counts.branches, 'branch', 'branches') : '',
    counts.suggestions > 0 ? counted(counts.suggestions, 'suggestion', 'suggestions') : '',
    counts.proposals > 0 ? counted(counts.proposals, 'proposal', 'proposals') : '',
    counts.decisions > 0 ? counted(counts.decisions, 'decision', 'decisions') : '',
    counts.investigations > 0
      ? counted(counts.investigations, 'investigation', 'investigations')
      : '',
  ].filter((part) => part !== '');
  const last = parts.pop();
  if (last === undefined) {
    return 'nothing';
  }
  return parts.length === 0 ? last : `${parts.join(', ')} and ${last}`;
}

/** The refusal for a database that exists (3.4), said the same whenever it is found. */
export function existsMessage(db: string): string {
  return (
    `${db} already exists. Stop journeymapper, then move or rename that file and run pnpm ` +
    'restore again, or restore to another file with --db <path>.'
  );
}

/** What `runRestore` works with. */
export interface RestoreEnvironment {
  /** What a relative path is relative to: the working directory, as for `main.js`. */
  cwd: string;
  /** The database made when the arguments give no `--db`; absolute. */
  defaultDb: string;
  /** Prints a line to the person. */
  say: (line: string) => void;
  /** Prints a line about what went wrong. */
  complain: (line: string) => void;
}

/** Whether anything is at the path, a link that leads nowhere included, as `restoreBackup` asks. */
function exists(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
}

/** What went wrong with a file read, in a few words. */
export function readProblem(error: unknown): string {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : '';
  switch (code) {
    case 'ENOENT':
    case 'ENOTDIR':
      return 'no such file';
    case 'EISDIR':
      return "that's a folder, not a file";
    case 'EACCES':
    case 'EPERM':
      return 'permission denied';
    default:
      return typeof code === 'string' && code !== '' ? `the system says ${code}` : 'unreadable';
  }
}

/** The backup file's text parsed as JSON, or the one line that says why it isn't. */
function readBackupFile(file: string): { ok: true; value: unknown } | { ok: false; line: string } {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    return { ok: false, line: `Can't read ${file}: ${readProblem(error)}.` };
  }
  try {
    // Some editors save UTF-8 with a byte order mark, which JSON.parse refuses.
    return { ok: true, value: JSON.parse(text.replace(/^\uFEFF/u, '')) as unknown };
  } catch {
    return {
      ok: false,
      line: `${file} isn't JSON, so it can't be a journeymapper backup.`,
    };
  }
}

/** An unexpected error as the one line that says it stopped: no stack trace, no line breaks. */
export function stoppedLine(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return `The restore stopped: ${message.replace(/\s*\r?\n\s*/gu, ' ').trim()}`;
}

/**
 * Clears what the writer made in the exports folder beside the new database (B83) and says so.
 * Returns the line to complain with when something can't be removed.
 */
function clearOldExports(db: string, say: (line: string) => void): string | null {
  const exportsDir = exportsDirOf(db);
  try {
    for (const line of clearedLines(exportsDir, clearExports(exportsDir))) {
      say(line);
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message.replace(/\.$/u, '') : String(error);
    return (
      `The backup is restored into ${db}, but the exports beside it, ${exportsDir}, ` +
      `couldn't be deleted (${reason}). Delete the version folders in it yourself before you ` +
      'start journeymapper.'
    );
  }
  return null;
}

/**
 * Runs a restore and returns the exit code. In this order: the arguments; a database that exists
 * is refused; the file is read and parsed; `restoreBackup` checks it, builds the database, checks
 * that its log gives its state and renames it into place; and only then are the writer's folders
 * in the exports folder beside the database removed, so a refused backup changes nothing. If they
 * can't be removed the database is restored and the code is 1, since stale exports would be
 * served for the new database (B77). Anything unexpected is one line, not a stack trace.
 */
export function runRestore(args: readonly string[], env: RestoreEnvironment): number {
  try {
    const parsed = parseRestoreArgs(args);
    if (!parsed.ok) {
      env.complain(parsed.message);
      return 1;
    }
    const file = resolve(env.cwd, parsed.file);
    const db = parsed.db === undefined ? env.defaultDb : resolve(env.cwd, parsed.db);

    if (exists(db)) {
      env.complain(existsMessage(db));
      return 1;
    }
    const read = readBackupFile(file);
    if (!read.ok) {
      env.complain(read.line);
      return 1;
    }

    const restored = restoreBackup(read.value, db);
    if (!restored.ok) {
      // `EXISTS` is a file that appeared since the check above.
      env.complain(restored.error.code === 'EXISTS' ? existsMessage(db) : restored.error.message);
      return 1;
    }

    const stale = clearOldExports(db, env.say);
    if (stale !== null) {
      env.complain(stale);
      return 1;
    }
    env.say(
      `Restored ${describeCounts(restored.value.counts)} into ${db}. ` +
        'Start journeymapper with pnpm start.',
    );
    return 0;
  } catch (error) {
    env.complain(stoppedLine(error));
    return 1;
  }
}
