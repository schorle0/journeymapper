// Writes the Claude Desktop extension (docs/CONTEXT-CONTRACT.md 4.3, B85): `journeymapper.mcpb`,
// a zip that holds `manifest.json` and the bundled MCP server, `server/journeymapper-mcp.mjs`,
// which `apps/mcp`'s build writes with rolldown first. `pnpm build` runs this last.
//
// Plain Node, no dependencies: the zip is written here with `node:zlib` (raw deflate and CRC-32),
// so the extension adds nothing to install and nothing to trust. The output is deterministic, so
// the same bundle and version give the same bytes: every entry carries the same fixed time.
//
//   node scripts/package-claude.mjs [--root <repo folder>] [--out <file>]

import { Buffer } from 'node:buffer';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Where the bundle sits in the repo, which is where the plugin's `.mcp.json` points too. */
export const BUNDLE_PATH = 'plugins/journeymapper/server/journeymapper-mcp.mjs';

/** The bundle's name inside the extension, and the manifest's `entry_point`. */
export const SERVER_ENTRY = 'server/journeymapper-mcp.mjs';

/** The built MCP server module, which holds `MCP_SERVER_VERSION`. */
const SERVER_MODULE_PATH = 'apps/mcp/dist/server.js';

/** Where the extension is written unless `--out` says otherwise. */
export const MCPB_PATH = 'apps/mcp/dist/journeymapper.mcpb';

/** The address the extension starts with: the MCP server's own default (`apps/mcp/src/config.ts`). */
export const DEFAULT_SERVER_URL = 'http://127.0.0.1:4280';

/** The extension's manifest for a server of this `version` (contract 4.3). */
export function buildManifest(version) {
  return {
    manifest_version: '0.3',
    name: 'journeymapper',
    display_name: 'journeymapper',
    version,
    description:
      'Read your service blueprints in journeymapper and suggest changes, which you review in the journeymapper app on this computer.',
    author: { name: 'Sebastian Nause-Blüml' },
    server: {
      type: 'node',
      entry_point: SERVER_ENTRY,
      mcp_config: {
        command: 'node',
        args: [`\${__dirname}/${SERVER_ENTRY}`, '--server', '${user_config.server_url}'],
      },
    },
    user_config: {
      server_url: {
        type: 'string',
        title: 'journeymapper address',
        description: 'Where journeymapper runs on this computer.',
        default: DEFAULT_SERVER_URL,
        required: false,
      },
    },
  };
}

/** The manifest as the file holds it: two-space JSON and a final newline. */
export function manifestText(version) {
  return `${JSON.stringify(buildManifest(version), null, 2)}\n`;
}

// --- The zip -----------------------------------------------------------------------------------

const LOCAL_HEADER_SIGNATURE = 0x04034b50;
const CENTRAL_HEADER_SIGNATURE = 0x02014b50;
const END_SIGNATURE = 0x06054b50;
const LOCAL_HEADER_SIZE = 30;
const CENTRAL_HEADER_SIZE = 46;
const END_SIZE = 22;

/** "Version needed to extract": 2.0 is what deflate asks for. */
const VERSION_NEEDED = 20;
/** "Version made by": Unix (3) in the high byte, so the file mode below means something. */
const VERSION_MADE_BY = (3 << 8) | VERSION_NEEDED;
/** A regular file, mode 0644. */
const EXTERNAL_ATTRIBUTES = (0o100644 << 16) >>> 0;
const METHOD_DEFLATE = 8;
/** General purpose bit 11: the name is UTF-8. */
const FLAG_UTF8 = 0x0800;
/** 1 January 1980, 00:00:00, the first moment a zip can say. */
const DOS_TIME = 0;
const DOS_DATE = (0 << 9) | (1 << 5) | 1;

const MAX_16 = 0xffff;
const MAX_32 = 0xffffffff;

/** Throws unless `name` is a plain forward-slash path that a zip reader can't turn into an escape. */
function checkEntryName(name, taken) {
  if (typeof name !== 'string' || name === '') {
    throw new Error('A zip entry needs a name.');
  }
  if (name.includes('\\')) {
    throw new Error(`The zip entry name ${JSON.stringify(name)} has a backslash; use "/".`);
  }
  if (name.startsWith('/') || name.split('/').some((part) => part === '' || part === '..')) {
    throw new Error(`The zip entry name ${JSON.stringify(name)} is not a plain relative path.`);
  }
  if (taken.has(name)) {
    throw new Error(`The zip has two entries named ${JSON.stringify(name)}.`);
  }
}

/**
 * A standard zip of `entries` (`{ name, data }`, `data` a Buffer or a string), in the order
 * given: a local header and the deflated data for each, then the central directory and its end.
 * Entry names are forward-slash paths, UTF-8, flagged only when they need it. Every entry gets
 * the same fixed time, so the result depends on the names and the data alone.
 */
