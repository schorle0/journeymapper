import { describe, expect, it } from 'vitest';

import { actorClient } from './client-name.js';

// Who is writing (MCP-CONTRACT 7.4): the MCP client's `clientInfo.name` as the actor's client.

describe('actorClient', () => {
  it('keeps claude-code and records claude-ai as claude-desktop', () => {
    expect(actorClient('claude-code')).toBe('claude-code');
    expect(actorClient('claude-ai')).toBe('claude-desktop');
  });

  it.each([
    ['Cursor', 'cursor'],
    ['VS Code', 'vs-code'],
    ['my_client.v2', 'my_client.v2'],
    ['  spaced   out  ', 'spaced-out'],
    ['--dashed--', 'dashed'],
    ['Zed (preview) / 0.9', 'zed-preview-0.9'],
    ['Ünïcødé app', 'n-c-d-app'],
    ['CLAUDE-AI', 'claude-ai'],
    ['claude-ai ', 'claude-ai'],
  ])('cleans the odd name %j to %j', (name, client) => {
    expect(actorClient(name)).toBe(client);
  });

  it('cuts a long name to 64 characters, never ending in a dash', () => {
    expect(actorClient('a'.repeat(100))).toBe('a'.repeat(64));
    // The cut falls on a run that became a dash.
    expect(actorClient(`${'b'.repeat(63)} c`)).toBe('b'.repeat(63));
    expect(actorClient('c'.repeat(70)).length).toBe(64);
  });

  it.each([
    ['empty', ''],
    ['only dashes', '---'],
    ['only symbols', '!!! ???'],
    ['only spaces', '   '],
  ])('records mcp-client for a name that is %s', (_what, name) => {
    expect(actorClient(name)).toBe('mcp-client');
  });

  it('records mcp-client when there is no name', () => {
    expect(actorClient(undefined)).toBe('mcp-client');
  });

  it('never gives anything outside a-z 0-9 . _ - or longer than 64 characters', () => {
    for (const name of ['A B', 'é', '\u0000x', 'x'.repeat(200), 'claude-ai', '__proto__']) {
      const client = actorClient(name);
      expect(client).toMatch(/^[a-z0-9._-]{1,64}$/);
    }
    expect(actorClient('__proto__')).toBe('__proto__');
    expect(actorClient('constructor')).toBe('constructor');
  });
});
