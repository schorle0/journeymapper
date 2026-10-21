import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type * as ServerModule from '@journeymapper/server';
import type { LoadedSeed } from '@journeymapper/server';
import type { Fixtures } from '@playwright/test';

import { SEED_NOW } from './fixtures.js';

// journeymapper's own Node processes, started the way a person starts them, for the end-to-end
// tests that need the real thing rather than the in-process server of the fixtures: the built
// server (`node apps/server/dist/main.js`, PACKAGING-CONTRACT 2) and the built restore command
// (`node apps/server/dist/restore/cli.js`, 3.4), each as a child process of the test, with the
// network hook loaded when a test asks for it (5.1, B80). Also the hook's log, read back.
//
// Every process is spawned from `process.execPath` with its arguments as a list, never through a
// shell, so paths with spaces and Windows both work. The `sandbox` fixture gives each test a
// temporary folder and stops every process the test started, even when the test fails, before the
// folder is removed.

/** The repo's root: this file is in `apps/web/e2e`. */
const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** The network hook (PACKAGING-CONTRACT 5.1), as the file URL `node --import` takes. */
export const HOOK_URL = pathToFileURL(join(REPO_ROOT, 'scripts', 'network', 'hook.mjs')).href;

/** The built server. `pnpm test:e2e` and `pnpm check:network` build it first. */
const SERVER_MAIN = join(REPO_ROOT, 'apps', 'server', 'dist', 'main.js');

/** The built restore command, as `pnpm restore` runs it. */
const RESTORE_CLI = join(REPO_ROOT, 'apps', 'server', 'dist', 'restore', 'cli.js');

/** `node:sqlite` warns that it is experimental on Node 22; `pnpm start` passes this too (B33). */
const QUIET_SQLITE = '--disable-warning=ExperimentalWarning';

/** How long a server may take to say where it runs. */
const START_LIMIT_MS = 30_000;

/** How long a process may take to exit after SIGTERM before it gets SIGKILL. */
const STOP_LIMIT_MS = 10_000;

/** How long a command such as the restore may run. */
const RUN_LIMIT_MS = 60_000;

function requireBuilt(file: string, what: string): void {
  if (!existsSync(file)) {
    throw new Error(`The ${what} isn't built in ${file}. Run pnpm test:e2e, or pnpm build.`);
  }
}

// --- Environments --------------------------------------------------------------------------------

/**
 * What a child process must not inherit from the test runner: anything that loads code into it
 * (the runner sets NODE_OPTIONS), the hook's own settings, which each start gives explicitly, and
 * proxy settings, which would send a request somewhere else than it was addressed to.
 */
const NOT_INHERITED = /^(NODE_OPTIONS|NODE_USE_ENV_PROXY|JOURNEYMAPPER_NETWORK_.*|.*_proxy)$/i;

/** This process's environment without what is `NOT_INHERITED`, with `extra` on top. */
export function childEnvironment(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !NOT_INHERITED.test(key)) {
      env[key] = value;
    }
  }
  return { ...env, ...extra };
}

/** The hook's settings: log every attempt to `log`, and block any that isn't local (5.1). */
export function hookSettings(log: string): Record<string, string> {
  return { JOURNEYMAPPER_NETWORK_LOG: log, JOURNEYMAPPER_NETWORK_BLOCK: '1' };
}

/** Node's arguments that load the hook, when there is a log to write to. */
function hookArgs(log: string | undefined): string[] {
  return log === undefined ? [] : ['--import', HOOK_URL];
}

// --- Processes -----------------------------------------------------------------------------------

/** How a process ended. */
export interface Exit {
  code: number | null;
  signal: NodeJS.Signals | null;
}

function hasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

/** Resolves when the process has exited, at once if it already has. */
function exitOf(child: ChildProcess): Promise<Exit> {
  if (hasExited(child)) {
    return Promise.resolve({ code: child.exitCode, signal: child.signalCode });
  }
  return new Promise((resolve) => {
    child.once('exit', (code, signal) => {
      resolve({ code, signal });
    });
  });
}

/** Resolves to the process's exit, or to null after `ms`. */
function exitWithin(child: ChildProcess, ms: number): Promise<Exit | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      resolve(null);
    }, ms);
    void exitOf(child).then((exit) => {
      clearTimeout(timer);
      resolve(exit);
    });
  });
}

/**
 * Stops a process: SIGTERM, which the server takes as Ctrl+C (on Windows Node ends the process at
 * once), then waits for it to exit, and if it hasn't within ten seconds, SIGKILL and waits again.
 */
async function stopChild(child: ChildProcess): Promise<Exit> {
  if (hasExited(child)) {
    return exitOf(child);
  }
  child.kill('SIGTERM');
  const exit = await exitWithin(child, STOP_LIMIT_MS);
  if (exit !== null) {
    return exit;
  }
  child.kill('SIGKILL');
  return exitOf(child);
}

