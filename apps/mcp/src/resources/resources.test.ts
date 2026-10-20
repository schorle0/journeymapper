import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MODELLING_GUIDE } from '../content/guide.js';
import { createMcpServer } from '../server.js';
import { connectClient, fakeApi, SEED_NOW } from '../testing.js';
import type { ConnectedClient } from '../testing.js';
import { RESOURCES } from './index.js';

// The modelling guide as a resource (MCP-CONTRACT 7.7) through a real MCP client: how
// `resources/list` shows it, what `resources/read` gives, and that the prompts embed the same text.

let connected: ConnectedClient;

beforeEach(async () => {
  connected = await connectClient(createMcpServer({ api: fakeApi(), now: () => SEED_NOW }));
});

afterEach(async () => {
  await connected.close();
});

const GUIDE_URI = 'journeymapper://guide/modelling';

describe('resources/list', () => {
  it('lists the modelling guide with its URI, title, description and media type', async () => {
    const { resources } = await connected.client.listResources();
    expect(resources).toHaveLength(1);
    expect(resources.map((resource) => resource.uri)).toStrictEqual(
      RESOURCES.map((resource) => resource.uri),
    );
    const [guide] = resources;
    expect(guide).toMatchObject({
      uri: GUIDE_URI,
      name: 'modelling-guide',
      title: 'Modelling guide (v3)',
      mimeType: 'text/markdown',
    });
    // Written for Claude: it says to read the guide before writing anything.
    expect(guide?.description).toContain(
      'Read it before you write anything with suggest_changes or record_branch.',
    );
  });

  it('lists no resource templates', async () => {
    expect((await connected.client.listResourceTemplates()).resourceTemplates).toStrictEqual([]);
  });
});

describe('resources/read', () => {
  it('gives the guide as Markdown text, under its own URI', async () => {
    const { contents } = await connected.client.readResource({ uri: GUIDE_URI });
    expect(contents).toStrictEqual([
      { uri: GUIDE_URI, mimeType: 'text/markdown', text: MODELLING_GUIDE },
    ]);
  });

  it('gives the text that both prompts embed', async () => {
    const { contents } = await connected.client.readResource({ uri: GUIDE_URI });
    const [resource] = contents;
    expect(resource).toBeDefined();

    for (const [name, args] of [
      ['map_document', { document: 'Any document.' }],
      ['structure_account', { account: 'Any account.' }],
    ] as const) {
      const prompt = await connected.client.getPrompt({ name, arguments: args });
      const embedded = prompt.messages[1]?.content;
      expect(embedded?.type, name).toBe('resource');
      if (embedded?.type !== 'resource') {
        continue;
      }
      expect(embedded.resource, name).toStrictEqual(resource);
    }
  });

  it('refuses a URI that is not a resource of the server', async () => {
    await expect(
      connected.client.readResource({ uri: 'journeymapper://guide/other' }),
    ).rejects.toThrow();
  });
});
