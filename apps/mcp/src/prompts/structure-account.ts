import { z } from 'zod';

import {
  BRANCH_PROMPT_TEXT,
  promptInstructions,
  promptMessages,
  structureAccountJob,
} from '../content/rules.js';
import { CONTENT_VERSIONS } from '../content/versions.js';
import { embeddedModellingGuide } from '../resources/modelling-guide.js';
import type { PromptDefinition } from './index.js';

// `structure_account` (MCP-CONTRACT 7.6, BRANCH-CONTRACT 5): structure accounts of how the work
// really goes into branches of the journeys they describe. Version 2 records branches against a
// journey's official version with `record_branch` (B49): with no account in the chat, one branch
// for each account that people saved in My step; with an account, one new branch for it. Version 1
// filed a suggestion on the draft (B42). It returns three user messages: the rules, the modelling
// guide as an embedded resource, and the account in a fence (or, with no account, a line saying
// the accounts are the pending ones).

/** The third message when the person gave no account. */
const PENDING_INTRO =
  'No account was given with this prompt. The accounts to structure are the pending ones that ' +
  'people saved in My step. Start with `list_pending_accounts`.';

const argsSchema = z.object({
  account: z
    .string()
    .optional()
    .describe(
      "Optional. An account told in the chat: someone's description of how the work really goes. " +
        'Leave it out and Claude structures the accounts people saved in My step.',
    ),
  role: z
    .string()
    .optional()
    .describe(
      'Optional. The role of the person who gave the account, for example "Ward nurse". With an ' +
        'account, it is the author role of the new branch. Without one, only accounts from that ' +
        'role are structured.',
    ),
  journeyId: z
    .string()
    .optional()
    .describe(
      'Optional. The id of the journey the account describes. Without an account, only accounts ' +
        'about this journey are structured. Leave it out and Claude works out which journey it is.',
    ),
});

export const structureAccountPrompt: PromptDefinition<typeof argsSchema> = {
  name: 'structure_account',
  title: `Structure an account (v${CONTENT_VERSIONS.structure_account})`,
  description:
    'Turn accounts of how the work really goes into branches of the journeys they describe: ' +
    'the accounts saved in My step, or one you give here. You review each branch in the ' +
    `journeymapper app before you save or share it (v${CONTENT_VERSIONS.structure_account}).`,
  argsSchema,
  async render({ account, role, journeyId }, ctx) {
    const hasAccount = account !== undefined && account.trim() !== '';
    return promptMessages({
      instructions: promptInstructions(
        structureAccountJob({ hasAccount, role, journeyId }),
        BRANCH_PROMPT_TEXT,
      ),
      guide: await embeddedModellingGuide(ctx),
      materialIntro: hasAccount
        ? 'The account to structure is between the fences below.'
        : PENDING_INTRO,
      material: hasAccount ? account : undefined,
    });
  },
};
