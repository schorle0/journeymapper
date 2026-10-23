import { spawn } from 'node:child_process';
import { Buffer } from 'node:buffer';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { crc32, inflateRawSync } from 'node:zlib';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DEFAULT_SERVER_URL, LOOPBACK_ONLY_MESSAGE, parseConfig } from '../apps/mcp/src/config.ts';
import { PROMPTS } from '../apps/mcp/src/prompts/index.ts';
import { RESOURCES } from '../apps/mcp/src/resources/index.ts';
import { MCP_SERVER_INSTRUCTIONS, MCP_SERVER_VERSION } from '../apps/mcp/src/server.ts';
import { startSeededServer } from '../apps/mcp/src/testing.ts';
import { TOOLS } from '../apps/mcp/src/tools/index.ts';
import {
  BUNDLE_PATH,
  MCPB_PATH,
  SERVER_ENTRY,
  buildManifest,
  createZip,
  manifestText,
} from './package-claude.mjs';

// The one-step install for Claude (docs/CONTEXT-CONTRACT.md 4, B85): the plugin's JSON files, the
// zip writer on its own and the packager in a fixture folder, then what `pnpm build` really wrote,
// the bundled server and the `.mcpb`, and the bundle answering over stdio like `dist/index.js`.
// The tests that need `pnpm build`'s output build what is missing or out of date themselves, as
// `apps/mcp/src/stdio.test.ts` does, under the same lock.

const SCRIPTS = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPTS, '..');
const PACKAGER = join(SCRIPTS, 'package-claude.mjs');
const MODEL_DIR = join(REPO_ROOT, 'packages', 'model');
const MCP_DIR = join(REPO_ROOT, 'apps', 'mcp');
const PLUGIN_DIR = join(REPO_ROOT, 'plugins', 'journeymapper');
const BUNDLE = join(REPO_ROOT, BUNDLE_PATH);
const MCPB = join(REPO_ROOT, MCPB_PATH);
const BUILT_ENTRY = join(MCP_DIR, 'dist', 'index.js');
const BUILT_SERVER = join(MCP_DIR, 'dist', 'server.js');
const AUTHOR = 'Sebastian Nause-Blüml';
const NEWLINE = '\n';

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

/** The contract's manifest (4.3), written out in full and in its order. */
function contractManifest(version) {
  return {
    manifest_version: '0.3',
    name: 'journeymapper',
    display_name: 'journeymapper',
    version,
    description: expect.any(String),
    author: { name: AUTHOR },
    server: {
      type: 'node',
      entry_point: 'server/journeymapper-mcp.mjs',
      mcp_config: {
        command: 'node',
        args: [
          '${__dirname}/server/journeymapper-mcp.mjs',
          '--server',
          '${user_config.server_url}',
        ],
      },
    },
    user_config: {
      server_url: {
        type: 'string',
        title: 'journeymapper address',
        description: 'Where journeymapper runs on this computer.',
        default: 'http://127.0.0.1:4280',
        required: false,
      },
    },
  };
}

/** Asserts two buffers hold the same bytes; `toStrictEqual` takes seconds on a megabyte. */
function expectSameBytes(actual, expected, what) {
  expect(Buffer.isBuffer(actual) && actual.equals(expected), `${what}: the same bytes`).toBe(true);
}

// --- A small zip reader ------------------------------------------------------------------------
// Reads a zip the way an unpacker must, and throws on anything inconsistent: the end record, the
// central directory, every local header against its directory entry, the data against its CRC and
// sizes, and no gaps between the parts.

const LOCAL_SIGNATURE = 0x04034b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const END_SIGNATURE = 0x06054b50;

