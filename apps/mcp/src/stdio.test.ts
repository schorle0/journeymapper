import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { lint } from '@journeymapper/model';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { LOOPBACK_ONLY_MESSAGE } from './config.js';
import { MCP_SERVER_VERSION } from './server.js';
import { startSeededServer } from './testing.js';
import type { SeededServer } from './testing.js';

// The stdio entry (MCP-CONTRACT 7.1, 7.2), run as its own process the way Claude Code starts
// it. Vitest can't build first, so the child runs the TypeScript source: Node 22 strips the
// types, the `@journeymapper/source` condition loads the model's source, and a small resolve
// hook maps the source's `.js` imports to their `.ts` files, as TypeScript does.

const ENTRY = fileURLToPath(new URL('./index.ts', import.meta.url));

/** A resolve hook: a relative `.js` import that doesn't exist loads the `.ts` beside it. */
const RESOLVE_HOOK = `export async function resolve(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context);
  } catch (error) {
    const relative = specifier.startsWith('./') || specifier.startsWith('../');
    if (error?.code === 'ERR_MODULE_NOT_FOUND' && relative && specifier.endsWith('.js')) {
      return nextResolve(specifier.slice(0, -3) + '.ts', context);
    }
    throw error;
  }
}`;

function dataUrl(code: string): string {
  return `data:text/javascript,${encodeURIComponent(code)}`;
}

/** The Node flags that run `src/index.ts` as it is. */
const NODE_ARGS = [
  '--experimental-strip-types',
  '--disable-warning=ExperimentalWarning',
  '--conditions=@journeymapper/source',
  '--import',
  dataUrl(
    `import { register } from 'node:module'; register(${JSON.stringify(dataUrl(RESOLVE_HOOK))});`,
  ),
];

const NEWLINE = '\n';

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
}

interface Message {
  jsonrpc: '2.0';
  id?: number;
  method: string;
  params?: object;
}

/** Whether `stdout` holds a JSON line answering the request `id`. */
function hasAnswer(stdout: string, id: number): boolean {
  return stdout.split(NEWLINE).some((line) => {
    try {
      return (JSON.parse(line) as { id?: unknown }).id === id;
    } catch {
      return false;
    }
  });
}

/**
 * Runs the entry with `args` as a raw stdio session: writes each message as one line, waits for
 * the answer to each request before writing the next, then closes stdin and resolves with the
 * exit code and everything the process wrote. With no messages, stdin closes at once.
 */
function runEntry(args: readonly string[], messages: readonly Message[] = []): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [...NODE_ARGS, ENTRY, ...args], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let next = 0;
    let waitingFor: number | undefined;
    const pump = (): void => {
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
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
      pump();
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code, stdout, stderr });
    });
    pump();
  });
}

const INITIALIZE: Message = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'claude-code', version: '1.0.0' },
  },
};

describe('the stdio entry', () => {
  let local: SeededServer;
  const now = new Date().toISOString();

  beforeAll(async () => {
    // Seeded now, because the child lints with its own clock.
    local = await startSeededServer({ now });
  });

  afterAll(async () => {
    await local.close();
  });

  function frailtyId(): string {
    const journeyId = local.seed.journeyIds.frailty;
    if (journeyId === undefined) {
      throw new Error('The seed has no frailty journey.');
    }
    return journeyId;
  }

  it('serves the tools to a real MCP client over stdio, with the start line on stderr', async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [...NODE_ARGS, ENTRY, '--server', local.url],
      stderr: 'pipe',
    });
    let stderr = '';
    transport.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    const client = new Client({ name: 'claude-code', version: '1.0.0' });
    // A stdout line that parses but isn't a protocol message reaches the client as an error.
    // The next test reads stdout line by line, which catches plain text too.
    const errors: Error[] = [];
    client.onerror = (error) => {
      errors.push(error);
    };

    try {
      await client.connect(transport);
      expect(client.getServerVersion()).toMatchObject({
        name: 'journeymapper',
        version: MCP_SERVER_VERSION,
      });

      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name)).toContain('lint_blueprint');

      const journeyId = frailtyId();
      const result = await client.callTool({ name: 'lint_blueprint', arguments: { journeyId } });
      const journey = local.store.getJourney(journeyId);
      if (journey === undefined) {
        throw new Error('The store has no frailty journey.');
      }
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toStrictEqual({
        journeyId,
        journeyName: journey.draft.journey.name,
        issues: lint(journey.draft, { evidence: journey.records.evidence, now }),
      });

      await vi.waitFor(() => {
        expect(stderr).toContain(`journeymapper MCP server, using ${local.url}${NEWLINE}`);
      });
      expect(errors).toStrictEqual([]);
    } finally {
      await client.close();
    }
  }, 30_000);

  it('writes nothing but protocol messages to stdout, and exits cleanly when stdin closes', async () => {
    const journeyId = frailtyId();
    const { code, stdout, stderr } = await runEntry(
      ['--server', local.url],
      [
        INITIALIZE,
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        { jsonrpc: '2.0', id: 2, method: 'tools/list' },
        {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'lint_blueprint', arguments: { journeyId } },
        },
      ],
    );

    expect(code).toBe(0);
    expect(stderr).toBe(`journeymapper MCP server, using ${local.url}${NEWLINE}`);
    // Every byte on stdout is part of a JSON-RPC message, one per line.
    expect(stdout.endsWith(NEWLINE)).toBe(true);
    const messages = stdout
      .slice(0, -NEWLINE.length)
      .split(NEWLINE)
      .map((line) => JSON.parse(line) as { jsonrpc: string; id: number; result: unknown });
    expect(messages.map((message) => [message.jsonrpc, message.id])).toStrictEqual([
      ['2.0', 1],
      ['2.0', 2],
      ['2.0', 3],
    ]);
    expect(messages[0]?.result).toMatchObject({
      serverInfo: { name: 'journeymapper', version: MCP_SERVER_VERSION },
    });
    expect(messages[1]?.result).toMatchObject({
      tools: expect.arrayContaining([
        expect.objectContaining({ name: 'lint_blueprint' }),
      ]) as unknown,
    });
    expect(messages[2]?.result).toMatchObject({ structuredContent: { journeyId } });
  }, 30_000);

  it.each([
    ['https://example.com', ['--server', 'https://example.com']],
    ['http://192.168.1.10:4280', ['--server=http://192.168.1.10:4280']],
  ])(
    'refuses %s with exit code 2 and the contract message on stderr',
    async (_what, args) => {
      const { code, stdout, stderr } = await runEntry(args);

      expect(code).toBe(2);
      expect(stderr).toBe(LOOPBACK_ONLY_MESSAGE + NEWLINE);
      expect(stderr).toBe(
        "journeymapper's MCP server only talks to a journeymapper server on this computer. Use an address like http://127.0.0.1:4280." +
          NEWLINE,
      );
      expect(stdout).toBe('');
    },
    30_000,
  );
});
