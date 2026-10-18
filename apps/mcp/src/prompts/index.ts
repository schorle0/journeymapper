import type { GetPromptResult } from '@modelcontextprotocol/server';
import type { z } from 'zod';

import type { McpContext } from '../tools/index.js';

// The prompt registry (MCP-CONTRACT 7.6). Each prompt lives in its own file in this folder and
// is listed in `PROMPTS`; `createMcpServer` registers every entry, so adding a prompt never
// touches `server.ts`.

/**
 * One MCP prompt. `argsSchema` is a Zod object of string fields (MCP prompt arguments are
 * strings), each with a description; the SDK checks the arguments against it before `render`
 * runs. `render` returns the prompt's messages: for journeymapper, one user message whose
 * content embeds the modelling guide as a resource (`{ type: 'resource', resource: { uri,
 * mimeType, text } }`).
 */
export interface PromptDefinition<Args extends z.ZodObject = z.ZodObject> {
  name: string;
  title: string;
  /** Written for the person picking a prompt; ends with its version, e.g. `(v1).` */
  description: string;
  argsSchema: Args;
  render(args: z.output<Args>, ctx: McpContext): GetPromptResult | Promise<GetPromptResult>;
}

/** Every prompt the MCP server offers, in the order `prompts/list` shows them. */
export const PROMPTS: readonly PromptDefinition[] = Object.freeze([]);
