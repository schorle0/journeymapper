import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { exportsDirOf } from './exports/writer.js';
import { parseCliArgs } from './http/cli-args.js';
import { startServer } from './http/server.js';
import type { RunningServer } from './http/server.js';
import { loadSeed } from './seed/load.js';
import { BlueprintStore } from './store/index.js';

// `node --disable-warning=ExperimentalWarning apps/server/dist/main.js`: opens the store,
// loads the demo with --seed when the store is empty, and serves the API and the built web app
// on 127.0.0.1 until SIGINT or SIGTERM (contract 3.1). It writes each released version's exports
// to an `exports` folder beside the database (DEPTH-CONTRACT 4.1). It makes no network calls.

/** This file sits in `apps/server/src` (or `dist`), three folders below the repo root. */
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

const DEFAULTS = {
  db: resolve(REPO_ROOT, 'data', 'blueprint.sqlite'),
  web: resolve(REPO_ROOT, 'apps', 'web', 'dist'),
};

/** The Vite dev server, which proxies `/api` here (B33). */
const DEV_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173'];

/** Loads the demo seed into an empty store. False, with the reason printed, when it failed. */
function seedIfEmpty(store: BlueprintStore, db: string): boolean {
  if (store.listServices().length > 0) {
    console.log(`${db} already holds a service, so --seed leaves it alone.`);
    return true;
  }
  const loaded = loadSeed(store, { now: new Date().toISOString() });
  if (!loaded.ok) {
    console.error(loaded.error.message);
    return false;
  }
  console.log(`Loaded the demo seed into ${db} (${loaded.value.entries} log entries).`);
  return true;
}

/** Plain words for the errors people meet when starting the server. */
function describeStartError(error: unknown, port: number): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
  if (code === 'EADDRINUSE') {
    return `Port ${port} is already in use. Stop whatever is using it, or pick another with --port <n>.`;
  }
  if (code === 'EACCES') {
    return `journeymapper isn't allowed to listen on port ${port}. Pick another with --port <n>.`;
  }
  return error instanceof Error ? error.message : String(error);
}

/** Starts everything and returns the exit code when it stops at once, or null while it runs. */
async function main(args: readonly string[]): Promise<number | null> {
  const parsed = parseCliArgs(args, DEFAULTS);
  if (!parsed.ok) {
    console.error(parsed.message);
    return 1;
  }
  const { port, seed } = parsed.options;
  const db = resolve(parsed.options.db);
  const webDir = resolve(parsed.options.web);

  const store = BlueprintStore.open(db);
  let server: RunningServer;
  try {
    if (seed && !seedIfEmpty(store, db)) {
      store.close();
      return 1;
    }
    server = await startServer({
      store,
      port,
      webDir,
      extraOrigins: DEV_ORIGINS,
      exportsDir: exportsDirOf(db),
    });
  } catch (error) {
    store.close();
    console.error(describeStartError(error, port));
    return 1;
  }
  console.log(`journeymapper is running at ${server.url}`);

  const shutdown = async (): Promise<void> => {
    try {
      await server.close();
    } catch (error) {
      console.error('The server did not close cleanly:', error);
      process.exitCode = 1;
    } finally {
      store.close();
    }
    console.log('journeymapper stopped.');
  };
  // Once only: a second Ctrl+C gets Node's default, which ends the process at once.
  const stop = (): void => {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    void shutdown();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  return null;
}

try {
  const code = await main(process.argv.slice(2));
  if (code !== null) {
    process.exitCode = code;
  }
} catch (error) {
  console.error(`journeymapper stopped: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
