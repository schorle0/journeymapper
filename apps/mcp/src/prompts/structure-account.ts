import { z } from 'zod';

import { promptInstructions, promptMessages, structureAccountJob } from '../content/rules.js';
import { CONTENT_VERSIONS } from '../content/versions.js';
import { embeddedModellingGuide } from '../resources/modelling-guide.js';
import type { PromptDefinition } from './index.js';

// `structure_account` (MCP-CONTRACT 7.6): structure an account of how the work really goes into
// suggested changes to the journey it describes. Version 1 files a suggestion on the draft, with
// the account as its source text (B42); M3 moves this to `record_branch` and bumps the version.
// It returns three user messages: the rules, the modelling guide as an embedded resource, and the
// account in a fence.

const argsSchema = z.object({
  account: z
    .string()
    .refine((text) => text.trim() !== '', 'must not be blank')
    .describe("The account to structure: someone's description of how the work really goes."),
  role: z
    .string()
    .optional()
    .describe(
      'Optional. The role of the person who gave the account, for example "Ward nurse". Claude ' +
        'uses it as the owner role of the steps the account says they do.',
    ),
  journeyId: z
    .string()
    .optional()
    .describe(
      'Optional. The id of the journey the account describes. Leave it out and Claude works out ' +
        'which journey it is.',
    ),
});

export const structureAccountPrompt: PromptDefinition<typeof argsSchema> = {
  name: 'structure_account',
  title: `Structure an account (v${CONTENT_VERSIONS.structure_account})`,
  description:
    "Turn someone's account of how the work really goes into suggested changes to the journey it " +
    'describes. You review and accept them in the journeymapper app ' +
    `(v${CONTENT_VERSIONS.structure_account}).`,
  argsSchema,
  async render({ account, role, journeyId }, ctx) {
    return promptMessages({
      instructions: promptInstructions(structureAccountJob({ role, journeyId })),
      guide: await embeddedModellingGuide(ctx),
      materialIntro: 'The account to structure is between the fences below.',
      material: account,
    });
  },
};
