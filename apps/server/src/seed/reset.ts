import { existsSync, rmSync } from 'node:fs';

import { clearExports } from '../exports/clear.js';
import type { ClearedExports } from '../exports/clear.js';
import { exportsDirOf } from '../exports/writer.js';

// What `pnpm seed --reset` deletes (B77, B83): the database file with the SQLite files beside it,
// and what the writer made in the exports folder beside the database, since those exports belong
// to that database and a new one would find the old one's folders already in place. Nothing else
// in the folder is touched, and nothing else in the exports folder either.

/** The files SQLite may keep beside the database. */
const SIBLING_SUFFIXES = ['-wal', '-shm', '-journal'];

/** What a reset found to delete. */
export interface Removed {
  /** The database file or one of the SQLite files beside it was there. */
  database: boolean;
  /** What clearing the exports folder beside the database removed, and whether it left files. */
  exports: ClearedExports;
}

/**
 * Deletes the database file at `databasePath`, any SQLite files beside it, and what the writer
 * made in the exports folder beside it (`exportsDirOf`, `clearExports`). Nothing else. Says what
 * was there.
 */
export function removeDatabase(databasePath: string): Removed {
  let database = false;
  for (const path of [databasePath, ...SIBLING_SUFFIXES.map((suffix) => databasePath + suffix)]) {
    if (existsSync(path)) {
      rmSync(path);
      database = true;
    }
  }
  return { database, exports: clearExports(exportsDirOf(databasePath)) };
}