function readZip(zip) {
  const endAt = zip.length - 22;
  if (endAt < 0 || zip.readUInt32LE(endAt) !== END_SIGNATURE) {
    throw new Error('The end of central directory record is not where it should be.');
  }
  if (zip.readUInt16LE(endAt + 20) !== 0) {
    throw new Error('The zip has a comment.');
  }
  const count = zip.readUInt16LE(endAt + 10);
  if (zip.readUInt16LE(endAt + 8) !== count || zip.readUInt16LE(endAt + 4) !== 0) {
    throw new Error('The zip is not a single disk with a consistent entry count.');
  }
  const directorySize = zip.readUInt32LE(endAt + 12);
  const directoryOffset = zip.readUInt32LE(endAt + 16);
  if (directoryOffset + directorySize !== endAt) {
    throw new Error('The central directory does not end where the end record starts.');
  }

  const entries = [];
  let at = directoryOffset;
  let expectedLocal = 0;
  for (let index = 0; index < count; index += 1) {
    if (zip.readUInt32LE(at) !== CENTRAL_SIGNATURE) {
      throw new Error(`Central directory entry ${String(index)} has the wrong signature.`);
    }
    const flags = zip.readUInt16LE(at + 8);
    const method = zip.readUInt16LE(at + 10);
    const time = zip.readUInt16LE(at + 12);
    const date = zip.readUInt16LE(at + 14);
    const crc = zip.readUInt32LE(at + 16);
    const compressedSize = zip.readUInt32LE(at + 20);
    const size = zip.readUInt32LE(at + 24);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const localOffset = zip.readUInt32LE(at + 42);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    at += 46 + nameLength + extraLength + commentLength;

    if (name.includes('\\')) {
      throw new Error(`The entry name ${JSON.stringify(name)} has a backslash.`);
    }
    // A name needs the UTF-8 flag exactly when it takes more than one byte per character.
    if (((flags & 0x0800) !== 0) !== (Buffer.byteLength(name) !== name.length)) {
      throw new Error(`The UTF-8 flag of ${JSON.stringify(name)} does not match its name.`);
    }
    if ((flags & 0x0008) !== 0) {
      throw new Error(`${name} uses a data descriptor; its sizes would not be in the header.`);
    }
    if (localOffset !== expectedLocal) {
      throw new Error(`${name} starts at ${String(localOffset)}, not ${String(expectedLocal)}.`);
    }

    if (zip.readUInt32LE(localOffset) !== LOCAL_SIGNATURE) {
      throw new Error(`${name} has no local header at ${String(localOffset)}.`);
    }
    const sameInLocal = [
      ['flags', zip.readUInt16LE(localOffset + 6), flags],
      ['method', zip.readUInt16LE(localOffset + 8), method],
      ['time', zip.readUInt16LE(localOffset + 10), time],
      ['date', zip.readUInt16LE(localOffset + 12), date],
      ['crc', zip.readUInt32LE(localOffset + 14), crc],
      ['compressed size', zip.readUInt32LE(localOffset + 18), compressedSize],
      ['size', zip.readUInt32LE(localOffset + 22), size],
      ['name length', zip.readUInt16LE(localOffset + 26), nameLength],
    ];
    for (const [what, local, central] of sameInLocal) {
      if (local !== central) {
        throw new Error(`${name}: the local header's ${what} differs from the directory's.`);
      }
    }
    const localExtra = zip.readUInt16LE(localOffset + 28);
    if (zip.toString('utf8', localOffset + 30, localOffset + 30 + nameLength) !== name) {
      throw new Error(`${name}: the local header's name differs from the directory's.`);
    }
    const dataStart = localOffset + 30 + nameLength + localExtra;
    const compressed = zip.subarray(dataStart, dataStart + compressedSize);
    let data;
    if (method === 8) {
      data = inflateRawSync(compressed);
    } else if (method === 0) {
      data = compressed;
    } else {
      throw new Error(`${name} uses compression method ${String(method)}.`);
    }
    if (data.length !== size) {
      throw new Error(`${name} holds ${String(data.length)} bytes, not the ${String(size)} said.`);
    }
    if (crc32(data) !== crc) {
      throw new Error(`${name}: the CRC does not match the data.`);
    }
    expectedLocal = dataStart + compressedSize;
    entries.push({ name, data, flags, method, crc, size, compressedSize, time, date });
  }
  if (at !== endAt) {
    throw new Error('The central directory holds more than its entries.');
  }
  if (expectedLocal !== directoryOffset) {
    throw new Error('There are bytes between the last entry and the central directory.');
  }
  return entries;
}

// --- Processes ---------------------------------------------------------------------------------

/** Runs `node args...` in `cwd`; resolves with the exit code and everything it wrote. */
function runNode(args, cwd = REPO_ROOT) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolvePromise({ code, stdout, stderr });
    });
  });
}

/** Like `runNode`, but a failure is an error that carries the output. */
async function mustRunNode(args, cwd) {
  const run = await runNode(args, cwd);
  if (run.code !== 0) {
    throw new Error(
      `node ${args.join(' ')} failed with ${String(run.code)}:\n${run.stdout}${run.stderr}`,
    );
  }
  return run;
}

/** Whether `stdout` holds a JSON line answering the request `id`. */
function hasAnswer(stdout, id) {
  return stdout.split(NEWLINE).some((line) => {
    try {
      return JSON.parse(line).id === id;
    } catch {
      return false;
    }
  });
}

