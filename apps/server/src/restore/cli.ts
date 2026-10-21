import { defaultDatabase, runRestore, stoppedLine } from './restore.js';

// `pnpm restore <backup.json> [--db <path>]` (PACKAGING-CONTRACT 3.4): restores a JSON backup,
// as `GET /api/backup` gives it, into a new database, `data/blueprint.sqlite` at the repo root
// unless `--db` says otherwise. It never overwrites a database. Everything it does is in
// `restore.ts`, which is tested on its own; this file only runs it. It makes no network calls.

try {
  process.exitCode = runRestore(process.argv.slice(2), {
    cwd: process.cwd(),
    defaultDb: defaultDatabase(import.meta.url),
    say: (line) => {
      console.log(line);
    },
    complain: (line) => {
      console.error(line);
    },
  });
} catch (error) {
  console.error(stoppedLine(error));
  process.exitCode = 1;
}
