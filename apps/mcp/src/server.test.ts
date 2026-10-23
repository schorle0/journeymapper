import { McpServer } from '@modelcontextprotocol/server';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { toolResult } from './format.js';
import {
  createMcpServer,
  MCP_SERVER_INSTRUCTIONS,
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  registerToolDefinition,
  runTool,
  toolFailureMessage,
} from './server.js';
import { connectClient, connectModernClient, fakeApi } from './testing.js';
import type { ConnectedClient } from './testing.js';
import { PROMPTS } from './prompts/index.js';
import { RESOURCES } from './resources/index.js';
import { TOOLS } from './tools/index.js';
import type { McpContext, ToolDefinition } from './tools/index.js';

// The server factory (MCP-CONTRACT 7.1, 7.5): what a real MCP client sees when it connects, the
// registries, and how a tool's input errors and failures come back.

const NOW = '2026-10-17T12:00:00.000Z';

let connected: ConnectedClient | undefined;

afterEach(async () => {
  vi.restoreAllMocks();
  await connected?.close();
  connected = undefined;
});

/** The text of a tool result's only content block. */
function textOf(result: CallToolResult): string {
  expect(result.content).toHaveLength(1);
  const [block] = result.content;
  if (block?.type !== 'text') {
    throw new Error('Expected one text block.');
  }
  return block.text;
}

/** A test-only tool that answers with whatever `run` does. */
function fakeTool(run: (ctx: McpContext) => Promise<CallToolResult>): ToolDefinition {
  return {
    name: 'fake_tool',
    title: 'Fake tool',
    description: 'A tool that only exists in this test.',
    inputSchema: z.strictObject({ word: z.string().describe('Any word.') }),
    annotations: { readOnlyHint: true, openWorldHint: false },
    handler: (_input, ctx) => run(ctx),
  };
}

/** A bare SDK server holding only `tool`, registered the way `createMcpServer` registers. */
function serverWith(tool: ToolDefinition): McpServer {
  const server = new McpServer({ name: 'test', version: '0.0.0' }, { capabilities: { tools: {} } });
  registerToolDefinition(server, tool, { api: fakeApi(), now: () => NOW });
  return server;
}

/** A tool that answers with the actor client it sees. */
const whoAmI = fakeTool((ctx) => Promise.resolve(toolResult('Who.', { client: ctx.client() })));

describe('createMcpServer', () => {
  it('reports its name, version and instructions to the client', async () => {
    connected = await connectClient(createMcpServer({ api: fakeApi() }));
    expect(connected.client.getServerVersion()).toMatchObject({
      name: 'journeymapper',
      version: '0.6.0',
    });
    expect(MCP_SERVER_NAME).toBe('journeymapper');
    expect(MCP_SERVER_VERSION).toBe('0.6.0');
    expect(connected.client.getInstructions()).toBe(
      'journeymapper holds living service blueprints. Read the resource journeymapper://guide/modelling before you write anything. Everything you write becomes a suggestion that a person reviews and accepts in the journeymapper app, or a branch that its author reviews there and saves or shares; the blueprint and its official versions change only when a person decides. A proposal asks for a change to an official version, and a person decides on it in the app: you can file one and never decide it.',
    );
    expect(MCP_SERVER_INSTRUCTIONS).toContain('branch');
    // M4: proposals are decided by a person in the app, and the older sentence is kept whole.
    expect(MCP_SERVER_INSTRUCTIONS).toContain('proposal');
    expect(MCP_SERVER_INSTRUCTIONS).toContain('a person decides on it in the app');
    expect(MCP_SERVER_INSTRUCTIONS).toContain(
      'the blueprint and its official versions change only when a person decides.',
    );
    expect(connected.client.getInstructions()).toBe(MCP_SERVER_INSTRUCTIONS);
  });

  it('lists lint_blueprint with its title, annotations and described input', async () => {
    connected = await connectClient(createMcpServer({ api: fakeApi() }));
    const { tools } = await connected.client.listTools();
    expect(tools.map((tool) => tool.name)).toContain('lint_blueprint');
    const lint = tools.find((tool) => tool.name === 'lint_blueprint');
    expect(lint?.title).toBe('Lint a journey');
    expect(lint?.annotations).toStrictEqual({ readOnlyHint: true, openWorldHint: false });
    expect(lint?.inputSchema).toMatchObject({
      type: 'object',
      required: ['journeyId'],
      additionalProperties: false,
      properties: { journeyId: { type: 'string', pattern: expect.any(String) as unknown } },
    });
  });

  it('lists every registry tool with a title, a description, openWorldHint false and a description on every field', async () => {
    connected = await connectClient(createMcpServer({ api: fakeApi() }));
    const { tools } = await connected.client.listTools();
    expect(tools.map((tool) => tool.name)).toStrictEqual(TOOLS.map((tool) => tool.name));
    for (const tool of tools) {
      expect(tool.title, tool.name).toMatch(/\S/);
      expect(tool.description, tool.name).toMatch(/\S/);
      expect(tool.annotations?.openWorldHint, tool.name).toBe(false);
      for (const [field, schema] of Object.entries(tool.inputSchema.properties ?? {})) {
        expect(schema, `${tool.name}.${field}`).toHaveProperty('description');
      }
    }
  });

  it('lists every registry prompt and resource, and no resource templates', async () => {
    connected = await connectClient(createMcpServer({ api: fakeApi() }));
    const { prompts } = await connected.client.listPrompts();
    expect(prompts.map((prompt) => prompt.name)).toStrictEqual(
      PROMPTS.map((prompt) => prompt.name),
    );
    const { resources } = await connected.client.listResources();
    expect(resources.map((resource) => resource.uri)).toStrictEqual(
      RESOURCES.map((resource) => resource.uri),
    );
    expect((await connected.client.listResourceTemplates()).resourceTemplates).toStrictEqual([]);
  });

  it('serves the 2026-07-28 protocol too, as the stdio entry does', async () => {
    connected = await connectModernClient(() => createMcpServer({ api: fakeApi() }));
    expect(connected.client.getProtocolEra()).toBe('modern');
    expect(connected.client.getInstructions()).toBe(MCP_SERVER_INSTRUCTIONS);
    const { tools } = await connected.client.listTools();
    expect(tools.map((tool) => tool.name)).toStrictEqual(TOOLS.map((tool) => tool.name));
  });
});

