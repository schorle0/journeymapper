import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

// The MCP side of the end-to-end tests (docs/MCP-CONTRACT.md 9): the built MCP server, started
// the way Claude Code and Claude Desktop start it (`node apps/mcp/dist/index.js`, over stdio),
// with a real client from `@modelcontextprotocol/client`. It is pointed at the test's own server
// with `--server`, and it refuses any address that isn't on this computer (MCP contract 7.2), so
// the process talks to nothing else. No model is called: the tests play Claude's part with the
// fixtures in apps/mcp/fixtures, which the MCP package's own tests file the same way.

/** The built MCP server. `pnpm test:e2e` builds it first. */
const MCP_ENTRY = fileURLToPath(new URL('../../mcp/dist/index.js', import.meta.url));

/** The MCP package's fixtures: sample documents and accounts, and Claude's commands for them. */
const MCP_FIXTURES = new URL('../../mcp/fixtures/', import.meta.url);

/** The MCP package's snapshots of the summary lines the server writes for those commands. */
const MCP_SNAPSHOTS = new URL('../../mcp/src/content/__snapshots__/', import.meta.url);

/** An image block in a tool's answer, as `get_picture` gives a picture (VISUAL-CONTRACT 6). */
export interface AnswerImage {
  mimeType: string;
  /** The image's bytes in base64. */
  data: string;
}

/** What one tool call answered (MCP contract 7.5). */
export interface ToolAnswer {
  isError: boolean;
  /** The one text block: a sentence and the result as JSON, or the error and its issues. */
  text: string;
  /** The result object; none for an error. */
  structured: Record<string, unknown> | undefined;
  /** The images before the text, in order: only `get_picture` gives one. */
  images: AnswerImage[];
}

/** A tool as `tools/list` gives it: its name, and whether it says it only reads. */
export interface ListedTool {
  name: string;
  /** The tool's `readOnlyHint` annotation; `false` when it gives none. */
  readOnly: boolean;
}

/** One MCP server process with a client connected to it, as one Claude session has. */
export interface McpSession {
  /** The `clientInfo.name` the client gave, such as `claude-code`. */
  readonly clientName: string;
  /** Calls a tool with these arguments. A tool's own error comes back as an answer, not thrown. */
  call(name: string, args: Record<string, unknown>): Promise<ToolAnswer>;
  /** Every tool the server lists (`tools/list`), in its order. */
  listTools(): Promise<ListedTool[]>;
  /**
   * A prompt as a client fetches it (`prompts/get`), with these arguments: the text of its
   * messages, joined by blank lines; an embedded resource gives its text.
   */
  prompt(name: string, args: Record<string, string>): Promise<string>;
  /** The name and version the server gave when the client connected (`initialize`). */
  serverInfo(): { name: string; version: string };
  /** Everything the process has written to stderr so far. */
  stderr(): string;
  /** Closes the client, which ends the process. Closing twice does nothing. */
  close(): Promise<void>;
  /** Resolves once the process has exited and its output is closed. */
  readonly exited: Promise<void>;
}

/** How to start the MCP server process. */
export interface McpStartOptions {
  /**
   * More environment variables for the process. The MCP client passes on only a few of the test
   * runner's own (such as PATH and HOME), and these go on top: the network check loads its hook
   * through NODE_OPTIONS this way.
   */
  env?: Record<string, string>;
}

/**
 * The text and images of a tool's answer: always exactly one text block, last, and before it
 * only images (`get_picture` gives the picture first). Anything else fails.
 */
function blocksOf(content: readonly { type: string }[]): { text: string; images: AnswerImage[] } {
  const block = content.at(-1);
  if (block === undefined || block.type !== 'text' || !('text' in block)) {
    throw new Error(`Expected one text block last, got ${JSON.stringify(content)}.`);
  }
  const images = content.slice(0, -1).map((image) => {
    if (
      image.type !== 'image' ||
      !('mimeType' in image) ||
      !('data' in image) ||
      typeof image.mimeType !== 'string' ||
      typeof image.data !== 'string'
    ) {
      throw new Error(`Expected images before the text, got ${JSON.stringify(image)}.`);
    }
    return { mimeType: image.mimeType, data: image.data };
  });
  return { text: String(block.text), images };
}