export function createZip(entries) {
  if (entries.length > MAX_16) {
    throw new Error(`A zip here holds at most ${MAX_16} entries.`);
  }
  const taken = new Set();
  const parts = [];
  const central = [];
  let offset = 0;

  for (const entry of entries) {
    checkEntryName(entry.name, taken);
    taken.add(entry.name);
    const name = Buffer.from(entry.name, 'utf8');
    if (name.length > MAX_16) {
      throw new Error(`The zip entry name ${JSON.stringify(entry.name)} is too long.`);
    }
    const data = typeof entry.data === 'string' ? Buffer.from(entry.data, 'utf8') : entry.data;
    const deflated = deflateRawSync(data, { level: 9 });
    if (data.length > MAX_32 || deflated.length > MAX_32 || offset > MAX_32) {
      throw new Error('This zip writer does not do zip64; the extension is far too big anyway.');
    }
    // Anything outside ASCII takes more than one byte per character.
    const flags = name.length === entry.name.length ? 0 : FLAG_UTF8;
    const checksum = crc32(data);

    const local = Buffer.alloc(LOCAL_HEADER_SIZE);
    local.writeUInt32LE(LOCAL_HEADER_SIGNATURE, 0);
    local.writeUInt16LE(VERSION_NEEDED, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(METHOD_DEFLATE, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(deflated.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    parts.push(local, name, deflated);

    const header = Buffer.alloc(CENTRAL_HEADER_SIZE);
    header.writeUInt32LE(CENTRAL_HEADER_SIGNATURE, 0);
    header.writeUInt16LE(VERSION_MADE_BY, 4);
    header.writeUInt16LE(VERSION_NEEDED, 6);
    header.writeUInt16LE(flags, 8);
    header.writeUInt16LE(METHOD_DEFLATE, 10);
    header.writeUInt16LE(DOS_TIME, 12);
    header.writeUInt16LE(DOS_DATE, 14);
    header.writeUInt32LE(checksum, 16);
    header.writeUInt32LE(deflated.length, 20);
    header.writeUInt32LE(data.length, 24);
    header.writeUInt16LE(name.length, 28);
    header.writeUInt16LE(0, 30); // extra field length
    header.writeUInt16LE(0, 32); // comment length
    header.writeUInt16LE(0, 34); // disk number
    header.writeUInt16LE(0, 36); // internal attributes
    header.writeUInt32LE(EXTERNAL_ATTRIBUTES, 38);
    header.writeUInt32LE(offset, 42);
    central.push(header, name);

    offset += LOCAL_HEADER_SIZE + name.length + deflated.length;
  }

  const directory = Buffer.concat(central);
  const end = Buffer.alloc(END_SIZE);
  end.writeUInt32LE(END_SIGNATURE, 0);
  end.writeUInt16LE(0, 4); // this disk
  end.writeUInt16LE(0, 6); // the disk with the directory
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20); // comment length
  return Buffer.concat([...parts, directory, end]);
}

// --- The package -------------------------------------------------------------------------------

/** The version the built MCP server reports: `MCP_SERVER_VERSION` from `apps/mcp/dist/server.js`. */
async function builtServerVersion(root) {
  const path = join(root, SERVER_MODULE_PATH);
  if (!existsSync(path)) {
    throw new Error(`The MCP server isn't built (no ${SERVER_MODULE_PATH}). Run pnpm build.`);
  }
  const { MCP_SERVER_VERSION: version } = await import(pathToFileURL(path).href);
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`${SERVER_MODULE_PATH} has no MCP_SERVER_VERSION like 0.5.0.`);
  }
  return version;
}

/** The bundled server's bytes. */
function readBundle(root) {
  try {
    return readFileSync(join(root, BUNDLE_PATH));
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new Error(`The bundled MCP server isn't built (no ${BUNDLE_PATH}). Run pnpm build.`, {
        cause: error,
      });
    }
    throw error;
  }
}

/**
 * Writes the extension for the repo at `root` (default: this repo) to `out` (default
 * `apps/mcp/dist/journeymapper.mcpb` in it): the manifest, with the built server's version, then
 * the bundle. Resolves with where it wrote, the version and the size.
 */
export async function packageClaude({ root = REPO_ROOT, out } = {}) {
  const bundle = readBundle(root);
  const version = await builtServerVersion(root);
  const zip = createZip([
    { name: 'manifest.json', data: manifestText(version) },
    { name: SERVER_ENTRY, data: bundle },
  ]);
  const file = resolve(out ?? join(root, MCPB_PATH));
  mkdirSync(dirname(file), { recursive: true });
  // Written beside the target and renamed over it, so a reader never sees half a file.
  const partial = `${file}.partial-${String(process.pid)}`;
  writeFileSync(partial, zip);
  renameSync(partial, file);
  return { file, version, bytes: zip.length };
}

/** `--root <folder>` and `--out <file>`; anything else is an error, which the caller prints. */
function parseArguments(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    if ((flag === '--root' || flag === '--out') && value !== undefined && !value.startsWith('--')) {
      options[flag.slice(2)] = resolve(value);
      index += 1;
    } else {
      throw new Error(
        `Unknown or incomplete argument ${JSON.stringify(flag)}. Use: node scripts/package-claude.mjs [--root <repo folder>] [--out <file>]`,
      );
    }
  }
  return options;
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

async function main() {
  try {
    const { file, version, bytes } = await packageClaude(parseArguments(process.argv.slice(2)));
    const nearby = relative(process.cwd(), file);
    const shown = nearby === '' || nearby.startsWith('..') ? file : nearby;
    process.stdout.write(`Wrote ${shown} (${String(bytes)} bytes, journeymapper ${version}).\n`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}

if (runDirectly()) {
  await main();
}
