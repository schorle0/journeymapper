// `pnpm dev` (B33, docs/APP-CONTRACT.md 3.1 and 6.1): builds the model, the seed, the server and the
// MCP server (so Claude Code and Claude Desktop can start apps/mcp/dist/index.js),
// then runs the local server and Vite's dev server side by side, each line of their output
// marked with its name. Arguments after `pnpm dev` go to the server, for example
// `pnpm dev --db data/try.sqlite --seed`. When either stops, or on Ctrl+C, both stop.
//
// Plain Node, no dependencies. Both children are started with `node` itself, never through a
// `pnpm` or `npx` wrapper: on Windows, ending a wrapper leaves the real process running.

import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { setTimeout } from 'node:timers';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WEB_DIR = resolve(ROOT, 'apps', 'web');
const SERVER_MAIN = resolve(ROOT, 'apps', 'server', 'dist', 'main.js');
const APP_URL = 'http://127.0.0.1:5173';

/** How long the children get to stop by themselves before they are made to. */
const STOP_GRACE_MS = 3000;

const COLOURS = { dev: 33, server: 36, web: 35 }; // yellow, cyan, magenta
const LABEL_WIDTH = Math.max(...Object.keys(COLOURS).map((name) => name.length));

/** The label in front of each line, coloured when the output is a terminal. */
function label(name, stream) {
  const text = `[${name}]`.padEnd(LABEL_WIDTH + 2);
  return stream.isTTY ? `\u001b[${COLOURS[name]}m${text}\u001b[39m` : text;
}

/** Writes one line of this script's own, marked as coming from `dev`. */
function say(line, stream = process.stdout) {
  stream.write(`${label('dev', stream)} ${line}\n`);
}

/** Terminal colour codes, so a line can be matched whatever colours it carries. */
function plain(line) {
  // eslint-disable-next-line no-control-regex -- the escape character is what is being removed
  return line.replace(/\u001b\[[0-9;]*m/g, '');
}

// pnpm passes on whatever follows `pnpm dev`; a leading `--` is only a separator.
const given = process.argv.slice(2);
const serverArgs = given[0] === '--' ? given.slice(1) : given;

/** Vite's command-line entry, a plain JavaScript file that `node` can run directly. */
function viteEntry() {
  const require = createRequire(resolve(WEB_DIR, 'package.json'));
  const packagePath = require.resolve('vite/package.json');
  const { bin } = JSON.parse(readFileSync(packagePath, 'utf8'));
  return resolve(dirname(packagePath), typeof bin === 'string' ? bin : bin.vite);
}

/** The environment for the children: colours stay on when this script writes to a terminal. */
function childEnv() {
  const env = { ...process.env };
  if (process.stdout.isTTY && env.FORCE_COLOR === undefined && env.NO_COLOR === undefined) {
    env.FORCE_COLOR = '1';
  }
  return env;
}

/** Builds the server, the MCP server and what they depend on. Resolves to the build's exit code. */
function build() {
  const args = [
    '--filter',
    '@journeymapper/server...',
    '--filter',
    '@journeymapper/mcp...',
    'build',
  ];
  // Under `pnpm dev`, pnpm says where its own script is, so it can run without a shell.
  const pnpm = process.env.npm_execpath;
  const child =
    pnpm !== undefined && /\.[cm]?js$/.test(pnpm)
      ? spawn(process.execPath, [pnpm, ...args], { cwd: ROOT, stdio: 'inherit' })
      : spawn('pnpm', args, { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' });
  return new Promise((resolveCode) => {
    child.on('error', (error) => {
      say(`Couldn't run the build: ${error.message}`, process.stderr);
      resolveCode(1);
    });
    child.on('exit', (code) => {
      resolveCode(code ?? 1);
    });
  });
}

// --- Running the two children ------------------------------------------------------------------

/** The running children by name. */
const running = new Map();
let stopping = false;
let exitCode = 0;
const ready = { server: false, web: false };

/** Copies a child's output line by line, each line marked with the child's name. */
function relay(name, from, to) {
  const lines = createInterface({ input: from, crlfDelay: Infinity });
  lines.on('line', (line) => {
    // Under `pnpm dev` the app is Vite's, so the server's "open that address" line would mislead.
    if (name === 'server' && plain(line).startsWith('Open that address in your browser.')) {
      return;
    }
    to.write(`${label(name, to)} ${line}\n`);
    noticeReady(name, plain(line));
  });
}

/** Says where to open the app once both the server and Vite have said they are listening. */
function noticeReady(name, line) {
  if (ready.server && ready.web) {
    return;
  }
  if (name === 'server' && line.includes('journeymapper is running at')) {
    ready.server = true;
  } else if (name === 'web' && line.includes('127.0.0.1:5173')) {
    ready.web = true;
  } else {
    return;
  }
  if (ready.server && ready.web) {
    say(`Open ${APP_URL}`);
  }
}

function start(name, args, cwd) {
  const child = spawn(process.execPath, args, {
    cwd,
    env: childEnv(),
    // No input: neither reads it, and Vite then leaves its keyboard shortcuts off.
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  running.set(name, child);
  relay(name, child.stdout, process.stdout);
  relay(name, child.stderr, process.stderr);
  child.on('error', (error) => {
    say(`Couldn't start the ${name}: ${error.message}`, process.stderr);
    stopped(name, 1);
  });
  child.on('exit', (code, signal) => {
    stopped(name, code ?? (signal === null ? 1 : 0));
  });
}

/** One child has stopped: if nobody asked for that, stop the other too. Exits when both have. */
function stopped(name, code) {
  if (!running.has(name)) {
    return;
  }
  running.delete(name);
  if (!stopping) {
    say(`The ${name} stopped (exit code ${code}), so the dev servers stop too.`, process.stderr);
    exitCode = code === 0 ? 1 : code;
    stopAll();
  }
  if (running.size === 0) {
    process.exit(exitCode);
  }
}

/** Asks every child to stop now, and makes sure after the grace period. */
function stopAll() {
  stopping = true;
  for (const child of running.values()) {
    // SIGTERM lets the server close its store; on Windows every signal ends the process at once.
    child.kill('SIGTERM');
  }
  forceAfterGrace();
}

let forcing = null;
function forceAfterGrace() {
  forcing ??= setTimeout(() => {
    for (const child of running.values()) {
      child.kill('SIGKILL');
    }
  }, STOP_GRACE_MS);
  forcing.unref();
}

// Ctrl+C in a terminal reaches the children as well as this script, and each stops itself (the
// server closes its store first). Sending them another signal would cut that short, so this
// script only waits, and steps in if they haven't stopped after the grace period. A second
// Ctrl+C stops them at once.
process.on('SIGINT', () => {
  if (stopping) {
    for (const child of running.values()) {
      child.kill('SIGKILL');
    }
    return;
  }
  stopping = true;
  if (running.size === 0) {
    process.exit(0);
  }
  setTimeout(stopAll, STOP_GRACE_MS).unref();
});
// A SIGTERM is meant for this script alone, so it is passed on.
process.on('SIGTERM', () => {
  if (running.size === 0) {
    process.exit(0);
  }
  stopAll();
});

// --- Main --------------------------------------------------------------------------------------

say('Building the model, the seed and the server…');
const built = await build();
if (built !== 0) {
  say(`The build failed (exit code ${built}), so nothing was started.`, process.stderr);
  process.exit(built);
}
if (stopping) {
  process.exit(0);
}

start('server', ['--disable-warning=ExperimentalWarning', SERVER_MAIN, ...serverArgs], ROOT);
start('web', [viteEntry()], WEB_DIR);
