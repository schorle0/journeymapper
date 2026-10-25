import { CLIENT_INFO_META_KEY, McpServer } from '@modelcontextprotocol/server';
import type {
  CallToolResult,
  ServerContext,
  StandardSchemaWithJSON,
} from '@modelcontextprotocol/server';
import type { z } from 'zod';

import type { LocalApi } from './api.js';
import { actorClient } from './client-name.js';
import { inputErrorResult, toolError } from './format.js';
import { PROMPTS } from './prompts/index.js';
import type { PromptDefinition } from './prompts/index.js';
import { RESOURCES } from './resources/index.js';
import type { ResourceDefinition } from './resources/index.js';
import { TOOLS } from './tools/index.js';
import type { McpContext, ToolDefinition } from './tools/index.js';

// The MCP server (MCP-CONTRACT 7.1 and 7.5): the SDK's `McpServer` with journeymapper's name,
// version and instructions, and every tool, prompt and resource from the three registries. It
// holds no state of its own; every handler asks the local server through `deps.api`.

export const MCP_SERVER_NAME = 'journeymapper';

/**
 * The MCP server's version: `0.7.0` for M8 (the picture tools and prompt, the new commands in
 * drafts, the guide's v6).
 */
export const MCP_SERVER_VERSION = '0.7.0';

/** What the MCP client tells Claude about the server when it connects. */
export const MCP_SERVER_INSTRUCTIONS =
  'journeymapper holds living service blueprints. Read the resource ' +
  'journeymapper://guide/modelling before you write anything. Everything you write becomes a ' +
  'suggestion that a person reviews and accepts in the journeymapper app, or a branch that its ' +
  'author reviews there and saves or shares; the blueprint and its official versions change ' +
  'only when a person decides. A proposal asks for a change to an official version, and a ' +
  'person decides on it in the app: you can file one and never decide it.';

export interface McpServerDeps {
  api: LocalApi;
  /** The clock, as an ISO datetime; default the MCP process's own. */
  now?: () => string;
}

/** The dependencies with the clock filled in. */
type ResolvedDeps = Required<McpServerDeps>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The `clientInfo.name` of the MCP client making this request. On the 2026-07-28 protocol
 * every request carries it in its `_meta` envelope; on a 2025-era connection it comes from the
 * `initialize` handshake, which only the server's own accessor holds.
 */
function requestClientName(server: McpServer, request: ServerContext): string | undefined {
  const envelope: Record<string, unknown> = request.mcpReq.envelope ?? {};
  const info = envelope[CLIENT_INFO_META_KEY];
  if (isRecord(info) && typeof info.name === 'string') {
    return info.name;
  }
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- the SDK's only reader of a 2025-era client's handshake clientInfo
  return server.server.getClientVersion()?.name;
}

/** The context a handler gets for one request. */
function contextFor(server: McpServer, request: ServerContext, deps: ResolvedDeps): McpContext {
  return {
    api: deps.api,
    now: deps.now,
    client: () => actorClient(requestClientName(server, request)),
  };
}

/**
 * A Standard Schema that advertises `schema`'s JSON Schema but accepts any input, so that the
 * input is checked in `runTool` and a mismatch gets journeymapper's plain message rather than
 * the SDK's.
 */
function advertisedOnly(schema: z.ZodObject): StandardSchemaWithJSON {
  return {
    '~standard': {
      version: 1,
      vendor: 'journeymapper',
      validate: (value: unknown) => ({ value }),
      jsonSchema: schema['~standard'].jsonSchema,
    },
  };
}

/** The message for a tool handler that threw: plain, and nothing was done. */
export function toolFailureMessage(toolName: string, error: unknown): string {
  const reason = error instanceof Error ? error.message : String(error);
  return (
    `${toolName} failed inside journeymapper's MCP server, so it did nothing. ` +
    `Try again; if it fails again, tell the person what happened. The error was: ${reason}`
  );
}

/**
 * Runs one tool call: checks `input` against the tool's schema (a plain error listing every
 * problem when it doesn't match), then runs the handler. A handler that throws is logged to
 * stderr and answered with a plain error. Never throws.
 */
export async function runTool(
  tool: ToolDefinition,
  input: unknown,
  ctx: McpContext,
): Promise<CallToolResult> {
  try {
    const parsed = await tool.inputSchema.safeParseAsync(input ?? {});
    if (!parsed.success) {
      return inputErrorResult(tool.name, parsed.error.issues);
    }
    return await tool.handler(parsed.data, ctx);
  } catch (error) {
    console.error(`journeymapper MCP server: the tool ${tool.name} failed.`, error);
    return toolError(toolFailureMessage(tool.name, error));
  }
}

/**
 * Registers one tool from the registry with the SDK server. `tools/list` shows the tool's
 * `advertisedSchema` when it has one, else its `inputSchema`; calls are checked against
 * `inputSchema` only, in `runTool`.
 */
export function registerToolDefinition(
  server: McpServer,
  tool: ToolDefinition,
  deps: McpServerDeps,
): void {
  const resolved: ResolvedDeps = { api: deps.api, now: deps.now ?? defaultNow };
  server.registerTool(
    tool.name,
    {
      title: tool.title,
      description: tool.description,
      inputSchema: advertisedOnly(tool.advertisedSchema ?? tool.inputSchema),
      annotations: tool.annotations,
    },
    (input, request) => runTool(tool, input, contextFor(server, request, resolved)),
  );
}

/** Registers one prompt from the registry with the SDK server, which checks its arguments. */
function registerPromptDefinition(
  server: McpServer,
  prompt: PromptDefinition,
  deps: ResolvedDeps,
): void {
  server.registerPrompt(
    prompt.name,
    { title: prompt.title, description: prompt.description, argsSchema: prompt.argsSchema },
    (args, request) => prompt.render(args, contextFor(server, request, deps)),
  );
}

/** Registers one fixed text resource from the registry with the SDK server. */
function registerResourceDefinition(
  server: McpServer,
  resource: ResourceDefinition,
  deps: ResolvedDeps,
): void {
  server.registerResource(
    resource.name,
    resource.uri,
    { title: resource.title, description: resource.description, mimeType: resource.mimeType },
    async (_uri, request) => ({
      contents: [
        {
          uri: resource.uri,
          mimeType: resource.mimeType,
          text: await resource.read(contextFor(server, request, deps)),
        },
      ],
    }),
  );
}

function defaultNow(): string {
  return new Date().toISOString();
}

/**
 * Builds the journeymapper MCP server: name, version and instructions from contract 7.1, and
 * every entry of `TOOLS`, `PROMPTS` and `RESOURCES`. Connect it to a transport to serve it.
 */
export function createMcpServer(deps: McpServerDeps): McpServer {
  const resolved: ResolvedDeps = { api: deps.api, now: deps.now ?? defaultNow };
  const server = new McpServer(
    { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
    {
      instructions: MCP_SERVER_INSTRUCTIONS,
      // Declared even while a registry is empty, so listing it answers an empty list.
      capabilities: { tools: {}, prompts: {}, resources: {} },
    },
  );
  for (const tool of TOOLS) {
    registerToolDefinition(server, tool, resolved);
  }
  for (const prompt of PROMPTS) {
    registerPromptDefinition(server, prompt, resolved);
  }
  for (const resource of RESOURCES) {
    registerResourceDefinition(server, resource, resolved);
  }
  return server;
}