describe('the actor client a handler sees', () => {
  it.each([
    ['claude-code', 'claude-code'],
    ['claude-ai', 'claude-desktop'],
    ['Some Other App', 'some-other-app'],
  ])('maps the 2025-era handshake name %s to %s', async (name, client) => {
    connected = await connectClient(serverWith(whoAmI), name);
    const result = await connected.client.callTool({
      name: 'fake_tool',
      arguments: { word: 'hi' },
    });
    expect(result.structuredContent).toStrictEqual({ client });
  });

  it.each([
    ['claude-code', 'claude-code'],
    ['claude-ai', 'claude-desktop'],
  ])('maps the 2026-07-28 envelope name %s to %s', async (name, client) => {
    connected = await connectModernClient(() => serverWith(whoAmI), name);
    expect(connected.client.getProtocolEra()).toBe('modern');
    const result = await connected.client.callTool({
      name: 'fake_tool',
      arguments: { word: 'hi' },
    });
    expect(result.structuredContent).toStrictEqual({ client });
  });
});

describe('tool calls', () => {
  it('turns a handler that throws into a plain error, logged to stderr', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken = fakeTool(() => Promise.reject(new Error('The disk is on fire.')));
    connected = await connectClient(serverWith(broken));

    const result = await connected.client.callTool({
      name: 'fake_tool',
      arguments: { word: 'hi' },
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(toolFailureMessage('fake_tool', new Error('The disk is on fire.')));
    expect(textOf(result)).toBe(
      "fake_tool failed inside journeymapper's MCP server, so it did nothing. Try again; if it fails again, tell the person what happened. The error was: The disk is on fire.",
    );
    expect(logged).toHaveBeenCalledOnce();
  });

  it('turns a handler that throws synchronously into the same plain error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken = fakeTool(() => {
      throw new TypeError('Nope.');
    });
    const result = await runTool(
      broken,
      { word: 'hi' },
      {
        api: fakeApi(),
        now: () => NOW,
        client: () => 'claude-code',
      },
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(toolFailureMessage('fake_tool', new TypeError('Nope.')));
  });

  it('answers input that does not match the schema with every problem in plain words', async () => {
    let ran = false;
    const tool = fakeTool(() => {
      ran = true;
      return Promise.resolve(toolResult('Ran.', {}));
    });
    connected = await connectClient(serverWith(tool));

    const result = await connected.client.callTool({
      name: 'fake_tool',
      arguments: { word: 3, extra: true },
    });

    expect(result.isError).toBe(true);
    expect(textOf(result).split('\n')).toStrictEqual([
      "The input for fake_tool isn't valid, so nothing was done. Fix it and call fake_tool again.",
      'word: Invalid input: expected string, received number',
      'input: Unrecognized key: "extra"',
    ]);
    expect(ran).toBe(false);
  });

  it('answers a call with no arguments as input with the missing fields', async () => {
    const result = await runTool(whoAmI, undefined, {
      api: fakeApi(),
      now: () => NOW,
      client: () => 'claude-code',
    });
    expect(result.isError).toBe(true);
    expect(textOf(result).split('\n')).toStrictEqual([
      "The input for fake_tool isn't valid, so nothing was done. Fix it and call fake_tool again.",
      'word: Invalid input: expected string, received undefined',
    ]);
  });
});
