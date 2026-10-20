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
import { BRANCH_RULES, fenced, promptMessages, SHARED_RULES } from './rules.js';
import { CONTENT_VERSIONS } from './versions.js';
import type { ContentName } from './versions.js';
import { fakeApi, SEED_NOW } from '../testing.js';

// The hashes and snapshots of the texts that travel with the server (MCP-CONTRACT 7.8, B43): the
// guide and the two prompts as rendered for the fixture arguments. A prompt's hash covers the
// text the prompt owns, its instructions and the line or fence after the guide, and not the guide
// it embeds: the guide has its own version and hash, so a new guide version doesn't change the
// version of a prompt whose own text is the same. A text that changes without a new version
// fails the hash test with a message that says what to do. The command table in the guide is
// checked against the model's draft schemas, so it can't drift.

// --- Fixtures and rendering --------------------------------------------------------------------

function readFixture(name: string): string {
  return readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), 'utf8');
}

const ctx = { api: fakeApi(), now: () => SEED_NOW, client: () => 'claude-code' };

/** The seed's main journey, which some renderings of `structure_account` name. */
const JOURNEY_ID = '01M3TC5H00GGTRT5TN1R9TZ3V5';

/**
 * The ways `structure_account` is rendered for the hashes. Together they print every clause of
 * its instructions: with the nurse's account and with none, with and without a role, and with
 * and without a journey id. Three are also snapshotted: `account` (the nurse's account with a
 * role), `pending` (no arguments) and `pending-journey` (a journey id only).
 */
type StructureAccountMode =
  'account' | 'account-journey' | 'pending' | 'pending-role' | 'pending-journey';

const STRUCTURE_ACCOUNT_MODES: readonly StructureAccountMode[] = [
  'account',
  'account-journey',
  'pending',
  'pending-role',
  'pending-journey',
];

async function renderStructureAccount(mode: StructureAccountMode): Promise<GetPromptResult> {
  switch (mode) {
    case 'account':
      return await structureAccountPrompt.render(
        { account: readFixture('account-nurse.md'), role: 'Ward nurse' },
        ctx,
      );
    case 'account-journey':
      return await structureAccountPrompt.render(
        { account: readFixture('account-nurse.md'), journeyId: JOURNEY_ID },
        ctx,
      );
    case 'pending':
      return await structureAccountPrompt.render({}, ctx);
    case 'pending-role':
      return await structureAccountPrompt.render({ role: 'Ward nurse' }, ctx);
    case 'pending-journey':
      return await structureAccountPrompt.render({ journeyId: JOURNEY_ID }, ctx);
  }
}

/** `map_document` rendered for its fixture argument (the contract's 7.8). */
async function renderMapDocument(): Promise<GetPromptResult> {
  return await mapDocumentPrompt.render({ document: readFixture('discharge-document.md') }, ctx);
}

/**
 * The text a prompt owns: the text messages of a rendered prompt, joined with a blank line. The
 * embedded guide is left out, because it has its own version and hash.
 */
function ownText(result: GetPromptResult): string {
  return result.messages
    .flatMap(({ content }) => {
      if (content.type === 'text') {
        return [content.text];
      }
      if (content.type === 'resource') {
        return [];
      }
      throw new Error(`A message holds ${content.type} content, which has no text.`);
    })
    .join('\n\n');
}

/**
 * The current text of each versioned text: the guide, `map_document` rendered for its fixture, or
 * `structure_account` rendered in each of its modes, because each mode has its own instructions.
 */
