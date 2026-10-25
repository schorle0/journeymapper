import { MODELLING_GUIDE } from '../content/guide.js';
import type { EmbeddedGuide } from '../content/rules.js';
import { CONTENT_VERSIONS } from '../content/versions.js';
import type { McpContext } from '../tools/index.js';
import type { ResourceDefinition } from './index.js';

// The modelling guide as an MCP resource (MCP-CONTRACT 7.7): how journeymapper models a service,
// what the server accepts, and how to write a suggestion. Both prompts embed the same text, so
// Claude Code and Claude Desktop model a service the same way.

/** The guide's URI. The server's instructions tell Claude to read it before writing anything. */
export const MODELLING_GUIDE_URI = 'journeymapper://guide/modelling';

export const modellingGuideResource: ResourceDefinition = {
  uri: MODELLING_GUIDE_URI,
  name: 'modelling-guide',
  title: `Modelling guide (v${CONTENT_VERSIONS['guide/modelling']})`,
  description:
    'How journeymapper models a service, written for you: what stages, lanes, elements, links, ' +
    'outcomes, the purpose and hard limits are, which element type and lane kind to use, what ' +
    'the server rejects, how a suggestion and a branch work, the rules for draft commands with ' +
    "every command's fields, worked examples, how pictures, feelings, status, touchpoints and the " +
    'cast work, and how to read and fix an error. Read it before ' +
    'you write anything with suggest_changes or record_branch. It also says how a proposal ' +
    'works, so read it before propose_change too.',
  mimeType: 'text/markdown',
  read: () => MODELLING_GUIDE,
};

/**
 * The guide as a prompt embeds it: the resource's own URI, media type and text, so what a prompt
 * carries is exactly what `resources/read` gives.
 */
export async function embeddedModellingGuide(ctx: McpContext): Promise<EmbeddedGuide> {
  return {
    uri: modellingGuideResource.uri,
    mimeType: modellingGuideResource.mimeType,
    text: await modellingGuideResource.read(ctx),
  };
}
