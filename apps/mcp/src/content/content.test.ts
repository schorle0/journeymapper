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

import { auditBlueprintPrompt } from '../prompts/audit-blueprint.js';
import { draftProposalPrompt } from '../prompts/draft-proposal.js';
import { drawPicturesPrompt } from '../prompts/draw-pictures.js';
import { groupGapsPrompt } from '../prompts/group-gaps.js';
import { mapDocumentPrompt } from '../prompts/map-document.js';
import { structureAccountPrompt } from '../prompts/structure-account.js';
import { writeBoardSummaryPrompt } from '../prompts/write-board-summary.js';
import { MODELLING_GUIDE } from './guide.js';
import {
  AUDIT_RULES,
  BOARD_SUMMARY_RULES,
  BRANCH_RULES,
  DRAW_RULES,
  fenced,
  GROUP_GAPS_RULES,
  PROPOSAL_RULES,
  promptMessages,
  SHARED_RULES,
} from './rules.js';
import { CONTENT_VERSIONS } from './versions.js';
import type { ContentName } from './versions.js';
import { fakeApi, SEED_NOW } from '../testing.js';

// The hashes and snapshots of the texts that travel with the server (MCP-CONTRACT 7.8, B43): the
// guide and the seven prompts as rendered for the fixture arguments. A prompt's hash covers the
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

/** The seed's main journey, which some renderings of the prompts name. */
const JOURNEY_ID = '01M3TC5H00GGTRT5TN1R9TZ3V5';

/** A gap of that journey, as `draft_proposal` is given one. Any 26 characters will do. */
const GAP_ID = '01M3TC5H00GAPXPHARMACYCALL';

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
 * The ways `draft_proposal` is rendered for the hashes and the snapshots: with a gap, which names
 * it, and without one, which takes the gaps that are ready.
 */
type DraftProposalMode = 'gap' | 'ready';

const DRAFT_PROPOSAL_MODES: readonly DraftProposalMode[] = ['gap', 'ready'];

async function renderDraftProposal(mode: DraftProposalMode): Promise<GetPromptResult> {
  return await draftProposalPrompt.render(
    mode === 'gap' ? { journeyId: JOURNEY_ID, gapId: GAP_ID } : { journeyId: JOURNEY_ID },
    ctx,
  );
}

/** `group_gaps` rendered for its one argument. */
async function renderGroupGaps(): Promise<GetPromptResult> {
  return await groupGapsPrompt.render({ journeyId: JOURNEY_ID }, ctx);
}

/** `write_board_summary` rendered for its one argument. */
async function renderWriteBoardSummary(): Promise<GetPromptResult> {
  return await writeBoardSummaryPrompt.render({ journeyId: JOURNEY_ID }, ctx);
}

/** `audit_blueprint` rendered for its one argument. */
async function renderAuditBlueprint(): Promise<GetPromptResult> {
  return await auditBlueprintPrompt.render({ journeyId: JOURNEY_ID }, ctx);
}

/**
 * The ways `draw_pictures` is rendered for the hashes: with no arguments, which asks the person
 * which journey, with a journey, with a journey and a stage, and with a stage alone. Together they
 * print every clause of its instructions. Three are also snapshotted.
 */
type DrawPicturesMode = 'any' | 'journey' | 'stage' | 'stage-only';

const DRAW_PICTURES_MODES: readonly DrawPicturesMode[] = ['any', 'journey', 'stage', 'stage-only'];

/** A stage of that journey, as `draw_pictures` is given one. Any 26 characters will do. */
const STAGE_ID = '01M3TC5H00STAGEXRETURNHOME';

