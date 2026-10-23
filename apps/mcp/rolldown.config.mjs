import { join } from 'node:path';

import { defineConfig } from 'rolldown';

// The bundled MCP server (CONTEXT-CONTRACT 4.1, B85): `dist/index.js`, which `tsc` writes, with
// every dependency inlined (the MCP SDK, zod, the model package) into one ESM file that the
// Claude Code plugin and the Claude Desktop extension both run. Only Node's built-ins stay
// external. The paths don't depend on the folder the build runs from.

const MCP_DIR = import.meta.dirname;

/** Where the plugin looks for the server (`plugins/journeymapper/.mcp.json`). */
const BUNDLE = join(MCP_DIR, '..', '..', 'plugins', 'journeymapper', 'server');

export default defineConfig({
  // The `//#region` comments name files relative to this folder, wherever the build starts.
  cwd: MCP_DIR,
  input: join(MCP_DIR, 'dist', 'index.js'),
  platform: 'node',
  external: [/^node:/],
  transform: { target: 'node22' },
  output: {
    dir: BUNDLE,
    entryFileNames: 'journeymapper-mcp.mjs',
    format: 'esm',
    // The shipped file carries no source map, and no comment pointing at one.
    sourcemap: false,
    minify: false,
    // One file even if something imports dynamically.
    codeSplitting: false,
  },
});
