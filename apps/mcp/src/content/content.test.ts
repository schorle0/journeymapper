import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import {
  BLUEPRINT_COMMAND_TYPES,
  DraftCommandSchema,
  ErrorCodeSchema,
  SUGGESTION_ISSUE_CODES,
} from '@journeymapper/model';
import type { GetPromptResult } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { mapDocumentPrompt } from '../prompts/map-document.js';
import { structureAccountPrompt } from '../prompts/structure-account.js';
import { MODELLING_GUIDE } from './guide.js';
import { fenced, promptMessages, SHARED_RULES } from './rules.js';
import { CONTENT_VERSIONS } from './versions.js';
import type { ContentName } from './versions.js';
import { fakeApi, SEED_NOW } from '../testing.js';

// The hashes and snapshots of the texts that travel with the server (MCP-CONTRACT 7.8, B43): the
// guide and the two prompts as rendered for the fixture arguments. A text that changes without a
// new version fails the hash test with a message that says what to do. The command table in the
// guide is checked against the model's draft schemas, so it can't drift.

// --- Fixtures and rendering --------------------------------------------------------------------

function readFixture(name: string): string {
  return readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), 'utf8');
}

const ctx = { api: fakeApi(), now: () => SEED_NOW, client: () => 'claude-code' };

/** The rendered message of each prompt for the fixture arguments (the contract's 7.8). */
async function renderFixturePrompt(name: 'map_document' | 'structure_account') {
  return name === 'map_document'
    ? await mapDocumentPrompt.render({ document: readFixture('discharge-document.md') }, ctx)
    : await structureAccountPrompt.render(
        { account: readFixture('account-nurse.md'), role: 'Ward nurse' },
        ctx,
      );
}

/** The text of every message of a rendered prompt, joined with a blank line. */
function renderedText(result: GetPromptResult): string {
  return result.messages
    .map(({ content }) => {
      if (content.type === 'text') {
        return content.text;
      }
      if (content.type === 'resource' && 'text' in content.resource) {
        return content.resource.text;
      }
      throw new Error(`A message holds ${content.type} content, which has no text.`);
    })
    .join('\n\n');
}

/** The current text of each versioned text: the guide, or a prompt rendered for the fixtures. */
async function currentText(name: ContentName): Promise<string> {
  return name === 'guide/modelling'
    ? MODELLING_GUIDE
    : renderedText(await renderFixturePrompt(name));
}

// --- Hashes ------------------------------------------------------------------------------------

const RecordedSchema = z.strictObject({
  version: z.int().min(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/u),
});
const RecordedHashesSchema = z.strictObject({
  map_document: RecordedSchema,
  structure_account: RecordedSchema,
  'guide/modelling': RecordedSchema,
});
type Recorded = z.infer<typeof RecordedSchema>;

const CONTENT_NAMES = Object.keys(CONTENT_VERSIONS) as ContentName[];

