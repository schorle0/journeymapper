import { existsSync, rmSync } from 'node:fs';

import { exportsDirOf } from '../exports/writer.js';

// What `pnpm seed --reset` deletes (B77): the database file with the SQLite files beside it, and
// the exports folder beside the database, since those exports belong to that database and a new
// one would find the old one's folders already in place. Nothing else in the folder is touched.

/** The files SQLite may keep beside the database. */
const SIBLING_SUFFIXES = ['-wal', '-shm', '-journal'];

/** What a reset found to delete. */
export interface Removed {
  /** The database file or one of the SQLite files beside it was there. */
  database: boolean;
  /** The exports folder beside the database was there. */
  exports: boolean;
}

/**
 * Deletes the database file at `databasePath`, any SQLite files beside it, and the exports folder
 * beside it (`exportsDirOf`), with everything in that folder. Nothing else. Says what was there.
 */
export function removeDatabase(databasePath: string): Removed {
  let database = false;
  for (const path of [databasePath, ...SIBLING_SUFFIXES.map((suffix) => databasePath + suffix)]) {
    if (existsSync(path)) {
      rmSync(path);
      database = true;
    }
  }
  const exportsDir = exportsDirOf(databasePath);
  const exports = existsSync(exportsDir);
  if (exports) {
    rmSync(exportsDir, { recursive: true });
  }
  return { database, exports };
}