/**
 * Runs an MCP server entry as a raw stdio session: each message goes out as one line once the
 * one before has been answered, then stdin closes. Resolves with the exit code, stderr, stdout
 * and the JSON messages on stdout, which throws if any line is not one.
 */
function runStdio(entry, args, messages, cwd = REPO_ROOT) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [entry, ...args], {
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let next = 0;
    let waitingFor;
    const pump = () => {
      while (waitingFor === undefined || hasAnswer(stdout, waitingFor)) {
        const message = messages[next];
        if (message === undefined) {
          child.stdin.end();
          return;
        }
        next += 1;
        child.stdin.write(JSON.stringify(message) + NEWLINE);
        waitingFor = message.id;
      }
    };
    child.stdout.setEncoding('utf8').on('data', (chunk) => {
      stdout += chunk;
      pump();
    });
    child.stderr.setEncoding('utf8').on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => {
      try {
        const lines = stdout === '' ? [] : stdout.slice(0, -NEWLINE.length).split(NEWLINE);
        if (stdout !== '' && !stdout.endsWith(NEWLINE)) {
          throw new Error(`stdout does not end with a newline: ${stdout}`);
        }
        resolvePromise({ code, stderr, stdout, responses: lines.map((line) => JSON.parse(line)) });
      } catch (error) {
        reject(error);
      }
    });
    pump();
  });
}

// --- Building what the tests read --------------------------------------------------------------
// The newest source of a package, its staleness and a `tsc` build are the same as in
// `apps/mcp/src/stdio.test.ts`; the bundle and the `.mcpb` are then built from `dist` the way
// `apps/mcp`'s build script does.

const TSC = createRequire(import.meta.url).resolve('typescript/bin/tsc');
const ROLLDOWN = join(
  dirname(createRequire(join(MCP_DIR, 'package.json')).resolve('rolldown/package.json')),
  'bin',
  'cli.mjs',
);

/** The newest modification time of the TypeScript a package builds from. */
function newestSource(packageDir) {
  const walk = (dir) =>
    readdirSync(dir, { withFileTypes: true }).reduce((newest, entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        return Math.max(newest, walk(path));
      }
      const built =
        entry.name.endsWith('.ts') &&
        !entry.name.endsWith('.test.ts') &&
        path !== join(MCP_DIR, 'src', 'testing.ts');
      return built ? Math.max(newest, statSync(path).mtimeMs) : newest;
    }, 0);
  return walk(join(packageDir, 'src'));
}

/** The newest modification time of any `.js` file under `dir`. */
function newestBuilt(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true }).reduce(
    (newest, entry) =>
      entry.isFile() && entry.name.endsWith('.js')
        ? Math.max(newest, statSync(join(entry.parentPath, entry.name)).mtimeMs)
        : newest,
    0,
  );
}

/** Whether a package's `dist/index.js` is missing or older than any of its sources. */
function isStale(packageDir) {
  const built = join(packageDir, 'dist', 'index.js');
  return !existsSync(built) || statSync(built).mtimeMs < newestSource(packageDir);
}

/** Whether `file` is missing or older than any of `inputs` (modification times). */
function isOlder(file, inputs) {
  return !existsSync(file) || statSync(file).mtimeMs < Math.max(...inputs);
}

/** Builds what `pnpm build` builds for the MCP server, whatever is missing or out of date. */
async function buildClaudeArtefacts() {
  const modelStale = isStale(MODEL_DIR);
  if (modelStale) {
    await mustRunNode([TSC, '-p', 'tsconfig.build.json'], MODEL_DIR);
  }
  if (modelStale || isStale(MCP_DIR)) {
    await mustRunNode([TSC, '-p', 'tsconfig.build.json'], MCP_DIR);
  }
  const built = [newestBuilt(join(MCP_DIR, 'dist')), newestBuilt(join(MODEL_DIR, 'dist'))];
  const config = statSync(join(MCP_DIR, 'rolldown.config.mjs')).mtimeMs;
  if (isOlder(BUNDLE, [...built, config])) {
    await mustRunNode([ROLLDOWN, '-c', 'rolldown.config.mjs'], MCP_DIR);
  }
  if (
    isOlder(MCPB, [
      statSync(BUNDLE).mtimeMs,
      statSync(BUILT_SERVER).mtimeMs,
      statSync(PACKAGER).mtimeMs,
    ])
  ) {
    await mustRunNode([PACKAGER]);
  }
}

