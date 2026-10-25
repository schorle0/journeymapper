import type { GetPromptResult } from '@modelcontextprotocol/server';
import type { z } from 'zod';

import type { McpContext } from '../tools/index.js';
import { auditBlueprintPrompt } from './audit-blueprint.js';
import { draftProposalPrompt } from './draft-proposal.js';
import { drawPicturesPrompt } from './draw-pictures.js';
import { groupGapsPrompt } from './group-gaps.js';
import { mapDocumentPrompt } from './map-document.js';
import { structureAccountPrompt } from './structure-account.js';
import { writeBoardSummaryPrompt } from './write-board-summary.js';

// The prompt registry (MCP-CONTRACT 7.6). Each prompt lives in its own file in this folder and
// is listed in `PROMPTS`; `createMcpServer` registers every entry, so adding a prompt never
// touches `server.ts`.

/**
 * One MCP prompt. `argsSchema` is a Zod object of string fields (MCP prompt arguments are
 * strings), each with a description; the SDK checks the arguments against it before `render`
 * runs. `render` returns the prompt's messages. An MCP prompt message holds one content block,
 * so journeymapper's prompts return three user messages: the rules as text, the modelling guide
 * as an embedded resource (`{ type: 'resource', resource: { uri, mimeType, text } }`), and the
 * document or account as text in a fenced block (or, for a prompt with no document, one line).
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
export const PROMPTS: readonly PromptDefinition[] = Object.freeze([
  mapDocumentPrompt,
  structureAccountPrompt,
  draftProposalPrompt,
  groupGapsPrompt,
  writeBoardSummaryPrompt,
  auditBlueprintPrompt,
  drawPicturesPrompt,
]);
