import { z } from 'zod';

import { DRAW_PROMPT_TEXT, drawJob, promptInstructions, promptMessages } from '../content/rules.js';
import { CONTENT_VERSIONS } from '../content/versions.js';
import { embeddedModellingGuide } from '../resources/modelling-guide.js';
import type { PromptDefinition } from './index.js';

// `draw_pictures` (VISUAL-CONTRACT 6): read a journey's steps and its cast with the tools, propose
// the people the pictures need, write one recipe and description for each step without a picture
// (person lanes first, then the steps the person meets) and file it all as one suggestion with
// `suggest_changes`. It never decides. It returns three user messages: the rules, the modelling
// guide as an embedded resource, and a line saying that there is no document, because the
// material is what `get_blueprint_context` and `get_picture_kit` read.

/** The third message: there is nothing to fence, and the tools hold the material. */
const NO_DOCUMENT =
  'No document came with this prompt. The material is in journeymapper: start with ' +
  '`get_blueprint_context` and `get_picture_kit`.';

const argsSchema = z.object({
  journeyId: z
    .string()
    .optional()
    .describe(
      'Optional. The id of the journey to draw pictures for. Claude can find ids with ' +
        'list_journeys. Leave it out when journeymapper holds a single journey.',
    ),
  stageId: z
    .string()
    .optional()
    .describe(
      'Optional. The id of one stage: only its steps are drawn. Claude can find ids with ' +
        'get_blueprint_context. Leave it out to draw the steps of every stage.',
    ),
});

export const drawPicturesPrompt: PromptDefinition<typeof argsSchema> = {
  name: 'draw_pictures',
  title: `Draw the pictures (v${CONTENT_VERSIONS.draw_pictures})`,
  description:
    'Draw the steps of a journey that have no picture: Claude reads the steps and the cast, ' +
    'proposes the people the pictures need, and suggests one scene and description for each step. ' +
    'You review and accept them in the journeymapper app, which draws them on your computer ' +
    `(v${CONTENT_VERSIONS.draw_pictures}).`,
  argsSchema,
  async render({ journeyId, stageId }, ctx) {
    return promptMessages({
      instructions: promptInstructions(drawJob({ journeyId, stageId }), DRAW_PROMPT_TEXT),
      guide: await embeddedModellingGuide(ctx),
      materialIntro: NO_DOCUMENT,
    });
  },
};
