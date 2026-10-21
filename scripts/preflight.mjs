// `pnpm start` runs this first (docs/PACKAGING-CONTRACT.md 2, B81): is this Node recent enough,
// and has `pnpm install` been run? On a failure it prints one plain line to stderr and exits 1;
// otherwise it prints nothing and exits 0.
//
// Plain Node, no dependencies, and only syntax that Node 16 understands: on an old Node this file
// has to run far enough to say what is wrong, so nothing here may fail to parse there.

import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

/** Only the test sets this: a Node version to check instead of the one that is running. */
const FAKE_NODE_VERSION = 'JOURNEYMAPPER_PREFLIGHT_NODE_VERSION';

/** The numbers of a version such as `22.13`, `22.13.1` or `v22.9.0-nightly`; missing ones are 0. */
function versionParts(version) {
  const match = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(version);
  if (match === null) {
    throw new Error(`Can't read a version number from "${version}".`);
  }
  return [Number(match[1]), Number(match[2] || 0), Number(match[3] || 0)];
}

/** Negative when `a` is the older version, positive when it is newer, 0 when they are the same. */
export function compareVersions(a, b) {
  const left = versionParts(a);
  const right = versionParts(b);
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) {
      return left[index] - right[index];
    }
  }
  return 0;
}

/** The oldest Node that `engines.node` allows (`>=22.13` gives `22.13`), from package.json's text. */
export function requiredNodeOf(packageJsonText) {
  const range = JSON.parse(packageJsonText)?.engines?.node;
  const match = typeof range === 'string' ? /^>=\s*(\d+(?:\.\d+){0,2})$/.exec(range.trim()) : null;
  if (match === null) {
    throw new Error("package.json's engines.node isn't a >= range, so the Node check can't run.");
  }
  return match[1];
}

/**
 * The one line to print when this computer can't start journeymapper, or null when it can. The
 * Node version is checked first, so an old Node isn't also told to install.
 */
export function checkEnvironment({ nodeVersion, required, hasNodeModules }) {
  if (compareVersions(nodeVersion, required) < 0) {
    const major = required.split('.')[0];
    return (
      `journeymapper needs Node ${required} or later; this is Node ${nodeVersion}. ` +
      `Install the current Node ${major} LTS from nodejs.org and run pnpm start again.`
    );
  }
  if (!hasNodeModules) {
    return 'Run pnpm install first, then pnpm start.';
  }
  return null;
}

/** True when this file is the one `node` was started with, not one that imported it. */
function runDirectly() {
  const entry = process.argv[1];
  if (entry === undefined) {
    return false;
  }
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  let problem;
  try {
    problem = checkEnvironment({
      nodeVersion: process.env[FAKE_NODE_VERSION] || process.versions.node,
      required: requiredNodeOf(readFileSync(join(root, 'package.json'), 'utf8')),
      hasNodeModules: existsSync(join(root, 'node_modules')),
    });
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
  if (problem !== null) {
    process.stderr.write(`${problem}\n`);
    process.exitCode = 1;
  }
}

if (runDirectly()) {
  main();
}
