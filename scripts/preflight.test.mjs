import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import { checkEnvironment, compareVersions, requiredNodeOf } from './preflight.mjs';

// The checks `pnpm start` runs first (PACKAGING-CONTRACT 2): the pure function on its own, then
// the script itself in child processes, since what it exits with and prints is its whole job.

const SCRIPTS = dirname(fileURLToPath(import.meta.url));
const PREFLIGHT = join(SCRIPTS, 'preflight.mjs');
const REPO_ROOT = resolve(SCRIPTS, '..');

const REQUIRED = '22.13';

const oldNode = (version) =>
  `journeymapper needs Node 22.13 or later; this is Node ${version}. ` +
  'Install the current Node 22 LTS from nodejs.org and run pnpm start again.';
const NO_INSTALL = 'Run pnpm install first, then pnpm start.';

function check(nodeVersion, hasNodeModules = true) {
  return checkEnvironment({ nodeVersion, required: REQUIRED, hasNodeModules });
}

describe('compareVersions', () => {
  it('compares the numbers, not the text', () => {
    expect(compareVersions('22.9.0', '22.13')).toBeLessThan(0);
    expect(compareVersions('22.13.0', '22.9')).toBeGreaterThan(0);
    expect(compareVersions('9.0.0', '22.13')).toBeLessThan(0);
    expect(compareVersions('22.100.0', '22.13')).toBeGreaterThan(0);
  });

  it('treats a missing number as 0 and ignores what follows the numbers', () => {
    expect(compareVersions('22.13', '22.13.0')).toBe(0);
    expect(compareVersions('22', '22.0.0')).toBe(0);
    expect(compareVersions('22.13.0', '22.13')).toBe(0);
    expect(compareVersions('v22.13.0-nightly20260101', '22.13')).toBe(0);
    expect(compareVersions('22.13.1', '22.13')).toBeGreaterThan(0);
  });

  it('says so when a version has no numbers', () => {
    expect(() => compareVersions('latest', '22.13')).toThrow(
      'Can\'t read a version number from "latest".',
    );
  });
});

describe('requiredNodeOf', () => {
  it("takes the version from engines.node's >= range", () => {
    expect(requiredNodeOf('{"engines":{"node":">=22.13"}}')).toBe('22.13');
    expect(requiredNodeOf('{"engines":{"node":">= 24.1.2"}}')).toBe('24.1.2');
  });

  it.each([
    ['no engines', '{}'],
    ['no node', '{"engines":{}}'],
    ['a caret range', '{"engines":{"node":"^22.13"}}'],
    ['a range with an upper limit', '{"engines":{"node":">=22.13 <25"}}'],
    ['a number', '{"engines":{"node":22}}'],
  ])('refuses %s', (_name, text) => {
    expect(() => requiredNodeOf(text)).toThrow(/engines\.node isn't a >= range/);
  });

  it("reads this repo's own package.json", () => {
    expect(requiredNodeOf(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'))).toBe(REQUIRED);
  });
});

describe('checkEnvironment', () => {
  it.each(['22.12.0', '20.18.1', '22.9.0', '18.0.0', '9.11.2'])(
    'refuses Node %s, with the version in the message',
    (version) => {
      expect(check(version)).toBe(oldNode(version));
    },
  );

  it.each(['22.13.0', '22.13.1', '22.20.1', '22.100.0', '24.1.0', '30.0.0'])(
    'accepts Node %s',
    (version) => {
      expect(check(version)).toBeNull();
    },
  );

  it('refuses a missing node_modules, in one fixed line', () => {
    expect(check('22.20.1', false)).toBe(NO_INSTALL);
  });

  it('checks Node first: an old Node with no node_modules is told about Node only', () => {
    expect(check('20.18.1', false)).toBe(oldNode('20.18.1'));
  });

  it('names the major of the required version, and the required version as written', () => {
    expect(
      checkEnvironment({ nodeVersion: '22.1.0', required: '24.1', hasNodeModules: true }),
    ).toBe(
      'journeymapper needs Node 24.1 or later; this is Node 22.1.0. ' +
        'Install the current Node 24 LTS from nodejs.org and run pnpm start again.',
    );
  });
});

describe('the script', () => {
  const folders = [];
  afterAll(() => {
    for (const folder of folders) {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  /** A folder laid out like the repo (`scripts/preflight.mjs` beside a package.json). */
  function makeRepo({ engines = '>=22.13', installed }) {
    const folder = mkdtempSync(join(tmpdir(), 'journeymapper-preflight-'));
    folders.push(folder);
    mkdirSync(join(folder, 'scripts'));
    copyFileSync(PREFLIGHT, join(folder, 'scripts', 'preflight.mjs'));
    const packageJson = engines === null ? {} : { engines: { node: engines } };
    writeFileSync(join(folder, 'package.json'), JSON.stringify(packageJson));
    if (installed) {
      mkdirSync(join(folder, 'node_modules'));
    }
    return join(folder, 'scripts', 'preflight.mjs');
  }

  function run(script, fakeVersion) {
    const env = { ...process.env };
    delete env.JOURNEYMAPPER_PREFLIGHT_NODE_VERSION;
    if (fakeVersion !== undefined) {
      env.JOURNEYMAPPER_PREFLIGHT_NODE_VERSION = fakeVersion;
    }
    const result = spawnSync(process.execPath, [script], { env, encoding: 'utf8' });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  }

  it('exits 0 and prints nothing in this repo', () => {
    expect(run(PREFLIGHT)).toStrictEqual({ status: 0, stdout: '', stderr: '' });
  });

  it('exits 0 and prints nothing for a Node that is recent enough', () => {
    const script = makeRepo({ installed: true });
    expect(run(script, '22.13.0')).toStrictEqual({ status: 0, stdout: '', stderr: '' });
    expect(run(script, '24.1.0')).toStrictEqual({ status: 0, stdout: '', stderr: '' });
  });

  it.each(['22.12.0', '20.18.1'])(
    'exits 1 with the Node message on stderr for Node %s',
    (version) => {
      const script = makeRepo({ installed: true });
      expect(run(script, version)).toStrictEqual({
        status: 1,
        stdout: '',
        stderr: `${oldNode(version)}\n`,
      });
    },
  );

  it('exits 1 when node_modules is missing', () => {
    const script = makeRepo({ installed: false });
    expect(run(script)).toStrictEqual({ status: 1, stdout: '', stderr: `${NO_INSTALL}\n` });
  });

  it('puts the Node message first when both are wrong', () => {
    const script = makeRepo({ installed: false });
    expect(run(script, '20.18.1')).toStrictEqual({
      status: 1,
      stdout: '',
      stderr: `${oldNode('20.18.1')}\n`,
    });
  });

  it('says so, and exits 1, when package.json gives no Node range to check', () => {
    const script = makeRepo({ engines: null, installed: true });
    expect(run(script)).toStrictEqual({
      status: 1,
      stdout: '',
      stderr: "package.json's engines.node isn't a >= range, so the Node check can't run.\n",
    });
  });

  it('does nothing when it is imported, even for a Node that is too old', () => {
    const script = makeRepo({ installed: false });
    const result = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '--eval',
        `await import(${JSON.stringify(pathToFileURL(script).href)});`,
      ],
      {
        env: { ...process.env, JOURNEYMAPPER_PREFLIGHT_NODE_VERSION: '18.0.0' },
        encoding: 'utf8',
      },
    );
    expect({ status: result.status, stdout: result.stdout, stderr: result.stderr }).toStrictEqual({
      status: 0,
      stdout: '',
      stderr: '',
    });
  });
});
