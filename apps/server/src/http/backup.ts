import type { Handler } from './api.js';

// `GET /api/backup` (PACKAGING-CONTRACT 3.3, B78): the JSON backup of every row of every table,
// as `BlueprintStore.exportBackup` reads them in one transaction, stamped with the server's clock.
// It answers like the other GET routes, to any client that addresses the server by its own host,
// and the browser saves it under the file name `backupFileName` gives. The text is the backup
// with two-space indentation and a final newline (3.1), the exact text `pnpm restore` reads back.

/** The backup's file name: its `exportedAt` is UTC, so its first ten characters are the UTC date. */
export function backupFileName(exportedAt: string): string {
  return `journeymapper-backup-${exportedAt.slice(0, 10)}.json`;
}

/** `GET /api/backup`. A HEAD request gets the headers only; Node leaves the body out. */
const getBackup: Handler = ({ context, res }) => {
  const backup = context.store.exportBackup(context.now());
  const text = `${JSON.stringify(backup, null, 2)}\n`;
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Disposition': `attachment; filename="${backupFileName(backup.exportedAt)}"`,
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
  });
  res.end(text);
};

/** The backup handlers, for the route table. */
export const backupHandlers = { get: getBackup } as const satisfies Record<string, Handler>;