// --- One build at a time -----------------------------------------------------------------------
// The same lock as `apps/mcp/src/stdio.test.ts` and the server's `restore/cli.test.ts` take: a
// folder made with `mkdirSync`, which is atomic and fails when it exists, under the repo's
// `node_modules/.cache`, removed when the step ends however it ends; one older than `staleMs` was
// left by a killed run and is taken over. Two builds writing the same `dist` could leave a
// half-written file for the other's built code to load. This block is the same in all three files,
// so none of them needs a shared package.

const BUILD_LOCK = join(REPO_ROOT, 'node_modules', '.cache', 'journeymapper-build-lock');

/** Runs `work` once it holds the build lock, and lets the lock go afterwards. */
async function withBuildLock(work, options = {}) {
  const { dir = BUILD_LOCK, staleMs = 300_000, timeoutMs = 480_000, pollMs = 100 } = options;
  mkdirSync(dirname(dir), { recursive: true });
  const waitingSince = Date.now();
  for (;;) {
    try {
      mkdirSync(dir);
      break;
    } catch (error) {
      if (error?.code !== 'EEXIST') {
        throw error;
      }
    }
    const held = statSync(dir, { throwIfNoEntry: false });
    if (held !== undefined && Date.now() - held.mtimeMs > staleMs) {
      rmSync(dir, { recursive: true, force: true });
      continue;
    }
    if (Date.now() - waitingSince > timeoutMs) {
      throw new Error(
        `Waited ${String(Math.round(timeoutMs / 1000))} seconds for the build lock ${dir}. ` +
          'Another run may be stuck; delete that folder and run the tests again.',
      );
    }
    await sleep(pollMs);
  }
  try {
    return await work();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
// --- end of the build lock ---------------------------------------------------------------------

/** A folder of its own for one test file's scratch files. */
const scratch = mkdtempSync(join(tmpdir(), 'journeymapper-claude-'));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

// --- The plugin's files ------------------------------------------------------------------------

describe('the Claude Code plugin files (contract 4.2)', () => {
  const description = expect.stringMatching(/\S/u);

  it('has a marketplace at the repo root that lists the plugin by its folder', () => {
    const marketplace = readJson(join(REPO_ROOT, '.claude-plugin', 'marketplace.json'));

    expect(marketplace).toStrictEqual({
      name: 'journeymapper',
      owner: { name: AUTHOR },
      plugins: [{ name: 'journeymapper', source: './plugins/journeymapper', description }],
    });
    expect(
      existsSync(join(REPO_ROOT, marketplace.plugins[0].source, '.claude-plugin', 'plugin.json')),
    ).toBe(true);
  });

  it("has a plugin.json whose version is the MCP server's", () => {
    const plugin = readJson(join(PLUGIN_DIR, '.claude-plugin', 'plugin.json'));

    expect(plugin).toStrictEqual({
      name: 'journeymapper',
      description,
      author: { name: AUTHOR },
      version: MCP_SERVER_VERSION,
    });
  });

  it("has a .mcp.json that runs the bundle with node and the server's own default address", () => {
    const mcp = readJson(join(PLUGIN_DIR, '.mcp.json'));

    expect(mcp).toStrictEqual({
      mcpServers: {
        journeymapper: {
          command: 'node',
          args: ['${CLAUDE_PLUGIN_ROOT}/server/journeymapper-mcp.mjs'],
        },
      },
    });
    // With the variable replaced by the plugin folder, the path is the bundle `pnpm build` writes.
    const [arg] = mcp.mcpServers.journeymapper.args;
    expect(resolve(arg.replace('${CLAUDE_PLUGIN_ROOT}', PLUGIN_DIR))).toBe(BUNDLE);
  });

  it('holds only the manifest, .mcp.json and the bundle: no package.json to trigger an install, no commands or skills', () => {
    expect(readdirSync(PLUGIN_DIR).toSorted()).toStrictEqual([
      '.claude-plugin',
      '.mcp.json',
      'server',
    ]);
    expect(readdirSync(join(PLUGIN_DIR, '.claude-plugin'))).toStrictEqual(['plugin.json']);
    expect(existsSync(join(PLUGIN_DIR, 'server', 'package.json'))).toBe(false);
  });
});

// --- The zip writer ----------------------------------------------------------------------------

describe('createZip', () => {
  const binary = Buffer.from(Array.from({ length: 3000 }, (_, index) => (index * 37) % 253));
  const entries = [
    { name: 'manifest.json', data: '{"a": "ü"}\n' },
    { name: 'server/deep/file.bin', data: binary },
    { name: 'empty.txt', data: '' },
    { name: 'server/Grüße ✓.txt', data: 'non-ASCII name' },
  ];

  it('writes a zip that reads back: names, data, CRCs and sizes consistent', () => {
    const files = readZip(createZip(entries));

    expect(files.map((file) => file.name)).toStrictEqual(entries.map((entry) => entry.name));
    expect(files.map((file) => file.data)).toStrictEqual(
      entries.map((entry) => Buffer.from(entry.data)),
    );
    expect(files.every((file) => file.method === 8)).toBe(true);
    expect(files[1]?.compressedSize).toBeLessThan(files[1]?.size ?? 0);
  });

  it('flags a name as UTF-8 only when it needs it, and uses forward slashes', () => {
    const files = readZip(createZip(entries));

    expect(files.map((file) => file.flags & 0x0800)).toStrictEqual([0, 0, 0, 0x0800]);
    expect(files.every((file) => !file.name.includes('\\'))).toBe(true);
  });

  it('gives every entry the first moment a zip can say, so the bytes depend on the content only', () => {
    const first = createZip(entries);
    const files = readZip(first);

    expect(files.map((file) => [file.time, file.date])).toStrictEqual(entries.map(() => [0, 0x21]));
    expect(createZip(entries.map((entry) => ({ ...entry })))).toStrictEqual(first);
  });

  it('refuses names that could escape or collide: a backslash, an absolute path, .., empty parts, duplicates', () => {
    for (const name of ['server\\file.mjs', '/file', '../file', 'a//b', 'a/', '']) {
      expect(() => createZip([{ name, data: 'x' }]), JSON.stringify(name)).toThrow();
    }
    expect(() =>
      createZip([
        { name: 'a', data: 'x' },
        { name: 'a', data: 'y' },
      ]),
    ).toThrow(/two entries/u);
  });

  describe('the reader above', () => {
    const good = createZip(entries.slice(0, 2));
    const crcOffset = 14; // in the first local header

    it('rejects a wrong CRC, in one header or in both', () => {
      const local = Buffer.from(good);
      local.writeUInt32LE(local.readUInt32LE(crcOffset) ^ 1, crcOffset);
      expect(() => readZip(local)).toThrow(/crc/iu);

      const both = Buffer.from(local);
      const directory = both.readUInt32LE(both.length - 22 + 16);
      both.writeUInt32LE(both.readUInt32LE(crcOffset), directory + 16);
      expect(() => readZip(both)).toThrow(/crc/iu);
    });

    it('rejects a wrong size and a backslash in a name', () => {
      const size = Buffer.from(good);
      size.writeUInt32LE(size.readUInt32LE(22) + 1, 22);
      expect(() => readZip(size)).toThrow();

      const slash = Buffer.from(good);
      let from = 0;
      for (
        let at = slash.indexOf('server/', from);
        at !== -1;
        at = slash.indexOf('server/', from)
      ) {
        slash[at + 6] = 0x5c; // "\"
        from = at + 1;
      }
      expect(() => readZip(slash)).toThrow(/backslash/iu);
    });

    it('rejects a truncated zip', () => {
      expect(() => readZip(good.subarray(0, good.length - 5))).toThrow();
    });
  });
});

// --- The manifest ------------------------------------------------------------------------------

describe('the extension manifest (contract 4.3)', () => {
  it('is the contract exactly, for the version it is given', () => {
    expect(buildManifest('1.2.3')).toStrictEqual(contractManifest('1.2.3'));
    expect(Object.keys(buildManifest('1.2.3'))).toStrictEqual(
      Object.keys(contractManifest('1.2.3')),
    );
  });

  it("starts the server at the MCP server's own default address, which it accepts", () => {
    const { server_url: serverUrl } = buildManifest('1.2.3').user_config;

    expect(serverUrl.default).toBe(DEFAULT_SERVER_URL);
    expect(parseConfig(['--server', serverUrl.default], {})).toStrictEqual({
      ok: true,
      baseUrl: DEFAULT_SERVER_URL,
    });
  });

  it('is written as two-space JSON with a final newline', () => {
    expect(manifestText('1.2.3')).toBe(`${JSON.stringify(buildManifest('1.2.3'), null, 2)}\n`);
  });
});

// --- The packager, in a fixture folder ---------------------------------------------------------

describe('scripts/package-claude.mjs in a fixture repo', () => {
  const FIXTURE_VERSION = '9.8.7';
  // Non-ASCII text and every byte value, so a lossy read or write would show.
  const fixtureBundle = Buffer.concat([
    Buffer.from('// a fixture bundle, with a ü and a ✓\n'),
    Buffer.from(Array.from({ length: 4096 }, (_, index) => index % 256)),
  ]);
  let root;

  /** A repo folder with a bundle and a built server module that says `FIXTURE_VERSION`. */
  function makeFixture(name, { bundle = true, server = true } = {}) {
    const folder = join(scratch, name);
    mkdirSync(join(folder, 'plugins', 'journeymapper', 'server'), { recursive: true });
    mkdirSync(join(folder, 'apps', 'mcp', 'dist'), { recursive: true });
    if (bundle) {
      writeFileSync(join(folder, BUNDLE_PATH), fixtureBundle);
    }
    if (server) {
      writeFileSync(join(folder, 'apps', 'mcp', 'package.json'), '{"type":"module"}\n');
      writeFileSync(
        join(folder, 'apps', 'mcp', 'dist', 'server.js'),
        `export const MCP_SERVER_VERSION = '${FIXTURE_VERSION}';\n`,
      );
    }
    return folder;
  }

  beforeAll(() => {
    root = makeFixture('fixture');
  });

  it('writes the .mcpb under apps/mcp/dist, holding exactly the manifest and the bundle', async () => {
    const run = await mustRunNode([PACKAGER, '--root', root]);

    const file = join(root, MCPB_PATH);
    expect(run.stdout).toContain(`journeymapper ${FIXTURE_VERSION}`);
    const files = readZip(readFileSync(file));
    expect(files.map((entry) => entry.name)).toStrictEqual(['manifest.json', SERVER_ENTRY]);
    expect(JSON.parse(files[0]?.data.toString('utf8') ?? '')).toStrictEqual(
      contractManifest(FIXTURE_VERSION),
    );
    expect(files[0]?.data.toString('utf8')).toBe(manifestText(FIXTURE_VERSION));
    expectSameBytes(files[1]?.data, fixtureBundle, 'the bundle in the fixture extension');
  }, 30_000);

  it('reads the version from the built server, not from a constant of its own', async () => {
    const other = makeFixture('other-version');
    writeFileSync(
      join(other, 'apps', 'mcp', 'dist', 'server.js'),
      "export const MCP_SERVER_VERSION = '1.0.42';\n",
    );
    const out = join(scratch, 'other-version.mcpb');
    await mustRunNode([PACKAGER, '--root', other, '--out', out]);

    const manifest = JSON.parse(readZip(readFileSync(out))[0]?.data.toString('utf8') ?? '');
    expect(manifest.version).toBe('1.0.42');
  }, 30_000);

  it('gives the same bytes every time, wherever it writes', async () => {
    const first = join(scratch, 'first.mcpb');
    const second = join(scratch, 'nested', 'second.mcpb');
    await mustRunNode([PACKAGER, '--root', root, '--out', first]);
    await mustRunNode([PACKAGER, '--root', root, '--out', second]);

    expectSameBytes(readFileSync(second), readFileSync(first), 'two builds');
    expectSameBytes(
      readFileSync(first),
      readFileSync(join(root, MCPB_PATH)),
      'the first and the default',
    );
  }, 30_000);

  it.each([
    ['no bundle', { bundle: false }, /isn't built.*plugins\/journeymapper\/server/su],
    ['no built server', { server: false }, /isn't built.*apps\/mcp\/dist\/server\.js/su],
  ])(
    'stops with one plain line and exit code 1 when there is %s',
    async (name, options, message) => {
      const folder = makeFixture(`missing-${name.replaceAll(' ', '-')}`, options);
      const out = join(scratch, `missing-${name.replaceAll(' ', '-')}.mcpb`);
      const run = await runNode([PACKAGER, '--root', folder, '--out', out]);

      expect(run.code).toBe(1);
      expect(run.stderr).toMatch(message);
      expect(run.stderr.trim().split(NEWLINE)).toHaveLength(1);
      expect(existsSync(out)).toBe(false);
    },
    30_000,
  );

  it('stops on an argument it does not know', async () => {
    const run = await runNode([PACKAGER, '--root', root, '--sign']);

    expect(run.code).toBe(1);
    expect(run.stderr).toContain('--sign');
  }, 30_000);
});

// --- What `pnpm build` writes ------------------------------------------------------------------

describe('the built bundle and extension', () => {
  beforeAll(async () => {
    await withBuildLock(buildClaudeArtefacts);
  }, 600_000);

  it('writes the bundle as one file in the plugin: no source map, no stray files', () => {
    expect(readdirSync(join(PLUGIN_DIR, 'server'))).toStrictEqual(['journeymapper-mcp.mjs']);
    const text = readFileSync(BUNDLE, 'utf8');
    expect(text).not.toMatch(/sourceMappingURL/u);
    // `.mcp.json`'s path, with the variable replaced, is this file.
    const [arg] = readJson(join(PLUGIN_DIR, '.mcp.json')).mcpServers.journeymapper.args;
    expect(existsSync(resolve(arg.replace('${CLAUDE_PLUGIN_ROOT}', PLUGIN_DIR)))).toBe(true);
  });

  it("imports nothing but Node's built-ins: the MCP SDK, zod and the model package are inlined", () => {
    // Code lines only: the dependencies' doc comments mention `import('../types/index')` and the like.
    const code = readFileSync(BUNDLE, 'utf8')
      .split(NEWLINE)
      .filter((line) => !/^\s*(?:\*|\/\/|\/\*)/u.test(line))
      .join(NEWLINE);
    const fromClauses = [
      ...code.matchAll(/^\s*(?:import|export)\b[^'";]*?\bfrom\s*["']([^"']+)["']/gmu),
    ];
    const bareImports = [...code.matchAll(/^\s*import\s*["']([^"']+)["']/gmu)];
    const dynamicImports = [...code.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/gu)];
    const specifiers = [...fromClauses, ...bareImports, ...dynamicImports].map((match) => match[1]);

    // `node:process` at least; a bare `zod` or `@modelcontextprotocol/server` would show here.
    expect(specifiers.length).toBeGreaterThan(0);
    expect(specifiers.filter((specifier) => !specifier?.startsWith('node:'))).toStrictEqual([]);
    expect(code).toContain('journeymapper://guide/modelling');
  });

  it('starts from a folder with no node_modules anywhere above it', async () => {
    const lonely = mkdtempSync(join(scratch, 'lonely-'));
    copyFileSync(BUNDLE, join(lonely, 'journeymapper-mcp.mjs'));

    const { code, stderr, responses } = await runStdio(
      join(lonely, 'journeymapper-mcp.mjs'),
      ['--server', 'http://127.0.0.1:9'],
      [
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-11-25',
            capabilities: {},
            clientInfo: { name: 'claude-ai', version: '1.0.0' },
          },
        },
      ],
      lonely,
    );

    expect(code).toBe(0);
    expect(stderr).toBe(`journeymapper MCP server, using http://127.0.0.1:9${NEWLINE}`);
    expect(responses[0].result.serverInfo).toStrictEqual({
      name: 'journeymapper',
      version: MCP_SERVER_VERSION,
    });
  }, 30_000);

  describe('the .mcpb', () => {
    it('is a consistent zip holding exactly the manifest and the bundle, byte for byte', () => {
      const files = readZip(readFileSync(MCPB));

      expect(files.map((file) => file.name)).toStrictEqual([
        'manifest.json',
        'server/journeymapper-mcp.mjs',
      ]);
      expectSameBytes(files[1]?.data, readFileSync(BUNDLE), 'the server entry and the bundle');
    });

    it("has the contract's manifest, at the version the built server reports", async () => {
      const [manifestFile] = readZip(readFileSync(MCPB));
      const manifest = JSON.parse(manifestFile?.data.toString('utf8') ?? '');

      expect(manifest).toStrictEqual(contractManifest(MCP_SERVER_VERSION));
      expect(manifestFile?.data.toString('utf8')).toBe(manifestText(MCP_SERVER_VERSION));
      // One version everywhere: the source, the built server, the plugin and the extension.
      const built = await import(pathToFileURL(BUILT_SERVER).href);
      expect(built.MCP_SERVER_VERSION).toBe(MCP_SERVER_VERSION);
      expect(readJson(join(PLUGIN_DIR, '.claude-plugin', 'plugin.json')).version).toBe(
        manifest.version,
      );
    });

    it('points at entries it holds: the entry point, the args path and the one user setting', () => {
      const files = readZip(readFileSync(MCPB));
      const manifest = JSON.parse(files[0]?.data.toString('utf8') ?? '');
      const { entry_point: entry, mcp_config: config } = manifest.server;

      const names = files.map((file) => file.name);
      expect(names).toContain(entry);
      expect(names).toContain(config.args[0].replace('${__dirname}/', ''));
      expect(config.args.filter((arg) => arg.includes('${user_config.'))).toStrictEqual([
        '${user_config.server_url}',
      ]);
      expect(Object.keys(manifest.user_config)).toStrictEqual(['server_url']);
    });

    it('comes out identical, byte for byte, from two builds', async () => {
      const first = join(scratch, 'real-1.mcpb');
      const second = join(scratch, 'real-2.mcpb');
      await mustRunNode([PACKAGER, '--out', first]);
      await mustRunNode([PACKAGER, '--out', second]);

      expectSameBytes(readFileSync(second), readFileSync(first), 'two builds');
      expectSameBytes(
        readFileSync(first),
        readFileSync(MCPB),
        'a build and the one pnpm build wrote',
      );
    }, 30_000);
  });
});

// --- The bundle over stdio ---------------------------------------------------------------------

describe('the bundled server over stdio', () => {
  let local;

  beforeAll(async () => {
    await withBuildLock(buildClaudeArtefacts);
    local = await startSeededServer({ now: new Date().toISOString() });
  }, 600_000);

  afterAll(async () => {
    await local.close();
  });

  const session = [
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'claude-code', version: '1.0.0' },
      },
    },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    { jsonrpc: '2.0', id: 3, method: 'prompts/list' },
    { jsonrpc: '2.0', id: 4, method: 'resources/list' },
    {
      jsonrpc: '2.0',
      id: 5,
      method: 'resources/read',
      params: { uri: 'journeymapper://guide/modelling' },
    },
    {
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'list_journeys', arguments: {} },
    },
  ];

  const result = (responses, id) => responses.find((response) => response.id === id)?.result;

  it('lists the same tools, prompts and resources as dist/index.js and reports its version and instructions, from another folder', async () => {
    const args = ['--server', local.url];
    const reference = await runStdio(BUILT_ENTRY, args, session);
    // From a folder that is not the repo: the plugin runs from wherever Claude Code started.
    const bundled = await runStdio(BUNDLE, args, session, tmpdir());

    expect(reference.code).toBe(0);
    expect(bundled.code).toBe(0);
    expect(bundled.stderr).toBe(`journeymapper MCP server, using ${local.url}${NEWLINE}`);
    expect(bundled.stderr).toBe(reference.stderr);
    // Every byte of stdout is a JSON-RPC message (`runStdio` threw otherwise), one answer each.
    expect(bundled.responses.map((response) => response.id)).toStrictEqual([1, 2, 3, 4, 5, 6]);

    const initialized = result(bundled.responses, 1);
    expect(initialized.serverInfo).toStrictEqual({
      name: 'journeymapper',
      version: MCP_SERVER_VERSION,
    });
    expect(initialized.instructions).toBe(MCP_SERVER_INSTRUCTIONS);
    for (const id of [1, 2, 3, 4, 5, 6]) {
      expect(result(bundled.responses, id), `answer ${String(id)}`).toStrictEqual(
        result(reference.responses, id),
      );
    }

    const { tools } = result(bundled.responses, 2);
    const { prompts } = result(bundled.responses, 3);
    const { resources } = result(bundled.responses, 4);
    expect(tools.map((tool) => tool.name)).toStrictEqual(TOOLS.map((tool) => tool.name));
    expect(prompts.map((prompt) => prompt.name)).toStrictEqual(
      PROMPTS.map((prompt) => prompt.name),
    );
    expect(resources.map((resource) => resource.uri)).toStrictEqual(
      RESOURCES.map((resource) => resource.uri),
    );
    expect(tools.length).toBeGreaterThan(0);
    expect(prompts.length).toBeGreaterThan(0);
    expect(resources.length).toBeGreaterThan(0);

    // And it really talked to the local server: the seed's journeys come back.
    const listed = result(bundled.responses, 6);
    expect(listed.isError).toBeFalsy();
    expect(JSON.stringify(listed.structuredContent)).toContain(local.seed.journeyIds.frailty);
  }, 60_000);

  it('uses the default address when none is given, and refuses one that is not on this computer', async () => {
    const defaulted = await runStdio(BUNDLE, [], []);
    expect(defaulted.code).toBe(0);
    expect(defaulted.stderr).toBe(
      `journeymapper MCP server, using ${DEFAULT_SERVER_URL}${NEWLINE}`,
    );

    const refused = await runStdio(BUNDLE, ['--server', 'https://example.com'], []);
    expect(refused.code).toBe(2);
    expect(refused.stderr).toBe(LOOPBACK_ONLY_MESSAGE + NEWLINE);
    expect(refused.stdout).toBe('');
  }, 60_000);
});
