// Who is writing (MCP-CONTRACT 7.4, B40): the `client` of the `{ kind: 'assistant', client }`
// actor that everything a session files carries, from the MCP client's `clientInfo.name`.

/** The client recorded when the MCP client's name leaves nothing usable. */
export const FALLBACK_CLIENT = 'mcp-client';

/** The longest client a suggestion may record (MCP-CONTRACT 5.2). */
export const MAX_CLIENT_LENGTH = 64;

/** The names that known apps send, and what journeymapper records for them. */
const KNOWN_CLIENTS: Readonly<Record<string, string>> = {
  'claude-code': 'claude-code',
  // Claude Desktop calls itself claude-ai.
  'claude-ai': 'claude-desktop',
};

/**
 * The actor's `client` for an MCP client's `clientInfo.name`: `claude-code` stays as it is and
 * `claude-ai` becomes `claude-desktop`. Any other name is lowercased, each run of characters
 * outside `a-z 0-9 . _ -` becomes `-`, and it is trimmed of `-` and cut to 64 characters
 * (trimmed again, so it never ends in `-`). `mcp-client` when nothing is left.
 */
export function actorClient(clientName: string | undefined): string {
  if (clientName === undefined) {
    return FALLBACK_CLIENT;
  }
  const known = Object.hasOwn(KNOWN_CLIENTS, clientName) ? KNOWN_CLIENTS[clientName] : undefined;
  if (known !== undefined) {
    return known;
  }
  const trimDashes = (text: string): string => text.replace(/^-+|-+$/g, '');
  const cleaned = trimDashes(clientName.toLowerCase().replace(/[^a-z0-9._-]+/g, '-'));
  const client = trimDashes(cleaned.slice(0, MAX_CLIENT_LENGTH));
  return client === '' ? FALLBACK_CLIENT : client;
}