/** The text of one prompt message's content: its text, or an embedded resource's text. */
function messageText(content: unknown): string {
  if (typeof content !== 'object' || content === null || !('type' in content)) {
    throw new Error(`A prompt message has no content: ${JSON.stringify(content)}.`);
  }
  if (content.type === 'text' && 'text' in content && typeof content.text === 'string') {
    return content.text;
  }
  if (
    content.type === 'resource' &&
    'resource' in content &&
    typeof content.resource === 'object' &&
    content.resource !== null &&
    'text' in content.resource &&
    typeof content.resource.text === 'string'
  ) {
    return content.resource.text;
  }
  throw new Error(`A prompt message isn't text: ${JSON.stringify(content)}.`);
}

/**
 * Starts the built MCP server over stdio, pointed at `serverUrl`, and connects a client that
 * calls itself `clientName`. Fails with a plain message when the MCP server isn't built.
 */
export async function startMcp(
  serverUrl: string,
  clientName: string,
  options: McpStartOptions = {},
): Promise<McpSession> {
  if (!existsSync(MCP_ENTRY)) {
    throw new Error(
      `The MCP server isn't built in ${MCP_ENTRY}. Run pnpm test:e2e, or pnpm build.`,
    );
  }
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [MCP_ENTRY, '--server', serverUrl],
    stderr: 'pipe',
    ...(options.env === undefined ? {} : { env: options.env }),
  });
  let stderr = '';
  transport.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8');
  });
  // The transport calls this when the process has closed; the client keeps it when it connects.
  const exited = new Promise<void>((resolve) => {
    transport.onclose = () => {
      resolve();
    };
  });
  const client = new Client({ name: clientName, version: '1.0.0' });
  // A stdout line that isn't a protocol message, or a broken pipe, reaches the client here.
  const errors: string[] = [];
  client.onerror = (error) => {
    errors.push(error.message);
  };
  let closed: Promise<void> | undefined;
  const close = () => {
    closed ??= client.close();
    return closed;
  };

  try {
    await client.connect(transport);
  } catch (error) {
    await close().catch(() => undefined);
    throw new Error(
      `The MCP server didn't start: ${error instanceof Error ? error.message : String(error)}\n` +
        `Its stderr: ${stderr}`,
      { cause: error },
    );
  }

  return {
    clientName,
    async call(name, args) {
      const result = await client.callTool({ name, arguments: args });
      if (errors.length > 0) {
        throw new Error(`The MCP connection reported errors: ${errors.join('; ')}`);
      }
      const structured: unknown = result.structuredContent;
      return {
        isError: result.isError === true,
        ...blocksOf(result.content),
        structured:
          typeof structured === 'object' && structured !== null
            ? (structured as Record<string, unknown>)
            : undefined,
      };
    },
    async prompt(name, args) {
      const result = await client.getPrompt({ name, arguments: args });
      if (errors.length > 0) {
        throw new Error(`The MCP connection reported errors: ${errors.join('; ')}`);
      }
      return result.messages.map((message) => messageText(message.content)).join('\n\n');
    },
    async listTools() {
      const { tools } = await client.listTools();
      return tools.map((tool) => ({
        name: tool.name,
        readOnly: tool.annotations?.readOnlyHint === true,
      }));
    },
    serverInfo() {
      const info = client.getServerVersion();
      if (info === undefined) {
        throw new Error('The MCP server gave no name and version when the client connected.');
      }
      return { name: info.name, version: info.version };
    },
    stderr: () => stderr,
    close,
    exited,
  };
}

// --- Claude's part, from the MCP package's fixtures --------------------------------------------

/** A file from apps/mcp/fixtures, as text. */
export function readMcpFixture(name: string): string {
  return readFileSync(new URL(name, MCP_FIXTURES), 'utf8');
}

/** A `suggest_changes` call from the fixtures: a target and the draft commands. */
export interface SuggestCall {
  journeyId?: string;
  newJourney?: { serviceId: string; name: string };
  commands: unknown[];
}

/** A fixture of draft commands, as Claude would pass it to `suggest_changes`. */
export function readSuggestCall(name: string): SuggestCall {
  const parsed: unknown = JSON.parse(readMcpFixture(name));
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('commands' in parsed) ||
    !Array.isArray(parsed.commands)
  ) {
    throw new Error(`The fixture ${name} isn't a suggest_changes call with commands.`);
  }
  return parsed as SuggestCall;
}

/** The summary lines the server writes for a fixture, from the MCP package's snapshot. */
export function readSummaryLines(name: string): string[] {
  const text = readFileSync(new URL(name, MCP_SNAPSHOTS), 'utf8');
  return text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
}