async function currentText(name: ContentName): Promise<string> {
  switch (name) {
    case 'guide/modelling':
      return MODELLING_GUIDE;
    case 'map_document':
      return ownText(await renderMapDocument());
    case 'structure_account': {
      const texts = await Promise.all(
        STRUCTURE_ACCOUNT_MODES.map(async (mode) => ownText(await renderStructureAccount(mode))),
      );
      return texts.join('\n\n');
    }
  }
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
    const next = CONTENT_VERSIONS['guide/modelling'] + 1;
    expect(problem).toBe(
      `The version of guide/modelling is now ${next}, but fixtures/content-hashes.json records version ${recorded['guide/modelling'].version}. Record version ${next} and the hash ${sha256Of(text)} there.`,
    );
  });

  it('passes once the new version and hash are recorded', async () => {
    const text = `${await currentText('guide/modelling')} (changed)`;
    const next = CONTENT_VERSIONS['guide/modelling'] + 1;
    expect(
      hashProblem(
        'guide/modelling',
        { version: next, text },
        { version: next, sha256: sha256Of(text) },
      ),
    ).toBeUndefined();
  });

  it('hashes the text a prompt owns: its instructions and its fenced text, not the guide it embeds', async () => {
    const result = await renderMapDocument();
    expect(result.messages).toHaveLength(3);
    const [rules, guide, document] = result.messages.map(({ content }) => content);
    if (rules?.type !== 'text' || guide?.type !== 'resource' || document?.type !== 'text') {
      throw new Error('Expected a text message, a resource, then a text message.');
    }
    expect('text' in guide.resource ? guide.resource.text : undefined).toBe(MODELLING_GUIDE);
    expect(await currentText('map_document')).toBe(`${rules.text}\n\n${document.text}`);
  });

  it('hashes structure_account in each of its modes, so no mode can change without a new version', async () => {
    const texts = await Promise.all(
      STRUCTURE_ACCOUNT_MODES.map(async (mode) => ownText(await renderStructureAccount(mode))),
    );
    expect(new Set(texts).size).toBe(STRUCTURE_ACCOUNT_MODES.length);
    expect(await currentText('structure_account')).toBe(texts.join('\n\n'));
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
    const result = await renderMapDocument();
    await expect(describeMessages(result)).toMatchFileSnapshot('./__snapshots__/map_document.md');
  });

  it('keeps structure_account as rendered for the nurse account and the role Ward nurse', async () => {
    const result = await renderStructureAccount('account');
    await expect(describeMessages(result)).toMatchFileSnapshot(
      './__snapshots__/structure_account.md',
    );
  });

  it('keeps structure_account as rendered with no arguments, for the pending accounts', async () => {
    const result = await renderStructureAccount('pending');
    await expect(describeMessages(result)).toMatchFileSnapshot(
      './__snapshots__/structure_account-pending.md',
    );
  });

  it('keeps structure_account as rendered with only a journey id', async () => {
    const result = await renderStructureAccount('pending-journey');
    await expect(describeMessages(result)).toMatchFileSnapshot(
      './__snapshots__/structure_account-journey.md',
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

  it('states the rules of structure_account v2: the official version, differences only, one record_branch call', () => {
    expect(BRANCH_RULES).toHaveLength(8);
    const [guideRule, official, differences, structure, owners, agents, oneCall, tellPerson] =
      BRANCH_RULES;
    expect(guideRule).toContain('Read the modelling guide');
    expect(guideRule).toContain('its section "Branches" says how `record_branch` works');
    expect(official).toContain('`get_blueprint_context`');
    expect(official).toContain('`version` "official"');
    expect(official).toContain('`depth` 2');
    expect(official).toContain('not its draft');
    expect(differences).toContain('Model only the differences the account describes');
    expect(differences).toContain('keep everything else as it is');
    expect(differences).toContain("Don't invent steps, roles, numbers or evidence");
    expect(structure).toContain('person, frontstage, backstage, support, data, agent');
    expect(structure).not.toContain('usually 3 to 7');
    expect(owners).toContain('owner role');
    expect(owners).toContain('`handoff` links');
    expect(agents).toContain('`agentTask` goes only in an agent lane');
    expect(oneCall).toContain('placeholders');
    expect(oneCall).toContain('one `record_branch` call for each account');
    expect(oneCall).toContain('fix every one and send the whole branch again');
    expect(oneCall).toContain('Nothing was recorded');
    expect(tellPerson).toContain('review link');
    expect(tellPerson).toContain('saves or shares it there, and that you cannot do either');
    for (const rule of BRANCH_RULES) {
      expect(rule).not.toContain('suggest_changes');
    }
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
  [
    'branches (what one is, how record_branch differs from suggest_changes, a worked call)',
    '## Branches',
  ],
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
    expect(MODELLING_GUIDE.startsWith('# Modelling guide (v2)\n')).toBe(true);
    expect(`Modelling guide (v${CONTENT_VERSIONS['guide/modelling']})`).toBe(
      'Modelling guide (v2)',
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
      'list_pending_accounts',
      'record_branch',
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

  describe('the Branches section', () => {
    const start = MODELLING_GUIDE.indexOf('\n## Branches\n');
    const branches = MODELLING_GUIDE.slice(start);

    it('is the last section of the guide, after the numbered ones', () => {
      expect(start).toBeGreaterThan(MODELLING_GUIDE.indexOf('\n## 13. Reading an error\n'));
      expect(branches.match(/^## /gmu)).toStrictEqual(['## ']);
    });

    it('says what a branch is: a base version plus commands, private until the author shares it', () => {
      expect(branches).toContain('a base version');
      expect(branches).toContain('a list of commands');
      expect(branches).toContain('always the base version with the commands applied in order');
      expect(branches).toContain('private to its author until they share it');
      expect(branches).toContain("shows the author's role and never their name");
    });

    it('gives each status in words', () => {
      for (const status of ['pending', 'draft', 'private', 'shared']) {
        expect(branches, status).toContain(`- \`${status}\`: `);
      }
      expect(branches).toContain('`proposed`, `merged` and `declined`');
      expect(branches).toContain('A branch in any other status answers `WRONG_STATUS`');
    });

    it('says how record_branch differs from suggest_changes', () => {
      expect(branches).toContain('**How `record_branch` differs from `suggest_changes`.**');
      expect(branches).toContain("A suggestion is checked against the journey's draft");
      expect(branches).toContain(
        'A branch is checked against its base version, the official version',
      );
      expect(branches).toContain('`version: "official"`');
      expect(branches).toContain('Nobody accepts a branch into the draft');
    });

    it('names the tools and what the author does in My step', () => {
      for (const phrase of [
        '`list_pending_accounts`',
        '`get_blueprint_context` with `version: "official"`',
        '`NO_VERSION`',
        '`record_branch`',
        '`branchId`',
        '`journeyId`, `authorRole` and `account: { text }`',
        '`reviewUrl`',
        '`INVALID_BRANCH`',
        'The branch has N problems, so nothing was recorded. Fix them and send it again.',
        'the author saves it privately or shares it in My step',
      ]) {
        expect(branches, phrase).toContain(phrase);
      }
    });
  });
});