/**
 * A test's temporary folder and the processes it starts there. After the test, whatever happened
 * in it, `close` runs the cleanups it was given and stops every process still running, then the
 * folder is removed: a database a server still holds open can't be removed on Windows.
 */
export class Sandbox {
  readonly #children = new Set<ChildProcess>();
  readonly #cleanups: (() => Promise<unknown>)[] = [];

  /** The test's own temporary folder, empty to begin with. */
  constructor(readonly folder: string) {}

  /** Keeps a process to stop after the test if it is still running then. */
  track(child: ChildProcess): void {
    this.#children.add(child);
  }

  /** Runs `cleanup` after the test, before the processes are stopped, such as closing a client. */
  defer(cleanup: () => Promise<unknown>): void {
    this.#cleanups.push(cleanup);
  }

  /** Runs the cleanups, then stops every process still running. Never throws. */
  async close(): Promise<void> {
    for (const cleanup of this.#cleanups.splice(0).reverse()) {
      await cleanup().catch(() => undefined);
    }
    await Promise.all([...this.#children].map((child) => stopChild(child)));
    this.#children.clear();
  }
}

/** Spawns `node` with `args`, never through a shell, and keeps the process in the sandbox. */
function spawnNode(sandbox: Sandbox, args: readonly string[], env: Record<string, string>) {
  const child = spawn(process.execPath, args, {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  sandbox.track(child);
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    stdout += chunk;
  });
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    stderr += chunk;
  });
  return { child, stdout: () => stdout, stderr: () => stderr };
}

/** What a command printed and how it ended. */
export interface NodeRun extends Exit {
  stdout: string;
  stderr: string;
}

/**
 * Runs `node` with `args` to the end and resolves to how it ended and what it printed. A run that
 * takes longer than a minute is stopped and fails.
 */
export async function runNode(
  sandbox: Sandbox,
  args: readonly string[],
  env: Record<string, string>,
): Promise<NodeRun> {
  const run = spawnNode(sandbox, args, env);
  // 'close' comes after 'exit', once the output has been read to its end.
  const exit = await new Promise<Exit | null>((resolve, reject) => {
    const timer = setTimeout(() => {
      resolve(null);
    }, RUN_LIMIT_MS);
    run.child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    run.child.once('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal });
    });
  });
  if (exit === null) {
    await stopChild(run.child);
    throw new Error(
      `node ${args.join(' ')} didn't finish in ${RUN_LIMIT_MS / 1000} s.\n` +
        `stdout: ${run.stdout()}\nstderr: ${run.stderr()}`,
    );
  }
  return { ...exit, stdout: run.stdout(), stderr: run.stderr() };
}

// --- The built server ----------------------------------------------------------------------------

/** The built server, running as a child process of the test. */
export interface ServerProcess {
  /** `http://127.0.0.1:<port>`, as its first start line says. */
  readonly url: string;
  /** The database it was started on. */
  readonly db: string;
  /** What it has printed so far. */
  stdout(): string;
  stderr(): string;
  /** Stops it with SIGTERM and waits until it has exited. Stopping twice waits for the same exit. */
  stop(): Promise<Exit>;
}

/** The first start line (PACKAGING-CONTRACT 2), which comes once the server listens. */
const RUNNING_LINE = /^journeymapper is running at (http:\/\/127\.0\.0\.1:\d+)$/m;

export interface ServerStart {
  /** The SQLite file. */
  db: string;
  /** `--seed`: load the demo into an empty database. */
  seed: boolean;
  /** Load the network hook, blocking on, logging to this file (5.1). */
  networkLog?: string;
}

/**
 * Starts the built server as `pnpm start` does, on a free port (`--port 0`), and resolves once
 * it says where it runs. Fails with what it printed if it stops first or says nothing for thirty
 * seconds.
 */
export async function startServerProcess(
  sandbox: Sandbox,
  { db, seed, networkLog }: ServerStart,
): Promise<ServerProcess> {
  requireBuilt(SERVER_MAIN, 'server');
  const args = [
    QUIET_SQLITE,
    ...hookArgs(networkLog),
    SERVER_MAIN,
    '--db',
    db,
    '--port',
    '0',
    ...(seed ? ['--seed'] : []),
  ];
  const env = childEnvironment(networkLog === undefined ? {} : hookSettings(networkLog));
  const run = spawnNode(sandbox, args, env);
  const printed = () => `stdout: ${run.stdout()}\nstderr: ${run.stderr()}`;

  const url = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`The server said nothing about where it runs in 30 s.\n${printed()}`));
    }, START_LIMIT_MS);
    const look = () => {
      const match = RUNNING_LINE.exec(run.stdout());
      if (match?.[1] !== undefined) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    };
    run.child.stdout.on('data', look);
    run.child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    void exitOf(run.child).then((exit) => {
      clearTimeout(timer);
      reject(
        new Error(`The server stopped before it ran (${JSON.stringify(exit)}).\n${printed()}`),
      );
    });
  });

  let stopped: Promise<Exit> | undefined;
  return {
    url,
    db,
    stdout: run.stdout,
    stderr: run.stderr,
    stop() {
      stopped ??= stopChild(run.child);
      return stopped;
    },
  };
}

