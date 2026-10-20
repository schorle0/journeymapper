import { z } from 'zod';

import {
  GROUP_GAPS_PROMPT_TEXT,
  groupGapsJob,
  promptInstructions,
  promptMessages,
} from '../content/rules.js';
import { CONTENT_VERSIONS } from '../content/versions.js';
import { embeddedModellingGuide } from '../resources/modelling-guide.js';
import type { PromptDefinition } from './index.js';

// `group_gaps` (DECISION-CONTRACT 5.3): read a journey's gaps and give each a short label, so
// that gaps about the same issue share one and show as a group, with one `label_gaps` call. It
// returns three user messages: the rules, the modelling guide as an embedded resource, and a line
// saying that there is no document, because the material is what `list_gaps` reads.

/** The third message: there is nothing to fence, and the tools hold the material. */
const NO_DOCUMENT =
  'No document came with this prompt. The material is in journeymapper: start with `list_gaps`.';

const argsSchema = z.object({
  journeyId: z
    .string()
    .refine((text) => text.trim() !== '', 'must not be blank')
    .describe('The id of the journey whose gaps to label. Claude can find ids with list_journeys.'),
});

export const groupGapsPrompt: PromptDefinition<typeof argsSchema> = {
  name: 'group_gaps',
  title: `Group the gaps (v${CONTENT_VERSIONS.group_gaps})`,
  description:
    "Give each of a journey's gaps a short label, so that gaps about the same issue show as a " +
    `group in the journeymapper app (v${CONTENT_VERSIONS.group_gaps}).`,
  argsSchema,
  async render({ journeyId }, ctx) {
    return promptMessages({
      instructions: promptInstructions(groupGapsJob({ journeyId }), GROUP_GAPS_PROMPT_TEXT),
      guide: await embeddedModellingGuide(ctx),
      materialIntro: NO_DOCUMENT,
    });
  },
};
