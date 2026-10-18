import type { CallToolResult } from '@modelcontextprotocol/server';

import type { ApiError } from './api.js';

// How every tool answers (MCP-CONTRACT 7.5). A result is the result object as
// `structuredContent` plus one text block: a short sentence, a blank line, then the object as
// JSON with two-space indents. An error is `isError: true` with one text block: the message,
// then each issue's message on its own line. Tools never throw to the SDK.

/** A tool's answer: `sentence`, then `result` as indented JSON; `result` is also structured. */
export function toolResult(sentence: string, result: object): CallToolResult {
  return {
    content: [{ type: 'text', text: `${sentence}\n\n${JSON.stringify(result, null, 2)}` }],
    structuredContent: result,
  };
}

/** A tool's error: `message`, then each issue's message on its own line. */
export function toolError(
  message: string,
  issues: readonly { message: string }[] = [],
): CallToolResult {
  return {
    isError: true,
    content: [
      { type: 'text', text: [message, ...issues.map((issue) => issue.message)].join('\n') },
    ],
  };
}

/** A failed request to the local server as a tool error, with the server's issues if any. */
export function apiErrorResult(error: ApiError): CallToolResult {
  return toolError(error.message, error.issues);
}

/** One problem with a tool's input, as Zod reports it. */
export interface InputIssue {
  path: readonly PropertyKey[];
  message: string;
}

/** Where an input issue is, as Claude writes it: `focus.id`, `commands[3].type`, or `input`. */
function issuePath(path: readonly PropertyKey[]): string {
  let text = '';
  for (const key of path) {
    if (typeof key === 'number') {
      text += `[${key}]`;
    } else {
      const name = typeof key === 'symbol' ? (key.description ?? '') : key;
      text += text === '' ? name : `.${name}`;
    }
  }
  return text === '' ? 'input' : text;
}

/**
 * The error for input that doesn't match a tool's schema: what to do, then one line per issue
 * with where it is, such as `journeyId: must be a 26-character ULID`.
 */
export function inputErrorResult(toolName: string, issues: readonly InputIssue[]): CallToolResult {
  return toolError(
    `The input for ${toolName} isn't valid, so nothing was done. Fix it and call ${toolName} again.`,
    issues.map((issue) => ({ message: `${issuePath(issue.path)}: ${issue.message}` })),
  );
}
