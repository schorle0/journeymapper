import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/server';
import type { z } from 'zod';

import type { LocalApi } from '../api.js';
import { getBlueprintContextTool } from './get-blueprint-context.js';
import { getElementDetailTool } from './get-element-detail.js';
import { lintBlueprintTool } from './lint-blueprint.js';
import { listJourneysTool } from './list-journeys.js';

// The tool registry (MCP-CONTRACT 7.5). Each tool lives in its own file in this folder and is
// listed in `TOOLS`; `createMcpServer` registers every entry, so adding a tool never touches
// `server.ts`.

/** What every tool, prompt and resource handler gets, worked out for each call. */
export interface McpContext {
  /** The client to the local server: the only way to read or file anything. */
  api: LocalApi;
  /** The MCP process's clock, as an ISO datetime. */
  now(): string;
  /** The actor's `client` for the MCP client making this call (MCP-CONTRACT 7.4). */
  client(): string;
}

/**
 * One MCP tool. `inputSchema` is a Zod object with a description on every field; the server
 * advertises it as the tool's JSON Schema and checks the input against it before `handler` runs,
 * answering a plain error when it doesn't match. `handler` returns `toolResult` or `toolError`
 * (`../format.ts`); if it throws, the server answers a plain error instead.
 */
export interface ToolDefinition<Input extends z.ZodObject = z.ZodObject> {
  name: string;
  title: string;
  /** Written for Claude: what the tool does, when to call it and what it returns. */
  description: string;
  inputSchema: Input;
  /** Every journeymapper tool talks only to the local server. */
  annotations: ToolAnnotations & { openWorldHint: false };
  handler(input: z.output<Input>, ctx: McpContext): Promise<CallToolResult>;
}

/** Every tool the MCP server offers, in the order `tools/list` shows them. */
export const TOOLS: readonly ToolDefinition[] = Object.freeze([
  listJourneysTool,
  getBlueprintContextTool,
  getElementDetailTool,
  lintBlueprintTool,
]);