function sha256Of(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * What is wrong with a text's recorded version and hash, or `undefined` when they match. A text
 * that changed under the same version gets the contract's message; a new version that isn't
 * recorded yet says so and gives the hash to record.
 */
function hashProblem(
  name: ContentName,
  current: { version: number; text: string },
  recorded: Recorded,
): string | undefined {
  const sha256 = sha256Of(current.text);
  if (current.version === recorded.version) {
    return sha256 === recorded.sha256
      ? undefined
      : `The text of ${name} changed. Bump its version in src/content/versions.ts and record the new hash in fixtures/content-hashes.json.`;
  }
  return (
    `The version of ${name} is now ${current.version}, but fixtures/content-hashes.json records ` +
    `version ${recorded.version}. Record version ${current.version} and the hash ${sha256} there.`
  );
}

describe('content hashes', () => {
  const recorded = RecordedHashesSchema.parse(JSON.parse(readFixture('content-hashes.json')));

  it('records a version and a hash for the guide and each prompt, and nothing else', () => {
    expect(Object.keys(recorded).sort()).toStrictEqual([...CONTENT_NAMES].sort());
  });

  it.each(CONTENT_NAMES)('the recorded version and hash of %s match its text', async (name) => {
    const problem = hashProblem(
      name,
      { version: CONTENT_VERSIONS[name], text: await currentText(name) },
      recorded[name],
    );
    expect(problem).toBeUndefined();
  });

  it.each(CONTENT_NAMES)(
    'fails with the contract message when the text of %s changes and its version does not',
    async (name) => {
      const changed = `${await currentText(name)} (changed)`;
      expect(
        hashProblem(name, { version: CONTENT_VERSIONS[name], text: changed }, recorded[name]),
      ).toBe(
        `The text of ${name} changed. Bump its version in src/content/versions.ts and record the new hash in fixtures/content-hashes.json.`,
      );
    },
  );

  it('names the prompt in the message, exactly as the contract words it', () => {
    expect(
      hashProblem(
        'map_document',
        { version: 1, text: 'another text' },
        { version: 1, sha256: sha256Of('the old text') },
      ),
    ).toBe(
      'The text of map_document changed. Bump its version in src/content/versions.ts and record the new hash in fixtures/content-hashes.json.',
    );
  });

  it('asks for the new version and hash once the version has been bumped', async () => {
    const text = `${await currentText('guide/modelling')} (changed)`;
    const problem = hashProblem(
      'guide/modelling',
      { version: CONTENT_VERSIONS['guide/modelling'] + 1, text },
      recorded['guide/modelling'],
    );
    expect(problem).toBe(
      `The version of guide/modelling is now 2, but fixtures/content-hashes.json records version 1. Record version 2 and the hash ${sha256Of(text)} there.`,
    );
  });

  it('passes once the new version and hash are recorded', async () => {
    const text = `${await currentText('guide/modelling')} (changed)`;
    expect(
      hashProblem('guide/modelling', { version: 2, text }, { version: 2, sha256: sha256Of(text) }),
    ).toBeUndefined();
  });

  it('hashes the rendered text of a prompt: its three messages joined with a blank line', async () => {
    const result = await renderFixturePrompt('map_document');
    expect(result.messages).toHaveLength(3);
    const [rules, guide, document] = result.messages.map(({ content }) =>
      renderedText({ messages: [{ role: 'user', content }] }),
    );
    expect(await currentText('map_document')).toBe(`${rules}\n\n${guide}\n\n${document}`);
    expect(guide).toBe(MODELLING_GUIDE);
  });
});

// --- Snapshots ---------------------------------------------------------------------------------

/**
 * A prompt's messages as a reader sees them. The guide is the same text in every prompt and has
 * its own snapshot, so the embedded resource is described here rather than printed again.
 */
function describeMessages(result: GetPromptResult): string {
  return (
    result.messages
      .map(({ role, content }) => {
        if (content.type === 'text') {
          return `role: ${role}\ntype: text\n\n${content.text}`;
        }
        if (content.type === 'resource' && 'text' in content.resource) {
          const { uri, mimeType, text } = content.resource;
          expect(text).toBe(MODELLING_GUIDE);
          return (
            `role: ${role}\ntype: resource\nuri: ${uri}\nmimeType: ${mimeType}\n` +
            `text: the modelling guide, as in modelling-guide.md (${text.length} characters)`
          );
        }
        throw new Error(`A message holds ${content.type} content.`);
      })
      .join('\n\n---\n\n') + '\n'
  );
}

describe('snapshots', () => {
  it('keeps the modelling guide', async () => {
    await expect(MODELLING_GUIDE).toMatchFileSnapshot('./__snapshots__/modelling-guide.md');
  });

  it('keeps map_document as rendered for the discharge document', async () => {
    const result = await renderFixturePrompt('map_document');
    await expect(describeMessages(result)).toMatchFileSnapshot('./__snapshots__/map_document.md');
  });

  it('keeps structure_account as rendered for the nurse account and the role Ward nurse', async () => {
    const result = await renderFixturePrompt('structure_account');
    await expect(describeMessages(result)).toMatchFileSnapshot(
      './__snapshots__/structure_account.md',
    );
  });
});

// --- The shape of the rendered messages --------------------------------------------------------

describe('promptMessages', () => {
  const guide = { uri: 'journeymapper://guide/modelling', mimeType: 'text/markdown', text: 'G' };

  it('returns three user messages: the rules, the guide as a resource, the fenced text', () => {
    const result = promptMessages({
      instructions: 'Rules',
      guide,
      materialIntro: 'Here it is.',
      material: 'The text\n',
    });
    expect(result.messages).toStrictEqual([
      { role: 'user', content: { type: 'text', text: 'Rules' } },
      { role: 'user', content: { type: 'resource', resource: guide } },
      {
        role: 'user',
        content: { type: 'text', text: 'Here it is.\n\n```\nThe text\n```' },
      },
    ]);
  });

  it('puts the text in a fence longer than any run of backticks inside it', () => {
    expect(fenced('plain')).toBe('```\nplain\n```');
    expect(fenced('a ``` b')).toBe('````\na ``` b\n````');
    expect(fenced('`````\ncode\n`````')).toBe('``````\n`````\ncode\n`````\n``````');
  });

  it('states the shared rules of the contract, in order', () => {
    expect(SHARED_RULES).toHaveLength(8);
    const [guideRule, readFirst, modelOnly, structure, owners, agents, oneCall, tellPerson] =
      SHARED_RULES;
    expect(guideRule).toContain('Read the modelling guide');
    expect(readFirst).toContain('`list_journeys`');
    expect(readFirst).toContain('`get_blueprint_context`');
    expect(modelOnly).toContain("Don't invent steps, roles, numbers or evidence");
    expect(structure).toContain('usually 3 to 7');
    expect(structure).toContain('person, frontstage, backstage, support, data, agent');
    expect(owners).toContain('owner role');
    expect(owners).toContain('`handoff` links');
    expect(agents).toContain('`agentTask` goes only in an agent lane');
    expect(oneCall).toContain('one `suggest_changes` call');
    expect(oneCall).toContain('Nothing was filed');
    expect(tellPerson).toContain('how many lines');
    expect(tellPerson).toContain('review link');
  });
});

// --- The guide ---------------------------------------------------------------------------------

/** The sections MCP-CONTRACT 7.7 lists, and the heading each is under in the guide. */
const GUIDE_TOPICS: readonly (readonly [topic: string, heading: string])[] = [
  [
    'what a journey is (stages across, lanes down, elements in cells, no coordinates)',
    '## 1. What a journey is here',
  ],
  ['the six lane kinds and when to use each', '## 2. Lane kinds'],
  ['the six element types and when to use each', '## 3. Element types'],
  ['slots and how positions work', '## 4. Slots and positions'],
  ['links and their kinds', '## 5. Links'],
  ['outcomes, purpose and hard limits', '## 6. Outcomes, purpose and hard limits'],
  ['detail pages and child journeys', '## 7. Detail pages and child journeys'],
  ['the invariants a command can break', '## 8. What a command can break'],
  ['how suggestions work', '## 9. How suggestions work'],
  ['the draft-command rules', '## 10. Draft command rules'],
  ['every command with its fields', '## 11. All 30 commands'],
  ['the worked example', '## 12. Worked example'],
  ['how to read and fix an error', '## 13. Reading an error'],
];

interface JsonObjectSchema {
  properties?: Record<string, JsonObjectSchema>;
  required?: string[];
  const?: string;
}

/**
 * The fields of a draft command as the guide's table writes them: the command's own fields, with
 * an object one level down shown as `name: { a, b? }`, and `?` on every field that can be left out.
 */
function fieldCell(schema: JsonObjectSchema): string {
  const list = (object: JsonObjectSchema, top: boolean): string[] => {
    const required = new Set(object.required ?? []);
    return Object.entries(object.properties ?? {})
      .filter(([name]) => !(top && name === 'type'))
      .map(([name, field]) => {
        const optional = required.has(name) ? '' : '?';
        return top && field.properties !== undefined
          ? `${name}${optional}: { ${list(field, false).join(', ')} }`
          : `${name}${optional}`;
      });
  };
  const fields = list(schema, true);
  return fields.length === 0 ? 'none' : fields.map((field) => `\`${field}\``).join(', ');
}

/** The rows of the guide's command table: command name to its Fields cell. */
function commandRows(): Map<string, string> {
  const rows = new Map<string, string>();
  for (const line of MODELLING_GUIDE.split('\n')) {
    const match = /^\| `([A-Za-z]+)` \| (.*) \| (.*) \|$/u.exec(line);
    if (match?.[1] !== undefined && match[2] !== undefined) {
      rows.set(match[1], match[2]);
    }
  }
  return rows;
}

describe('the modelling guide', () => {
  it('has the version in its heading', () => {
    expect(MODELLING_GUIDE.startsWith('# Modelling guide (v1)\n')).toBe(true);
    expect(`Modelling guide (v${CONTENT_VERSIONS['guide/modelling']})`).toBe(
      'Modelling guide (v1)',
    );
  });

  it.each(GUIDE_TOPICS)('covers %s', (_topic, heading) => {
    expect(MODELLING_GUIDE).toContain(`\n${heading}\n`);
  });

  it('names every tool exactly', () => {
    for (const tool of [
      'list_journeys',
      'get_blueprint_context',
      'get_element_detail',
      'lint_blueprint',
      'list_suggestions',
      'suggest_changes',
    ]) {
      expect(MODELLING_GUIDE).toContain(`\`${tool}\``);
    }
  });

  it('names the six lane kinds and the six element types', () => {
    for (const kind of ['person', 'frontstage', 'backstage', 'support', 'data', 'agent']) {
      expect(MODELLING_GUIDE).toContain(`| \`${kind}\` |`);
    }
    for (const type of ['action', 'touchpoint', 'handoff', 'decision', 'system', 'agentTask']) {
      expect(MODELLING_GUIDE).toContain(`| \`${type}\` |`);
    }
  });

  it('has a row for each of the 30 commands, with the fields the draft schemas have', () => {
    const rows = commandRows();
    expect([...rows.keys()].sort()).toStrictEqual([...BLUEPRINT_COMMAND_TYPES].sort());
    expect(DraftCommandSchema.options).toHaveLength(30);
    for (const option of DraftCommandSchema.options) {
      const schema = z.toJSONSchema(option, { io: 'input' }) as unknown as JsonObjectSchema;
      const type = schema.properties?.type?.const;
      expect(type).toBeDefined();
      expect(rows.get(type ?? ''), `the fields of ${type ?? ''}`).toBe(fieldCell(schema));
    }
  });

  it('mentions only error codes that exist', () => {
    const known = new Set<string>([...ErrorCodeSchema.options, ...SUGGESTION_ISSUE_CODES]);
    const mentioned = new Set(MODELLING_GUIDE.match(/\b[A-Z]+(?:_[A-Z]+)+\b/gu) ?? []);
    expect(mentioned.size).toBeGreaterThan(10);
    for (const code of mentioned) {
      expect(known.has(code), code).toBe(true);
    }
  });

  it('states the placeholder pattern, the limits and the rules for what may be left out', () => {
    for (const phrase of [
      '`$` and a letter, then up to 63 letters, digits, `_` or `-`',
      'at most 500 commands',
      '200,000 characters',
      '`stage.id`, `lane.id`, `element.id`, `link.id`, `outcome.id`, `page.id`, `hardLimit.id` and `purpose.id`',
      '`stage.order`, `lane.order`, `element.slot` and the `slot` of `moveElement`',
      '`element.freshness` in `addElement`, `page.freshness` in `addDetailPage` and `freshness` in `verifyElement`',
      '`stage.intendedOutcome` is `""`, `outcome.metricIds` is `[]`, `page.audienceRoles` is `[]` and `page.refs` is `[]`',
      'refused with `NOT_ALLOWED`',
      '`newJourney`',
    ]) {
      expect(MODELLING_GUIDE, phrase).toContain(phrase);
    }
  });
});
