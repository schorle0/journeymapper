import { z } from 'zod';

import {
  BOARD_SUMMARY_PROMPT_TEXT,
  boardSummaryJob,
  promptInstructions,
  promptMessages,
} from '../content/rules.js';
import { CONTENT_VERSIONS } from '../content/versions.js';
import { embeddedModellingGuide } from '../resources/modelling-guide.js';
import type { PromptDefinition } from './index.js';

// `write_board_summary` (DECISION-CONTRACT 5.3): read a journey's board data and write a short
// summary for leaders, with one `set_board_narrative` call. It returns three user messages: the
// rules, the modelling guide as an embedded resource, and a line saying that there is no
// document, because the material is what `get_board_data` reads.

/** The third message: there is nothing to fence, and the tools hold the material. */
const NO_DOCUMENT =
  'No document came with this prompt. The material is in journeymapper: start with `get_board_data`.';

const argsSchema = z.object({
  journeyId: z
    .string()
    .refine((text) => text.trim() !== '', 'must not be blank')
    .describe(
      'The id of the journey to write the board summary for. Claude can find ids with ' +
        'list_journeys.',
    ),
});

export const writeBoardSummaryPrompt: PromptDefinition<typeof argsSchema> = {
  name: 'write_board_summary',
  title: `Write the board summary (v${CONTENT_VERSIONS.write_board_summary})`,
  description:
    "Write a short summary of a journey for leaders. It shows at the top of the journey's board " +
    "page, marked as Claude's, and you can remove it in the journeymapper app " +
    `(v${CONTENT_VERSIONS.write_board_summary}).`,
  argsSchema,
  async render({ journeyId }, ctx) {
    return promptMessages({
      instructions: promptInstructions(boardSummaryJob({ journeyId }), BOARD_SUMMARY_PROMPT_TEXT),
      guide: await embeddedModellingGuide(ctx),
      materialIntro: NO_DOCUMENT,
    });
  },
};
