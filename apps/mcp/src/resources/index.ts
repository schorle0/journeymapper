import type { McpContext } from '../tools/index.js';
import { modellingGuideResource } from './modelling-guide.js';

// The resource registry (MCP-CONTRACT 7.7). Each resource lives in its own file in this folder
// and is listed in `RESOURCES`; `createMcpServer` registers every entry, so adding a resource
// never touches `server.ts`.

/** One fixed MCP resource with text content, such as `journeymapper://guide/modelling`. */
export interface ResourceDefinition {
  /** The resource's URI, e.g. `journeymapper://guide/modelling`. */
  uri: string;
  name: string;
  title: string;
  /** Written for Claude: what the resource holds and when to read it. */
  description: string;
  /** The content's media type, e.g. `text/markdown`. */
  mimeType: string;
  /** The resource's text. A prompt that embeds the resource uses the same text. */
  read(ctx: McpContext): string | Promise<string>;
}

/** Every resource the MCP server offers, in the order `resources/list` shows them. */
export const RESOURCES: readonly ResourceDefinition[] = Object.freeze([modellingGuideResource]);
