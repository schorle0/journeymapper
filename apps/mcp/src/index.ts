import { serveStdio } from '@modelcontextprotocol/server/stdio';

import { createLocalApi } from './api.js';
import { parseConfig } from './config.js';
import { createMcpServer } from './server.js';

// `node <repo>/apps/mcp/dist/index.js [--server <url>]`, which Claude Code and Claude Desktop
// start over stdio (MCP-CONTRACT 7.1). stdout carries the protocol and nothing else: every log
// line goes to stderr. It refuses any address that isn't on this computer (7.2), doesn't start
// the local server, and ends when stdin closes or on SIGINT and SIGTERM.

/** How long to wait for a clean close before the process ends anyway. */
const CLOSE_GRACE_MS = 1000;

function main(): void {
  const config = parseConfig(process.argv.slice(2), process.env);
  if (!config.ok) {
    console.error(config.message);
    process.exitCode = 2;
    return;
  }

  const api = createLocalApi(config.baseUrl);
  // `serveStdio` reads the opening message and serves both the 2025 protocol (`initialize`)
  // and the 2026-07-28 one (`server/discover`), each from a server this factory builds.
  const connection = serveStdio(() => createMcpServer({ api }), {
    onerror: (error) => {
      console.error('journeymapper MCP server:', error.message);
    },
  });
  console.error(`journeymapper MCP server, using ${api.baseUrl}`);

  let stopping = false;
  const stop = (): void => {
    if (stopping) {
      return;
    }
    stopping = true;
    // A timer that doesn't keep the process alive: it only fires if something else does.
    setTimeout(() => process.exit(), CLOSE_GRACE_MS).unref();
    connection.close().catch((error: unknown) => {
      console.error('journeymapper MCP server did not close cleanly:', error);
    });
  };
  process.stdin.once('end', stop);
  process.stdin.once('close', stop);
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

main();
