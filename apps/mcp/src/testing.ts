import { readFileSync } from 'node:fs';

import type { WorkspaceState } from '@journeymapper/model';
import { BlueprintStore, loadSeed, startServer } from '@journeymapper/server';
import type { LoadedSeed } from '@journeymapper/server';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import type { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';

import { networkMessage } from './api.js';
import type { ApiResult, LocalApi } from './api.js';

// Helpers for the MCP contract tests (MCP-CONTRACT 9). Nothing at runtime imports this file, and
// the build leaves it out, so `dist` never loads `@journeymapper/server` or `node:sqlite`.
// Servers listen on 127.0.0.1 port 0 only.

/** The clock the seeded server and the tests share, so lint's freshness rule is stable. */
export const SEED_NOW = '2026-10-17T12:00:00.000Z';

export interface SeededServer {
  /** The local server's address, such as `http://127.0.0.1:53124`, without a trailing slash. */
  url: string;
  store: BlueprintStore;
  seed: LoadedSeed;
  /** Stops the server and closes the store. Closing twice does nothing. */
  close(): Promise<void>;
}

/**
 * Starts a real local server on a free loopback port with an in-memory store holding the
 * frailty demo, loaded at `now` (default `SEED_NOW`).
 */
export async function startSeededServer(options: { now?: string } = {}): Promise<SeededServer> {
  const now = options.now ?? SEED_NOW;
  const store = BlueprintStore.open(':memory:');
  const loaded = loadSeed(store, { now });
  if (!loaded.ok) {
    store.close();
    throw new Error(`The seed didn't load: ${loaded.error.message}`);
  }
  const server = await startServer({ store, port: 0, webDir: null, now: () => now });
  let closed: Promise<void> | undefined;
  return {
    url: server.url,
    store,
    seed: loaded.value,
    close() {
      closed ??= server.close().finally(() => {
        store.close();
      });
      return closed;
    },
  };
}

export interface ConnectedClient {
  client: Client;
  /** Closes the client and the server. */
  close(): Promise<void>;
}

/**
 * Connects a real MCP client, calling itself `clientName` in its `clientInfo`, to `server`
 * over the SDK's in-memory transport. The client's default negotiation runs the 2025-era
 * `initialize` handshake.
 */
export async function connectClient(
  server: McpServer,
  clientName = 'claude-code',
): Promise<ConnectedClient> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: clientName, version: '1.0.0' });
  await client.connect(clientTransport);
  return {
    client,
    async close() {
      await client.close();
      await server.close();
    },
  };
}

/**
 * Connects a real MCP client to servers from `factory` the way the stdio entry serves them
 * (`serveStdio`, over the in-memory transport), with the client pinned to the 2026-07-28
 * protocol, so every request carries its `clientInfo` in the `_meta` envelope.
 */
export async function connectModernClient(
  factory: () => McpServer,
  clientName = 'claude-code',
): Promise<ConnectedClient> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const connection = serveStdio(factory, { transport: serverTransport });
  const client = new Client(
    { name: clientName, version: '1.0.0' },
    { versionNegotiation: { mode: { pin: '2026-07-28' } } },
  );
  await client.connect(clientTransport);
  return {
    client,
    async close() {
      await client.close();
      await connection.close();
    },
  };
}

/** A `LocalApi` for tests that never touches the network: each request answers `NETWORK` unless overridden. */
export function fakeApi(overrides: Partial<LocalApi> = {}): LocalApi {
  const baseUrl = overrides.baseUrl ?? 'http://127.0.0.1:4280';
  const unreachable = <T>(): Promise<ApiResult<T>> =>
    Promise.resolve({
      ok: false,
      error: { status: 0, code: 'NETWORK', message: networkMessage(baseUrl) },
    });
  return {
    baseUrl,
    health: overrides.health ?? unreachable,
    state: overrides.state ?? unreachable,
    listSuggestions: overrides.listSuggestions ?? unreachable,
    fileSuggestion: overrides.fileSuggestion ?? unreachable,
  };
}

/** The store's last log seq and its state, to show that a tool call changed nothing. */
export interface StoreSnapshot {
  lastSeq: number;
  state: WorkspaceState;
}

/** Takes a deep copy of the store's last seq and state (MCP-CONTRACT section 6, part 4). */
export function snapshotStore(store: BlueprintStore): StoreSnapshot {
  return {
    lastSeq: store.readLog().at(-1)?.seq ?? 0,
    state: structuredClone(store.state()),
  };
}

/** A file from `apps/mcp/fixtures` (MCP-CONTRACT 7.8), as text. */
export function readFixture(name: string): string {
  return readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
}

/**
 * A fixture of draft commands as Claude would pass it to `suggest_changes`: `journeyId` or
 * `newJourney`, and `commands`. Only the shape is read here; the tool checks the rest.
 */
export function readCommandsFixture(name: string): Record<string, unknown> & {
  commands: unknown[];
} {
  const parsed: unknown = JSON.parse(readFixture(name));
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('commands' in parsed) ||
    !Array.isArray(parsed.commands)
  ) {
    throw new Error(`The fixture ${name} isn't a suggest_changes call with commands.`);
  }
  return parsed as Record<string, unknown> & { commands: unknown[] };
}