// --- The built restore command -------------------------------------------------------------------

/**
 * Runs the built restore command as `pnpm restore <file> --db <db>` does, to the end. With
 * `networkLog`, the network hook is loaded, blocking on, logging to that file.
 */
export function runRestore(
  sandbox: Sandbox,
  file: string,
  db: string,
  { networkLog }: { networkLog?: string } = {},
): Promise<NodeRun> {
  requireBuilt(RESTORE_CLI, 'restore command');
  const env = childEnvironment(networkLog === undefined ? {} : hookSettings(networkLog));
  return runNode(
    sandbox,
    [QUIET_SQLITE, ...hookArgs(networkLog), RESTORE_CLI, file, '--db', db],
    env,
  );
}

/** The lines a process printed, without the final line break. */
export function linesOf(text: string): string[] {
  const trimmed = text.replace(/\r\n/g, '\n').replace(/\n$/, '');
  return trimmed === '' ? [] : trimmed.split('\n');
}

// --- The hook's log ------------------------------------------------------------------------------

/** One attempt as the hook logs it (PACKAGING-CONTRACT 5.1). */
export interface NetworkAttempt {
  pid: number;
  script: string | null;
  kind: 'tcp' | 'udp' | 'dns' | 'ipc';
  host: string;
  port: number | null;
  local: boolean;
}

const KINDS: readonly string[] = ['tcp', 'udp', 'dns', 'ipc'];

function isAttempt(value: unknown): value is NetworkAttempt {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const entry = value as Record<string, unknown>;
  return (
    typeof entry['pid'] === 'number' &&
    (entry['script'] === null || typeof entry['script'] === 'string') &&
    typeof entry['kind'] === 'string' &&
    KINDS.includes(entry['kind']) &&
    typeof entry['host'] === 'string' &&
    (entry['port'] === null || typeof entry['port'] === 'number') &&
    typeof entry['local'] === 'boolean'
  );
}

/**
 * Every attempt in a hook's log, in order. The file must exist: the hook makes it as it loads, so
 * a missing file means the hook was never there. A line that isn't an attempt fails, rather than
 * being skipped, so a damaged log can't pass the check.
 */
export function readNetworkLog(file: string): NetworkAttempt[] {
  return linesOf(readFileSync(file, 'utf8')).map((line, index) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new Error(`Line ${index + 1} of ${file} isn't JSON: ${line}`);
    }
    if (!isAttempt(parsed)) {
      throw new Error(`Line ${index + 1} of ${file} isn't an attempt as the hook logs it: ${line}`);
    }
    return parsed;
  });
}

/** The attempts that weren't to this computer: every one the hook didn't mark local. */
export function outboundAttempts(attempts: readonly NetworkAttempt[]): NetworkAttempt[] {
  return attempts.filter((attempt) => !attempt.local);
}

// --- The seed ------------------------------------------------------------------------------------

/**
 * The ids a server started with `--seed` has for the seed's service, journeys, branches and flow.
 * Seed ids are made from readable keys and never from the clock (`seed/src/ids.ts`), so loading
 * the plan into a throwaway store here gives exactly the ones the server's own load gave.
 */
export async function seedAsLoaded(): Promise<LoadedSeed> {
  // Loaded here rather than at the top, as in fixtures.ts: listing the tests doesn't load node:sqlite.
  const { BlueprintStore, loadSeed }: typeof ServerModule = await import('@journeymapper/server');
  const store = BlueprintStore.open(':memory:');
  try {
    const loaded = loadSeed(store, { now: SEED_NOW });
    if (!loaded.ok) {
      throw new Error(`The seed failed to load: ${loaded.error.message}`);
    }
    return loaded.value;
  } finally {
    store.close();
  }
}

// --- The fixture ---------------------------------------------------------------------------------

/**
 * The `sandbox` fixture, for a spec to add to the fixtures of fixtures.ts:
 * `test.extend<{ sandbox: Sandbox }>(sandboxFixture)`. A temporary folder of the test's own, and
 * every process the test starts in it; after the test, whatever happened, the processes are
 * stopped and then the folder is removed.
 */
export const sandboxFixture: Fixtures<{ sandbox: Sandbox }> = {
  // eslint-disable-next-line no-empty-pattern -- Playwright reads a fixture's needs from this pattern.
  sandbox: async ({}, provide) => {
    const sandbox = new Sandbox(mkdtempSync(join(tmpdir(), 'journeymapper-e2e-processes-')));
    try {
      await provide(sandbox);
    } finally {
      await sandbox.close();
      rmSync(sandbox.folder, { recursive: true, force: true });
    }
  },
};
