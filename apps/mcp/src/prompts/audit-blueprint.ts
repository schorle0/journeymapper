import { z } from 'zod';

import {
  AUDIT_PROMPT_TEXT,
  auditJob,
  promptInstructions,
  promptMessages,
} from '../content/rules.js';
import { CONTENT_VERSIONS } from '../content/versions.js';
import { embeddedModellingGuide } from '../resources/modelling-guide.js';
import type { PromptDefinition } from './index.js';

// `audit_blueprint` (CONTEXT-CONTRACT 3.3): audit a journey with the tool of the same name, explain
// the top findings in plain words, and offer to file the fixes Claude can make from what it knows
// as one suggestion, asking the person for what only they know. It never decides. It returns three
// user messages: the rules, the modelling guide as an embedded resource, and a line saying that
// there is no document, because the material is what `audit_blueprint` reads.

/** The third message: there is nothing to fence, and the tools hold the material. */
const NO_DOCUMENT =
  'No document came with this prompt. The material is in journeymapper: start with `audit_blueprint`.';

const argsSchema = z.object({
  journeyId: z
    .string()
    .refine((text) => text.trim() !== '', 'must not be blank')
    .describe('The id of the journey to audit. Claude can find ids with list_journeys.'),
});

export const auditBlueprintPrompt: PromptDefinition<typeof argsSchema> = {
  name: 'audit_blueprint',
  title: `Audit a journey (v${CONTENT_VERSIONS.audit_blueprint})`,
  description:
    'Audit a journey: Claude runs the audit, explains the top findings in plain words and offers ' +
    'to suggest the fixes it can make from what it knows. It asks you for what only you know, ' +
    "such as an owner or whether a source still holds, and it doesn't decide anything " +
    `(v${CONTENT_VERSIONS.audit_blueprint}).`,
  argsSchema,
  async render({ journeyId }, ctx) {
    return promptMessages({
      instructions: promptInstructions(auditJob({ journeyId }), AUDIT_PROMPT_TEXT),
      guide: await embeddedModellingGuide(ctx),
      materialIntro: NO_DOCUMENT,
    });
  },
};
