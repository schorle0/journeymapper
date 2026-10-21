import { lstatSync, readdirSync, rmdirSync, rmSync } from 'node:fs';
import type { Dirent } from 'node:fs';
import { join } from 'node:path';

// Clearing the exports beside a database (B83): `pnpm restore` and `pnpm seed --reset` make a new
// database whose exports would find the old database's folders already in place (B70, B77, B78),
// so they remove what the writer made there. They remove only that, because the folder may sit
// beside a database someone put anywhere: inside the exports folder, each journey folder's
// `version-<n>` and `version-<n>.partial-<pid>` folders, then a journey folder and the exports
// folder if that left them empty. Any other file, folder or link stays, and a link is never
// followed. The names are the writer's (`writer.ts`): `version-${number}`, and that with
// `.partial-${process.pid}` while it is being written.

/** The folder of a released version, and its partial folder while it is written. */
const WRITER_FOLDER = /^version-[1-9]\d*(?:\.partial-\d+)?$/u;

/** What clearing the exports folder did. */
export interface ClearedExports {
  /** The folders and links removed, as paths: version folders, then the folders left empty. */
  removed: string[];
  /** Something that isn't the writer's is left in the exports folder. */
  kept: boolean;
}

/** Whether the entry is a folder, or a link, that the writer's names may be given to. */
function isRemovable(entry: Dirent): boolean {
  return WRITER_FOLDER.test(entry.name) && (entry.isDirectory() || entry.isSymbolicLink());
}

/** What is in a folder, with each entry's kind. */
function entriesOf(path: string): Dirent[] {
  return readdirSync(path, { withFileTypes: true });
}

/** Removes a folder with what it holds, or a link without following it. */
function removeEntry(path: string, entry: Dirent): void {
  if (entry.isSymbolicLink()) {
    rmSync(path);
  } else {
    rmSync(path, { recursive: true });
  }
}

/**
 * Removes what the writer made inside `exportsDir` (see above) and says what it removed and
 * whether anything else is left there. A folder that doesn't exist, or that isn't a folder (a
 * link to one is left alone as well), has nothing to clear. Throws what `fs` throws when
 * something can't be removed.
 */
export function clearExports(exportsDir: string): ClearedExports {
  const root = lstatSync(exportsDir, { throwIfNoEntry: false });
  if (root === undefined) {
    return { removed: [], kept: false };
  }
  if (!root.isDirectory()) {
    return { removed: [], kept: true };
  }

  const removed: string[] = [];
  for (const journey of entriesOf(exportsDir)) {
    // A link named like a journey folder is not followed.
    if (!journey.isDirectory()) {
      continue;
    }
    const journeyDir = join(exportsDir, journey.name);
    const before = removed.length;
    for (const entry of entriesOf(journeyDir)) {
      if (isRemovable(entry)) {
        const path = join(journeyDir, entry.name);
        removeEntry(path, entry);
        removed.push(path);
      }
    }
    // Only a folder that this emptied: one that was empty before is not the writer's to remove.
    if (removed.length > before && entriesOf(journeyDir).length === 0) {
      rmdirSync(journeyDir);
      removed.push(journeyDir);
    }
  }
  const left = entriesOf(exportsDir).length;
  if (removed.length > 0 && left === 0) {
    rmdirSync(exportsDir);
    removed.push(exportsDir);
  }
  return { removed, kept: left > 0 };
}

/**
 * What `pnpm restore` and `pnpm seed --reset` say about clearing `exportsDir`, which they name as
 * `name`: that the exports beside the database were deleted when any were, then that other files
 * were kept when any are left.
 */
export function clearedLines(name: string, cleared: ClearedExports): string[] {
  return [
    ...(cleared.removed.length > 0 ? [`Deleted the exports beside it, ${name}.`] : []),
    ...(cleared.kept ? [`Kept other files in ${name}.`] : []),
  ];
}
