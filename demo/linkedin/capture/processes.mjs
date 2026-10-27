// The processes capture.mjs starts: the built journeymapper server on a scratch database, and the
// demo's two scripts (build-example.mjs, record-branch.mjs). Each is a child of this process,
// spawned from `process.execPath` with its arguments as a list, never through a shell, and stopped
// before the capture ends.

import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';
import { setTimeout as delay } from 'node:timers/promises';

/** `node:sqlite` warns that it is experimental on Node 22; `pnpm start` passes this too. */
const QUIET_SQLITE = '--disable-warning=ExperimentalWarning';

/** How long the server may take to say where it runs. */
const START_LIMIT_MS = 30_000;

/** How long a process may take to exit after SIGTERM before it gets SIGKILL. */
const STOP_LIMIT_MS = 10_000;

/** How long one of the demo's scripts may run. */
const RUN_LIMIT_MS = 120_000;

/** The server's first start line, once it listens (PACKAGING-CONTRACT 2). */
const RUNNING_LINE = /^journeymapper is running at (http:\/\/127\.0\.0\.1:\d+)$/m;

/**
 * What a child must not inherit: anything that loads code into it, and proxy settings, which would
 * send a request for 127.0.0.1 somewhere else.
 */
const NOT_INHERITED = /^(NODE_OPTIONS|NODE_USE_ENV_PROXY|JOURNEYMAPPER_NETWORK_.*|.*_proxy)$/i;

/** A failure the capture explains in its own words, without a stack. */
export class Stop extends Error {}

export function stop(message) {
  throw new Stop(message);
}

export function say(line) {
  process.stderr.write(`${line}\n`);
}

function childEnvironment() {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !NOT_INHERITED.test(key)) env[key] = value;
  }
  return env;
}

function hasExited(child) {
  return child.exitCode !== null || child.signalCode !== null;
}

/** Resolves when the process has exited, at once if it already has. */
function exitOf(child) {
  if (hasExited(child)) return Promise.resolve({ code: child.exitCode, signal: child.signalCode });
  return new Promise((done) => {
    child.once('exit', (code, signal) => done({ code, signal }));
  });
}

/**
 * Resolves to what `promise` resolves to, or to null after `ms`; the timer is cleared either way,
 * so it never keeps the capture running once it is done.
 */
async function within(promise, ms) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((done) => {
        timer = setTimeout(() => done(null), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Resolves to the process's exit, or to null after `ms`. */
function exitWithin(child, ms) {
  return within(exitOf(child), ms);
}

/** SIGTERM, which the server takes as Ctrl+C; SIGKILL if it hasn't exited ten seconds later. */
async function stopChild(child) {
  if (hasExited(child)) return exitOf(child);
  child.kill('SIGTERM');
  const exit = await exitWithin(child, STOP_LIMIT_MS);
  if (exit !== null) return exit;
  child.kill('SIGKILL');
  return exitOf(child);
}

function spawnNode(args) {
  const child = spawn(process.execPath, args, {
    env: childEnvironment(),
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout += chunk));
  child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk));
  return { child, stdout: () => stdout, stderr: () => stderr };
}

/**
 * Starts the built server on `db`, on a free port the system picks (`--port 0`), without `--seed`,
 * and resolves once it says where it runs: `{ url, stop }`. `stop` waits until it has exited.
 */
export async function startServer(serverMain, db) {
  if (!existsSync(serverMain)) stop(`The server isn't built (${serverMain}). Run pnpm build.`);
  const run = spawnNode([QUIET_SQLITE, serverMain, '--db', db, '--port', '0']);
  const printed = () => `stdout: ${run.stdout()}\nstderr: ${run.stderr()}`;
  let stopped;
  const server = {
    url: '',
    stop() {
      stopped ??= stopChild(run.child);
      return stopped;
    },
  };
  try {
    server.url = await new Promise((done, fail) => {
      const timer = setTimeout(() => {
        fail(new Stop(`The server said nothing about where it runs in 30 s.\n${printed()}`));
      }, START_LIMIT_MS);
      run.child.stdout.on('data', () => {
        const match = RUNNING_LINE.exec(run.stdout());
        if (match !== null) {
          clearTimeout(timer);
          done(match[1]);
        }
      });
      run.child.once('error', (error) => {
        clearTimeout(timer);
        fail(error);
      });
      void exitOf(run.child).then((exit) => {
        clearTimeout(timer);
        fail(new Stop(`The server stopped before it ran (${JSON.stringify(exit)}).\n${printed()}`));
      });
    });
  } catch (error) {
    await server.stop();
    throw error;
  }
  return server;
}

/**
 * Runs one of the demo's scripts to the end and resolves to what it printed. Stops the capture,
 * with what the script said, if it fails or runs longer than two minutes.
 */
export async function runScript(script, args, what) {
  const run = spawnNode([script, ...args]);
  const exit = await within(
    new Promise((done, fail) => {
      run.child.once('error', fail);
      // 'close' comes after 'exit', once the output has been read to its end.
      run.child.once('close', (code, signal) => done({ code, signal }));
    }),
    RUN_LIMIT_MS,
  );
  if (exit === null) {
    await stopChild(run.child);
    stop(`${what} didn't finish in ${RUN_LIMIT_MS / 1000} s.\n${run.stderr()}`);
  }
  if (exit.code !== 0) {
    stop(`${what} stopped (${JSON.stringify(exit)}):\n${run.stderr().trim()}`);
  }
  return { stdout: run.stdout(), stderr: run.stderr() };
}

/**
 * The processes still running this MCP server for this journeymapper server: record-branch.mjs
 * starts it over stdio and closes it, so there should be none. Read from /proc, so only where
 * there is one (Linux, as in the cloud container); elsewhere none are found.
 */
function mcpProcesses(mcpEntry, origin) {
  if (!existsSync('/proc')) return [];
  const found = [];
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/.test(name) || Number(name) === process.pid) continue;
    let args;
    try {
      args = readFileSync(`/proc/${name}/cmdline`, 'utf8').split('\0');
    } catch {
      continue;
    }
    if (args.includes(mcpEntry) && args.includes(origin)) found.push(Number(name));
  }
  return found;
}

/**
 * Waits up to five seconds for the MCP server that record-branch.mjs started to be gone, then
 * stops any that is still there and says so. Resolves to how many it had to stop.
 */
export async function endMcp(mcpEntry, origin) {
  for (let tries = 0; tries < 50; tries += 1) {
    if (mcpProcesses(mcpEntry, origin).length === 0) return 0;
    await delay(100);
  }
  const left = mcpProcesses(mcpEntry, origin);
  for (const pid of left) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // gone already
    }
  }
  if (left.length > 0) say(`Stopped ${left.length} MCP server(s) that were still running.`);
  return left.length;
}
