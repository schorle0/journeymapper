import { readFileSync } from 'node:fs';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DEFAULT_SERVER_URL } from './config.js';
import { PROMPTS } from './prompts/index.js';
import { RESOURCES } from './resources/index.js';
import { createMcpServer } from './server.js';
import { connectClient, fakeApi, SEED_NOW } from './testing.js';
import type { ConnectedClient } from './testing.js';
import { TOOLS } from './tools/index.js';

// The drift test for the agent guide (CONTEXT-CONTRACT 5 and 6). The guide is a Markdown file the
// app serves at /journeymapper.md for any AI agent. Its `## Tools` and `## Prompts` sections list
// every tool and prompt, one `- ` bullet each, in the order the MCP server shows them, and this
// test fails when the guide and the server stop agreeing: a tool added, removed, renamed or
// moved, a name in the prose that no tool has, or an address or install command that changed.

const GUIDE_URL = new URL('../../web/public/journeymapper.md', import.meta.url);
const MARKETPLACE_URL = new URL('../../../.claude-plugin/marketplace.json', import.meta.url);

/** "At most about 8 KB" (CONTEXT-CONTRACT 5), taken as exactly 8 KiB. */
const MAX_GUIDE_BYTES = 8192;

const guideBytes = readFileSync(GUIDE_URL);
const guide = guideBytes.toString('utf8');

/** A tool or prompt bullet: the name in backticks first, then a colon. */
const NAMED_BULLET = /^- `([a-z][a-z0-9_]*)`:/u;

/**
 * The names the bullets under the `## <heading>` section list, in order. The section runs to the
 * next `## ` heading. A bullet that doesn't start with a backticked name and a colon is an error,
 * so a misformatted line can't hide from the comparison.
 */
function listedNames(heading: string): string[] {
  const lines = guide.split(/\r?\n/u);
  const matching = lines.filter((line) => line === `## ${heading}`);
  expect(matching, `the guide needs exactly one "## ${heading}" heading`).toHaveLength(1);
  const start = lines.indexOf(`## ${heading}`);
  const next = lines.findIndex((line, index) => index > start && line.startsWith('## '));
  const section = lines.slice(start + 1, next === -1 ? lines.length : next);
  return section
    .filter((line) => /^\s*[-*+] /u.test(line))
    .map((line) => {
      const name = NAMED_BULLET.exec(line)?.[1];
      expect(
        name,
        `In "## ${heading}", this line must start with - \`name\`: ${line}`,
      ).toBeDefined();
      return name ?? '';
    });
}

const toolNames = TOOLS.map((tool) => tool.name);
const promptNames = PROMPTS.map((prompt) => prompt.name);

describe('the agent guide, apps/web/public/journeymapper.md', () => {
  it('lists the server tools, one line each, in the registry order', () => {
    expect(listedNames('Tools'), 'the guide `## Tools` section and TOOLS must match').toStrictEqual(
      toolNames,
    );
  });

  it('lists the server prompts, one line each, in the registry order', () => {
    expect(
      listedNames('Prompts'),
      'the guide `## Prompts` section and PROMPTS must match',
    ).toStrictEqual(promptNames);
  });

  it('names no tool or prompt in its prose that the server does not have', () => {
    const known = new Set([...toolNames, ...promptNames]);
    // `snake_case` words in backticks are tool and prompt names: no other code in the guide has one.
    const unknown = [...guide.matchAll(/`([a-z]+(?:_[a-z]+)+)`/gu)]
      .map((match) => match[1] ?? '')
      .filter((name) => !known.has(name));
    expect(unknown).toStrictEqual([]);
  });

  it('says where it is served and where the app runs', () => {
    expect(guide).toContain(`${DEFAULT_SERVER_URL}/journeymapper.md`);
  });

  it('points to the modelling guide resource the server offers', () => {
    expect(RESOURCES.length).toBeGreaterThan(0);
    for (const resource of RESOURCES) {
      expect(guide).toContain(resource.uri);
    }
  });

  it("gives the plugin's install commands as the marketplace names them", () => {
    const marketplace: unknown = JSON.parse(readFileSync(MARKETPLACE_URL, 'utf8'));
    const record = marketplace as { name: string; plugins: { name: string }[] };
    const plugin = record.plugins[0];
    expect(plugin).toBeDefined();
    expect(guide).toContain('claude plugin marketplace add ');
    expect(guide).toContain(`claude plugin install ${plugin?.name}@${record.name}`);
  });

  it('stays under 8,192 bytes', () => {
    expect(guideBytes.byteLength).toBeLessThan(MAX_GUIDE_BYTES);
  });
});

describe('the guide against what a client sees', () => {
  let connected: ConnectedClient;

  beforeAll(async () => {
    connected = await connectClient(createMcpServer({ api: fakeApi(), now: () => SEED_NOW }));
  });

  afterAll(async () => {
    await connected.close();
  });

  it('lists the same tools as tools/list, in its order', async () => {
    const { tools } = await connected.client.listTools();
    expect(tools.map((tool) => tool.name)).toStrictEqual(listedNames('Tools'));
  });

  it('lists the same prompts as prompts/list, in its order', async () => {
    const { prompts } = await connected.client.listPrompts();
    expect(prompts.map((prompt) => prompt.name)).toStrictEqual(listedNames('Prompts'));
  });
});
