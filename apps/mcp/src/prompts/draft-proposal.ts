import { z } from 'zod';

import {
  draftProposalJob,
  promptInstructions,
  promptMessages,
  PROPOSAL_PROMPT_TEXT,
} from '../content/rules.js';
import { CONTENT_VERSIONS } from '../content/versions.js';
import { embeddedModellingGuide } from '../resources/modelling-guide.js';
import type { PromptDefinition } from './index.js';

// `draft_proposal` (DECISION-CONTRACT 5.3): turn a gap, or the gaps that are ready when none is
// given, into one proposal for a person to decide on: read the gaps, the branches behind them and
// the official version, write combined commands that change only what the branches agree on, and
// file them with one `propose_change` call. It returns three user messages: the rules, the
// modelling guide as an embedded resource, and a line saying that there is no document, because
// the material is what the tools read.

/** The third message: there is nothing to fence, and the tools hold the material. */
const NO_DOCUMENT =
  'No document came with this prompt. The material is in journeymapper: start with `list_gaps`.';

const argsSchema = z.object({
  journeyId: z
    .string()
    .refine((text) => text.trim() !== '', 'must not be blank')
    .describe(
      'The id of the journey whose gap to turn into a proposal. Claude can find ids with ' +
        'list_journeys.',
    ),
  gapId: z
    .string()
    .optional()
    .describe(
      'Optional. The id of the gap to turn into a proposal, from list_gaps. Leave it out and ' +
        'Claude uses the gaps that are ready for a proposal.',
    ),
});

export const draftProposalPrompt: PromptDefinition<typeof argsSchema> = {
  name: 'draft_proposal',
  title: `Draft a proposal from a gap (v${CONTENT_VERSIONS.draft_proposal})`,
  description:
    'Turn a gap, or the gaps that are ready for a proposal, into one proposal: Claude reads the ' +
    'branches behind it and the official version, and writes changes for what the branches agree ' +
    'on. You decide on the proposal in the journeymapper app ' +
    `(v${CONTENT_VERSIONS.draft_proposal}).`,
  argsSchema,
  async render({ journeyId, gapId }, ctx) {
    return promptMessages({
      instructions: promptInstructions(
        draftProposalJob({ journeyId, gapId }),
        PROPOSAL_PROMPT_TEXT,
      ),
      guide: await embeddedModellingGuide(ctx),
      materialIntro: NO_DOCUMENT,
    });
  },
};