async function renderDrawPictures(mode: DrawPicturesMode): Promise<GetPromptResult> {
  switch (mode) {
    case 'any':
      return await drawPicturesPrompt.render({}, ctx);
    case 'journey':
      return await drawPicturesPrompt.render({ journeyId: JOURNEY_ID }, ctx);
    case 'stage':
      return await drawPicturesPrompt.render({ journeyId: JOURNEY_ID, stageId: STAGE_ID }, ctx);
    case 'stage-only':
      return await drawPicturesPrompt.render({ stageId: STAGE_ID }, ctx);
  }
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
 * The current text of each versioned text: the guide, `map_document` rendered for its fixture,
 * `structure_account`, `draft_proposal` and `draw_pictures` rendered in each of their modes,
 * because each mode has its own instructions, and `group_gaps`, `write_board_summary` and
 * `audit_blueprint`, which have one.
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
    case 'draft_proposal': {
      const texts = await Promise.all(
        DRAFT_PROPOSAL_MODES.map(async (mode) => ownText(await renderDraftProposal(mode))),
      );
      return texts.join('\n\n');
    }
    case 'group_gaps':
      return ownText(await renderGroupGaps());
    case 'write_board_summary':
      return ownText(await renderWriteBoardSummary());
    case 'audit_blueprint':
      return ownText(await renderAuditBlueprint());
    case 'draw_pictures': {
      const texts = await Promise.all(
        DRAW_PICTURES_MODES.map(async (mode) => ownText(await renderDrawPictures(mode))),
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
  draft_proposal: RecordedSchema,
  group_gaps: RecordedSchema,
  write_board_summary: RecordedSchema,
  audit_blueprint: RecordedSchema,
  draw_pictures: RecordedSchema,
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

  it('hashes draft_proposal with and without a gap, so neither wording can change without a new version', async () => {
    const texts = await Promise.all(
      DRAFT_PROPOSAL_MODES.map(async (mode) => ownText(await renderDraftProposal(mode))),
    );
    expect(new Set(texts).size).toBe(DRAFT_PROPOSAL_MODES.length);
    expect(texts[0]).toContain(`the gap has the id "${GAP_ID}"`);
    expect(texts[1]).toContain('Turn the gaps that are ready into one proposal.');
    expect(await currentText('draft_proposal')).toBe(texts.join('\n\n'));
  });

  it('hashes draw_pictures in each of its four modes, so no wording can change without a new version', async () => {
    const texts = await Promise.all(
      DRAW_PICTURES_MODES.map(async (mode) => ownText(await renderDrawPictures(mode))),
    );
    expect(new Set(texts).size).toBe(DRAW_PICTURES_MODES.length);
    expect(texts[0]).toContain('Call `list_journeys`.');
    expect(texts[1]).toContain(`The journey has the id "${JOURNEY_ID}".`);
    expect(texts[2]).toContain(`Draw only the steps in the stage with the id "${STAGE_ID}"`);
    expect(texts[3]).toContain('Call `list_journeys`.');
    expect(texts[3]).toContain(`Draw only the steps in the stage with the id "${STAGE_ID}"`);
    expect(await currentText('draw_pictures')).toBe(texts.join('\n\n'));
  });

  it('hashes group_gaps, write_board_summary and audit_blueprint as they render for their one argument', async () => {
    expect(await currentText('group_gaps')).toBe(ownText(await renderGroupGaps()));
    expect(await currentText('write_board_summary')).toBe(ownText(await renderWriteBoardSummary()));
    expect(await currentText('audit_blueprint')).toBe(ownText(await renderAuditBlueprint()));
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

  it('keeps draft_proposal as rendered for a journey and a gap', async () => {
    const result = await renderDraftProposal('gap');
    await expect(describeMessages(result)).toMatchFileSnapshot('./__snapshots__/draft_proposal.md');
  });

  it('keeps draft_proposal as rendered for a journey alone, which takes the gaps that are ready', async () => {
    const result = await renderDraftProposal('ready');
    await expect(describeMessages(result)).toMatchFileSnapshot(
      './__snapshots__/draft_proposal-ready.md',
    );
  });

  it('keeps group_gaps as rendered for a journey', async () => {
    const result = await renderGroupGaps();
    await expect(describeMessages(result)).toMatchFileSnapshot('./__snapshots__/group_gaps.md');
  });

  it('keeps write_board_summary as rendered for a journey', async () => {
    const result = await renderWriteBoardSummary();
    await expect(describeMessages(result)).toMatchFileSnapshot(
      './__snapshots__/write_board_summary.md',
    );
  });

  it('keeps draw_pictures as rendered for a journey', async () => {
    const result = await renderDrawPictures('journey');
    await expect(describeMessages(result)).toMatchFileSnapshot('./__snapshots__/draw_pictures.md');
  });

  it('keeps draw_pictures as rendered for a journey and a stage', async () => {
    const result = await renderDrawPictures('stage');
    await expect(describeMessages(result)).toMatchFileSnapshot(
      './__snapshots__/draw_pictures-stage.md',
    );
  });

  it('keeps draw_pictures as rendered with no arguments', async () => {
    const result = await renderDrawPictures('any');
    await expect(describeMessages(result)).toMatchFileSnapshot(
      './__snapshots__/draw_pictures-any.md',
    );
  });

  it('keeps audit_blueprint as rendered for a journey', async () => {
    const result = await renderAuditBlueprint();
    await expect(describeMessages(result)).toMatchFileSnapshot(
      './__snapshots__/audit_blueprint.md',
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

  it('states the rules of draft_proposal: the branches and the official version, only what they agree on, one propose_change call', () => {
    expect(PROPOSAL_RULES).toHaveLength(9);
    const [guideRule, branches, official, commands, words, source, evidence, oneCall, tellPerson] =
      PROPOSAL_RULES;
    expect(guideRule).toContain('Read the modelling guide');
    expect(guideRule).toContain('"Proposals and decisions"');
    expect(branches).toContain('what each account says and the changes it makes');
    expect(branches).toContain(
      '`list_gaps` gives the ids of the branches; pass them to `list_branches`',
    );
    expect(official).toContain('`get_blueprint_context`');
    expect(official).toContain('`version` "official"');
    expect(official).toContain('`depth` 2');
    expect(official).toContain('not its draft');
    expect(commands).toContain('change only what the branches agree on, and nothing more');
    expect(commands).toContain('placeholders');
    expect(words).toContain('at most 120 characters');
    expect(words).toContain('cite the roles');
    expect(words).toContain("Never use a person's name");
    expect(source).toContain('`{ "kind": "branches", "branchIds": [...] }`');
    expect(evidence).toContain('real source');
    expect(evidence).toContain('`add_evidence`');
    expect(evidence).toContain('Never invent evidence, a source or a number');
    expect(oneCall).toContain('one `propose_change` call');
    expect(oneCall).toContain('fix every one and send the whole proposal again');
    expect(oneCall).toContain('Nothing was filed');
    expect(tellPerson).toContain('they decide on it in the app, at the review link');
    expect(tellPerson).toContain('You cannot merge, decline or investigate a proposal');
    for (const rule of PROPOSAL_RULES) {
      expect(rule).not.toContain('suggest_changes');
      expect(rule).not.toContain('record_branch');
    }
  });

  it('states the rules of group_gaps: one short label for each gap, one label_gaps call', () => {
    expect(GROUP_GAPS_RULES).toHaveLength(6);
    const [guideRule, label, same, every, oneCall, tellPerson] = GROUP_GAPS_RULES;
    expect(guideRule).toContain('"Gaps and labels"');
    expect(label).toContain('at most 60 characters');
    expect(label).toContain('no roles and no names');
    expect(same).toContain('the same label');
    expect(every).toContain('`id` exactly as `list_gaps` gives it');
    expect(oneCall).toContain('one `label_gaps` call');
    expect(oneCall).toContain('`{ gapId, label }`');
    expect(tellPerson).toContain('Then tell the person the groups');
  });

  it('states the rules of write_board_summary: at most 150 words, only the data, synthetic called synthetic, one set_board_narrative call', () => {
    expect(BOARD_SUMMARY_RULES).toHaveLength(8);
    const [guideRule, words, plain, figures, synthetic, facts, oneCall, tellPerson] =
      BOARD_SUMMARY_RULES;
    expect(guideRule).toContain('"The board"');
    expect(words).toContain('at most 150 words');
    expect(words).toContain('for leaders');
    for (const part of ['metrics', 'biggest gaps', 'decisions are waiting', 'investigations']) {
      expect(words, part).toContain(part);
    }
    expect(plain).toContain('plain words');
    expect(figures).toContain('Use only figures that are in the data');
    expect(figures).toContain('Never invent or work out a number');
    expect(synthetic).toContain('Call synthetic data synthetic');
    expect(facts).toContain('Do not present a recommendation as a fact');
    expect(oneCall).toContain('one `set_board_narrative` call');
    expect(tellPerson).toContain('on the board page');
  });

  it('states the rules of audit_blueprint: work from the audit, explain the top findings, offer the fixes it can make as one suggestion, ask for what only the person knows, never decide', () => {
    expect(AUDIT_RULES).toHaveLength(8);
    const [guideRule, audit, explain, fixes, ask, decide, oneCall, tellPerson] = AUDIT_RULES;
    expect(guideRule).toContain('"The audit"');
    expect(guideRule).toContain('"Sources"');
    expect(audit).toContain('Work from what `audit_blueprint` returns');
    expect(audit).toContain('never add a finding it did not give');
    expect(explain).toContain('in plain words');
    expect(explain).toContain('start with tier 1, then tier 2');
    expect(explain).toContain('which step, stage or hard limit it is about');
    expect(fixes).toContain('Say which fixes you can make from what you know');
    expect(fixes).toContain('linking a hand-off to the step that receives it');
    expect(fixes).toContain('attaching a hard limit');
    expect(fixes).toContain('`get_blueprint_context`');
    expect(ask).toContain('Ask the person for what only they know');
    for (const only of ['owns a step', 'an agent escalates to', 'whether a source still holds']) {
      expect(ask, only).toContain(only);
    }
    expect(ask).toContain('Never mark a source as checked');
    expect(decide).toContain('Never decide');
    expect(oneCall).toContain('one `suggest_changes` call');
    expect(oneCall).toContain('only when the person agrees');
    expect(oneCall).toContain('Nothing was filed');
    expect(tellPerson).toContain('review link');
    expect(tellPerson).toContain('findings that are left for them');
    for (const rule of AUDIT_RULES) {
      expect(rule).not.toContain('record_branch');
      expect(rule).not.toContain('propose_change');
    }
  });

  it('states the rules of draw_pictures: read the steps and the cast, add the people, one recipe each, the face follows the feeling, one suggestion, never decide', () => {
    expect(DRAW_RULES).toHaveLength(8);
    const [guideRule, read, order, cast, recipes, expression, oneCall, decide] = DRAW_RULES;
    expect(guideRule).toContain('"Pictures and recipes"');
    expect(guideRule).toContain('"Feelings and their basis"');
    expect(guideRule).toContain('"The cast"');
    expect(read).toContain('`get_blueprint_context` at `depth` 2');
    expect(read).toContain('`get_picture_kit`');
    expect(read).toContain('Leave a step that already has a picture as it is');
    expect(order).toContain(
      'Start with the steps in person lanes, then the steps the person meets',
    );
    expect(cast).toContain('Propose cast members if the people the pictures need are missing');
    expect(cast).toContain('`addCastMember`');
    expect(cast).toContain('never a real person');
    expect(recipes).toContain('one recipe and one description for each step');
    expect(recipes).toContain('`updateElement`');
    expect(recipes).toContain('Use only what `get_picture_kit` lists');
    expect(recipes).toContain('Do not invent places, people, objects or events');
    expect(recipes).toContain('at most 300 characters');
    expect(expression).toContain("Keep the subject's expression to the step's feeling");
    expect(expression).toContain('leave `expression` out');
    expect(expression).toContain('do not invent a feeling');
    expect(oneCall).toContain('one `suggest_changes` call');
    expect(oneCall).toContain('the `addCastMember` commands first');
    expect(oneCall).toContain('Nothing was filed');
    expect(decide).toContain('Never decide');
    expect(decide).toContain('review link');
    for (const rule of DRAW_RULES) {
      expect(rule).not.toContain('record_branch');
      expect(rule).not.toContain('propose_change');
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
  ['every command with its fields', '## 11. All 39 commands'],
  ['the worked example', '## 12. Worked example'],
  ['how to read and fix an error', '## 13. Reading an error'],
  [
    'branches (what one is, how record_branch differs from suggest_changes, a worked call)',
    '## Branches',
  ],
  [
    'proposals and decisions (sources, the official version, conflicts, who decides, a worked call)',
    '## Proposals and decisions',
  ],
  ["evidence (the five strengths, Claude's limit)", '## Evidence'],
  ['gaps and labels', '## Gaps and labels'],
  ['the board', '## The board'],
  [
    'briefs and exports (what the brief holds, the SKILL.md and manual exports, follow the brief)',
    '## Briefs and exports',
  ],
  [
    'sources (what they are, the three commands, when to add one, marking one checked)',
    '## Sources',
  ],
  ['the audit (the four tiers, what to fix and what to ask)', '## The audit'],
  [
    'pictures and recipes (scenes and images, the kit, the check before filing, a worked call)',
    '## Pictures and recipes',
  ],
  ['feelings and their basis', '## Feelings and their basis'],
  ['status and touchpoints', '## Status and touchpoints'],
  ['the cast', '## The cast'],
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
    expect(MODELLING_GUIDE.startsWith('# Modelling guide (v6)\n')).toBe(true);
    expect(`Modelling guide (v${CONTENT_VERSIONS['guide/modelling']})`).toBe(
      'Modelling guide (v6)',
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
      'list_gaps',
      'propose_change',
      'list_open_decisions',
      'get_decision',
      'label_gaps',
      'add_evidence',
      'get_board_data',
      'set_board_narrative',
      'audit_blueprint',
      'get_picture_kit',
      'get_picture',
    ]) {
      expect(MODELLING_GUIDE).toContain(`\`${tool}\``);
    }
  });

  it('lists every tool once in "The tools", one line each, before the first numbered section', () => {
    const start = MODELLING_GUIDE.indexOf('\n## The tools\n');
    const end = MODELLING_GUIDE.indexOf('\n## 1. What a journey is here\n');
    const tools = MODELLING_GUIDE.slice(start, end);
    const listed = [...tools.matchAll(/^- `([a-z_]+)`: /gmu)].map((match) => match[1]);
    expect(listed).toStrictEqual([
      'list_journeys',
      'get_blueprint_context',
      'get_element_detail',
      'lint_blueprint',
      'list_suggestions',
      'suggest_changes',
      'list_pending_accounts',
      'record_branch',
      'list_gaps',
      'list_branches',
      'propose_change',
      'list_open_decisions',
      'get_decision',
      'label_gaps',
      'add_evidence',
      'get_board_data',
      'set_board_narrative',
      'audit_blueprint',
      'get_picture_kit',
      'get_picture',
    ]);
    expect(tools).toContain(
      '`add_evidence`, `label_gaps` and `set_board_narrative` write directly, and what they write shows as yours.',
    );
  });

  it('says in "The tools" that get_blueprint_context returns a brief from depth 1, and where to read about it', () => {
    const line = MODELLING_GUIDE.split('\n').find((text) =>
      text.startsWith('- `get_blueprint_context`: '),
    );
    expect(line).toContain(
      'From depth 1 the result also has a `brief`, the plain-language summary of the stage or journey you are working in, with who does what, when to escalate and the hard limits (see Briefs and exports).',
    );
  });

  it('says in "The tools" that get_blueprint_context gives each step its sources at depth 3', () => {
    const line = MODELLING_GUIDE.split('\n').find((text) =>
      text.startsWith('- `get_blueprint_context`: '),
    );
    expect(line).toContain("Depth 3 adds descriptions, evidence, metrics and each step's sources.");
  });

  it('names the six lane kinds and the six element types', () => {
    for (const kind of ['person', 'frontstage', 'backstage', 'support', 'data', 'agent']) {
      expect(MODELLING_GUIDE).toContain(`| \`${kind}\` |`);
    }
    for (const type of ['action', 'touchpoint', 'handoff', 'decision', 'system', 'agentTask']) {
      expect(MODELLING_GUIDE).toContain(`| \`${type}\` |`);
    }
  });

  it('has a row for each of the 39 commands, with the fields the draft schemas have', () => {
    const rows = commandRows();
    expect([...rows.keys()].sort()).toStrictEqual([...BLUEPRINT_COMMAND_TYPES].sort());
    expect(BLUEPRINT_COMMAND_TYPES).toHaveLength(39);
    expect(DraftCommandSchema.options).toHaveLength(39);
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
      '`stage.id`, `lane.id`, `element.id`, `link.id`, `outcome.id`, `page.id`, `hardLimit.id`, `purpose.id`, `source.id`, `touchpoint.id` and `member.id`',
      '`stage.order`, `lane.order`, `element.slot` and the `slot` of `moveElement`',
      '`element.freshness` in `addElement`, `page.freshness` in `addDetailPage`, `source.freshness` in `addSource` (and in the `sources` of `addElement`) and `freshness` in `verifyElement`',
      'purpose, source, touchpoint or cast member. Each field expects a kind:',
      '`sourceId` a source',
      '`touchpointId` and each id in `touchpointIds` a touchpoint',
      "`memberId`, the `who` of each person in a recipe and a recipe's `subject` a cast member",
      '`stage.intendedOutcome` is `""`, `outcome.metricIds` is `[]`, `page.audienceRoles` is `[]` and `page.refs` is `[]`',
      'refused with `NOT_ALLOWED`',
      '`newJourney`',
    ]) {
      expect(MODELLING_GUIDE, phrase).toContain(phrase);
    }
  });

  describe('the Branches section', () => {
    const start = MODELLING_GUIDE.indexOf('\n## Branches\n');
    const end = MODELLING_GUIDE.indexOf('\n## Proposals and decisions\n');
    const branches = MODELLING_GUIDE.slice(start, end);

    it('follows the numbered sections and comes before the sections of M4', () => {
      expect(start).toBeGreaterThan(MODELLING_GUIDE.indexOf('\n## 13. Reading an error\n'));
      expect(end).toBeGreaterThan(start);
      expect(branches.match(/^## /gmu)).toStrictEqual(['## ']);
    });

    it('says that a decision on a proposal sets the later statuses', () => {
      expect(branches).toContain(
        '`proposed`, `merged` and `declined`: later states, set by a proposal and the decision on it',
      );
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

  /** The text of one M4 section, from its heading to the next heading, or the end of the guide. */
  function section(heading: string): string {
    const start = MODELLING_GUIDE.indexOf(`\n${heading}\n`);
    expect(start, heading).toBeGreaterThan(-1);
    const next = MODELLING_GUIDE.indexOf('\n## ', start + 1);
    return MODELLING_GUIDE.slice(start, next === -1 ? undefined : next);
  }

  it('ends with the sections of M4, in the order of DECISION-CONTRACT 5.3, after Branches, then the section of M5, the two of M7 and the four of M8', () => {
    const headings = [...MODELLING_GUIDE.matchAll(/^## (.+)$/gmu)].map((match) => match[1]);
    expect(headings.slice(-12)).toStrictEqual([
      'Branches',
      'Proposals and decisions',
      'Evidence',
      'Gaps and labels',
      'The board',
      'Briefs and exports',
      'Sources',
      'The audit',
      'Pictures and recipes',
      'Feelings and their basis',
      'Status and touchpoints',
      'The cast',
    ]);
  });

  describe('the Proposals and decisions section', () => {
    const proposals = section('## Proposals and decisions');

    it('says what a proposal is made of, and that filing one changes nothing else', () => {
      expect(proposals).toContain('a title (at most 120 characters)');
      expect(proposals).toContain('a rationale');
      expect(proposals).toContain('evidence ids');
      expect(proposals).toContain('a source and commands (1 to 500)');
      expect(proposals).toContain(
        'Filing one changes nothing else: the draft and every version stay as they are, and the branches behind it become `proposed`.',
      );
    });

    it("gives the three sources, and says that Claude cannot file a person's", () => {
      expect(proposals).toContain('`{ "kind": "branches", "branchIds": [...] }`');
      expect(proposals).toContain('`{ "kind": "assistant" }`');
      expect(proposals).toContain('A person releasing their own draft changes.');
      expect(proposals).toContain("You can't file one.");
      expect(proposals).toContain('`WRONG_STATUS`');
    });

    it('says the commands are against the official version and replayed on the draft at a merge', () => {
      expect(proposals).toContain("written against the journey's official version");
      expect(proposals).toContain('`get_blueprint_context` with `version: "official"`');
      expect(proposals).toContain('`NO_VERSION`');
      expect(proposals).toContain('replays your commands on the draft as it is then');
      expect(proposals).toContain('releases the draft as the next version');
    });

    it('says what a conflict is, and that a person resolves it', () => {
      expect(proposals).toContain('its target is gone');
      expect(proposals).toContain('its slot is now taken');
      expect(proposals).toContain("A proposal with a conflict can't be merged");
      expect(proposals).toContain("You can't resolve one.");
    });

    it('says that only a person decides, in the app, with a loop level, and that a merge releases a version', () => {
      expect(proposals).toContain('Only a person decides, in the app.');
      expect(proposals).toContain('merge the proposal, decline it or investigate first');
      for (const loop of ['single', 'double', 'triple']) {
        expect(proposals, loop).toContain(`${loop} (`);
      }
      expect(proposals).toContain('releases it as the next version, linked to the decision');
      expect(proposals).toContain('You never decide');
    });

    it('says what comes back and how errors read', () => {
      for (const field of ['proposalId', 'baseVersion', 'lines', 'ids', 'impact', 'reviewUrl']) {
        expect(proposals, field).toContain(`\`${field}\``);
      }
      expect(proposals).toContain('`checksAfter`');
      expect(proposals).toContain(
        'The proposal has N problems, so nothing was filed. Fix them and send it again.',
      );
      expect(proposals).toContain('`INVALID_PROPOSAL`');
    });
  });

  describe('the Evidence section', () => {
    const evidence = section('## Evidence');

    it('gives the five strengths in order, one line each', () => {
      const strengths = [...evidence.matchAll(/^- `([a-z]+)`: /gmu)].map((match) => match[1]);
      expect(strengths).toStrictEqual([
        'assumption',
        'anecdote',
        'qualitative',
        'quantitative',
        'tested',
      ]);
    });

    it('limits Claude to quantitative, to a real source and to what the person gave it', () => {
      expect(evidence).toContain('You add evidence with `add_evidence`, up to `quantitative`.');
      expect(evidence).toContain('Never add `tested`');
      expect(evidence).toContain(
        'an element, a stage, a gap, a proposal, a decision or an investigation',
      );
      expect(evidence).toContain('only when the person has given you a real source');
      expect(evidence).toContain('Never invent a number, a finding or a source');
      expect(evidence).toContain('`evidenceIds`');
    });
  });

  describe('the Gaps and labels section', () => {
    const gaps = section('## Gaps and labels');

    it('says what a gap is, the four kinds and the threshold', () => {
      expect(gaps).toContain(
        'A gap is a place where shared branches say the work differs from the official version, grouped by element.',
      );
      for (const kind of ['missing', 'moved', 'differs', 'extra']) {
        expect(gaps, kind).toContain(`- \`${kind}\`: `);
      }
      expect(gaps).toContain('`reachedThreshold`');
      expect(gaps).toContain('three unless the journey says otherwise');
    });

    it('says how label_gaps gives related gaps one short label', () => {
      expect(gaps).toContain('`label_gaps`');
      expect(gaps).toContain('at most 60 characters');
      expect(gaps).toContain('with no roles and no names');
      expect(gaps).toContain('1 to 100 `{ gapId, label }`');
      expect(gaps).toContain('gaps with the same label show as a group');
    });
  });

  describe('the Briefs and exports section', () => {
    const briefs = section('## Briefs and exports');

    it('comes after The board, and holds no other section', () => {
      expect(MODELLING_GUIDE.indexOf('\n## Briefs and exports\n')).toBeGreaterThan(
        MODELLING_GUIDE.indexOf('\n## The board\n'),
      );
      expect(briefs.match(/^## /gmu)).toStrictEqual(['## ']);
    });

    it('says that get_blueprint_context returns the brief for the focus, at depths 1 to 4, from the version it read', () => {
      expect(briefs).toContain('`get_blueprint_context` returns one as `brief` at depths 1 to 4');
      expect(briefs).toContain('the draft, or the official version when `version` is `"official"`');
      expect(briefs).toContain(
        'With a focus on a stage, or on an element, it is the brief of that stage.',
      );
      expect(briefs).toContain(
        'With a focus on a journey or a lane, or with no focus, it is the brief of the whole journey.',
      );
      expect(briefs).toContain('Depth 0 has none.');
    });

    it('lists the eleven sections of a stage brief, in the order the model writes them, one line each', () => {
      const sections = [...briefs.matchAll(/^- `([^`]+)`: /gmu)].map((match) => match[1]);
      expect(sections).toStrictEqual([
        'Purpose',
        'What good looks like',
        'Who does what',
        'Agents',
        'When to escalate',
        'Hard limits',
        'Hand-offs',
        'Sources',
        'Status',
        'Touchpoints',
        'Feelings',
      ]);
      expect(briefs).toContain(
        "A stage brief starts with the stage's name and the journey it is part of",
      );
    });

    it('says what an empty section reads like, what a journey brief gives and that there are no ids', () => {
      expect(briefs).toContain('A section with nothing in it says so in one sentence');
      expect(briefs).toContain('`No hard limits apply here.`');
      expect(briefs).toContain(
        'A journey brief gives the purpose, each stage with its intended outcome',
      );
      expect(briefs).toContain(
        'Neither brief has an id in it: take ids from the rest of the result.',
      );
    });

    it('says that every released version writes one SKILL.md per stage and a delivery manual per role, beside the database', () => {
      expect(briefs).toContain(
        'Every released version of a journey also writes its briefs to files, beside the database',
      );
      expect(briefs).toContain(
        "one `SKILL.md` per stage, which is that stage's brief in the Agent Skills format",
      );
      expect(briefs).toContain(
        'one delivery manual per role, which lists every step the role owns or touches, stage by stage',
      );
      expect(briefs).toContain(
        'with its escalation, its hard limits, its sources and the detail pages written for that role',
      );
      expect(briefs).toContain('written once for each version and never changed');
      expect(briefs).toContain("You don't write them");
    });

    it('tells an agent working in a stage to follow its brief and escalate as it says, and not to change the blueprint through it', () => {
      expect(briefs).toContain('When you work in a stage, follow its brief.');
      expect(briefs).toContain(
        'Keep within the authority it gives each agent, never break a hard limit',
      );
      expect(briefs).toContain(
        'when it says a case escalates, tell the person and leave it to the role it names rather than settling it yourself',
      );
      expect(briefs).toContain(
        'A brief only describes the blueprint and gives you no extra rights',
      );
      expect(briefs).toContain('suggestions, branches and proposals');
    });
  });

  describe('the Sources section', () => {
    const sources = section('## Sources');

    it('says what a source is and what it holds, with the limits', () => {
      expect(sources).toContain('A source says where what a step relies on is written down');
      expect(sources).toContain('It points to the document and never copies it');
      for (const field of ['label', 'url', 'system', 'freshness']) {
        expect(sources, field).toContain(`\`${field}\``);
      }
      for (const limit of [
        'at most 200 characters',
        'at most 2,000 characters',
        'at most 100 characters',
      ]) {
        expect(sources, limit).toContain(limit);
      }
      expect(sources).toContain('a web address, a SharePoint path or a file path');
    });

    it('names the three commands, says they work in suggestions, branches and proposals, and says what depth 3 gives', () => {
      for (const command of ['addSource', 'updateSource', 'removeSource']) {
        expect(sources, command).toContain(`\`${command}\``);
      }
      expect(sources).toContain('`addElement` can also carry `sources`');
      expect(sources).toContain('`suggest_changes`, `record_branch` and `propose_change`');
      expect(sources).toContain(
        'A `null` in the patch of `updateSource` removes the `url` or the `system`',
      );
      expect(sources).toContain("`get_blueprint_context` at depth 3 gives each step's `sources`");
      expect(sources).toContain(
        '`stale`, which is true when the source was last checked more than 90 days ago',
      );
    });

    it('says when to add a source, and never to invent one', () => {
      expect(sources).toContain('**When to add one.**');
      expect(sources).toContain('Only when the text names a document, page or record');
      expect(sources).toContain('Never invent a source, a location or a system');
    });

    it('says that marking a source checked is updateSource with a new freshness, written in full, and only when the person says it was checked', () => {
      expect(sources).toContain(
        '**Marking a source checked** is `updateSource` with a new `freshness`',
      );
      expect(sources).toContain('nothing fills it in for you');
      expect(sources).toContain('`verifiedAt` as the current time (ISO 8601 UTC)');
      expect(sources).toContain(
        '`{ "kind": "assistant", "client": "<the name of your client, such as claude-code>" }`',
      );
      expect(sources).toContain(
        'Do it only when the person tells you they have checked the source',
      );
      expect(sources).toContain('Checking a source is not checking the step');
    });

    it('says that a stale source is a lint warning and an audit finding, and that Claude asks rather than clearing it', () => {
      expect(sources).toContain('**A stale source.**');
      expect(sources).toContain('(`source-stale`)');
      expect(sources).toContain('Freshness tier of the audit');
      expect(sources).toContain("Don't mark it as checked to clear the warning");
    });

    it('says where a proposal reports what it does to sources', () => {
      expect(sources).toContain('`impact.sourceChanges` and `review.sourceChanges`');
      expect(sources).toContain('Sources on "Plan the discharge": 1 added, 1 changed');
    });

    it('names no bullet of its own like the brief sections, so the drift test reads only the brief', () => {
      expect(sources).not.toMatch(/^- `[^`]+`: /mu);
    });
  });

  describe('the audit section', () => {
    const audit = section('## The audit');

    it('says the audit is lint ranked, with one fixed sentence for each finding', () => {
      expect(audit).toContain('The audit is lint ranked by what to fix first');
      expect(audit).toContain('every finding is one lint warning');
      expect(audit).toContain('`audit_blueprint` and `lint_blueprint` never disagree');
    });

    it('says what the tool takes and returns', () => {
      expect(audit).toContain('`audit_blueprint` takes `journeyId` and `version`');
      expect(audit).toContain('and only reads');
      for (const field of [
        'counts',
        'findings',
        'tier',
        'tierName',
        'rule',
        'message',
        'fix',
        'target',
        'targetName',
      ]) {
        expect(audit, field).toContain(`\`${field}\``);
      }
    });

    it('gives the four tiers in order with the ten rules, each in its tier', () => {
      const tiers = [...audit.matchAll(/^- (Tier \d), ([^:]+):(.*)$/gmu)].map((match) => [
        match[1],
        match[2],
        [...(match[3] ?? '').matchAll(/\(`([a-z-]+)`\)/gu)].map((rule) => rule[1]),
      ]);
      expect(tiers).toStrictEqual([
        [
          'Tier 1',
          'Agents and hard limits, where an agent or a hard limit may put people at risk',
          ['agent-without-escalation', 'agent-free-under-hard-limit', 'hard-limit-unattached'],
        ],
        [
          'Tier 2',
          'Ownership and hand-offs',
          [
            'element-without-owner',
            'handoff-without-link',
            'decision-on-weak-evidence',
            'step-at-risk',
          ],
        ],
        ['Tier 3', 'Freshness', ['source-stale', 'element-not-verified']],
        ['Tier 4', 'Tidiness', ['stage-without-intended-outcome']],
      ]);
    });

    it('says what Claude can fix from the blueprint, what it must ask, and that it never decides', () => {
      expect(audit).toContain("**What you can fix and what you can't.**");
      expect(audit).toContain('link a hand-off to the step that receives it with `linkElements`');
      expect(audit).toContain('no command changes `appliesTo`');
      expect(audit).toContain('something only a person knows');
      expect(audit).toContain('Never guess one of these');
      expect(audit).toContain(
        "never lower an agent's authority or change a hard limit on your own",
      );
      expect(audit).toContain('one `suggest_changes` call');
      expect(audit).toContain('The `audit_blueprint` prompt does this for the person');
    });

    it('names no bullet of its own like the brief sections', () => {
      expect(audit).not.toMatch(/^- `[^`]+`: /mu);
    });
  });

  describe('the audit section and the at-risk rule', () => {
    const audit = section('## The audit');

    it('puts step-at-risk in tier 2 and tells Claude to ask why, never to change a status to clear it', () => {
      expect(audit).toContain('a step marked at risk (`step-at-risk`)');
      expect(audit).toContain('why a step is at risk');
      expect(audit).toContain("or change a step's status, to clear a finding");
    });
  });

  describe('the Pictures and recipes section', () => {
    const pictures = section('## Pictures and recipes');

    it('says the two kinds of picture, the limit on a description and that Claude writes scenes only', () => {
      expect(pictures).toContain('`{ "kind": "scene", "recipe": { … }, "description": "…" }`');
      expect(pictures).toContain('`{ "kind": "image", "imageId": "…", "description": "…" }`');
      expect(pictures).toContain('at most 300 characters');
      expect(pictures).toContain('**You write scenes. People add images.**');
      expect(pictures).toContain('Never make up an `imageId`');
    });

    it('sends Claude to get_picture_kit for the vocabulary instead of listing it, and says what the model checks', () => {
      expect(pictures).toContain('**Call `get_picture_kit` and use only what it lists.**');
      expect(pictures).toContain('at most 8,000 characters');
      expect(pictures).toContain(
        'The model checks only that shape, and that the people are in the cast',
      );
      expect(pictures).toContain('belongs to the picture kit');
      // The kit's own words (settings, places, props) are not copied into the guide, apart from
      // the worked example's few.
      const prose = pictures.slice(0, pictures.indexOf('**Worked example.**'));
      for (const kitWord of ['table.chair-left', 'living-room', 'walking-stick']) {
        expect(prose, kitWord).not.toContain(kitWord);
      }
    });

    it("says all three filing tools check every scene recipe against the kit first, with the cast and the same call's addCastMember", () => {
      expect(pictures).toContain('**Checked before it is filed.**');
      expect(pictures).toContain('`suggest_changes`, `record_branch` and `propose_change`');
      expect(pictures).toContain('every `addCastMember` in the same call');
      expect(pictures).toContain('stops the whole call');
      expect(pictures).toContain('nothing is filed');
    });

    it('says how to set, change and remove a picture, and that the app draws', () => {
      expect(pictures).toContain('`picture: null` in a patch removes the picture');
      expect(pictures).toContain('send the whole recipe again');
      expect(pictures).toContain("**Drawing is the app's.**");
      expect(pictures).toContain('`Not drawn yet. Open journeymapper and it draws the picture.`');
      expect(pictures).toContain('`get_picture`');
      expect(pictures).toContain('The `draw_pictures` prompt does this for the person');
    });

    it('names no bullet of its own like the brief sections', () => {
      expect(pictures).not.toMatch(/^- `[^`]+`: /mu);
    });
  });

  describe('the Feelings and their basis section', () => {
    const feelings = section('## Feelings and their basis');

    it('gives the fields with their limits and the five scores', () => {
      for (const field of ['score', 'word', 'quote', 'basis']) {
        expect(feelings, field).toContain(`\`${field}\``);
      }
      expect(feelings).toContain('-2 (very bad), -1 (bad), 0 (neutral), 1 (good) or 2 (very good)');
      expect(feelings).toContain('at most 40 characters');
      expect(feelings).toContain('at most 280 characters');
      expect(feelings).toContain('`feeling: null` removes it');
    });

    it('ties the basis to the five evidence strengths, with assumption shown as assumed', () => {
      for (const strength of ['assumption', 'anecdote', 'qualitative', 'quantitative', 'tested']) {
        expect(feelings, strength).toContain(`\`${strength}\``);
      }
      expect(feelings).toContain('which the app shows as assumed');
      expect(feelings).toContain('Never rate the basis higher than its source');
    });

    it('limits Claude to feelings it was given, with no invented quote', () => {
      expect(feelings).toContain(
        '**Record a feeling only when the text or the person gives you one.**',
      );
      expect(feelings).toContain('Never invent a quote');
      expect(feelings).toContain('record no feeling');
    });

    it('states the rule that a feeling gives the subject their face, unless the recipe sets it', () => {
      expect(feelings).toContain('-2 upset, -1 worried, 0 neutral, +1 content, +2 happy');
      expect(feelings).toContain(
        "the recipe's `subject`, or its first person when the recipe has no subject",
      );
      expect(feelings).toContain('keeps what it says');
      expect(feelings).toContain('leave `expression` out');
    });

    it('names no bullet of its own like the brief sections', () => {
      expect(feelings).not.toMatch(/^- `[^`]+`: /mu);
    });
  });

  describe('the Status and touchpoints section', () => {
    const status = section('## Status and touchpoints');

    it('gives the six statuses, live as the default, plannedFor with its limit and the way back to live', () => {
      for (const word of ['proposed', 'planned', 'built', 'live', 'atRisk', 'retired']) {
        expect(status, word).toContain(`\`${word}\``);
      }
      expect(status).toContain('A step with no status is live');
      expect(status).toContain('`status: null` makes the step live again');
      expect(status).toContain('at most 40 characters');
      expect(status).toContain('`plannedFor` goes only with `planned`');
      expect(status).toContain('`INVALID_VALUE`');
    });

    it('says a status is set only when the text says so, and that at risk is a lint warning to ask about', () => {
      expect(status).toContain('Set a status only when the text says where the step stands');
      expect(status).toContain('(`step-at-risk`)');
      expect(status).toContain('find out why from the person');
    });

    it('gives the touchpoint kinds, the registry commands and their limits', () => {
      for (const kind of ['channel', 'system', 'document', 'place', 'device']) {
        expect(status, kind).toContain(`\`${kind}\``);
      }
      for (const command of ['addTouchpoint', 'updateTouchpoint', 'removeTouchpoint']) {
        expect(status, command).toContain(`\`${command}\``);
      }
      expect(status).toContain('at most 80 characters');
      expect(status).toContain('ignoring case (`DUPLICATE_NAME`)');
      expect(status).toContain('`touchpointIds: null` takes them all off the step');
      expect(status).toContain('`IN_USE`');
      expect(status).toContain('place a touchpoint that is there rather than adding a second one');
    });

    it("says which of M8's fields make a branch differ", () => {
      expect(status).toContain('a different status or different touchpoints on a step count');
      expect(status).toContain("A different picture or feeling doesn't");
    });

    it('names no bullet of its own like the brief sections', () => {
      expect(status).not.toMatch(/^- `[^`]+`: /mu);
    });
  });

  describe('the cast section', () => {
    const cast = section('## The cast');

    it('says the cast is made-up people for roles, with the commands and their limits', () => {
      expect(cast).toContain('made-up people who stand for roles');
      expect(cast).toContain('They are never real people');
      for (const command of ['addCastMember', 'updateCastMember', 'removeCastMember']) {
        expect(cast, command).toContain(`\`${command}\``);
      }
      expect(cast).toContain('at most 60 characters');
      expect(cast).toContain('at most 100 characters');
      expect(cast).toContain('at most 2,000 characters as JSON');
      expect(cast).toContain('(`IN_USE` otherwise)');
    });

    it('says to read the cast first, reuse who is there and add new people in the same call as the recipes', () => {
      expect(cast).toContain('`get_picture_kit` gives it with each look');
      expect(cast).toContain('so that one person is drawn the same way in every picture');
      expect(cast).toContain('add them first, with a placeholder as `member.id`');
      expect(cast).toContain('use that placeholder as `who` and as `subject`');
    });

    it('names no bullet of its own like the brief sections', () => {
      expect(cast).not.toMatch(/^- `[^`]+`: /mu);
    });
  });

  describe('the board section', () => {
    const board = section('## The board');

    it('says what the page shows and how the summary is written and replaced', () => {
      for (const part of [
        'up to three metrics for the people served and up to three for the business',
        'the top five gaps, the open investigations, the decisions waiting and the last five decisions',
        '`get_board_data`',
        '`boardUrl`',
        '`set_board_narrative`',
        '`text` is 1 to 4,000 characters',
        'at most 150 words',
        'a new one replaces the old',
      ]) {
        expect(board, part).toContain(part);
      }
    });

    it('says what to write: plain words for leaders, only the data, synthetic called synthetic', () => {
      expect(board).toContain("for leaders who haven't read the blueprint");
      expect(board).toContain('Use plain words.');
      expect(board).toContain('Use only figures that are in `get_board_data`');
      expect(board).toContain('call it synthetic wherever you use it');
    });
  });
});
